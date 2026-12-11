import { z } from "zod";
import { lintEmail, type LintIssue } from "./render";
import type { Letter } from "./types";

/**
 * Mensagem da carta para o LinkedIn (pedido do Luigi, 2026-12-11): cada carta
 * única ganha uma mensagem curta e personalizada, na mesma voz e com o mesmo
 * gatilho do t1, que o Luigi envia À MÃO pelo Hoje (abrir perfil, colar, marcar
 * feito). Nada aqui automatiza o LinkedIn.
 *
 * O campo `Letter.linkedin` fica FORA do texto aprovado: nenhum hash de
 * aprovação, crítica ou revisão o lê, então gravá-lo numa carta aprovada ou já
 * enviada não invalida nada. PURO: sem rede, sem store.
 */

/** Limite da nota do convite do LinkedIn (o campo corta em 200). */
export const LIMITE_LINKEDIN = 200;

/** Pedido do Luigi (2026-12-11): a mesma frase vai no prompt da API (carta.ts) e na fila de redação (lote-core.ts). */
export const INSTRUCAO_LINKEDIN = `mensagem para o LinkedIn, até ${LIMITE_LINKEDIN} caracteres, mesma voz e mesmo gatilho do t1, diz que mandou um e-mail, sem repetir o e-mail inteiro. Sem link, sem travessão, sem emoji.`;

const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|br|io|net|org|app|dev)\b)/i;
const EMOJI_RE = /\p{Extended_Pictographic}/u;
const MENCIONA_EMAIL_RE = /\be-?mails?\b/i;

/**
 * Lint da mensagem do LinkedIn: as regras de texto do e-mail (termos vetados,
 * marketing, frase-carimbo, travessão, número sem fonte, exclamações) mais as
 * próprias do canal. Tamanho do e-mail e regras de assunto não se aplicam.
 */
export function lintLinkedin(texto: string): LintIssue[] {
  const t = texto.trim();
  if (t === "") return [{ level: "error", rule: "linkedin-vazio", detail: "mensagem vazia" }];
  const issues = lintEmail("", t).filter((i) => i.rule !== "tamanho" && i.rule !== "assunto");
  if (t.length > LIMITE_LINKEDIN) {
    issues.push({
      level: "error",
      rule: "linkedin-tamanho",
      detail: `${t.length} caracteres (máx. ${LIMITE_LINKEDIN}, o limite da nota do convite)`,
    });
  }
  if (LINK_RE.test(t)) issues.push({ level: "error", rule: "linkedin-link", detail: "sem link na mensagem" });
  if (EMOJI_RE.test(t)) issues.push({ level: "error", rule: "linkedin-emoji", detail: "sem emoji na mensagem" });
  if (!MENCIONA_EMAIL_RE.test(t)) {
    issues.push({
      level: "warn",
      rule: "linkedin-gatilho",
      detail: 'não diz que mandou um e-mail (ex.: "te mandei um e-mail sobre...")',
    });
  }
  return issues;
}

/** Só os erros, já como frase (o que reprova no revisor e rejeita na CLI). */
export function errosDoLinkedin(texto: string): string[] {
  return lintLinkedin(texto)
    .filter((i) => i.level === "error")
    .map((i) => `${i.rule}: ${i.detail}`);
}

/* ─── Arquivo da CLI `pnpm outbound:cartas linkedin` ───────────────────────── */

const itemSchema = z.object(
  {
    contactId: z.string({ error: "contactId obrigatório" }).trim().min(1, "contactId vazio"),
    linkedin: z.string({ error: "linkedin obrigatório (texto da mensagem)" }),
    /** Opcional: desempata quando o contato tem mais de uma carta no lote. */
    letterId: z.string().trim().min(1).optional(),
  },
  { error: 'cada item é { "contactId", "linkedin" }' },
);

const arquivoSchema = z.object(
  {
    lote: z.string().trim().min(1).optional(),
    mensagens: z.array(z.unknown(), { error: 'lista "mensagens" obrigatória' }).min(1, "nenhuma mensagem no arquivo"),
  },
  { error: 'o arquivo precisa ser um objeto { "mensagens": [...] }' },
);

export interface MensagemDeLinkedin {
  indice: number;
  contactId: string;
  linkedin: string;
  letterId?: string;
}

export interface RejeicaoDeLinkedin {
  indice: number;
  contactId?: string;
  erro: string;
}

export interface ArquivoDeLinkedin {
  lote?: string;
  mensagens: MensagemDeLinkedin[];
  rejeitadas: RejeicaoDeLinkedin[];
}

