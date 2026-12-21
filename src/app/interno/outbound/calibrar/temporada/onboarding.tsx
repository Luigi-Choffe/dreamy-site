"use client";

import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ATALHOS_DO_CALIBRADOR,
  ATALHOS_NEUTROS,
  avancarOnboarding,
  feitosNoTreino,
  formatarKg,
  noTreino,
  paradasDoTour,
  passoAtual,
  passosDoOnboarding,
  posicaoNoOnboarding,
  preencher,
  pularOnboarding,
  revisaveis,
  seletorDoAlvo,
  TREINO_VAZIO,
  voltarOnboarding,
  type AcaoDoTreino,
  type EstadoDoTreino,
  type OnboardingDoTema,
  type ParadaDoTour,
  type PassoDoOnboarding,
  type PassoSalvo,
} from "@/lib/outbound/temporada";
import { MOTIVOS_AVALIACAO } from "@/lib/outbound/types";
import { cn } from "@/lib/utils/cn";
import { MorkCrt } from "../../mork-crt";
import { FOCO, naCutscene, useMovimentoReduzido } from "./comum";
import type { Temporada } from "./motor-cliente";
import o from "./onboarding.module.css";

/**
 * O ONBOARDING da temporada na tela (motor puro em lib/outbound/temporada/
 * onboarding.ts). Boas-vindas, "você falou, a gente mudou", tour guiado na
 * tela real, carta de treino e atalhos. Todo texto pessoal vem do tema; sem
 * tema, o tour neutro e os atalhos. A carta de treino é só estado desta tela:
 * nada aqui chama gravação nem conta ração.
 */

const nadaParaOuvir = () => () => {};
const FOCAVEIS =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

function useMontado() {
  return useSyncExternalStore(
    nadaParaOuvir,
    () => true,
    () => false,
  );
}

export interface CoresDoOnboarding {
  acento: string;
  suave: string;
}

const ROTULO_DO_PASSO: Record<PassoDoOnboarding, string> = {
  "boas-vindas": "Boas-vindas",
  "antes-depois": "Você falou",
  abertura: "Sua casa",
  tour: "A tela",
  treino: "Treino",
  atalhos: "Atalhos",
};

/* ─── O estado (persistido no documento da temporada) ─────────────────────── */

export interface Onboarding {
  /** O passo na tela agora (`fim` = nada). */
  passo: PassoSalvo;
  /** É uma revisão pedida pelo "Como usar" (não mexe no que ficou salvo). */
  revendo: boolean;
  lista: PassoDoOnboarding[];
  /** O que o "Como usar" oferece. */
  opcoes: PassoDoOnboarding[];
  /** Algo do onboarding cobre a tela (os atalhos e as reações esperam). */
  ativo: boolean;
  avancar: (extra?: { treinou?: boolean }) => void;
  voltar: () => void;
  pular: () => void;
  rever: (passo: PassoDoOnboarding) => void;
}

export function useOnboarding({
  temporada,
  temCarta,
}: {
  /** Ausente fora da temporada (o Luigi): só o "Como usar", com a versão neutra. */
  temporada?: Temporada;
  /** Há uma carta na tela (fora da tela final e do resumo). */
  temCarta: boolean;
}): Onboarding {
  const [revendo, setRevendo] = useState<PassoDoOnboarding | null>(null);
  const tema = temporada?.carregado.tema;
  const lista = passosDoOnboarding(tema?.onboarding, {
    temporada: Boolean(temporada),
    aberturaVista: temporada?.estado.aberturaVista ?? true,
  });
  const salvo = temporada ? passoAtual(temporada.estado.onboarding, lista) : "fim";
  // Na tela final ou no resumo, a apresentação espera a próxima carta.
  const automatico: PassoSalvo = temCarta ? salvo : "fim";
  const passo: PassoSalvo = revendo ?? automatico;
  const mudar = temporada?.mudar;

  const avancar = useCallback(
    (extra?: { treinou?: boolean }) => {
      if (revendo) {
        setRevendo(null);
        return;
      }
      mudar?.((e) => ({ ...e, onboarding: avancarOnboarding(e.onboarding, lista, extra) }));
    },
    [revendo, mudar, lista],
  );
  const voltar = useCallback(() => {
    if (revendo) return;
    mudar?.((e) => ({ ...e, onboarding: voltarOnboarding(e.onboarding, lista) }));
  }, [revendo, mudar, lista]);
  const pular = useCallback(() => {
    if (revendo) {
      setRevendo(null);
      return;
    }
    mudar?.((e) => ({ ...e, onboarding: pularOnboarding(e.onboarding, lista) }), "Apresentação pulada.");
  }, [revendo, mudar, lista]);

  return {
    passo,
    revendo: revendo !== null,
    lista,
    opcoes: revisaveis(tema?.onboarding, { temCarta }),
    ativo: passo !== "fim",
    avancar,
    voltar,
    pular,
    rever: setRevendo,
  };
}

/* ─── O palco: o modal de cada passo (foco preso, Esc, nada por baixo) ────── */

function Palco({
  passo,
  rotuloId,
  aoEsc,
  children,
  topo,
  largura = "max-w-[40rem]",
}: {
  /** Marca o passo na tela (`data-onb-passo`), para os prints e testes de ponta a ponta. */
  passo: string;
  rotuloId: string;
  aoEsc: () => void;
  children: ReactNode;
  topo?: ReactNode;
  largura?: string;
}) {
  const montado = useMontado();
  const caixa = useRef<HTMLDivElement>(null);
  const escRef = useRef(aoEsc);
  useEffect(() => {
    escRef.current = aoEsc;
  }, [aoEsc]);

  useEffect(() => {
    if (!montado) return;
    const antes = document.activeElement as HTMLElement | null;
    // O foco entra DEPOIS dos efeitos da tela (que levam o foco para o título da carta).
    const t = window.setTimeout(() => {
      const alvo =
        caixa.current?.querySelector<HTMLElement>("[data-foco-inicial]") ??
        caixa.current?.querySelector<HTMLElement>(FOCAVEIS);
      alvo?.focus({ preventScroll: true });
    }, 30);
    const segurar = (e: FocusEvent) => {
      const c = caixa.current;
      // Uma cutscene por cima fica com o foco até sair (ela devolve o foco a quem pediu por último).
      if (c && e.target instanceof Node && !c.contains(e.target) && !naCutscene(e.target)) {
        c.querySelector<HTMLElement>("[data-foco-inicial]")?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("focusin", segurar);
    const rolagem = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      window.clearTimeout(t);
      document.removeEventListener("focusin", segurar);
      document.documentElement.style.overflow = rolagem;
      if (antes && document.contains(antes) && antes !== document.body) antes.focus({ preventScroll: true });
    };
  }, [montado]);

  if (!montado) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={rotuloId}
      data-onboarding=""
      data-onb-passo={passo}
      className={cn("fixed inset-0 z-[65] overflow-y-auto overscroll-contain", o.palco)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          escRef.current();
          return;
        }
        if (e.key !== "Tab" || !caixa.current) return;
        const focaveis = [...caixa.current.querySelectorAll<HTMLElement>(FOCAVEIS)].filter(
          (el) => el.offsetParent !== null || el === document.activeElement,
        );
        if (focaveis.length === 0) return;
        const primeiro = focaveis[0] as HTMLElement;
        const ultimo = focaveis[focaveis.length - 1] as HTMLElement;
        if (e.shiftKey && document.activeElement === primeiro) {
          e.preventDefault();
          ultimo.focus();
        } else if (!e.shiftKey && document.activeElement === ultimo) {
          e.preventDefault();
          primeiro.focus();
        }
      }}
    >
      <div
        ref={caixa}
        className={cn("mx-auto flex min-h-full w-full flex-col px-3 pt-4 pb-8 sm:px-6 sm:pt-6", largura)}
      >
        {topo}
        <div className="my-auto pt-3">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Os pontinhos do topo (onde ela está) e o "Pular" (ou "Fechar", numa revisão). */
