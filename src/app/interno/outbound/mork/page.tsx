import type { Metadata } from "next";
import Link from "next/link";
import { totaisDoEscopo } from "@/lib/outbound/placar-core";
import { requireSession } from "@/lib/outbound/auth";
import type { AgentActivity } from "@/lib/outbound/types";
import { Aquario } from "../aquario";
import {
  consoleHref,
  demoRequested,
  hrefDaCampanha,
  loadDashboardData,
  rotuloDoSlug,
  type SearchParams,
} from "../data";
import { MorkCrt } from "../mork-crt";
import { FluxoDoAgente } from "./fluxo";
import { BiDaOperacao, GestaoDoTime } from "./gestao";
import { ConsoleShell } from "../shell";
import { AGENT_ACTIVITY_LABELS, Code, EmptyState, fmtDate, fmtDateTime, fmtInt } from "../ui";

/** Sempre dinâmico: lê o store (arquivos ou Postgres) a cada request. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "MORK · outbound · interno",
  robots: { index: false, follow: false },
};

const TIMELINE_LIMIT = 150;

function refLinks(
  activity: AgentActivity,
  isDemo: boolean,
  slugsDoRegistro: ReadonlySet<string>,
): Array<{ href: string; label: string }> {
  const refs = activity.refs;
  if (!refs) return [];
  const links: Array<{ href: string; label: string }> = [];
  if (refs.demandId) links.push({ href: consoleHref("/interno/outbound/demandas", isDemo), label: "demanda" });
  if (refs.campaignSlug)
    links.push({
      href: hrefDaCampanha(refs.campaignSlug, slugsDoRegistro, isDemo),
      label: slugsDoRegistro.has(refs.campaignSlug) ? refs.campaignSlug : rotuloDoSlug(refs.campaignSlug),
    });
  if (refs.contactId)
    links.push({ href: consoleHref(`/interno/outbound/contatos/${refs.contactId}`, isDemo), label: "conta" });
  return links;
}

/** Prestação de contas do MORK: o que o agente e o time fizeram, dia a dia. */
export default async function MorkPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const session = await requireSession();

  const sp = await searchParams;
  const isDemo = demoRequested(sp);
  const data = await loadDashboardData(isDemo);
  const now = new Date().getTime();
  const slugsDoRegistro = new Set(data.defs.map((d) => d.slug));

  // A mesma conta da Central (`totaisDoEscopo`): antes esta aba excluía os devolvidos de "E-mails enviados"
  // e contava só as respostas registradas à mão, e os dois números divergiam da Central.
  const totais = totaisDoEscopo(data, "tudo");
  const enviados = totais.enviados;
  const reunioes = data.deals.filter((d) => d.stage === "reuniao_marcada").length;
  const tarefasConcluidas = data.tasks.filter((t) => t.status === "concluida").length;

  const ordered = [...data.agentActivities].sort((a, b) => b.at.localeCompare(a.at)).slice(0, TIMELINE_LIMIT);
  const groups: Array<{ date: string; rows: AgentActivity[] }> = [];
  for (const activity of ordered) {
    const date = fmtDate(activity.at);
    const last = groups.at(-1);
    if (last && last.date === date) last.rows.push(activity);
    else groups.push({ date, rows: [activity] });
  }

  return (
    <ConsoleShell
      sessionEmail={session.email}
      active="mork"
      data={data}
      title="MORK"
      subtitle="O agente de vendas da Dreamy presta contas aqui: demandas, pipeline, briefings e sugestões."
      headerExtra={
        <MorkCrt
          tamanho="sm"
          px={56}
          estado={data.state.armed || isDemo ? "ok" : "dormindo"}
          rotulo={
            isDemo
              ? "MORK, automação simulada"
              : data.state.armed
                ? "MORK, automação armada"
                : "MORK, automação desarmada"
          }
        />
      }
    >
      <div className="flex flex-col gap-8">
        {/* O antigo cartão "Resumo" morreu por redundância (padrão Apple: nada
            repete): pendentes/andamento vivem nos crachás; 7d vive no BI. */}
        {/* O palco (docs/AQUARIO-VIVO.md): Entrada de dados → Raciocínio → Ações,
            com a lente completa do Aquário no centro e números reais nas pontas. */}
        <section aria-labelledby="mork-fluxo-title">
          <h2 id="mork-fluxo-title" className="font-display text-h4 font-bold">
            Como o time trabalha
          </h2>
          <p className="mt-1 max-w-2xl text-small text-foreground-muted">
            {data.isDemo
              ? "Acompanhe uma carta: o THAO pesquisa, o NIX escreve, a MIRA dá nota, o MORK aprova e o TAY cuida da resposta. Clique em qualquer agente para abrir a ficha."
              : "Dados entram, a rede decide, ações saem. Passe o mouse ou o foco num agente para a ficha; a legenda no pé da rede cita o que ficou registrado no diário."}
          </p>
          <div className="mt-5">
            <FluxoDoAgente
              entrada={{ contatos: data.contacts.length, respostas: totais.respostas }}
              acoes={{ enviados, reunioes, tarefas: tarefasConcluidas }}
              demo={data.isDemo}
            >
              <Aquario data={data} />
            </FluxoDoAgente>
          </div>
        </section>

        {/* Central de gerenciamento do time (pedido do Luigi, 2026-09-02): quem
            está com o quê, entregas por cadeira e o BI da operação — tudo
            derivado dos registros reais (team-bi.ts, puro e testado). */}
        <section aria-labelledby="mork-gestao-title">
          <h2 id="mork-gestao-title" className="font-display text-h4 font-bold">
            Gestão do time
          </h2>
          <p className="mt-1 max-w-2xl text-small text-foreground-muted">
            A carga, as entregas e a estratégia de cada cadeira, direto da fila de demandas e do diário. É assim que uma
            equipe de agentes se gerencia.
          </p>
          <div className="mt-5 flex flex-col gap-4">
            <GestaoDoTime
              demands={data.demands}
              activities={data.agentActivities}
              now={new Date(now)}
              isDemo={isDemo}
            />
            <BiDaOperacao demands={data.demands} activities={data.agentActivities} now={new Date(now)} />
          </div>
        </section>

        <section aria-labelledby="mork-timeline-title">
          <h2 id="mork-timeline-title" className="font-display text-h4 font-bold">
            Diário de bordo
          </h2>
          {ordered.length === 0 ? (
            <div className="mt-3">
              <EmptyState>
                Nada registrado ainda. As ações do MORK (CLI <Code>pnpm outbound:demandas</Code>,{" "}
                <Code>pnpm outbound:crm</Code>) e do console aparecem aqui.
              </EmptyState>
            </div>
          ) : (
            <div className="mt-3 rounded-lg border border-border bg-surface">
              {groups.map((group) => (
                <div key={group.date}>
                  <p className="border-t border-border-strong bg-background-secondary/40 px-4 py-1.5 text-xs font-semibold text-foreground-muted tabular-nums first:border-t-0">
                    {group.date}
                  </p>
                  <ol>
                    {group.rows.map((activity) => (
                      <li
                        key={activity.id}
                        className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-border px-4 py-2.5 transition-colors duration-(--duration-fast) hover:bg-surface-hover"
                      >
                        <span className="w-14 shrink-0 text-xs whitespace-nowrap text-foreground-subtle tabular-nums">
                          {fmtDateTime(activity.at).slice(-5)}
                        </span>
                        {/* Ator vira ponto + texto (verde só para o MORK); tipo vira rótulo mudo. */}
                        <span className="flex shrink-0 items-center gap-1.5 text-xs font-semibold text-foreground-muted">
                          <span
                            aria-hidden
                            className={`size-1.5 rounded-full ${activity.actor === "mork" ? "bg-brand" : "bg-border-strong"}`}
                          />
                          {activity.actor}
                        </span>
                        <span className="shrink-0 text-xs text-foreground-subtle">
                          {AGENT_ACTIVITY_LABELS[activity.kind]}
                        </span>
                        <span className="min-w-0 flex-1 text-small text-foreground">{activity.summary}</span>
                        {refLinks(activity, isDemo, slugsDoRegistro).map((link) => (
                          <Link
                            key={link.href + link.label}
                            href={link.href}
                            className="text-xs text-brand-strong underline-offset-2 hover:underline"
                          >
                            {link.label}
                          </Link>
                        ))}
                      </li>
                    ))}
                  </ol>
                </div>
              ))}
            </div>
          )}
          {data.agentActivities.length > ordered.length ? (
            <p className="mt-2 text-xs text-foreground-subtle">
              Mostrando as {fmtInt(ordered.length)} ações mais recentes de {fmtInt(data.agentActivities.length)}.
            </p>
          ) : null}
        </section>
      </div>
    </ConsoleShell>
  );
}
