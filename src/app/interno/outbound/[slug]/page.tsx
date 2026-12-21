import type { Metadata } from "next";
import Link from "next/link";
import { Fragment } from "react";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { requireSession } from "@/lib/outbound/auth";
import { evaluateGuardRails } from "@/lib/outbound/guardrails";
import { stepFunnel } from "@/lib/outbound/metrics";
import { campaignContentHash } from "@/lib/outbound/render";
import type { StopReason } from "@/lib/outbound/types";
import { pauseCampaignAction } from "../actions";
import { demoRequested, loadDashboardData, type SearchParams } from "../data";
import { ConsoleShell } from "../shell";
import {
  ANCHOR_LABELS,
  BounceChip,
  CampaignStatusChip,
  campaignDisplayStatus,
  Chip,
  Code,
  ContactCell,
  countBy,
  EmptyState,
  EVENT_TYPE_LABELS,
  EVENT_TYPE_TONES,
  fmtDate,
  fmtInt,
  fmtQuando,
  campaignTitle,
  type FunnelStepData,
  OpenRateNote,
  plural,
  Quando,
  REPLY_CLASS_LABELS,
  REPLY_CLASS_TONES,
  StepFunnel,
  STOP_REASON_LABELS,
} from "../ui";
import { SAMPLE_CONTACT, StepCopyPreview } from "./ui-local";

interface Params {
  slug: string;
}

/** Sempre dinâmico: lê o store local (`.outbound/` ou `.outbound-demo/`) a cada request. */
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { slug } = await params;
  return {
    title: `Outbound · ${slug} · interno`,
    robots: { index: false, follow: false },
  };
}

const ACTIVITY_LIMIT = 50;

const thClass = "px-4 py-2 text-xs font-semibold tracking-wider text-foreground-subtle uppercase";

/**
 * Detalhe da campanha: status e ações (pausar/retomar), prévia da copy (onde o
 * usuário revisa antes de aprovar), funil por passo, guard-rails, atividade e
 * respostas — PRD-EMAIL-OUTBOUND §16/§28.
 */
