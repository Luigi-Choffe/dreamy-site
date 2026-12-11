/**
 * A FILA das reações (docs/TEMPORADAS.md): uma por vez, nunca duas falas do
 * MORK na tela. Prioridade: marco > figurinha rara > reação da ação > só fala.
 * Quando chega algo mais importante, a reação atual encurta para o mínimo
 * (0,6 s desde que entrou) e a próxima entra quando ela sai. PURO.
 */

export const PRIORIDADE = { marco: 3, rara: 2, acao: 1, fala: 0 } as const;

/** Quanto cada reação fica na tela (ms): tempo de ver o movimento e ler a fala. */
export const DURACAO = { marco: 2800, acao: 2200, fala: 1800, minimo: 600 } as const;

export interface NaFila {
  chave: number;
  prioridade: number;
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
export function duracaoDe(item: Pick<NaFila, "prioridade">): number {
  if (item.prioridade >= PRIORIDADE.marco) return DURACAO.marco;
  if (item.prioridade >= PRIORIDADE.acao) return DURACAO.acao;
  return DURACAO.fala;
}

/**
 * Chegou `novo` enquanto `atual` está na tela desde `inicio`: quanto falta para
 * `atual` sair (ms). Mais importante encurta a atual para o mínimo; o resto espera.
 */
export function restanteAoChegar(
  atual: Pick<NaFila, "prioridade">,
  inicio: number,
  agora: number,
  novo: Pick<NaFila, "prioridade">,
): number | null {
  if (novo.prioridade <= atual.prioridade) return null;
  return Math.max(0, DURACAO.minimo - (agora - inicio));
}
