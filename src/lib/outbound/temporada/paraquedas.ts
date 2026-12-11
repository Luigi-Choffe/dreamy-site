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
}

export function presenteDe(
  origem: OrigemDoPresente,
  estado: Pick<EstadoDaTemporada, "presentesAbertos" | "figurinhas">,
  tema: Pick<Tema, "paraquedas" | "figurinhas" | "doacao">,
  valores: Record<string, string | number> = {},
): Presente | null {
  const p = tema.paraquedas;
  if (!p || !p.quando[origem]) return null;
  const bilhete = (n: number) =>
    preencher(p.bilhetes[n % p.bilhetes.length] as string, { ...valores, n: estado.presentesAbertos + 1 });
  if (origem === "abertura") {
    return { origem, tipo: "bilhete", texto: preencher(p.abertura ?? bilhete(0), valores) };
  }
  if (origem === "fim") {
    return { origem, tipo: "bilhete", texto: preencher(p.fim ?? bilhete(estado.presentesAbertos), valores) };
  }
  if (origem === "rara" && tema.doacao && tema.doacao.kgPorReescrita > 0) {
    const kg = formatarKg(tema.doacao.kgPorReescrita);
    return {
      origem,
      tipo: "kg",
      texto: preencher(p.kg ?? "+{kg} de ração: é o que esta reescrita já soma na doação.", { ...valores, kg }),
    };
  }
  // Marco (ou reescrita sem doação): a figurinha extra uma vez; depois, bilhetes em rodízio.
  const extra = p.figurinha ? tema.figurinhas.find((f) => f.id === p.figurinha) : undefined;
  if (extra && (estado.figurinhas[extra.id] ?? 0) === 0) {
    return { origem, tipo: "figurinha", texto: `Figurinha extra: ${extra.nome}.`, figurinha: extra };
  }
  return { origem, tipo: "bilhete", texto: bilhete(estado.presentesAbertos) };
}

/** Abrir o presente: conta a abertura e, se for figurinha, ela entra no álbum. */
export function abrirPresente<T extends Pick<EstadoDaTemporada, "presentesAbertos" | "figurinhas">>(
  estado: T,
  presente: Presente,
): T {
  const figurinhas = presente.figurinha
    ? { ...estado.figurinhas, [presente.figurinha.id]: (estado.figurinhas[presente.figurinha.id] ?? 0) + 1 }
    : estado.figurinhas;
  return { ...estado, presentesAbertos: estado.presentesAbertos + 1, figurinhas };
}
