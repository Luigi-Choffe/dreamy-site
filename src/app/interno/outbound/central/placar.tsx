import Link from "next/link";
import type { ReactNode } from "react";
import { MERCADO_TAXA_DE_RESPOSTA } from "@/lib/outbound/meta-central";
import {
  AMOSTRA_MINIMA_BOUNCE,
  ESCOPOS,
  fmtEsperado,
  PERIODOS,
  ROTULO_ESCOPO,
  ROTULO_PERIODO,
  type Acao,
  type CoberturaDePesquisa,
  type Escopo,
  type EstadoDoVeredito,
  type FilaDeCartas,
  type Funil,
  type Periodo,
  type Placar,
  type Regua,
  type RodadaDeCalibragem,
  type Tendencia,
  type Totais,
  type Veredito,
} from "@/lib/outbound/placar-core";
import { cn } from "@/lib/utils/cn";
import { consoleHref } from "../data";
import { Code, fmtInt, plural } from "../ui";
import { Numero, TendenciaInterativa } from "./placar-client";
import s from "./placar.module.css";
import { CAIXA, Comando, fmtDiaMes, Glifo, ROTULO, type Tom } from "./secoes";

/**
 * O placar da Central: a resposta para "estamos indo bem ou não?" em cinco
 * segundos, e o que fazer a seguir. Server Components; os números que contam e
 * a leitura da tendência vêm de placar-client.tsx.
 *
 * Forma: o veredito é texto com glifo (forma + cor + palavra, nunca só cor);
 * cada meta é uma régua de bala (barra = o que temos, risco = o ritmo esperado
 * hoje, fim do trilho = a meta do piloto). Comparações em escala própria por
 * medida, nunca dois eixos no mesmo gráfico.
 */

const LINK =
  "rounded-sm font-semibold text-brand-strong underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

const pctFmt = (casas: number) =>
  new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: casas, maximumFractionDigits: casas });

/** Taxa pequena ganha casas: 2 em 1.444 é 0,14%, não 0%. */
export function fmtTaxaFina(rate: number): string {
  if (rate === 0) return "0%";
  if (rate < 0.01) return pctFmt(2).format(rate);
  return pctFmt(1).format(rate);
}

const TOM_DO_VEREDITO: Record<EstadoDoVeredito, Tom> = {
  bom: "bom",
  atencao: "atencao",
  ruim: "ruim",
  cedo: "neutro",
  "sem-placar": "neutro",
};

const COR_DO_VEREDITO: Record<EstadoDoVeredito, string> = {
  bom: "text-success",
  atencao: "text-warning",
  ruim: "text-error",
  cedo: "text-foreground",
  "sem-placar": "text-foreground",
};

const PALAVRA_DO_VEREDITO: Record<EstadoDoVeredito, string> = {
  bom: "verde",
  atencao: "amarelo",
  ruim: "vermelho",
  cedo: "cinza",
  "sem-placar": "cinza",
};

// ─── Painel do placar (escuro, fósforo do MORK) ──────────────────────────────

interface LinkDaRegua {
  href: string;
  /** O que o clique abre, para o leitor de tela. */
  destino: string;
}

/**
 * Régua de bala: barra = valor atual; risco claro = o que já era de esperar hoje
 * pelo ritmo da meta; fim do trilho = a meta do piloto (ou o maior dos três).
 */
