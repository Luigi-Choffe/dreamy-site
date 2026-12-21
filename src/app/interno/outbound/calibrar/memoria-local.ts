/**
 * O que o Calibrador guarda NO NAVEGADOR (localStorage), para recarregar a
 * página no meio de uma carta e voltar exatamente onde estava:
 * - a carta que estava na tela com veredito dado e ainda sem "Próxima";
 * - o rascunho de "Eu escreveria assim" ainda não salvo (do t1 e de cada toque seguinte);
 * - a versão que ela SALVOU numa carta ainda sem veredito (`versaoPronta`): a nota só vai para o store
 *   com o veredito, então até lá a versão mora aqui. Recarregar ou fechar a aba não a perde.
 *
 * Nada disto é nota: a nota de verdade vai para o store pela caixa de saída.
 * As chaves separam demo e real, lote e avaliador. Sem localStorage (aba
 * privada, cota cheia), tudo segue funcionando, só sem essa memória.
 */

export interface VersaoGuardada {
  assunto: string;
  corpo: string;
}

const PREFIXO = "calibrador:v1";

export function chaveDoLote(isDemo: boolean, lote: string, avaliador: string): string {
  return `${PREFIXO}:${isDemo ? "demo" : "real"}:${avaliador}:${lote}`;
}

/** Lê com tolerância: qualquer coisa fora do formato vira `null`. */
export function lerVersaoGuardada(bruto: string | null): VersaoGuardada | null {
  if (!bruto) return null;
  try {
    const v = JSON.parse(bruto) as unknown;
    if (
      typeof v === "object" &&
      v !== null &&
      typeof (v as VersaoGuardada).assunto === "string" &&
      typeof (v as VersaoGuardada).corpo === "string"
    ) {
      return { assunto: (v as VersaoGuardada).assunto, corpo: (v as VersaoGuardada).corpo };
    }
  } catch {
    // formato antigo ou corrompido
  }
  return null;
}

/** Rascunho de um toque seguinte: só o corpo. Fora do formato vira `null`. */
export function lerCorpoGuardado(bruto: string | null): string | null {
  if (!bruto) return null;
  try {
    const v = JSON.parse(bruto) as unknown;
    if (typeof v === "object" && v !== null && typeof (v as { corpo?: unknown }).corpo === "string") {
      return (v as { corpo: string }).corpo;
    }
  } catch {
    // corrompido
  }
  return null;
}

function ler(chave: string): string | null {
  try {
    return window.localStorage.getItem(chave);
  } catch {
    return null;
  }
}

function gravar(chave: string, valor: string | null): void {
  try {
    if (valor === null) window.localStorage.removeItem(chave);
    else window.localStorage.setItem(chave, valor);
  } catch {
    // sem localStorage: segue sem memória
  }
}

export const memoriaLocal = {
  cartaAberta(lote: string): string | null {
    return ler(`${lote}:carta-aberta`);
  },
  guardarCartaAberta(lote: string, letterId: string | null): void {
    gravar(`${lote}:carta-aberta`, letterId);
  },
  reescrita(lote: string, letterId: string): VersaoGuardada | null {
    return lerVersaoGuardada(ler(`${lote}:reescrita:${letterId}`));
  },
  guardarReescrita(lote: string, letterId: string, versao: VersaoGuardada | null): void {
    gravar(`${lote}:reescrita:${letterId}`, versao ? JSON.stringify(versao) : null);
  },
  /** A versão salva numa carta ainda SEM veredito: fica aqui até a nota (com ela) estar no store. */
  versaoPronta(lote: string, letterId: string): VersaoGuardada | null {
    return lerVersaoGuardada(ler(`${lote}:versao-pronta:${letterId}`));
  },
  guardarVersaoPronta(lote: string, letterId: string, versao: VersaoGuardada | null): void {
    gravar(`${lote}:versao-pronta:${letterId}`, versao ? JSON.stringify(versao) : null);
  },
  /** Rascunho da reescrita de um toque seguinte (t2 a t4), um por toque. */
  reescritaDoToque(lote: string, letterId: string, toque: string): string | null {
    return lerCorpoGuardado(ler(`${lote}:reescrita:${letterId}:${toque}`));
  },
  guardarReescritaDoToque(lote: string, letterId: string, toque: string, corpo: string | null): void {
    gravar(`${lote}:reescrita:${letterId}:${toque}`, corpo === null ? null : JSON.stringify({ corpo }));
  },
};
