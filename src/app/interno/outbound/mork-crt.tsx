"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { linhasDoTerminal, type EstadoDoRosto } from "@/lib/outbound/mork-fala";
import s from "./mork-crt.module.css";
import { ALTURA_CELULA, glifo, LARGURA_GLIFO } from "./mork-fonte";

/**
 * O MORK em corpo de monitor de tubo (pedido do Luigi, 2026-12-09): gabinete
 * bege em CSS 3D de verdade, rosto de pixels verdes no fósforo e a fala em
 * linhas de terminal, digitada caractere a caractere.
 *
 * Fonte da fala: nenhuma fonte web. Uma fonte bitmap 5 x 7 desenhada à mão
 * (mork-fonte.ts, com acentos e cedilha do português) é pintada pixel a pixel
 * num <canvas> pequeno, ampliado com `image-rendering: pixelated`. Pixel art
 * de verdade, igual em qualquer sistema, sem baixar nada e sem licença a checar. O texto real fica num parágrafo
 * `aria-live` para leitor de tela.
 *
 * Movimento reduzido: sem digitação, sem inclinação, sem piscada; a fala
 * aparece pronta.
 */

export type TamanhoDoMork = "sm" | "md" | "lg";

// ─── Rosto em pixel art (grade 20 x 15) ──────────────────────────────────────

type Px = readonly [number, number];
type Olhos = "abertos" | "piscando" | "de-lado" | "arregalados" | "arcos" | "fechados" | "coracoes";
type Boca = "sorriso" | "aberta" | "meia" | "reta" | "risada" | "o" | "hmm";

function linha(y: number, x0: number, x1: number): Px[] {
  const px: Px[] = [];
  for (let x = x0; x <= x1; x += 1) px.push([x, y]);
  return px;
}

function bloco(x0: number, y0: number, x1: number, y1: number): Px[] {
  const px: Px[] = [];
  for (let y = y0; y <= y1; y += 1) px.push(...linha(y, x0, x1));
  return px;
}

function anel(x0: number, y0: number, x1: number, y1: number): Px[] {
  return bloco(x0, y0, x1, y1).filter(([x, y]) => x === x0 || x === x1 || y === y0 || y === y1);
}

const OLHOS: Record<Olhos, Px[]> = {
  abertos: [...bloco(6, 4, 7, 6), ...bloco(12, 4, 13, 6)],
  piscando: [...linha(6, 5, 8), ...linha(6, 11, 14)],
  "de-lado": [...bloco(8, 3, 9, 5), ...bloco(14, 3, 15, 5)],
  arregalados: [...anel(5, 3, 8, 6), ...anel(11, 3, 14, 6)],
  arcos: [...linha(4, 6, 7), [5, 5], [8, 5], [4, 6], [9, 6], ...linha(4, 12, 13), [11, 5], [14, 5], [10, 6], [15, 6]],
  // coração 5 x 4 em cada olho (recado especial do Calibrador)
  coracoes: [
    [5, 3],
    [7, 3],
    ...linha(4, 4, 8),
    ...linha(5, 5, 7),
    [6, 6],
    [12, 3],
    [14, 3],
    ...linha(4, 11, 15),
    ...linha(5, 12, 14),
    [13, 6],
  ],
  // sono tranquilo: arquinhos para baixo
  fechados: [[5, 5], [8, 5], ...linha(6, 6, 7), [11, 5], [14, 5], ...linha(6, 12, 13)],
};

const BOCAS: Record<Boca, Px[]> = {
  sorriso: [[6, 10], [13, 10], ...linha(11, 7, 12)],
  aberta: [...linha(10, 8, 11), [7, 11], [12, 11], ...linha(12, 8, 11)],
  meia: [...linha(10, 7, 12), ...linha(11, 8, 11)],
  reta: linha(11, 7, 12),
  risada: [...linha(10, 6, 13), ...linha(11, 7, 12), ...linha(12, 8, 11)],
  o: bloco(9, 11, 10, 12),
  hmm: [...linha(11, 9, 12), [13, 10]],
};

