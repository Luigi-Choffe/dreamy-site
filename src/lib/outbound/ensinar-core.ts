import { z } from "zod";
import { AVALIADOR_PADRAO, AVALIADOR_RE, type Letter } from "./types";

/**
 * ENSINAR OS AGENTES (docs/AQUARIO-INTERATIVO.md, etapa 5). Módulo PURO.
 *
 * Um ensinamento é uma frase marcada como boa, ruim ou regra ("nunca diga X")
 * por um AVALIADOR (o mesmo nome da calibragem: luigi, alicia). Não substitui a
 * calibragem: alimenta a mesma base, com o mesmo avaliador, e o `aprender`
 * mostra os dois lado a lado. Desfazer = desativar (nada some do histórico).
 *
 * Efeito real (só os ATIVOS, mais recentes primeiro, com limite):
 * - exemplos no prompt da API e nas instruções da fila de redação (NIX);
 * - exemplos nas instruções da crítica (MIRA);
 * - "regra" vira aviso leve no revisor (nunca reprova; provisório);
 * - seção "Ensinado pelo console" no relatório do `aprender`.
 * PII: o texto passa por `redigirTextoEnsinado` antes de gravar.
 */

export type AgenteEnsinavel = "verbo" | "mira";
export const AGENTES_ENSINAVEIS: readonly AgenteEnsinavel[] = ["verbo", "mira"];
export type TipoDeEnsinamento = "boa" | "ruim" | "regra";
export const TIPOS_DE_ENSINAMENTO: readonly TipoDeEnsinamento[] = ["boa", "ruim", "regra"];

export const MAX_TEXTO = 300;
export const MAX_MOTIVO = 160;

export type OrigemDoEnsinamento =
  | { tipo: "carta"; letterId: string; toque?: string }
  | { tipo: "resposta"; inboxId: string }
  | { tipo: "chat" }
  | { tipo: "digitado" };

export interface Ensinamento {
  id: string;
  em: string;
  /** Avaliador (AVALIADOR_RE): luigi, alicia. */
  por: string;
  agente: AgenteEnsinavel;
  tipo: TipoDeEnsinamento;
  texto: string;
  motivo?: string;
  origem: OrigemDoEnsinamento;
  ativo: boolean;
  desativadoEm?: string;
  /** E-mail da sessão que desativou. */
  desativadoPor?: string;
}

/** E-mail, telefone e link viram marcadores; espaços colapsados; até `max` caracteres. */
export function redigirTextoEnsinado(texto: string, max = MAX_TEXTO): string {
  const limpo = texto
    .replace(/\S+@\S+/g, "[contato]")
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, "[link]")
    .replace(/\+?\(?\d{2,3}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}\b/g, "[telefone]")
    .replace(/\s+/g, " ")
    .trim();
  return limpo.length <= max ? limpo : `${limpo.slice(0, max - 1).trimEnd()}…`;
}

const origemSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("carta"), letterId: z.string().min(1).max(80), toque: z.string().max(4).optional() }),
  z.object({ tipo: z.literal("resposta"), inboxId: z.string().min(1).max(80) }),
  z.object({ tipo: z.literal("chat") }),
  z.object({ tipo: z.literal("digitado") }),
]);

export const entradaSchema = z.object({
  por: z.string().regex(AVALIADOR_RE, "avaliador: só letras minúsculas, como alicia").default(AVALIADOR_PADRAO),
  agente: z.enum(AGENTES_ENSINAVEIS as [AgenteEnsinavel, ...AgenteEnsinavel[]]),
  tipo: z.enum(TIPOS_DE_ENSINAMENTO as [TipoDeEnsinamento, ...TipoDeEnsinamento[]]),
  texto: z.string().trim().min(3, "escreva a frase (pelo menos 3 caracteres)"),
  motivo: z.string().trim().max(MAX_MOTIVO).optional(),
  origem: origemSchema.default({ tipo: "digitado" }),
});

export type EntradaDeEnsinamento = z.input<typeof entradaSchema>;

