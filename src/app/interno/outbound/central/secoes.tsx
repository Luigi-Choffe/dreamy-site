import type { ReactNode } from "react";
import {
  horaLocal,
  type CicloAuto,
  type Esteira,
  type TipoLinhaDoTempo,
  type TomLinhaDoTempo,
} from "@/lib/outbound/central-core";
import { addDaysToDateKey, sendDateKey } from "@/lib/outbound/config";
import { cn } from "@/lib/utils/cn";
import { fmtInt, fmtPct } from "../ui";

/**
 * Peças de apresentação da Central (Server Components, sem estado).
 * Regras de leitura: forma antes de cor (cada estado tem um desenho próprio e
 * um rótulo), texto sempre em token de texto, cor de status só em status.
 */

// ─── Formatação ──────────────────────────────────────────────────────────────

const pct2 = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 2 });
const semanaCurta = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" });
const semanaLonga = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "long" });

/** Taxa pequena não pode virar "0,1%": abaixo de 1% ganha a segunda casa (2 em 1.489 = 0,13%). */
export function fmtTaxa(rate: number): string {
  return rate > 0 && rate < 0.01 ? pct2.format(rate) : fmtPct(rate);
}

function meioDia(dateKey: string): Date {
  return new Date(`${dateKey}T12:00:00Z`);
}

/** "08/12" a partir da chave YYYY-MM-DD (sem passar por fuso). */
export function fmtDiaMes(dateKey: string): string {
  return `${dateKey.slice(8, 10)}/${dateKey.slice(5, 7)}`;
}

/** "ter, 08/12" */
export function fmtDia(dateKey: string): string {
  return `${semanaCurta.format(meioDia(dateKey)).replace(".", "")}, ${fmtDiaMes(dateKey)}`;
}

/** "hoje", "ontem", "amanhã" ou "ter, 08/12". */
export function fmtDiaRelativo(dateKey: string, hojeKey: string): string {
  if (dateKey === hojeKey) return "hoje";
  if (dateKey === addDaysToDateKey(hojeKey, -1)) return "ontem";
  if (dateKey === addDaysToDateKey(hojeKey, 1)) return "amanhã";
  return fmtDia(dateKey);
}

/** Cabeçalho de dia da linha do tempo: "hoje, terça-feira 08/12". */
export function fmtDiaCabecalho(dateKey: string, hojeKey: string): string {
  const base = `${semanaLonga.format(meioDia(dateKey))} ${fmtDiaMes(dateKey)}`;
  if (dateKey === hojeKey) return `hoje, ${base}`;
  if (dateKey === addDaysToDateKey(hojeKey, -1)) return `ontem, ${base}`;
  return base;
}

/** "hoje 15:05" · "amanhã 09:05" · "seg, 14/12 09:05" */
export function fmtQuandoRelativo(iso: string, agora: Date, utcOffset: string): string {
  const dateKey = sendDateKey(new Date(iso), utcOffset);
  return `${fmtDiaRelativo(dateKey, sendDateKey(agora, utcOffset))} ${horaLocal(iso, utcOffset)}`;
}

/** "em 12 h 14 min" */
export function fmtContagem(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "em menos de 1 min";
  const horas = Math.floor(min / 60);
  const dias = Math.floor(horas / 24);
  if (dias >= 1) return `em ${dias} d ${horas % 24} h`;
  if (horas >= 1) return `em ${horas} h ${min % 60} min`;
  return `em ${min} min`;
}

// ─── Glifos de estado (forma + cor + rótulo ao lado, nunca só cor) ───────────

export type Tom = TomLinhaDoTempo;

const TOM_TEXTO: Record<Tom, string> = {
  bom: "text-success",
  ruim: "text-error",
  atencao: "text-warning",
  neutro: "text-foreground-subtle",
};

