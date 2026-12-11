"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import c from "./corpo-3d.module.css";

/**
 * Peças comuns dos corpos retrô do time (MORK e os agentes, pedido do Luigi
 * 2026-12-09 e 2026-12-11): rosto em pixel art de fósforo verde, caixas em
 * CSS 3D de verdade (6 faces sobre `preserve-3d`), tambores (cilindros em
 * gomos), piscada e movimento reduzido. Tudo medido em `--u`; os materiais
 * entram por variáveis `--m-*` (corpo-3d.module.css), então cada corpo pinta
 * as próprias faces no próprio módulo sem duplicar a geometria.
 */

// ─── Pixel art (grade 20 x 15 do MORK) ───────────────────────────────────────

export type Px = readonly [number, number];

export function linha(y: number, x0: number, x1: number): Px[] {
  const px: Px[] = [];
  for (let x = x0; x <= x1; x += 1) px.push([x, y]);
  return px;
}

export function bloco(x0: number, y0: number, x1: number, y1: number): Px[] {
  const px: Px[] = [];
  for (let y = y0; y <= y1; y += 1) px.push(...linha(y, x0, x1));
  return px;
}

export function anel(x0: number, y0: number, x1: number, y1: number): Px[] {
  return bloco(x0, y0, x1, y1).filter(([x, y]) => x === x0 || x === x1 || y === y0 || y === y1);
}

/** Desloca um desenho na grade (para reaproveitar um traço em outro lugar). */
export function desloca(px: readonly Px[], dx: number, dy: number): Px[] {
  return px.map(([x, y]) => [x + dx, y + dy] as const);
}

export function Pixels({ px, className }: { px: readonly Px[]; className?: string }) {
  return (
    <g className={className}>
      {px.map(([x, y]) => (
        <rect key={`${x}-${y}`} x={x + 0.07} y={y + 0.07} width={0.86} height={0.86} rx={0.12} />
      ))}
    </g>
  );
}

/** Sono tranquilo: arquinhos para baixo (olhos do MORK dormindo). */
export const OLHOS_FECHADOS: Px[] = [[5, 5], [8, 5], ...linha(6, 6, 7), [11, 5], [14, 5], ...linha(6, 12, 13)];

const Z_GRANDE: Px[] = [...linha(0, 15, 18), [17, 1], [16, 2], ...linha(3, 15, 18)];
const Z_PEQUENO: Px[] = [...linha(3, 12, 14), [13, 4], ...linha(5, 12, 14)];