function chave(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Grava um ensinamento. Idempotente: a mesma frase (normalizada), do mesmo
 * avaliador, para o mesmo agente e do mesmo tipo, ainda ativa, não duplica
 * (o Calibrador e o painel podem mandar a mesma marca).
 */
export function ensinar(
  lista: readonly Ensinamento[],
  entrada: EntradaDeEnsinamento,
  agora: Date,
  novoId: () => string,
): { lista: Ensinamento[]; ensinamento: Ensinamento; duplicado: boolean } {
  const lida = entradaSchema.safeParse(entrada);
  if (!lida.success) throw new Error(lida.error.issues[0]?.message ?? "Ensinamento fora do formato.");
  const e = lida.data;
  const texto = redigirTextoEnsinado(e.texto);
  const igual = lista.find(
    (x) => x.ativo && x.agente === e.agente && x.por === e.por && x.tipo === e.tipo && chave(x.texto) === chave(texto),
  );
  if (igual) return { lista: [...lista], ensinamento: igual, duplicado: true };
  const novo: Ensinamento = {
    id: novoId(),
    em: agora.toISOString(),
    por: e.por,
    agente: e.agente,
    tipo: e.tipo,
    texto,
    ...(e.motivo ? { motivo: redigirTextoEnsinado(e.motivo, MAX_MOTIVO) } : {}),
    origem: e.origem,
    ativo: true,
  };
  return { lista: [...lista, novo], ensinamento: novo, duplicado: false };
}

/** Desfazer = desativar (o histórico fica). */
export function desativar(lista: readonly Ensinamento[], id: string, quem: string, agora: Date): Ensinamento[] {
  const alvo = lista.find((x) => x.id === id);
  if (!alvo) throw new Error("Ensinamento não encontrado.");
  if (!alvo.ativo) return [...lista];
  return lista.map((x) =>
    x.id === id ? { ...x, ativo: false, desativadoEm: agora.toISOString(), desativadoPor: quem } : x,
  );
}

function ativosDe(lista: readonly Ensinamento[], agentes: readonly AgenteEnsinavel[]): Ensinamento[] {
  return lista.filter((x) => x.ativo && agentes.includes(x.agente)).sort((a, b) => b.em.localeCompare(a.em));
}

const rotulo = (por: string) => por.charAt(0).toUpperCase() + por.slice(1);

/**
 * Linhas de exemplos para o prompt e para as instruções da fila/crítica, mais
 * recentes primeiro e no máximo `limite`. Vazio sem ensinamento (o texto
 * padrão não muda).
 */
export function exemplosParaPrompt(
  lista: readonly Ensinamento[],
  agentes: readonly AgenteEnsinavel[],
  limite = 8,
): string[] {
  const ativos = ativosDe(lista, agentes).slice(0, limite);
  if (ativos.length === 0) return [];
  const linha = (x: Ensinamento) => {
    const quem = rotulo(x.por);
    const motivo = x.motivo ? ` (${x.motivo})` : "";
    if (x.tipo === "boa") return `Diga assim (${quem}): "${x.texto}"${motivo}`;
    if (x.tipo === "ruim") return `Nunca assim (${quem}): "${x.texto}"${motivo}`;
    return `Regra (${quem}): ${x.texto}${motivo}`;
  };
  return [
    "Exemplos ensinados no console (provisórios até a calibragem final; mais recentes primeiro):",
    ...ativos.map(linha),
  ];
}

/* ─── Regras no revisor (aviso leve) ──────────────────────────────────────── */

export interface RegraEnsinada {
  /** O trecho que a carta não deve ter, já normalizado para busca. */
  trecho: string;
  /** Como aparece no aviso. */
  texto: string;
  por: string;
}

/**
 * Da regra "nunca diga X" (ou entre aspas) sai o trecho X; regra sem padrão
 * reconhecível não vira verificação (só exemplo no prompt).
 */
export function regrasParaRevisor(lista: readonly Ensinamento[]): RegraEnsinada[] {
  const out: RegraEnsinada[] = [];
  for (const x of ativosDe(lista, ["verbo"])) {
    if (x.tipo !== "regra") continue;
    const aspas = /["“”']([^"“”']{3,80})["“”']/.exec(x.texto);
    const nunca = /\bnunca (?:diga|use|escreva|fale|coloque)\s+(.{3,80}?)\.?$/i.exec(x.texto);
    const trecho = aspas?.[1] ?? nunca?.[1];
    if (!trecho) continue;
    const k = chave(trecho);
    if (k.length >= 3) out.push({ trecho: k, texto: trecho.trim(), por: x.por });
  }
  return out;
}

/** Avisos da carta frente às regras ensinadas ("tN aviso ensinado (provisório): ..."). Nunca reprova. */
export function avisosDasRegras(
  toques: ReadonlyArray<{ id: string; assunto: string; corpo: string }>,
  regras: readonly RegraEnsinada[],
): string[] {
  const out: string[] = [];
  for (const t of toques) {
    const texto = ` ${chave(`${t.assunto} ${t.corpo}`)} `;
    for (const r of regras) {
      if (texto.includes(` ${r.trecho} `)) {
        out.push(`${t.id} aviso ensinado (provisório): usa "${r.texto}", que ${rotulo(r.por)} ensinou a evitar`);
      }
    }
  }
  return out;
}

/* ─── Painel ──────────────────────────────────────────────────────────────── */

/** Ensinamentos ativos do agente gravados depois da carta mais nova do último lote real. */
export function novosDesdeUltimoLote(
  lista: readonly Ensinamento[],
  letters: readonly Pick<Letter, "lote" | "createdAt" | "simulada">[],
  agente: AgenteEnsinavel,
): number {
  let mais = "";
  for (const l of letters) if (l.simulada !== true && l.createdAt > mais) mais = l.createdAt;
  return lista.filter((x) => x.ativo && x.agente === agente && x.em > mais).length;
}

/** Frases já marcadas no Calibrador (escolhas por pares), por avaliador: a calibragem é a fonte; o painel só reflete. */
export function marcasDoCalibrador(letters: readonly Pick<Letter, "escolhasPar">[]): {
  boas: number;
  ruins: number;
  porAvaliador: Record<string, number>;
} {
  let boas = 0;
  let ruins = 0;
  const porAvaliador: Record<string, number> = {};
  for (const l of letters) {
    for (const [avaliador, escolha] of Object.entries(l.escolhasPar ?? {})) {
      for (const f of escolha.frases ?? []) {
        if (f.marca === "boa") boas += 1;
        else ruins += 1;
        porAvaliador[avaliador] = (porAvaliador[avaliador] ?? 0) + 1;
      }
    }
  }
  return { boas, ruins, porAvaliador };
}

/* ─── MIRA x avaliadores ──────────────────────────────────────────────────── */

export interface Discordancia {
  letterId: string;
  lote: string;
  avaliador: string;
  notaMira: number;
  /** "aprovou" (enviaria, venceu o par) ou "rejeitou" (não enviaria, perdeu, nenhuma serve). */
  avaliacao: "aprovou" | "rejeitou";
  /** Quanto a nota da MIRA está do lado errado do corte (maior = discordância mais forte). */
  distancia: number;
}

export interface ConcordanciaDaMira {
  /** Cartas com nota da MIRA E avaliação humana (uma por avaliador). */
  n: number;
  concordam: number;
  /** 0 a 1; undefined sem dado. */
  taxa?: number;
  porAvaliador: Record<string, { n: number; concordam: number }>;
  /** As 3 maiores discordâncias. */
  maiores: Discordancia[];
}

type CartaComparavel = Pick<Letter, "id" | "lote" | "critica" | "avaliacao" | "avaliacoes" | "escolhasPar">;

/**
 * Onde a MIRA discorda de quem calibra: para cada carta com nota da MIRA e
 * veredito (carta única) ou escolha no par, a MIRA "aprova" com nota igual ou
 * acima do corte; a pessoa aprova com "enviaria" ou com o par vencido.
 */
export function concordanciaDaMira(letters: readonly CartaComparavel[], corte: number): ConcordanciaDaMira {
  const out: ConcordanciaDaMira = { n: 0, concordam: 0, porAvaliador: {}, maiores: [] };
  const discordancias: Discordancia[] = [];
  for (const l of letters) {
    if (!l.critica) continue;
    const avaliacoes: Record<string, "aprovou" | "rejeitou"> = {};
    const vereditos = { ...(l.avaliacoes ?? {}) };
    if (l.avaliacao && !vereditos[AVALIADOR_PADRAO]) vereditos[AVALIADOR_PADRAO] = l.avaliacao;
    for (const [quem, a] of Object.entries(vereditos)) {
      avaliacoes[quem] = a.veredito === "enviaria" ? "aprovou" : "rejeitou";
    }
    for (const [quem, e] of Object.entries(l.escolhasPar ?? {})) {
      if (avaliacoes[quem]) continue;
      avaliacoes[quem] = e.resultado === "venceu" ? "aprovou" : "rejeitou";
    }
    const miraAprova = l.critica.nota >= corte;
    for (const [quem, avaliacao] of Object.entries(avaliacoes)) {
      const concorda = (avaliacao === "aprovou") === miraAprova;
      out.n += 1;
      const p = (out.porAvaliador[quem] ??= { n: 0, concordam: 0 });
      p.n += 1;
      if (concorda) {
        out.concordam += 1;
        p.concordam += 1;
      } else {
        discordancias.push({
          letterId: l.id,
          lote: l.lote,
          avaliador: quem,
          notaMira: l.critica.nota,
          avaliacao,
          distancia: Math.abs(l.critica.nota - corte) + (miraAprova ? 0.5 : 0),
        });
      }
    }
  }
  if (out.n > 0) out.taxa = out.concordam / out.n;
  out.maiores = discordancias.sort((a, b) => b.distancia - a.distancia).slice(0, 3);
  return out;
}

/** O lote que mais rende comparação: o de calibragem com mais cartas avaliadas e ainda sem nota da MIRA. */
export function loteParaCriticar(
  letters: readonly Pick<Letter, "lote" | "critica" | "avaliacao" | "avaliacoes" | "escolhasPar">[],
): string | undefined {
  const porLote = new Map<string, number>();
  for (const l of letters) {
    if (l.critica) continue;
    const avaliada =
      Boolean(l.avaliacao) || Object.keys(l.avaliacoes ?? {}).length > 0 || Object.keys(l.escolhasPar ?? {}).length > 0;
    if (avaliada) porLote.set(l.lote, (porLote.get(l.lote) ?? 0) + 1);
  }
  return [...porLote.entries()].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0];
}

