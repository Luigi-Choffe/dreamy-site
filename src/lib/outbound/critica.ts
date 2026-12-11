import { createHash } from "node:crypto";
import { z } from "zod";
import type { RegrasEfetivas } from "./ajustes-core";
import { REGRAS_CARTA } from "./regras-carta";
import { RUBRICA_CRITICA, type ItemDaRubrica, type Letter, type LetterCritica, type RubricaGravada } from "./types";

/**
 * Leitor cético (PRD-PROSPECT §12 e §13.4): um crítico com rubrica de nota
 * ABSOLUTA, nunca comparação entre cartas. Núcleo PURO de
 * `pnpm outbound:cartas criticar`: lê o arquivo que o subagente `critico`
 * escreveu em sessão, confere e grava a nota na carta. O crítico não aprova
 * nem reprova: `status` nunca muda aqui.
 */

/** Abaixo disto o crítico precisa sugerir reescrita; a partir disto, não pode. */
export const NOTA_MINIMA_CRITICA = 7;

export const ITENS_DA_RUBRICA = Object.keys(RUBRICA_CRITICA) as ItemDaRubrica[];

/** Hash do texto da carta (assuntos e corpos). Texto mudou, a crítica antiga não vale mais. */
export function hashDoTexto(letter: Pick<Letter, "toques">): string {
  const texto = letter.toques.map((t) => [t.id, t.assunto, t.corpo]);
  return createHash("sha256").update(JSON.stringify(texto), "utf8").digest("hex").slice(0, 16);
}

/** A carta tem crítica e ela é do texto atual. */
export function criticaEmDia(letter: Pick<Letter, "toques" | "critica">): boolean {
  return letter.critica !== undefined && letter.critica.textoHash === hashDoTexto(letter);
}

/**
 * Média da rubrica, com uma casa. Crítica gravada antes de um item novo
 * (`corrido`, 2026-12-10) não o tem: a média fica sobre os itens presentes.
 */
export function notaDaRubrica(rubrica: RubricaGravada, pesos?: Partial<Record<ItemDaRubrica, number>>): number {
  // Pesos (ajustes da MIRA no console): média ponderada; sem pesos, todos valem 1 (média simples).
  const itens = ITENS_DA_RUBRICA.map((item) => ({ n: rubrica[item], p: pesos?.[item] ?? 1 })).filter(
    (x): x is { n: number; p: number } => typeof x.n === "number",
  );
  const somaPesos = itens.reduce((s, x) => s + x.p, 0);
  if (itens.length === 0 || somaPesos === 0) return 0;
  const soma = itens.reduce((s, x) => s + x.n * x.p, 0);
  return Math.round((soma / somaPesos) * 10) / 10;
}

const TRAVESSAO = /[–—]/;

const nota = z
  .number({ error: "nota de 0 a 10 obrigatória" })
  .min(0, "a nota vai de 0 a 10")
  .max(10, "a nota vai de 0 a 10");

const textoLimpo = z
  .string({ error: "texto obrigatório" })
  .trim()
  .min(1, "não pode ficar vazio")
  .refine((s) => !TRAVESSAO.test(s), "sem travessão");

/**
 * Itens que a MIRA pode deixar de fora sem a nota ser recusada: `ideia` (guia v4,
 * 2026-12-11) só faz sentido em carta com ideia; a média fica sobre os presentes.
 */
const ITENS_OPCIONAIS: ReadonlySet<ItemDaRubrica> = new Set<ItemDaRubrica>(["ideia"]);

const rubricaSchema = z.object(
  Object.fromEntries(
    ITENS_DA_RUBRICA.map((item) => [item, ITENS_OPCIONAIS.has(item) ? nota.optional() : nota]),
  ) as unknown as Record<ItemDaRubrica, z.ZodOptional<typeof nota>>,
  {
    error: `rubrica com ${ITENS_DA_RUBRICA.filter((i) => !ITENS_OPCIONAIS.has(i)).join(", ")} (e "ideia", no guia v4)`,
  },
);

