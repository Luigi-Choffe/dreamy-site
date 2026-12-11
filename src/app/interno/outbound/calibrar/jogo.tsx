"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import Link from "next/link";
import {
  CONQUISTAS,
  coracoesDeAmizade,
  concordancia,
  conquistaPorId,
  etapasDaJornada,
  nomeDaConquista,
  PONTOS,
  preferenciaMaisClara,
  type EscolhasDoJogo,
  type FalaDoJogo,
  type IdDaConquista,
  type ParDoJogo,
  type Placar,
} from "@/lib/outbound/calibragem-jogo";
import type { VencedoraDoPar } from "@/lib/outbound/calibragem-pares";
import { preencher, type TemaDaTemporada1 } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { MorkCrt } from "../mork-crt";
import s from "./jogo.module.css";

/**
 * As peças visuais do jogo do Calibrador por pares (regras em
 * src/lib/outbound/calibragem-jogo.ts). A plantação cresce um canteiro por
 * par; o MORK fala o que acabou de acontecer; carimbos batem quando entram;
 * no fim, o colofão do lote impresso.
 */

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

// ─── Som (opcional, desligado por padrão) ────────────────────────────────────

type Som = "toque" | "carimbo" | "fim";
const CHAVE_SOM = "calibrar:som";
const ouvintesDoSom = new Set<() => void>();

/**
 * Nomes alternativos dos carimbos, do tema LOCAL de quem avalia (docs/TEMPORADAS.md,
 * `temporada1.carimbos`). Sem tema, os nomes de sempre.
 */
export const CarimbosDoTema = createContext<Readonly<Record<string, string>> | undefined>(undefined);

function lerSom(): boolean {
  try {
    return window.localStorage.getItem(CHAVE_SOM) === "ligado";
  } catch {
    return false;
  }
}

/** Som sintetizado na hora (Web Audio): nenhum arquivo, nenhuma dependência. */
export function useSom() {
  const ligado = useSyncExternalStore(
    (aviso) => {
      ouvintesDoSom.add(aviso);
      return () => ouvintesDoSom.delete(aviso);
    },
    lerSom,
    () => false,
  );
  const ctx = useRef<AudioContext | null>(null);
  const alternar = useCallback(() => {
    try {
      window.localStorage.setItem(CHAVE_SOM, lerSom() ? "desligado" : "ligado");
    } catch {
      // sem localStorage: segue sem som
    }
    for (const o of ouvintesDoSom) o();
  }, []);
  const tocar = useCallback(
    (som: Som) => {
      if (!ligado) return;
      try {
        ctx.current ??= new AudioContext();
        const ac = ctx.current;
        const notas: Record<Som, number[]> = { toque: [880], carimbo: [523, 659, 784], fim: [523, 659, 784, 1047] };
        notas[som].forEach((freq, i) => {
          const osc = ac.createOscillator();
          const ganho = ac.createGain();
          const t = ac.currentTime + i * 0.09;
          osc.type = som === "toque" ? "triangle" : "square";
          osc.frequency.value = freq;
          ganho.gain.setValueAtTime(0.0001, t);
          ganho.gain.exponentialRampToValueAtTime(som === "toque" ? 0.05 : 0.035, t + 0.01);
          ganho.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
          osc.connect(ganho).connect(ac.destination);
          osc.start(t);
          osc.stop(t + 0.18);
        });
      } catch {
        // navegador sem Web Audio: silêncio
      }
    },
    [ligado],
  );
  return { ligado, alternar, tocar };
}

// ─── Pixel art ───────────────────────────────────────────────────────────────

type Px = readonly [number, number];
const rects = (px: readonly Px[], className: string) =>
  px.map(([x, y]) => <rect key={`${className}-${x}-${y}`} x={x} y={y} width={1} height={1} className={className} />);

