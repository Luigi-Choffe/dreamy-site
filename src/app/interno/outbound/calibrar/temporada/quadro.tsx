"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import {
  fichasDoQuadro,
  fioEntre,
  limitarNoQuadro,
  linhasDoQuadro,
  moverFicha,
  preencher,
  type CartaParaQuadro,
  type PosicaoNoQuadro,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { JanelaDaTemporada } from "./janela";
import { FOCO, useMovimentoReduzido } from "./comum";
import type { Temporada } from "./motor-cliente";
import s from "./temporada.module.css";

/**
 * Efeito `quadro` (docs/TEMPORADAS.md, fase 2): um mural de cortiça com uma
 * ficha por carta avaliada, título de episódio e as três pistas (gatilho,
 * ideia, assunto). Um fio vermelho liga as fichas na ordem em que ela avaliou
 * e acompanha quando ela arrasta. As posições vão para o doc da temporada. No
 * fim do lote, o carimbo final do tema cai sobre o quadro. Textos: tema `quadro`.
 */

/** Altura por linha da grade (a ficha mais alta cabe sem encostar na de baixo). */
const ALTURA_DA_LINHA = 240;
const LARGURA_MIN = 900;
/** A ficha ocupa esta fração da largura do quadro (os limites de quadro.ts contam com isso). */
const FRACAO_DA_FICHA = 0.21;
const PASSO = 0.02;

