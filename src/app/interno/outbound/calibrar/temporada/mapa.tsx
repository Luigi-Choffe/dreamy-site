"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { inicioDaVista, MAPA, pegadas, pontosDoMapa, preencher, trilhaDoMapa } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { JanelaDaTemporada } from "./janela";
import { FOCO, useMovimentoReduzido } from "./comum";
import type { Temporada } from "./motor-cliente";
import s from "./temporada.module.css";

/**
 * Efeito `mapa` (docs/TEMPORADAS.md, fase 2): o lote como um pergaminho que se
 * desenha. Cada carta é um ponto do caminho; pegadas andam até a carta atual
 * e o nome dela aparece onde está. Ela arrasta (ou usa as setas) para olhar em
 * volta e toca numa carta já avaliada para revê-la. Ao fechar, o pergaminho
 * se dobra com a frase de fechar do tema. Textos: tema `mapa`.
 */

export interface ItemDoMapa {
  id: string;
  /** O nome que aparece no mapa (a empresa). Nunca e-mail. */
  rotulo: string;
  avaliada: boolean;
  /** Fase 3: ela reescreveu esta carta (o canteiro planta dourado). */
  reescrita?: boolean;
}

const ARRASTO_MIN = 6;
const PASSO_DAS_SETAS = 140;

