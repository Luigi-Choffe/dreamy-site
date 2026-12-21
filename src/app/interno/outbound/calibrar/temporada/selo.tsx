"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  caminhoDoTraco,
  preencher,
  simplificar,
  suavizar,
  TRACO,
  tracoValido,
  type PontoDoTraco,
  type SeloDesenhado,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { Arte } from "./efeitos";
import { JanelaDaTemporada } from "./janela";
import { FOCO, useMovimentoReduzido } from "./comum";
import type { Temporada } from "./motor-cliente";
import s from "./temporada.module.css";

/**
 * Efeito `traco-livre` (docs/TEMPORADAS.md, fase 2): depois que a reescrita JÁ
 * foi salva, um pergaminho pequeno pede um símbolo desenhado à mão. O traço
 * brilha e queima no papel e vira uma página do álbum de selos. Tolerante:
 * qualquer traço com comprimento mínimo vale. Sempre dá para selar sem
 * desenhar (vale a arte do tema) ou pular. Textos: tema `selo`.
 */

const QUEIMA_MS = 1300;

export function SeloDesenhadoNaTela({ temporada }: { temporada: Temporada }) {
  const tituloId = useId();
  const instrucaoId = useId();
  const reduzido = useMovimentoReduzido();
  const { carregado, cores, nome, estado } = temporada;
  const textos = carregado.tema.selo;
  const [pontos, setPontos] = useState<PontoDoTraco[]>([]);
  const [fase, setFase] = useState<"desenho" | "queima">("desenho");
  const [semDesenho, setSemDesenho] = useState(false);
  const desenhando = useRef(false);
  const caixa = useRef<SVGSVGElement>(null);

  const limpo = suavizar(simplificar(pontos));
  const valido = tracoValido(limpo);
  const d = limpo.length > 1 ? caminhoDoTraco(limpo) : "";
  const pagina = estado.selos.filter((x) => x.letterId !== temporada.seloPara).length + 1;
  const fala = textos && textos.falas.length > 0 ? textos.falas[(pagina - 1) % textos.falas.length] : undefined;

  useEffect(() => {
    if (fase !== "queima") return;
    const t = window.setTimeout(
      () => {
        temporada.selar(semDesenho ? "" : d);
        temporada.fecharSelo();
      },
      reduzido ? 400 : QUEIMA_MS,
    );
    return () => window.clearTimeout(t);
    // O traço está congelado durante a queima.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fase]);

  if (!textos || !temporada.seloPara) return null;

  const ponto = (e: React.PointerEvent<SVGSVGElement>): PontoDoTraco => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - r.left) / r.width) * TRACO.lado,
      y: ((e.clientY - r.top) / r.height) * TRACO.lado,
    };
  };

  const valores = { nome, n: pagina };
  return (
    <JanelaDaTemporada
      tipo="sozinha"
      rotuloId={tituloId}
      aoFechar={() => (fase === "desenho" ? temporada.fecharSelo() : undefined)}
      className="max-w-[24rem]"
    >
      <div className={cn(s.pergaminho, "px-5 pt-5 pb-4", !reduzido && s.mapaAbre)}>
        <h2 id={tituloId} className="text-center font-[Georgia,serif] text-lg font-bold text-[#3b2a12]">
          {preencher(textos.titulo, valores)}
        </h2>
        <p id={instrucaoId} className="mt-1 text-center text-xs leading-relaxed text-[#5b4320]">
          {preencher(textos.instrucao, valores)}
        </p>
        <div className="relative mx-auto mt-3 aspect-square w-full max-w-[260px]">
          <svg
            ref={caixa}
            viewBox={`0 0 ${TRACO.lado} ${TRACO.lado}`}
            role="img"
            aria-label={
              valido ? "Traço pronto para selar." : "Área de desenho. Desenhe com o mouse ou o dedo, ou use os botões."
            }
            aria-describedby={instrucaoId}
            className={cn(
              "size-full touch-none rounded-xl border-2 border-dashed border-[#c9ab72] bg-[#fbf1d8]",
              fase === "desenho" ? "cursor-crosshair" : "pointer-events-none",
            )}
            onPointerDown={(e) => {
              if (fase !== "desenho") return;
              desenhando.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              setSemDesenho(false);
              setPontos([ponto(e)]);
            }}
            onPointerMove={(e) => {
              if (!desenhando.current) return;
              const p = ponto(e);
              setPontos((l) => (l.length > 600 ? l : [...l, p]));
            }}
            onPointerUp={() => {
              desenhando.current = false;
            }}
            onPointerCancel={() => {
              desenhando.current = false;
            }}
          >
            <defs>
              <radialGradient id={`${tituloId}-queimado`}>
                <stop offset="0" stopColor="#7a3b12" stopOpacity="0.35" />
                <stop offset="1" stopColor="#7a3b12" stopOpacity="0" />
              </radialGradient>
            </defs>
            {fase === "queima" ? (
              <circle cx="120" cy="120" r="110" fill={`url(#${tituloId}-queimado)`} className={s.chamusca} />
            ) : null}
            {!semDesenho && d ? (
              <path
                d={d}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
                className={cn(fase === "queima" && !reduzido && s.tracoQueima)}
                stroke={fase === "queima" ? "#5a2a0c" : cores.acento}
                strokeWidth={fase === "queima" ? 6 : 5}
              />
            ) : null}
            {pontos.length === 0 && fase === "desenho" ? (
              <text
                x="120"
                y="126"
                textAnchor="middle"
                fontSize="14"
                fontFamily="Georgia, serif"
                fill="#a58a58"
                fontStyle="italic"
              >
                desenhe aqui
              </text>
            ) : null}
          </svg>
          {semDesenho ? (
            <span
              aria-hidden
              className={cn("absolute inset-0 grid place-items-center", fase === "queima" && !reduzido && s.queimaArte)}
            >
              <Arte nome={textos.arte} artes={carregado.artes} tamanho={150} reduzido={reduzido} />
            </span>
          ) : null}
        </div>
        <p aria-live="polite" className="mt-2 min-h-5 text-center text-xs font-semibold text-[#5b4320]">
          {fase === "queima"
            ? (fala && preencher(fala, valores)) || `Página ${pagina} do ${textos.nomeDoAlbum}.`
            : pontos.length > 0 && !valido
              ? "Um pouco mais longo e já vale."
              : ""}
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            disabled={!valido || fase !== "desenho"}
            onClick={() => setFase("queima")}
            className={cn(
              "inline-flex min-h-10 items-center rounded-full px-4 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40",
              FOCO,
            )}
            style={{ background: cores.acento }}
          >
            {textos.selar}
          </button>
          <button
            type="button"
            disabled={fase !== "desenho"}
            onClick={() => {
              setPontos([]);
              setSemDesenho(true);
              setFase("queima");
            }}
            className={cn(
              "inline-flex min-h-10 items-center rounded-full border border-[#b99b62] bg-[#fbf1d8] px-4 text-xs font-semibold text-[#3b2a12] hover:bg-[#f6e6bd] disabled:opacity-40",
              FOCO,
            )}
          >
            {textos.selarSemDesenhar}
          </button>
        </div>
        <div className="mt-1.5 flex items-center justify-center gap-3">
          {pontos.length > 0 && fase === "desenho" ? (
            <button
              type="button"
              onClick={() => setPontos([])}
              className={cn("rounded-full px-3 py-1.5 text-xs font-semibold text-[#5b4320] hover:underline", FOCO)}
            >
              Apagar e desenhar de novo
            </button>
          ) : null}
          <button
            type="button"
            disabled={fase !== "desenho"}
            onClick={() => temporada.fecharSelo()}
            className={cn("rounded-full px-3 py-1.5 text-xs font-semibold text-[#5b4320] hover:underline", FOCO)}
          >
            {textos.pular}
          </button>
        </div>
        <p className="mt-1 text-center text-[0.66rem] text-[#8a7a58]">
          Sua versão já está salva. O selo é só para o álbum.
        </p>
      </div>
    </JanelaDaTemporada>
  );
}