/** bom = disco com visto · ruim = quadrado com xis · atenção = triângulo · neutro = anel. */
export function Glifo({ tom, className }: { tom: Tom; className?: string }) {
  const comum = { viewBox: "0 0 16 16", "aria-hidden": true, focusable: false } as const;
  const classe = cn("size-4 shrink-0", TOM_TEXTO[tom], className);
  if (tom === "bom") {
    return (
      <svg {...comum} className={classe}>
        <circle cx="8" cy="8" r="7" fill="currentColor" />
        <path
          d="m4.8 8.2 2.2 2.2 4.2-4.6"
          fill="none"
          stroke="var(--background)"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (tom === "ruim") {
    return (
      <svg {...comum} className={classe}>
        <rect x="1" y="1" width="14" height="14" rx="3" fill="currentColor" />
        <path d="m5.2 5.2 5.6 5.6m0-5.6-5.6 5.6" stroke="var(--background)" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  if (tom === "atencao") {
    return (
      <svg {...comum} className={classe}>
        <path d="M8 1.2 15.2 14H.8Z" fill="currentColor" strokeLinejoin="round" />
        <path d="M8 6v3.6" stroke="var(--background)" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="8" cy="11.8" r="1" fill="var(--background)" />
      </svg>
    );
  }
  return (
    <svg {...comum} className={classe}>
      <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

// ─── Blocos de página ────────────────────────────────────────────────────────

/** Cartão da Central: o mesmo vidro do console (sheen do Card do site), sombra curta e larga. */
export const CAIXA =
  "surface-sheen rounded-xl border border-border bg-surface shadow-[0_1px_2px_rgb(11_11_12/0.04),0_18px_40px_-28px_rgb(11_11_12/0.22)]";

/**
 * Rótulo de dado: a mesma letra de terminal do placar escuro e do MORK (mono,
 * caixa alta, espaçada), aqui em tinta neutra para o claro.
 */
export const ROTULO =
  "font-mono text-[0.6875rem] leading-tight font-medium tracking-[0.14em] text-foreground-muted uppercase";

/** O pixel de fósforo do MORK: marca de seção, a ponte entre o placar escuro e o resto da página. */
export function Pixel({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-[7px] shrink-0 rounded-[1px] bg-brand shadow-[0_0_8px_rgb(70_235_126/0.7)]",
        className,
      )}
    />
  );
}

/** Seção com título visível (h2) e, se couber, uma nota curta que explica o recorte. */
export function Secao({
  id,
  titulo,
  nota,
  acessorio,
  children,
  className,
}: {
  id: string;
  titulo: string;
  nota?: ReactNode;
  /** Controle ou legenda que mora à direita do título. */
  acessorio?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-titulo`} className={cn("min-w-0 scroll-mt-6", className)}>
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2
            id={`${id}-titulo`}
            className="flex items-center gap-2.5 font-display text-[1.4375rem] leading-tight font-bold tracking-[-0.02em] text-foreground"
          >
            <Pixel />
            {titulo}
          </h2>
          {nota ? <p className="mt-1 max-w-[70ch] pl-[17px] text-small text-foreground-muted">{nota}</p> : null}
        </div>
        {acessorio ? <div className="shrink-0">{acessorio}</div> : null}
      </header>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/**
 * Estado vazio da Central: o que falta e o próximo passo, em tom de painel
 * (alinhado à esquerda, anel neutro), nunca uma caixa tracejada perdida.
 */
export function Vazio({ children, titulo, className }: { children: ReactNode; titulo?: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex items-start gap-3.5 rounded-xl border border-border bg-background-secondary/45 px-5 py-4",
        className,
      )}
    >
      <span
        aria-hidden
        className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full border border-border-strong bg-surface"
      >
        <span className="size-1.5 rounded-full bg-foreground-subtle" />
      </span>
      <div className="min-w-0 text-small leading-relaxed text-foreground-muted">
        {titulo ? <p className="font-semibold text-foreground">{titulo}</p> : null}
        <div className={titulo ? "mt-0.5" : undefined}>{children}</div>
      </div>
    </div>
  );
}

/**
 * Comando para rodar no terminal, na tela do MORK: fósforo verde sobre vidro
 * escuro, uma linha só (rola na horizontal se não couber).
 */
export function Comando({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cn(
        "scroll-slim overflow-x-auto rounded-md border border-[#173d27] bg-[#07140d] px-3 py-2 font-mono text-xs leading-relaxed whitespace-nowrap text-[#9dfbbd]",
        className,
      )}
    >
      <span aria-hidden className="mr-2 text-[#46eb7e]/60 select-none">
        $
      </span>
      <code>{children}</code>
    </p>
  );
}

/** Célula da faixa de saúde: estado (glifo + palavra) e uma linha de contexto. Usar dentro de <dl>. */
export function AgoraItem({
  rotulo,
  tom,
  valor,
  detalhe,
  children,
}: {
  rotulo: string;
  tom?: Tom;
  valor: ReactNode;
  detalhe?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col border-t border-l border-border px-5 py-4">
      <dt className={ROTULO}>{rotulo}</dt>
      <dd className="mt-2 flex items-center gap-2 font-display text-[1.0625rem] leading-snug font-bold text-foreground">
        {tom ? <Glifo tom={tom} /> : null}
        <span className="min-w-0">{valor}</span>
      </dd>
      {detalhe ? <dd className="mt-1 text-xs leading-relaxed text-foreground-muted">{detalhe}</dd> : null}
      {children ? <dd className="mt-auto pt-3">{children}</dd> : null}
    </div>
  );
}

/** Medidor fino: quanto do limite já foi usado (trilho e preenchimento na mesma rampa neutra). */
export function Medidor({ valor, limite, rotulo }: { valor: number; limite: number; rotulo: string }) {
  const pct = limite > 0 ? Math.min(100, (valor / limite) * 100) : 0;
  return (
    <div
      role="meter"
      aria-label={rotulo}
      aria-valuemin={0}
      aria-valuemax={limite}
      aria-valuenow={Math.min(valor, limite)}
      aria-valuetext={`${fmtInt(valor)} de ${fmtInt(limite)}`}
      className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]"
    >
      {pct > 0 ? (
        <div className="h-full rounded-full bg-foreground/70" style={{ width: `${Math.max(pct, 2)}%` }} />
      ) : null}
    </div>
  );
}

// ─── Esteira ─────────────────────────────────────────────────────────────────

function SetaQueda({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 12" aria-hidden focusable="false" className={cn("size-3 shrink-0", className)}>
      <path
        d="M6 1.5v8m0 0L2.8 6.3M6 9.5l3.2-3.2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function fraseQueda(queda: number | null, perdidos: number | null, anterior: string): string {
  if (queda === null || perdidos === null) return "";
  if (perdidos === 0) return `sem queda em relação a ${anterior}`;
  return `queda de ${fmtPct(queda)} em relação a ${anterior} (${fmtInt(perdidos)} ${perdidos === 1 ? "lead fica" : "leads ficam"} pelo caminho)`;
}

/**
 * A esteira como um fluxo contínuo: um perfil que nasce na altura de todos os
 * importados e vai baixando a cada etapa, até o que sobra virar reunião.
 * Linha fina + lavado claro (nada de bloco saturado); os números e as quedas
 * são texto de verdade, então a figura é dispensável para quem não a vê.
 * Em telas estreitas a mesma lista vira barras empilhadas.
 */
export function EsteiraFluxo({ dados }: { dados: Esteira }) {
  const { etapas, gargalo } = dados;
  const n = etapas.length;
  const max = Math.max(1, ...etapas.map((e) => e.valor));

  // Geometria do perfil (viewBox esticado na largura; traço não escala).
  const PASSO = 100;
  const W = n * PASSO;
  const H = 112;
  const TOPO = 6;
  const BASE = H - 2;
  const MEIO = 22;
  const CURVA = 28;
  const x = (i: number) => (i + 0.5) * PASSO;
  // Valor > 0 nunca encosta na base: sobra um fio visível. Zero é base, sem fio.
  const y = (valor: number) => (valor <= 0 ? BASE : Math.min(BASE - 3, BASE - (valor / max) * (BASE - TOPO)));
  const transicao = (i: number) => {
    const de = etapas[i - 1];
    const para = etapas[i];
    if (!de || !para) return "";
    const x1 = x(i - 1) + MEIO;
    const x2 = x(i) - MEIO;
    return `M ${x1} ${y(de.valor)} C ${x1 + CURVA} ${y(de.valor)} ${x2 - CURVA} ${y(para.valor)} ${x2} ${y(para.valor)}`;
  };
  let linha = `M 0 ${y(etapas[0]?.valor ?? 0)}`;
  etapas.forEach((etapa, i) => {
    const fim = i === n - 1 ? W : x(i) + MEIO;
    linha += ` L ${fim} ${y(etapa.valor)}`;
    if (i < n - 1) linha += ` ${transicao(i + 1).replace(/^M [\d.]+ [\d.]+ /, "")}`;
  });
  const area = `${linha} L ${W} ${BASE} L 0 ${BASE} Z`;
  const iGargalo = gargalo ? etapas.findIndex((e) => e.key === gargalo.para) : -1;
  const colunas = { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` };

  return (
    <div>
      {/* Largo: fluxo horizontal contínuo. */}
      <div className="hidden lg:block">
        <ol className="grid" style={colunas}>
          {etapas.map((etapa, i) => (
            <li key={etapa.key} className="min-w-0 px-1 text-center">
              <p
                className={cn(
                  "font-display text-h4 leading-none font-bold",
                  etapa.valor === 0 ? "text-foreground-subtle" : "text-foreground",
                )}
              >
                {fmtInt(etapa.valor)}
              </p>
              <p
                className={cn(
                  "mt-1.5 text-xs leading-tight",
                  i === n - 1 ? "font-semibold text-foreground" : "text-foreground-muted",
                )}
              >
                {etapa.label}
              </p>
              {i > 0 ? (
                <p className="sr-only">{fraseQueda(etapa.queda, etapa.perdidos, etapas[i - 1]?.label ?? "")}</p>
              ) : null}
            </li>
          ))}
        </ol>

        <div className="relative mt-4" aria-hidden>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="block h-28 w-full" focusable="false">
            <path d={area} fill="var(--foreground)" fillOpacity="0.07" />
            <path
              d={`M 0 ${BASE + 1} H ${W}`}
              stroke="var(--border-strong)"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={linha}
              fill="none"
              stroke="var(--foreground)"
              strokeWidth="2"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
            {iGargalo > 0 ? (
              <path
                d={transicao(iGargalo)}
                fill="none"
                stroke="var(--error)"
                strokeWidth="3.5"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
              />
            ) : null}
          </svg>
          {etapas.map((etapa, i) => (
            <span
              key={etapa.key}
              title={`${etapa.label}: ${fmtInt(etapa.valor)}`}
              className={cn(
                "absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-surface-raised",
                etapa.valor > 0 ? "bg-foreground" : "border-2 border-foreground-subtle bg-background",
              )}
              style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(etapa.valor) / H) * 100}%` }}
            />
          ))}
        </div>

        <div className="relative mt-2 h-12" aria-hidden>
          {etapas.map((etapa, i) => {
            if (i === 0 || etapa.queda === null) return null;
            const eGargalo = i === iGargalo;
            return (
              <div
                key={etapa.key}
                title={fraseQueda(etapa.queda, etapa.perdidos, etapas[i - 1]?.label ?? "")}
                className="absolute top-0 flex -translate-x-1/2 flex-col items-center gap-1"
                style={{ left: `${(i / n) * 100}%` }}
              >
                <span
                  className={cn(
                    "inline-flex items-center gap-0.5 text-xs whitespace-nowrap tabular-nums",
                    eGargalo ? "font-bold text-foreground" : "text-foreground-muted",
                  )}
                >
                  {etapa.perdidos === 0 ? null : <SetaQueda className={eGargalo ? "text-error" : undefined} />}
                  {fmtPct(etapa.queda)}
                </span>
                {eGargalo ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-error-soft px-2 py-0.5 text-xs leading-none font-semibold whitespace-nowrap text-error">
                    <Glifo tom="ruim" className="size-3" />
                    gargalo
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {/* Estreito: as mesmas etapas, empilhadas. */}
      <ol className="flex flex-col lg:hidden">
        {etapas.map((etapa, i) => {
          const eGargalo = i === iGargalo;
          const pct = etapa.valor > 0 ? Math.max((etapa.valor / max) * 100, 1.5) : 0;
          return (
            <li key={etapa.key}>
              {i > 0 && etapa.queda !== null ? (
                <p
                  className={cn(
                    "flex flex-wrap items-center gap-x-1.5 gap-y-1 py-1.5 pl-3 text-xs tabular-nums",
                    eGargalo ? "font-semibold text-foreground" : "text-foreground-subtle",
                  )}
                >
                  {etapa.perdidos === 0 ? null : <SetaQueda className={eGargalo ? "text-error" : undefined} />}
                  <span aria-hidden>{fmtPct(etapa.queda)}</span>
                  <span className="sr-only">{fraseQueda(etapa.queda, etapa.perdidos, etapas[i - 1]?.label ?? "")}</span>
                  {eGargalo ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-error-soft px-2 py-0.5 leading-none font-semibold text-error">
                      <Glifo tom="ruim" className="size-3" />
                      gargalo
                    </span>
                  ) : null}
                </p>
              ) : null}
              <div className="grid grid-cols-[8.5rem_minmax(0,1fr)_3rem] items-center gap-3">
                <span className={cn("text-small", i === n - 1 ? "font-semibold text-foreground" : "text-foreground")}>
                  {etapa.label}
                </span>
                <span aria-hidden className="block h-2 overflow-hidden rounded-r-full bg-background-secondary">
                  {pct > 0 ? (
                    <span className="block h-full rounded-r-full bg-foreground-muted" style={{ width: `${pct}%` }} />
                  ) : null}
                </span>
                <span className="text-right text-small font-semibold text-foreground tabular-nums">
                  {fmtInt(etapa.valor)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ─── Linha do tempo ──────────────────────────────────────────────────────────

const ICONES: Record<TipoLinhaDoTempo, ReactNode> = {
  envio: (
    <>
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </>
  ),
  bounce: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
    </>
  ),
  alerta: (
    <>
      <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  resposta: (
    <>
      <path d="M9 14 4 9l5-5" />
      <path d="M20 20v-7a4 4 0 0 0-4-4H4" />
    </>
  ),
  negocio: (
    <>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18m-12 6 2 2 4-4" />
    </>
  ),
  importacao: (
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <path d="m7 10 5 5 5-5M12 15V3" />
    </>
  ),
  campanha: (
    <>
      <path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" />
      <path d="M4 22v-7" />
    </>
  ),
  agente: (
    <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z" />
  ),
  ciclo: (
    <>
      <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
      <path d="M21 3v5h-5M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" />
      <path d="M8 16H3v5" />
    </>
  ),
};

export const ROTULO_TIPO: Record<TipoLinhaDoTempo, string> = {
  envio: "envio",
  bounce: "bounce",
  alerta: "alerta",
  resposta: "resposta",
  negocio: "negócio",
  importacao: "importação",
  campanha: "campanha",
  agente: "agente",
  ciclo: "automação",
};

const TOM_FUNDO: Record<Tom, string> = {
  bom: "bg-brand-soft text-success",
  ruim: "bg-error-soft text-error",
  atencao: "bg-warning-soft text-warning",
  neutro: "bg-background-secondary text-foreground-muted",
};

/** Ícone do tipo de registro (o desenho diz o que foi; o tom, como terminou). */
export function IconeTipo({ tipo, tom }: { tipo: TipoLinhaDoTempo; tom: Tom }) {
  return (
    <span
      title={ROTULO_TIPO[tipo]}
      className={cn("flex size-7 shrink-0 items-center justify-center rounded-full", TOM_FUNDO[tom])}
    >
      <svg
        viewBox="0 0 24 24"
        aria-hidden
        focusable="false"
        className="size-3.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ICONES[tipo]}
      </svg>
    </span>
  );
}

// ─── Ciclos ──────────────────────────────────────────────────────────────────

export type EstadoCiclo = "ok" | "falhou" | "andamento";

/** Ciclo em aberto só conta como "em andamento" nos primeiros minutos; depois disso, parou sem avisar. */
const ANDAMENTO_MAX_MS = 15 * 60_000;

export function estadoDoCiclo(ciclo: CicloAuto, agora: Date): EstadoCiclo {
  if (ciclo.ok) return "ok";
  if (ciclo.emAberto && agora.getTime() - Date.parse(ciclo.startedAt) < ANDAMENTO_MAX_MS) return "andamento";
  return "falhou";
}

export const ROTULO_ESTADO: Record<EstadoCiclo, string> = {
  ok: "concluído",
  falhou: "falhou",
  andamento: "em andamento",
};

export const TOM_ESTADO: Record<EstadoCiclo, Tom> = { ok: "bom", falhou: "ruim", andamento: "neutro" };

/** O que o ciclo fez (ok) ou por que não terminou (falha), numa frase. */
export function resumoDoCiclo(ciclo: CicloAuto, estado: EstadoCiclo): string {
  if (estado === "andamento") return "rodando agora";
  if (estado === "falhou") return ciclo.motivoFalha ?? "parou sem registrar conclusão";
  if (ciclo.sent > 0) return `${fmtInt(ciclo.sent)} ${ciclo.sent === 1 ? "e-mail disparado" : "e-mails disparados"}`;
  return ciclo.planBlocked ? `nada enviado: ${ciclo.planBlocked}` : "nada a enviar";
}

/** Marcador do ciclo: disco cheio (ok), xis (falhou), anel (em andamento). */
function MarcadorCiclo({ estado }: { estado: EstadoCiclo }) {
  if (estado === "ok") return <span className="block size-3 rounded-full bg-success" />;
  if (estado === "falhou") {
    return (
      <svg viewBox="0 0 12 12" aria-hidden focusable="false" className="size-3.5 text-error">
        <path d="m2 2 8 8m0-8-8 8" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
      </svg>
    );
  }
  return <span className="block size-3 rounded-full border-2 border-foreground-subtle" />;
}

export function LegendaCiclos() {
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-foreground-muted">
      {(["ok", "falhou", "andamento"] as const).map((estado) => (
        <li key={estado} className="inline-flex items-center gap-1.5">
          <span aria-hidden className="flex size-4 items-center justify-center">
            <MarcadorCiclo estado={estado} />
          </span>
          {ROTULO_ESTADO[estado]}
        </li>
      ))}
    </ul>
  );
}

/**
 * Os últimos ciclos como uma faixa de marcadores agrupados por dia. Passar o
 * mouse (ou focar com Tab) mostra o detalhe no rodapé da faixa, sempre no mesmo
 * lugar, e o `title` dá a dica junto ao cursor. A tabela logo abaixo da faixa
 * (na página) é o equivalente em texto.
 */
export function FaixaDeCiclos({
  ciclos,
  agora,
  utcOffset,
  padrao,
}: {
  ciclos: CicloAuto[];
  agora: Date;
  utcOffset: string;
  /** Texto do rodapé quando nenhum marcador está apontado. */
  padrao: string;
}) {
  const dias: Array<{ dateKey: string; ciclos: CicloAuto[] }> = [];
  for (const ciclo of ciclos) {
    const dateKey = sendDateKey(new Date(ciclo.startedAt), utcOffset);
    const ultimo = dias.at(-1);
    if (ultimo && ultimo.dateKey === dateKey) ultimo.ciclos.push(ciclo);
    else dias.push({ dateKey, ciclos: [ciclo] });
  }

  return (
    <div className="group/faixa relative pb-24 lg:pb-14">
      <ol className="flex flex-wrap items-start gap-x-3 gap-y-4">
        {dias.map((dia) => (
          <li key={dia.dateKey} className="flex flex-col items-start gap-1">
            <ol className="flex gap-0.5 rounded-full bg-background-secondary/70 p-0.5">
              {dia.ciclos.map((ciclo) => {
                const estado = estadoDoCiclo(ciclo, agora);
                const texto = `${fmtDia(dia.dateKey)} ${horaLocal(ciclo.startedAt, utcOffset)} · ${ROTULO_ESTADO[estado]} · ${resumoDoCiclo(ciclo, estado)}`;
                return (
                  <li key={ciclo.startedAt} className="group/ciclo">
                    <button
                      type="button"
                      title={texto}
                      aria-label={texto}
                      className="flex size-6 items-center justify-center rounded-full transition-colors duration-(--duration-fast) hover:bg-surface-raised focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
                    >
                      <MarcadorCiclo estado={estado} />
                    </button>
                    <p
                      aria-hidden
                      className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-20 items-start gap-2 overflow-hidden text-xs text-foreground group-focus-within/ciclo:flex group-hover/ciclo:flex lg:h-10"
                    >
                      <Glifo tom={TOM_ESTADO[estado]} className="mt-0.5" />
                      <span>{texto}</span>
                    </p>
                  </li>
                );
              })}
            </ol>
            <span className="pl-1 text-[0.6875rem] leading-none text-foreground-subtle tabular-nums">
              {fmtDiaMes(dia.dateKey)}
            </span>
          </li>
        ))}
      </ol>
      <p className="absolute inset-x-0 bottom-0 h-20 overflow-hidden text-xs text-foreground-muted group-has-[button:focus-visible]/faixa:invisible group-has-[button:hover]/faixa:invisible lg:h-10">
        {padrao} <span className="hidden lg:inline">Passe o mouse ou use Tab para ver cada ciclo.</span>
        <span className="lg:hidden">Toque em um marcador para ver o ciclo.</span>
      </p>
    </div>
  );
}
