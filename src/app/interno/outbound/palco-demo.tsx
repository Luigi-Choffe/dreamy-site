"use client";

import { AnimatePresence, domAnimation, LazyMotion, m } from "motion/react";
import { useEffect, useRef, useSyncExternalStore, type CSSProperties } from "react";
import {
  anunciarReuniao,
  avancar,
  estadoInicial,
  trabalhando,
  type Contagem,
  type EstadoDoDiretor,
  type LinhaDoFeed,
} from "@/lib/outbound/demo-diretor";
import type { SeatSlug } from "@/lib/outbound/team";
import { AgenteCorpo } from "./agentes-corpo";
import { MorkCrt } from "./mork-crt";

/**
 * O PALCO DO DEMO (`?demo=1`): a parte visível do diretor (demo-diretor.ts).
 *
 * Um estado só por página (módulo), para o palco grande, a sala lateral, os
 * conectores e os contadores contarem a MESMA história ao mesmo tempo. O relógio
 * só anda com a aba visível e com alguém olhando. Nada é gravado e nada disto
 * existe fora do demo: no Aquário real, "trabalhando" continua sendo só trabalho
 * real. Movimento reduzido: os textos mudam, as peças e os confetes não se mexem.
 */

const PASSO_MS = 200;

/* ─── Estado compartilhado ───────────────────────────────────────────────── */

const INICIAL = estadoInicial();
let estado: EstadoDoDiretor = INICIAL;
let ultimoPasso = 0;
let relogio = 0;
const ouvintes = new Set<() => void>();

function passo() {
  if (document.hidden) {
    ultimoPasso = performance.now();
    return;
  }
  const agora = performance.now();
  estado = avancar(estado, agora - ultimoPasso);
  ultimoPasso = agora;
  for (const avisar of ouvintes) avisar();
}

function assinar(avisar: () => void): () => void {
  ouvintes.add(avisar);
  if (ouvintes.size === 1) {
    ultimoPasso = performance.now();
    relogio = window.setInterval(passo, PASSO_MS);
  }
  return () => {
    ouvintes.delete(avisar);
    if (ouvintes.size === 0) window.clearInterval(relogio);
  };
}

const semAssinatura = () => () => {};

/** Lê um pedaço do estado (referência estável enquanto não muda). `ligado` falso: não liga o diretor. */
export function useDiretor<T>(ler: (e: EstadoDoDiretor) => T, ligado = true): T {
  return useSyncExternalStore(
    ligado ? assinar : semAssinatura,
    () => ler(estado),
    () => ler(INICIAL),
  );
}

/** Estado e relógio contínuo (entre um passo e outro) para quem desenha por quadro. */
export function lerDiretor(): { estado: EstadoDoDiretor; t: number } {
  return { estado, t: estado.t + Math.min(PASSO_MS * 1.5, Math.max(0, performance.now() - ultimoPasso)) };
}

/** O maior valor já mostrado de cada número, enquanto a página vive: voltar à aba não faz o contador recuar. */
const maioresVistos = new Map<keyof Contagem, number>();

/**
 * O número do painel no demo: o do SERVIDOR (o store do demo, que o simulador move), sem nada somado
 * pelo palco. Antes a encenação somava por conta própria (+105 enviados e +13 reuniões em dez minutos,
 * contra +44 e 0 do simulador) e o painel desmentia o Pipeline. Só não anda para trás.
 */
export function useSomaDoDemo(chave: keyof Contagem, valor: number, ligado: boolean): number {
  const maior = Math.max(valor, maioresVistos.get(chave) ?? valor);
  useEffect(() => {
    if (ligado) maioresVistos.set(chave, maior);
  }, [chave, maior, ligado]);
  return ligado ? maior : valor;
}

/** Reuniões do store do demo já vistas nesta página (null = primeira leitura: nada é comemorado de saída). */
let reunioesVistas: Set<string> | null = null;

/**
 * Liga o palco ao store do demo: cada reunião NOVA que o simulador marca entra na fila do diretor, que a
 * encena (resposta, classificação, "reunião marcada" e festa) com a empresa que está no Pipeline. Não
 * desenha nada.
 */
