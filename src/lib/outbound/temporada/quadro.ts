import { preencher } from "./tema";

/**
 * Fase 2, QUADRO de investigação (efeito `quadro`; docs/TEMPORADAS.md). Uma
 * ficha por carta avaliada, com título de episódio e pistas presas por fio.
 * Posições em fração do quadro (0 a 1), salvas no doc da temporada. PURO.
 */

export interface PosicaoNoQuadro {
  x: number;
  y: number;
}

/** Limites da ficha no quadro (a ficha tem largura e altura próprias). */
export const QUADRO = { xMin: 0.02, xMax: 0.78, yMin: 0.04, yMax: 0.7, maxFichas: 200 } as const;

export interface CartaParaQuadro {
  id: string;
  empresa: string;
  /** O assunto que ela escolheu (ou o do t1). */
  assunto: string;
  /** O gatilho (o motivo da carta), já curto. */
  gatilho: string;
  /** A ideia preferida (dela, ou a do NIX). */
  ideia?: string;
}

export interface FichaDoQuadro {
  id: string;
  n: number;
  titulo: string;
  pistas: Array<{ tipo: "gatilho" | "ideia" | "assunto"; rotulo: string; texto: string }>;
  pos: PosicaoNoQuadro;
}

const curto = (s: string, max: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
};

const r3 = (n: number) => Math.round(n * 1000) / 1000;

export function limitarNoQuadro(p: PosicaoNoQuadro): PosicaoNoQuadro {
  return {
    x: r3(Math.min(QUADRO.xMax, Math.max(QUADRO.xMin, p.x))),
    y: r3(Math.min(QUADRO.yMax, Math.max(QUADRO.yMin, p.y))),
  };
}

export const COLUNAS_DO_QUADRO = 4;

/** Linhas da grade para um lote de `total` cartas (o quadro cresce com o lote, não com as notas). */
export function linhasDoQuadro(total: number): number {
  return Math.max(1, Math.ceil(Math.max(1, total) / COLUNAS_DO_QUADRO));
}

/**
 * Posição padrão da i-ésima ficha num lote de `total` cartas: grade espalhada
 * por todo o quadro, com um leve desalinho (cara de mural), sem sobrepor.
 */
export function posicaoPadrao(i: number, total = 16): PosicaoNoQuadro {
  const col = i % COLUNAS_DO_QUADRO;
  const linhas = linhasDoQuadro(total);
  const linha = Math.min(linhas - 1, Math.floor(i / COLUNAS_DO_QUADRO));
  const jitterX = Math.sin(i * 2.3) * 0.02;
  const jitterY = Math.cos(i * 1.9) * 0.012;
  const y = linhas === 1 ? 0.1 : QUADRO.yMin + 0.02 + (linha / (linhas - 1)) * (QUADRO.yMax - QUADRO.yMin - 0.04);
  return limitarNoQuadro({ x: 0.03 + col * 0.245 + jitterX, y: y + jitterY });
}

/** Move a ficha por um delta (fração do quadro), sempre dentro dos limites. */
export function moverFicha(p: PosicaoNoQuadro, dx: number, dy: number): PosicaoNoQuadro {
  return limitarNoQuadro({ x: p.x + dx, y: p.y + dy });
}

/**
 * As fichas, na ordem em que ela avaliou (`ordem`), cada uma com o título do
 * episódio do tema e as três pistas. Posição salva vale; sem ela, a padrão.
 */
export function fichasDoQuadro(
  cartas: readonly CartaParaQuadro[],
  ordem: readonly string[],
  posicoes: Readonly<Record<string, PosicaoNoQuadro>>,
  tema: { episodio: string; pistas: { gatilho: string; ideia: string; assunto: string } },
): FichaDoQuadro[] {
  const porId = new Map(cartas.map((c) => [c.id, c]));
  const fichas: FichaDoQuadro[] = [];
  for (const id of ordem) {
    const c = porId.get(id);
    if (!c || fichas.length >= QUADRO.maxFichas) continue;
    const n = fichas.length + 1;
    const pistas: FichaDoQuadro["pistas"] = [
      { tipo: "gatilho", rotulo: tema.pistas.gatilho, texto: curto(c.gatilho, 70) },
      ...(c.ideia ? [{ tipo: "ideia" as const, rotulo: tema.pistas.ideia, texto: curto(c.ideia, 70) }] : []),
      { tipo: "assunto", rotulo: tema.pistas.assunto, texto: curto(c.assunto, 50) },
    ];
    fichas.push({
      id,
      n,
      titulo: curto(preencher(tema.episodio, { n, empresa: c.empresa, assunto: c.assunto }), 70),
      pistas,
      pos: posicoes[id] ? limitarNoQuadro(posicoes[id]) : posicaoPadrao(n - 1, cartas.length),
    });
  }
  return fichas;
}

/** Fio com barriga (a gravidade puxa o fio entre dois alfinetes), em pixels. */
export function fioEntre(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2 + Math.min(60, Math.hypot(b.x - a.x, b.y - a.y) * 0.18);
  return `M${Math.round(a.x)} ${Math.round(a.y)} Q${Math.round(mx)} ${Math.round(my)} ${Math.round(b.x)} ${Math.round(b.y)}`;
}

/** Lê as posições salvas com defesa (ids curtos, números finitos, dentro dos limites). */
export function lerPosicoes(raw: unknown): Record<string, PosicaoNoQuadro> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, PosicaoNoQuadro> = {};
  for (const [id, p] of Object.entries(raw as Record<string, unknown>).slice(0, QUADRO.maxFichas)) {
    if (!/^[\w-]{1,120}$/.test(id) || !p || typeof p !== "object") continue;
    const { x, y } = p as { x?: unknown; y?: unknown };
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    out[id] = limitarNoQuadro({ x, y });
  }
  return out;
}
