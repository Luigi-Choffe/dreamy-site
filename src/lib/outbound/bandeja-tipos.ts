import type { SeatSlug } from "./team";

/**
 * Tipos e regras da bandeja "Esperando alguém" que o NAVEGADOR também usa (sem
 * nenhuma importação de módulo de servidor): o painel arrastável importa daqui;
 * o cálculo dos itens mora em bandeja-core.ts.
 */

export type TipoDoItem = "empresa" | "carta" | "lote" | "resposta";

export const TIPOS_DA_BANDEJA: readonly TipoDoItem[] = ["empresa", "carta", "lote", "resposta"];

/** Quem aceita cada tipo: o especialista e o MORK (que distribui). */
export const ACEITA: Record<TipoDoItem, readonly SeatSlug[]> = {
  empresa: ["garimpo", "mork"],
  carta: ["verbo", "mork"],
  lote: ["mira", "mork"],
  resposta: ["trato", "mork"],
};

export function aceita(tipo: TipoDoItem, slug: string): boolean {
  return (ACEITA[tipo] as readonly string[]).includes(slug);
}

export const ROTULO_DO_TIPO: Record<TipoDoItem, { singular: string; plural: string; acao: string }> = {
  empresa: { singular: "empresa sem pesquisa", plural: "empresas sem pesquisa", acao: "pesquisar" },
  carta: { singular: "carta reprovada", plural: "cartas reprovadas", acao: "reescrever carta" },
  lote: { singular: "lote sem nota", plural: "lotes sem nota", acao: "dar nota ao lote" },
  resposta: {
    singular: "resposta sem classificação",
    plural: "respostas sem classificação",
    acao: "classificar resposta",
  },
};

export interface ItemDaBandeja {
  /** "empresa:<domínio>", "carta:<id>", "lote:<nome>", "resposta:<id>". */
  ref: string;
  tipo: TipoDoItem;
  /** O alvo em poucas palavras: empresa, "Ana (Acme)", nome do lote. */
  alvo: string;
  detalhe?: string;
  /** Vínculo por id (carta e resposta), para a demanda. */
  contactId?: string;
  /** Já existe demanda aberta para esta ref: fica na bandeja marcado, sem nova atribuição. */
  naFila?: { cadeira: string; demandId: string };
}

export type Bandeja = Record<TipoDoItem, ItemDaBandeja[]>;