export function ReunioesDoDemo({
  reunioes,
}: {
  reunioes: ReadonlyArray<{ id: string; empresa: string; quando: string }>;
}) {
  useEffect(() => {
    if (reunioesVistas === null) {
      reunioesVistas = new Set(reunioes.map((r) => r.id));
      return;
    }
    for (const r of reunioes) {
      if (reunioesVistas.has(r.id)) continue;
      reunioesVistas.add(r.id);
      estado = anunciarReuniao(estado, { empresa: r.empresa, quando: r.quando });
    }
  }, [reunioes]);
  return null;
}

/* ─── CSS ────────────────────────────────────────────────────────────────── */

const DEMO_CSS = `
.demo-barra { transform-origin: left; transform: scaleX(0.6); }
@media (prefers-reduced-motion: no-preference) {
  @keyframes demo-progresso { from { transform: scaleX(0); } to { transform: scaleX(1); } }
  .demo-barra { animation: demo-progresso linear both; }
  @keyframes demo-ponto { 0%, 60%, 100% { opacity: 0.25; } 30% { opacity: 1; } }
}
`;

export function EstiloDoDemo() {
  return <style>{DEMO_CSS}</style>;
}

/* ─── O agente no palco ──────────────────────────────────────────────────── */

/** Gesto do corpo enquanto a tarefa dura (os mesmos do ao vivo: lente varre, gema pulsa, bandeira acena). */
const GESTO: Partial<Record<string, string>> = {
  criticar: "critica",
  pesquisar: "pesquisa",
  classificar: "resposta",
};

export function NoDoDemo({
  slug,
  nome,
  lado,
  fase,
  compacto,
}: {
  slug: SeatSlug;
  nome: string;
  lado: number;
  fase: number;
  /** Sala lateral: crachá menor. */
  compacto: boolean;
}) {
  const tarefa = useDiretor((e) => e.tarefas[slug]);
  const festa = useDiretor((e) => e.festa !== null);
  const corpo = useRef<HTMLSpanElement>(null);
  const gesto = tarefa ? GESTO[tarefa.acao] : undefined;

  useEffect(() => {
    const el = corpo.current?.querySelector<HTMLElement>("[data-agente]");
    if (!el || !gesto) return;
    el.setAttribute("data-evento", gesto);
    return () => el.removeAttribute("data-evento");
  }, [gesto, tarefa?.id]);

  return (
    <>
      <span aria-hidden ref={corpo} data-corpo="" className="relative inline-flex shrink-0">
        {slug === "mork" ? (
          <MorkCrt tamanho="sm" px={lado} estado={festa ? "feliz" : tarefa?.acao === "aprovar" ? "pensando" : "ok"} />
        ) : (
          <AgenteCorpo slug={slug} ativo px={lado} fase={fase} />
        )}
      </span>
      <span
        aria-hidden
        className={`aqua-cracha pointer-events-none mt-1 flex flex-col items-center rounded-lg px-1.5 pt-0.5 pb-1 text-center whitespace-nowrap ${
          compacto ? "min-w-[4.9rem]" : "min-w-[5.9rem]"
        }`}
      >
        <span
          className={`block font-display leading-tight font-bold tracking-[0.08em] text-foreground ${
            compacto ? "text-[0.6rem]" : "text-[0.68rem]"
          }`}
        >
          {nome}
        </span>
        <span
          className={`mt-px leading-none font-semibold ${compacto ? "text-[0.5rem]" : "text-[0.58rem]"} ${
            tarefa ? "text-brand-strong" : "text-foreground-muted"
          }`}
        >
          {tarefa ? tarefa.verbo : "entregue"}
        </span>
        {/* Progresso da tarefa em curso. */}
        <span
          className={`mt-1 block h-[2.5px] overflow-hidden rounded-full bg-[rgb(11_11_12/0.07)] ${compacto ? "w-11" : "w-14"}`}
        >
          {tarefa ? (
            <span
              key={tarefa.id}
              className="demo-barra block h-full rounded-full bg-[#46eb7e]"
              style={{ animationDuration: `${tarefa.fim - tarefa.inicio}ms` } as CSSProperties}
            />
          ) : (
            <span className="block h-full rounded-full bg-[#46eb7e]" />
          )}
        </span>
      </span>
    </>
  );
}

