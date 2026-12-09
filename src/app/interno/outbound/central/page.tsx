import type { Metadata } from "next";
import Link from "next/link";
import { forecastCadence } from "@/lib/outbound/agenda-core";
import { requireSession } from "@/lib/outbound/auth";
import { resumoCaixa } from "@/lib/outbound/caixa-core";
import {
  agruparPorDia,
  BASE_MINIMA_GARGALO,
  esteira,
  horaLocal,
  linhaDoTempo,
  nextCycle,
  parseAutoLog,
  previaDosPassos,
  previousCycle,
  statusCampanha,
  type SituacaoCampanha,
} from "@/lib/outbound/central-core";
import { getOutboundEnv, sendDateKey } from "@/lib/outbound/config";
import { dailyCap, usedTodayCount } from "@/lib/outbound/engine";
import { evaluateGuardRails } from "@/lib/outbound/guardrails";
import { campaignMetrics, meetingStats, stepFunnel } from "@/lib/outbound/metrics";
import { falaDoMork } from "@/lib/outbound/mork-fala";
import { filaDeRespostas } from "@/lib/outbound/resposta-core";
import { SIGNATURE_TEXT } from "@/lib/outbound/signature";
import { consoleHref, demoRequested, loadDashboardData, type SearchParams } from "../data";
import {
  BounceChip,
  campaignTitle,
  Chip,
  type ChipTone,
  Code,
  EmptyState,
  fmtDateTime,
  fmtInt,
  fmtPct,
  fmtQuando,
  plural,
} from "../ui";
import { MorkCrt } from "../mork-crt";
import { lerAutoLog } from "./auto-log";
import { BlocoCartas } from "./cartas";
import { RespostasEsperando } from "./respostas";
import { AutoAtualiza, PreviaEmails, type PreviaCampanhaProps } from "./central-client";
import {
  AgoraItem,
  CAIXA,
  EsteiraFluxo,
  estadoDoCiclo,
  FaixaDeCiclos,
  fmtContagem,
  fmtDia,
  fmtDiaCabecalho,
  fmtDiaRelativo,
  fmtQuandoRelativo,
  fmtTaxa,
  Glifo,
  IconeTipo,
  LegendaCiclos,
  Medidor,
  resumoDoCiclo,
  ROTULO,
  ROTULO_ESTADO,
  ROTULO_TIPO,
  Secao,
  TOM_ESTADO,
  type Tom,
} from "./secoes";

/** Sempre dinâmico: lê o store e o log local a cada request (e a cada auto-atualização). */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Outbound · central · interno",
  robots: { index: false, follow: false },
};

/** Horizonte da previsão em dias corridos (cobre as duas próximas semanas úteis). */
const HORIZONTE_DIAS = 14;
const DIAS_PREVISTOS = 6;
const CICLOS_NA_FAIXA = 30;
const LINHA_PASSO = 30;
const LINHA_TETO = 400;

const horarioFmt = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

const SITUACAO: Record<SituacaoCampanha, { chip: ChipTone; tom: Tom }> = {
  ativa: { chip: "success", tom: "bom" },
  pausada: { chip: "warning", tom: "atencao" },
  terminada: { chip: "neutral", tom: "neutro" },
  aguardando: { chip: "outline", tom: "neutro" },
};