const DESCANSO: Record<EstadoDoRosto, { olhos: Olhos; boca: Boca }> = {
  ok: { olhos: "abertos", boca: "sorriso" },
  pensando: { olhos: "de-lado", boca: "hmm" },
  alerta: { olhos: "arregalados", boca: "reta" },
  feliz: { olhos: "arcos", boca: "risada" },
  dormindo: { olhos: "fechados", boca: "o" },
  apaixonado: { olhos: "coracoes", boca: "sorriso" },
};

const Z_GRANDE: Px[] = [...linha(0, 15, 18), [17, 1], [16, 2], ...linha(3, 15, 18)];
const Z_PEQUENO: Px[] = [...linha(3, 12, 14), [13, 4], ...linha(5, 12, 14)];

function Pixels({ px, className }: { px: readonly Px[]; className?: string }) {
  return (
    <g className={className}>
      {px.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x + 0.07} y={y + 0.07} width={0.86} height={0.86} rx={0.12} />
      ))}
    </g>
  );
}

function Rosto({ estado, piscando, boca }: { estado: EstadoDoRosto; piscando: boolean; boca: Boca | null }) {
  const descanso = DESCANSO[estado];
  const olhos =
    piscando && (estado === "ok" || estado === "pensando" || estado === "alerta") ? "piscando" : descanso.olhos;
  return (
    <svg viewBox="0 0 20 15" className={s.rosto} aria-hidden focusable="false">
      <Pixels px={OLHOS[olhos]} />
      <Pixels px={BOCAS[boca ?? descanso.boca]} />
      {estado === "feliz" ? <Pixels px={[...linha(8, 3, 4), ...linha(8, 15, 16)]} className={s.fraco} /> : null}
      {estado === "pensando" ? (
        <g>
          {[15, 17, 19].map((x) => (
            <rect key={x} className={s.ponto} x={x - 0.93} y={0.6} width={0.86} height={0.86} rx={0.12} />
          ))}
        </g>
      ) : null}
      {estado === "dormindo" ? (
        <>
          <Pixels px={Z_PEQUENO} className={s.zzz} />
          <Pixels px={Z_GRANDE} className={`${s.zzz} ${s.zzz2}`} />
        </>
      ) : null}
    </svg>
  );
}

// ─── Gabinete 3D ─────────────────────────────────────────────────────────────

function Caixa({
  w,
  h,
  d,
  x = 0,
  y = 0,
  z = 0,
  className,
  frente,
}: {
  w: number;
  h: number;
  d: number;
  x?: number;
  y?: number;
  z?: number;
  className?: string;
  frente?: ReactNode;
}) {
  const vars = { "--w": w, "--h": h, "--d": d, "--x": x, "--y": y, "--z": z } as CSSProperties;
  return (
    <div className={`${s.caixa} ${className ?? ""}`} style={vars}>
      <div className={`${s.face} ${s.tras}`} />
      <div className={`${s.face} ${s.baixo}`} />
      <div className={`${s.face} ${s.esq}`} />
      <div className={`${s.face} ${s.dir}`} />
      <div className={`${s.face} ${s.topo}`} />
      <div className={`${s.face} ${s.frente}`}>{frente}</div>
    </div>
  );
}

// ─── Hooks ───────────────────────────────────────────────────────────────────

const CONSULTA_MOVIMENTO = "(prefers-reduced-motion: reduce)";

function assinarMovimento(aviso: () => void): () => void {
  const mq = window.matchMedia(CONSULTA_MOVIMENTO);
  mq.addEventListener("change", aviso);
  return () => mq.removeEventListener("change", aviso);
}

/** true no servidor: a primeira pintura é a estática, e a animação só entra no navegador. */
function useMovimentoReduzido(): boolean {
  return useSyncExternalStore(
    assinarMovimento,
    () => window.matchMedia(CONSULTA_MOVIMENTO).matches,
    () => true,
  );
}