export default async function OutboundCampaignPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<SearchParams>;
}) {
  const session = await requireSession();

  const { slug } = await params;
  const sp = await searchParams;
  const isDemo = demoRequested(sp);
  const data = await loadDashboardData(isDemo);

  const campaign = data.defs.find((c) => c.slug === slug);
  if (!campaign) notFound();

  const runtime = data.runtimes.find((r) => r.slug === slug);
  const status = campaignDisplayStatus(campaign, runtime);
  const isPaused = Boolean(runtime?.pausedAt);

  const campaignEnrollments = data.enrollments.filter((e) => e.campaignSlug === slug);
  const campaignSends = data.sends.filter((s) => s.campaignSlug === slug);
  const campaignReplies = data.replies
    .filter((r) => r.campaignSlug === slug)
    .sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt))
    .slice(0, ACTIVITY_LIMIT);

  // R10: atividades crescem pelo "Mostrar mais" (?limite=) e agrupam por dia.
  const spStr = (v: string | string[] | undefined): string =>
    typeof v === "string" ? v : Array.isArray(v) ? (v[0] ?? "") : "";
  const limiteRaw = Number.parseInt(spStr(sp.limite), 10);
  const limite = Number.isFinite(limiteRaw) ? Math.min(Math.max(limiteRaw, ACTIVITY_LIMIT), 500) : ACTIVITY_LIMIT;
  const eventosTodos = data.events
    .filter((e) => e.campaignSlug === slug)
    .sort((a, b) => Date.parse(b.occurredAt) - Date.parse(a.occurredAt));
  const recentEvents = eventosTodos.slice(0, limite);
  const gruposDeEventos: Array<{ date: string; rows: typeof recentEvents }> = [];
  for (const event of recentEvents) {
    const date = fmtDate(event.occurredAt);
    const last = gruposDeEventos.at(-1);
    if (last && last.date === date) last.rows.push(event);
    else gruposDeEventos.push({ date, rows: [event] });
  }
  const maisEventosHref = `/interno/outbound/${slug}?${new URLSearchParams({
    ...(isDemo ? { demo: "1" } : {}),
    limite: String(Math.min(limite + ACTIVITY_LIMIT, 500)),
  }).toString()}`;

  const contactsById = new Map(data.contacts.map((c) => [c.id, c]));
  const sendsById = new Map(campaignSends.map((s) => [s.id, s]));

  // Aprovação é do CONTEÚDO: copy editada depois do approve invalida o hash e o
  // motor recusa enviar — a página avisa em vez de fingir que está tudo certo.
  const contentHash = campaignContentHash(campaign);
  const approvalStale = Boolean(runtime?.approvedAt) && runtime?.approvedHash !== contentHash;

  // Pausada mas com agendados remanescentes no Resend = cancelamento falhou
  // (sem OUTBOUND_RESEND_API_KEY, ou erro na API) — os e-mails ainda vão sair.
  const scheduledLeft = campaignSends.filter((s) => s.status === "scheduled").length;
  const scheduledOrphans = isPaused && scheduledLeft > 0;

  const funnel: FunnelStepData[] = stepFunnel(campaign, {
    sends: data.sends,
    enrollments: data.enrollments,
    replies: data.replies,
  }).map((row, idx) => ({
    stepId: row.stepId,
    subject: campaign.steps[idx]?.subject ?? row.stepId,
    planejados: row.planned,
    enviados: row.sent,
    entregues: row.delivered,
    abertos: row.opened,
    cliques: row.clicked,
    respostas: row.replies,
  }));

  const guard = evaluateGuardRails(data.sends, slug, runtime?.bounceCheckpoint);
  const stopsByReason = countBy(
    campaignEnrollments.filter((e) => e.stopReason),
    (e) => e.stopReason,
  );
  const canceledSends = campaignSends.filter((s) => s.status === "canceled").length;
  const failedSends = campaignSends.filter((s) => s.status === "failed").length;
  const hasStops = stopsByReason.size > 0 || canceledSends > 0 || failedSends > 0;

  // Pausada: o console só pausa. Retomar envio é do dono, pelo terminal (regra da casa).
  const headerExtra = isPaused ? (
    <p data-retomar-so-no-terminal="" className="max-w-xs text-right text-xs text-foreground-muted">
      Campanha pausada. Retomar é só pelo terminal, pelo dono:{" "}
      <code className="font-mono text-[0.7rem] text-foreground">
        pnpm outbound:campaign resume --slug {campaign.slug}
      </code>
    </p>
  ) : (
    <form action={pauseCampaignAction} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="slug" value={campaign.slug} />
      {isDemo ? <input type="hidden" name="demo" value="1" /> : null}
      <label htmlFor="pause-reason" className="sr-only">
        Motivo da pausa
      </label>
      <input
        id="pause-reason"
        name="reason"
        type="text"
        placeholder="motivo (opcional)"
        className="min-h-10 w-44 rounded-full border border-border bg-surface px-4 text-small text-foreground placeholder:text-foreground-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      />
      <Button
        type="submit"
        variant="secondary"
        size="sm"
        className="border-error/50 text-error hover:border-error/70 hover:bg-error-soft"
      >
        Pausar campanha
      </Button>
    </form>
  );

  return (
    <ConsoleShell
      sessionEmail={session.email}
      active="campanha"
      data={data}
      title={campaignTitle(campaign)}
      subtitle={`${campaign.slug} · ${campaign.industria} · âncora: ${ANCHOR_LABELS[campaign.anchor]} · ${fmtInt(campaignEnrollments.length)} contatos inscritos`}
      headerExtra={headerExtra}
    >
      <div className="flex flex-col gap-8">
        <section aria-label="Status da campanha" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <CampaignStatusChip status={status} />
            {runtime?.approvedAt ? (
              <Chip tone={approvalStale ? "warning" : "success"}>
                aprovada em {fmtQuando(runtime.approvedAt)}
                {runtime.approvedBy ? ` por ${runtime.approvedBy}` : ""}
              </Chip>
            ) : null}
            {runtime?.pausedAt ? (
              <Chip tone="warning">
                pausada em {fmtQuando(runtime.pausedAt)}
                {runtime.pausedReason ? ` · ${runtime.pausedReason}` : ""}
              </Chip>
            ) : null}
          </div>
          {campaign.notes ? <p className="measure text-xs text-foreground-subtle">{campaign.notes}</p> : null}

          {approvalStale ? (
            // Bloqueio SEGURO (o motor recusa enviar): âmbar, com título e ação.
            <div className="rounded-lg border-l-4 border-warning/70 bg-warning-soft px-4 py-3 text-small text-foreground shadow-sm">
              <p className="font-semibold text-warning">Copy mudou desde a aprovação</p>
              <p className="mt-1">
                O motor não envia até novo approve. Revise a prévia abaixo e rode{" "}
                <Code>pnpm outbound:campaign approve --slug {campaign.slug} --by &quot;seu nome&quot; --confirm</Code>.
              </p>
            </div>
          ) : null}

          {scheduledOrphans ? (
            // Risco ATIVO (os e-mails ainda vão sair): vermelho, não âmbar.
            <div className="rounded-lg border-l-4 border-error/70 bg-error-soft px-4 py-3 text-small text-foreground shadow-sm">
              <p className="font-semibold text-error">
                {fmtInt(scheduledLeft)} e-mail{scheduledLeft === 1 ? "" : "s"} ainda agendado
                {scheduledLeft === 1 ? "" : "s"} no Resend
              </p>
              <p className="mt-1">
                A campanha está pausada, mas o cancelamento não foi concluído (falha na API ou{" "}
                <Code>OUTBOUND_RESEND_API_KEY</Code> ausente). Defina a chave e pause de novo, ou cancele no painel do
                Resend antes que os envios saiam.
              </p>
            </div>
          ) : null}
        </section>

        <section aria-labelledby="funil-title">
          <h2 id="funil-title" className="font-display text-h4 font-bold">
            Funil por passo
          </h2>
          {campaignEnrollments.length === 0 && campaignSends.length === 0 ? (
            <div className="mt-4">
              <EmptyState>
                Nenhum contato inscrito nesta campanha ainda — inscreva com{" "}
                <Code>pnpm outbound:campaign enroll --slug {campaign.slug}</Code> e o funil aparece após o primeiro{" "}
                <Code>pnpm outbound:plan</Code>.
              </EmptyState>
            </div>
          ) : (
            <div className="mt-4">
              <StepFunnel steps={funnel} />
              {/* A ressalva do asterisco mora AO LADO do funil, não no pé da página. */}
              <div className="mt-2">
                <OpenRateNote />
              </div>
            </div>
          )}
        </section>

        <section aria-labelledby="copy-title">
          <h2 id="copy-title" className="font-display text-h4 font-bold">
            Prévia da copy
          </h2>
          <p className="mt-1 text-small text-foreground-muted">
            Cada passo como o prospect verá, com amostra {SAMPLE_CONTACT.nome} · {SAMPLE_CONTACT.empresa} ·{" "}
            {SAMPLE_CONTACT.cargo}. Revise aqui antes de aprovar — erros de lint bloqueiam o envio.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-2">
            {campaign.steps.map((step, idx) => (
              <StepCopyPreview
                key={step.id}
                step={step}
                isFirst={idx === 0}
                industria={campaign.industria}
                sampleCustom={campaign.sampleCustom}
              />
            ))}
          </div>
        </section>

        <section aria-labelledby="guardrails-title">
          <h2 id="guardrails-title" className="font-display text-h4 font-bold">
            Guard-rails
          </h2>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card padding="sm" className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-foreground-subtle uppercase">
                Envios considerados
              </h3>
              <p className="font-display text-h4 font-bold tabular-nums">{fmtInt(guard.sent)}</p>
              <p className="text-xs text-foreground-subtle">Base das taxas (exclui cancelados e falhos).</p>
            </Card>

            <Card padding="sm" className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-foreground-subtle uppercase">Bounce</h3>
              <div className="flex items-center gap-2">
                <BounceChip rate={guard.bounceRate} sample={guard.sent} />
                <span className="text-xs text-foreground-muted tabular-nums">
                  {fmtInt(guard.bounced)} de {fmtInt(guard.sent)}
                </span>
              </div>
              {guard.bounceTripped ? (
                <p className="text-xs text-error">
                  Limite de 3% atingido — pausar a campanha e cancelar agendados (PRD §21).
                </p>
              ) : (
                <p className="text-xs text-foreground-subtle">Verde &lt; 2% · âmbar 2–3% · vermelho &gt; 3%.</p>
              )}
            </Card>

            <Card padding="sm" className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-foreground-subtle uppercase">Complaints</h3>
              <div>
                <Chip tone={guard.complaintTripped ? "error" : "success"}>{fmtInt(guard.complained)}</Chip>
              </div>
              <p className={guard.complaintTripped ? "text-xs text-error" : "text-xs text-foreground-subtle"}>
                {guard.complaintTripped
                  ? "Complaint registrado — breaker global; religar exige ação humana (PRD §21)."
                  : "Qualquer complaint dispara o breaker global (PRD §21)."}
              </p>
            </Card>

            <Card padding="sm" className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold tracking-wide text-foreground-subtle uppercase">Paradas e pulos</h3>
              {hasStops ? (
                <dl className="flex flex-col gap-1 text-xs text-foreground-muted">
                  {[...stopsByReason.entries()]
                    .sort((a, b) => b[1] - a[1])
                    .map(([reason, n]) => (
                      <div key={reason} className="flex justify-between gap-3">
                        <dt>{STOP_REASON_LABELS[reason as StopReason] ?? reason}</dt>
                        <dd className="font-semibold tabular-nums">{fmtInt(n)}</dd>
                      </div>
                    ))}
                  {canceledSends > 0 ? (
                    <div className="flex justify-between gap-3">
                      <dt>envios cancelados</dt>
                      <dd className="font-semibold tabular-nums">{fmtInt(canceledSends)}</dd>
                    </div>
                  ) : null}
                  {failedSends > 0 ? (
                    <div className="flex justify-between gap-3">
                      <dt>envios falhos</dt>
                      <dd className="font-semibold tabular-nums">{fmtInt(failedSends)}</dd>
                    </div>
                  ) : null}
                </dl>
              ) : (
                <p className="text-xs text-foreground-subtle">Nenhuma parada registrada.</p>
              )}
            </Card>
          </div>
        </section>

        <section aria-labelledby="atividades-title">
          <h2 id="atividades-title" className="font-display text-h4 font-bold">
            Últimas atividades
          </h2>
          {recentEvents.length === 0 ? (
            <div className="mt-4">
              <EmptyState>
                Nenhum evento registrado ainda — o polling da API do Resend (<Code>pnpm outbound:sync</Code>) alimenta
                esta lista.
              </EmptyState>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-label="Atividades da campanha"
              className="mt-4 overflow-x-auto rounded-lg border border-border"
            >
              <table className="w-full min-w-[38rem] border-collapse text-small">
                <thead>
                  <tr className="border-b border-border bg-background-secondary/60 text-left">
                    <th scope="col" className={thClass}>
                      Evento
                    </th>
                    <th scope="col" className={thClass}>
                      Passo
                    </th>
                    <th scope="col" className={thClass}>
                      Contato
                    </th>
                    <th scope="col" className={thClass}>
                      Quando
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {/* R10: agrupado por dia (cabeçalho interno), como na aba Atividade. */}
                  {gruposDeEventos.map((grupo) => (
                    <Fragment key={grupo.date}>
                      <tr className="border-b border-border bg-background-secondary/40">
                        <td
                          colSpan={4}
                          className="px-4 py-1.5 text-xs font-semibold tracking-wider text-foreground-muted uppercase"
                        >
                          {grupo.date}
                          <span className="ml-1.5 font-normal text-foreground-subtle tabular-nums">
                            {plural(grupo.rows.length, "evento")}
                          </span>
                        </td>
                      </tr>
                      {grupo.rows.map((event) => {
                        const send = sendsById.get(event.sendId);
                        const contact = send ? contactsById.get(send.contactId) : undefined;
                        return (
                          <tr key={event.id} className="border-b border-border last:border-b-0">
                            <td className="px-4 py-2">
                              <Chip tone={EVENT_TYPE_TONES[event.type] ?? "neutral"}>
                                {EVENT_TYPE_LABELS[event.type] ?? event.type}
                              </Chip>
                            </td>
                            <td className="px-4 py-2 text-foreground-muted uppercase">{send?.stepId ?? "—"}</td>
                            <td className="px-4 py-2">{contact ? <ContactCell contact={contact} /> : "—"}</td>
                            <td className="px-4 py-2 whitespace-nowrap text-foreground-muted tabular-nums">
                              <Quando iso={event.occurredAt} />
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
              {eventosTodos.length > recentEvents.length ? (
                <div className="border-t border-border bg-background-secondary/30 px-3 py-2.5 text-center text-small">
                  <Link
                    href={maisEventosHref}
                    className="font-semibold text-brand-strong underline-offset-2 hover:underline"
                  >
                    Mostrar mais {fmtInt(Math.min(ACTIVITY_LIMIT, eventosTodos.length - recentEvents.length))}
                  </Link>{" "}
                  <span className="text-foreground-subtle tabular-nums">
                    · exibindo {fmtInt(recentEvents.length)} de {fmtInt(eventosTodos.length)}
                  </span>
                </div>
              ) : null}
            </div>
          )}
        </section>

        <section aria-labelledby="respostas-title">
          <h2 id="respostas-title" className="font-display text-h4 font-bold">
            Respostas{" "}
            <span className="font-sans text-xs font-normal text-foreground-subtle">
              (máx. {fmtInt(ACTIVITY_LIMIT)})
            </span>
          </h2>
          {campaignReplies.length === 0 ? (
            <div className="mt-4">
              <EmptyState>
                Nenhuma resposta registrada — registre com <Code>pnpm outbound:reply</Code> ou pela aba Respostas.
              </EmptyState>
            </div>
          ) : (
            <div
              tabIndex={0}
              role="region"
              aria-label="Respostas da campanha"
              className="mt-4 overflow-x-auto rounded-lg border border-border"
            >
              <table className="w-full min-w-[38rem] border-collapse text-small">
                <thead>
                  <tr className="border-b border-border bg-background-secondary/60 text-left">
                    <th scope="col" className={thClass}>
                      Contato
                    </th>
                    <th scope="col" className={thClass}>
                      Classe
                    </th>
                    <th scope="col" className={thClass}>
                      Recebida
                    </th>
                    <th scope="col" className={thClass}>
                      Notas
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {campaignReplies.map((reply) => {
                    const contact = contactsById.get(reply.contactId);
                    return (
                      <tr
                        key={reply.id}
                        className="border-b border-border last:border-b-0 even:bg-background-secondary/25"
                      >
                        <td className="px-4 py-2">{contact ? <ContactCell contact={contact} /> : "—"}</td>
                        <td className="px-4 py-2">
                          <Chip tone={REPLY_CLASS_TONES[reply.classification] ?? "neutral"}>
                            {REPLY_CLASS_LABELS[reply.classification] ?? reply.classification}
                          </Chip>
                        </td>
                        <td className="px-4 py-2 whitespace-nowrap text-foreground-muted tabular-nums">
                          <Quando iso={reply.receivedAt} />
                        </td>
                        <td className="px-4 py-2 text-foreground-muted">{reply.notes ?? "—"}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </ConsoleShell>
  );
}
