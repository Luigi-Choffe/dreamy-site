/**
 * A FILA das reações (docs/TEMPORADAS.md): uma por vez, nunca duas falas do
 * MORK na tela. Prioridade: marco > figurinha rara > reação da ação > só fala.
 * Quando chega algo mais importante, a reação atual encurta para o mínimo
 * (0,6 s desde que entrou) e a próxima entra quando ela sai. PURO.
 */

export const PRIORIDADE = { marco: 3, rara: 2, acao: 1, fala: 0 } as const;

/** Quanto cada reação fica na tela (ms): tempo de ver o movimento e ler a fala. */
export const DURACAO = { marco: 2800, acao: 2200, fala: 1800, minimo: 600, leitura: 9000 } as const;

export interface NaFila {
  chave: number;
  prioridade: number;
  /** Duração própria (ms): a cena do roteiro fica o tempo de ler a fala dela. */
  ms?: number;
  /** Cede a vez a QUALQUER reação que chegar (a cena é longa; a ação dela vem primeiro). */
  cede?: boolean;
}

/** Tempo de ler uma fala longa (cena do roteiro): cresce com o texto, até o teto. */
export function duracaoDaLeitura(texto: string): number {
  return Math.max(DURACAO.acao, Math.min(DURACAO.leitura, 1800 + 45 * texto.length));
}

/** A prioridade de um resultado do motor. */
export function prioridadeDe(r: {
  marco?: unknown;
  novas: ReadonlyArray<{ rara?: boolean }>;
  reacao?: unknown;
}): number {
  if (r.marco) return PRIORIDADE.marco;
  if (r.novas.some((f) => f.rara)) return PRIORIDADE.rara;
  if (r.reacao) return PRIORIDADE.acao;
  return PRIORIDADE.fala;
}

/** Entra na fila em ordem: mais importante primeiro; empate, quem chegou antes. */
export function entrarNaFila<T extends NaFila>(fila: readonly T[], item: T): T[] {
  return [...fila, item].sort((a, b) => b.prioridade - a.prioridade || a.chave - b.chave);
}

/** Quanto tempo a reação fica, dado o tipo; com movimento reduzido, a mesma leitura. */
export function duracaoDe(item: Pick<NaFila, "prioridade" | "ms">): number {
  if (item.ms !== undefined) return item.ms;
  if (item.prioridade >= PRIORIDADE.marco) return DURACAO.marco;
  if (item.prioridade >= PRIORIDADE.acao) return DURACAO.acao;
  return DURACAO.fala;
}

/**
 * Chegou `novo` enquanto `atual` está na tela desde `inicio`: quanto falta para
 * `atual` sair (ms). Mais importante encurta a atual para o mínimo; o resto espera.
 * Uma cena (`cede`) sai para qualquer reação que chegar.
 */
export function restanteAoChegar(
  atual: Pick<NaFila, "prioridade" | "cede">,
  inicio: number,
  agora: number,
  novo: Pick<NaFila, "prioridade">,
): number | null {
  if (!atual.cede && novo.prioridade <= atual.prioridade) return null;
  return Math.max(0, DURACAO.minimo - (agora - inicio));
}