/** A fala de quem acabou de entregar: mora no vão acima do próprio corpo, nunca sobre outro agente. */
export function BalaoDoDemo({ slug, nomes }: { slug: SeatSlug; nomes: Record<string, string> }) {
  const fala = useDiretor((e) => e.falas[slug] ?? null);
  const para = useDiretor((e) =>
    fala ? (e.feed.find((l) => l.quem === slug && l.texto === fala.texto)?.para ?? null) : null,
  );
  return (
    <LazyMotion features={domAnimation}>
      <span
        aria-hidden
        data-balao=""
        className="pointer-events-none absolute bottom-full left-1/2 z-10 flex w-[8.5rem] -translate-x-1/2 justify-center pb-1.5"
      >
        <AnimatePresence mode="wait">
          {fala ? (
            <m.span
              key={fala.id}
              initial={{ opacity: 0, y: 6, scale: 0.9 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.14 } }}
              transition={{ type: "spring", stiffness: 460, damping: 26 }}
              className="relative block w-max max-w-full origin-bottom rounded-[0.65rem] border border-[rgb(11_11_12/0.07)] bg-white px-2 py-1 text-center text-[0.62rem] leading-[1.25] font-medium text-balance text-foreground shadow-[0_8px_20px_-10px_rgb(11_11_12/0.4)]"
            >
              {para ? (
                <span className="mr-1 font-display text-[0.54rem] font-bold tracking-[0.06em] text-brand-strong">
                  {nomes[para]}
                </span>
              ) : null}
              {fala.texto}
              <span className="absolute -bottom-[4px] left-1/2 size-[7px] -translate-x-1/2 rotate-45 border-r border-b border-[rgb(11_11_12/0.07)] bg-white" />
            </m.span>
          ) : null}
        </AnimatePresence>
      </span>
    </LazyMotion>
  );
}

/* ─── Em volta do palco ──────────────────────────────────────────────────── */

export function ResumoDoDemo() {
  const n = useDiretor(trabalhando);
  return <p className="text-[0.66rem] font-semibold text-brand-strong tabular-nums">{n} de 6 trabalhando</p>;
}

function IconeDaPeca({ peca }: { peca: "dossie" | "carta" | "nota" | "resposta" }) {
  return (
    <svg viewBox="0 0 18 14" className="h-2.5 w-3.5 shrink-0" aria-hidden focusable="false">
      {peca === "dossie" ? (
        <path d="M1.5 3h5l1.4 1.6h8.6v7.4h-15z" fill="#1f9d55" />
      ) : peca === "carta" ? (
        <>
          <rect x="1.5" y="2" width="15" height="10" rx="1.6" fill="#fff" stroke="#148c46" strokeWidth="1.2" />
          <path d="M2 3l7 5 7-5" fill="none" stroke="#148c46" strokeWidth="1.2" />
        </>
      ) : peca === "nota" ? (
        <rect x="1" y="3" width="16" height="8" rx="4" fill="#0b0b0c" />
      ) : (
        <path
          d="M3 2h12a1.6 1.6 0 0 1 1.6 1.6v4.8A1.6 1.6 0 0 1 15 10H8l-3.5 3V10H3a1.6 1.6 0 0 1-1.6-1.6V3.6A1.6 1.6 0 0 1 3 2z"
          fill="#46eb7e"
        />
      )}
    </svg>
  );
}

/** O que são as peças que viajam entre eles. */
export function LegendaDasPecas() {
  return (
    <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6rem] text-foreground-subtle">
      {(
        [
          ["dossie", "dossiê"],
          ["carta", "carta"],
          ["nota", "nota"],
          ["resposta", "resposta"],
        ] as const
      ).map(([peca, nome]) => (
        <span key={peca} className="inline-flex items-center gap-1">
          <IconeDaPeca peca={peca} />
          {nome}
        </span>
      ))}
    </p>
  );
}

