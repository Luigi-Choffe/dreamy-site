/**
 * Nomes das empresas inventadas do modo demonstração. Todos terminam em "Demo":
 * soam como empresa numa apresentação e nunca se confundem com um cliente ou
 * lead de verdade. Puro, usado pelo simulador (servidor) e pelo palco (navegador).
 */
const NOMES = [
  "Aurora",
  "Vértice",
  "Horizonte",
  "Ipê",
  "Maré",
  "Cobalto",
  "Jatobá",
  "Prisma",
  "Nascente",
  "Âmbar",
  "Bússola",
  "Cedro",
  "Farol",
  "Granito",
  "Lumen",
  "Mirante",
  "Norte",
  "Orvalho",
  "Pampa",
  "Quartzo",
  "Raiz",
  "Serra",
  "Trilha",
  "Vento Sul",
  "Zênite",
  "Araucária",
  "Brisa",
  "Coral",
  "Delta",
  "Estuário",
  "Faísca",
  "Girassol",
  "Ilha",
  "Jangada",
  "Lótus",
  "Mosaico",
  "Ninho",
  "Órbita",
  "Planalto",
  "Recife",
] as const;

export function empresaDoDemo(n: number): string {
  const i = ((Math.trunc(n) % NOMES.length) + NOMES.length) % NOMES.length;
  return `${NOMES[i]} Demo`;
}