const TERRA: Px[] = [
  [0, 9],
  [1, 9],
  [2, 9],
  [3, 9],
  [4, 9],
  [5, 9],
  [6, 9],
  [7, 9],
  [8, 9],
  [1, 8],
  [2, 8],
  [3, 8],
  [4, 8],
  [5, 8],
  [6, 8],
  [7, 8],
];
const TERRA_ESCURA: Px[] = [
  [2, 9],
  [5, 9],
  [7, 9],
];
const BROTO_CAULE: Px[] = [
  [4, 7],
  [4, 6],
];
const BROTO_FOLHA: Px[] = [
  [3, 5],
  [5, 6],
];
const PLANTA_CAULE: Px[] = [
  [4, 7],
  [4, 6],
  [4, 5],
  [4, 4],
];
const PLANTA_FOLHA: Px[] = [
  [3, 6],
  [2, 5],
  [5, 5],
  [6, 4],
];
const FLOR: Px[] = [
  [4, 1],
  [3, 2],
  [5, 2],
  [4, 3],
];
const MIOLO: Px[] = [[4, 2]];
const BRILHO: Px[] = [
  [7, 0],
  [7, 2],
  [6, 1],
  [8, 1],
];

export type EstagioDoCanteiro = "terra" | "broto" | "flor" | "flor-comentada";

export function estagioDoCanteiro(e: EscolhasDoJogo[string]): EstagioDoCanteiro {
  if (!e) return "terra";
  const frases = (e.frases?.A?.length ?? 0) + (e.frases?.B?.length ?? 0);
  if (frases === 0 && !e.comentario?.trim()) return "broto";
  return e.comentario?.trim() ? "flor-comentada" : "flor";
}

function Canteiro({ estagio }: { estagio: EstagioDoCanteiro }) {
  return (
    <svg viewBox="0 0 9 10" aria-hidden focusable="false">
      {rects(TERRA, s.terra)}
      {rects(TERRA_ESCURA, s.terraEscura)}
      {estagio === "broto" ? (
        <g className={s.cresce}>
          {rects(BROTO_CAULE, s.caule)}
          {rects(BROTO_FOLHA, s.folha)}
        </g>
      ) : null}
      {estagio === "flor" || estagio === "flor-comentada" ? (
        <g className={s.cresce}>
          {rects(PLANTA_CAULE, s.caule)}
          {rects(PLANTA_FOLHA, s.folha)}
          {rects(FLOR, s.flor)}
          {rects(MIOLO, s.miolo)}
          {estagio === "flor-comentada" ? rects(BRILHO, s.brilho) : null}
        </g>
      ) : null}
    </svg>
  );
}

const DESCRICAO_DO_ESTAGIO: Record<EstagioDoCanteiro, string> = {
  terra: "falta escolher",
  broto: "escolhido",
  flor: "escolhido com frase marcada",
  "flor-comentada": "escolhido com comentário",
};

function Coracao({ cheio }: { cheio: boolean }) {
  const px: Px[] = [
    [1, 0],
    [2, 0],
    [4, 0],
    [5, 0],
    [0, 1],
    [1, 1],
    [2, 1],
    [3, 1],
    [4, 1],
    [5, 1],
    [6, 1],
    [0, 2],
    [1, 2],
    [2, 2],
    [3, 2],
    [4, 2],
    [5, 2],
    [6, 2],
    [1, 3],
    [2, 3],
    [3, 3],
    [4, 3],
    [5, 3],
    [2, 4],
    [3, 4],
    [4, 4],
    [3, 5],
  ];
  return (
    <svg viewBox="0 0 7 6" className={s.coracao} aria-hidden focusable="false">
      {px.map(([x, y]) => (
        <rect
          key={`${x}-${y}`}
          x={x}
          y={y}
          width={1}
          height={1}
          fill={cheio ? "var(--flor)" : "rgb(233 245 236 / 0.14)"}
        />
      ))}
    </svg>
  );
}

/** Laço de pixel no gabinete do MORK (quando o tema local pede, `temporada1.laco`). Desenho próprio. */
function Laco({ grande = false }: { grande?: boolean }) {
  const vermelho: Px[] = [
    [0, 0],
    [1, 0],
    [0, 1],
    [1, 1],
    [2, 1],
    [0, 2],
    [1, 2],
    [2, 2],
    [3, 2],
    [0, 3],
    [1, 3],
    [2, 3],
    [0, 4],
    [1, 4],
    [8, 0],
    [9, 0],
    [7, 1],
    [8, 1],
    [9, 1],
    [6, 2],
    [7, 2],
    [8, 2],
    [9, 2],
    [7, 3],
    [8, 3],
    [9, 3],
    [8, 4],
    [9, 4],
    [4, 1],
    [5, 1],
    [4, 2],
    [5, 2],
    [4, 3],
    [5, 3],
  ];
  return (
    <svg
      viewBox="0 0 10 5"
      className={cn(s.laco, grande && s.lacoGrande)}
      aria-hidden
      focusable="false"
      shapeRendering="crispEdges"
    >
      {vermelho.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={x === 4 || x === 5 ? "#c0263a" : "#e23a50"} />
      ))}
      <rect x={4} y={1} width={1} height={1} fill="#ff8a98" />
    </svg>
  );
}

