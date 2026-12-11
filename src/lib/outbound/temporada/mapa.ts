/**
 * Fase 2, MAPA das cartas (efeito `mapa`; docs/TEMPORADAS.md). O lote vira um
 * caminho em serpentina num pergaminho; cada carta é um ponto; pegadas andam
 * do ponto anterior até a carta atual. PURO: só geometria, sem DOM.
 */

export interface PontoDoMapa {
  x: number;
  y: number;
}

/** Tamanho do pergaminho (unidades do SVG). Mais largo que a tela: ela arrasta para ver. */
export const MAPA = { largura: 1400, altura: 560, margem: 80 } as const;

/** Um ponto por carta, em serpentina suave (linhas alternando o sentido), determinístico. */
export function pontosDoMapa(total: number): PontoDoMapa[] {
  if (total <= 0) return [];
  const porLinha = Math.max(2, Math.min(8, Math.ceil(total / 3)));
  const linhas = Math.ceil(total / porLinha);
  const larguraUtil = MAPA.largura - 2 * MAPA.margem;
  const alturaUtil = MAPA.altura - 2 * MAPA.margem;
  const pontos: PontoDoMapa[] = [];
  for (let i = 0; i < total; i += 1) {
    const linha = Math.floor(i / porLinha);
    const col = i % porLinha;
    const colNaLinha = linha % 2 === 0 ? col : porLinha - 1 - col;
    const x = MAPA.margem + (porLinha === 1 ? larguraUtil / 2 : (colNaLinha / (porLinha - 1)) * larguraUtil);
    const yBase = MAPA.margem + (linhas === 1 ? alturaUtil / 2 : (linha / (linhas - 1)) * alturaUtil);
    // Ondulação fixa por índice: o caminho parece desenhado à mão, mas é sempre o mesmo.
    const y = yBase + Math.sin(i * 1.7) * 18;
    pontos.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 });
  }
  return pontos;
}

/** O caminho que passa por todos os pontos, com curvas suaves (pontos médios). */
export function trilhaDoMapa(pontos: readonly PontoDoMapa[]): string {
  if (pontos.length === 0) return "";
  const [p0, ...resto] = pontos as [PontoDoMapa, ...PontoDoMapa[]];
  if (resto.length === 0) return `M${p0.x} ${p0.y}`;
  let d = `M${p0.x} ${p0.y}`;
  for (let i = 0; i < resto.length; i += 1) {
    const a = pontos[i] as PontoDoMapa;
    const b = resto[i] as PontoDoMapa;
    const mx = Math.round(((a.x + b.x) / 2) * 10) / 10;
    const my = Math.round(((a.y + b.y) / 2 - 22 * (i % 2 === 0 ? 1 : -1)) * 10) / 10;
    d += ` Q${mx} ${my} ${b.x} ${b.y}`;
  }
  return d;
}

export interface Pegada {
  x: number;
  y: number;
  /** Graus: para onde a pegada aponta. */
  angulo: number;
  /** Pé esquerdo ou direito (alternados, um pouco para o lado). */
  lado: "e" | "d";
}

/** Pegadas de `a` até `b`, alternando os pés. */
export function pegadas(a: PontoDoMapa, b: PontoDoMapa, passos = 7): Pegada[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const out: Pegada[] = [];
  for (let i = 1; i <= passos; i += 1) {
    const t = i / (passos + 1);
    const lado = i % 2 === 0 ? "e" : "d";
    const off = lado === "e" ? 7 : -7;
    out.push({
      x: Math.round((a.x + dx * t + nx * off) * 10) / 10,
      y: Math.round((a.y + dy * t + ny * off) * 10) / 10,
      angulo: Math.round(ang + 90),
      lado,
    });
  }
  return out;
}

/** Onde a câmera começa: centralizada na carta atual, sem passar das bordas. */
export function inicioDaVista(ponto: PontoDoMapa | undefined, larguraVisivel: number): number {
  if (!ponto) return 0;
  const max = Math.max(0, MAPA.largura - larguraVisivel);
  return Math.max(0, Math.min(max, ponto.x - larguraVisivel / 2));
}
