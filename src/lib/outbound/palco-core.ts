/**
 * Reorganizar o palco do Aquário (etapa 6): regras puras do arrastar, sem DOM.
 *
 * Posições em % do palco (o mesmo sistema de `teamGraph`). Os limites guardam
 * corpo e crachá dentro da lente; a distância mínima, medida em PIXELS (o palco
 * é alto e estreito: 10% na horizontal não vale 10% na vertical), impede que um
 * corpo cubra outro. O layout é salvo no navegador, por pessoa e por faixa de
 * largura de tela: o palco de 1440 não bagunça o do celular.
 */

export interface PosicaoNoPalco {
  /** % da largura do palco. */
  x: number;
  /** % da altura do palco. */
  y: number;
}

export type LayoutDoPalco = Record<string, PosicaoNoPalco>;

/** Margens em % que mantêm corpo e crachá dentro da lente. */
export const LIMITES_DO_PALCO = { xMin: 12, xMax: 88, yMin: 8, yMax: 84 } as const;

/** Distância mínima entre os centros de dois corpos (px). */
export const DISTANCIA_MINIMA_PX = 76;

/** Passo das setas no modo edição (% do palco); com Shift, o dobro e meio. */
export const PASSO_TECLADO = 2;

export interface DimensoesDoPalco {
  w: number;
  h: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function limitar(p: PosicaoNoPalco): PosicaoNoPalco {
  return {
    x: r2(Math.min(LIMITES_DO_PALCO.xMax, Math.max(LIMITES_DO_PALCO.xMin, p.x))),
    y: r2(Math.min(LIMITES_DO_PALCO.yMax, Math.max(LIMITES_DO_PALCO.yMin, p.y))),
  };
}

function distanciaPx(a: PosicaoNoPalco, b: PosicaoNoPalco, d: DimensoesDoPalco): number {
  return Math.hypot(((a.x - b.x) / 100) * d.w, ((a.y - b.y) / 100) * d.h);
}

/** Algum outro corpo mais perto que o mínimo? */
export function colide(
  slug: string,
  p: PosicaoNoPalco,
  layout: LayoutDoPalco,
  d: DimensoesDoPalco,
  minimo = DISTANCIA_MINIMA_PX,
): boolean {
  return Object.entries(layout).some(([outro, q]) => outro !== slug && distanciaPx(p, q, d) < minimo - 0.5);
}

/**
 * Para onde o corpo vai quando a pessoa o solta (ou o move com a seta) em
 * `alvo`: dentro dos limites e afastado dos outros pelo mínimo. Se encostou em
 * alguém, desliza para fora pela linha entre os centros; se ainda assim não
 * couber (canto apertado), fica onde estava.
 */
export function posicionar(
  slug: string,
  alvo: PosicaoNoPalco,
  layout: LayoutDoPalco,
  d: DimensoesDoPalco,
  minimo = DISTANCIA_MINIMA_PX,
): PosicaoNoPalco {
  const atual = layout[slug] ?? limitar(alvo);
  if (d.w <= 0 || d.h <= 0) return atual;
  let p = limitar(alvo);
  for (let volta = 0; volta < 12 && colide(slug, p, layout, d, minimo); volta += 1) {
    for (const [outro, q] of Object.entries(layout)) {
      if (outro === slug) continue;
      const dist = distanciaPx(p, q, d);
      if (dist >= minimo) continue;
      // Vetor em px de q para p; centros iguais empurram para a direita.
      let vx = ((p.x - q.x) / 100) * d.w;
      let vy = ((p.y - q.y) / 100) * d.h;
      const len = Math.hypot(vx, vy);
      if (len < 0.01) {
        vx = 1;
        vy = 0;
      } else {
        vx /= len;
        vy /= len;
      }
      p = limitar({ x: q.x + ((vx * minimo) / d.w) * 100, y: q.y + ((vy * minimo) / d.h) * 100 });
    }
  }
  return colide(slug, p, layout, d, minimo) ? atual : p;
}

/** Seta do teclado no modo edição: a nova posição pedida (antes de `posicionar`), ou null se não for seta. */
export function passoDaSeta(p: PosicaoNoPalco, tecla: string, rapido = false): PosicaoNoPalco | null {
  const passo = rapido ? PASSO_TECLADO * 2.5 : PASSO_TECLADO;
  switch (tecla) {
    case "ArrowLeft":
      return { x: p.x - passo, y: p.y };
    case "ArrowRight":
      return { x: p.x + passo, y: p.y };
    case "ArrowUp":
      return { x: p.x, y: p.y - passo };
    case "ArrowDown":
      return { x: p.x, y: p.y + passo };
    default:
      return null;
  }
}

/* ─── Persistência por pessoa e por largura ─────────────────────────────── */

export type FaixaDeLargura = "celular" | "tablet" | "desktop" | "largo";

/** A faixa da JANELA (não do palco): é o que muda o desenho da página inteira. */
export function faixaDaLargura(larguraDaJanela: number): FaixaDeLargura {
  if (larguraDaJanela < 640) return "celular";
  if (larguraDaJanela < 1024) return "tablet";
  if (larguraDaJanela < 1536) return "desktop";
  return "largo";
}

const QUEM_RE = /^[a-z0-9]{1,32}$/;

/** Chave do localStorage: versão, pessoa (hash curto da sessão, nunca o e-mail) e faixa. */
export function chaveDoLayout(quem: string, faixa: FaixaDeLargura): string {
  return `aquario:palco:v1:${QUEM_RE.test(quem) ? quem : "anon"}:${faixa}`;
}

/** Lê o que estava salvo: só slugs conhecidos, números finitos, dentro dos limites. Lixo vira null. */
export function lerLayout(raw: string | null | undefined, slugs: readonly string[]): LayoutDoPalco | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const out: LayoutDoPalco = {};
  for (const slug of slugs) {
    const p = (parsed as Record<string, unknown>)[slug];
    if (!p || typeof p !== "object") continue;
    const { x, y } = p as { x?: unknown; y?: unknown };
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    out[slug] = limitar({ x, y });
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** Só o que difere do padrão vai para o disco (restaurar = apagar a chave). */
export function serializarLayout(layout: LayoutDoPalco, padrao: LayoutDoPalco): string | null {
  const diff: LayoutDoPalco = {};
  for (const [slug, p] of Object.entries(layout)) {
    const base = padrao[slug];
    if (!base || Math.abs(base.x - p.x) > 0.05 || Math.abs(base.y - p.y) > 0.05)
      diff[slug] = { x: r2(p.x), y: r2(p.y) };
  }
  return Object.keys(diff).length > 0 ? JSON.stringify(diff) : null;
}

/** Padrão + o que a pessoa salvou. */
export function aplicarLayout(padrao: LayoutDoPalco, salvo: LayoutDoPalco | null): LayoutDoPalco {
  return { ...padrao, ...(salvo ?? {}) };
}