export function QuadroDeInvestigacao({
  temporada,
  cartas,
  ordem,
  fechou,
  aoFechar,
}: {
  temporada: Temporada;
  cartas: readonly CartaParaQuadro[];
  /** Ids das cartas avaliadas, na ordem em que ela avaliou. */
  ordem: readonly string[];
  /** O lote fechou: o carimbo final cai. */
  fechou: boolean;
  aoFechar: () => void;
}) {
  const tituloId = useId();
  const dicaId = useId();
  const reduzido = useMovimentoReduzido();
  const { cores, carregado, estado, nome } = temporada;
  const textos = carregado.tema.quadro;
  const [locais, setLocais] = useState<Record<string, PosicaoNoQuadro>>({});
  const [topo, setTopo] = useState<string | null>(null);
  const [carimbo, setCarimbo] = useState(false);
  const area = useRef<HTMLDivElement>(null);
  const [largura, setLargura] = useState(LARGURA_MIN);
  const arrasto = useRef<{ id: string; x0: number; y0: number; base: PosicaoNoQuadro; moveu: boolean } | null>(null);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const medir = () => setLargura(Math.max(LARGURA_MIN, el.clientWidth));
    medir();
    const obs = new ResizeObserver(medir);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const fichas = textos ? fichasDoQuadro(cartas, ordem, { ...estado.quadro, ...locais }, textos) : [];

  useEffect(() => {
    if (!fechou || fichas.length === 0) return;
    const t = window.setTimeout(() => setCarimbo(true), reduzido ? 0 : 900);
    return () => window.clearTimeout(t);
  }, [fechou, fichas.length, reduzido]);

  if (!textos) return null;

  // As frações valem sobre a altura do LOTE inteiro (fixa): posição salva nunca anda. O que
  // aparece é só a parte com fichas, e o quadro cresce conforme as fichas chegam (ou descem).
  const altura = Math.max(640, 80 + linhasDoQuadro(cartas.length) * ALTURA_DA_LINHA);
  const alturaVisivel = Math.min(
    altura,
    Math.max(
      420,
      80 + linhasDoQuadro(fichas.length) * ALTURA_DA_LINHA,
      ...fichas.map((f) => f.pos.y * altura + ALTURA_DA_LINHA),
    ),
  );
  const larguraFicha = Math.round(largura * FRACAO_DA_FICHA);
  const pino = (p: PosicaoNoQuadro) => ({ x: p.x * largura + larguraFicha / 2, y: p.y * altura + 10 });
  const guardar = (id: string, pos: PosicaoNoQuadro) =>
    temporada.mudar((e) => ({ ...e, quadro: { ...e.quadro, [id]: limitarNoQuadro(pos) } }));
  const valores = { nome, total: cartas.length };

  return (
    <JanelaDaTemporada rotuloId={tituloId} aoFechar={aoFechar} className="max-w-[78rem]">
      <div className="overflow-hidden rounded-2xl bg-[#2b2118] shadow-2xl ring-1 ring-black/40">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3 sm:px-6">
          <div className="min-w-0">
            <h2 id={tituloId} className="font-mono text-lg font-bold tracking-wide text-[#f4e9d2] uppercase">
              {preencher(textos.titulo, valores)}
            </h2>
            <p id={dicaId} className="mt-0.5 text-xs text-[#cdbb9a]">
              {fichas.length === 1 ? "1 ficha" : `${fichas.length} fichas`} no quadro. Arraste as fichas; pelo teclado,
              foque uma ficha e use as setas (Shift anda mais).
            </p>
          </div>
          <button
            type="button"
            onClick={aoFechar}
            className={cn(
              "inline-flex min-h-10 items-center rounded-full bg-[#f4e9d2] px-4 text-xs font-semibold text-[#2b2118] hover:bg-white",
              FOCO,
            )}
          >
            Fechar o quadro
          </button>
        </div>

        <div className="relative">
          <div
            ref={area}
            tabIndex={0}
            role="region"
            aria-label="Quadro de investigação"
            className={cn("max-h-[72vh] overflow-auto", FOCO)}
          >
            <div className={cn("relative", s.cortica)} style={{ width: largura, height: alturaVisivel }}>
              {fichas.length === 0 ? (
                <p className="absolute inset-x-0 top-1/3 mx-auto max-w-md rounded-xl bg-[#fffdf5] px-5 py-4 text-center text-small text-[#3b2a12] shadow-lg">
                  {preencher(textos.vazio, valores)}
                </p>
              ) : null}
              <svg
                aria-hidden
                focusable="false"
                width={largura}
                height={alturaVisivel}
                className="pointer-events-none absolute inset-0 z-[1]"
              >
                {fichas.slice(1).map((f, i) => {
                  const a = fichas[i];
                  if (!a) return null;
                  return (
                    <path
                      key={`${a.id}-${f.id}`}
                      d={fioEntre(pino(a.pos), pino(f.pos))}
                      fill="none"
                      stroke="#b3122a"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      className={reduzido ? undefined : s.fio}
                      style={{ animationDelay: `${0.25 + i * 0.08}s` }}
                    />
                  );
                })}
              </svg>
              {fichas.map((f) => {
                const inclinacao = Math.sin(f.n * 2.1) * 2.2;
                return (
                  <div
                    key={f.id}
                    role="group"
                    tabIndex={0}
                    aria-roledescription="ficha arrastável"
                    aria-label={`${f.titulo}. ${f.pistas.map((p) => `${p.rotulo}: ${p.texto}`).join(". ")}.`}
                    aria-describedby={dicaId}
                    className={cn(
                      "absolute cursor-grab touch-none rounded-[3px] bg-[#fffdf5] px-3 pt-4 pb-2.5 text-[#2b2118] shadow-[0_6px_14px_rgb(0_0_0/0.35)] select-none active:cursor-grabbing",
                      FOCO,
                      !reduzido && s.fichaEntra,
                    )}
                    style={{
                      left: f.pos.x * largura,
                      top: f.pos.y * altura,
                      width: larguraFicha,
                      zIndex: topo === f.id ? 4 : 2,
                      rotate: `${inclinacao}deg`,
                      animationDelay: `${Math.min(f.n, 12) * 0.05}s`,
                    }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      setTopo(f.id);
                      arrasto.current = { id: f.id, x0: e.clientX, y0: e.clientY, base: f.pos, moveu: false };
                      e.currentTarget.setPointerCapture(e.pointerId);
                    }}
                    onPointerMove={(e) => {
                      const a = arrasto.current;
                      if (!a || a.id !== f.id) return;
                      const dx = e.clientX - a.x0;
                      const dy = e.clientY - a.y0;
                      if (!a.moveu && Math.hypot(dx, dy) < 4) return;
                      a.moveu = true;
                      const pos = moverFicha(a.base, dx / largura, dy / altura);
                      setLocais((l) => ({ ...l, [f.id]: pos }));
                    }}
                    onPointerUp={() => {
                      const a = arrasto.current;
                      arrasto.current = null;
                      if (!a?.moveu) return;
                      const pos = locais[f.id];
                      if (pos) guardar(f.id, pos);
                    }}
                    onPointerCancel={() => {
                      arrasto.current = null;
                    }}
                    onKeyDown={(e) => {
                      const passo = (e.shiftKey ? 4 : 1) * PASSO;
                      const delta: Record<string, [number, number]> = {
                        ArrowLeft: [-passo, 0],
                        ArrowRight: [passo, 0],
                        ArrowUp: [0, -passo],
                        ArrowDown: [0, passo],
                      };
                      const d = delta[e.key];
                      if (!d) return;
                      e.preventDefault();
                      setTopo(f.id);
                      const pos = moverFicha(f.pos, d[0], d[1]);
                      setLocais((l) => ({ ...l, [f.id]: pos }));
                      guardar(f.id, pos);
                    }}
                  >
                    <span
                      aria-hidden
                      className="absolute -top-2 left-1/2 size-4 -translate-x-1/2 rounded-full shadow-[0_2px_3px_rgb(0_0_0/0.45)]"
                      style={{ background: `radial-gradient(circle at 35% 35%, #ffffffaa, ${cores.acento} 55%)` }}
                    />
                    <p className="font-mono text-[0.72rem] leading-tight font-bold">{f.titulo}</p>
                    <ul className="mt-2 flex flex-col gap-1 border-l-2 border-dashed border-[#b3122a]/70 pl-2">
                      {f.pistas.map((p) => (
                        <li key={p.tipo} className="relative text-[0.66rem] leading-snug">
                          <span
                            aria-hidden
                            className="absolute top-[0.3rem] -left-[0.72rem] size-2 rounded-full bg-[#b3122a]"
                          />
                          <span className="font-bold tracking-wide text-[#b3122a] uppercase">{p.rotulo}</span>{" "}
                          <span className="line-clamp-2">{p.texto}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </div>
          {carimbo ? (
            <div
              role="status"
              className={cn(
                "pointer-events-none absolute right-6 bottom-8 z-[5] rotate-[-12deg] rounded-md border-[5px] border-double border-[#b3122a] bg-[#fffdf5]/70 px-5 py-2 font-mono text-2xl font-black tracking-[0.18em] text-[#b3122a] sm:text-4xl",
                !reduzido && s.carimboCai,
              )}
            >
              {preencher(textos.carimboFinal, valores)}
            </div>
          ) : null}
        </div>
      </div>
    </JanelaDaTemporada>
  );
}