const LINHAS_DO_FEED = 4;

/**
 * "Acontecendo agora": a lista desce INTEIRA uma linha quando chega novidade.
 * Linhas de altura fixa e nenhuma animação por item: nunca há texto sobre texto.
 */
export function FeedDoDemo({ nomes }: { nomes: Record<string, string> }) {
  const feed = useDiretor((e) => e.feed);
  const linhas = feed.slice(-LINHAS_DO_FEED - 1).reverse();
  return (
    <LazyMotion features={domAnimation}>
      <div className="relative mt-2 h-28 overflow-hidden">
        <m.ol
          key={linhas[0]?.id ?? 0}
          initial={{ y: -28 }}
          animate={{ y: 0 }}
          transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
        >
          {linhas.map((l, i) => (
            <li
              key={l.id}
              className="grid h-7 grid-cols-[3rem_minmax(0,1fr)] items-center gap-2 border-b border-[rgb(11_11_12/0.05)]"
              style={{ opacity: 1 - i * 0.17 }}
            >
              <span className="font-display text-[0.6rem] font-bold tracking-[0.1em] text-brand-strong">
                {nomes[l.quem]}
              </span>
              <span className="truncate text-[0.7rem] text-foreground">{l.texto}</span>
            </li>
          ))}
        </m.ol>
      </div>
    </LazyMotion>
  );
}

/** Sala lateral: sem espaço para balões, a conversa vai numa linha só, na faixa reservada do pé. */
export function LinhaDaSala({ nomes }: { nomes: Record<string, string> }) {
  const ultima = useDiretor<LinhaDoFeed | null>((e) => e.feed[e.feed.length - 1] ?? null);
  return (
    <LazyMotion features={domAnimation}>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-5 overflow-hidden px-1">
        <AnimatePresence mode="wait" initial={false}>
          {ultima ? (
            <m.p
              key={ultima.id}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, transition: { duration: 0.1 } }}
              transition={{ duration: 0.22 }}
              className="flex min-w-0 items-baseline gap-1.5 text-[0.68rem] leading-5"
            >
              <span className="shrink-0 font-display text-[0.6rem] font-bold tracking-[0.1em] text-brand-strong">
                {nomes[ultima.quem]}
                {ultima.para ? ` → ${nomes[ultima.para]}` : ""}
              </span>
              <span className="min-w-0 truncate text-foreground">{ultima.texto}</span>
            </m.p>
          ) : null}
        </AnimatePresence>
      </div>
    </LazyMotion>
  );
}

/** Reunião marcada: o momento de comemorar, no miolo livre do palco. */
export function FestaDoDemo() {
  const festa = useDiretor((e) => e.festa);
  return (
    <LazyMotion features={domAnimation}>
      <div className="pointer-events-none absolute top-[33%] left-1/2 z-20 w-[5.8rem] -translate-x-1/2 xl:w-[6.5rem]">
        <AnimatePresence>
          {festa ? (
            <m.div
              key={festa.id}
              role="status"
              initial={{ opacity: 0, scale: 0.7, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.92, transition: { duration: 0.2 } }}
              transition={{ type: "spring", stiffness: 320, damping: 18 }}
              className="rounded-2xl bg-foreground px-2 py-2.5 text-center text-background shadow-[0_18px_40px_-14px_rgb(11_11_12/0.6)]"
            >
              <p className="font-display text-[0.72rem] leading-tight font-bold text-[#46eb7e]">Reunião marcada</p>
              <p className="mt-1 text-[0.62rem] leading-tight font-semibold">{festa.empresa}</p>
              <p className="mt-0.5 text-[0.58rem] leading-tight opacity-70">{festa.quando}</p>
            </m.div>
          ) : null}
        </AnimatePresence>
      </div>
    </LazyMotion>
  );
}
