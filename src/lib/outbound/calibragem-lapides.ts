/**
 * Lápides do Calibrador: o registro de que um avaliador DESFEZ uma nota, uma escolha rápida ou a escolha
 * de um par. Sem elas, desfazer só apagava o registro, e a união entre dois stores (a pasta do Calibrador
 * local e o banco) não tinha como saber se o registro nunca existiu de um lado ou se foi apagado: a nota
 * desfeita no modo local voltava do banco na subida. Puro, sem I/O.
 */
import type { Letter, LetterDesfeitas } from "./types";

export type TipoDeLapide = keyof LetterDesfeitas;

type ComLapides = Pick<Letter, "notasDesfeitas">;

/** Marca que `avaliador` desfez o registro deste tipo em `em`. */
export function comLapide<T extends ComLapides>(letter: T, avaliador: string, tipo: TipoDeLapide, em: string): T {
  return {
    ...letter,
    notasDesfeitas: { ...letter.notasDesfeitas, [avaliador]: { ...letter.notasDesfeitas?.[avaliador], [tipo]: em } },
  };
}

/** O avaliador gravou de novo: a lápide deste tipo deixa de valer. */
export function semLapide<T extends ComLapides>(letter: T, avaliador: string, tipo: TipoDeLapide): T {
  const dele = letter.notasDesfeitas?.[avaliador];
  if (!dele || dele[tipo] === undefined) return letter;
  const { [tipo]: _fora, ...resto } = dele;
  const { [avaliador]: _dele, ...outros } = letter.notasDesfeitas ?? {};
  const todas = Object.keys(resto).length > 0 ? { ...outros, [avaliador]: resto } : outros;
  const { notasDesfeitas: _todas, ...semCampo } = letter;
  return (Object.keys(todas).length > 0 ? { ...semCampo, notasDesfeitas: todas } : semCampo) as T;
}

/** Por avaliador e por tipo, a lápide mais nova dos dois lados. */
export function unirLapides(
  a: Letter["notasDesfeitas"],
  b: Letter["notasDesfeitas"],
): NonNullable<Letter["notasDesfeitas"]> {
  const juntas: Record<string, LetterDesfeitas> = {};
  for (const lado of [a, b]) {
    for (const [quem, dele] of Object.entries(lado ?? {})) {
      const atual = { ...juntas[quem] };
      for (const tipo of ["nota", "escolhas", "par"] as const) {
        const em = dele[tipo];
        if (em !== undefined && (atual[tipo] === undefined || em > (atual[tipo] as string))) atual[tipo] = em;
      }
      juntas[quem] = atual;
    }
  }
  return juntas;
}

/**
 * Aplica as lápides a um mapa `avaliador -> registro`: sai o registro carimbado ANTES da lápide (ou no
 * mesmo instante). Registro mais novo que a lápide fica: a pessoa desfez e depois deu a nota de novo.
 */
export function semOsDesfeitos<T extends { em: string }>(
  registros: Readonly<Record<string, T>>,
  lapides: Readonly<Record<string, LetterDesfeitas>>,
  tipo: TipoDeLapide,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [quem, registro] of Object.entries(registros)) {
    const desfeitaEm = lapides[quem]?.[tipo];
    if (desfeitaEm !== undefined && registro.em <= desfeitaEm) continue;
    out[quem] = registro;
  }
  return out;
}

/** Lápide que ainda apaga alguma coisa: sem registro mais novo do mesmo avaliador e tipo. */
export function lapidesQueValem(
  lapides: Readonly<Record<string, LetterDesfeitas>>,
  vivos: Readonly<Record<TipoDeLapide, Readonly<Record<string, { em: string }>>>>,
): Record<string, LetterDesfeitas> {
  const out: Record<string, LetterDesfeitas> = {};
  for (const [quem, dele] of Object.entries(lapides)) {
    const fica: LetterDesfeitas = {};
    for (const tipo of ["nota", "escolhas", "par"] as const) {
      const em = dele[tipo];
      if (em !== undefined && !vivos[tipo][quem]) fica[tipo] = em;
    }
    if (Object.keys(fica).length > 0) out[quem] = fica;
  }
  return out;
}
