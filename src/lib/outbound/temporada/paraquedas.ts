import { formatarKg, type EstadoDaTemporada } from "./motor";
import { preencher, type FigurinhaDoTema, type Tema } from "./tema";

/**
 * Fase 2, PARAQUEDAS (efeito `paraquedas`; docs/TEMPORADAS.md). Nos momentos
 * fortes, um presente desce devagar e ela abre com um toque: bilhete do MORK,
 * figurinha extra ou, quando a origem é uma reescrita, o kg que a reescrita JÁ
 * soma pela regra da doação (nunca um bônus inventado). PURO.
 */

export type OrigemDoPresente = "abertura" | "marco" | "rara" | "fim";

export interface Presente {
  origem: OrigemDoPresente;
  tipo: "bilhete" | "figurinha" | "kg";
  texto: string;
  figurinha?: FigurinhaDoTema;
  /** Veio da lista `bilhetes`: ao abrir, a lista anda um (os outros presentes não gastam bilhete). */
  daLista?: boolean;
}

/**
 * O presente da vez. Os `bilhetes` saem EM ORDEM (1º, 2º, 3º... e de volta ao
 * 1º), contados só por eles: a figurinha extra, o presente de kg e os bilhetes
 * próprios da abertura e do fim não gastam um da lista. {n} é o número do
 * bilhete na sequência (segue contando depois da volta).
 */
export function presenteDe(
  origem: OrigemDoPresente,
  estado: Pick<EstadoDaTemporada, "bilhetesLidos" | "figurinhas">,
  tema: Pick<Tema, "paraquedas" | "figurinhas" | "doacao">,
  valores: Record<string, string | number> = {},
): Presente | null {
  const p = tema.paraquedas;
  if (!p || !p.quando[origem]) return null;
  const daLista = (): Presente => ({
    origem,
    tipo: "bilhete",
    texto: preencher(p.bilhetes[estado.bilhetesLidos % p.bilhetes.length] as string, {
      ...valores,
      n: estado.bilhetesLidos + 1,
    }),
    daLista: true,
  });
  if (origem === "abertura") {
    return p.abertura ? { origem, tipo: "bilhete", texto: preencher(p.abertura, valores) } : daLista();
  }
  if (origem === "fim") {
    return p.fim ? { origem, tipo: "bilhete", texto: preencher(p.fim, valores) } : daLista();
  }
  if (origem === "rara" && tema.doacao && tema.doacao.kgPorReescrita > 0) {
    const kg = formatarKg(tema.doacao.kgPorReescrita);
    return {
      origem,
      tipo: "kg",
      texto: preencher(p.kg ?? "+{kg} de ração: é o que esta reescrita já soma na doação.", { ...valores, kg }),
    };
  }
  // Marco (ou reescrita sem doação): a figurinha extra uma vez; depois, os bilhetes da lista, em ordem.
  const extra = p.figurinha ? tema.figurinhas.find((f) => f.id === p.figurinha) : undefined;
  if (extra && (estado.figurinhas[extra.id] ?? 0) === 0) {
    return { origem, tipo: "figurinha", texto: `Figurinha extra: ${extra.nome}.`, figurinha: extra };
  }
  return daLista();
}

/** Abrir o presente: conta a abertura; figurinha entra no álbum; bilhete da lista faz a lista andar. */
export function abrirPresente<T extends Pick<EstadoDaTemporada, "presentesAbertos" | "figurinhas" | "bilhetesLidos">>(
  estado: T,
  presente: Presente,
): T {
  const figurinhas = presente.figurinha
    ? { ...estado.figurinhas, [presente.figurinha.id]: (estado.figurinhas[presente.figurinha.id] ?? 0) + 1 }
    : estado.figurinhas;
  return {
    ...estado,
    presentesAbertos: estado.presentesAbertos + 1,
    bilhetesLidos: estado.bilhetesLidos + (presente.daLista ? 1 : 0),
    figurinhas,
  };
}