function Trilha({ onb, cores, aoPular }: { onb: Onboarding; cores: CoresDoOnboarding; aoPular: () => void }) {
  const pos = onb.revendo ? null : posicaoNoOnboarding(onb.passo, onb.lista);
  return (
    <div className="flex items-center justify-between gap-3">
      {pos ? (
        <ol aria-label={`Apresentação, passo ${pos.n} de ${pos.de}`} className="flex items-center gap-1.5">
          {onb.lista.map((p, i) => {
            const feito = i < pos.n - 1;
            const agora = i === pos.n - 1;
            return (
              <li key={p} className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className="block h-1.5 rounded-full transition-[width,background] duration-300 motion-reduce:transition-none"
                  style={{
                    width: agora ? 28 : 10,
                    background: agora || feito ? cores.acento : "rgb(255 255 255 / 0.45)",
                    opacity: feito ? 0.6 : 1,
                  }}
                />
                {agora ? (
                  <span className="text-[0.7rem] font-semibold tracking-wide text-white/90">{ROTULO_DO_PASSO[p]}</span>
                ) : (
                  <span className="sr-only">{ROTULO_DO_PASSO[p]}</span>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <span />
      )}
      <button
        type="button"
        onClick={aoPular}
        className={cn(
          "rounded-full px-3 py-1.5 text-xs font-semibold text-white/85 underline-offset-2 hover:bg-white/10 hover:text-white hover:underline",
          FOCO,
        )}
      >
        {onb.revendo ? "Fechar" : "Pular apresentação"}
      </button>
    </div>
  );
}

function BotaoPrincipal({
  children,
  cor,
  onClick,
  focoInicial,
  disabled,
}: {
  children: ReactNode;
  cor: string;
  onClick: () => void;
  focoInicial?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-onb-seguir=""
      {...(focoInicial ? { "data-foco-inicial": "" } : {})}
      className={cn(
        "inline-flex min-h-11 items-center gap-2 rounded-2xl px-5 font-display text-body font-bold text-white shadow-[0_8px_18px_-10px_rgb(20_16_28/0.6)] transition-transform duration-200 hover:brightness-110 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 motion-reduce:transition-none",
        FOCO,
      )}
      style={{ background: cor }}
    >
      {children}
      <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
        <path
          d="M4 10h12m-4.5-4.5L16 10l-4.5 4.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );
}

const BOTAO_QUIETO = cn(
  "inline-flex min-h-10 items-center rounded-full border border-[#e2d3ad] bg-white/70 px-4 text-small font-semibold text-[#5a4a2a] hover:bg-white disabled:cursor-not-allowed disabled:opacity-40",
  FOCO,
);

/* ─── 1. Boas-vindas ──────────────────────────────────────────────────────── */

function BoasVindas({
  dados,
  valores,
  cores,
  onb,
}: {
  dados: NonNullable<OnboardingDoTema["boasVindas"]>;
  valores: Record<string, string | number>;
  cores: CoresDoOnboarding;
  onb: Onboarding;
}) {
  const id = useId();
  return (
    <Palco
      passo={onb.passo}
      rotuloId={`${id}-t`}
      aoEsc={onb.pular}
      topo={<Trilha onb={onb} cores={cores} aoPular={onb.pular} />}
    >
      <article className={cn("rounded-[1.75rem] px-5 pt-6 pb-5 sm:px-9 sm:pt-8 sm:pb-7", o.papel, o.entra)}>
        <p className="text-[0.7rem] font-bold tracking-[0.28em] uppercase" style={{ color: cores.acento }}>
          {preencher(dados.eyebrow, valores)}
        </p>
        <h2 id={`${id}-t`} className={cn("mt-2 text-[1.65rem] leading-[1.15] text-balance sm:text-[2.1rem]", o.serifa)}>
          {preencher(dados.titulo, valores)}
        </h2>

        <div className="mt-5 flex items-start gap-3">
          <span className="mt-0.5 shrink-0">
            <MorkCrt tamanho="sm" px={46} estado="ok" />
          </span>
          <p className={cn("min-w-0 rounded-2xl px-4 py-3 text-small leading-relaxed text-[#3b321f]", o.balao)}>
            <span className="mb-0.5 block text-[0.62rem] font-bold tracking-[0.2em] text-[#8a7a58] uppercase">
              MORK
            </span>
            {preencher(dados.fala, valores)}
          </p>
        </div>

        {dados.recado ? (
          <figure className={cn("mx-1 mt-6 rounded-xl px-5 pt-5 pb-4 sm:mx-3", o.bilhete)}>
            <blockquote className={cn("text-[1.02rem] leading-relaxed text-[#3b321f] italic", o.serifa)}>
              {preencher(dados.recado.texto, valores)}
            </blockquote>
            <figcaption className={cn("mt-2 text-right text-[1.05rem] text-[#6f5a2e] italic", o.serifa)}>
              {preencher(dados.recado.assinatura, valores)}
            </figcaption>
          </figure>
        ) : null}

        <ul className="mt-6 grid grid-cols-2 gap-2 sm:gap-2.5">
          {dados.fatos.map((f, i) => (
            <li key={i} className={cn("rounded-2xl px-3.5 py-3", o.fato)}>
              <p className={cn("text-[1.15rem] leading-tight font-semibold", o.serifa)} style={{ color: cores.acento }}>
                {preencher(f.destaque, valores)}
              </p>
              <p className="mt-1 text-xs leading-snug text-[#5a4a2a]">{preencher(f.texto, valores)}</p>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
          <BotaoPrincipal cor={cores.acento} onClick={() => onb.avancar()} focoInicial>
            {dados.botao}
          </BotaoPrincipal>
        </div>
      </article>
    </Palco>
  );
}

/* ─── 2. Você falou, a gente mudou (efeito `antes-depois`) ───────────────── */

function AntesDepois({
  dados,
  valores,
  cores,
  onb,
}: {
  dados: NonNullable<OnboardingDoTema["antesDepois"]>;
  valores: Record<string, string | number>;
  cores: CoresDoOnboarding;
  onb: Onboarding;
}) {
  const id = useId();
  const [i, setI] = useState(0);
  const [dir, setDir] = useState<"ir" | "voltar">("ir");
  const toque = useRef<{ x: number; y: number } | null>(null);
  const total = dados.pares.length;
  const noFecho = i >= total;
  const par = dados.pares[Math.min(i, total - 1)];
  const ir = (n: number) => {
    const alvo = Math.max(0, Math.min(total, n));
    if (alvo === i) return;
    setDir(alvo > i ? "ir" : "voltar");
    setI(alvo);
  };

  return (
    <Palco
      passo={onb.passo}
      rotuloId={`${id}-t`}
      aoEsc={onb.pular}
      topo={<Trilha onb={onb} cores={cores} aoPular={onb.pular} />}
    >
      <div
        className={o.entra}
        onKeyDown={(e) => {
          if ((e.target as HTMLElement).closest("textarea, input")) return;
          if (e.key === "ArrowRight") {
            e.preventDefault();
            ir(i + 1);
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            ir(i - 1);
          }
        }}
      >
        <header className="px-1 text-center text-white">
          <p className="text-[0.7rem] font-bold tracking-[0.28em] text-white/75 uppercase">
            {preencher(dados.eyebrow, valores)}
          </p>
          <h2 id={`${id}-t`} className={cn("mt-2 text-[1.8rem] leading-tight text-balance sm:text-[2.3rem]", o.serifa)}>
            {preencher(dados.titulo, valores)}
          </h2>
          <p className="mx-auto mt-2 max-w-[34rem] text-small leading-relaxed text-white/80">
            {preencher(dados.intro, valores)}
          </p>
        </header>

        <div
          className={cn("mt-6", o.baralho)}
          onPointerDown={(e) => {
            if (e.pointerType !== "mouse") toque.current = { x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            const t = toque.current;
            toque.current = null;
            if (!t) return;
            const dx = e.clientX - t.x;
            if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(e.clientY - t.y)) ir(i + (dx < 0 ? 1 : -1));
          }}
        >
          {/* As cartas de baixo: o baralho que ela folheia. */}
          {!noFecho && i < total - 1 ? (
            <div aria-hidden className={cn(o.fundoDoBaralho, "translate-x-2 translate-y-3 rotate-[2.2deg]")} />
          ) : null}
          {!noFecho && i < total - 2 ? (
            <div aria-hidden className={cn(o.fundoDoBaralho, "translate-x-4 translate-y-6 rotate-[4deg] opacity-80")} />
          ) : null}

          {noFecho ? (
            <article
              key="fecho"
              data-dir={dir}
              className={cn(
                "flex flex-col items-center rounded-[1.25rem] px-6 py-10 text-center sm:px-12",
                o.papel,
                o.cartaoDoBaralho,
              )}
            >
              <svg viewBox="0 0 60 60" width={58} height={58} aria-hidden focusable="false" className={o.visto}>
                <circle cx="30" cy="30" r="26" fill={cores.acento} />
                <circle cx="30" cy="30" r="20" fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="1.5" />
                <path
                  d="M19 31l7 7 15-16"
                  fill="none"
                  stroke="#fff"
                  strokeWidth="3.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <p
                className={cn("mt-5 max-w-[26rem] text-[1.35rem] leading-snug text-balance sm:text-[1.6rem]", o.serifa)}
              >
                {preencher(dados.fecho, valores)}
              </p>
              <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
                <button type="button" onClick={() => ir(total - 1)} className={BOTAO_QUIETO}>
                  Rever os cartões
                </button>
                <BotaoPrincipal cor={cores.acento} onClick={() => onb.avancar()} focoInicial>
                  {dados.botao}
                </BotaoPrincipal>
              </div>
            </article>
          ) : par ? (
            <article
              key={i}
              data-dir={dir}
              aria-roledescription="cartão"
              aria-label={`${i + 1} de ${total}`}
              className={cn(
                "relative rounded-[1.25rem] px-5 pt-5 pb-6 sm:px-9 sm:pt-7 sm:pb-8",
                o.papel,
                o.cartaoDoBaralho,
              )}
            >
              <p className="absolute top-4 right-5 text-xs font-semibold text-[#8a7a58] tabular-nums sm:top-6 sm:right-7">
                {i + 1} de {total}
              </p>
              <p className="text-[0.68rem] font-bold tracking-[0.24em] text-[#a3242f] uppercase">
                {preencher(dados.rotuloAntes, valores)}
              </p>
              <div className="mt-2 flex gap-2">
                <span aria-hidden className={cn("text-[#a3242f]/70", o.aspas, o.serifa)}>
                  &ldquo;
                </span>
                <blockquote className="min-w-0">
                  <p className={cn("text-[1.2rem] leading-snug text-[#2b2416] italic sm:text-[1.4rem]", o.serifa)}>
                    {par.antes}
                  </p>
                  <svg viewBox="0 0 260 10" className="mt-1.5 h-2.5 w-40 sm:w-56" aria-hidden focusable="false">
                    <path
                      className={o.risco}
                      d="M2 6 Q 30 1 60 5 T 120 5 T 180 4 T 258 5"
                      fill="none"
                      stroke="#a3242f"
                      strokeOpacity="0.55"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                    />
                  </svg>
                </blockquote>
              </div>

              <div aria-hidden className="my-4 flex items-center gap-3 sm:my-5">
                <span className="h-px flex-1 bg-[#e8dcbc]" />
                <svg viewBox="0 0 24 24" className="size-5" focusable="false">
                  <path
                    d="M12 4v15m-6-6 6 6 6-6"
                    fill="none"
                    stroke={cores.acento}
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                <span className="h-px flex-1 bg-[#e8dcbc]" />
              </div>

              <div className="flex items-start gap-3">
                <span
                  aria-hidden
                  className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-full text-white", o.visto)}
                  style={{ background: cores.acento }}
                >
                  <svg viewBox="0 0 20 20" className="size-4" focusable="false">
                    <path
                      d="m4.5 10.5 3.5 3.5 7.5-8"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
                <div className="min-w-0">
                  <p className="text-[0.68rem] font-bold tracking-[0.24em] uppercase" style={{ color: cores.acento }}>
                    {preencher(dados.rotuloDepois, valores)}
                  </p>
                  <p className="mt-1 text-body leading-snug font-semibold text-[#2b2416]">{par.depois}</p>
                </div>
              </div>
            </article>
          ) : null}
        </div>

        {noFecho ? null : (
          <div className="mt-10 flex items-center justify-center gap-4">
            <button
              type="button"
              onClick={() => ir(i - 1)}
              disabled={i === 0}
              aria-label="Cartão anterior"
              className={cn(
                "grid size-11 place-items-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-30",
                FOCO,
              )}
            >
              <svg viewBox="0 0 20 20" className="size-5" aria-hidden focusable="false">
                <path d="M12 4 6 10l6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
            <div className="flex items-center gap-1.5" aria-hidden>
              {dados.pares.map((_, n) => (
                <span
                  key={n}
                  className="block h-1.5 rounded-full transition-[width] duration-300 motion-reduce:transition-none"
                  style={{ width: n === i ? 22 : 7, background: n === i ? "#fff" : "rgb(255 255 255 / 0.4)" }}
                />
              ))}
            </div>
            <button
              type="button"
              onClick={() => ir(i + 1)}
              data-foco-inicial=""
              aria-label={i === total - 1 ? "Ver o fecho" : "Próximo cartão"}
              className={cn(
                "inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-small font-bold text-[#2b2416] shadow-lg hover:bg-[#fffaf0]",
                FOCO,
              )}
            >
              {i === total - 1 ? "E agora" : "Próximo"}
              <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
                <path d="M8 4l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        )}
        {noFecho ? null : (
          <p className="mt-3 text-center text-[0.7rem] text-white/60">
            Use as setas do teclado ou arraste o cartão para o lado.
          </p>
        )}
      </div>
    </Palco>
  );
}

/* ─── 3. O tour guiado na tela real (efeito `tour`) ───────────────────────── */

interface Medida {
  top: number;
  left: number;
  width: number;
  height: number;
}

const ESTREITO = 640;
const FOLGA = 8;
const LARGURA_DA_DICA = 360;

function emPosicaoFixa(el: Element): boolean {
  for (let n: Element | null = el; n && n !== document.body; n = n.parentElement) {
    const p = getComputedStyle(n).position;
    if (p === "fixed" || p === "sticky") return true;
  }
  return false;
}

/** Leva o alvo para a área livre (fora da folha, no celular). */
function rolarAte(el: Element, livre: { topo: number; baixo: number }, suave: boolean) {
  if (emPosicaoFixa(el)) return;
  const r = el.getBoundingClientRect();
  const util = window.innerHeight - livre.topo - livre.baixo;
  const alvoTop = r.height > util - 24 ? livre.topo + 16 : livre.topo + (util - r.height) / 2;
  const delta = r.top - alvoTop;
  if (Math.abs(delta) > 4) window.scrollBy({ top: delta, behavior: suave ? "smooth" : "auto" });
}

function onde(
  r: Medida,
  dica: { w: number; h: number },
): { top: number; left: number; seta: "cima" | "baixo" | "esquerda" | "direita" | null; setaEm: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const vTop = Math.max(r.top, 12);
  const vBottom = Math.min(r.top + r.height, vh - 12);
  const alto = r.height > vh * 0.5;
  const cabeAbaixo = vh - vBottom >= dica.h + 28;
  const cabeAcima = vTop >= dica.h + 28;
  const cabeDireita = vw - (r.left + r.width) >= dica.w + 36;
  const cabeEsquerda = r.left >= dica.w + 36;
  const clampV = (t: number) => Math.max(16, Math.min(vh - dica.h - 16, t));
  const clampH = (l: number) => Math.max(16, Math.min(vw - dica.w - 16, l));
  const centroV = (vTop + vBottom) / 2;
  const centroH = r.left + r.width / 2;
  if ((alto || (!cabeAbaixo && !cabeAcima)) && cabeDireita) {
    const top = clampV(alto ? vTop + 24 : centroV - dica.h / 2);
    return {
      top,
      left: r.left + r.width + 20,
      seta: "esquerda",
      setaEm: Math.min(dica.h - 24, Math.max(18, (alto ? vTop + 56 : centroV) - top)),
    };
  }
  if ((alto || (!cabeAbaixo && !cabeAcima)) && cabeEsquerda) {
    const top = clampV(alto ? vTop + 24 : centroV - dica.h / 2);
    return {
      top,
      left: r.left - dica.w - 20,
      seta: "direita",
      setaEm: Math.min(dica.h - 24, Math.max(18, (alto ? vTop + 56 : centroV) - top)),
    };
  }
  if (cabeAbaixo) {
    const left = clampH(centroH - dica.w / 2);
    return { top: vBottom + 18, left, seta: "cima", setaEm: Math.min(dica.w - 24, Math.max(18, centroH - left)) };
  }
  if (cabeAcima) {
    const left = clampH(centroH - dica.w / 2);
    return {
      top: vTop - dica.h - 18,
      left,
      seta: "baixo",
      setaEm: Math.min(dica.w - 24, Math.max(18, centroH - left)),
    };
  }
  return { top: vh - dica.h - 16, left: clampH(centroH - dica.w / 2), seta: null, setaEm: 0 };
}

function TourGuiado({
  onboarding,
  cores,
  onb,
}: {
  onboarding: OnboardingDoTema | undefined;
  cores: CoresDoOnboarding;
  onb: Onboarding;
}) {
  const montado = useMontado();
  const reduzido = useMovimentoReduzido();
  const id = useId();
  const [paradas, setParadas] = useState<ParadaDoTour[] | null>(null);
  const [i, setI] = useState(0);
  const [medida, setMedida] = useState<Medida | null>(null);
  const [tamanho, setTamanho] = useState<{ w: number; h: number }>({ w: LARGURA_DA_DICA, h: 200 });
  const [estreito, setEstreito] = useState(false);
  // No celular, a folha fica embaixo; sobe para o topo só quando o alvo mora preso embaixo (a barra de botões).
  const [ladoDaFolha, setLadoDaFolha] = useState<"base" | "topo">("base");
  const dicaRef = useRef<HTMLDivElement>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const [anuncio, setAnuncio] = useState("");

  // As paradas são as que EXISTEM na tela agora (sem temporada, sem cantinho).
  useEffect(() => {
    const lista = paradasDoTour(onboarding, (alvo) => document.querySelector(seletorDoAlvo(alvo)) !== null);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- a tela só existe depois da hidratação
    setParadas(lista);
    if (lista.length === 0) onb.avancar();
    // Só na montagem: as paradas não mudam no meio do tour.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const parada = paradas?.[i];
  const ultima = paradas ? i === paradas.length - 1 : false;

  // Mede o alvo, seguindo a rolagem e o tamanho da janela.
  useEffect(() => {
    if (!parada) return;
    const el = document.querySelector(seletorDoAlvo(parada.alvo));
    if (!el) return;
    let quadro = 0;
    const medir = () => {
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        setMedida({ top: r.top, left: r.left, width: r.width, height: r.height });
        setEstreito(window.innerWidth < ESTREITO);
      });
    };
    medir();
    window.addEventListener("scroll", medir, { passive: true, capture: true });
    window.addEventListener("resize", medir);
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    return () => {
      cancelAnimationFrame(quadro);
      window.removeEventListener("scroll", medir, { capture: true });
      window.removeEventListener("resize", medir);
      obs.disconnect();
    };
  }, [parada]);

  // A dica medida, e o alvo levado para a área livre. Depois o foco vai para o título.
  useLayoutEffect(() => {
    if (!parada) return;
    const el = document.querySelector(seletorDoAlvo(parada.alvo));
    const d = dicaRef.current;
    const h = d?.offsetHeight ?? 200;
    const w = d?.offsetWidth ?? LARGURA_DA_DICA;
    setTamanho((t) => (t.h === h && t.w === w ? t : { w, h }));
    if (el) {
      const celular = window.innerWidth < ESTREITO;
      const r = el.getBoundingClientRect();
      const embaixo = r.top + r.height / 2 > window.innerHeight * 0.5 && emPosicaoFixa(el);
      setLadoDaFolha(embaixo ? "topo" : "base");
      const livre = celular
        ? embaixo
          ? { topo: h + 12, baixo: 12 }
          : { topo: 12, baixo: h + 12 }
        : { topo: 16, baixo: 16 };
      rolarAte(el, livre, !reduzido);
    }
    // No celular, perto do fim da página a rolagem não alcança a área livre: aí a folha sobe para o topo.
    const conferir = window.setTimeout(
      () => {
        if (!el || window.innerWidth >= ESTREITO) return;
        const r = el.getBoundingClientRect();
        if (r.top + Math.min(r.height, 80) > window.innerHeight - h - 12) setLadoDaFolha("topo");
      },
      reduzido ? 60 : 520,
    );
    const t = window.setTimeout(() => tituloRef.current?.focus({ preventScroll: true }), 40);
    if (paradas) setAnuncio(`Parada ${i + 1} de ${paradas.length}: ${parada.titulo}. ${parada.texto}`);
    return () => {
      window.clearTimeout(t);
      window.clearTimeout(conferir);
    };
    // A cada parada (o tamanho da dica é lido aqui mesmo).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parada, estreito]);

  // Foco preso na dica enquanto o tour estiver aberto.
  useEffect(() => {
    const segurar = (e: FocusEvent) => {
      const d = dicaRef.current;
      if (d && e.target instanceof Node && !d.contains(e.target) && !naCutscene(e.target)) {
        tituloRef.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener("focusin", segurar);
    return () => document.removeEventListener("focusin", segurar);
  }, []);

  if (!montado || !paradas || !parada) return null;

  const proximo = () => (ultima ? onb.avancar() : setI((n) => n + 1));
  const voltar = () => setI((n) => Math.max(0, n - 1));
  // O destaque, recortado à área livre (no celular, fora da folha).
  const foco = (() => {
    if (!medida) return null;
    const vh = window.innerHeight;
    const minTop = estreito && ladoDaFolha === "topo" ? tamanho.h + 6 : 4;
    const maxBottom = estreito && ladoDaFolha === "base" ? vh - tamanho.h - 6 : vh - 4;
    const top = Math.max(medida.top - FOLGA, minTop);
    const bottom = Math.min(medida.top + medida.height + FOLGA, maxBottom);
    const left = Math.max(medida.left - FOLGA, 4);
    const right = Math.min(medida.left + medida.width + FOLGA, window.innerWidth - 4);
    if (bottom - top < 8) return null;
    return { top, left, width: right - left, height: bottom - top };
  })();
  const pos = medida && !estreito ? onde(medida, tamanho) : null;

  const conteudo = (
    <div className={cn("rounded-2xl px-5 pt-4 pb-4", o.papel, o.dicaConteudo)} key={parada.alvo}>
      <div className="flex items-center justify-between gap-3">
        <p className="text-[0.66rem] font-bold tracking-[0.22em] uppercase" style={{ color: cores.acento }}>
          {i + 1} de {paradas.length}
        </p>
        <button
          type="button"
          onClick={onb.pular}
          className={cn(
            "rounded-full px-2 py-1 text-xs font-semibold text-[#8a7a58] hover:text-[#2b2416] hover:underline",
            FOCO,
          )}
        >
          {onb.revendo ? "Fechar" : "Pular"}
        </button>
      </div>
      <h2
        id={`${id}-t`}
        ref={tituloRef}
        tabIndex={-1}
        className={cn("mt-1 text-[1.2rem] leading-snug outline-none", o.serifa)}
      >
        {parada.titulo}
      </h2>
      <p id={`${id}-d`} className="mt-1.5 text-small leading-relaxed text-[#4a3f2a]">
        {parada.texto}
      </p>
      <div className="mt-3 h-1 overflow-hidden rounded-full bg-[#efe5cb]" aria-hidden>
        <div
          className="h-full rounded-full transition-[width] duration-300 motion-reduce:transition-none"
          style={{ width: `${((i + 1) / paradas.length) * 100}%`, background: cores.acento }}
        />
      </div>
      <div className="mt-3 flex items-center justify-between gap-2">
        <button type="button" onClick={voltar} disabled={i === 0} className={cn(BOTAO_QUIETO, "min-h-9 px-3 text-xs")}>
          ← Voltar
        </button>
        <button
          type="button"
          onClick={proximo}
          className={cn(
            "inline-flex min-h-10 items-center gap-1.5 rounded-full px-4 text-small font-bold text-white hover:brightness-110",
            FOCO,
          )}
          style={{ background: cores.acento }}
        >
          <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
            <path
              d="m4.5 10.5 3.5 3.5 7.5-8"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
          {ultima ? "Concluir" : "Próximo"}
        </button>
      </div>
    </div>
  );

  return createPortal(
    <div data-onboarding="" data-onb-passo="tour" style={{ ["--acento" as string]: cores.acento } as CSSProperties}>
      <p className="sr-only" aria-live="polite">
        {anuncio}
      </p>
      {/* A tela fica visível e rola, mas não recebe clique durante o tour. */}
      <div className={o.bloqueio} aria-hidden onClick={() => tituloRef.current?.focus({ preventScroll: true })} />
      {foco ? <div aria-hidden className={o.foco} style={foco} /> : null}
      <div
        ref={dicaRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-t`}
        aria-describedby={`${id}-d`}
        className={estreito ? o.folha : o.dica}
        data-lado={estreito ? ladoDaFolha : undefined}
        style={
          estreito
            ? ladoDaFolha === "topo"
              ? { top: 0, padding: "max(0.5rem, env(safe-area-inset-top)) 0.5rem 0" }
              : { bottom: 0, padding: "0 0.5rem max(0.5rem, env(safe-area-inset-bottom))" }
            : {
                width: LARGURA_DA_DICA,
                top: pos?.top ?? window.innerHeight - tamanho.h - 24,
                left: pos?.left ?? 24,
              }
        }
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            onb.pular();
          } else if (e.key === "ArrowRight") {
            e.preventDefault();
            proximo();
          } else if (e.key === "ArrowLeft") {
            e.preventDefault();
            voltar();
          } else if (e.key === "Tab" && dicaRef.current) {
            const f = [...dicaRef.current.querySelectorAll<HTMLElement>(FOCAVEIS)];
            const primeiro = f[0];
            const ultimo = f[f.length - 1];
            if (!primeiro || !ultimo) return;
            if (e.shiftKey && (document.activeElement === primeiro || document.activeElement === tituloRef.current)) {
              e.preventDefault();
              ultimo.focus();
            } else if (!e.shiftKey && document.activeElement === ultimo) {
              e.preventDefault();
              primeiro.focus();
            }
          }
        }}
      >
        {pos?.seta && !estreito ? (
          <span
            aria-hidden
            className={o.seta}
            style={
              pos.seta === "cima"
                ? { top: -7, left: pos.setaEm - 7, borderLeft: "1px solid #e8dcbc", borderTop: "1px solid #e8dcbc" }
                : pos.seta === "baixo"
                  ? {
                      bottom: -7,
                      left: pos.setaEm - 7,
                      borderRight: "1px solid #e8dcbc",
                      borderBottom: "1px solid #e8dcbc",
                    }
                  : pos.seta === "esquerda"
                    ? {
                        left: -7,
                        top: pos.setaEm - 7,
                        borderLeft: "1px solid #e8dcbc",
                        borderBottom: "1px solid #e8dcbc",
                      }
                    : {
                        right: -7,
                        top: pos.setaEm - 7,
                        borderRight: "1px solid #e8dcbc",
                        borderTop: "1px solid #e8dcbc",
                      }
            }
          />
        ) : null}
        {estreito ? <div className="mx-auto max-w-[34rem]">{conteudo}</div> : conteudo}
      </div>
    </div>,
    document.body,
  );
}

/* ─── 4. A carta de treino (nunca grava, nunca conta ração) ───────────────── */

function CartaDeTreino({
  dados,
  valores,
  cores,
  onb,
}: {
  dados: NonNullable<OnboardingDoTema["treino"]>;
  valores: Record<string, string | number>;
  cores: CoresDoOnboarding;
  onb: Onboarding;
}) {
  const id = useId();
  const [fase, setFase] = useState<"convite" | "treino">(onb.revendo ? "treino" : "convite");
  const [estado, setEstado] = useState<EstadoDoTreino>(TREINO_VAZIO);
  const [retorno, setRetorno] = useState<{ n: number; texto: string } | null>(null);
  const [editando, setEditando] = useState(false);
  const [rascunho, setRascunho] = useState(dados.carta.corpo);
  const feitos = feitosNoTreino(estado);
  const agir = (acao: AcaoDoTreino) => {
    const r = noTreino(estado, acao, dados.retorno);
    setEstado(r.estado);
    if (r.retorno) setRetorno((v) => ({ n: (v?.n ?? 0) + 1, texto: preencher(r.retorno, valores) }));
  };
  const palavras = (t: string) => t.trim().split(/\s+/).filter(Boolean).length;

  if (fase === "convite") {
    return (
      <Palco
        passo={onb.passo}
        rotuloId={`${id}-t`}
        aoEsc={onb.pular}
        topo={<Trilha onb={onb} cores={cores} aoPular={onb.pular} />}
      >
        <article className={cn("rounded-[1.75rem] px-6 py-7 text-center sm:px-10", o.papel, o.entra)}>
          <span className="mx-auto block w-fit">
            <MorkCrt tamanho="sm" px={56} estado="ok" />
          </span>
          <h2 id={`${id}-t`} className={cn("mt-4 text-[1.6rem] leading-tight text-balance", o.serifa)}>
            {preencher(dados.convite.titulo, valores)}
          </h2>
          <p className="mx-auto mt-2 max-w-[30rem] text-small leading-relaxed text-[#4a3f2a]">
            {preencher(dados.convite.texto, valores)}
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button type="button" onClick={() => onb.avancar()} className={BOTAO_QUIETO}>
              {dados.convite.recusar}
            </button>
            <BotaoPrincipal cor={cores.acento} onClick={() => setFase("treino")} focoInicial>
              {dados.convite.aceitar}
            </BotaoPrincipal>
          </div>
        </article>
      </Palco>
    );
  }

  const motivos = estado.veredito ? MOTIVOS_AVALIACAO[estado.veredito] : [];
  const CHIP = cn(
    "inline-flex min-h-10 w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-small font-semibold",
    FOCO,
  );
  const passos: Array<[keyof typeof feitos, string]> = [
    ["assunto", "Assunto"],
    ["ideia", "Ideia"],
    ["veredito", "Veredito"],
    ["porque", "Porquê"],
    ["reescreveu", "Reescrita"],
  ];
  return (
    <Palco
      passo={onb.passo}
      rotuloId={`${id}-t`}
      aoEsc={onb.pular}
      largura="max-w-[60rem]"
      topo={<Trilha onb={onb} cores={cores} aoPular={onb.pular} />}
    >
      <div className={cn("rounded-[1.75rem] px-4 pt-5 pb-5 sm:px-7", o.papel, o.entra)}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id={`${id}-t`} className={cn("text-[1.35rem] leading-tight", o.serifa)}>
            Carta de treino
          </h2>
          <p
            className="rounded-full px-3 py-1 text-xs font-semibold"
            style={{ background: cores.suave, color: cores.acento }}
          >
            {preencher(dados.aviso, valores)}
          </p>
        </div>
        <ol aria-label="O que você já praticou" className="mt-3 flex flex-wrap gap-1.5">
          {passos.map(([k, rotulo]) => (
            <li
              key={k}
              className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[0.7rem] font-semibold"
              style={
                feitos[k]
                  ? { borderColor: cores.acento, color: cores.acento, background: "#fff" }
                  : { borderColor: "#e2d3ad", color: "#8a7a58" }
              }
            >
              {feitos[k] ? "✓" : "○"} {rotulo}
              <span className="sr-only">{feitos[k] ? ", feito" : ", ainda não"}</span>
            </li>
          ))}
        </ol>

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <article
            aria-label="A carta de treino"
            className="rounded-2xl border border-[#e8dcbc] bg-white px-4 py-4 sm:px-5"
          >
            <p className="text-xs text-[#8a7a58]">
              Para <span className="font-semibold text-[#2b2416]">{dados.carta.para}</span>
            </p>
            <p className="mt-1 [font-family:Arial,Helvetica,sans-serif] text-body font-bold text-[#2b2416]">
              {dados.carta.assunto}
            </p>
            {editando ? (
              <div className="mt-3">
                <label htmlFor={`${id}-r`} className="text-xs font-semibold text-[#5a4a2a]">
                  Eu escreveria assim{" "}
                  <span className="font-normal text-[#8a7a58] tabular-nums">
                    ({palavras(rascunho)} palavras, o original tem {palavras(dados.carta.corpo)})
                  </span>
                </label>
                <textarea
                  id={`${id}-r`}
                  value={rascunho}
                  onChange={(e) => setRascunho(e.target.value)}
                  rows={7}
                  className={cn(
                    "mt-1 block w-full resize-y rounded-xl border border-[#d9caa3] bg-[#fffef9] px-3 py-2.5 [font-family:Arial,Helvetica,sans-serif] text-small leading-relaxed",
                    FOCO,
                  )}
                />
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      agir({ tipo: "reescreveu", corpo: rascunho });
                      setEditando(false);
                    }}
                    className={cn(
                      "inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-bold text-white",
                      FOCO,
                    )}
                    style={{ background: cores.acento }}
                  >
                    Salvar minha versão
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditando(false)}
                    className={cn(BOTAO_QUIETO, "min-h-9 text-xs")}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : (
              <p className="mt-3 [font-family:Arial,Helvetica,sans-serif] text-small leading-relaxed whitespace-pre-wrap text-[#2b2416]">
                {estado.versao ?? dados.carta.corpo}
              </p>
            )}
            {!editando ? (
              <button
                type="button"
                onClick={() => setEditando(true)}
                className={cn(
                  "mt-4 inline-flex min-h-10 items-center gap-2 rounded-2xl border-2 border-[#2b2416] bg-white px-4 text-small font-bold text-[#2b2416] hover:bg-[#fffaf0]",
                  FOCO,
                )}
              >
                ✎ {estado.versao ? "Editar minha versão" : "Eu escreveria assim"}
              </button>
            ) : null}
            <p className="mt-4 border-t border-[#efe5cb] pt-3 text-xs leading-snug text-[#5a4a2a]">
              <span className="font-semibold text-[#2b2416]">Gatilho: </span>
              {dados.carta.gatilho}
            </p>
          </article>

          <div className="flex flex-col gap-3">
            <fieldset className="rounded-2xl border border-[#e8dcbc] bg-white px-4 py-3">
              <legend className="px-1 text-small font-bold text-[#2b2416]">Qual assunto você abriria?</legend>
              <div className="mt-1 grid grid-cols-1 gap-1.5">
                {dados.carta.assuntos.map((a, n) => {
                  const ativo = estado.assunto === n;
                  return (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={ativo}
                      data-foco-inicial={n === 0 ? "" : undefined}
                      onClick={() => agir({ tipo: "assunto", valor: n })}
                      className={cn(CHIP, "[font-family:Arial,Helvetica,sans-serif]")}
                      style={
                        ativo ? { borderColor: cores.acento, background: cores.suave } : { borderColor: "#e2d3ad" }
                      }
                    >
                      <span
                        aria-hidden
                        className="grid size-4 shrink-0 place-items-center rounded-full border"
                        style={{
                          borderColor: ativo ? cores.acento : "#cdbb8f",
                          background: ativo ? cores.acento : "transparent",
                        }}
                      >
                        {ativo ? <span className="size-1.5 rounded-full bg-white" /> : null}
                      </span>
                      {a}
                    </button>
                  );
                })}
                <button
                  type="button"
                  aria-pressed={estado.assunto === "nenhum"}
                  onClick={() => agir({ tipo: "assunto", valor: "nenhum" })}
                  className={cn(CHIP, "border-dashed font-medium text-[#6f5a2e]")}
                  style={
                    estado.assunto === "nenhum"
                      ? { borderColor: "#2b2416", background: "#2b2416", color: "#fff" }
                      : { borderColor: "#d9caa3" }
                  }
                >
                  Nenhum me faria abrir
                </button>
              </div>
            </fieldset>

            <fieldset className="rounded-2xl border border-[#e8dcbc] bg-white px-4 py-3">
              <legend className="px-1 text-small font-bold text-[#2b2416]">
                As ideias <span className="font-normal text-[#8a7a58]">(opcional)</span>
              </legend>
              <ol className="mt-1 flex flex-col gap-1.5">
                {dados.carta.ideias.map((ideia, n) => {
                  const ativo = estado.ideia === n;
                  return (
                    <li
                      key={n}
                      className="flex items-start justify-between gap-2 rounded-xl border px-3 py-2"
                      style={{
                        borderColor: ativo ? cores.acento : "#efe5cb",
                        background: ativo ? cores.suave : "#fffef9",
                      }}
                    >
                      <p className="min-w-0 text-xs leading-snug text-[#2b2416]">
                        <span className="font-bold">Ideia {n + 1}. </span>
                        {ideia}
                      </p>
                      <button
                        type="button"
                        aria-pressed={ativo}
                        onClick={() => agir({ tipo: "ideia", valor: n })}
                        className={cn(
                          "inline-flex min-h-8 shrink-0 items-center rounded-full border px-2.5 text-[0.7rem] font-semibold",
                          FOCO,
                        )}
                        style={
                          ativo
                            ? { background: cores.acento, borderColor: cores.acento, color: "#fff" }
                            : { borderColor: "#d9caa3", color: "#2b2416" }
                        }
                      >
                        {ativo ? "Preferida" : "Prefiro esta"}
                        <span className="sr-only">: ideia {n + 1}</span>
                      </button>
                    </li>
                  );
                })}
              </ol>
            </fieldset>

            <div className="rounded-2xl border border-[#e8dcbc] bg-white px-4 py-3">
              <p className="text-small font-bold text-[#2b2416]">Você enviaria?</p>
              <div className="mt-2 grid grid-cols-2 gap-2" role="group" aria-label="Veredito do treino">
                {(["nao_enviaria", "enviaria"] as const).map((v) => {
                  const ativo = estado.veredito === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => agir({ tipo: "veredito", valor: v })}
                      className={cn(
                        "inline-flex min-h-11 items-center justify-center rounded-2xl border-2 px-2 font-display text-small font-bold",
                        FOCO,
                      )}
                      style={
                        ativo
                          ? {
                              background: v === "enviaria" ? cores.acento : "#2b2416",
                              borderColor: v === "enviaria" ? cores.acento : "#2b2416",
                              color: "#fff",
                            }
                          : { borderColor: "#d9caa3", color: "#2b2416" }
                      }
                    >
                      {v === "enviaria" ? "Enviaria" : "Não enviaria"}
                    </button>
                  );
                })}
              </div>
              {estado.veredito ? (
                <div className={cn("mt-3", o.retorno)}>
                  <p className="text-xs font-semibold text-[#5a4a2a]">
                    {estado.veredito === "enviaria" ? "Por que enviaria?" : "Por que não enviaria?"}
                  </p>
                  <div role="group" aria-label="Motivos do treino" className="mt-1.5 flex flex-wrap gap-1.5">
                    {motivos.map((m) => {
                      const ativo = estado.motivos.includes(m.id);
                      return (
                        <button
                          key={m.id}
                          type="button"
                          aria-pressed={ativo}
                          onClick={() => agir({ tipo: "motivo", id: m.id })}
                          className={cn(
                            "inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-semibold",
                            FOCO,
                          )}
                          style={
                            ativo
                              ? { background: "#2b2416", borderColor: "#2b2416", color: "#fff" }
                              : { borderColor: "#d9caa3", color: "#2b2416" }
                          }
                        >
                          {m.rotulo}
                        </button>
                      );
                    })}
                  </div>
                  <label htmlFor={`${id}-c`} className="mt-2 block text-xs font-semibold text-[#5a4a2a]">
                    Comentário <span className="font-normal text-[#8a7a58]">(opcional)</span>
                  </label>
                  <textarea
                    id={`${id}-c`}
                    rows={2}
                    value={estado.comentario}
                    onChange={(e) => agir({ tipo: "comentario", texto: e.target.value })}
                    placeholder="Na tela de verdade, ele grava sozinho enquanto você escreve."
                    className={cn(
                      "mt-1 block w-full resize-y rounded-xl border border-[#d9caa3] bg-[#fffef9] px-3 py-2 text-xs leading-relaxed placeholder:text-[#a8987a]",
                      FOCO,
                    )}
                  />
                </div>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <div className="flex min-h-12 min-w-0 flex-1 basis-64 items-center gap-2.5" aria-live="polite">
            {retorno ? (
              <div
                key={retorno.n}
                className={cn(
                  "flex items-center gap-2.5 rounded-2xl px-3 py-2 text-small leading-snug",
                  o.retorno,
                  o.balao,
                )}
              >
                <MorkCrt tamanho="sm" px={30} estado="ok" />
                <span className="min-w-0 text-[#3b321f]">{retorno.texto}</span>
              </div>
            ) : (
              <p className="text-xs text-[#8a7a58]">Toque em qualquer coisa: o MORK comenta cada ação.</p>
            )}
          </div>
          <BotaoPrincipal cor={cores.acento} onClick={() => onb.avancar({ treinou: true })}>
            {feitos.veredito ? dados.botao : "Terminar o treino"}
          </BotaoPrincipal>
        </div>
        {feitos.veredito ? (
          <p className={cn("mt-2 text-right text-xs text-[#6f5a2e]", o.retorno)}>{preencher(dados.fim, valores)}</p>
        ) : null}
      </div>
    </Palco>
  );
}

/* ─── 5. Os atalhos ───────────────────────────────────────────────────────── */

function CartaoDeAtalhos({
  dados,
  cores,
  onb,
}: {
  dados: OnboardingDoTema["atalhos"];
  cores: CoresDoOnboarding;
  onb: Onboarding;
}) {
  const id = useId();
  const titulo = dados?.titulo ?? ATALHOS_NEUTROS.titulo;
  const nota = dados?.nota ?? ATALHOS_NEUTROS.nota;
  const botao = onb.revendo ? "Fechar" : (dados?.botao ?? ATALHOS_NEUTROS.botao);
  return (
    <Palco
      passo={onb.passo}
      rotuloId={`${id}-t`}
      aoEsc={onb.pular}
      topo={<Trilha onb={onb} cores={cores} aoPular={onb.pular} />}
    >
      <article className={cn("rounded-[1.75rem] px-5 pt-6 pb-6 sm:px-9", o.papel, o.entra)}>
        <p className="text-[0.7rem] font-bold tracking-[0.28em] uppercase" style={{ color: cores.acento }}>
          Teclado
        </p>
        <h2 id={`${id}-t`} className={cn("mt-1.5 text-[1.6rem] leading-tight", o.serifa)}>
          {titulo}
        </h2>
        <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-2.5 sm:grid-cols-2">
          {ATALHOS_DO_CALIBRADOR.map((a) => (
            <div key={a.oQue} className="flex items-center gap-3 rounded-xl bg-white/60 px-3 py-2">
              <dt className="flex shrink-0 items-center gap-1">
                {a.teclas.map((t, n) => (
                  <span key={t} className="flex items-center gap-1">
                    {n > 0 ? <span className="text-xs text-[#8a7a58]">{a.junta}</span> : null}
                    <kbd className={o.tecla}>{t}</kbd>
                  </span>
                ))}
              </dt>
              <dd className="text-small leading-snug text-[#2b2416]">{a.oQue}</dd>
            </div>
          ))}
        </dl>
        <p
          className="mt-5 flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-xs leading-relaxed"
          style={{ background: cores.suave, color: "#3b321f" }}
        >
          <svg
            viewBox="0 0 20 20"
            className="mt-px size-4 shrink-0"
            aria-hidden
            focusable="false"
            style={{ color: cores.acento }}
          >
            <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <path d="M10 9v5M10 6.2v.1" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
          </svg>
          {nota}
        </p>
        <div className="mt-6 flex justify-end">
          <BotaoPrincipal cor={cores.acento} onClick={() => onb.avancar()} focoInicial>
            {botao}
          </BotaoPrincipal>
        </div>
      </article>
    </Palco>
  );
}

/* ─── O passo da vez ──────────────────────────────────────────────────────── */

/**
 * Mostra o passo atual do onboarding (menos a abertura, que o Calibrador
 * desenha com a peça que já existia). Sem nada a mostrar, não desenha nada.
 */
export function PassoDoOnboardingNaTela({
  onb,
  onboarding,
  cores,
  valores,
}: {
  onb: Onboarding;
  onboarding: OnboardingDoTema | undefined;
  cores: CoresDoOnboarding;
  /** Marcadores: {nome}, {total}, {kgAvaliacao}, {kgReescrita}, {casa}. */
  valores: Record<string, string | number>;
}) {
  switch (onb.passo) {
    case "boas-vindas":
      return onboarding?.boasVindas ? (
        <BoasVindas dados={onboarding.boasVindas} valores={valores} cores={cores} onb={onb} />
      ) : null;
    case "antes-depois":
      return onboarding?.antesDepois ? (
        <AntesDepois dados={onboarding.antesDepois} valores={valores} cores={cores} onb={onb} />
      ) : null;
    case "tour":
      return <TourGuiado onboarding={onboarding} cores={cores} onb={onb} />;
    case "treino":
      return onboarding?.treino ? (
        <CartaDeTreino dados={onboarding.treino} valores={valores} cores={cores} onb={onb} />
      ) : null;
    case "atalhos":
      return <CartaoDeAtalhos dados={onboarding?.atalhos} cores={cores} onb={onb} />;
    default:
      return null;
  }
}

/** Os marcadores do onboarding a partir do tema e de quem avalia. */
export function valoresDoOnboarding(
  temporada: Temporada | undefined,
  base: { nome: string; total: number },
): Record<string, string | number> {
  const d = temporada?.carregado.tema.doacao;
  return {
    nome: base.nome,
    total: base.total,
    ...(d ? { kgAvaliacao: formatarKg(d.kgPorAvaliacao), kgReescrita: formatarKg(d.kgPorReescrita) } : {}),
    ...(temporada?.cores.nomeDaCasa ? { casa: temporada.cores.nomeDaCasa } : {}),
  };
}

/* ─── "Como usar": o botão discreto, sempre à mão ─────────────────────────── */

const DESCRICAO_DO_PASSO: Record<PassoDoOnboarding, string> = {
  "boas-vindas": "O recado de boas-vindas",
  "antes-depois": "O que mudou desde a rodada passada",
  abertura: "A casa",
  tour: "Tour pela tela, parada por parada",
  treino: "Praticar numa carta de mentira",
  atalhos: "Os atalhos do teclado",
};

export function ComoUsar({
  onb,
  rotulo = "Como usar",
  aoEscolher,
}: {
  onb: Onboarding;
  rotulo?: string;
  aoEscolher: (passo: PassoDoOnboarding) => void;
}) {
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!aberto) return;
    const fora = (e: PointerEvent) => {
      if (raiz.current && e.target instanceof Node && !raiz.current.contains(e.target)) setAberto(false);
    };
    document.addEventListener("pointerdown", fora);
    raiz.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    return () => document.removeEventListener("pointerdown", fora);
  }, [aberto]);

  if (onb.opcoes.length === 0) return null;
  return (
    <div ref={raiz} className="relative" data-tour="como-usar">
      <button
        ref={botao}
        type="button"
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={`${id}-menu`}
        onClick={() => setAberto((v) => !v)}
        className={cn(
          "inline-flex min-h-8 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-hover",
          FOCO,
        )}
      >
        <svg viewBox="0 0 20 20" className="size-3.5" aria-hidden focusable="false">
          <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.6" />
          <path
            d="M7.8 7.8a2.3 2.3 0 1 1 3.2 2.1c-.6.3-1 .8-1 1.5v.3M10 14.3v.1"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </svg>
        {rotulo}
      </button>
      {aberto ? (
        <div
          id={`${id}-menu`}
          role="menu"
          aria-label={rotulo}
          className={cn(
            "absolute top-full left-0 z-40 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-2xl border border-border-strong bg-white p-1.5 shadow-xl sm:right-0 sm:left-auto",
            o.dicaConteudo,
          )}
          onKeyDown={(e) => {
            const itens = [...(raiz.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
            const i = itens.indexOf(document.activeElement as HTMLElement);
            if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setAberto(false);
              botao.current?.focus();
            } else if (e.key === "ArrowDown") {
              e.preventDefault();
              e.stopPropagation();
              itens[(i + 1) % itens.length]?.focus();
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              e.stopPropagation();
              itens[(i - 1 + itens.length) % itens.length]?.focus();
            } else if (e.key === "Tab") {
              setAberto(false);
            }
          }}
        >
          <p className="px-2.5 pt-1.5 pb-1 text-[0.66rem] font-bold tracking-wide text-foreground-subtle uppercase">
            Rever
          </p>
          {onb.opcoes.map((p) => (
            <button
              key={p}
              type="button"
              role="menuitem"
              onClick={() => {
                setAberto(false);
                aoEscolher(p);
              }}
              className={cn(
                "flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2 text-left text-small text-foreground hover:bg-surface-hover focus-visible:bg-surface-hover",
                FOCO,
              )}
            >
              <span>
                <span className="block font-semibold">{ROTULO_DO_PASSO[p]}</span>
                <span className="block text-xs text-foreground-muted">{DESCRICAO_DO_PASSO[p]}</span>
              </span>
              <span aria-hidden className="text-foreground-subtle">
                →
              </span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
