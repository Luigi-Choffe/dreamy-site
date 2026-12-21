import type { Metadata } from "next";
import Link from "next/link";
import { cache, Suspense } from "react";
import { forecastCadence } from "@/lib/outbound/agenda-core";
import { requireSession } from "@/lib/outbound/auth";
import { resumoCaixa } from "@/lib/outbound/caixa-core";
import { empresaDoContato } from "@/lib/outbound/cartas-core";
import { envioDeCartasAtivo, MAILBOX_CAP_MAXIMO, tetoConfigurado, tetoDoDia } from "@/lib/outbound/cartas-envio";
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
import { getOutboundEnv, motorAntigoAtivo, sendDateKey } from "@/lib/outbound/config";
import { dailyCap } from "@/lib/outbound/engine";
import { campaignMetrics, stepFunnel } from "@/lib/outbound/metrics";
import { falaDoMork } from "@/lib/outbound/mork-fala";
import { mapaDePesquisa } from "@/lib/outbound/pesquisa";
import {
  coberturaDePesquisa,
  filaDeCartas,
  funil as calcularFunil,
  leadsAptosSemCarta,
  lerEscopo,
  lerPeriodo,
  linhasDosLeads,
  placarDaCarta,
  proximasAcoes,
  ROTULO_PERIODO,
  rodadasDeCalibragem,
  tendencia as calcularTendencia,
  totaisDoEscopo,
  veredito as calcularVeredito,
} from "@/lib/outbound/placar-core";
import { filaDeRespostas } from "@/lib/outbound/resposta-core";
import { SIGNATURE_TEXT } from "@/lib/outbound/signature";
import { consoleHref, demoRequested, type SearchParams } from "../data";
import { SeloDemo } from "../demo-vivo";
import { MorkCrt } from "../mork-crt";
import {
  BounceChip,
  campaignTitle,
  Chip,
  type ChipTone,
  Code,
  fmtDateTime,
  fmtInt,
  fmtPct,
  fmtQuando,
  plural,
} from "../ui";
import { lerAutoLog } from "./auto-log";
import { LotesDeCartas, RespostasDasCartasBloco } from "./cartas";
import { AutoAtualiza, PreviaEmails, type PreviaCampanhaProps } from "./central-client";
import { carregarCentral } from "./dados";
import { Comparacao, fmtTaxaFina, FunilETendencia, PainelDoPlacar, ProximaAcao, Qualidade } from "./placar";
import { RespostasEsperando } from "./respostas";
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
  Glifo,
  IconeTipo,
  LegendaCiclos,
  Medidor,
  Pixel,
  resumoDoCiclo,
  ROTULO,
  ROTULO_ESTADO,
  ROTULO_TIPO,
  Secao,
  TOM_ESTADO,
  type Tom,
  Vazio,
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

/** Uma leitura por request, mesmo com dois pedaços da página pedindo os dados. */
const lerDados = cache(async (isDemo: boolean) => {
  const [data, logTexto] = await Promise.all([carregarCentral(isDemo), lerAutoLog(isDemo)]);
  return { data, logTexto };
});

/**
 * Central (PRD-PROSPECT §6.7): a operação inteira numa tela, só leitura, com o
 * placar da carta única no topo ("estamos indo bem ou não?").
 * Tela cheia, fora da casca de 11 abas do console; atualiza sozinha a cada 30 s.
 * O cabeçalho sai na hora; o resto chega por streaming quando os dados chegam
 * (no banco, quase sempre da memória: dados.ts).
 */