// ─── Mesa ────────────────────────────────────────────────────────────────────

export function MesaDoJogo({
  placar,
  fala,
  pares,
  salvas,
  atual,
  avaliador,
  comLaco,
  ganho,
  aoIr,
  carimbos,
}: {
  carimbos?: ReactNode;
  placar: Placar;
  fala: FalaDoJogo;
  /** Na ordem da tela. */
  pares: readonly ParDoJogo[];
  salvas: EscolhasDoJogo;
  /** Chave do par na tela (null no resumo). */
  atual: string | null;
  avaliador: string;
  comLaco: boolean;
  /** Pontos do último gesto, para o "+15" que sobe. */
  ganho: { n: number; k: number } | null;
  aoIr: (chave: string) => void;
}) {
  const etapas = etapasDaJornada(placar.total);
  const coracoes = coracoesDeAmizade(placar);
  return (
    <section
      aria-label="Seu progresso e o MORK"
      className={cn(
        s.raiz,
        s.mesa,
        "mt-4 grid grid-cols-1 gap-x-8 gap-y-4 p-4 sm:p-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]",
      )}
    >
      {carimbos}
      <div className={s.mork}>
        <MorkCrt tamanho="md" estado={fala.estado} frases={fala.frases} />
        {comLaco ? <Laco /> : null}
      </div>

      <div className="flex min-w-0 flex-col justify-center gap-3">
        <div>
          <p className="mb-2 flex items-baseline justify-between gap-2">
            <span className={s.rotuloMono}>Sua plantação · um canteiro por par</span>
            <span className="text-xs text-white/60 tabular-nums">
              {placar.escolhidos} de {placar.total}
            </span>
          </p>
          <div className={s.plantacao} style={{ "--n": pares.length } as CSSProperties}>
            {pares.map((p, i) => {
              const estagio = estagioDoCanteiro(salvas[p.chave]);
              return (
                <button
                  key={p.chave}
                  type="button"
                  onClick={() => aoIr(p.chave)}
                  aria-current={p.chave === atual ? "step" : undefined}
                  aria-label={`Par ${i + 1}: ${DESCRICAO_DO_ESTAGIO[estagio]}. Abrir este par.`}
                  title={`Par ${i + 1}: ${DESCRICAO_DO_ESTAGIO[estagio]}`}
                  className={cn(s.canteiro, FOCO)}
                >
                  <Canteiro key={estagio} estagio={estagio} />
                </button>
              );
            })}
          </div>
          <div className={s.marcos} aria-hidden>
            {etapas.map((e) => (
              <span
                key={e.id}
                className={s.marco}
                data-chegou={placar.escolhidos >= e.aPartirDe ? "1" : "0"}
                style={{ left: `${(e.aPartirDe / Math.max(1, placar.total)) * 100}%` }}
              >
                {e.nome}
              </span>
            ))}
          </div>
          <p className="sr-only">Etapa atual: {placar.etapa.nome}.</p>
        </div>

        <dl className="flex flex-wrap items-end gap-x-6 gap-y-2">
          <div>
            <dt className={s.rotuloMono}>Pontos</dt>
            <dd className="mt-1 font-display text-h3 leading-none font-bold text-[#86ffa8] tabular-nums">
              {placar.pontos}
              {ganho && ganho.n > 0 ? (
                <span key={ganho.k} className={s.ganho} aria-hidden>
                  +{ganho.n}
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className={s.rotuloMono}>Sequência</dt>
            <dd className="mt-1 text-small font-semibold text-white tabular-nums">
              {placar.sequenciaAtual >= 2
                ? `${placar.sequenciaAtual} pares com frase`
                : placar.sequenciaAtual === 1
                  ? "1 par"
                  : "nenhuma"}
            </dd>
          </div>
          <div>
            <dt className={s.rotuloMono}>Amizade com o MORK</dt>
            <dd className="mt-1.5 flex gap-0.5" aria-label={`${coracoes} de 10 corações`}>
              {Array.from({ length: 10 }, (_, i) => (
                <Coracao key={i} cheio={i < coracoes} />
              ))}
            </dd>
          </div>
          <div className="ml-auto">
            <ListaDeCarimbos placar={placar} avaliador={avaliador} />
          </div>
        </dl>
      </div>
    </section>
  );
}

function ListaDeCarimbos({ placar, avaliador }: { placar: Placar; avaliador: string }) {
  const carimbos = useContext(CarimbosDoTema);
  const ganhos = new Set(placar.conquistas);
  return (
    <details className="group relative">
      <summary
        className={cn(
          "inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 rounded-full border border-white/25 px-3 text-xs font-semibold text-white hover:bg-white/10 [&::-webkit-details-marker]:hidden",
          FOCO,
        )}
      >
        Carimbos {ganhos.size} de {CONQUISTAS.length}
      </summary>
      <div
        className={cn(
          s.raiz,
          "absolute right-0 z-30 mt-2 w-[min(22rem,85vw)] rounded-xl border border-border bg-white p-3 text-foreground shadow-lg",
        )}
      >
        <p className="mb-2 text-xs text-foreground-muted">
          Ganha quem lê com calma. Escolher vale {PONTOS.escolha} pontos, cada frase marcada {PONTOS.frase}, um
          comentário de {PONTOS.palavrasDeComentario} palavras ou mais {PONTOS.comentario}. Nada aqui conta tempo.
        </p>
        <ul className="flex flex-col gap-2">
          {CONQUISTAS.map((c) => (
            <li key={c.id} className="flex items-center gap-2.5">
              <span className={s.carimboSelo} data-ganho={ganhos.has(c.id) ? "1" : "0"}>
                {nomeDaConquista(c, avaliador, carimbos)}
              </span>
              <span className="text-xs text-foreground-muted">
                {ganhos.has(c.id) ? <span className="sr-only">Ganho. </span> : null}
                {c.como}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}

// ─── Carimbo que bate ────────────────────────────────────────────────────────

export function CarimbosQueBatem({
  fila,
  avaliador,
  aoSumir,
}: {
  fila: Array<{ id: IdDaConquista; k: number }>;
  avaliador: string;
  aoSumir: (k: number) => void;
}) {
  // Um por vez, dentro do painel escuro (nunca por cima das cartas); some sozinho e chama o próximo.
  const primeiro = fila[0];
  return (
    <div className={s.carimbos} role="status" aria-live="polite">
      {primeiro ? (
        <CarimboQueBate key={primeiro.k} id={primeiro.id} k={primeiro.k} avaliador={avaliador} aoSumir={aoSumir} />
      ) : null}
    </div>
  );
}

function CarimboQueBate({
  id,
  k,
  avaliador,
  aoSumir,
}: {
  id: IdDaConquista;
  k: number;
  avaliador: string;
  aoSumir: (k: number) => void;
}) {
  const carimbos = useContext(CarimbosDoTema);
  useEffect(() => {
    const t = window.setTimeout(() => aoSumir(k), 4200);
    return () => window.clearTimeout(t);
  }, [k, aoSumir]);
  const c = conquistaPorId(id);
  return (
    <div className={s.carimbo}>
      <p className="text-[0.6875rem] font-semibold tracking-wide uppercase opacity-80">Carimbo novo</p>
      <p className={s.carimboTitulo}>{nomeDaConquista(c, avaliador, carimbos)}</p>
      <p className="mt-0.5 text-xs text-foreground">{c.porque}</p>
      <button
        type="button"
        onClick={() => aoSumir(k)}
        className={cn("mt-1 rounded-sm text-xs font-semibold underline underline-offset-2", FOCO)}
      >
        Fechar
      </button>
    </div>
  );
}

// ─── O recado do fim do lote (só com tema local) ─────────────────────────────

/**
 * Uma pausa: o MORK de olhos de coração digita o recado em fósforo verde.
 * Fica até ela tocar em Continuar (ou Esc). Movimento reduzido: o texto vem
 * pronto e os corações não sobem.
 */
export function RecadoDoMork({
  frases,
  aoFechar,
  laco = false,
  coracao = false,
}: {
  frases: readonly string[];
  aoFechar: () => void;
  laco?: boolean;
  coracao?: boolean;
}) {
  const botao = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    botao.current?.focus({ preventScroll: true });
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        aoFechar();
      }
    };
    window.addEventListener("keydown", esc, true);
    const rolagem = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", esc, true);
      document.documentElement.style.overflow = rolagem;
    };
  }, [aoFechar]);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="recado-titulo"
      className={cn(s.raiz, s.recado)}
      onKeyDown={(e) => {
        // O teclado do Calibrador (A, B, N, Enter) não passa daqui.
        if (e.key !== "Tab") e.stopPropagation();
      }}
    >
      <div className={s.coracoesSobem} aria-hidden>
        {Array.from({ length: 14 }, (_, i) => (
          <span
            key={i}
            style={
              {
                left: `${6 + ((i * 37) % 88)}%`,
                "--atraso": `${(i * 0.9) % 7}s`,
                "--dur": `${9 + (i % 4) * 2}s`,
                "--tam": `${10 + (i % 3) * 5}px`,
              } as CSSProperties
            }
          >
            <Coracao cheio />
          </span>
        ))}
      </div>
      <div className={s.recadoCaixa}>
        <p id="recado-titulo" className={cn(s.rotuloMono, "text-center")}>
          Um recado guardado para você
        </p>
        <div className={cn(s.mork, s.morkRecado, "mt-6")}>
          <MorkCrt tamanho="lg" estado="apaixonado" frases={frases} pausaEntreFrases={1100} />
          {laco ? <Laco grande /> : null}
        </div>
        <div className="mt-6 flex flex-col items-center gap-5">
          {coracao ? (
            <span className={s.coracaoFinal} role="img" aria-label="coração">
              <Coracao cheio />
            </span>
          ) : null}
          <button ref={botao} type="button" onClick={aoFechar} className={cn(s.recadoBotao, FOCO)}>
            Continuar
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Confete ─────────────────────────────────────────────────────────────────

const GLIFOS = ["¶", "§", "*", "A", "B", "✓", "♥", "&"];
const CORES = ["#5b3fa6", "#8a5cd6", "#3d8f4c", "#e2a72e", "#c4271f", "#0b0b0c"];

export function Confete() {
  const pecas = Array.from({ length: 46 }, (_, i) => {
    const r = (n: number) => ((i * 9301 + n * 49297) % 233280) / 233280;
    return {
      ch: GLIFOS[i % GLIFOS.length],
      style: {
        left: `${r(1) * 100}%`,
        color: CORES[i % CORES.length],
        fontSize: `${14 + r(2) * 18}px`,
        "--dur": `${2.6 + r(3) * 2}s`,
        "--atraso": `${r(4) * 0.9}s`,
        "--deriva": `${(r(5) - 0.5) * 30}vw`,
        "--giro": `${(r(6) - 0.5) * 720}deg`,
      } as CSSProperties,
    };
  });
  return (
    <div className={cn(s.raiz, s.confete)} aria-hidden>
      {pecas.map((p, i) => (
        <span key={i} style={p.style}>
          {p.ch}
        </span>
      ))}
    </div>
  );
}

// ─── Colofão ─────────────────────────────────────────────────────────────────

const ROTULO_ESCOLHA: Record<VencedoraDoPar, string> = { A: "a A", B: "a B", nenhuma: "nenhuma" };

export interface OutroAvaliador {
  nome: string;
  rotulo: string;
  /** Escolhas dele já vistas pelos lados A/B desta tela. */
  escolhas: Record<string, VencedoraDoPar>;
}

export function Colofao({
  placar,
  pares,
  salvas,
  avaliador,
  rotulo,
  temporada1,
  outro,
  hrefDoOutro,
  aoRever,
  aoAbrirRecado,
}: {
  aoAbrirRecado?: () => void;
  placar: Placar;
  pares: readonly ParDoJogo[];
  salvas: EscolhasDoJogo;
  avaliador: string;
  rotulo: string;
  /** Tema LOCAL de quem avalia (colofão e bilhete); ausente = o colofão de sempre. */
  temporada1?: TemaDaTemporada1;
  outro?: OutroAvaliador;
  hrefDoOutro?: string;
  aoRever: (chave: string) => void;
}) {
  const hoje = new Intl.DateTimeFormat("pt-BR", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "America/Sao_Paulo",
  }).format(new Date());
  const pref = preferenciaMaisClara(pares, salvas);
  const trabalhoso = placar.maisTrabalhoso ? pares[placar.maisTrabalhoso.indice] : undefined;
  const comp = outro ? concordancia(pares, salvas, outro.escolhas) : null;
  const ganhos = CONQUISTAS.filter((c) => placar.conquistas.includes(c.id));
  const carimbos = useContext(CarimbosDoTema);
  const colofao = temporada1?.colofao;
  const bilhete = temporada1?.bilhete;

  return (
    <section aria-labelledby="colofao-titulo" className={cn(s.raiz, s.colofao, "mt-6")}>
      {aoAbrirRecado ? (
        <button
          type="button"
          onClick={aoAbrirRecado}
          title="Rever o recado do MORK"
          aria-label="Rever o recado do MORK"
          className={cn(s.reverRecado, FOCO)}
        >
          <Coracao cheio />
        </button>
      ) : null}
      <div className="mx-auto max-w-[46rem] text-center">
        <p className={cn(s.versalete, "text-small")}>{colofao?.eyebrow ?? "Colofão"}</p>
        <h2 id="colofao-titulo" className={cn(s.titulo, "mt-2 text-foreground")}>
          {colofao ? preencher(colofao.titulo, { nome: rotulo }) : `Lote impresso, ${rotulo}.`}
        </h2>
        <p
          className={cn(
            s.serifa,
            "mx-auto mt-4 max-w-[34rem] text-[1.075rem] leading-relaxed text-foreground-muted italic",
          )}
        >
          Este lote de {placar.total} pares foi lido, escolhido e anotado por {rotulo} em{" "}
          <span suppressHydrationWarning>{hoje}</span>. Nenhum e-mail foi enviado: cada escolha fica guardada com o seu
          nome e vira regra para o redator.
        </p>
      </div>

      <div className={s.vinheta} aria-hidden>
        <span />
        <span />
        <span />
      </div>

      <dl className={cn(s.ficha, "mx-auto max-w-[40rem]")}>
        <div>
          <dt>Pontos</dt>
          <dd>{placar.pontos}</dd>
        </div>
        <div>
          <dt>Frases riscadas</dt>
          <dd>{placar.frasesRuins}</dd>
        </div>
        <div>
          <dt>Frases elogiadas</dt>
          <dd>{placar.frasesBoas}</dd>
        </div>
        <div>
          <dt>Notas na margem</dt>
          <dd>{placar.comentarios}</dd>
        </div>
        <div>
          <dt>Maior sequência</dt>
          <dd>{placar.maiorSequencia}</dd>
        </div>
        <div>
          <dt>Nenhuma serve</dt>
          <dd>{placar.nenhuma}</dd>
        </div>
      </dl>

      {ganhos.length > 0 ? (
        <div className="mx-auto mt-8 max-w-[40rem] text-center">
          <p className={cn(s.versalete, "text-small")}>Carimbos</p>
          <ul className="mt-3 flex flex-wrap justify-center gap-3">
            {ganhos.map((c) => (
              <li key={c.id} className={s.carimboSelo} data-ganho="1">
                {nomeDaConquista(c, avaliador, carimbos)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="mx-auto mt-9 grid max-w-[44rem] grid-cols-1 gap-6 text-left sm:grid-cols-2">
        <div>
          <p className={cn(s.versalete, "text-small")}>O par que mais te fez riscar</p>
          {trabalhoso && placar.maisTrabalhoso ? (
            <p className={cn(s.serifa, "mt-1.5 text-body leading-relaxed text-foreground")}>
              Par {placar.maisTrabalhoso.indice + 1}: &ldquo;{trabalhoso.A.assunto}&rdquo; contra &ldquo;
              {trabalhoso.B.assunto}&rdquo;, com {placar.maisTrabalhoso.frases}{" "}
              {placar.maisTrabalhoso.frases === 1 ? "frase marcada" : "frases marcadas"}.{" "}
              <button
                type="button"
                onClick={() => aoRever(trabalhoso.chave)}
                className={cn("rounded-sm font-sans text-small font-semibold underline underline-offset-2", FOCO)}
              >
                Rever
              </button>
            </p>
          ) : (
            <p className={cn(s.serifa, "mt-1.5 text-body text-foreground-muted")}>
              Nenhuma frase marcada desta vez. Na próxima, um toque numa frase ensina mais do que a escolha.
            </p>
          )}
        </div>
        <div>
          <p className={cn(s.versalete, "text-small")}>O seu gosto, pelas escolhas</p>
          <p className={cn(s.serifa, "mt-1.5 text-body leading-relaxed text-foreground")}>
            {pref
              ? `Você prefere ${pref.nome} (${pref.vitorias} de ${pref.confrontos} pares que testavam ${pref.rotulo}). Lição anotada: ${pref.licao}.`
              : "Sem um padrão fixo: você decidiu carta a carta, e isso também ensina."}
          </p>
        </div>
      </div>

      {comp && outro ? (
        <div className="mx-auto mt-9 max-w-[44rem] rounded-xl border border-border bg-white/70 px-4 py-4 text-left sm:px-5">
          <p className={cn(s.versalete, "text-small")}>Você e {outro.rotulo}</p>
          {comp.outroEscolheu === 0 ? (
            <p className={cn(s.serifa, "mt-1.5 text-body leading-relaxed text-foreground")}>
              {outro.rotulo} ainda não jogou este lote. Desafie: as escolhas dele ficam separadas das suas, e no fim
              aparece aqui em quais pares vocês discordaram.{" "}
              {hrefDoOutro ? (
                <Link
                  href={hrefDoOutro}
                  className={cn("font-sans text-small font-semibold underline underline-offset-2", FOCO)}
                >
                  Passar a vez para {outro.rotulo}
                </Link>
              ) : null}
            </p>
          ) : (
            <>
              <p className={cn(s.serifa, "mt-1.5 text-body leading-relaxed text-foreground")}>
                {comp.comparados === placar.total && comp.outroEscolheu === placar.total
                  ? `Vocês concordaram em ${comp.concordam} de ${comp.comparados} pares.`
                  : `${outro.rotulo} escolheu ${comp.outroEscolheu} de ${placar.total} até agora. Nos ${comp.comparados} que os dois escolheram, vocês concordaram em ${comp.concordam}.`}
                {comp.discordancias.length > 0
                  ? " Os pares em que pensaram diferente dão uma boa conversa:"
                  : " Sintonia total."}
              </p>
              {comp.discordancias.length > 0 ? (
                <div
                  tabIndex={0}
                  role="region"
                  aria-label="Pares em que vocês discordaram"
                  className="relative mt-3 overflow-x-auto"
                >
                  <table className="w-full min-w-[30rem] text-left text-small">
                    <thead>
                      <tr className="border-b border-border text-xs text-foreground-subtle">
                        <th scope="col" className="py-1.5 pr-3 font-semibold">
                          Par
                        </th>
                        <th scope="col" className="py-1.5 pr-3 font-semibold">
                          Assuntos (A e B)
                        </th>
                        <th scope="col" className="py-1.5 pr-3 font-semibold">
                          Você
                        </th>
                        <th scope="col" className="py-1.5 pr-3 font-semibold">
                          {outro.rotulo}
                        </th>
                        <th scope="col" className="py-1.5 font-semibold">
                          <span className="sr-only">Ação</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {comp.discordancias.map((d) => {
                        const p = pares[d.indice];
                        return (
                          <tr key={d.chave} className="border-b border-border/70 align-top">
                            <td className="py-2 pr-3 tabular-nums">{d.indice + 1}</td>
                            <td className="py-2 pr-3">
                              A: {p?.A.assunto}
                              <br />
                              B: {p?.B.assunto}
                            </td>
                            <td className="py-2 pr-3 font-semibold">{ROTULO_ESCOLHA[d.minha]}</td>
                            <td className="py-2 pr-3 font-semibold">{ROTULO_ESCOLHA[d.dele]}</td>
                            <td className="py-2">
                              <button
                                type="button"
                                onClick={() => aoRever(d.chave)}
                                className={cn("rounded-sm text-xs font-semibold underline underline-offset-2", FOCO)}
                              >
                                Rever
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}

      {bilhete ? (
        <div className="mx-auto mt-10 max-w-[34rem]">
          <div className={s.bilhete}>
            <p>{preencher(bilhete.texto, { nome: rotulo })}</p>
            <p className="mt-3 text-right italic">
              {bilhete.assinatura}
              {bilhete.destaque ? <span className={cn(s.roxo, "ml-1 not-italic")}>{bilhete.destaque}</span> : null}
            </p>
          </div>
        </div>
      ) : null}
    </section>
  );
}
