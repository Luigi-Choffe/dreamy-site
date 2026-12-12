import type { Tema } from "./tema";

/**
 * Fase 3 das temporadas (docs/TEMPORADAS.md): bastão de luz e estrelas, closet
 * do MORK, bichinhos com nome, canteiro, caneca e caneta vermelha. PURO: só
 * contas e leitura com defesa; o conteúdo vem do tema.
 */

/* ─── Estrelas (bastão de luz) ────────────────────────────────────────────── */

/** Quantas estrelas a pessoa já tem: uma a cada `aCada` cartas avaliadas, até `total`. */
export function estrelasAte(avaliadas: number, cfg: { total: number; aCada: number } | undefined): number {
  if (!cfg) return 0;
  return Math.max(0, Math.min(cfg.total, Math.floor(Math.max(0, avaliadas) / cfg.aCada)));
}

/** Intensidade do mar de luzes (0 a 1) depois de `balancos` balançadas. */
export function marAceso(balancos: number, meta: number): number {
  return meta <= 0 ? 1 : Math.max(0, Math.min(1, balancos / meta));
}

/** As luzes do mar: posições fixas (sem sorteio), acesas na ordem até a fração pedida. */
export function luzesDoMar(n: number): Array<{ x: number; y: number; atraso: number }> {
  const out: Array<{ x: number; y: number; atraso: number }> = [];
  for (let i = 0; i < n; i += 1) {
    const x = (((i * 37) % 97) / 97) * 100;
    const y = 35 + (((i * 53) % 61) / 61) * 62;
    out.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, atraso: (i % 9) * 0.17 });
  }
  return out;
}

/* ─── Closet do MORK ──────────────────────────────────────────────────────── */

type ItemDoCloset = NonNullable<Tema["closet"]>["itens"][number];

export function itensDoCloset(
  estado: { figurinhas: Record<string, number> },
  tema: Pick<Tema, "closet">,
): Array<{ item: ItemDoCloset; livre: boolean }> {
  return (tema.closet?.itens ?? []).map((item) => ({ item, livre: (estado.figurinhas[item.figurinha] ?? 0) > 0 }));
}

/** O visual vestido: só vale se existir no tema e já estiver destravado. */
export function visualDoMork(
  estado: { figurinhas: Record<string, number>; visual?: string },
  tema: Pick<Tema, "closet">,
): ItemDoCloset | undefined {
  if (!estado.visual) return undefined;
  return itensDoCloset(estado, tema).find((x) => x.livre && x.item.id === estado.visual)?.item;
}

/* ─── Bichinhos com nome ──────────────────────────────────────────────────── */

export const NOME_DO_BICHO_MAX = 20;

/** Nome curto e limpo: sem marcação, sem chaves (não vira marcador), no máximo 20 letras. */
export function limparNome(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[<>{}[\]\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, NOME_DO_BICHO_MAX)
    .trim();
}

export function lerBichos(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, 3).map(limparNome);
}

/** "A", "A e B", "A, B e C". */
export function juntarNomes(nomes: readonly string[]): string {
  const n = nomes.filter(Boolean);
  if (n.length <= 1) return n[0] ?? "";
  return `${n.slice(0, -1).join(", ")} e ${n[n.length - 1]}`;
}

/** Os marcadores dos bichinhos: o nome dado, ou o jeito padrão do tema de chamar cada um. */
export function nomesDosBichos(
  estado: { bichos: readonly string[] },
  tema: Pick<Tema, "bichinhos">,
): Record<string, string> {
  const padrao = tema.bichinhos?.nomes?.padrao ?? [];
  const total = tema.bichinhos?.artes.length ?? 0;
  const nomes = Array.from({ length: total }, (_, i) => estado.bichos[i] || padrao[i] || "");
  const out: Record<string, string> = { bichos: juntarNomes(nomes) };
  nomes.forEach((n, i) => {
    out[`bicho${i + 1}`] = n;
  });
  return out;
}

export function dataPorExtenso(d: Date): string {
  const meses = [
    "janeiro",
    "fevereiro",
    "março",
    "abril",
    "maio",
    "junho",
    "julho",
    "agosto",
    "setembro",
    "outubro",
    "novembro",
    "dezembro",
  ];
  return `${d.getDate()} de ${meses[d.getMonth()]} de ${d.getFullYear()}`;
}

/* ─── Canteiro ────────────────────────────────────────────────────────────── */

export type Muda = "vazio" | "muda" | "dourada";

/** Um canteiro por carta do lote, na ordem: avaliada vira muda; com reescrita, planta dourada. */
export function canteiroDe(itens: ReadonlyArray<{ avaliada: boolean; reescrita?: boolean }>): Muda[] {
  return itens.map((c) => (!c.avaliada ? "vazio" : c.reescrita ? "dourada" : "muda"));
}