/* ─── aprender: seção "Ensinado pelo console" ─────────────────────────────── */

/** Texto do relatório do `aprender`, separado por avaliador (só ativos). Vazio sem ensinamento. */
export function secaoEnsinadoPeloConsole(lista: readonly Ensinamento[], avaliador?: string): string {
  const ativos = lista.filter((x) => x.ativo && (!avaliador || x.por === avaliador));
  if (ativos.length === 0) return "";
  const porAvaliador = new Map<string, Ensinamento[]>();
  for (const x of [...ativos].sort((a, b) => b.em.localeCompare(a.em))) {
    const grupo = porAvaliador.get(x.por) ?? [];
    grupo.push(x);
    porAvaliador.set(x.por, grupo);
  }
  const nomeDoTipo: Record<TipoDeEnsinamento, string> = { boa: "boa", ruim: "ruim", regra: "regra" };
  const linhas = ["", "Ensinado pelo console (provisório até a calibragem final):"];
  for (const [quem, itens] of porAvaliador) {
    linhas.push(`  ${rotulo(quem)} (${itens.length}):`);
    for (const x of itens) {
      linhas.push(
        `    [${nomeDoTipo[x.tipo]}, ${x.agente === "verbo" ? "NIX" : "MIRA"}] ${x.texto}${x.motivo ? ` (${x.motivo})` : ""}`,
      );
    }
  }
  return linhas.join("\n");
}
