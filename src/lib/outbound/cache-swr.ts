/**
 * Cache em memória "serve o velho e revalida" (stale-while-revalidate), para a
 * Central não esperar o banco a cada atualização de 30 s.
 *
 * - Mais novo que `frescoMs`: devolve sem ir ao banco.
 * - Entre `frescoMs` e `velhoMaxMs`: devolve o que tem e busca de novo por trás
 *   (a próxima atualização já vem com o dado novo).
 * - Mais velho que `velhoMaxMs`, vazio ou invalidado: espera a leitura.
 * Uma leitura por vez: pedidos simultâneos compartilham a mesma promessa. Erro
 * na leitura de fundo não derruba nada: o dado velho continua e `onErro` avisa.
 * `invalidar()` (depois de uma gravação feita pela própria Central) faz a
 * próxima leitura esperar o banco, e descarta o resultado de leitura que já
 * estava em voo antes da gravação.
 */

export interface LeituraDoCache<T> {
  valor: T;
  /** Quando o valor foi lido da fonte (ms desde a época). */
  lidoEm: number;
  /** true = veio da memória, sem esperar a fonte. */
  deCache: boolean;
}

export interface CacheSwr<T> {
  ler(): Promise<LeituraDoCache<T>>;
  invalidar(): void;
}

export interface OpcoesDoCache {
  frescoMs: number;
  velhoMaxMs: number;
  agora?: () => number;
  onErro?: (err: unknown) => void;
}

export function criarCacheSwr<T>(carregar: () => Promise<T>, opts: OpcoesDoCache): CacheSwr<T> {
  const agora = opts.agora ?? Date.now;
  let atual: { valor: T; lidoEm: number } | null = null;
  let emVoo: Promise<{ valor: T; lidoEm: number }> | null = null;
  let geracao = 0;
  let invalido = false;

  function buscar(): Promise<{ valor: T; lidoEm: number }> {
    if (emVoo) return emVoo;
    const minha = geracao;
    const p = carregar()
      .then((valor) => {
        const lido = { valor, lidoEm: agora() };
        // Leitura que começou antes de uma invalidação não sobrescreve nada.
        if (minha === geracao) {
          atual = lido;
          invalido = false;
        }
        return lido;
      })
      .finally(() => {
        if (emVoo === p) emVoo = null;
      });
    emVoo = p;
    return p;
  }

  return {
    async ler() {
      const idade = atual ? agora() - atual.lidoEm : Infinity;
      if (!atual || invalido || idade > opts.velhoMaxMs) {
        const lido = await buscar();
        return { ...lido, deCache: false };
      }
      if (idade > opts.frescoMs) buscar().catch((err) => opts.onErro?.(err));
      return { ...atual, deCache: true };
    },
    invalidar() {
      geracao += 1;
      invalido = true;
      emVoo = null;
    },
  };
}