function firstString(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

const LINK = "font-semibold text-brand-strong underline underline-offset-2 hover:text-foreground";

/**
 * Central (PRD-PROSPECT §6.7): a operação inteira numa tela, só leitura.
 * Tela cheia, fora da casca de 11 abas do console; atualiza sozinha a cada 30 s.
 */
export default async function OutboundCentralPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireSession();

  const sp = await searchParams;
  const isDemo = demoRequested(sp);
  const [data, logTexto] = await Promise.all([loadDashboardData(isDemo), lerAutoLog(isDemo)]);
  const now = new Date();
  const env = getOutboundEnv();
  const fuso = env.utcOffset;
  const hojeKey = sendDateKey(now, fuso);

  // ── Agora ──────────────────────────────────────────────────────────────────
  const ciclos = logTexto ? parseAutoLog(logTexto) : [];
  const ultimoCiclo = ciclos.at(-1);
  const estadoUltimo = ultimoCiclo ? estadoDoCiclo(ultimoCiclo, now) : null;
  const proximoCiclo = nextCycle(now, fuso);
  const cicloEsperado = previousCycle(now, fuso);
  // Ciclo agendado que passou sem deixar registro no log (Mac desligado ou dormindo, por exemplo).
  const cicloPerdido =
    ultimoCiclo !== undefined &&
    now.getTime() - cicloEsperado.getTime() > 2 * 60_000 &&
    Date.parse(ultimoCiclo.startedAt) < cicloEsperado.getTime() - 60_000;
  const cap = dailyCap(data.state, env, now);
  const usados = usedTodayCount(data.sends, now, fuso);
  const pendentes = data.sends.filter((s) => s.status === "pending").length;
  // Caixa própria (ADR-029): só o núcleo puro, `caixa-imap` puxa `node:net` e não entra em página.
  const caixa = resumoCaixa(data.inbox, data.sends, {
    agora: now,
    ultimaLeituraEm: data.caixa[0]?.ultimaLeituraEm,
    utcOffset: fuso,
  });
  const breakerAt = data.state.breakerTrippedAt;

  // ── Resultado ──────────────────────────────────────────────────────────────
  const rails = evaluateGuardRails(data.sends);
  const entregues = data.sends.filter((s) => s.status === "delivered").length;
  // Agendados no Resend e cancelados antes de sair: não contam como enviados, mas explicam a diferença
  // para o total de registros de envio.
  const cancelados = data.sends.filter((s) => s.status === "canceled").length;
  const reunioes = meetingStats(data.deals, data.replies);
  const respostasReais = data.replies.filter((r) => r.classification !== "ooo");
  const foraDoEscritorio = data.replies.length - respostasReais.length;
  const interessados = new Set(data.replies.filter((r) => r.classification === "interested").map((r) => r.contactId))
    .size;
  const taxaResposta = rails.sent > 0 ? respostasReais.length / rails.sent : null;

  // ── Esteira ────────────────────────────────────────────────────────────────
  const fluxo = esteira(data);

  // ── Próximos disparos (mesmo cálculo do motor, simulado dia a dia) ─────────
  const previsao = forecastCadence(
    {
      contacts: data.contacts,
      enrollments: data.enrollments,
      sends: data.sends,
      suppressions: data.suppressions,
      campaignDefs: data.defs,
      runtimes: data.runtimes,
      state: data.state,
      env,
      now,
    },
    HORIZONTE_DIAS,
  );
  const diasPrevistos = previsao.days
    .filter((dia) => dia.items.length > 0)
    .slice(0, DIAS_PREVISTOS)
    .map((dia) => {
      const grupos = new Map<string, { slug: string; stepId: string; n: number }>();
      for (const item of dia.items) {
        const chave = `${item.campaignSlug}|${item.stepId}`;
        const grupo = grupos.get(chave) ?? { slug: item.campaignSlug, stepId: item.stepId, n: 0 };
        grupo.n += 1;
        grupos.set(chave, grupo);
      }
      return { dateKey: dia.dateKey, total: dia.items.length, grupos: [...grupos.values()].sort((a, b) => b.n - a.n) };
    });
  const diasSemEnvio = previsao.days.filter((dia) => dia.items.length === 0 && dia.dateKey > hojeKey).length;
  const fimDoHorizonte = previsao.days.at(-1)?.dateKey;
  const totalPrevisto = previsao.days.reduce((n, d) => n + d.items.length, 0);
  const proximoDiaUtil = previsao.days.find((d) => d.dateKey > hojeKey);
  const naFilaDoResend = data.sends.filter(
    (s) => s.status === "scheduled" && s.scheduledAt && Date.parse(s.scheduledAt) > now.getTime(),
  ).length;

  // ── Campanhas ──────────────────────────────────────────────────────────────
  const tituloPorSlug = new Map(data.defs.map((d) => [d.slug, campaignTitle(d)]));
  const todas = data.defs.map((def) => {
    const runtime = data.runtimes.find((r) => r.slug === def.slug);
    const m = campaignMetrics(def.slug, data);
    const proximo = previsao.days
      .map((d) => ({ dateKey: d.dateKey, n: d.items.filter((item) => item.campaignSlug === def.slug).length }))
      .find((d) => d.n > 0);
    return {
      def,
      m,
      status: statusCampanha(def, runtime, data.enrollments),
      passos: stepFunnel(def, data),
      proximo,
    };
  });
  // Só campanha que existe na operação: com envio, inscrito, aprovação ou pausa.
  const campanhas = todas
    .filter((c) => c.m.sent > 0 || c.m.enrollmentsTotal > 0 || c.status.situacao !== "aguardando")
    .sort((a, b) => b.m.sent - a.m.sent);
  const foraDaLista = todas.length - campanhas.length;

  // ── O que está saindo ──────────────────────────────────────────────────────
  const previas: PreviaCampanhaProps[] = campanhas.map(({ def, m, status }) => ({
    slug: def.slug,
    titulo: campaignTitle(def),
    situacao: status.rotulo,
    enviados: m.sent,
    passos: previaDosPassos(def, data.sends, data.contacts).map((passo, i) => {
      const d = passo.destinatario;
      const anterior = def.steps[i - 1]?.id.toUpperCase();
      return {
        stepId: passo.stepId,
        quando:
          i === 0 || !anterior
            ? "primeiro e-mail da cadência"
            : `${plural(passo.offsetDays, "dia", "dias")} depois do ${anterior}`,
        assunto: passo.assunto,
        corpo: passo.corpo,
        destinatario: d ? [d.primeiroNome, d.cargo, d.empresa].filter(Boolean).join(" · ") : null,
        enviadoEm: passo.enviadoEm ? fmtQuando(passo.enviadoEm) : null,
        enviados: passo.enviados,
        palavrasTotal: passo.palavrasTotal,
        palavrasPessoais: passo.palavrasPessoais,
      };
    }),
  }));

  // ── Linha do tempo ─────────────────────────────────────────────────────────
  const limiteRaw = Number.parseInt(firstString(sp.linha) ?? "", 10);
  const limite = Number.isFinite(limiteRaw) ? Math.min(Math.max(limiteRaw, LINHA_PASSO), LINHA_TETO) : LINHA_PASSO;
  // Um item a mais só para saber se ainda há o que mostrar.
  const feed = linhaDoTempo(data, ciclos, limite + 1, fuso);
  const haMais = feed.length > limite;
  const diasDoFeed = agruparPorDia(feed.slice(0, limite));

  // ── Ciclos ─────────────────────────────────────────────────────────────────
  const faixa = ciclos.slice(-CICLOS_NA_FAIXA);
  const estados = faixa.map((c) => estadoDoCiclo(c, now));
  const okNaFaixa = estados.filter((e) => e === "ok").length;
  const falhasNaFaixa = estados.filter((e) => e === "falhou").length;
  const ultimaFalha = [...faixa].reverse().find((c) => estadoDoCiclo(c, now) === "falhou");

  // ── A fala do MORK (mork-fala.ts): mesmos números do Agora, na voz dele ─────
  const fila = filaDeRespostas(data.inbox, data.deals, now);
  const fala = falaDoMork({
    agora: now,
    utcOffset: fuso,
    nome: data.settings.operadorNome,
    respostas: {
      interessados: fila.filter((f) => f.quente).length,
      outras: fila.filter((f) => !f.quente && f.estado !== "aguardando-reuniao").length,
    },
    alertas: {
      breaker: Boolean(breakerAt),
      pendentes,
      cicloPerdido,
      ultimoCicloFalhou: estadoUltimo === "falhou",
      vigiaAtrasado: caixa.vigiaAtrasado,
      vigiaNuncaLeu: caixa.ultimaLeituraEm === undefined,
    },
    reunioes: reunioes.geradas,
    automacao: { armada: data.state.armed },
    enviosHoje: { usados, limite: cap },
    proximoCiclo,
  });

  const semDados = data.contacts.length === 0 && data.sends.length === 0 && data.enrollments.length === 0;

  return (
    <div data-app="console" className="mx-auto w-full max-w-[86rem] px-4 py-6 sm:px-6 sm:py-8 lg:px-10 lg:py-10">
      {/* Luz ambiente (decorativa): a mesma do console, para o vidro ter o que desfocar. */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            "radial-gradient(50rem 30rem at 12% -6%, rgb(70 235 126 / 0.08), transparent 60%), radial-gradient(44rem 26rem at 88% 10%, rgb(70 235 126 / 0.05), transparent 65%)",
        }}
      />

      {data.isDemo ? (
        <div className="mb-6 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-warning/60 bg-warning/10 px-4 py-2.5 text-small text-foreground">
          <span className="rounded-full bg-warning px-2 py-0.5 text-xs font-bold tracking-wide text-background uppercase">
            Demo
          </span>
          <span>
            Dados simulados por <Code>pnpm outbound:demo</Code>. Nenhum número aqui é real.
          </span>
          <Link href="/interno/outbound/central" className={LINK}>
            Sair do modo demo
          </Link>
        </div>
      ) : null}

      <header className="flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
        <div className="min-w-0">
          <p className="eyebrow">{data.settings.empresaNome} · MORK nas campanhas</p>
          <h1 className="mt-1.5 font-display text-h2 font-bold">Central</h1>
          <p className="mt-2 max-w-[62ch] text-small text-foreground-muted">
            Tudo o que a máquina fez, está fazendo e vai fazer nas campanhas, numa tela só. Aqui você responde quem
            respondeu; para o resto da operação, use o console.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <AutoAtualiza horario={horarioFmt.format(now)} iso={now.toISOString()} />
          <Link
            href={consoleHref("/interno/outbound", isDemo)}
            className="text-xs text-foreground-muted underline underline-offset-2 hover:text-foreground"
          >
            abrir console
          </Link>
        </div>
      </header>

      {/* O MORK em pessoa: monitor de tubo falando o resumo do momento. */}
      <section aria-label="O MORK agora" className="mt-6">
        <MorkCrt tamanho="lg" estado={fala.estado} frases={fala.frases} />
      </section>

      <div className="mt-10 flex flex-col gap-10 lg:gap-12">
        {/* 0. Respostas esperando você (PRD-PROSPECT §6.6): o que vira reunião vem antes de tudo. */}
        <Secao
          id="respostas"
          titulo="Respostas esperando você"
          nota="Responder em menos de 1 hora é o que mais converte. Nada sai sem o seu clique."
        >
          <RespostasEsperando data={data} agora={now} utcOffset={fuso} />
        </Secao>

        {/* 1. Agora */}
        <Secao id="agora" titulo="Agora">
          <dl
            className={`${CAIXA} grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-6 lg:divide-x`}
          >
            <AgoraItem
              rotulo="Automação"
              tom={data.state.armed ? "bom" : "neutro"}
              valor={data.state.armed ? "armada" : "desarmada"}
              detalhe={
                data.state.armed ? (
                  data.state.armedAt ? (
                    `desde ${fmtQuando(data.state.armedAt)}`
                  ) : (
                    "envia sozinha nos ciclos"
                  )
                ) : (
                  <>
                    nada sai até armar: <Code>pnpm outbound:arm arm --confirm</Code>
                  </>
                )
              }
            />
            <AgoraItem
              rotulo="Breaker"
              tom={breakerAt ? "ruim" : "bom"}
              valor={breakerAt ? "disparado" : "ok"}
              detalhe={
                breakerAt
                  ? `${data.state.breakerReason ?? "sem motivo registrado"} · desde ${fmtQuando(breakerAt)}`
                  : pendentes > 0
                    ? `${plural(pendentes, "envio pendente", "envios pendentes")} de um run interrompido`
                    : "nenhuma trava de segurança ativa"
              }
            />
            {ultimoCiclo && estadoUltimo ? (
              <AgoraItem
                rotulo="Último ciclo"
                tom={TOM_ESTADO[estadoUltimo]}
                valor={`${fmtQuandoRelativo(ultimoCiclo.startedAt, now, fuso)}, ${ROTULO_ESTADO[estadoUltimo]}`}
                detalhe={resumoDoCiclo(ultimoCiclo, estadoUltimo)}
              />
            ) : (
              <AgoraItem
                rotulo="Último ciclo"
                tom="neutro"
                valor="sem registro"
                detalhe="o log da automação só existe na máquina onde ela roda"
              />
            )}
            <AgoraItem
              rotulo="Próximo ciclo"
              valor={fmtQuandoRelativo(proximoCiclo.toISOString(), now, fuso)}
              detalhe={
                <>
                  <span className="tabular-nums">{fmtContagem(proximoCiclo.getTime() - now.getTime())}</span>
                  {data.state.armed ? "" : " · roda, mas não envia (desarmada)"}
                </>
              }
            />
            <AgoraItem
              rotulo="Envios hoje"
              valor={
                <>
                  {fmtInt(usados)}{" "}
                  <span className="font-sans text-small font-normal text-foreground-muted">de {fmtInt(cap)}</span>
                </>
              }
            >
              <Medidor valor={usados} limite={cap} rotulo="Envios de hoje sobre o limite do dia" />
            </AgoraItem>
            <AgoraItem
              rotulo="Caixa de respostas"
              tom={
                caixa.ultimaLeituraEm === undefined
                  ? "neutro"
                  : caixa.aguardandoClassificacao > 0 || caixa.aRevisar > 0 || caixa.vigiaAtrasado
                    ? "atencao"
                    : "bom"
              }
              valor={
                caixa.aguardandoClassificacao > 0
                  ? plural(caixa.aguardandoClassificacao, "resposta aguardando", "respostas aguardando")
                  : caixa.ultimaLeituraEm === undefined
                    ? "sem leitura"
                    : "nada aguardando"
              }
              detalhe={
                caixa.ultimaLeituraEm === undefined ? (
                  <>
                    o vigia nunca leu a caixa: <Code>pnpm outbound:caixa check</Code>
                  </>
                ) : (
                  <>
                    {caixa.vigiaAtrasado ? "vigia atrasado, " : ""}última leitura{" "}
                    {fmtQuandoRelativo(caixa.ultimaLeituraEm, now, fuso)}
                    {caixa.aRevisar > 0 ? ` · ${plural(caixa.aRevisar, "item a revisar", "itens a revisar")}` : ""}
                  </>
                )
              }
            />
          </dl>
          {cicloPerdido ? (
            <p className="mt-3 flex items-start gap-2 rounded-lg border border-warning/50 bg-warning-soft px-4 py-2.5 text-small text-foreground">
              <Glifo tom="atencao" className="mt-1" />
              <span>
                Não há registro do ciclo agendado para {fmtQuandoRelativo(cicloEsperado.toISOString(), now, fuso)}. O
                último que rodou foi o de {fmtQuandoRelativo(ultimoCiclo.startedAt, now, fuso)}.
              </span>
            </p>
          ) : null}
        </Secao>

        {semDados ? (
          <EmptyState>
            Ainda não há contatos, inscrições nem envios. Comece importando a planilha do Clay:{" "}
            <Code>pnpm outbound:import --file lista.xlsx --origin &quot;Clay run X&quot;</Code>
          </EmptyState>
        ) : (
          <>
            {/* 2. Resultado */}
            <Secao id="resultado" titulo="Resultado" nota="a régua que decide tudo é reunião marcada">
              <div className={CAIXA}>
                <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
                  <div className="px-6 py-6 lg:px-8 lg:py-8">
                    <p className={ROTULO}>Reuniões marcadas</p>
                    <p className="mt-2 font-display text-[clamp(5rem,3.5rem+6vw,8.5rem)] leading-[0.85] font-bold tracking-tight text-foreground">
                      {fmtInt(reunioes.geradas)}
                    </p>
                    <p className="mt-4 text-small text-foreground-muted">
                      {reunioes.geradas === 0
                        ? "Nenhum negócio chegou a reunião marcada até agora."
                        : `${plural(reunioes.realizadas, "já realizada", "já realizadas")}.`}
                    </p>
                  </div>
                  <dl className="grid grid-cols-1 divide-y divide-border border-t border-border sm:grid-cols-3 sm:divide-x sm:divide-y-0 lg:border-t-0 lg:border-l">
                    <ResultadoItem
                      rotulo="Interessados"
                      valor={fmtInt(interessados)}
                      detalhe="leads que responderam com interesse"
                    />
                    <ResultadoItem
                      rotulo="Respostas"
                      valor={fmtInt(respostasReais.length)}
                      detalhe={
                        foraDoEscritorio > 0
                          ? `de gente, fora ${plural(foraDoEscritorio, "aviso automático", "avisos automáticos")} de ausência`
                          : "de gente, nenhum aviso automático na conta"
                      }
                    />
                    <ResultadoItem
                      rotulo="Taxa de resposta"
                      valor={taxaResposta === null ? "n/d" : fmtTaxa(taxaResposta)}
                      detalhe={
                        taxaResposta === null
                          ? "nenhum e-mail enviado ainda"
                          : `${plural(respostasReais.length, "resposta")} em ${fmtInt(rails.sent)} enviados`
                      }
                    />
                  </dl>
                </div>
                <p className="border-t border-border px-6 py-3.5 text-small text-foreground lg:px-8">
                  De <strong className="font-semibold tabular-nums">{fmtInt(rails.sent)}</strong> e-mails enviados,{" "}
                  <strong className="font-semibold tabular-nums">{fmtInt(entregues)}</strong> foram entregues,{" "}
                  <strong className="font-semibold tabular-nums">{fmtInt(respostasReais.length)}</strong>{" "}
                  {respostasReais.length === 1 ? "teve resposta" : "tiveram resposta"} e{" "}
                  <strong className="font-semibold">
                    {reunioes.geradas === 0
                      ? "nenhum virou reunião"
                      : `${fmtInt(reunioes.geradas)} ${reunioes.geradas === 1 ? "virou reunião" : "viraram reunião"}`}
                  </strong>
                  . Bounce de {fmtPct(rails.bounceRate)}.
                  {cancelados > 0 ? (
                    <span className="text-foreground-muted">
                      {" "}
                      Outros <span className="tabular-nums">{fmtInt(cancelados)}</span>{" "}
                      {cancelados === 1 ? "foi agendado e cancelado" : "foram agendados e cancelados"} antes de sair e
                      não entram na conta.
                    </span>
                  ) : null}
                </p>
              </div>
            </Secao>

            {/* 3. Esteira */}
            <Secao id="esteira" titulo="Esteira" nota="leads únicos em cada etapa, da planilha à reunião">
              <div className={`${CAIXA} px-5 py-6 lg:px-6`}>
                <EsteiraFluxo dados={fluxo} />
                <div className="mt-5 border-t border-border pt-4 text-small">
                  {fluxo.gargalo ? (
                    <p className="flex items-start gap-2 text-foreground">
                      <Glifo tom="ruim" className="mt-1" />
                      <span>
                        <strong className="font-semibold">
                          Gargalo: de {fluxo.gargalo.deLabel} para {fluxo.gargalo.paraLabel}.
                        </strong>{" "}
                        {fmtInt(fluxo.gargalo.perdidos)} {fluxo.gargalo.perdidos === 1 ? "lead fica" : "leads ficam"}{" "}
                        pelo caminho nessa passagem, uma queda de {fmtPct(fluxo.gargalo.queda)}.
                      </span>
                    </p>
                  ) : (
                    <p className="text-foreground-muted">Nenhuma queda entre etapas ainda.</p>
                  )}
                  <p className="mt-2 text-xs text-foreground-subtle">
                    O gargalo é a maior queda proporcional entre etapas vizinhas. Passagem que parte de menos de{" "}
                    {BASE_MINIMA_GARGALO} leads não disputa: a amostra é pequena demais para apontar culpado. E2 a E4
                    ainda crescem enquanto a cadência roda.
                  </p>
                </div>
              </div>
            </Secao>

            {/* Cartas: lotes de carta única e o que o Calibrador já aprendeu (PRD-PROSPECT §12) */}
            <Secao id="cartas" titulo="Cartas" nota="carta única por lead: lotes, revisão e a sua calibragem">
              <BlocoCartas
                letters={data.letters}
                contacts={data.contacts}
                sends={data.sends}
                inbox={data.inbox}
                replies={data.replies}
                isDemo={isDemo}
              />
            </Secao>

            {/* 4. Campanhas */}
            <Secao
              id="campanhas"
              titulo="Campanhas"
              nota={`próximos envios: previsão para ${HORIZONTE_DIAS} dias${
                foraDaLista > 0
                  ? ` · ${plural(foraDaLista, "rascunho sem envio fica", "rascunhos sem envio ficam")} fora da lista`
                  : ""
              }`}
            >
              {campanhas.length === 0 ? (
                <EmptyState>
                  Nenhuma campanha com contatos ainda. Aprove a copy e inscreva:{" "}
                  <Code>pnpm outbound:campaign enroll --slug {"<slug>"}</Code>
                </EmptyState>
              ) : (
                <ul className={`${CAIXA} divide-y divide-border`}>
                  {campanhas.map(({ def, m, status, passos, proximo }) => (
                    <li
                      key={def.slug}
                      className="grid grid-cols-1 gap-x-6 gap-y-4 px-5 py-4 lg:grid-cols-[minmax(0,15rem)_minmax(0,1fr)_minmax(0,6.5rem)_minmax(0,9.5rem)] lg:items-start"
                    >
                      <div className="min-w-0">
                        <h3 className="font-display text-body leading-snug font-bold">
                          <Link
                            href={consoleHref(`/interno/outbound/${def.slug}`, isDemo)}
                            className="underline-offset-2 hover:text-brand-strong hover:underline"
                          >
                            {campaignTitle(def)}
                          </Link>
                        </h3>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <Chip tone={SITUACAO[status.situacao].chip}>
                            <Glifo tom={SITUACAO[status.situacao].tom} className="size-3" />
                            {status.rotulo}
                          </Chip>
                        </p>
                        <p className="mt-1.5 text-xs text-foreground-muted">{status.motivo}</p>
                      </div>

                      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
                        {passos.map((passo) => (
                          <div key={passo.stepId} className="min-w-0">
                            <dt className={ROTULO}>{passo.stepId}</dt>
                            <dd
                              className={`mt-1 font-display text-body leading-none font-bold tabular-nums ${
                                passo.sent === 0 ? "text-foreground-subtle" : "text-foreground"
                              }`}
                            >
                              {fmtInt(passo.sent)}
                              <span className="ml-1 font-sans text-xs font-normal text-foreground-subtle">
                                {passo.sent === 1 ? "enviado" : "enviados"}
                              </span>
                            </dd>
                            <dd className="mt-1 text-xs text-foreground-muted tabular-nums">
                              <span className="whitespace-nowrap">
                                {fmtInt(passo.delivered)} {passo.delivered === 1 ? "entregue" : "entregues"},
                              </span>{" "}
                              <span
                                className={`whitespace-nowrap ${passo.replies > 0 ? "font-semibold text-foreground" : ""}`}
                              >
                                {plural(passo.replies, "resposta")}
                              </span>
                            </dd>
                          </div>
                        ))}
                      </dl>

                      <div className="grid grid-cols-2 gap-x-4 lg:contents">
                        <div className="min-w-0">
                          <p className={ROTULO}>Bounce</p>
                          {m.rails.sent > 0 ? (
                            <>
                              <p className="mt-1">
                                <BounceChip rate={m.rails.bounceRate} sample={m.rails.sent} />
                              </p>
                              <p className="mt-1 text-xs text-foreground-muted tabular-nums">
                                {fmtInt(m.rails.bounced)} de {fmtInt(m.rails.sent)}
                              </p>
                            </>
                          ) : (
                            <p className="mt-1 text-xs text-foreground-subtle">sem envios</p>
                          )}
                        </div>

                        <div className="min-w-0">
                          <p className={ROTULO}>Próximos envios</p>
                          {proximo ? (
                            <>
                              <p className="mt-1 font-display text-body leading-none font-bold text-foreground tabular-nums">
                                {fmtInt(proximo.n)}
                              </p>
                              <p className="mt-1 text-xs text-foreground-muted">
                                {fmtDiaRelativo(proximo.dateKey, hojeKey)}
                              </p>
                            </>
                          ) : (
                            <p className="mt-1 text-xs text-foreground-subtle">nada previsto</p>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Secao>

            {/* 5 e 6. O que está saindo + Próximos disparos */}
            <div className="grid grid-cols-1 gap-10 xl:grid-cols-[minmax(0,7fr)_minmax(0,4fr)] xl:gap-8">
              <Secao
                id="saindo"
                titulo="O que está saindo"
                nota="o texto de cada passo, montado para quem o recebeu por último"
              >
                {previas.length === 0 ? (
                  <EmptyState>Nenhuma campanha com contatos para mostrar a copy.</EmptyState>
                ) : (
                  <>
                    <PreviaEmails campanhas={previas} assinatura={SIGNATURE_TEXT} />
                    <p className="mt-3 text-xs text-foreground-subtle">
                      Montado agora com a copy atual de <Code>src/content/outbound</Code>. Se a copy mudou depois do
                      envio, quem recebeu antes leu a versão anterior. Do contato aparecem só primeiro nome, cargo e
                      empresa.
                    </p>
                  </>
                )}
              </Secao>

              <Secao id="proximos" titulo="Próximos disparos" nota="previsão, recalculada a cada ciclo">
                {previsao.blockedReason ? (
                  <p className="flex items-start gap-2 rounded-lg border border-error/40 bg-error-soft px-4 py-3 text-small text-foreground">
                    <Glifo tom="ruim" className="mt-1" />
                    <span>Sem previsão: a operação está travada ({previsao.blockedReason}).</span>
                  </p>
                ) : totalPrevisto === 0 ? (
                  <EmptyState>
                    Nenhum envio previsto nos próximos {HORIZONTE_DIAS} dias. Para a esteira voltar a andar, inscreva
                    contatos: <Code>pnpm outbound:campaign enroll --slug {"<slug>"}</Code>
                  </EmptyState>
                ) : (
                  <div className={`${CAIXA} px-5 py-4`}>
                    <p className="text-small text-foreground">
                      <strong className="font-display text-h4 font-bold tabular-nums">
                        {fmtInt(proximoDiaUtil?.items.length ?? 0)}
                      </strong>{" "}
                      {proximoDiaUtil
                        ? `previstos para ${fmtDiaRelativo(proximoDiaUtil.dateKey, hojeKey)} (${fmtDia(proximoDiaUtil.dateKey)})`
                        : "previstos para o próximo dia útil"}
                    </p>
                    <ol className="mt-4 flex flex-col gap-3.5">
                      {diasPrevistos.map((dia) => (
                        <li key={dia.dateKey}>
                          <div className="flex items-baseline justify-between gap-3 text-small">
                            <span className="font-semibold text-foreground">
                              {dia.dateKey === hojeKey ? "hoje, ainda por sair" : fmtDia(dia.dateKey)}
                            </span>
                            <span className="font-semibold text-foreground tabular-nums">{fmtInt(dia.total)}</span>
                          </div>
                          <div className="mt-1.5">
                            <Medidor
                              valor={dia.total}
                              limite={Math.max(cap, 1)}
                              rotulo={`Envios previstos em ${fmtDia(dia.dateKey)} sobre o limite do dia`}
                            />
                          </div>
                          <p className="mt-1.5 text-xs text-foreground-muted">
                            {dia.grupos
                              .map(
                                (g) =>
                                  `${fmtInt(g.n)} ${g.stepId.toUpperCase()} · ${tituloPorSlug.get(g.slug) ?? g.slug}`,
                              )
                              .join(", ")}
                          </p>
                        </li>
                      ))}
                    </ol>
                    {diasSemEnvio > 0 && fimDoHorizonte ? (
                      <p className="mt-3.5 text-xs text-foreground-muted">
                        {diasSemEnvio === 1 ? "No outro dia útil" : `Nos outros ${fmtInt(diasSemEnvio)} dias úteis`} até{" "}
                        {fmtDia(fimDoHorizonte)} não há envio previsto.
                      </p>
                    ) : null}
                    <p className="mt-4 border-t border-border pt-3 text-xs text-foreground-subtle">
                      Barra cheia é o limite de {fmtInt(cap)} envios por dia.
                      {naFilaDoResend > 0
                        ? ` ${plural(naFilaDoResend, "e-mail já está", "e-mails já estão")} na fila do Resend com hora marcada.`
                        : ""}{" "}
                      Respostas, pausas e supressões mudam a conta.{" "}
                      <Link href={consoleHref("/interno/outbound/agenda", isDemo)} className={LINK}>
                        Ver a agenda
                      </Link>
                    </p>
                  </div>
                )}
              </Secao>
            </div>

            {/* 7. Linha do tempo */}
            <Secao
              id="linha"
              titulo="Linha do tempo"
              nota="tudo o que a máquina fez, agrupado, do mais recente ao mais antigo"
            >
              {diasDoFeed.length === 0 ? (
                <EmptyState>
                  Nada registrado ainda. Os envios aparecem aqui depois do primeiro ciclo (
                  <Code>pnpm outbound:auto</Code>).
                </EmptyState>
              ) : (
                <div className={`${CAIXA} overflow-hidden`}>
                  {diasDoFeed.map((dia) => (
                    <section key={dia.dateKey} aria-label={fmtDiaCabecalho(dia.dateKey, hojeKey)}>
                      <h3 className="border-b border-border bg-background-secondary/50 px-5 py-2 font-sans text-xs font-semibold text-foreground-muted first-letter:uppercase">
                        {fmtDiaCabecalho(dia.dateKey, hojeKey)}
                      </h3>
                      <ul className="divide-y divide-border">
                        {dia.itens.map((item) => (
                          <li
                            key={item.id}
                            className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 px-5 py-2.5"
                          >
                            <IconeTipo tipo={item.tipo} tom={item.tom} />
                            <div className="min-w-0 pt-0.5 lg:flex lg:items-baseline lg:gap-x-4">
                              <p className="text-small font-medium text-foreground">
                                <span className="sr-only">{ROTULO_TIPO[item.tipo]}: </span>
                                {item.titulo}
                              </p>
                              {item.detalhe ? (
                                <p className="min-w-0 text-xs text-foreground-muted">{item.detalhe}</p>
                              ) : null}
                            </div>
                            <time
                              dateTime={item.at}
                              title={fmtDateTime(item.at)}
                              className="pt-1 text-xs whitespace-nowrap text-foreground-subtle tabular-nums"
                            >
                              {horaLocal(item.at, fuso)}
                            </time>
                          </li>
                        ))}
                      </ul>
                    </section>
                  ))}
                  {haMais && limite < LINHA_TETO ? (
                    <p className="border-t border-border bg-background-secondary/30 px-5 py-2.5 text-center text-small">
                      <Link
                        href={consoleHref("/interno/outbound/central", isDemo, {
                          linha: String(Math.min(limite + LINHA_PASSO * 2, LINHA_TETO)),
                        })}
                        scroll={false}
                        className={LINK}
                      >
                        Mostrar registros mais antigos
                      </Link>
                    </p>
                  ) : null}
                </div>
              )}
            </Secao>
          </>
        )}

        {/* 8. Ciclos (só onde o log local existe) */}
        {faixa.length > 0 ? (
          <Secao id="ciclos" titulo="Ciclos" nota="cada execução da automação: seg a sex, 09:05, 12:05 e 15:05">
            <div className={`${CAIXA} px-5 py-5`}>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                <p className="text-small text-foreground">
                  Últimos {fmtInt(faixa.length)} ciclos:{" "}
                  <strong className="font-semibold tabular-nums">{fmtInt(okNaFaixa)}</strong>{" "}
                  {okNaFaixa === 1 ? "concluído" : "concluídos"},{" "}
                  <strong className="font-semibold tabular-nums">{fmtInt(falhasNaFaixa)}</strong>{" "}
                  {falhasNaFaixa === 1 ? "falhou" : "falharam"}.
                </p>
                <LegendaCiclos />
              </div>
              <FaixaDeCiclos
                ciclos={faixa}
                agora={now}
                utcOffset={fuso}
                padrao={
                  ultimaFalha
                    ? `Última falha: ${fmtQuandoRelativo(ultimaFalha.startedAt, now, fuso)}, ${resumoDoCiclo(ultimaFalha, "falhou")}.`
                    : "Nenhuma falha nesta faixa."
                }
              />
              <details className="mt-2 text-small">
                <summary className="cursor-pointer text-xs font-semibold text-foreground-muted underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                  Ver os ciclos em tabela
                </summary>
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Ciclos da automação em tabela"
                  className="mt-3 overflow-x-auto rounded-lg border border-border"
                >
                  <table className="w-full min-w-[44rem] text-xs">
                    <thead>
                      <tr className="text-left text-foreground-subtle">
                        {["Início", "Resultado", "Sync", "Plano", "Disparados", "O que aconteceu"].map((coluna) => (
                          <th key={coluna} scope="col" className="px-3 py-2 font-semibold tracking-wide uppercase">
                            {coluna}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[...faixa].reverse().map((ciclo) => {
                        const estado = estadoDoCiclo(ciclo, now);
                        return (
                          <tr key={ciclo.startedAt} className="border-t border-border align-top">
                            <td className="px-3 py-2 whitespace-nowrap text-foreground tabular-nums">
                              {fmtQuando(ciclo.startedAt)}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                                <Glifo tom={TOM_ESTADO[estado]} className="size-3.5" />
                                {ROTULO_ESTADO[estado]}
                              </span>
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-foreground-muted tabular-nums">
                              {ciclo.syncConsultados === null
                                ? "não rodou"
                                : `${fmtInt(ciclo.syncConsultados)} consultados, ${plural(ciclo.syncFalhas ?? 0, "falha")}`}
                            </td>
                            <td className="px-3 py-2 whitespace-nowrap text-foreground-muted tabular-nums">
                              {ciclo.planItems === null ? "não rodou" : plural(ciclo.planItems, "item", "itens")}
                            </td>
                            <td className="px-3 py-2 text-foreground-muted tabular-nums">{fmtInt(ciclo.sent)}</td>
                            <td className="px-3 py-2 text-foreground-muted">{resumoDoCiclo(ciclo, estado)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          </Secao>
        ) : null}
      </div>
    </div>
  );
}

/** Número secundário do Resultado (par dt/dd; usar dentro de <dl>). */
function ResultadoItem({ rotulo, valor, detalhe }: { rotulo: string; valor: string; detalhe: string }) {
  return (
    <div className="min-w-0 px-6 py-5 lg:py-8">
      <dt className={ROTULO}>{rotulo}</dt>
      <dd className="mt-2 font-display text-h2 leading-none font-bold text-foreground">{valor}</dd>
      <dd className="mt-2.5 text-xs text-foreground-muted">{detalhe}</dd>
    </div>
  );
}