const reescritaSchema = z
  .array(
    z.object({
      id: z.enum(REGRAS_CARTA.toques, { error: 'use "t1", "t2", "t3" ou "t4"' }),
      assunto: textoLimpo,
      corpo: textoLimpo,
    }),
  )
  .min(1, "reescrita vazia");

const itemSchema = z.object(
  {
    letterId: z.string({ error: "letterId obrigatório" }).trim().min(8, "letterId com ao menos 8 caracteres"),
    rubrica: rubricaSchema,
    apagaria: z.string().trim().optional(),
    comentario: z.string().trim().optional(),
    reescrita: reescritaSchema.optional(),
  },
  { error: "cada nota é um objeto" },
);

const arquivoSchema = z.object(
  {
    lote: z.string({ error: "lote obrigatório" }).trim().min(1, "lote obrigatório"),
    por: z.string().trim().min(1).optional(),
    notas: z.array(z.unknown(), { error: "lista de notas obrigatória" }).min(1, "nenhuma nota no arquivo"),
  },
  { error: 'o arquivo precisa ser um objeto { "lote": "...", "notas": [ ... ] }' },
);

export interface NotaDeEntrada {
  indice: number;
  letterId: string;
  rubrica: RubricaGravada;
  apagaria?: string;
  comentario?: string;
  reescrita?: LetterCritica["reescrita"];
}

export interface RejeicaoDeCritica {
  indice: number;
  letterId?: string;
  erro: string;
}

export interface ArquivoDeCriticaLido {
  lote: string;
  por: string;
  notas: NotaDeEntrada[];
  rejeitadas: RejeicaoDeCritica[];
}

function descrever(error: z.ZodError): string {
  return error.issues
    .slice(0, 4)
    .map((i) => `${i.path.join(".") || "raiz"}: ${i.message}`)
    .join("; ");
}

/** Lê o arquivo do crítico. Item malformado vai para `rejeitadas` sem derrubar os outros. */
export function lerArquivoDeCritica(
  json: unknown,
  /** Regras efetivas (ajustes da MIRA): nota de corte e pesos. Ausente = corte 7 e média simples. */
  regras?: Pick<RegrasEfetivas, "corteCritica" | "pesosRubrica">,
): ArquivoDeCriticaLido {
  const corte = regras?.corteCritica ?? NOTA_MINIMA_CRITICA;
  const arquivo = arquivoSchema.safeParse(json);
  if (!arquivo.success) {
    throw new Error(`Arquivo de crítica fora do formato (${descrever(arquivo.error)}).`);
  }
  const out: ArquivoDeCriticaLido = {
    lote: arquivo.data.lote,
    por: arquivo.data.por ?? "critico",
    notas: [],
    rejeitadas: [],
  };
  const vistos = new Set<string>();
  arquivo.data.notas.forEach((item, indice) => {
    const cru = (item as { letterId?: unknown } | null)?.letterId;
    const letterId = typeof cru === "string" ? cru : undefined;
    const parsed = itemSchema.safeParse(item);
    if (!parsed.success) {
      out.rejeitadas.push({ indice, letterId, erro: descrever(parsed.error) });
      return;
    }
    const n = { ...parsed.data, rubrica: semIndefinidos(parsed.data.rubrica) };
    const final = notaDaRubrica(n.rubrica, regras?.pesosRubrica);
    if (final < corte && !n.reescrita) {
      out.rejeitadas.push({
        indice,
        letterId,
        erro: `nota ${final.toFixed(1)} abaixo de ${corte} exige reescrita`,
      });
      return;
    }
    if (final >= corte && n.reescrita) {
      out.rejeitadas.push({
        indice,
        letterId,
        erro: `nota ${final.toFixed(1)} é ${corte} ou mais: o crítico só reescreve abaixo de ${corte}`,
      });
      return;
    }
    if (n.reescrita && new Set(n.reescrita.map((t) => t.id)).size !== n.reescrita.length) {
      out.rejeitadas.push({ indice, letterId, erro: "reescrita com o mesmo toque repetido" });
      return;
    }
    if (vistos.has(n.letterId)) {
      out.rejeitadas.push({ indice, letterId, erro: "a mesma carta aparece duas vezes no arquivo" });
      return;
    }
    vistos.add(n.letterId);
    out.notas.push({
      indice,
      letterId: n.letterId,
      rubrica: n.rubrica,
      ...(n.apagaria ? { apagaria: n.apagaria } : {}),
      ...(n.comentario ? { comentario: n.comentario } : {}),
      ...(n.reescrita ? { reescrita: n.reescrita } : {}),
    });
  });
  return out;
}