/* ─── Caneca ──────────────────────────────────────────────────────────────── */

export function canecaDe(avaliadas: number, aCada: number): { cheias: number; nivel: number } {
  const a = Math.max(0, avaliadas);
  const cheias = Math.floor(a / aCada);
  return { cheias, nivel: (a % aCada) / aCada };
}

/** Cada exigência da conquista, cumprida ou não (na ordem: figurinhas, depois a caneca). */
export function exigenciasDaConquista(
  estado: { figurinhas: Record<string, number> },
  avaliadas: number,
  tema: Pick<Tema, "caneca">,
): boolean[] {
  const c = tema.caneca;
  if (!c?.conquista) return [];
  const { figurinhas, canecasCheias } = c.conquista.exige;
  return [
    ...figurinhas.map((id) => (estado.figurinhas[id] ?? 0) > 0),
    canecaDe(avaliadas, c.aCada).cheias >= canecasCheias,
  ];
}

/** A conquista acabou de ficar pronta? (tudo cumprido e a figurinha ainda não veio). */
export function conquistaPronta(
  estado: { figurinhas: Record<string, number> },
  avaliadas: number,
  tema: Pick<Tema, "caneca">,
): boolean {
  const c = tema.caneca?.conquista;
  if (!c || (estado.figurinhas[c.figurinha] ?? 0) > 0) return false;
  return exigenciasDaConquista(estado, avaliadas, tema).every(Boolean);
}

/* ─── Caneta vermelha (diff por palavra, só visual) ───────────────────────── */

export interface PedacoDoDiff {
  texto: string;
  /** Palavra do original que não ficou na versão dela. */
  removida: boolean;
  /** Espaço (ou quebra) depois da palavra, para remontar o texto como era. */
  espaco: string;
}

const LIMITE_LCS = 300_000;
const chave = (p: string) => p.toLocaleLowerCase("pt-BR").replace(/[^\p{L}\p{N}]/gu, "");

function palavrasDe(texto: string): Array<{ texto: string; espaco: string }> {
  const out: Array<{ texto: string; espaco: string }> = [];
  for (const m of texto.matchAll(/(\S+)(\s*)/g)) out.push({ texto: m[1] as string, espaco: m[2] as string });
  return out;
}

/** O ORIGINAL palavra por palavra, marcando o que ela cortou (maior subsequência comum). */
export function diffPorPalavra(original: string, nova: string): PedacoDoDiff[] {
  const a = palavrasDe(original);
  const b = palavrasDe(nova).map((p) => chave(p.texto));
  const ka = a.map((p) => chave(p.texto));
  const n = a.length;
  const m = b.length;
  if (n * m > LIMITE_LCS) {
    // Texto enorme: comparação por contagem (nunca trava a tela).
    const resto = new Map<string, number>();
    for (const k of b) resto.set(k, (resto.get(k) ?? 0) + 1);
    return a.map((p, i) => {
      const k = ka[i] as string;
      const q = resto.get(k) ?? 0;
      if (q > 0) resto.set(k, q - 1);
      return { ...p, removida: q === 0 };
    });
  }
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) {
    const linha = dp[i] as Uint16Array;
    const baixo = dp[i + 1] as Uint16Array;
    for (let j = m - 1; j >= 0; j -= 1) {
      linha[j] = ka[i] === b[j] ? (baixo[j + 1] as number) + 1 : Math.max(baixo[j] as number, linha[j + 1] as number);
    }
  }
  const out: PedacoDoDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < n) {
    if (j < m && ka[i] === b[j]) {
      out.push({ ...(a[i] as { texto: string; espaco: string }), removida: false });
      i += 1;
      j += 1;
    } else if (j < m && (dp[i + 1] as Uint16Array)[j]! < (dp[i] as Uint16Array)[j + 1]!) {
      j += 1;
    } else {
      out.push({ ...(a[i] as { texto: string; espaco: string }), removida: true });
      i += 1;
    }
  }
  return out;
}

export function palavrasCortadas(original: string, nova: string): number {
  return diffPorPalavra(original, nova).filter((p) => p.removida).length;
}

/** Palavras salvas por carta (a última versão vale: editar de novo troca o número). */
export function lerCortes(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, number> = {};
  for (const [id, n] of Object.entries(raw as Record<string, unknown>).slice(0, 300)) {
    if (!/^[\w-]{1,120}$/.test(id) || typeof n !== "number" || !Number.isFinite(n)) continue;
    const c = Math.max(0, Math.min(5000, Math.floor(n)));
    if (c > 0) out[id] = c;
  }
  return out;
}

export function totalCortado(cortes: Readonly<Record<string, number>>): number {
  return Object.values(cortes).reduce((s, n) => s + n, 0);
}