function ReguaDaMeta({
  rotulo,
  regua,
  ritmo = true,
  link,
}: {
  rotulo: string;
  regua: Regua;
  ritmo?: boolean;
  link: LinkDaRegua;
}) {
  const dominio = Math.max(regua.meta, regua.atual, ritmo ? regua.esperado : 0, 1);
  const pctAtual = (regua.atual / dominio) * 100;
  const pctEsperado = (regua.esperado / dominio) * 100;
  const pctMeta = (regua.meta / dominio) * 100;
  // Compara com o esperado como é mostrado (uma casa): 1 contra "1,0" não é atraso.
  const atrasado = ritmo && regua.esperado >= 1 && regua.atual < Math.round(regua.esperado * 10) / 10;
  const resumo = ritmo
    ? `${rotulo}: ${fmtInt(regua.atual)} de ${fmtInt(regua.meta)}. Esperado a esta altura: ${fmtEsperado(regua.esperado)}.`
    : `${rotulo}: ${fmtInt(regua.atual)} de ${fmtInt(regua.meta)}.`;
  return (
    <Link
      href={link.href}
      aria-label={`${resumo} Abrir ${link.destino}.`}
      className="group block rounded-lg px-3 py-3 transition-colors duration-(--duration-fast) hover:bg-white/[0.04] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
    >
      <div className="flex items-baseline justify-between gap-4">
        <p className="text-small font-semibold text-foreground-muted group-hover:text-foreground">{rotulo}</p>
        <p className="text-foreground">
          <Numero valor={regua.atual} className="font-display text-h3 leading-none font-bold" />
          <span className="ml-1.5 text-small text-foreground-muted">
            de <span className="tabular-nums">{fmtInt(regua.meta)}</span>
          </span>
        </p>
      </div>
      <div className="relative mt-2 h-2.5" aria-hidden>
        <div className="absolute inset-y-0 left-0 rounded-full bg-white/[0.09]" style={{ width: `${pctMeta}%` }} />
        {regua.atual > 0 ? (
          <div
            className="absolute inset-y-0 left-0 rounded-full bg-brand shadow-[0_0_12px_rgb(70_235_126/0.55)] motion-safe:transition-[width] motion-safe:duration-700"
            style={{ width: `${Math.max(pctAtual, 1.5)}%` }}
          />
        ) : null}
        {ritmo && regua.esperado > 0 ? (
          <div
            className="absolute -inset-y-1 w-[3px] -translate-x-1/2 rounded-full bg-foreground"
            style={{ left: `${Math.min(pctEsperado, 100)}%` }}
          />
        ) : null}
      </div>
      <p className="mt-1.5 flex flex-wrap justify-between gap-x-4 text-xs text-foreground-muted">
        {ritmo ? (
          <span className={atrasado ? "text-warning" : undefined}>
            esperado hoje: <span className="tabular-nums">{fmtEsperado(regua.esperado)}</span>
            {atrasado ? " (abaixo do ritmo)" : ""}
          </span>
        ) : (
          <span>piloto da carta única</span>
        )}
        <span
          aria-hidden
          className="inline-flex items-center gap-1 text-foreground-subtle transition-[color,translate] duration-(--duration-fast) group-hover:translate-x-0.5 group-hover:text-brand group-focus-visible:text-brand"
        >
          detalhe
          <svg viewBox="0 0 12 12" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="1.8">
            <path d="m4.5 2.5 3.5 3.5-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </span>
      </p>
    </Link>
  );
}