/** Pisca de vez em quando (2,4 s a 5,6 s), por 140 ms. */
function usePiscada(ativo: boolean): boolean {
  const [piscando, setPiscando] = useState(false);
  useEffect(() => {
    if (!ativo) return;
    let timer: number;
    const agenda = () => {
      timer = window.setTimeout(
        () => {
          setPiscando(true);
          timer = window.setTimeout(() => {
            setPiscando(false);
            agenda();
          }, 140);
        },
        2400 + Math.random() * 3200,
      );
    };
    agenda();
    return () => window.clearTimeout(timer);
  }, [ativo]);
  return ativo && piscando;
}

// ─── Terminal de fósforo (canvas pixelado) ───────────────────────────────────

/** Célula de 6 x 13 pixels: glifo 5 x 11 (acento, corpo, descendente) + 1 de espaço e 2 de entrelinha. */
const CW = LARGURA_GLIFO + 1;
const ENTRELINHA = ALTURA_CELULA + 2;
const MARGEM = 2;
const COR = "rgb(134 255 168)";
const ESCALA: Record<Exclude<TamanhoDoMork, "sm">, number> = { md: 2, lg: 2 };

/** Quantos caracteres de conteúdo (sem o prompt "> " nem o recuo) cada linha tem. */
function conteudoDe(linhaTerm: string): number {
  return Math.max(0, linhaTerm.length - 2);
}

function larguraDoCanvas(colunas: number): number {
  return colunas * CW + MARGEM * 2;
}

function alturaDoCanvas(nLinhas: number): number {
  return nLinhas * ENTRELINHA + MARGEM * 2;
}

function desenhar(
  canvas: HTMLCanvasElement,
  linhas: readonly string[],
  digitados: number,
  cursorAceso: boolean,
  colunas: number,
): void {
  const largura = larguraDoCanvas(colunas);
  const altura = alturaDoCanvas(linhas.length);
  if (canvas.width !== largura) canvas.width = largura;
  if (canvas.height !== altura) canvas.height = altura;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, largura, altura);
  ctx.fillStyle = COR;

  let resta = digitados;
  let cursor: { x: number; y: number } | null = null;
  for (let i = 0; i < linhas.length; i += 1) {
    const l = linhas[i];
    const n = conteudoDe(l);
    const mostra = Math.min(n, Math.max(0, resta));
    const texto = l.slice(0, 2 + mostra);
    const y0 = MARGEM + i * ENTRELINHA;
    for (let c = 0; c < texto.length; c += 1) {
      const g = glifo(texto[c]);
      const x0 = MARGEM + c * CW;
      for (let gy = 0; gy < g.length; gy += 1) {
        const row = g[gy];
        for (let gx = 0; gx < LARGURA_GLIFO; gx += 1) if (row[gx] === "#") ctx.fillRect(x0 + gx, y0 + gy, 1, 1);
      }
    }
    cursor = { x: MARGEM + texto.length * CW, y: y0 };
    resta -= n;
    if (mostra < n || resta <= 0) break;
  }

  if (cursor && cursorAceso) ctx.fillRect(cursor.x, cursor.y + 2, LARGURA_GLIFO, 7);
}

/** Pausa depois de cada caractere: pontuação respira, como quem fala. */
function pausaDepois(ch: string | undefined, fimDeFrase = 280): number {
  if (ch === "." || ch === "?" || ch === "!") return fimDeFrase;
  if (ch === ",") return 130;
  return 34;
}