export default async function OutboundCentralPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireSession();

  const sp = await searchParams;
  const isDemo = demoRequested(sp);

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

      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="eyebrow">MORK nas campanhas</span>
            {/* Selo discreto do modo demonstração (e o pulso do demo vivo). */}
            {isDemo ? <SeloDemo sairHref="/interno/outbound/central" /> : null}
          </p>
          <h1 className="mt-2 font-display text-h2 leading-(--leading-display) font-bold tracking-(--tracking-display)">
            Central
          </h1>
          <p className="mt-3 max-w-[60ch] text-body leading-relaxed text-foreground-muted">
            Se a máquina está marcando reuniões, o que fazer agora e tudo o que ela fez, numa tela só. Aqui você
            responde quem respondeu; para o resto da operação, use o console.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Suspense
            fallback={
              <p className="flex items-center gap-2 text-xs text-foreground-muted" role="status">
                <span aria-hidden className="pulse-live size-2 shrink-0 rounded-full bg-brand" />
                lendo os dados
              </p>
            }
          >
            <EstadoDaLeitura isDemo={isDemo} />
          </Suspense>
          <Link
            href={consoleHref("/interno/outbound", isDemo)}
            className="group inline-flex items-center gap-1.5 rounded-full bg-foreground px-4 py-2 text-xs font-semibold text-background shadow-sm transition-[background-color,box-shadow] duration-(--duration-fast) hover:bg-foreground/85 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
          >
            Abrir console
            <span aria-hidden className="transition-transform duration-(--duration-fast) group-hover:translate-x-0.5">
              →
            </span>
          </Link>
        </div>
      </header>

      <Suspense fallback={<EsqueletoDaCentral />}>
        <CorpoDaCentral sp={sp} isDemo={isDemo} />
      </Suspense>
    </div>
  );
}

/** "12 min", "3 h": quanto tempo faz, em poucas letras. */
function duracaoCurta(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 90 ? `${min} min` : `${Math.round(min / 60)} h`;
}

/** Horário da leitura e o botão de atualizar (no cabeçalho). */
async function EstadoDaLeitura({ isDemo }: { isDemo: boolean }) {
  const { data } = await lerDados(isDemo);
  const now = new Date();
  // A hora que a tela mostra é a da última conferência NO BANCO, não a do pedido: com a cota no fim (ou o
  // banco fora) a página responde da memória, e dizer "atualizado agora" escondia dado de horas atrás.
  const conferido = new Date(data.lidoEm);
  const atraso = now.getTime() - conferido.getTime();
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <AutoAtualiza horario={horarioFmt.format(conferido)} iso={now.toISOString()} conferidoIso={data.lidoEm} />
      {data.semConferir ? (
        <p role="status" data-sem-conferir="" className="pl-4 text-[0.6875rem] font-semibold text-warning sm:pl-0">
          banco sem resposta desde {horarioFmt.format(new Date(data.semConferir.desde))}: a tela mostra o que estava em
          memória
        </p>
      ) : (
        <p className="pl-4 text-[0.6875rem] text-foreground-subtle tabular-nums sm:pl-0">
          {atraso > 2 * 60_000
            ? `banco conferido há ${duracaoCurta(atraso)}`
            : data.deCache
              ? "nada mudou no banco desde a última leitura"
              : data.leituraMs !== null
                ? `leitura em ${(data.leituraMs / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s`
                : null}
        </p>
      )}
    </div>
  );
}

/** O que aparece enquanto os dados não chegam: a forma da página, sem número inventado. */
function EsqueletoDaCentral() {
  return (
    <div className="mt-10 flex flex-col gap-6" aria-busy="true">
      <div
        data-theme="dark"
        className="flex min-h-[29rem] items-center justify-center rounded-2xl border border-[#173d27] bg-[#07140d] font-mono text-xs tracking-[0.14em] text-foreground-muted uppercase"
      >
        <span className="flex items-center gap-2">
          <span aria-hidden className="pulse-live size-2 rounded-full bg-brand" />
          Lendo o placar no banco
        </span>
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className={`${CAIXA} h-40 animate-pulse motion-reduce:animate-none`} />
        <div className={`${CAIXA} h-40 animate-pulse motion-reduce:animate-none`} />
      </div>
    </div>
  );
}