/** Lê o JSON; item malformado vai para `rejeitadas` sem derrubar os outros. */
export function lerArquivoDeLinkedin(json: unknown): ArquivoDeLinkedin {
  const arquivo = arquivoSchema.safeParse(json);
  if (!arquivo.success) {
    const detalhe = arquivo.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join(".") || "raiz"}: ${i.message}`)
      .join("; ");
    throw new Error(`Arquivo fora do formato (${detalhe}). Esperado: { "mensagens": [{ "contactId", "linkedin" }] }.`);
  }
  const mensagens: MensagemDeLinkedin[] = [];
  const rejeitadas: RejeicaoDeLinkedin[] = [];
  const vistos = new Set<string>();
  arquivo.data.mensagens.forEach((item, indice) => {
    const cru = (item as { contactId?: unknown } | null)?.contactId;
    const contactId = typeof cru === "string" ? cru : undefined;
    const parsed = itemSchema.safeParse(item);
    if (!parsed.success) {
      rejeitadas.push({ indice, contactId, erro: parsed.error.issues[0]?.message ?? "item inválido" });
      return;
    }
    const chave = `${parsed.data.contactId}|${parsed.data.letterId ?? ""}`;
    if (vistos.has(chave)) {
      rejeitadas.push({ indice, contactId, erro: "contato repetido no arquivo" });
      return;
    }
    vistos.add(chave);
    mensagens.push({
      indice,
      contactId: parsed.data.contactId,
      linkedin: parsed.data.linkedin.trim().replace(/\s+/g, " "),
      ...(parsed.data.letterId ? { letterId: parsed.data.letterId } : {}),
    });
  });
  return { ...(arquivo.data.lote ? { lote: arquivo.data.lote } : {}), mensagens, rejeitadas };
}

export interface MensagemAplicada {
  indice: number;
  letter: Letter;
  linkedin: string;
  /** A mensagem que a carta tinha antes (substituída). */
  anterior?: string;
  avisos: string[];
}

export interface ResultadoDoLinkedin {
  /** A coleção inteira, pronta para `saveLetters`. */
  rows: Letter[];
  aplicadas: MensagemAplicada[];
  rejeitadas: RejeicaoDeLinkedin[];
}

/**
 * Grava a mensagem nas cartas do lote. Só o campo `linkedin` muda: status,
 * aprovação, notas e toques ficam como estão (vale para carta aprovada e
 * enviada). Rejeita: contato sem carta no lote, mais de uma carta possível sem
 * `letterId`, carta simulada e mensagem que não passa no lint.
 */
export function aplicarMensagensLinkedin(
  letters: readonly Letter[],
  lote: string,
  mensagens: readonly MensagemDeLinkedin[],
): ResultadoDoLinkedin {
  const rows = letters.map((l) => l);
  const aplicadas: MensagemAplicada[] = [];
  const rejeitadas: RejeicaoDeLinkedin[] = [];
  for (const m of mensagens) {
    const doContato = rows.filter(
      (l) =>
        l.lote === lote &&
        l.contactId === m.contactId &&
        (m.letterId ? l.id === m.letterId || l.id.startsWith(m.letterId) : l.status !== "reprovada"),
    );
    if (doContato.length === 0) {
      rejeitadas.push({
        indice: m.indice,
        contactId: m.contactId,
        erro: m.letterId
          ? `carta ${m.letterId} não existe no lote ${lote} para este contato`
          : `contato sem carta (fora de reprovada) no lote ${lote}`,
      });
      continue;
    }
    if (doContato.length > 1) {
      rejeitadas.push({
        indice: m.indice,
        contactId: m.contactId,
        erro: `contato tem ${doContato.length} cartas no lote: informe "letterId" no item (${doContato.map((l) => l.id.slice(0, 8)).join(", ")})`,
      });
      continue;
    }
    const alvo = doContato[0] as Letter;
    if (alvo.simulada === true) {
      rejeitadas.push({
        indice: m.indice,
        contactId: m.contactId,
        erro: "carta simulada (calibragem) nunca vai ao lead",
      });
      continue;
    }
    const erros = errosDoLinkedin(m.linkedin);
    if (erros.length > 0) {
      rejeitadas.push({ indice: m.indice, contactId: m.contactId, erro: erros.join("; ") });
      continue;
    }
    const avisos = lintLinkedin(m.linkedin)
      .filter((i) => i.level === "warn")
      .map((i) => `${i.rule}: ${i.detail}`);
    const i = rows.indexOf(alvo);
    const nova: Letter = { ...alvo, linkedin: m.linkedin };
    rows[i] = nova;
    aplicadas.push({
      indice: m.indice,
      letter: nova,
      linkedin: m.linkedin,
      ...(alvo.linkedin && alvo.linkedin !== m.linkedin ? { anterior: alvo.linkedin } : {}),
      avisos,
    });
  }
  return { rows, aplicadas, rejeitadas };
}