export function PainelDoPlacar({
  placar,
  veredito,
  isDemo,
  regraAberta,
  molde,
}: {
  placar: Placar;
  veredito: Veredito;
  isDemo: boolean;
  regraAberta?: boolean;
  /** Linha de base que a carta única precisa bater. */
  molde?: Totais;
}) {
  const v = veredito;
  const href = (p: string) => consoleHref(p, isDemo);
  return (
    <section
      aria-labelledby="placar-titulo"
      data-theme="dark"
      className={cn(
        s.painel,
        "relative isolate overflow-hidden rounded-2xl border border-[#173d27] text-foreground shadow-[0_30px_60px_-30px_rgb(4_30_16/0.6)]",
      )}
    >
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,6fr)_minmax(0,7fr)]">
        <div className="flex flex-col justify-between gap-6 px-6 py-7 sm:px-8 lg:py-9">
          <div>
            <h2 id="placar-titulo" className="font-mono text-xs tracking-[0.18em] text-brand uppercase">
              Estamos indo bem?
            </h2>
            <p className="mt-4 flex items-center gap-3.5">
              <span className={cn("relative grid place-items-center", COR_DO_VEREDITO[v.estado])}>
                <span aria-hidden className="absolute size-12 rounded-full bg-current opacity-15 blur-md" />
                <Glifo tom={TOM_DO_VEREDITO[v.estado]} className="relative size-9" />
              </span>
              <span
                className={cn(
                  "font-display text-[clamp(2.25rem,1.6rem+2.4vw,3.6rem)] leading-[0.95] font-bold tracking-tight",
                  COR_DO_VEREDITO[v.estado],
                )}
              >
                {v.titulo}
                <span className="sr-only"> (sinal {PALAVRA_DO_VEREDITO[v.estado]})</span>
              </span>
            </p>
            <p className="mt-4 max-w-[52ch] text-body leading-relaxed text-foreground">{v.porque}</p>
          </div>
          {molde && molde.enviados > 0 ? (
            <div>
              <p className="font-mono text-xs tracking-[0.18em] text-foreground-muted uppercase">
                A carta precisa bater o molde
              </p>
              <dl className="mt-3 grid grid-cols-3 gap-3">
                {[
                  { rotulo: "respondem", valor: molde.respostasPor100 },
                  { rotulo: "positivas", valor: molde.interessadosPor100 },
                  { rotulo: "reuniões", valor: molde.reunioesPor100 },
                ].map((m) => (
                  <div key={m.rotulo} className="rounded-lg border border-white/[0.08] bg-white/[0.03] px-3 py-2.5">
                    <dt className="text-xs text-foreground-muted">{m.rotulo}</dt>
                    <dd className="mt-0.5 font-display text-h4 leading-none font-bold text-foreground tabular-nums">
                      {fmtTaxaFina((m.valor ?? 0) / 100)}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-foreground-subtle">
                Por e-mail enviado, no molde antigo ({fmtInt(molde.enviados)} e-mails).
              </p>
            </div>
          ) : null}
          <details className="group/regra text-xs text-foreground-muted" open={regraAberta}>
            <summary className="w-fit cursor-pointer rounded-sm font-semibold underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
              Como o sinal é decidido
            </summary>
            <ol className="mt-2 max-w-[60ch] list-decimal space-y-1 pl-4 leading-relaxed">
              <li>Breaker disparado: vermelho.</li>
              <li>Nenhuma carta enviada: cinza, sem placar.</li>
              <li>
                Bounce das cartas acima de {fmtTaxaFina(placar.meta.bounceMaximo)}, com {AMOSTRA_MINIMA_BOUNCE} envios
                ou mais: vermelho.
              </li>
              <li>Reuniões ou interessados no ritmo esperado ou acima: verde.</li>
              <li>Ritmo esperado de interessados ainda abaixo de 1: cinza, cedo para julgar.</li>
              <li>Interessados em metade do ritmo ou mais: amarelo. Menos que isso: vermelho.</li>
            </ol>
            <p className="mt-2 max-w-[60ch] leading-relaxed">
              Ritmo esperado = meta dividida pelos {fmtInt(placar.meta.leads)} leads do piloto, vezes os leads que já
              tiveram tempo de responder (cada um conta inteiro {fmtInt(placar.meta.diasDeMaturacao)} dias depois da
              primeira carta). A meta fica em <Code>src/lib/outbound/meta-central.ts</Code>.
            </p>
          </details>
        </div>

        <div className="border-t border-white/[0.07] px-3 py-5 sm:px-5 lg:border-t-0 lg:border-l lg:py-7">
          <p className="px-3 font-mono text-xs tracking-[0.18em] text-foreground-muted uppercase">
            Carta única contra a meta do piloto
          </p>
          <div className="mt-2 flex flex-col">
            <ReguaDaMeta
              rotulo="Reuniões marcadas"
              regua={placar.reunioes}
              link={{ href: href("/interno/outbound/pipeline"), destino: "o pipeline de negócios" }}
            />
            <ReguaDaMeta
              rotulo="Interessados"
              regua={placar.interessados}
              link={{ href: "#respostas", destino: "as respostas esperando você" }}
            />
            <ReguaDaMeta
              rotulo="Responderam"
              regua={placar.respostas}
              link={{ href: href("/interno/outbound/respostas"), destino: "todas as respostas" }}
            />
            <ReguaDaMeta
              rotulo="Leads alcançados"
              regua={placar.leads}
              ritmo={false}
              link={{ href: href("/interno/outbound/contatos"), destino: "os contatos" }}
            />
          </div>
          <p className="mt-2 flex items-center gap-2 px-3 text-xs text-foreground-subtle">
            <span aria-hidden className="inline-block h-2 w-5 rounded-full bg-brand" /> o que temos
            <span aria-hidden className="ml-2 inline-block h-3 w-[3px] rounded-full bg-foreground" /> ritmo esperado
            hoje
            <span aria-hidden className="ml-2 inline-block h-2 w-5 rounded-full bg-white/[0.12]" /> meta
          </p>
        </div>
      </div>
    </section>
  );
}

// ─── Próxima ação ────────────────────────────────────────────────────────────

const TOM_DA_ACAO: Record<Acao["tom"], Tom> = { urgente: "ruim", atencao: "atencao", rotina: "neutro" };
const PALAVRA_DA_ACAO: Record<Acao["tom"], string> = { urgente: "urgente", atencao: "atenção", rotina: "rotina" };

export function ProximaAcao({ acoes, isDemo, emDia }: { acoes: Acao[]; isDemo: boolean; emDia: ReactNode }) {
  if (acoes.length === 0) {
    return (
      <div className={cn(CAIXA, "flex h-full items-start gap-3 px-5 py-5")}>
        <Glifo tom="bom" className="mt-1" />
        <div>
          <p className="font-display text-[1.0625rem] font-bold">Nada esperando você agora.</p>
          <p className="mt-1 text-small text-foreground-muted">{emDia}</p>
        </div>
      </div>
    );
  }
  return (
    <ol className={cn(CAIXA, "flex h-full flex-col divide-y divide-border overflow-hidden")}>
      {acoes.slice(0, 4).map((a, i) => (
        <li
          key={a.id}
          className={cn(
            "group relative grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 px-5 py-4 transition-colors duration-(--duration-fast)",
            a.href && "hover:bg-foreground/[0.025]",
          )}
        >
          {a.tom === "urgente" ? (
            <span aria-hidden className="absolute inset-y-3 left-0 w-[3px] rounded-r-full bg-error" />
          ) : null}
          <span className="flex flex-col items-center gap-1.5 pt-1">
            <Glifo tom={TOM_DA_ACAO[a.tom]} className="size-4" />
            <span className="font-mono text-[0.6875rem] leading-none text-foreground-subtle tabular-nums">
              {String(i + 1).padStart(2, "0")}
            </span>
          </span>
          <div className="min-w-0">
            <p className="font-display text-[1.0625rem] leading-snug font-bold text-foreground">
              <span className="sr-only">{PALAVRA_DA_ACAO[a.tom]}: </span>
              {a.href ? (
                <Link
                  href={
                    a.href.startsWith("#")
                      ? a.href
                      : consoleHref(a.href.split("?")[0] as string, isDemo, paramsDe(a.href))
                  }
                  className="rounded-sm underline-offset-4 after:absolute after:inset-0 hover:text-brand-strong hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {a.titulo}
                  <span
                    aria-hidden
                    className="ml-1 inline-block transition-transform duration-(--duration-fast) group-hover:translate-x-0.5"
                  >
                    →
                  </span>
                </Link>
              ) : (
                a.titulo
              )}
            </p>
            <p className="mt-1 text-small leading-relaxed text-foreground-muted">{a.detalhe}</p>
            {a.comando ? <Comando className="relative z-10 mt-2.5">{a.comando}</Comando> : null}
          </div>
        </li>
      ))}
    </ol>
  );
}

function paramsDe(href: string): Record<string, string> {
  const q = href.split("?")[1];
  return q ? Object.fromEntries(new URLSearchParams(q)) : {};
}

// ─── Carta única x molde antigo x mercado ────────────────────────────────────

interface LinhaComparada {
  rotulo: string;
  valor: number | null;
  detalhe: string;
  tom: "carta" | "molde";
}

function PainelComparado({
  titulo,
  linhas,
  mercado,
}: {
  titulo: string;
  linhas: LinhaComparada[];
  mercado?: { min: number; max: number };
}) {
  const dominio = Math.max(...linhas.map((l) => l.valor ?? 0), mercado?.max ?? 0) || 1;
  return (
    <div className="min-w-0 px-5 py-5 lg:px-6">
      <p className={ROTULO}>{titulo}</p>
      <ul className="mt-4 flex flex-col gap-4">
        {linhas.map((l) => (
          <li key={l.rotulo}>
            <div className="flex items-baseline justify-between gap-3">
              <span
                className={cn(
                  "text-small",
                  l.tom === "carta" ? "font-semibold text-foreground" : "text-foreground-muted",
                )}
              >
                {l.rotulo}
              </span>
              <span className="font-display text-h4 leading-none font-bold text-foreground tabular-nums">
                {l.valor === null ? (
                  <span className="font-sans text-xs font-normal text-foreground-subtle">sem envio ainda</span>
                ) : (
                  fmtTaxaFina(l.valor / 100)
                )}
              </span>
            </div>
            <span className="mt-2 block h-1.5 rounded-full bg-foreground/[0.06]" aria-hidden>
              {l.valor !== null && l.valor > 0 ? (
                <div
                  className={cn(
                    "h-full rounded-full motion-safe:transition-[width] motion-safe:duration-700",
                    l.tom === "carta" ? "bg-brand-strong" : "bg-foreground/45",
                  )}
                  style={{ width: `${Math.max((l.valor / dominio) * 100, 1.5)}%` }}
                />
              ) : null}
            </span>
            <span className="mt-1 block text-xs text-foreground-subtle">{l.detalhe}</span>
          </li>
        ))}
        {mercado ? (
          <li>
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-small text-foreground-muted">Mercado (referência externa)</span>
              <span className="text-small font-semibold text-foreground tabular-nums">
                {fmtTaxaFina(mercado.min / 100)} a {fmtTaxaFina(mercado.max / 100)}
              </span>
            </div>
            <span className="relative mt-2 block h-1.5 rounded-full bg-foreground/[0.06]" aria-hidden>
              <div
                className="absolute inset-y-0 rounded-full border border-foreground-muted bg-[repeating-linear-gradient(135deg,var(--foreground-subtle)_0_2px,transparent_2px_5px)]"
                style={{
                  left: `${(mercado.min / dominio) * 100}%`,
                  width: `${Math.max(((mercado.max - mercado.min) / dominio) * 100, 3)}%`,
                }}
              />
            </span>
            <span className="mt-1 block text-xs text-foreground-subtle">mediana de resposta, dado de fornecedor</span>
          </li>
        ) : (
          <li className="text-xs text-foreground-subtle">Mercado: sem número publicado no PRD para esta medida.</li>
        )}
      </ul>
    </div>
  );
}

export function Comparacao({ cartas, molde }: { cartas: Totais; molde: Totais }) {
  // O plural vai junto: "reunião" + "s" dava "0 reuniãos".
  const det = (t: Totais, n: number, coisa: string, coisas?: string) =>
    t.enviados === 0
      ? "nenhum e-mail enviado"
      : `${plural(n, coisa, coisas)} em ${plural(t.enviados, "e-mail", "e-mails")}`;
  return (
    <div className={CAIXA}>
      <div className="grid grid-cols-1 divide-y divide-border md:grid-cols-3 md:divide-x md:divide-y-0">
        <PainelComparado
          titulo="Taxa de resposta"
          linhas={[
            {
              rotulo: "Carta única",
              valor: cartas.respostasPor100,
              detalhe: det(cartas, cartas.respostas, "resposta"),
              tom: "carta",
            },
            {
              rotulo: "Molde antigo",
              valor: molde.respostasPor100,
              detalhe: det(molde, molde.respostas, "resposta"),
              tom: "molde",
            },
          ]}
          mercado={{ min: MERCADO_TAXA_DE_RESPOSTA.minima * 100, max: MERCADO_TAXA_DE_RESPOSTA.maxima * 100 }}
        />
        <PainelComparado
          titulo="Resposta positiva"
          linhas={[
            {
              rotulo: "Carta única",
              valor: cartas.interessadosPor100,
              detalhe: det(cartas, cartas.interessados, "interessado"),
              tom: "carta",
            },
            {
              rotulo: "Molde antigo",
              valor: molde.interessadosPor100,
              detalhe: det(molde, molde.interessados, "interessado"),
              tom: "molde",
            },
          ]}
        />
        <PainelComparado
          titulo="Reuniões por 100 enviados"
          linhas={[
            {
              rotulo: "Carta única",
              valor: cartas.reunioesPor100,
              detalhe: det(cartas, cartas.reunioes, "reunião", "reuniões"),
              tom: "carta",
            },
            {
              rotulo: "Molde antigo",
              valor: molde.reunioesPor100,
              detalhe: det(molde, molde.reunioes, "reunião", "reuniões"),
              tom: "molde",
            },
          ]}
        />
      </div>
      <p className="border-t border-border px-5 py-3.5 text-xs leading-relaxed text-foreground-subtle lg:px-6">
        Tudo por 100 e-mails enviados; cada pessoa conta uma vez. A referência de mercado é dado de fornecedor,
        correlacional ({MERCADO_TAXA_DE_RESPOSTA.fonte}; {MERCADO_TAXA_DE_RESPOSTA.ondeLer}). Com taxa abaixo de 1%,
        poucas centenas de envios não provam diferença: a leitura firme é por 1.000 envios, aos 21 dias.
      </p>
    </div>
  );
}

// ─── Funil e tendência ───────────────────────────────────────────────────────

function Seletor<T extends string>({
  rotulo,
  opcoes,
  atual,
  nomes,
  href,
}: {
  rotulo: string;
  opcoes: readonly T[];
  atual: T;
  nomes: Record<T, string>;
  href: (v: T) => string;
}) {
  return (
    <nav aria-label={rotulo} className="flex items-center gap-2">
      <span className={ROTULO}>{rotulo}</span>
      <ul className="flex rounded-full border border-border bg-background-secondary/70 p-0.5">
        {opcoes.map((o) => (
          <li key={o}>
            <Link
              href={href(o)}
              scroll={false}
              aria-current={o === atual ? "true" : undefined}
              className={cn(
                "block rounded-full px-3 py-1 text-xs font-semibold whitespace-nowrap transition-colors duration-(--duration-fast) focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus",
                o === atual ? "bg-foreground text-background" : "text-foreground-muted hover:text-foreground",
              )}
            >
              {nomes[o]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function FunilETendencia({
  funil,
  tendencia,
  isDemo,
  escopo,
  periodo,
  vazio,
}: {
  funil: Funil;
  tendencia: Tendencia;
  isDemo: boolean;
  escopo: Escopo;
  periodo: Periodo;
  vazio: ReactNode;
}) {
  const href = (extra: Record<string, string>) =>
    `${consoleHref("/interno/outbound/central", isDemo, { escopo, periodo, ...extra })}#funil`;
  const topo = funil.etapas[0]?.n ?? 0;
  const ultima = tendencia.pontos.length - 1;
  const colunas = tendencia.pontos.map((p) => fmtDiaMes(p.inicio));
  const colunasLongas = tendencia.pontos.map((p) =>
    tendencia.granularidade === "dia"
      ? `dia ${fmtDiaMes(p.inicio)}`
      : `semana de ${fmtDiaMes(p.inicio)} a ${fmtDiaMes(p.fim)}`,
  );
  return (
    <div className={CAIXA}>
      <div className="flex flex-wrap items-center gap-x-8 gap-y-3 border-b border-border px-5 py-3 lg:px-6">
        <Seletor
          rotulo="Mostrar"
          opcoes={ESCOPOS}
          atual={escopo}
          nomes={ROTULO_ESCOPO}
          href={(v) => href({ escopo: v })}
        />
        <Seletor
          rotulo="Período"
          opcoes={PERIODOS}
          atual={periodo}
          nomes={ROTULO_PERIODO}
          href={(v) => href({ periodo: v })}
        />
      </div>
      {topo === 0 ? (
        <div className="p-4 lg:p-5">{vazio}</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]">
          <div className="px-5 py-5 lg:px-6">
            <p className={ROTULO}>
              Funil{" "}
              {funil.desde
                ? `de quem recebeu o primeiro e-mail desde ${fmtDiaMes(funil.desde)}`
                : "de todos os leads alcançados"}
            </p>
            <ol className="mt-4 flex flex-col gap-3">
              {funil.etapas.map((e, i) => (
                <li
                  key={e.id}
                  className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)_minmax(0,6.5rem)] items-center gap-x-3"
                >
                  <span className="text-small text-foreground">{e.rotulo}</span>
                  <span className="h-5 rounded-[4px] bg-foreground/[0.05]" aria-hidden>
                    {e.n > 0 ? (
                      <span
                        className="block h-full rounded-[4px] bg-brand-strong motion-safe:transition-[width] motion-safe:duration-700"
                        style={{ width: `${Math.max((e.n / topo) * 100, 1)}%` }}
                      />
                    ) : null}
                  </span>
                  <span className="text-right">
                    <Numero valor={e.n} className="font-display text-body font-bold text-foreground" />
                    <span className="block text-xs text-foreground-muted tabular-nums">
                      {e.daAnterior === null
                        ? i === 0
                          ? `${plural(funil.emails, "e-mail", "e-mails")}`
                          : "sem base"
                        : `${fmtTaxaFina(e.daAnterior)} da anterior`}
                    </span>
                  </span>
                </li>
              ))}
            </ol>
            <p className="mt-4 text-xs text-foreground-subtle">
              Pessoas, não e-mails: cada etapa é parte da anterior. Quem entrou no fim do período ainda está no começo
              da sequência, então as últimas etapas crescem com o tempo.
            </p>
          </div>
          <div className="border-t border-border px-5 py-5 lg:border-t-0 lg:border-l lg:px-6">
            <p className={ROTULO}>{tendencia.granularidade === "dia" ? "Dia a dia" : "Semana a semana"}</p>
            <div className="mt-3">
              <TendenciaInterativa
                colunas={colunas}
                colunasLongas={colunasLongas}
                colunaAtual={ultima}
                series={[
                  { id: "enviados", rotulo: "E-mails enviados", valores: tendencia.pontos.map((p) => p.enviados) },
                  { id: "respostas", rotulo: "Respostas", valores: tendencia.pontos.map((p) => p.respostas) },
                  { id: "interessados", rotulo: "Interessados", valores: tendencia.pontos.map((p) => p.interessados) },
                  { id: "reunioes", rotulo: "Reuniões", valores: tendencia.pontos.map((p) => p.reunioes) },
                ]}
              />
            </div>
            <details className="mt-3 text-xs">
              <summary className="w-fit cursor-pointer rounded-sm font-semibold text-foreground-muted underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                Ver em tabela
              </summary>
              <div
                tabIndex={0}
                role="region"
                aria-label="Tendência em tabela"
                className="mt-2 max-h-72 overflow-auto rounded-lg border border-border"
              >
                <table className="w-full min-w-[26rem] text-xs">
                  <thead>
                    <tr className="text-left">
                      {[
                        tendencia.granularidade === "dia" ? "Dia" : "Semana",
                        "E-mails",
                        "Respostas",
                        "Interessados",
                        "Reuniões",
                      ].map((c, i) => (
                        <th key={c} scope="col" className={cn(ROTULO, "px-3 py-2", i > 0 && "text-right")}>
                          {c}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...tendencia.pontos].reverse().map((p) => (
                      <tr key={p.inicio} className="border-t border-border tabular-nums">
                        <th scope="row" className="px-3 py-1.5 text-left font-normal text-foreground">
                          {tendencia.granularidade === "dia"
                            ? fmtDiaMes(p.inicio)
                            : `${fmtDiaMes(p.inicio)} a ${fmtDiaMes(p.fim)}`}
                        </th>
                        <td className="px-3 py-1.5 text-right">{fmtInt(p.enviados)}</td>
                        <td className="px-3 py-1.5 text-right">{fmtInt(p.respostas)}</td>
                        <td className="px-3 py-1.5 text-right">{fmtInt(p.interessados)}</td>
                        <td className="px-3 py-1.5 text-right">{fmtInt(p.reunioes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Qualidade antes do envio ────────────────────────────────────────────────

function CartaoDeQualidade({ titulo, children, rodape }: { titulo: string; children: ReactNode; rodape?: ReactNode }) {
  return (
    <div className={cn(CAIXA, "flex min-w-0 flex-col")}>
      <div className="flex-1 px-5 py-5">
        <p className={ROTULO}>{titulo}</p>
        <div className="mt-4">{children}</div>
      </div>
      {rodape ? (
        <div className="border-t border-border px-5 py-3.5 text-xs leading-relaxed text-foreground-muted">{rodape}</div>
      ) : null}
    </div>
  );
}

/** Barra de 100% em partes, com espaço de 2px entre elas; a legenda carrega os números. */
function BarraEmPartes({ partes, rotulo }: { partes: Array<{ n: number; classe: string }>; rotulo: string }) {
  const total = partes.reduce((a, p) => a + p.n, 0);
  return (
    <div
      role="img"
      aria-label={rotulo}
      className="flex h-2.5 w-full gap-[2px] overflow-hidden rounded-full bg-foreground/[0.06]"
    >
      {total > 0
        ? partes
            .filter((p) => p.n > 0)
            .map((p, i) => (
              <span
                key={i}
                className={cn("h-full first:rounded-l-full last:rounded-r-full", p.classe)}
                style={{ width: `${(p.n / total) * 100}%` }}
              />
            ))
        : null}
    </div>
  );
}

function Legenda({ itens }: { itens: Array<{ rotulo: string; n: number; classe: string }> }) {
  return (
    <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-foreground-muted">
      {itens.map((i) => (
        <li key={i.rotulo} className="flex items-center gap-1.5">
          <span aria-hidden className={cn("inline-block size-2.5 rounded-[3px]", i.classe)} />
          {i.rotulo} <span className="font-semibold text-foreground tabular-nums">{fmtInt(i.n)}</span>
        </li>
      ))}
    </ul>
  );
}

export function Qualidade({
  rodadas,
  fila,
  pesquisa,
  isDemo,
  detalhe,
}: {
  rodadas: RodadaDeCalibragem[];
  fila: FilaDeCartas;
  pesquisa: CoberturaDePesquisa;
  isDemo: boolean;
  /** Os lotes um a um, recolhidos sob os cartões (o detalhe dos mesmos totais). */
  detalhe?: ReactNode;
}) {
  const calibrar = (lote: string) => consoleHref("/interno/outbound/calibrar", isDemo, { lote });
  const partesDaFila = [
    { rotulo: "enviadas", n: fila.porStatus.enviada, classe: "bg-foreground" },
    { rotulo: "aprovadas", n: fila.porStatus.aprovada, classe: "bg-brand-strong" },
    { rotulo: "em draft", n: fila.porStatus.draft, classe: "bg-foreground-subtle" },
    { rotulo: "reprovadas", n: fila.porStatus.reprovada, classe: "bg-error" },
  ];
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <CartaoDeQualidade
          titulo="Calibragem: quanto você enviaria"
          rodape="Cartas simuladas, só para nota. Uma rodada boa sobe a fração de “enviaria”."
        >
          {rodadas.length === 0 ? (
            <p className="text-small text-foreground-muted">
              Nenhuma rodada ainda. Importe um lote de calibragem:{" "}
              <Code>pnpm outbound:cartas importar --file .outbound/calibragem --simulada</Code>
            </p>
          ) : (
            <ol className="flex flex-col gap-4">
              {rodadas.map((r, i) => (
                <li key={r.lote}>
                  <p className="flex items-baseline justify-between gap-3 text-small">
                    <Link
                      href={calibrar(r.lote)}
                      className="font-semibold text-foreground underline-offset-2 hover:text-brand-strong hover:underline"
                    >
                      Rodada {i + 1}
                      <span className="ml-1.5 font-normal text-foreground-subtle">{r.lote}</span>
                    </Link>
                    {r.esperando ? (
                      <span className="text-xs font-semibold text-warning">esperando, faltam {fmtInt(r.faltam)}</span>
                    ) : null}
                  </p>
                  {r.avaliadores.length === 0 ? (
                    <p className="mt-1 text-xs text-foreground-muted">0 de {fmtInt(r.total)} avaliadas</p>
                  ) : (
                    <ul className="mt-1.5 flex flex-col gap-1.5">
                      {r.avaliadores.map((a) => (
                        <li
                          key={a.avaliador}
                          className="grid grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-2.5 text-xs"
                        >
                          <span className="text-foreground-muted">{a.rotulo}</span>
                          <BarraEmPartes
                            rotulo={`${a.rotulo}: enviaria ${a.enviaria} de ${a.avaliadas} avaliadas, de ${r.total} cartas`}
                            partes={[
                              { n: a.enviaria, classe: "bg-brand-strong" },
                              { n: a.avaliadas - a.enviaria, classe: "bg-foreground-subtle/60" },
                              { n: r.total - a.avaliadas, classe: "bg-transparent" },
                            ]}
                          />
                          <span className="text-foreground tabular-nums">
                            <strong className="font-semibold">{fmtInt(a.enviaria)}</strong> de {fmtInt(a.avaliadas)}
                            {a.taxa !== null ? (
                              <span className="text-foreground-muted"> ({fmtTaxaFina(a.taxa)})</span>
                            ) : null}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          )}
        </CartaoDeQualidade>

        <CartaoDeQualidade
          titulo="Cartas reais na fila"
          rodape={
            fila.lotesEsperandoAprovacao.length > 0 ? (
              <>
                {plural(fila.lotesEsperandoAprovacao.length, "lote espera", "lotes esperam")} o seu aprovo:{" "}
                {fila.lotesEsperandoAprovacao.map((l) => l.lote).join(", ")}.
              </>
            ) : (
              <>
                Fora da fila: {plural(fila.simuladas, "carta simulada", "cartas simuladas")} de calibragem. Ver tudo:{" "}
                <Code>pnpm outbound:cartas listar</Code>
              </>
            )
          }
        >
          {fila.total === 0 ? (
            <p className="text-small text-foreground-muted">
              Nenhuma carta real ainda. A primeira nasce da planilha nova do Clay, depois da calibragem.
            </p>
          ) : (
            <>
              <p className="font-display text-h3 leading-none font-bold">
                <Numero valor={fila.total} />{" "}
                <span className="font-sans text-small font-normal text-foreground-muted">
                  {fila.total === 1 ? "carta" : "cartas"}
                </span>
              </p>
              <div className="mt-3">
                <BarraEmPartes
                  rotulo={partesDaFila.map((p) => `${p.n} ${p.rotulo}`).join(", ")}
                  partes={partesDaFila}
                />
              </div>
              <Legenda itens={partesDaFila} />
            </>
          )}
        </CartaoDeQualidade>

        <CartaoDeQualidade
          titulo="Empresas com gancho real"
          rodape={
            <>
              Sem gancho, sem carta. Quem falta: <Code>pnpm outbound:cartas pesquisa listar</Code>
            </>
          }
        >
          {pesquisa.empresas === 0 ? (
            <p className="text-small text-foreground-muted">Nenhuma empresa ativa para pesquisar.</p>
          ) : (
            <>
              <p className="font-display text-h3 leading-none font-bold">
                <Numero valor={pesquisa.comPesquisa} />{" "}
                <span className="font-sans text-small font-normal text-foreground-muted">
                  de {fmtInt(pesquisa.empresas)} {pesquisa.empresas === 1 ? "empresa" : "empresas"}
                </span>
              </p>
              <div className="mt-3">
                <BarraEmPartes
                  rotulo={`${pesquisa.comNoticiaRecente} com fato recente, ${pesquisa.comPesquisa - pesquisa.comNoticiaRecente} com outra pesquisa, ${pesquisa.semPesquisa} sem pesquisa`}
                  partes={[
                    { n: pesquisa.comNoticiaRecente, classe: "bg-brand-strong" },
                    { n: pesquisa.comPesquisa - pesquisa.comNoticiaRecente, classe: "bg-brand-strong/45" },
                    { n: pesquisa.semPesquisa, classe: "bg-transparent" },
                  ]}
                />
              </div>
              <Legenda
                itens={[
                  { rotulo: "fato recente", n: pesquisa.comNoticiaRecente, classe: "bg-brand-strong" },
                  {
                    rotulo: "outro fato",
                    n: pesquisa.comPesquisa - pesquisa.comNoticiaRecente,
                    classe: "bg-brand-strong/45",
                  },
                  {
                    rotulo: "sem pesquisa",
                    n: pesquisa.semPesquisa,
                    classe: "bg-background-secondary ring-1 ring-border-strong",
                  },
                ]}
              />
              {pesquisa.semDominio > 0 ? (
                <p className="mt-2 text-xs text-foreground-subtle">
                  {plural(pesquisa.semDominio, "contato sem domínio de empresa", "contatos sem domínio de empresa")}:
                  não dá para pesquisar.
                </p>
              ) : null}
            </>
          )}
        </CartaoDeQualidade>
      </div>
      {detalhe ? (
        <details className="group/lotes">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-2 rounded-full border border-border bg-surface px-3.5 py-1.5 text-xs font-semibold text-foreground-muted shadow-sm transition-colors duration-(--duration-fast) hover:border-border-strong hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus [&::-webkit-details-marker]:hidden">
            <svg
              viewBox="0 0 12 12"
              aria-hidden
              className="size-2.5 transition-transform duration-(--duration-fast) group-open/lotes:rotate-90"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >
              <path d="m4.5 2.5 3.5 3.5-3.5 3.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span className="group-open/lotes:hidden">Ver lote por lote e o que você ensinou</span>
            <span className="hidden group-open/lotes:inline">Recolher os lotes</span>
          </summary>
          <div className="mt-3">{detalhe}</div>
        </details>
      ) : null}
    </div>
  );
}

export { LINK as LINK_DO_PLACAR };