async function CorpoDaCentral({ sp, isDemo }: { sp: SearchParams; isDemo: boolean }) {
  const { data, logTexto } = await lerDados(isDemo);
  const now = new Date();
  const env = getOutboundEnv();
  const fuso = env.utcOffset;
  const hojeKey = sendDateKey(now, fuso);

  // ── Ciclos e caixa ─────────────────────────────────────────────────────────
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
  const pendentes = data.sends.filter((s) => s.status === "pending").length;
  // Caixa própria (ADR-029): só o núcleo puro, `caixa-imap` puxa `node:net` e não entra em página.
  const caixa = resumoCaixa(data.inbox, data.sends, {
    agora: now,
    ultimaLeituraEm: data.caixa[0]?.ultimaLeituraEm,
    utcOffset: fuso,
  });
  const breakerAt = data.state.breakerTrippedAt;

  // ── Placar (placar-core.ts) ────────────────────────────────────────────────
  const escopo = lerEscopo(firstString(sp.escopo));
  const periodo = lerPeriodo(firstString(sp.periodo));
  const linhas = linhasDosLeads(data);
  const placar = placarDaCarta(data, now, undefined, linhas);
  const totaisCartas = totaisDoEscopo(data, "cartas", linhas);
  const totaisMolde = totaisDoEscopo(data, "molde", linhas);
  const sinal = calcularVeredito(placar, { breaker: Boolean(breakerAt), molde: totaisMolde });
  const funilAtual = calcularFunil(data, escopo, periodo, now, fuso, linhas);
  const tendenciaAtual = calcularTendencia(data, escopo, periodo, now, fuso, linhas);

  const rodadas = rodadasDeCalibragem(data.letters);
  const fila = filaDeCartas(data.letters);
  const pesquisa = coberturaDePesquisa(
    mapaDePesquisa({
      contacts: data.contacts,
      companies: data.companies,
      pesquisas: data.pesquisas,
      empresaDoContato: (c) => empresaDoContato(c, data.companies),
    }),
    data.pesquisas,
    now,
  );
  const aptos = leadsAptosSemCarta(data.contacts, data.sends, data.letters, data.enrollments);
  const filaResp = filaDeRespostas(data.inbox, data.deals, now);
  const quentes = filaResp.filter((f) => f.quente).length;
  const outrasResp = filaResp.filter((f) => !f.quente && f.estado !== "aguardando-reuniao").length;
  const acoes = proximasAcoes({
    interessadosEsperando: quentes,
    outrasRespostasEsperando: outrasResp,
    breaker: Boolean(breakerAt),
    vigiaAtrasado: caixa.vigiaAtrasado,
    vigiaNuncaLeu: caixa.ultimaLeituraEm === undefined,
    ultimoCicloFalhou: estadoUltimo === "falhou",
    lotesEsperandoAprovacao: fila.lotesEsperandoAprovacao,
    calibragemEsperando: rodadas.filter((r) => r.esperando),
    empresasSemPesquisa: pesquisa.semPesquisa,
    leadsAptos: aptos,
    operador: (data.settings.operadorNome ?? "").split(" ")[0] || "Luigi",
  });

  // ── Saúde do envio pela caixa própria (ADR-027/028) ───────────────────────
  let tetoCfg: number | null = null;
  let erroDoTeto: string | null = null;
  try {
    tetoCfg = tetoConfigurado(process.env.OUTBOUND_MAILBOX_DAILY_CAP);
  } catch (err) {
    erroDoTeto = err instanceof Error ? err.message : String(err);
  }
  const hojeNaCaixa = tetoCfg === null ? null : tetoDoDia(data.sends, now, fuso, tetoCfg);
  const cartasLigadas = envioDeCartasAtivo(process.env.OUTBOUND_CARTAS_ATIVO);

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
      // Demo: store fictício, a previsão não passa pelas travas do envio real.
      simulacao: data.isDemo,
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
  // Motivo repetido em várias campanhas (ex.: o molde inteiro pausado no mesmo dia) aparece uma vez, no topo da lista.
  const porMotivo = new Map<string, number>();
  for (const c of campanhas) porMotivo.set(c.status.motivo, (porMotivo.get(c.status.motivo) ?? 0) + 1);
  const motivoComum = [...porMotivo.entries()].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1])[0];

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

  // ── A fala do MORK (mork-fala.ts): mesmos números do topo, na voz dele ─────
  const fala = falaDoMork({
    agora: now,
    utcOffset: fuso,
    nome: data.settings.operadorNome,
    respostas: { interessados: quentes, outras: outrasResp },
    alertas: {
      breaker: Boolean(breakerAt),
      pendentes,
      cicloPerdido,
      ultimoCicloFalhou: estadoUltimo === "falhou",
      vigiaAtrasado: caixa.vigiaAtrasado,
      vigiaNuncaLeu: caixa.ultimaLeituraEm === undefined,
    },
    reunioes: totaisCartas.reunioes + totaisMolde.reunioes,
    // No demo a operação é encenada: o MORK fala como num dia de envio (o selo DEMO avisa).
    automacao: { armada: data.state.armed || isDemo },
    enviosHoje: { usados: hojeNaCaixa?.usadosHoje ?? 0, limite: hojeNaCaixa?.teto ?? cap },
    proximoCiclo: isDemo ? now : proximoCiclo,
  });

  const semDados = data.contacts.length === 0 && data.sends.length === 0 && data.enrollments.length === 0;
  const respostasNoTopo = filaResp.length > 0;
  const blocoDeRespostas = (
    <Secao
      id="respostas"
      titulo="Respostas esperando você"
      nota="Responder em menos de 1 hora é o que mais converte. Nada sai sem o seu clique."
    >
      <RespostasEsperando data={data} agora={now} utcOffset={fuso} />
    </Secao>
  );
  const noPeriodo = periodo === "tudo" ? "até hoje" : `nos últimos ${ROTULO_PERIODO[periodo]}`;
  const linkEscopo = (e: string) =>
    `${consoleHref("/interno/outbound/central", isDemo, { escopo: e, periodo: "tudo" })}#funil`;

  return (
    <div className="mt-10 flex flex-col gap-12 lg:gap-16">
      {/* 1. O placar: estamos indo bem ou não? */}
      <PainelDoPlacar placar={placar} veredito={sinal} isDemo={isDemo} molde={totaisMolde} />

      {/* 2. O MORK fala o momento; ao lado, o que o Luigi faz agora. */}
      <Secao
        id="agora"
        titulo="Faça agora"
        nota={
          acoes.length > 0
            ? "O MORK lê o momento; o que depende de você vem em ordem de urgência."
            : "O MORK lê o momento. Nada depende de você agora."
        }
      >
        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] xl:items-center xl:gap-10">
          <div className="min-w-0" aria-label="O MORK agora" role="group">
            <MorkCrt tamanho="md" estado={fala.estado} frases={fala.frases} />
          </div>
          <ProximaAcao
            acoes={acoes}
            isDemo={isDemo}
            emDia={
              // O estado verdadeiro: "segue sozinha" só com algum envio automático ligado de fato.
              isDemo || motorAntigoAtivo()
                ? `A máquina segue sozinha. Próximo ciclo ${fmtQuandoRelativo(proximoCiclo.toISOString(), now, fuso)}.`
                : cartasLigadas && data.state.armed
                  ? "Nada pendente para você. As cartas aprovadas saem sozinhas nas janelas do dia."
                  : "Nada pendente para você. Nenhum envio automático está ligado agora: ligar é decisão do dono, no terminal."
            }
          />
        </div>
      </Secao>

      {respostasNoTopo ? blocoDeRespostas : null}

      {/* 3. Carta única contra o molde antigo (linha de base) e o mercado */}
      <Secao
        id="comparacao"
        titulo="Carta única contra o molde antigo"
        nota={`Linha de base: o molde, com ${plural(totaisMolde.enviados, "e-mail enviado", "e-mails enviados")} e ${plural(totaisMolde.reunioes, "reunião", "reuniões")}`}
      >
        <Comparacao cartas={totaisCartas} molde={totaisMolde} />
      </Secao>

      {/* 4. Funil e tendência, com escopo e período */}
      <Secao id="funil" titulo="Funil" nota="De quem recebeu e-mail até a reunião na agenda.">
        <FunilETendencia
          funil={funilAtual}
          tendencia={tendenciaAtual}
          isDemo={isDemo}
          escopo={escopo}
          periodo={periodo}
          vazio={
            escopo === "cartas" ? (
              <Vazio>
                Ainda não há envio de carta única {noPeriodo}. O funil começa no primeiro envio aprovado; para ver o que
                sairia, sem enviar: <Code>pnpm outbound:cartas enviar --dry-run</Code>. Enquanto isso, veja o{" "}
                <Link href={linkEscopo("molde")} scroll={false} className={LINK}>
                  funil do molde antigo
                </Link>
                .
              </Vazio>
            ) : escopo === "molde" ? (
              <Vazio>
                Nenhum e-mail do molde {noPeriodo}: as campanhas antigas foram pausadas em 08/12 e a base descansa até
                junho de 2027.{" "}
                <Link href={linkEscopo("molde")} scroll={false} className={LINK}>
                  Ver o molde em todo o período
                </Link>
                .
              </Vazio>
            ) : (
              <Vazio>
                Nenhum e-mail saiu {noPeriodo}.{" "}
                <Link href={linkEscopo("tudo")} scroll={false} className={LINK}>
                  Ver todo o período
                </Link>
                .
              </Vazio>
            )
          }
        />
      </Secao>

      {/* 5. Qualidade da máquina antes do envio */}
      <Secao
        id="qualidade"
        titulo="Qualidade antes do envio"
        nota="Calibragem, cartas na fila e gancho real. Lote por lote fica recolhido logo abaixo."
      >
        <Qualidade
          rodadas={rodadas}
          fila={fila}
          pesquisa={pesquisa}
          isDemo={isDemo}
          detalhe={<LotesDeCartas letters={data.letters} contacts={data.contacts} isDemo={isDemo} />}
        />
      </Secao>

      {/* 6. Saúde do envio */}
      <Secao id="saude" titulo="Saúde do envio" nota="Caixa própria, bounce, descadastro, vigia e automação.">
        <div className={`${CAIXA} overflow-hidden`}>
          <dl className="-mt-px -ml-px grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3">
            <AgoraItem
              rotulo="Caixa própria hoje"
              tom={erroDoTeto ? "ruim" : undefined}
              valor={
                hojeNaCaixa ? (
                  <>
                    {fmtInt(hojeNaCaixa.usadosHoje)}{" "}
                    <span className="font-sans text-small font-normal text-foreground-muted">
                      de {fmtInt(hojeNaCaixa.teto)}
                    </span>
                  </>
                ) : (
                  "teto inválido"
                )
              }
              detalhe={
                hojeNaCaixa ? (
                  <>
                    rampa na semana {fmtInt(hojeNaCaixa.semana)}, teto de {fmtInt(tetoCfg ?? 0)} (máximo{" "}
                    {fmtInt(MAILBOX_CAP_MAXIMO)}). Envio de cartas{" "}
                    {cartasLigadas ? (
                      "ligado"
                    ) : (
                      <>
                        desligado (<Code>OUTBOUND_CARTAS_ATIVO</Code>)
                      </>
                    )}
                    .
                  </>
                ) : (
                  erroDoTeto
                )
              }
            >
              {hojeNaCaixa ? (
                <Medidor
                  valor={hojeNaCaixa.usadosHoje}
                  limite={hojeNaCaixa.teto}
                  rotulo="Envios de hoje pela caixa própria sobre o teto do dia"
                />
              ) : null}
            </AgoraItem>
            <AgoraItem
              rotulo="Bounce das cartas"
              tom={
                placar.bounceRate === null ? "neutro" : placar.bounceRate > placar.meta.bounceMaximo ? "ruim" : "bom"
              }
              valor={placar.bounceRate === null ? "sem envio" : fmtTaxaFina(placar.bounceRate)}
              detalhe={
                placar.bounceRate === null
                  ? `teto de ${fmtTaxaFina(placar.meta.bounceMaximo)}; o molde fechou em ${fmtTaxaFina(totaisMolde.enviados ? totaisMolde.bounces / totaisMolde.enviados : 0)}`
                  : `${fmtInt(placar.bounces)} de ${fmtInt(placar.enviados)}, teto de ${fmtTaxaFina(placar.meta.bounceMaximo)}`
              }
            />
            <AgoraItem
              rotulo="Descadastros"
              valor={fmtInt(caixa.porTipo.descadastro)}
              detalhe={`pedidos lidos na caixa; ${plural(data.suppressions.length, "endereço", "endereços")} na supressão`}
            />
            <AgoraItem
              rotulo="Vigia da caixa"
              tom={
                caixa.ultimaLeituraEm === undefined
                  ? "neutro"
                  : caixa.vigiaAtrasado
                    ? "atencao"
                    : caixa.aguardandoClassificacao > 0 || caixa.aRevisar > 0
                      ? "atencao"
                      : "bom"
              }
              valor={
                caixa.ultimaLeituraEm === undefined
                  ? "sem leitura"
                  : caixa.vigiaAtrasado
                    ? "atrasado"
                    : caixa.aguardandoClassificacao > 0
                      ? plural(caixa.aguardandoClassificacao, "resposta aguardando", "respostas aguardando")
                      : "em dia"
              }
              detalhe={
                caixa.ultimaLeituraEm === undefined ? (
                  <>
                    o vigia nunca leu a caixa: <Code>pnpm outbound:caixa check</Code>
                  </>
                ) : (
                  <>
                    última leitura {fmtQuandoRelativo(caixa.ultimaLeituraEm, now, fuso)}
                    {caixa.aRevisar > 0 ? ` · ${plural(caixa.aRevisar, "item a revisar", "itens a revisar")}` : ""}
                  </>
                )
              }
            />
            <AgoraItem
              rotulo="Automação"
              tom={breakerAt ? "ruim" : data.state.armed || isDemo ? "bom" : "neutro"}
              valor={breakerAt ? "breaker disparado" : isDemo ? "simulada" : data.state.armed ? "armada" : "desarmada"}
              detalhe={
                breakerAt ? (
                  `${data.state.breakerReason ?? "sem motivo registrado"} · desde ${fmtQuando(breakerAt)}`
                ) : (
                  <>
                    próximo ciclo {fmtQuandoRelativo(proximoCiclo.toISOString(), now, fuso)}{" "}
                    <span className="tabular-nums">({fmtContagem(proximoCiclo.getTime() - now.getTime())})</span>
                    {data.state.armed ? "" : "; roda, mas não envia"}
                    {pendentes > 0 ? ` · ${plural(pendentes, "envio pendente", "envios pendentes")}` : ""}
                  </>
                )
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
          </dl>
        </div>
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

      {/* Daqui para baixo: o detalhe da operação */}
      <nav aria-labelledby="detalhe-titulo" className="flex flex-col gap-4 border-t border-border pt-10 lg:pt-12">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
          <h2
            id="detalhe-titulo"
            className="flex items-center gap-2.5 font-mono text-xs tracking-[0.18em] text-foreground uppercase"
          >
            <Pixel />
            Detalhe da operação
          </h2>
          <p className="text-small text-foreground-muted">Tudo o que a máquina fez, para conferir quando quiser.</p>
        </div>
        <ul className="flex flex-wrap gap-2">
          {[
            ...(respostasNoTopo ? [] : [["respostas", "Respostas"]]),
            ...(semDados
              ? []
              : [
                  ["esteira", "Esteira"],
                  ["cartas", "Resposta das cartas"],
                  ["campanhas", "Campanhas"],
                  ["saindo", "O que está saindo"],
                  ["proximos", "Próximos disparos"],
                  ["linha", "Linha do tempo"],
                ]),
            ...(faixa.length > 0 ? [["ciclos", "Ciclos"]] : []),
          ].map(([alvo, nome]) => (
            <li key={alvo}>
              <a
                href={`#${alvo}`}
                className="inline-flex rounded-full border border-border bg-surface px-3 py-1 text-xs font-semibold text-foreground-muted transition-colors duration-(--duration-fast) hover:border-border-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
              >
                {nome}
              </a>
            </li>
          ))}
        </ul>
      </nav>

      {respostasNoTopo ? null : blocoDeRespostas}

      {semDados ? (
        <Vazio titulo="Ainda não há contatos, inscrições nem envios">
          Comece importando a planilha do Clay:{" "}
          <Code>pnpm outbound:import --file lista.xlsx --origin &quot;Clay run X&quot;</Code>
        </Vazio>
      ) : (
        <>
          {/* 3. Esteira */}
          <Secao id="esteira" titulo="Esteira" nota="Leads únicos em cada etapa, da planilha à reunião.">
            <div className={`${CAIXA} px-5 py-6 lg:px-8 lg:py-7`}>
              <EsteiraFluxo dados={fluxo} />
              <div className="mt-5 border-t border-border pt-4 text-small">
                {fluxo.gargalo ? (
                  <p className="flex items-start gap-2 text-foreground">
                    <Glifo tom="ruim" className="mt-1" />
                    <span>
                      <strong className="font-semibold">
                        Gargalo: de {fluxo.gargalo.deLabel} para {fluxo.gargalo.paraLabel}.
                      </strong>{" "}
                      {fmtInt(fluxo.gargalo.perdidos)} {fluxo.gargalo.perdidos === 1 ? "lead fica" : "leads ficam"} pelo
                      caminho nessa passagem, uma queda de {fmtPct(fluxo.gargalo.queda)}.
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
          <Secao
            id="cartas"
            titulo="Resposta das cartas"
            nota="Respostas de gente por 1.000 envios, por lote, estratégia e convite. Os lotes em si estão em Qualidade."
          >
            <RespostasDasCartasBloco
              letters={data.letters}
              contacts={data.contacts}
              sends={data.sends}
              inbox={data.inbox}
              replies={data.replies}
            />
          </Secao>

          {/* 4. Campanhas */}
          <Secao
            id="campanhas"
            titulo="Campanhas"
            nota={`Próximos envios: previsão para ${HORIZONTE_DIAS} dias${
              foraDaLista > 0
                ? ` · ${plural(foraDaLista, "rascunho sem envio fica", "rascunhos sem envio ficam")} fora da lista`
                : ""
            }`}
          >
            {campanhas.length === 0 ? (
              <Vazio>
                Nenhuma campanha com contatos ainda. Aprove a copy e inscreva:{" "}
                <Code>pnpm outbound:campaign enroll --slug {"<slug>"}</Code>
              </Vazio>
            ) : (
              <ul className={`${CAIXA} divide-y divide-border overflow-hidden`}>
                {motivoComum ? (
                  <li className="flex items-start gap-2.5 bg-background-secondary/60 px-5 py-3 text-xs leading-relaxed text-foreground-muted">
                    <Glifo tom="neutro" className="mt-0.5 size-3.5" />
                    <span>
                      <strong className="font-semibold text-foreground">
                        {plural(motivoComum[1], "campanha", "campanhas")} pelo mesmo motivo:
                      </strong>{" "}
                      {motivoComum[0]}
                    </span>
                  </li>
                ) : null}
                {campanhas.map(({ def, m, status, passos, proximo }) => (
                  <li
                    key={def.slug}
                    className="grid grid-cols-1 gap-x-8 gap-y-4 px-5 py-5 transition-colors duration-(--duration-fast) hover:bg-foreground/[0.015] lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,6.5rem)_minmax(0,8.5rem)] lg:items-start lg:px-6"
                  >
                    <div className="min-w-0">
                      <h3 className="font-display text-[1.0625rem] leading-snug font-bold">
                        <Link
                          href={consoleHref(`/interno/outbound/${def.slug}`, isDemo)}
                          className="rounded-sm underline-offset-4 hover:text-brand-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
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
                      {motivoComum && status.motivo === motivoComum[0] ? null : (
                        <p className="mt-1.5 text-xs leading-relaxed text-foreground-muted">{status.motivo}</p>
                      )}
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
              nota="O texto de cada passo, montado para quem o recebeu por último."
            >
              {previas.length === 0 ? (
                <Vazio>Nenhuma campanha com contatos para mostrar a copy.</Vazio>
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

            <Secao id="proximos" titulo="Próximos disparos" nota="Previsão, recalculada a cada ciclo.">
              {previsao.blockedReason ? (
                <p className="flex items-start gap-2 rounded-lg border border-error/40 bg-error-soft px-4 py-3 text-small text-foreground">
                  <Glifo tom="ruim" className="mt-1" />
                  <span>Sem previsão: a operação está travada ({previsao.blockedReason}).</span>
                </p>
              ) : totalPrevisto === 0 ? (
                <Vazio>
                  Nenhum envio previsto nos próximos {HORIZONTE_DIAS} dias. Para a esteira voltar a andar, inscreva
                  contatos: <Code>pnpm outbound:campaign enroll --slug {"<slug>"}</Code>
                </Vazio>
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
            nota="Tudo o que a máquina fez, agrupado por dia, do mais recente ao mais antigo."
          >
            {diasDoFeed.length === 0 ? (
              <Vazio>
                Nada registrado ainda. Os envios aparecem aqui depois do primeiro ciclo (<Code>pnpm outbound:auto</Code>
                ).
              </Vazio>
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
                      // Leva junto o escopo e o período escolhidos: sem eles o placar voltava ao padrão.
                      href={consoleHref("/interno/outbound/central", isDemo, {
                        linha: String(Math.min(limite + LINHA_PASSO * 2, LINHA_TETO)),
                        ...(firstString(sp.escopo) ? { escopo } : {}),
                        ...(firstString(sp.periodo) ? { periodo } : {}),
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
        <Secao id="ciclos" titulo="Ciclos" nota="Cada execução da automação: seg a sex, 09:05, 12:05 e 15:05.">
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
  );
}