/** O álbum de selos (o nome vem do tema): uma página por carta reescrita. */
export function AlbumDeSelos({
  temporada,
  rotulos,
}: {
  temporada: Temporada;
  /** Nome da empresa por carta, para a legenda da página. */
  rotulos?: Readonly<Record<string, string>>;
}) {
  const { carregado, estado, cores } = temporada;
  const textos = carregado.tema.selo;
  if (!textos) return null;
  const selos: SeloDesenhado[] = estado.selos;
  return (
    <div>
      <h4 className="text-xs font-bold tracking-wide text-foreground-muted uppercase">
        {textos.nomeDoAlbum}{" "}
        <span className="font-semibold tabular-nums">
          · {selos.length} {selos.length === 1 ? "página" : "páginas"}
        </span>
      </h4>
      {selos.length === 0 ? (
        <p className="mt-1.5 text-xs text-foreground-subtle">
          Ainda sem páginas. Cada reescrita salva abre uma página nova.
        </p>
      ) : (
        <ul aria-label={textos.nomeDoAlbum} className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
          {selos.map((selo, i) => (
            <li
              key={selo.letterId}
              className="flex flex-col items-center gap-1 rounded-xl border bg-[#fbf1d8] px-1.5 pt-2 pb-1.5 text-center"
              style={{ borderColor: `${cores.acento}44` }}
            >
              {selo.d ? (
                <svg viewBox={`0 0 ${TRACO.lado} ${TRACO.lado}`} width={44} height={44} aria-hidden focusable="false">
                  <path
                    d={selo.d}
                    fill="none"
                    stroke="#5a2a0c"
                    strokeWidth="9"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              ) : (
                <Arte nome={textos.arte} artes={carregado.artes} tamanho={44} reduzido />
              )}
              <span className="text-[0.62rem] leading-tight font-semibold text-[#5b4320]">
                Página {i + 1}
                {rotulos?.[selo.letterId] ? (
                  <span className="block font-normal text-[#8a7a58]">{rotulos[selo.letterId]}</span>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