export function MapaDasCartas({
  temporada,
  itens,
  atualId,
  aoRever,
  aoFechar,
}: {
  temporada: Temporada;
  itens: readonly ItemDoMapa[];
  /** A carta da tela agora (ausente na tela final). */
  atualId?: string;
  aoRever: (id: string) => void;
  aoFechar: () => void;
}) {
  const tituloId = useId();
  const filtroId = useId();
  const reduzido = useMovimentoReduzido();
  const { cores, nome, carregado } = temporada;
  const textos = carregado.tema.mapa;
  const valores = { nome, total: itens.length };

  const pontos = pontosDoMapa(itens.length);
  const iAtual = atualId ? itens.findIndex((c) => c.id === atualId) : -1;
  // Na tela final não há carta atual: as pegadas param na última avaliada.
  const ultimaAvaliada = itens.reduce((m, c, i) => (c.avaliada ? i : m), -1);
  const alvo = iAtual >= 0 ? iAtual : ultimaAvaliada;
  const pAlvo = alvo >= 0 ? pontos[alvo] : undefined;
  const pAntes = alvo > 0 ? pontos[alvo - 1] : pAlvo ? { x: pAlvo.x - 120, y: pAlvo.y + 30 } : undefined;
  const passos = pAlvo && pAntes ? pegadas(pAntes, pAlvo, 7) : [];
  const andado = trilhaDoMapa(pontos.slice(0, Math.max(1, alvo + 1)));

  const vista = useRef<HTMLDivElement>(null);
  const [larguraVista, setLarguraVista] = useState(0);
  const [alturaVista, setAlturaVista] = useState(400);
  const [x, setX] = useState<number | null>(null);
  const [escolhida, setEscolhida] = useState<string | null>(atualId ?? itens[ultimaAvaliada]?.id ?? null);
  const [fechando, setFechando] = useState<null | { depois?: () => void }>(null);
  const arrasto = useRef<{ x0: number; base: number; moveu: boolean; id: number } | null>(null);
  const botoes = useRef(new Map<string, HTMLButtonElement>());

  const k = alturaVista / MAPA.altura;
  // Na tela pequena o mapa encolhe: letras e pontos crescem no desenho para seguirem legíveis.
  const esc = Math.max(1, 0.62 / k);
  const larguraTotal = MAPA.largura * k;
  const maxX = Math.max(0, larguraTotal - larguraVista);
  const limitar = (v: number) => Math.max(0, Math.min(maxX, v));

  useLayoutEffect(() => {
    const el = vista.current;
    if (!el) return;
    const medir = () => {
      setLarguraVista(el.clientWidth);
      // No celular o mapa fica mais baixo (e mais largo que a tela, para arrastar); no desktop, até 440.
      setAlturaVista(
        Math.round(Math.min(440, Math.max(240, window.innerHeight * 0.5), Math.max(240, el.clientWidth * 0.72))),
      );
    };
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  // A câmera começa na carta atual.
  const xVisto = x ?? (larguraVista ? inicioDaVista(pAlvo, larguraVista / k) * k : 0);
  const verPonto = (i: number) => {
    const p = pontos[i];
    if (!p || !larguraVista) return;
    const px = p.x * k;
    if (px < xVisto + 60 || px > xVisto + larguraVista - 60) setX(limitar(px - larguraVista / 2));
  };

  const fechar = (depois?: () => void) => {
    if (fechando) return;
    if (reduzido) {
      aoFechar();
      depois?.();
      return;
    }
    setFechando({ ...(depois ? { depois } : {}) });
  };
  const fecharRef = useRef(aoFechar);
  useEffect(() => {
    fecharRef.current = aoFechar;
  }, [aoFechar]);
  useEffect(() => {
    if (!fechando) return;
    const t = window.setTimeout(() => {
      fecharRef.current();
      fechando.depois?.();
    }, 1250);
    return () => window.clearTimeout(t);
  }, [fechando]);

  const navegaveis = itens.map((c, i) => ({ c, i })).filter(({ c, i }) => c.avaliada || i === iAtual);
  const focarVizinho = (id: string, delta: number) => {
    const pos = navegaveis.findIndex(({ c }) => c.id === id);
    const prox = navegaveis[pos + delta];
    if (!prox) return;
    setEscolhida(prox.c.id);
    verPonto(prox.i);
    botoes.current.get(prox.c.id)?.focus({ preventScroll: true });
  };

  const sel = escolhida ? itens.findIndex((c) => c.id === escolhida) : -1;
  const itemSel = sel >= 0 ? itens[sel] : undefined;
  const avaliadas = itens.filter((c) => c.avaliada).length;
  const tinta = "#4a3216";

  return (
    <JanelaDaTemporada rotuloId={tituloId} aoFechar={() => fechar()} className="max-w-[72rem]">
      <div className={cn(s.pergaminho, !reduzido && (fechando ? s.mapaDobra : s.mapaAbre))}>
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-5 sm:px-7">
          <div className="min-w-0">
            <h2 id={tituloId} className="font-[Georgia,serif] text-xl font-bold text-[#3b2a12] sm:text-2xl">
              {textos ? preencher(textos.titulo, valores) : "Mapa"}
            </h2>
            {textos ? (
              <p className={cn("mt-1 font-[Georgia,serif] text-small text-[#5b4320] italic", !reduzido && s.tinta)}>
                {preencher(textos.abrir, valores)}
              </p>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => fechar()}
            className={cn(
              "inline-flex min-h-10 items-center rounded-full border border-[#b99b62] bg-[#fbf1d8] px-4 text-xs font-semibold text-[#3b2a12] hover:bg-[#f6e6bd]",
              FOCO,
            )}
          >
            Fechar o mapa
          </button>
        </div>

        <div
          ref={vista}
          role="region"
          tabIndex={0}
          aria-label={`Mapa do lote: ${avaliadas} de ${itens.length} cartas avaliadas. Use as setas para olhar em volta.`}
          className={cn(
            "relative mt-3 cursor-grab touch-none overflow-hidden select-none active:cursor-grabbing",
            FOCO,
          )}
          style={{ height: alturaVista }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            arrasto.current = { x0: e.clientX, base: xVisto, moveu: false, id: e.pointerId };
          }}
          onPointerMove={(e) => {
            const a = arrasto.current;
            if (!a || a.id !== e.pointerId) return;
            const dx = e.clientX - a.x0;
            if (!a.moveu && Math.abs(dx) < ARRASTO_MIN) return;
            if (!a.moveu) {
              a.moveu = true;
              e.currentTarget.setPointerCapture(e.pointerId);
            }
            setX(limitar(a.base - dx));
          }}
          onPointerUp={(e) => {
            const a = arrasto.current;
            if (a?.moveu) e.currentTarget.releasePointerCapture(e.pointerId);
            // O clique que vier logo depois de um arrasto não conta como toque.
            window.setTimeout(() => {
              arrasto.current = null;
            }, 0);
          }}
          onPointerCancel={() => {
            arrasto.current = null;
          }}
          onKeyDown={(e) => {
            if (e.target !== e.currentTarget) return;
            if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              e.preventDefault();
              const passo = (e.shiftKey ? 3 : 1) * PASSO_DAS_SETAS;
              setX(limitar(xVisto + (e.key === "ArrowLeft" ? -passo : passo)));
            } else if (e.key === "Home" || e.key === "End") {
              e.preventDefault();
              setX(e.key === "Home" ? 0 : maxX);
            }
          }}
        >
          <div
            className={cn("absolute top-0 left-0", !reduzido && "transition-transform duration-300 ease-out")}
            style={{ width: larguraTotal, height: alturaVista, transform: `translateX(${-xVisto}px)` }}
          >
            <svg
              viewBox={`0 0 ${MAPA.largura} ${MAPA.altura}`}
              width={larguraTotal}
              height={alturaVista}
              aria-hidden
              focusable="false"
              className="absolute inset-0"
            >
              <defs>
                <filter id={filtroId} x="0" y="0" width="100%" height="100%">
                  <feTurbulence type="fractalNoise" baseFrequency="0.012" numOctaves="3" seed="7" />
                  <feColorMatrix values="0 0 0 0 0.45  0 0 0 0 0.32  0 0 0 0 0.12  0 0 0 0.16 0" />
                </filter>
              </defs>
              <rect width={MAPA.largura} height={MAPA.altura} filter={`url(#${filtroId})`} />
              {/* Moldura em tinta e rosa dos ventos: o desenho do mapa, sempre o mesmo. */}
              <rect
                x="18"
                y="14"
                width={MAPA.largura - 36}
                height={MAPA.altura - 28}
                rx="10"
                fill="none"
                stroke={tinta}
                strokeOpacity="0.35"
                strokeWidth="2"
                strokeDasharray="2 7"
              />
              <g
                transform={`translate(${MAPA.largura - 46} ${MAPA.altura - 50})`}
                stroke={tinta}
                strokeOpacity="0.35"
                fill="none"
              >
                <circle r="16" strokeWidth="1.2" />
                <path d="M0 -24L4 0L0 24L-4 0z" fill={tinta} fillOpacity="0.25" />
                <path d="M-24 0L0 -3L24 0L0 3z" strokeWidth="1" />
                <text y="-28" textAnchor="middle" fontSize="11" fontFamily="Georgia, serif" fill={tinta} stroke="none">
                  N
                </text>
              </g>
              {/* O caminho inteiro, apagado; o andado, em tinta (se desenha ao abrir). */}
              <path
                d={trilhaDoMapa(pontos)}
                fill="none"
                stroke={tinta}
                strokeOpacity="0.28"
                strokeWidth="3"
                strokeDasharray="3 10"
                strokeLinecap="round"
              />
              {alvo >= 1 ? (
                <path
                  d={andado}
                  pathLength={1}
                  className={reduzido ? undefined : s.trilhaDesenha}
                  fill="none"
                  stroke={tinta}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeDasharray={reduzido ? undefined : "1"}
                />
              ) : null}
              {passos.map((p, i) => (
                <g
                  key={`${p.x}-${p.y}`}
                  transform={`translate(${p.x} ${p.y}) rotate(${p.angulo})`}
                  className={reduzido ? undefined : s.pegada}
                  style={{ animationDelay: `${1.1 + i * 0.16}s` }}
                >
                  <ellipse cx="0" cy="0" rx="4.2" ry="7" fill={tinta} fillOpacity="0.75" />
                  <ellipse cx="0" cy="-10.5" rx="3" ry="3.2" fill={tinta} fillOpacity="0.75" />
                </g>
              ))}
              {pontos.map((p, i) => {
                const c = itens[i];
                if (!c) return null;
                const aqui = i === alvo;
                const nomeVisivel = c.avaliada || aqui;
                return (
                  <g key={c.id} transform={`translate(${p.x} ${p.y}) scale(${esc})`}>
                    {aqui ? (
                      <circle r="22" fill="none" stroke={cores.acento} strokeWidth="3" className={s.aquiPulsa} />
                    ) : null}
                    <circle
                      r={aqui ? 13 : 10}
                      fill={c.avaliada ? tinta : "#f8edd2"}
                      stroke={tinta}
                      strokeOpacity={c.avaliada || aqui ? 1 : 0.4}
                      strokeWidth="2.5"
                    />
                    {c.avaliada ? (
                      <path d="M-4.5 0.5l3 3 6-6.5" stroke="#f8edd2" strokeWidth="2.4" fill="none" />
                    ) : null}
                    {nomeVisivel ? (
                      <text
                        y={aqui ? (i % 2 ? 60 : -40) : i % 2 ? 36 : -24}
                        stroke="#f1e0b4"
                        strokeWidth="5"
                        strokeLinejoin="round"
                        paintOrder="stroke"
                        textAnchor="middle"
                        fontSize={aqui ? 19 : 16}
                        fontStyle="italic"
                        fontWeight={aqui ? 700 : 400}
                        fontFamily="Georgia, serif"
                        fill={aqui ? cores.acento : tinta}
                      >
                        {c.rotulo.length > 22 ? `${c.rotulo.slice(0, 21)}…` : c.rotulo}
                      </text>
                    ) : (
                      <text
                        y={i % 2 ? 32 : -20}
                        textAnchor="middle"
                        fontSize="13"
                        fill={tinta}
                        fillOpacity="0.45"
                        stroke="#f1e0b4"
                        strokeWidth="5"
                        strokeLinejoin="round"
                        paintOrder="stroke"
                      >
                        {i + 1}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
            {navegaveis.map(({ c, i }) => {
              const p = pontos[i];
              if (!p) return null;
              const ativa = escolhida === c.id;
              return (
                <button
                  key={c.id}
                  ref={(el) => {
                    if (el) botoes.current.set(c.id, el);
                    else botoes.current.delete(c.id);
                  }}
                  type="button"
                  aria-pressed={ativa}
                  aria-label={`Carta ${i + 1}: ${c.rotulo}${i === iAtual ? ", você está aqui" : ", já avaliada"}`}
                  className={cn("absolute size-11 rounded-full", FOCO, ativa && "ring-2 ring-offset-2")}
                  style={{
                    left: p.x * k - 22,
                    top: p.y * k - 22,
                    ["--tw-ring-color" as string]: cores.acento,
                    ["--tw-ring-offset-color" as string]: "#f3e5c0",
                  }}
                  onClick={() => {
                    if (arrasto.current?.moveu) return;
                    setEscolhida(c.id);
                  }}
                  onFocus={() => verPonto(i)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowRight" || e.key === "ArrowDown") {
                      e.preventDefault();
                      focarVizinho(c.id, 1);
                    } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
                      e.preventDefault();
                      focarVizinho(c.id, -1);
                    }
                  }}
                />
              );
            })}
          </div>
        </div>

        <div
          className="flex min-h-16 flex-wrap items-center justify-between gap-3 border-t border-[#d9c294] px-5 py-3 sm:px-7"
          aria-live="polite"
        >
          {itemSel ? (
            <>
              <p className="min-w-0 font-[Georgia,serif] text-small text-[#3b2a12]">
                <span className="text-[#7a6236]">
                  Carta {sel + 1} de {itens.length}
                </span>{" "}
                <strong className="font-bold">{itemSel.rotulo}</strong>
                {sel === iAtual ? <span className="text-[#7a6236]"> · você está aqui</span> : null}
              </p>
              {itemSel.avaliada && sel !== iAtual ? (
                <button
                  type="button"
                  onClick={() => fechar(() => aoRever(itemSel.id))}
                  className={cn(
                    "inline-flex min-h-10 items-center rounded-full px-4 text-xs font-semibold text-white",
                    FOCO,
                  )}
                  style={{ background: cores.acento }}
                >
                  {textos?.rever ?? "Rever esta carta"}
                </button>
              ) : null}
            </>
          ) : (
            <p className="text-small text-[#7a6236]">
              Toque numa carta já avaliada para revê-la. Arraste para olhar em volta.
            </p>
          )}
        </div>
      </div>
      {fechando && textos ? (
        <p
          role="status"
          className={cn(
            "pointer-events-none fixed inset-x-0 top-1/2 -translate-y-1/2 px-6 text-center font-[Georgia,serif] text-2xl text-[#fbf1d8] italic drop-shadow-[0_2px_6px_rgb(0_0_0/0.6)] sm:text-3xl",
            s.tinta,
          )}
        >
          {preencher(textos.fechar, valores)}
        </p>
      ) : null}
    </JanelaDaTemporada>
  );
}