/** Tira os itens opcionais que vieram vazios (a rubrica gravada não guarda `undefined`). */
function semIndefinidos(rubrica: Record<string, number | undefined>): RubricaGravada {
  return Object.fromEntries(Object.entries(rubrica).filter(([, v]) => typeof v === "number")) as RubricaGravada;
}

export interface ResultadoDaCritica {
  rows: Letter[];
  aplicadas: Letter[];
  rejeitadas: RejeicaoDeCritica[];
}

/**
 * Grava as notas nas cartas do lote. Aceita o id inteiro ou o começo dele (8+
 * caracteres) quando casa com uma só carta. Carta aprovada ou enviada não leva
 * crítica: a decisão do Luigi já foi tomada sobre aquele texto.
 */
export function aplicarCriticas(
  letters: readonly Letter[],
  arquivo: Pick<ArquivoDeCriticaLido, "lote" | "por" | "notas">,
  now: Date,
  /** Pesos da rubrica (ajustes da MIRA). Ausente = média simples. */
  regras?: Pick<RegrasEfetivas, "pesosRubrica">,
): ResultadoDaCritica {
  const rows = [...letters];
  const out: ResultadoDaCritica = { rows, aplicadas: [], rejeitadas: [] };
  for (const n of arquivo.notas) {
    const achadas = rows
      .map((l, i) => ({ l, i }))
      .filter(({ l }) => l.lote === arquivo.lote && (l.id === n.letterId || l.id.startsWith(n.letterId)));
    if (achadas.length !== 1) {
      out.rejeitadas.push({
        indice: n.indice,
        letterId: n.letterId,
        erro:
          achadas.length === 0
            ? `carta não existe no lote ${arquivo.lote}`
            : `o começo de id casa com ${achadas.length} cartas: passe o id inteiro`,
      });
      continue;
    }
    const { l: letter, i } = achadas[0] as { l: Letter; i: number };
    if (letter.status === "aprovada" || letter.status === "enviada") {
      out.rejeitadas.push({
        indice: n.indice,
        letterId: n.letterId,
        erro: `carta já ${letter.status}: crítica ignorada`,
      });
      continue;
    }
    const idsDaCarta = new Set(letter.toques.map((t) => t.id));
    const fora = (n.reescrita ?? []).find((t) => !idsDaCarta.has(t.id));
    if (fora) {
      out.rejeitadas.push({ indice: n.indice, letterId: n.letterId, erro: `a carta não tem o toque ${fora.id}` });
      continue;
    }
    const critica: LetterCritica = {
      nota: notaDaRubrica(n.rubrica, regras?.pesosRubrica),
      rubrica: n.rubrica,
      ...(n.apagaria ? { apagaria: n.apagaria } : {}),
      ...(n.comentario ? { comentario: n.comentario } : {}),
      ...(n.reescrita ? { reescrita: n.reescrita } : {}),
      textoHash: hashDoTexto(letter),
      por: arquivo.por,
      em: now.toISOString(),
    };
    const atualizada: Letter = { ...letter, critica };
    rows[i] = atualizada;
    out.aplicadas.push(atualizada);
  }
  return out;
}
