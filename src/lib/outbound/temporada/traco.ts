/**
 * Fase 2, SELO desenhado (efeito `traco-livre`; docs/TEMPORADAS.md). Um traço
 * livre (mouse ou dedo) sela a reescrita. Reconhecimento TOLERANTE: qualquer
 * traço com comprimento mínimo vale; não existe "errado". PURO.
 */

export interface PontoDoTraco {
  x: number;
  y: number;
}

/** Caixa do desenho (unidades do SVG) e as regras do traço. */
export const TRACO = { lado: 240, comprimentoMinimo: 90, pontosMinimos: 6, maxPontos: 140, passoMinimo: 2.5 } as const;

export function comprimento(pontos: readonly PontoDoTraco[]): number {
  let total = 0;
  for (let i = 1; i < pontos.length; i += 1) {
    const a = pontos[i - 1] as PontoDoTraco;
    const b = pontos[i] as PontoDoTraco;
    total += Math.hypot(b.x - a.x, b.y - a.y);
  }
  return total;
}

/** Tira pontos colados (menos de `passoMinimo`) e corta no máximo, guardando o último. */
export function simplificar(pontos: readonly PontoDoTraco[]): PontoDoTraco[] {
  const out: PontoDoTraco[] = [];
  for (const p of pontos) {
    const ultimo = out[out.length - 1];
    if (!ultimo || Math.hypot(p.x - ultimo.x, p.y - ultimo.y) >= TRACO.passoMinimo) out.push(p);
  }
  if (out.length <= TRACO.maxPontos) return out;
  const passo = out.length / TRACO.maxPontos;
  const amostra: PontoDoTraco[] = [];
  for (let i = 0; i < TRACO.maxPontos - 1; i += 1) amostra.push(out[Math.floor(i * passo)] as PontoDoTraco);
  amostra.push(out[out.length - 1] as PontoDoTraco);
  return amostra;
}

/** Suaviza com média móvel de 3 (as pontas ficam). */
export function suavizar(pontos: readonly PontoDoTraco[]): PontoDoTraco[] {
  if (pontos.length < 3) return [...pontos];
  return pontos.map((p, i) => {
    if (i === 0 || i === pontos.length - 1) return p;
    const a = pontos[i - 1] as PontoDoTraco;
    const c = pontos[i + 1] as PontoDoTraco;
    return { x: (a.x + p.x + c.x) / 3, y: (a.y + p.y + c.y) / 3 };
  });
}

/** O traço vale? Tolerante: basta ter um mínimo de pontos e de comprimento. */
export function tracoValido(pontos: readonly PontoDoTraco[]): boolean {
  return pontos.length >= TRACO.pontosMinimos && comprimento(pontos) >= TRACO.comprimentoMinimo;
}

const n1 = (v: number) => Math.round(Math.min(TRACO.lado, Math.max(0, v)) * 10) / 10;

/** O caminho SVG do traço (só M e L, dentro da caixa). */
export function caminhoDoTraco(pontos: readonly PontoDoTraco[]): string {
  return pontos.map((p, i) => `${i === 0 ? "M" : "L"}${n1(p.x)} ${n1(p.y)}`).join(" ");
}

/** Caminho salvo é aceito só neste formato (nada além de M, L e números). */
export const CAMINHO_RE = /^M[\d.]+ [\d.]+(?: L[\d.]+ [\d.]+){1,200}$/;

export interface SeloDesenhado {
  /** A carta reescrita que este selo selou. */
  letterId: string;
  /** Caminho SVG, ou vazio quando ela selou sem desenhar (vale a arte do tema). */
  d: string;
  em: string;
}

export const MAX_SELOS = 60;

export function lerSelos(raw: unknown): SeloDesenhado[] {
  if (!Array.isArray(raw)) return [];
  const out: SeloDesenhado[] = [];
  for (const s of raw.slice(-MAX_SELOS)) {
    if (!s || typeof s !== "object") continue;
    const { letterId, d, em } = s as Record<string, unknown>;
    if (typeof letterId !== "string" || !/^[\w-]{1,120}$/.test(letterId)) continue;
    if (typeof d !== "string" || (d !== "" && (!CAMINHO_RE.test(d) || d.length > 4000))) continue;
    if (typeof em !== "string" || Number.isNaN(Date.parse(em))) continue;
    out.push({ letterId, d, em });
  }
  return out;
}

/** Guarda um selo (um por carta: selar de novo troca a página daquela carta). */
export function guardarSelo(selos: readonly SeloDesenhado[], novo: SeloDesenhado): SeloDesenhado[] {
  return [...selos.filter((s) => s.letterId !== novo.letterId), novo].slice(-MAX_SELOS);
}