/** Os "z" subindo de quem dorme; `dx`/`dy` encaixam o desenho em telas menores. */
export function Zzz({ dx = 0, dy = 0 }: { dx?: number; dy?: number }) {
  return (
    <>
      <Pixels px={desloca(Z_PEQUENO, dx, dy)} className={c.zzz} />
      <Pixels px={desloca(Z_GRANDE, dx, dy)} className={`${c.zzz} ${c.zzz2}`} />
    </>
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
export function useMovimentoReduzido(): boolean {
  return useSyncExternalStore(
    assinarMovimento,
    () => window.matchMedia(CONSULTA_MOVIMENTO).matches,
    () => true,
  );
}

/** Pisca de vez em quando (2,4 s a 5,6 s), por 140 ms. */
export function usePiscada(ativo: boolean): boolean {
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

// ─── Volumes 3D ──────────────────────────────────────────────────────────────

interface Posicao {
  x?: number;
  y?: number;
  z?: number;
  /** Giros em graus, aplicados no centro da peça (X, depois Y, depois Z). */
  rx?: number;
  ry?: number;
  rz?: number;
}

function giros({ x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0 }: Posicao): CSSProperties {
  return {
    "--x": x,
    "--y": y,
    "--z": z,
    "--grx": `${rx}deg`,
    "--gry": `${ry}deg`,
    "--grz": `${rz}deg`,
  } as CSSProperties;
}

/**
 * Caixa de 6 faces, `w x h x d` em `--u`, centrada em (x, y, z). As faces
 * leem o material das variáveis `--m-*` da classe passada em `className`.
 */
export function Caixa({
  w,
  h,
  d,
  className,
  frente,
  topo,
  dir,
  style,
  ...pos
}: Posicao & {
  w: number;
  h: number;
  d: number;
  className?: string;
  /** Conteúdo pintado na face da frente (tela, painel, marca). */
  frente?: ReactNode;
  topo?: ReactNode;
  dir?: ReactNode;
  style?: CSSProperties;
}) {
  const vars = { "--w": w, "--h": h, "--d": d, ...giros(pos), ...style } as CSSProperties;
  return (
    <div className={`${c.caixa} ${className ?? ""}`} style={vars}>
      <div className={`${c.face} ${c.tras}`} />
      <div className={`${c.face} ${c.baixo}`} />
      <div className={`${c.face} ${c.esq}`} />
      <div className={`${c.face} ${c.dir}`}>{dir}</div>
      <div className={`${c.face} ${c.topo}`}>{topo}</div>
      <div className={`${c.face} ${c.frente}`}>{frente}</div>
    </div>
  );
}

/** Conjunto que se move junto (bandeirinha, carro da máquina): um ponto 3D com giros. */
export function Grupo({
  children,
  className,
  style,
  ...pos
}: Posicao & { children: ReactNode; className?: string; style?: CSSProperties }) {
  return (
    <div className={`${c.grupo} ${className ?? ""}`} style={{ ...giros(pos), ...style }}>
      {children}
    </div>
  );
}

/** Uma face solta (placa fina sem espessura), centrada em (x, y, z). */
export function Placa({
  w,
  h,
  className,
  children,
  style,
  ...pos
}: Posicao & { w: number; h: number; className?: string; children?: ReactNode; style?: CSSProperties }) {
  return (
    <div className={c.placa} style={{ "--w": w, "--h": h, ...giros(pos) } as CSSProperties}>
      <div className={`${c.placaFace} ${className ?? ""}`} style={style}>
        {children}
      </div>
    </div>
  );
}

/**
 * Cilindro (ou arco) em gomos: `n` ripas finas ao redor do eixo Z, de `de` a
 * `ate` graus (0 = direita, 90 = topo). A luz de cada gomo vem da posição dele
 * (`--luz`, de 0 a 1, com a lâmpada no alto à esquerda), então o volume aparece
 * sem imagem nenhuma. Para um eixo em X, ponha dentro de um `Grupo` com `ry={90}`.
 */
export function Tambor({
  raio,
  comprimento,
  n,
  de = 0,
  ate = 360,
  espessura = 0.3,
  className,
  ...pos
}: Pick<Posicao, "x" | "y" | "z"> & {
  raio: number;
  comprimento: number;
  n: number;
  de?: number;
  ate?: number;
  espessura?: number;
  className?: string;
}) {
  const passo = (ate - de) / n;
  // Arredonda a 4 casas: Math.cos/sin do servidor e do navegador divergem no último dígito
  // e o React acusaria diferença de hidratação no style.
  const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
  const corda = r4(2 * raio * Math.sin(((passo / 2) * Math.PI) / 180) * 1.06);
  const r = raio - espessura / 2;
  const gomos = Array.from({ length: n }, (_, i) => {
    const teta = de + (i + 0.5) * passo;
    const rad = (teta * Math.PI) / 180;
    // Lâmpada a 125 graus (alto, à esquerda): gomo virado para ela acende.
    const luz = 0.5 + 0.5 * Math.cos(rad - (125 * Math.PI) / 180);
    return { teta: r4(teta), gx: r4(r * Math.cos(rad)), gy: r4(-r * Math.sin(rad)), luz };
  });
  return (
    <Grupo x={pos.x} y={pos.y} z={pos.z}>
      {gomos.map((g) => (
        <Caixa
          key={g.teta.toFixed(2)}
          w={corda}
          h={espessura}
          d={comprimento}
          x={g.gx}
          y={g.gy}
          rz={r4(90 - g.teta)}
          className={`${c.gomo} ${className ?? ""}`}
          style={{ "--luz": g.luz.toFixed(3) } as CSSProperties}
        />
      ))}
    </Grupo>
  );
}

export { c as corpo3d };
