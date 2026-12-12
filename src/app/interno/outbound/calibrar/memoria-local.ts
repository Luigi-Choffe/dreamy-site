/**
 * O que o Calibrador guarda NO NAVEGADOR (localStorage), para recarregar a
 * página no meio de uma carta e voltar exatamente onde estava:
 * - a carta que estava na tela com veredito dado e ainda sem "Próxima";
 * - o rascunho de "Eu escreveria assim" ainda não salvo.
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
};