function Terminal({
  frases,
  tamanho,
  reduzido,
  onFalando,
  pausaEntreFrases,
}: {
  pausaEntreFrases?: number;
  frases: readonly string[];
  tamanho: Exclude<TamanhoDoMork, "sm">;
  reduzido: boolean;
  onFalando: (boca: Boca | null) => void;
}) {
  const medidorRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [colunas, setColunas] = useState(0);
  // Quantos caracteres da fala `chave` já saíram; fala nova começa do zero sem setState no efeito.
  const [fita, setFita] = useState<{ chave: string; n: number }>({ chave: "", n: 0 });
  const [cursorAceso, setCursorAceso] = useState(true);
  const chave = frases.join("\n");
  const escala = ESCALA[tamanho];

  // Colunas que cabem na largura do balão.
  useEffect(() => {
    const el = medidorRef.current;
    if (!el) return;
    const medir = () => setColunas(Math.max(12, Math.floor((el.clientWidth / escala - MARGEM * 2) / CW)));
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, [escala]);

  const linhas = colunas > 0 ? linhasDoTerminal(frases, colunas) : [];
  const total = linhas.reduce((n, l) => n + conteudoDe(l), 0);
  const conteudo = linhas.map((l) => l.slice(2)).join("");

  // Digitação: recomeça só quando a fala muda (a Central se atualiza a cada 30 s).
  // Movimento reduzido: a fala aparece pronta.
  const digitados = reduzido ? total : fita.chave === chave ? Math.min(fita.n, total) : 0;
  useEffect(() => {
    if (reduzido || total === 0) return;
    let n = 0;
    let timer: number;
    const passo = () => {
      n += 1;
      setFita({ chave, n });
      if (n < total) timer = window.setTimeout(passo, pausaDepois(conteudo[n - 1], pausaEntreFrases));
    };
    timer = window.setTimeout(passo, 500);
    return () => window.clearTimeout(timer);
    // `conteudo` e `total` acompanham `chave` e `colunas`; repetir a fala a cada render seria um bug.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, colunas > 0, reduzido]);

  // Boca mexe enquanto digita.
  const falando = !reduzido && digitados < total;
  const ultimo = conteudo[digitados - 1];
  const boca: Boca | null = !falando
    ? null
    : !ultimo || /[\s.,!?]/.test(ultimo)
      ? "sorriso"
      : Math.floor(digitados / 2) % 2 === 0
        ? "aberta"
        : "meia";
  useEffect(() => onFalando(boca), [boca, onFalando]);

  // Cursor pisca (fica aceso com movimento reduzido).
  useEffect(() => {
    if (reduzido) return;
    const t = window.setInterval(() => setCursorAceso((v) => !v), 530);
    return () => window.clearInterval(t);
  }, [reduzido]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || colunas === 0) return;
    desenhar(canvas, linhas, digitados, falando || reduzido || cursorAceso, colunas);
  });

  return (
    <div ref={medidorRef} className={s.medidor}>
      <canvas
        ref={canvasRef}
        className={s.terminal}
        aria-hidden
        style={
          colunas > 0
            ? { width: larguraDoCanvas(colunas) * escala, height: alturaDoCanvas(linhas.length) * escala }
            : { height: alturaDoCanvas(3) * escala }
        }
      />
    </div>
  );
}

// ─── Componente ──────────────────────────────────────────────────────────────

/**
 * `sm`: avatar (só o monitor com o rosto, ~50 px). `md` e `lg`: monitor com o
 * balão do terminal ao lado; com `frases`, o MORK fala. `lg` segue o mouse.
 */
export function MorkCrt({
  tamanho = "md",
  estado = "ok",
  frases,
  rotulo = "MORK",
  px,
  className,
  pausaEntreFrases,
}: {
  /** Pausa (ms) depois de ponto final, interrogação ou exclamação. Padrão 280. Para falas sem pressa. */
  pausaEntreFrases?: number;
  tamanho?: TamanhoDoMork;
  estado?: EstadoDoRosto;
  frases?: readonly string[];
  /** Nome para leitor de tela quando não há fala (avatar). */
  rotulo?: string;
  /** Só no `sm`: lado do avatar em px (padrão ~52). O gabinete inteiro escala junto. */
  px?: number;
  className?: string;
}) {
  const reduzido = useMovimentoReduzido();
  const piscando = usePiscada(!reduzido);
  const [boca, setBoca] = useState<Boca | null>(null);
  const raizRef = useRef<HTMLDivElement>(null);
  const [seguindo, setSeguindo] = useState(false);
  const temFala = tamanho !== "sm" && frases !== undefined && frases.length > 0;

  // Inclinação sutil seguindo o mouse; parado por 1,6 s, volta ao centro.
  useEffect(() => {
    const raiz = raizRef.current;
    if (!raiz || reduzido || tamanho === "sm") return;
    let quadro = 0;
    let volta = 0;
    const aoMover = (ev: PointerEvent) => {
      if (ev.pointerType !== "mouse") return;
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(() => {
        const r = raiz.getBoundingClientRect();
        const cx = r.left + Math.min(r.width, r.height) / 2;
        const cy = r.top + r.height / 2;
        const dx = Math.max(-1, Math.min(1, (ev.clientX - cx) / (window.innerWidth * 0.5)));
        const dy = Math.max(-1, Math.min(1, (ev.clientY - cy) / (window.innerHeight * 0.5)));
        raiz.style.setProperty("--my", `${(dx * 14).toFixed(2)}deg`);
        raiz.style.setProperty("--mx", `${(-dy * 9).toFixed(2)}deg`);
        setSeguindo(true);
      });
      window.clearTimeout(volta);
      volta = window.setTimeout(centralizar, 1600);
    };
    const centralizar = () => {
      raiz.style.setProperty("--my", "0deg");
      raiz.style.setProperty("--mx", "0deg");
      setSeguindo(false);
    };
    window.addEventListener("pointermove", aoMover, { passive: true });
    document.documentElement.addEventListener("pointerleave", centralizar);
    return () => {
      cancelAnimationFrame(quadro);
      window.clearTimeout(volta);
      window.removeEventListener("pointermove", aoMover);
      document.documentElement.removeEventListener("pointerleave", centralizar);
    };
  }, [reduzido, tamanho]);

  const monitor = (
    <div className={s.palco} aria-hidden>
      <div className={s.sombra} />
      <div className={s.objeto}>
        <div className={s.corpo}>
          <Caixa w={9} h={7.6} d={5} y={-0.4} z={-6.6} className={s.tubo} />
          <Caixa w={4} h={1.3} d={4} y={5.8} z={-1.2} className={s.pescoco} />
          <Caixa w={10} h={0.9} d={8.5} y={6.85} z={-1.2} className={s.pe} />
          <Caixa
            w={12}
            h={10.6}
            d={8.2}
            className={s.gabinete}
            frente={
              <>
                <div className={s.moldura}>
                  <div className={s.tela}>
                    <Rosto estado={estado} piscando={piscando} boca={temFala ? boca : null} />
                  </div>
                </div>
                <div className={s.painel}>
                  <span className={s.marca}>MORK</span>
                  <span className={s.grade} />
                  <span className={s.led} />
                  <span className={s.botao} />
                </div>
              </>
            }
          />
        </div>
      </div>
    </div>
  );

  if (tamanho === "sm") {
    return (
      <span
        ref={raizRef}
        className={`${s.raiz} ${className ?? ""}`}
        data-tamanho="sm"
        data-estado={estado}
        style={px ? ({ "--u": `${px / 15}px` } as CSSProperties) : undefined}
        role="img"
        aria-label={rotulo}
      >
        {monitor}
      </span>
    );
  }

  return (
    <div
      ref={raizRef}
      className={`${s.raiz} ${className ?? ""}`}
      data-tamanho={tamanho}
      data-estado={estado}
      data-seguindo={seguindo ? "1" : "0"}
    >
      {monitor}
      {temFala ? (
        <div className={s.balao}>
          <span aria-hidden className={s.rabicho} />
          <p aria-hidden className={s.cabecalho}>
            MORK diz
          </p>
          <Terminal
            frases={frases}
            tamanho={tamanho}
            reduzido={reduzido}
            onFalando={setBoca}
            pausaEntreFrases={pausaEntreFrases}
          />
          <p className="sr-only" aria-live="polite">
            {frases.join(" ")}
          </p>
        </div>
      ) : (
        <span className="sr-only">{rotulo}</span>
      )}
    </div>
  );
}
