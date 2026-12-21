import { z } from "zod";
import { comLapide, semLapide } from "./calibragem-lapides";
import {
  AVALIADOR_PADRAO,
  AVALIADOR_RE,
  LETTER_ATRIBUTOS,
  MOTIVOS_AVALIACAO,
  TOQUES_SEGUINTES,
  type Contact,
  type Letter,
  type LetterAvaliacao,
  type LetterToque,
  type LetterToqueId,
  type LetterToqueSeguinte,
  type LetterVeredito,
  type LetterVereditosDosToques,
  type LetterVersoesDosToques,
} from "./types";

/**
 * Calibragem ("o Tinder das cartas", PRD-PROSPECT §12): o Luigi dá nota a cartas
 * simuladas, uma por vez, e as notas viram preferência por atributo, ranking de
 * motivos e exemplos para o guia de voz.
 *
 * Módulo PURO e sem dependência de Node: roda igual na CLI, no servidor e no
 * navegador (a tela final do Calibrador recalcula a leitura no cliente, sem
 * esperar o banco). Nada aqui lê store, rede ou relógio.
 *
 * Com cerca de 50 notas isto é destilação de gosto, não estatística: por isso
 * toda taxa sai suavizada, com faixa, e valor com poucas notas é "sinal fraco".
 */

/** Abaixo disto a taxa de um valor é "sinal fraco": serve de pista, não de regra. */
export const MIN_AVALIACOES_SINAL = 5;
/** Faixa de credibilidade usada em toda taxa (90%). */
export const CONFIANCA = 0.9;
/** Diferença de taxa que já conta como tendência quando as faixas ainda se cruzam. */
export const DIFERENCA_DE_TENDENCIA = 0.25;

const LIMITE_COMENTARIO = 2000;
const LIMITE_ASSUNTO = 300;
const LIMITE_CORPO = 8000;
/** Teto do corpo reescrito de um toque seguinte (o guia pede no máximo 100 palavras). */
export const LIMITE_CORPO_DO_TOQUE = 3000;

/** O mínimo de uma carta que a calibragem precisa (a tela manda só isto ao navegador). */
export type CartaCalibravel = Pick<
  Letter,
  "id" | "lote" | "contactId" | "estrategia" | "toques" | "status" | "atributos" | "avaliacao"
> &
  Partial<Pick<Letter, "simulada" | "notaFinal" | "createdAt" | "avaliacoes">>;

/* ─── Avaliadores ─────────────────────────────────────────────────────────── */

/**
 * Nome do avaliador vindo de fora (URL, CLI, formulário). Vazio vale o Luigi.
 * Só letras minúsculas: o nome vira chave no banco e parâmetro de URL.
 */
export function validarAvaliador(raw: unknown): string {
  if (raw === undefined || raw === null) return AVALIADOR_PADRAO;
  if (typeof raw !== "string") throw new Error("Avaliador fora do formato: use só letras minúsculas, como alicia.");
  const nome = raw.trim();
  if (nome === "") return AVALIADOR_PADRAO;
  if (!AVALIADOR_RE.test(nome)) {
    throw new Error(
      `Avaliador "${nome.slice(0, 30)}" inválido: use de 2 a 20 letras minúsculas, sem acento nem espaço (ex.: alicia).`,
    );
  }
  return nome;
}

/** "alicia" vira "Alicia", para a tela. */
export function rotuloAvaliador(avaliador: string): string {
  return avaliador.charAt(0).toUpperCase() + avaliador.slice(1);
}

/**
 * Todas as notas da carta, por avaliador. Migra na leitura: carta antiga só tem
 * `avaliacao`, que é a do Luigi. Se as duas existirem, vale `avaliacoes`.
 */
export function avaliacoesDe(
  letter: Partial<Pick<Letter, "avaliacao" | "avaliacoes">>,
): Record<string, LetterAvaliacao> {
  const out: Record<string, LetterAvaliacao> = { ...(letter.avaliacoes ?? {}) };
  if (letter.avaliacao && !out[AVALIADOR_PADRAO]) out[AVALIADOR_PADRAO] = letter.avaliacao;
  return out;
}

export function avaliacaoDe(
  letter: Partial<Pick<Letter, "avaliacao" | "avaliacoes">>,
  avaliador: string = AVALIADOR_PADRAO,
): LetterAvaliacao | undefined {
  return avaliacoesDe(letter)[avaliador];
}

/**
 * As cartas como um avaliador as vê: `avaliacao` passa a ser a nota DELE. Assim
 * resumo, preferências e a tela funcionam por pessoa sem mudar de forma.
 */
export function comoAvaliador<T extends CartaCalibravel>(letters: readonly T[], avaliador: string): T[] {
  return letters.map((l) => {
    const { avaliacao: _dele, ...resto } = l;
    const nota = avaliacaoDe(l, avaliador);
    return (nota ? { ...resto, avaliacao: nota } : resto) as T;
  });
}

/** Quem já avaliou alguma das cartas, em ordem alfabética. */
export function avaliadoresDe(letters: ReadonlyArray<Partial<Pick<Letter, "avaliacao" | "avaliacoes">>>): string[] {
  const nomes = new Set<string>();
  for (const l of letters) for (const nome of Object.keys(avaliacoesDe(l))) nomes.add(nome);
  return [...nomes].sort();
}

/* ─── Rótulos ─────────────────────────────────────────────────────────────── */

const ROTULO_ATRIBUTO: Record<string, string> = {
  abertura: "Abertura",
  tamanho: "Tamanho",
  oferta: "Oferta",
  pedido: "Pedido",
  tom: "Tom",
  prova: "Prova",
  apresentacao: "Apresentação",
  estrategia: "Estratégia",
};

const ROTULO_VALOR: Record<string, Record<string, string>> = {
  abertura: { observacao: "observação", hipotese: "hipótese", recado: "recado", pergunta: "pergunta", prova: "prova" },
  tamanho: { curto: "curto", medio: "médio" },
  oferta: { sistema: "sistema", "agente-ia": "agente de IA", "nova-receita": "nova receita" },
  pedido: {
    "dois-dias": "dois dias",
    "pergunta-aberta": "pergunta aberta",
    "posso-mandar": "posso mandar?",
    interesse: "interesse",
  },
  tom: { direto: "direto", caloroso: "caloroso", tecnico: "técnico" },
  prova: { sem: "sem prova", "case-galpao": "case do galpão" },
  apresentacao: { com: "com apresentação", sem: "sem apresentação" },
};

export function rotuloAtributo(atributo: string): string {
  return ROTULO_ATRIBUTO[atributo] ?? atributo;
}

export function rotuloValor(atributo: string, valor: string): string {
  return ROTULO_VALOR[atributo]?.[valor] ?? valor;
}

export function rotuloMotivo(id: string): string {
  for (const lista of Object.values(MOTIVOS_AVALIACAO)) {
    const achado = lista.find((m) => m.id === id);
    if (achado) return achado.rotulo;
  }
  return id;
}

/** O rótulo do motivo para o meio de uma frase: só a inicial desce ("parece IA", não "parece ia"). */
export function motivoEmFrase(id: string): string {
  const rotulo = rotuloMotivo(id);
  return rotulo.charAt(0).toLowerCase() + rotulo.slice(1);
}

/* ─── Texto ───────────────────────────────────────────────────────────────── */

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "");
}

function chave(s: string): string {
  return semAcento(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function contarPalavras(s: string): number {
  const limpo = s.trim();
  return limpo === "" ? 0 : limpo.split(/\s+/).length;
}

/** Frases de um texto: quebra em linha e depois de ponto, interrogação ou exclamação. */
export function frasesDoTexto(texto: string): string[] {
  return texto
    .split(/\n+/)
    .flatMap((linha) => linha.split(/(?<=[.!?…])\s+/))
    .map((f) => f.trim())
    .filter((f) => f !== "");
}

/* ─── Taxa com faixa ──────────────────────────────────────────────────────── */

export interface Estimativa {
  avaliadas: number;
  aprovadas: number;
  /** Taxa suavizada (Laplace): (aprovadas + 1) / (avaliadas + 2). Sem nota nenhuma dá 0,5. */
  taxa: number;
  /** Faixa de credibilidade de 90% da mesma conta (prior uniforme). */
  min: number;
  max: number;
  /** Menos de MIN_AVALIACOES_SINAL notas: pista, não regra. */
  sinalFraco: boolean;
}

/** Laplace: quem tem 1 de 1 não vira 100%, e quem tem 0 de 1 não vira 0%. */
export function taxaSuavizada(aprovadas: number, avaliadas: number): number {
  return (aprovadas + 1) / (avaliadas + 2);
}

function logFatoriais(n: number): number[] {
  const out = [0];
  for (let i = 1; i <= n; i += 1) out.push((out[i - 1] ?? 0) + Math.log(i));
  return out;
}

/**
 * P(taxa <= x) depois de ver `aprovadas` em `avaliadas`, partindo de "não sei nada"
 * (Beta(aprovadas + 1, reprovadas + 1)). Com parâmetros inteiros a conta é exata:
 * é a cauda de uma binomial, sem função especial nenhuma.
 */
function acumulada(x: number, aprovadas: number, avaliadas: number, lf: number[]): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const total = avaliadas + 1;
  const lx = Math.log(x);
  const l1x = Math.log(1 - x);
  let soma = 0;
  for (let j = aprovadas + 1; j <= total; j += 1) {
    const logC = (lf[total] ?? 0) - (lf[j] ?? 0) - (lf[total - j] ?? 0);
    soma += Math.exp(logC + j * lx + (total - j) * l1x);
  }
  return Math.min(1, soma);
}

function quantil(p: number, aprovadas: number, avaliadas: number, lf: number[]): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 48; i += 1) {
    const meio = (lo + hi) / 2;
    if (acumulada(meio, aprovadas, avaliadas, lf) < p) lo = meio;
    else hi = meio;
  }
  return (lo + hi) / 2;
}

/** Faixa em que a taxa verdadeira está com `confianca` de chance, dado o que foi visto. */
export function faixaDeCredibilidade(
  aprovadas: number,
  avaliadas: number,
  confianca: number = CONFIANCA,
): { min: number; max: number } {
  const lf = logFatoriais(avaliadas + 1);
  const cauda = (1 - confianca) / 2;
  return {
    min: quantil(cauda, aprovadas, avaliadas, lf),
    max: quantil(1 - cauda, aprovadas, avaliadas, lf),
  };
}

export function estimar(aprovadas: number, avaliadas: number): Estimativa {
  const { min, max } = faixaDeCredibilidade(aprovadas, avaliadas);
  return {
    avaliadas,
    aprovadas,
    taxa: taxaSuavizada(aprovadas, avaliadas),
    min,
    max,
    sinalFraco: avaliadas < MIN_AVALIACOES_SINAL,
  };
}

/* ─── Ordem do baralho ────────────────────────────────────────────────────── */

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Ordem em que as cartas aparecem: embaralhada, mas sempre a mesma para o mesmo
 * lote (recarregar a página não muda a fila), e sem duas cartas seguidas do mesmo
 * lead quando dá para evitar. Ver três versões da mesma pessoa em sequência vira
 * comparação entre elas, e a nota deixa de ser sobre a carta.
 */
export function ordemDeCalibragem<T extends Pick<Letter, "id" | "contactId">>(
  letters: readonly T[],
  avaliador?: string,
): T[] {
  // Com o avaliador, o sorteio é DELE: antes os dois viam as cartas na mesma ordem, e o cansaço do fim do
  // lote caía sempre sobre as mesmas cartas. A ordem de cada um continua a mesma entre aberturas.
  const sorte = (id: string) => hash(avaliador ? `${avaliador}:${id}` : id);
  const embaralhadas = [...letters].sort((a, b) => sorte(a.id) - sorte(b.id) || a.id.localeCompare(b.id));
  const porLead = new Map<string, T[]>();
  for (const l of embaralhadas) porLead.set(l.contactId, [...(porLead.get(l.contactId) ?? []), l]);
  const posicao = new Map(embaralhadas.map((l, i) => [l.id, i]));
  const out: T[] = [];
  while (out.length < embaralhadas.length) {
    const anterior = out.at(-1)?.contactId;
    // Sai sempre do lead com mais cartas sobrando (fora o que acabou de sair): é o que
    // impede de sobrar um lead só no fim. No empate, vale a ordem embaralhada.
    let escolhido: T[] | undefined;
    for (const [lead, cartas] of porLead) {
      if (cartas.length === 0 || lead === anterior) continue;
      const frente = posicao.get((cartas[0] as T).id) ?? 0;
      const frenteDoEscolhido = escolhido ? (posicao.get((escolhido[0] as T).id) ?? 0) : Infinity;
      if (
        !escolhido ||
        cartas.length > escolhido.length ||
        (cartas.length === escolhido.length && frente < frenteDoEscolhido)
      ) {
        escolhido = cartas;
      }
    }
    escolhido ??= porLead.get(anterior ?? "");
    const proxima = escolhido?.shift();
    if (!proxima) break;
    out.push(proxima);
  }
  return out;
}

/* ─── Gravar a nota ───────────────────────────────────────────────────────── */

/** O que a tela manda: a nota sem carimbo de quem e quando (isso é do servidor). */
export type AvaliacaoEntrada = Omit<LetterAvaliacao, "em" | "por">;

export interface OperacaoDeAvaliacao {
  letterId: string;
  /** `null` desfaz: a carta volta a ficar sem nota. */
  avaliacao: AvaliacaoEntrada | null;
}

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Confere e limpa uma nota vinda de fora. Erro em pt-BR dizendo o que corrigir. */
export function validarAvaliacao(raw: unknown): AvaliacaoEntrada {
  if (!ehObjeto(raw)) throw new Error("Avaliação fora do formato: esperado um objeto com veredito e motivos.");
  const veredito = raw.veredito;
  if (veredito !== "enviaria" && veredito !== "nao_enviaria") {
    throw new Error('Veredito inválido: use "enviaria" ou "nao_enviaria".');
  }
  const validos: readonly string[] = MOTIVOS_AVALIACAO[veredito].map((m) => m.id);
  const motivosRaw = raw.motivos ?? [];
  if (!Array.isArray(motivosRaw)) throw new Error("Motivos fora do formato: esperado uma lista.");
  const motivos: string[] = [];
  for (const m of motivosRaw) {
    if (typeof m !== "string" || !validos.includes(m)) {
      throw new Error(`Motivo "${String(m)}" não vale para "${veredito}". Válidos: ${validos.join(", ")}.`);
    }
    if (!motivos.includes(m)) motivos.push(m);
  }
  const out: AvaliacaoEntrada = { veredito, motivos };

  if (raw.comentario !== undefined && raw.comentario !== null) {
    if (typeof raw.comentario !== "string") throw new Error("Comentário fora do formato: esperado texto.");
    const comentario = raw.comentario.trim();
    if (comentario.length > LIMITE_COMENTARIO) {
      throw new Error(`Comentário longo demais: o limite é ${LIMITE_COMENTARIO} caracteres.`);
    }
    if (comentario !== "") out.comentario = comentario;
  }

  if (raw.versaoLuigi !== undefined && raw.versaoLuigi !== null) {
    const v = raw.versaoLuigi;
    if (!ehObjeto(v) || typeof v.assunto !== "string" || typeof v.corpo !== "string") {
      throw new Error("Sua versão fora do formato: esperado assunto e corpo em texto.");
    }
    const assunto = v.assunto.trim();
    const corpo = v.corpo.replace(/\r\n/g, "\n").trim();
    if (assunto === "" || corpo === "") {
      throw new Error("Sua versão precisa de assunto e corpo. Para desistir dela, use Cancelar.");
    }
    if (assunto.length > LIMITE_ASSUNTO)
      throw new Error(`Assunto longo demais: o limite é ${LIMITE_ASSUNTO} caracteres.`);
    if (corpo.length > LIMITE_CORPO) throw new Error(`Corpo longo demais: o limite é ${LIMITE_CORPO} caracteres.`);
    out.versaoLuigi = { assunto, corpo };
  }

  if (raw.toques !== undefined && raw.toques !== null) {
    const toques = validarVereditosDosToques(raw.toques);
    if (Object.keys(toques).length > 0) out.toques = toques;
  }

  if (raw.versoesDosToques !== undefined && raw.versoesDosToques !== null) {
    const versoes = validarVersoesDosToques(raw.versoesDosToques);
    if (Object.keys(versoes).length > 0) out.versoesDosToques = versoes;
  }
  return out;
}

const TRAVESSAO = /[–—]/;

const corpoDoToqueSchema = z
  .string({ error: "esperado o corpo em texto" })
  .transform((s) => s.replace(/\r\n/g, "\n").trim())
  .pipe(
    z
      .string()
      .min(1, "o corpo ficou vazio (para desistir, use Fechar sem salvar)")
      .max(LIMITE_CORPO_DO_TOQUE, `o corpo passou de ${LIMITE_CORPO_DO_TOQUE} caracteres`),
  );

const versaoDoToqueSchema = z.strictObject(
  { corpo: corpoDoToqueSchema },
  { error: 'esperado só o corpo, como { corpo: "..." } (o assunto é o Re: do primeiro e-mail)' },
);

const versoesDosToquesSchema = z.strictObject(
  Object.fromEntries(TOQUES_SEGUINTES.map((t) => [t, versaoDoToqueSchema.nullish()])) as Record<
    LetterToqueSeguinte,
    z.ZodOptional<z.ZodNullable<typeof versaoDoToqueSchema>>
  >,
  { error: `Toque sem reescrita aqui. Válidos: ${TOQUES_SEGUINTES.join(", ")}.` },
);

/**
 * Reescrita dos toques seguintes vinda de fora: `{ t2?: { corpo }, t3?: ..., t4?: ... }`.
 * Validação com zod; o erro sai em pt-BR dizendo o toque e o que corrigir. Travessão
 * NÃO é erro (é aviso na tela, ver `avisosDaReescrita`): a reescrita é dela.
 */
export function validarVersoesDosToques(raw: unknown): LetterVersoesDosToques {
  if (!ehObjeto(raw)) {
    throw new Error('Reescrita dos toques fora do formato: esperado um objeto como { t2: { corpo: "..." } }.');
  }
  const lido = versoesDosToquesSchema.safeParse(raw);
  if (!lido.success) {
    const issue = lido.error.issues[0];
    const toque = typeof issue?.path[0] === "string" ? issue.path[0] : "";
    if (issue?.code === "unrecognized_keys" && toque) {
      throw new Error(
        `Sua versão do ${toque.toUpperCase()}: esperado só o corpo (o assunto é o Re: do primeiro e-mail).`,
      );
    }
    if (issue?.code === "unrecognized_keys") {
      const chave = String(issue.keys[0] ?? "").slice(0, 10);
      throw new Error(`O toque "${chave}" não leva reescrita aqui. Válidos: ${TOQUES_SEGUINTES.join(", ")}.`);
    }
    throw new Error(`Sua versão do ${toque ? toque.toUpperCase() : "toque"}: ${issue?.message ?? "fora do formato"}.`);
  }
  const out: LetterVersoesDosToques = {};
  for (const t of TOQUES_SEGUINTES) {
    const v = lido.data[t];
    if (v) out[t] = { corpo: v.corpo };
  }
  return out;
}

/**
 * Avisos de uma reescrita (nunca bloqueiam o salvar): hoje, o travessão, que o
 * guia proíbe no envio. A pessoa pode salvar assim mesmo; o NIX aprende a ideia.
 */
export function avisosDaReescrita(corpo: string): string[] {
  return TRAVESSAO.test(corpo)
    ? ["Tem travessão: no envio o guia pede ponto, vírgula ou dois-pontos. Dá para salvar assim mesmo."]
    : [];
}

/** Toques seguintes que a nota reescreveu, na ordem t2, t3, t4. */
export function toquesReescritos(nota: { versoesDosToques?: LetterVersoesDosToques } | null | undefined) {
  const v = nota?.versoesDosToques;
  return v ? TOQUES_SEGUINTES.filter((t) => Boolean(v[t])) : [];
}

/** A carta tem alguma reescrita desta pessoa (t1 ou toque seguinte)? É o que conta, uma vez por carta. */
export function cartaReescrita(
  nota: { versaoLuigi?: unknown; versoesDosToques?: LetterVersoesDosToques } | null | undefined,
): boolean {
  return Boolean(nota?.versaoLuigi) || toquesReescritos(nota).length > 0;
}

/** Veredito rápido dos toques seguintes: `{ t2?: veredito, t3?: veredito, t4?: veredito }`, sem motivos. */
export function validarVereditosDosToques(raw: unknown): LetterVereditosDosToques {
  if (!ehObjeto(raw)) throw new Error('Toques seguintes fora do formato: esperado um objeto como { t2: "enviaria" }.');
  const out: LetterVereditosDosToques = {};
  for (const [chave, valor] of Object.entries(raw)) {
    if (!(TOQUES_SEGUINTES as readonly string[]).includes(chave)) {
      throw new Error(
        `Toque "${chave.slice(0, 10)}" não leva veredito rápido. Válidos: ${TOQUES_SEGUINTES.join(", ")}.`,
      );
    }
    if (valor === undefined || valor === null) continue;
    if (valor !== "enviaria" && valor !== "nao_enviaria") {
      throw new Error(`Veredito do ${chave} inválido: use "enviaria" ou "nao_enviaria".`);
    }
    out[chave as LetterToqueSeguinte] = valor;
  }
  return out;
}

/** Só os vereditos de toques que a carta tem de verdade (lote reimportado com menos toques, por exemplo). */
function toquesQueExistem(
  letter: Pick<Letter, "toques">,
  toques: LetterVereditosDosToques | undefined,
): LetterVereditosDosToques | undefined {
  if (!toques) return undefined;
  const tem = new Set(letter.toques.map((t) => t.id));
  const out: LetterVereditosDosToques = {};
  for (const id of TOQUES_SEGUINTES) if (toques[id] && tem.has(id)) out[id] = toques[id];
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Lê a lista de operações que a tela manda (JSON já parseado). */
export function validarOperacoes(raw: unknown): OperacaoDeAvaliacao[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("Nenhuma avaliação para gravar: a lista veio vazia ou fora do formato.");
  }
  if (raw.length > 200) throw new Error("Avaliações demais de uma vez: o limite é 200 por gravação.");
  return raw.map((item, i) => {
    if (!ehObjeto(item) || typeof item.letterId !== "string" || item.letterId.trim() === "") {
      throw new Error(`Avaliação ${i + 1} sem o id da carta.`);
    }
    return {
      letterId: item.letterId.trim(),
      avaliacao: item.avaliacao === null || item.avaliacao === undefined ? null : validarAvaliacao(item.avaliacao),
    };
  });
}

/** Só as reescritas de toques que a carta tem e que diferem do original. */
function versoesQueValem(
  letter: Pick<Letter, "toques">,
  versoes: LetterVersoesDosToques | undefined,
): LetterVersoesDosToques | undefined {
  if (!versoes) return undefined;
  const out: LetterVersoesDosToques = {};
  for (const id of TOQUES_SEGUINTES) {
    const v = versoes[id];
    const original = letter.toques.find((t) => t.id === id);
    if (v && original && original.corpo.trim() !== v.corpo) out[id] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function mesmoTextoDoT1(letter: Pick<Letter, "toques">, versao: { assunto: string; corpo: string }): boolean {
  const t1 = letter.toques[0];
  return t1 !== undefined && t1.assunto.trim() === versao.assunto && t1.corpo.trim() === versao.corpo;
}

export interface AvaliacoesAplicadas {
  rows: Letter[];
  gravadas: string[];
  desfeitas: string[];
  /** Ids que não existem mais no store (lote reimportado, por exemplo). */
  naoEncontradas: string[];
}

/**
 * Aplica as notas na coleção, na conta de UM avaliador (`carimbo.avaliador`,
 * padrão o Luigi). Só toca nas notas: status, notas do revisor e texto ficam como
 * estão, e a nota de outro avaliador nunca é sobrescrita. A do Luigi também vai
 * para `avaliacao` (leitura compatível). Vale a última operação de cada carta.
 * "Minha versão" idêntica ao original não é sinal de nada e não é gravada.
 */
export function aplicarAvaliacoes(
  letters: readonly Letter[],
  operacoes: readonly OperacaoDeAvaliacao[],
  carimbo: { por: string; em: string; avaliador?: string },
): AvaliacoesAplicadas {
  const avaliador = carimbo.avaliador ?? AVALIADOR_PADRAO;
  const ultima = new Map<string, OperacaoDeAvaliacao>();
  for (const op of operacoes) ultima.set(op.letterId, op);
  const out: AvaliacoesAplicadas = { rows: [], gravadas: [], desfeitas: [], naoEncontradas: [] };
  const existentes = new Set(letters.map((l) => l.id));
  for (const id of ultima.keys()) if (!existentes.has(id)) out.naoEncontradas.push(id);
  out.rows = letters.map((letter) => {
    const op = ultima.get(letter.id);
    if (!op) return letter;
    const { avaliacao: legado, avaliacoes: _antigas, ...semNotas } = letter;
    const todas = avaliacoesDe(letter);
    if (op.avaliacao === null) {
      delete todas[avaliador];
      out.desfeitas.push(letter.id);
    } else {
      const { versaoLuigi, toques: vereditosDosToques, versoesDosToques, ...resto } = op.avaliacao;
      const toques = toquesQueExistem(letter, vereditosDosToques);
      const versoes = versoesQueValem(letter, versoesDosToques);
      todas[avaliador] = {
        ...resto,
        ...(versaoLuigi && !mesmoTextoDoT1(letter, versaoLuigi) ? { versaoLuigi } : {}),
        ...(toques ? { toques } : {}),
        ...(versoes ? { versoesDosToques: versoes } : {}),
        em: carimbo.em,
        por: carimbo.por,
      };
      out.gravadas.push(letter.id);
    }
    const doLuigi = avaliador === AVALIADOR_PADRAO ? todas[AVALIADOR_PADRAO] : legado;
    const comNotas = {
      ...semNotas,
      ...(doLuigi ? { avaliacao: doLuigi } : {}),
      ...(Object.keys(todas).length > 0 ? { avaliacoes: todas } : {}),
    };
    // Desfazer deixa a lápide (para a subida do Calibrador local desfazer a nota do banco); nota nova a tira.
    return op.avaliacao === null
      ? comLapide(comNotas, avaliador, "nota", carimbo.em)
      : semLapide(comNotas, avaliador, "nota");
  });
  return out;
}

/* ─── Resumo por lote (Central) ───────────────────────────────────────────── */

export interface ResumoDoLote {
  lote: string;
  total: number;
  draft: number;
  reprovada: number;
  aprovada: number;
  enviada: number;
  /** Cartas marcadas como simuladas (calibragem): nunca saem. */
  simuladas: number;
  avaliadas: number;
  enviaria: number;
  /** Cartas com "eu escreveria assim" (no t1 ou em qualquer toque seguinte; uma vez por carta). */
  versoes: number;
  /** createdAt mais recente do lote, para ordenar. */
  ultimaEm: string;
}

/** Um resumo por lote, do mais recente para o mais antigo. */
export function resumoPorLote(letters: readonly CartaCalibravel[]): ResumoDoLote[] {
  const porLote = new Map<string, ResumoDoLote>();
  for (const l of letters) {
    let r = porLote.get(l.lote);
    if (!r) {
      r = {
        lote: l.lote,
        total: 0,
        draft: 0,
        reprovada: 0,
        aprovada: 0,
        enviada: 0,
        simuladas: 0,
        avaliadas: 0,
        enviaria: 0,
        versoes: 0,
        ultimaEm: "",
      };
      porLote.set(l.lote, r);
    }
    r.total += 1;
    r[l.status] += 1;
    if (l.simulada) r.simuladas += 1;
    if (l.avaliacao) {
      r.avaliadas += 1;
      if (l.avaliacao.veredito === "enviaria") r.enviaria += 1;
      if (cartaReescrita(l.avaliacao)) r.versoes += 1;
    }
    if ((l.createdAt ?? "") > r.ultimaEm) r.ultimaEm = l.createdAt ?? "";
  }
  return [...porLote.values()].sort((a, b) => b.ultimaEm.localeCompare(a.ultimaEm) || a.lote.localeCompare(b.lote));
}

/* ─── Anonimização ────────────────────────────────────────────────────────── */

/** O que identifica um lead dentro de um texto. */
export interface Identidade {
  nomes: string[];
  empresas: string[];
}

const PARTICULAS = new Set(["de", "da", "do", "das", "dos", "e", "di", "del", "van", "von", "jr", "junior", "filho"]);
const SUFIXO_SOCIETARIO =
  /[\s,.-]+(s\.?\s?a\.?|ltda\.?|eireli|epp|me|inc\.?|llc|ltd\.?|corp\.?|holding|group|grupo|do brasil|brasil)$/i;

/** Palavras de ramo que aparecem em nome de empresa e em qualquer carta: sozinhas, não identificam ninguém. */
const PALAVRA_COMUM_DE_EMPRESA = new Set(
  [
    "grupo group holding brasil brazil nacional industria industrias industrial comercio comercial servicos",
    "solucoes sistemas tecnologia digital software consultoria engenharia construtora construcoes construcao",
    "incorporadora empreendimentos transportes transportadora logistica distribuidora distribuicao armazens",
    "hotel hoteis hotelaria alimentos bebidas agro agricola financeira seguros saude educacao energia",
    "ltda eireli company corporation participacoes associados",
  ]
    .join(" ")
    .split(" "),
);

/** Sigla de duas ou três letras, toda em maiúsculas (pode ter número: "3M"). */
const SIGLA_RE = /^(?=.*\p{Lu})[\p{Lu}\p{N}]{2,3}$/u;
const SIGLA_SOCIETARIA = new Set(["sa", "me", "epp", "inc", "llc", "ltd", "cia", "co"]);

function variantesDeEmpresa(nome: string): string[] {
  const inteiro = nome.replace(/\s+/g, " ").trim();
  if (inteiro === "") return [];
  const out = new Set<string>([inteiro]);
  let curto = inteiro;
  for (let i = 0; i < 3; i += 1) curto = curto.replace(SUFIXO_SOCIETARIO, "").trim();
  curto = curto.replace(/^(grupo|group)\s+/i, "").trim();
  if (curto.length >= 3) out.add(curto);
  return [...out];
}

/** Identidade de cada contato: todas as partes do nome e as formas do nome da empresa. */
export function identidadesDe(
  contacts: ReadonlyArray<Pick<Contact, "id" | "nome"> & { sobrenome?: string; empresa?: string }>,
): Map<string, Identidade> {
  const out = new Map<string, Identidade>();
  for (const c of contacts) {
    const nomes = `${c.nome} ${c.sobrenome ?? ""}`
      .split(/\s+/)
      .map((p) => p.replace(/[^\p{L}'-]/gu, ""))
      .filter((p) => p.length >= 3 && !PARTICULAS.has(chave(p)));
    out.set(c.id, { nomes: [...new Set(nomes)], empresas: variantesDeEmpresa(c.empresa ?? "") });
  }
  return out;
}

const VARIANTES: Record<string, string> = {
  a: "aáàâãä",
  e: "eéèêë",
  i: "iíìîï",
  o: "oóòôõö",
  u: "uúùûü",
  c: "cç",
  n: "nñ",
};

/** Regex que acha o termo inteiro (não pedaço de palavra), sem ligar para caixa ou acento. */
function regexDoTermo(termo: string): RegExp {
  const corpo = [...semAcento(termo).toLowerCase()]
    .map((ch) => {
      if (VARIANTES[ch]) return `[${VARIANTES[ch]}]`;
      if (/\s/.test(ch)) return "\\s+";
      return ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    })
    .join("");
  return new RegExp(`(?<![\\p{L}\\p{N}])${corpo}(?![\\p{L}\\p{N}])`, "giu");
}

const CONTATO_RE =
  /[\w.+-]+@[\w-]+(?:\.[\w-]+)+|https?:\/\/\S+|\bwww\.\S+|(?:\+?\d{1,3}[\s.-]?)?\(?\d{2}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}\b/gi;

/**
 * Troca o que identifica o lead por [NOME] e [EMPRESA], e qualquer e-mail, link
 * ou telefone por [CONTATO]. É o melhor esforço sobre texto livre: o que a carta
 * conta do perfil da pessoa pode continuar reconhecível para quem a conhece. Por
 * isso o arquivo de preferências mora em `.outbound/` (fora do git) mesmo assim.
 */
export function anonimizar(texto: string, identidade: Identidade, outrasEmpresas: readonly string[] = []): string {
  let out = texto.replace(CONTATO_RE, "[CONTATO]");
  const porTamanho = (a: string, b: string) => b.length - a.length;
  const soComMaiuscula = (achado: string) => (/^\p{Lu}/u.test(achado) ? "[EMPRESA]" : achado);
  const dela = identidade.empresas.filter((e) => e.trim().length >= 3).sort(porTamanho);
  for (const empresa of new Set(dela)) out = out.replace(regexDoTermo(empresa), "[EMPRESA]");
  // A carta costuma chamar a empresa por um nome só ("a Aurora"): cada palavra própria do nome também some.
  const palavrasDela = identidade.empresas
    .flatMap((e) => e.split(/[\s,./&()-]+/))
    .filter((p) => p.length >= 4 && /^\p{Lu}/u.test(p) && !PALAVRA_COMUM_DE_EMPRESA.has(chave(p)))
    .sort(porTamanho);
  for (const palavra of new Set(palavrasDela)) out = out.replace(regexDoTermo(palavra), soComMaiuscula);
  // Sigla curta do nome ("ABC Logística" vira "a ABC" na carta): some só quando aparece toda em maiúsculas,
  // para "ABC" não levar junto uma palavra comum de três letras.
  const siglasDela = identidade.empresas
    .flatMap((e) => e.split(/[\s,./&()-]+/))
    .filter((p) => SIGLA_RE.test(p) && !PALAVRA_COMUM_DE_EMPRESA.has(chave(p)) && !SIGLA_SOCIETARIA.has(chave(p)));
  for (const sigla of new Set(siglasDela)) {
    out = out.replace(regexDoTermo(sigla), (achado) => (achado === achado.toUpperCase() ? "[EMPRESA]" : achado));
  }
  // Empresa de OUTRO lead só some quando aparece com inicial maiúscula: "Vale" é empresa, "vale a pena" não.
  const deOutros = outrasEmpresas
    .flatMap(variantesDeEmpresa)
    .filter((e) => e.trim().length >= 3)
    .sort(porTamanho);
  for (const empresa of new Set(deOutros)) out = out.replace(regexDoTermo(empresa), soComMaiuscula);
  const nomes = [...identidade.nomes].sort((a, b) => b.length - a.length);
  // Nome de pessoa só some com inicial maiúscula: "Dias" é sobrenome, "em dois dias" não é ninguém.
  for (const nome of nomes) {
    out = out.replace(regexDoTermo(nome), (achado) => (/^\p{Lu}/u.test(achado) ? "[NOME]" : achado));
  }
  return out.replace(/\[NOME\](\s+\[NOME\])+/g, "[NOME]").replace(/\[EMPRESA\](\s+\[EMPRESA\])+/g, "[EMPRESA]");
}

/* ─── "Eu escreveria assim": o que mudou ──────────────────────────────────── */

export interface DiffDeVersao {
  assuntoMudou: boolean;
  assunto?: { de: string; para: string };
  palavrasAntes: number;
  palavrasDepois: number;
  /** Frases do original que sumiram. */
  cortou: string[];
  /** Frases que ele reescreveu no mesmo lugar. */
  trocou: Array<{ de: string; para: string }>;
  /** Frases que só existem na versão dele. */
  acrescentou: string[];
}

/** Fração de palavras em comum a partir da qual duas frases são "a mesma, reescrita". */
const SOBREPOSICAO_DE_TROCA = 0.3;

function sobreposicao(a: string, b: string): number {
  const pa = new Set(chave(a).split(" ").filter(Boolean));
  const pb = new Set(chave(b).split(" ").filter(Boolean));
  if (pa.size === 0 || pb.size === 0) return 0;
  let comum = 0;
  for (const p of pa) if (pb.has(p)) comum += 1;
  return comum / (pa.size + pb.size - comum);
}

/** Frase a frase: o que o Luigi cortou, trocou e acrescentou em relação ao original. */
export function diffDeVersao(
  original: { assunto: string; corpo: string },
  versao: { assunto: string; corpo: string },
): DiffDeVersao {
  const antes = frasesDoTexto(original.corpo);
  const depois = frasesDoTexto(versao.corpo);
  const ka = antes.map(chave);
  const kb = depois.map(chave);

  // Maior sequência de frases iguais: são as âncoras; o que fica entre elas mudou.
  const lcs: number[][] = Array.from({ length: ka.length + 1 }, () => new Array<number>(kb.length + 1).fill(0));
  for (let i = ka.length - 1; i >= 0; i -= 1) {
    for (let j = kb.length - 1; j >= 0; j -= 1) {
      const linha = lcs[i] as number[];
      linha[j] =
        ka[i] === kb[j]
          ? ((lcs[i + 1] as number[])[j + 1] ?? 0) + 1
          : Math.max((lcs[i + 1] as number[])[j] ?? 0, linha[j + 1] ?? 0);
    }
  }

  const out: DiffDeVersao = {
    assuntoMudou: original.assunto.trim() !== versao.assunto.trim(),
    palavrasAntes: contarPalavras(original.corpo),
    palavrasDepois: contarPalavras(versao.corpo),
    cortou: [],
    trocou: [],
    acrescentou: [],
  };
  if (out.assuntoMudou) out.assunto = { de: original.assunto.trim(), para: versao.assunto.trim() };

  // Dentro de um trecho que mudou, "trocou" é a frase nova mais parecida com uma antiga
  // (as mais parecidas casam primeiro); o que sobra foi cortado ou acrescentado.
  const fecharTrecho = (removidas: string[], novas: string[]) => {
    const candidatos: Array<{ r: number; n: number; parecido: number }> = [];
    removidas.forEach((de, r) =>
      novas.forEach((para, n) => {
        const parecido = sobreposicao(de, para);
        if (parecido >= SOBREPOSICAO_DE_TROCA) candidatos.push({ r, n, parecido });
      }),
    );
    candidatos.sort((a, b) => b.parecido - a.parecido || a.r - b.r || a.n - b.n);
    const parDaRemovida = new Map<number, number>();
    const novasUsadas = new Set<number>();
    for (const c of candidatos) {
      if (parDaRemovida.has(c.r) || novasUsadas.has(c.n)) continue;
      parDaRemovida.set(c.r, c.n);
      novasUsadas.add(c.n);
    }
    removidas.forEach((de, r) => {
      const n = parDaRemovida.get(r);
      if (n === undefined) out.cortou.push(de);
      else out.trocou.push({ de, para: novas[n] as string });
    });
    novas.forEach((para, n) => {
      if (!novasUsadas.has(n)) out.acrescentou.push(para);
    });
  };

  let i = 0;
  let j = 0;
  let removidas: string[] = [];
  let novas: string[] = [];
  while (i < ka.length || j < kb.length) {
    if (i < ka.length && j < kb.length && ka[i] === kb[j]) {
      fecharTrecho(removidas, novas);
      removidas = [];
      novas = [];
      i += 1;
      j += 1;
    } else if (
      j >= kb.length ||
      (i < ka.length && ((lcs[i + 1] as number[])[j] ?? 0) >= ((lcs[i] as number[])[j + 1] ?? 0))
    ) {
      removidas.push(antes[i] as string);
      i += 1;
    } else {
      novas.push(depois[j] as string);
      j += 1;
    }
  }
  fecharTrecho(removidas, novas);
  return out;
}

/* ─── Preferências ────────────────────────────────────────────────────────── */

export interface PreferenciaValor extends Estimativa {
  valor: string;
  rotulo: string;
  /** Cartas do lote com este valor, avaliadas ou não. */
  cartas: number;
}

/** "preferencia": faixas separadas. "tendencia": diferença grande, faixas ainda se cruzam. */
export type LeituraDoAtributo = "preferencia" | "tendencia" | "indefinido" | "poucas-notas";

export interface PreferenciaAtributo {
  atributo: string;
  rotulo: string;
  /** Do mais aprovado para o menos. */
  valores: PreferenciaValor[];
  leitura: LeituraDoAtributo;
  /** Entre os valores com nota suficiente. */
  melhor?: string;
  pior?: string;
  /** A leitura em uma frase, pronta para tela e relatório. */
  frase: string;
}

export interface MotivoNoRanking {
  id: string;
  rotulo: string;
  vezes: number;
  /** Fração das cartas com este veredito que levaram o motivo. */
  parte: number;
}

export interface Exemplo {
  assunto: string;
  corpo: string;
  motivos: string[];
  comentario?: string;
  atributos?: Record<string, string>;
  estrategia: string;
}

export interface ParDeExemplos {
  /** "mesmo-lead": a mesma pessoa, uma carta aprovada e outra não. É o contraste mais limpo. */
  criterio: "mesmo-lead" | "atributos-proximos";
  /** Atributos em que as duas diferem (vazio quando as cartas não têm atributos). */
  difere: string[];
  aprovada: Exemplo;
  reprovada: Exemplo;
}

export interface VersaoDoLuigi extends DiffDeVersao {
  veredito: LetterVeredito;
  atributos?: Record<string, string>;
  estrategia: string;
  /** O t1 original e a versão dele, já anonimizados. */
  original: { assunto: string; corpo: string };
  versao: { assunto: string; corpo: string };
}

/** "Eu escreveria assim" de um toque seguinte (t2 a t4): só o corpo muda, o assunto é o "Re:" do t1. */
export interface VersaoDoToque extends Omit<DiffDeVersao, "assuntoMudou" | "assunto"> {
  toque: LetterToqueSeguinte;
  /** Veredito rápido do toque, quando houve. */
  veredito?: LetterVeredito;
  /** Veredito do t1 da mesma carta. */
  vereditoDoT1: LetterVeredito;
  atributos?: Record<string, string>;
  estrategia: string;
  /** O toque original e o corpo reescrito, já anonimizados. */
  original: { assunto: string; corpo: string };
  versao: { corpo: string };
}

/** Contagem das reescritas de um toque seguinte. */
export interface ResumoDasVersoesDoToque {
  reescritas: number;
  palavrasAntes: number;
  palavrasDepois: number;
}

/** Leitura de um toque da sequência: o t1 pelo veredito completo, do t2 ao t4 pelo veredito rápido. */
export interface LeituraDoToque {
  toque: LetterToqueId;
  /** Cartas que têm este toque. */
  cartas: number;
  avaliadas: number;
  enviaria: number;
  estimativa: Estimativa;
}

export interface Preferencias {
  /**
   * Por toque da sequência (PRD-PROSPECT §14, melhoria 5). Só entram os toques que
   * alguma carta tem; o t1 sempre aparece.
   */
  porToque: LeituraDoToque[];
  /** Cartas com o t1 "enviaria" e algum toque seguinte "não enviaria": a sequência piora depois do primeiro. */
  sequenciaPiora: number;
  /** Lote único das cartas recebidas; `null` se vieram de mais de um. */
  lote: string | null;
  total: number;
  avaliadas: number;
  enviaria: number;
  naoEnviaria: number;
  /** Taxa de "enviaria" do conjunto, com a mesma suavização e faixa. */
  geral: Estimativa;
  /** Avaliadas que não trazem atributos (o piloto, por exemplo). */
  semAtributos: number;
  atributos: PreferenciaAtributo[];
  /** O rótulo livre de estratégia, lido do mesmo jeito. Não é taxonomia fechada. */
  estrategia: PreferenciaAtributo | null;
  motivos: Record<LetterVeredito, MotivoNoRanking[]>;
  /** Nota do Luigi contra o veredito do revisor de código: onde discordam nasce regra nova. */
  revisor: {
    comparadas: number;
    concordam: number;
    luigiEnviariaRevisorReprovou: number;
    luigiNaoEnviariaRevisorAprovou: number;
  };
  pares: ParDeExemplos[];
  versoes: VersaoDoLuigi[];
  versoesResumo: {
    total: number;
    palavrasAntes: number;
    palavrasDepois: number;
    assuntosTrocados: number;
    frasesCortadas: number;
    frasesTrocadas: number;
    frasesAcrescentadas: number;
  };
  /** "Eu escreveria assim" dos toques seguintes, anonimizado, em ordem de carta e toque. */
  versoesDosToques: VersaoDoToque[];
  versoesDosToquesResumo: {
    /** Reescritas de toque (uma carta pode ter até três). */
    total: number;
    /** Cartas com pelo menos um toque seguinte reescrito. */
    cartas: number;
    porToque: Record<LetterToqueSeguinte, ResumoDasVersoesDoToque>;
  };
  comentarios: Array<{ veredito: LetterVeredito; texto: string }>;
  /** Exemplos, versões e comentários deixados de fora por falta de identidade para anonimizar. */
  omitidosSemIdentidade: number;
}

export interface OpcoesDePreferencias {
  /**
   * Identidade por contactId. Com ela, todo texto sai com [NOME] e [EMPRESA];
   * carta sem identidade conhecida fica de fora dos exemplos (falha fechada).
   * Sem este mapa nenhum texto de carta entra no resultado.
   */
  identidades?: ReadonlyMap<string, Identidade>;
  /** Nomes de outras empresas da base: também viram [EMPRESA]. */
  outrasEmpresas?: readonly string[];
  /** Teto de pares de exemplos (padrão 6). */
  maxPares?: number;
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

function lerAtributo(atributo: string, valores: PreferenciaValor[]): PreferenciaAtributo {
  const ordenados = [...valores].sort(
    (a, b) => b.taxa - a.taxa || b.avaliadas - a.avaliadas || a.valor.localeCompare(b.valor),
  );
  const base = { atributo, rotulo: rotuloAtributo(atributo), valores: ordenados };
  const fortes = ordenados.filter((v) => !v.sinalFraco);
  const melhor = fortes[0];
  const pior = fortes.at(-1);
  if (!melhor || !pior || fortes.length < 2) {
    return {
      ...base,
      leitura: "poucas-notas",
      frase: `Poucas notas para comparar: cada valor precisa de pelo menos ${MIN_AVALIACOES_SINAL}.`,
    };
  }
  const nomes = { melhor: melhor.valor, pior: pior.valor };
  if (melhor.min > pior.max) {
    return {
      ...base,
      ...nomes,
      leitura: "preferencia",
      frase: `Prefere "${melhor.rotulo}" (${pct(melhor.taxa)}) a "${pior.rotulo}" (${pct(pior.taxa)}): as faixas não se tocam.`,
    };
  }
  if (melhor.taxa - pior.taxa >= DIFERENCA_DE_TENDENCIA) {
    return {
      ...base,
      ...nomes,
      leitura: "tendencia",
      frase: `Tende a "${melhor.rotulo}" (${pct(melhor.taxa)}) sobre "${pior.rotulo}" (${pct(pior.taxa)}), mas as faixas ainda se cruzam.`,
    };
  }
  return { ...base, ...nomes, leitura: "indefinido", frase: "Sem diferença visível entre os valores até aqui." };
}

function agrupar(
  atributo: string,
  letters: readonly CartaCalibravel[],
  valorDe: (l: CartaCalibravel) => string | undefined,
  ordemFixa: readonly string[] = [],
): PreferenciaAtributo | null {
  const conta = new Map<string, { cartas: number; avaliadas: number; aprovadas: number }>();
  for (const l of letters) {
    const valor = valorDe(l);
    if (valor === undefined || valor === "") continue;
    const c = conta.get(valor) ?? { cartas: 0, avaliadas: 0, aprovadas: 0 };
    c.cartas += 1;
    if (l.avaliacao) {
      c.avaliadas += 1;
      if (l.avaliacao.veredito === "enviaria") c.aprovadas += 1;
    }
    conta.set(valor, c);
  }
  if (conta.size === 0) return null;
  const chaves = [...conta.keys()].sort(
    (a, b) => (ordemFixa.indexOf(a) + 1 || 99) - (ordemFixa.indexOf(b) + 1 || 99) || a.localeCompare(b),
  );
  const valores = chaves.map((valor) => {
    const c = conta.get(valor) as { cartas: number; avaliadas: number; aprovadas: number };
    return {
      valor,
      rotulo: rotuloValor(atributo, valor),
      cartas: c.cartas,
      ...estimar(c.aprovadas, c.avaliadas),
    };
  });
  return lerAtributo(atributo, valores);
}

function ranking(letters: readonly CartaCalibravel[], veredito: LetterVeredito): MotivoNoRanking[] {
  const doVeredito = letters.filter((l) => l.avaliacao?.veredito === veredito);
  return MOTIVOS_AVALIACAO[veredito]
    .map((m, ordem) => {
      const vezes = doVeredito.filter((l) => l.avaliacao?.motivos.includes(m.id)).length;
      return { id: m.id, rotulo: m.rotulo, vezes, parte: doVeredito.length > 0 ? vezes / doVeredito.length : 0, ordem };
    })
    .sort((a, b) => b.vezes - a.vezes || a.ordem - b.ordem)
    .map(({ ordem: _ordem, ...resto }) => resto);
}

function atributosQueDiferem(a: CartaCalibravel, b: CartaCalibravel): string[] {
  if (!a.atributos || !b.atributos) return [];
  return Object.keys(LETTER_ATRIBUTOS).filter((k) => a.atributos?.[k] !== b.atributos?.[k]);
}

/**
 * Lê o que o Luigi ensinou num conjunto de cartas (normalmente um lote).
 * Carta sem nota conta só no total e em "cartas" de cada valor.
 */
/** Uma linha por toque que existe no lote. */
export function leituraPorToque(letters: readonly CartaCalibravel[]): LeituraDoToque[] {
  const out: LeituraDoToque[] = [];
  for (const toque of ["t1", ...TOQUES_SEGUINTES] as const) {
    const comToque = letters.filter((l) => l.toques.some((t) => t.id === toque));
    if (toque !== "t1" && comToque.length === 0) continue;
    const vereditos = comToque
      .map((l) => (toque === "t1" ? l.avaliacao?.veredito : l.avaliacao?.toques?.[toque]))
      .filter((v): v is LetterVeredito => v !== undefined);
    const enviaria = vereditos.filter((v) => v === "enviaria").length;
    out.push({
      toque,
      cartas: comToque.length,
      avaliadas: vereditos.length,
      enviaria,
      estimativa: estimar(enviaria, vereditos.length),
    });
  }
  return out;
}

export function preferencias(letters: readonly CartaCalibravel[], opts: OpcoesDePreferencias = {}): Preferencias {
  const avaliadas = letters.filter((l) => l.avaliacao);
  const aprovadas = avaliadas.filter((l) => l.avaliacao?.veredito === "enviaria");
  const reprovadas = avaliadas.filter((l) => l.avaliacao?.veredito === "nao_enviaria");
  const lotes = new Set(letters.map((l) => l.lote));

  const atributos = (Object.keys(LETTER_ATRIBUTOS) as Array<keyof typeof LETTER_ATRIBUTOS>)
    .map((atributo) => agrupar(atributo, letters, (l) => l.atributos?.[atributo], LETTER_ATRIBUTOS[atributo]))
    .filter((a): a is PreferenciaAtributo => a !== null);

  // Revisor: só entra carta que ainda está na fila dele (draft passou, reprovada não).
  const comparaveis = avaliadas.filter((l) => l.status === "draft" || l.status === "reprovada");
  const luigiSimRevisorNao = comparaveis.filter(
    (l) => l.avaliacao?.veredito === "enviaria" && l.status === "reprovada",
  ).length;
  const luigiNaoRevisorSim = comparaveis.filter(
    (l) => l.avaliacao?.veredito === "nao_enviaria" && l.status === "draft",
  ).length;

  // Textos: só com identidade para anonimizar.
  const outras = opts.outrasEmpresas ?? [];
  let omitidos = 0;
  const limpar = (l: CartaCalibravel): ((texto: string) => string) | null => {
    const identidade = opts.identidades?.get(l.contactId);
    if (!identidade) return null;
    return (texto) => anonimizar(texto, identidade, outras);
  };
  const exemploDe = (l: CartaCalibravel, limpa: (t: string) => string): Exemplo => ({
    assunto: limpa(l.toques[0]?.assunto ?? ""),
    corpo: limpa(l.toques[0]?.corpo ?? ""),
    motivos: [...(l.avaliacao?.motivos ?? [])],
    ...(l.avaliacao?.comentario ? { comentario: limpa(l.avaliacao.comentario) } : {}),
    ...(l.atributos ? { atributos: l.atributos } : {}),
    estrategia: l.estrategia,
  });

  const pares: ParDeExemplos[] = [];
  const usadas = new Set<string>();
  const maxPares = opts.maxPares ?? 6;
  const candidatos: Array<{ sim: CartaCalibravel; nao: CartaCalibravel; mesmoLead: boolean; difere: string[] }> = [];
  for (const nao of reprovadas) {
    for (const sim of aprovadas) {
      const mesmoLead = sim.contactId === nao.contactId;
      const comAtributos = Boolean(sim.atributos && nao.atributos);
      if (!mesmoLead && !comAtributos) continue;
      candidatos.push({ sim, nao, mesmoLead, difere: atributosQueDiferem(sim, nao) });
    }
  }
  // Mesmo lead primeiro; depois quem difere em menos atributos (o contraste aponta o culpado).
  candidatos.sort(
    (a, b) =>
      Number(b.mesmoLead) - Number(a.mesmoLead) ||
      (a.difere.length || 99) - (b.difere.length || 99) ||
      a.sim.id.localeCompare(b.sim.id) ||
      a.nao.id.localeCompare(b.nao.id),
  );
  for (const c of candidatos) {
    if (pares.length >= maxPares) break;
    if (usadas.has(c.sim.id) || usadas.has(c.nao.id)) continue;
    const limpaSim = limpar(c.sim);
    const limpaNao = limpar(c.nao);
    usadas.add(c.sim.id);
    usadas.add(c.nao.id);
    if (!limpaSim || !limpaNao) {
      omitidos += 1;
      continue;
    }
    pares.push({
      criterio: c.mesmoLead ? "mesmo-lead" : "atributos-proximos",
      difere: c.difere,
      aprovada: exemploDe(c.sim, limpaSim),
      reprovada: exemploDe(c.nao, limpaNao),
    });
  }

  const versoes: VersaoDoLuigi[] = [];
  const comentarios: Preferencias["comentarios"] = [];
  for (const l of avaliadas) {
    const avaliacao = l.avaliacao as LetterAvaliacao;
    const limpa = limpar(l);
    if (avaliacao.comentario) {
      if (limpa) comentarios.push({ veredito: avaliacao.veredito, texto: limpa(avaliacao.comentario) });
      else omitidos += 1;
    }
    const t1 = l.toques[0];
    if (!avaliacao.versaoLuigi || !t1) continue;
    if (!limpa) {
      omitidos += 1;
      continue;
    }
    const original = { assunto: limpa(t1.assunto), corpo: limpa(t1.corpo) };
    const versao = { assunto: limpa(avaliacao.versaoLuigi.assunto), corpo: limpa(avaliacao.versaoLuigi.corpo) };
    versoes.push({
      ...diffDeVersao(original, versao),
      veredito: avaliacao.veredito,
      ...(l.atributos ? { atributos: l.atributos } : {}),
      estrategia: l.estrategia,
      original,
      versao,
    });
  }

  // Toques seguintes: mesma regra do t1 (texto só anonimizado; carta sem identidade fica de fora).
  const versoesDosToques: VersaoDoToque[] = [];
  const porToque = Object.fromEntries(
    TOQUES_SEGUINTES.map((t) => [t, { reescritas: 0, palavrasAntes: 0, palavrasDepois: 0 }]),
  ) as Record<LetterToqueSeguinte, ResumoDasVersoesDoToque>;
  let cartasComToqueReescrito = 0;
  for (const l of avaliadas) {
    const avaliacao = l.avaliacao as LetterAvaliacao;
    const reescritos = toquesReescritos(avaliacao).filter((t) => l.toques.some((x) => x.id === t));
    if (reescritos.length === 0) continue;
    cartasComToqueReescrito += 1;
    const limpa = limpar(l);
    for (const t of reescritos) {
      const original = l.toques.find((x) => x.id === t) as LetterToque;
      const corpo = (avaliacao.versoesDosToques?.[t] as { corpo: string }).corpo;
      // A contagem vale para todas, mesmo as que ficam sem texto por falta de identidade.
      const resumo = porToque[t];
      resumo.reescritas += 1;
      resumo.palavrasAntes += contarPalavras(original.corpo);
      resumo.palavrasDepois += contarPalavras(corpo);
      if (!limpa) {
        omitidos += 1;
        continue;
      }
      const o = { assunto: limpa(original.assunto), corpo: limpa(original.corpo) };
      const v = { corpo: limpa(corpo) };
      const { assuntoMudou: _a, assunto: _b, ...diff } = diffDeVersao(o, { assunto: o.assunto, corpo: v.corpo });
      const vereditoDoToque = avaliacao.toques?.[t];
      versoesDosToques.push({
        ...diff,
        toque: t,
        ...(vereditoDoToque ? { veredito: vereditoDoToque } : {}),
        vereditoDoT1: avaliacao.veredito,
        ...(l.atributos ? { atributos: l.atributos } : {}),
        estrategia: l.estrategia,
        original: o,
        versao: v,
      });
    }
  }

  // O resumo das versões conta TODAS, mesmo as que ficaram sem texto por falta de identidade.
  const todasAsVersoes = avaliadas.flatMap((l) => {
    const t1 = l.toques[0];
    return l.avaliacao?.versaoLuigi && t1 ? [diffDeVersao(t1, l.avaliacao.versaoLuigi)] : [];
  });
  const soma = (f: (d: DiffDeVersao) => number) => todasAsVersoes.reduce((acc, d) => acc + f(d), 0);

  return {
    porToque: leituraPorToque(letters),
    sequenciaPiora: avaliadas.filter(
      (l) =>
        l.avaliacao?.veredito === "enviaria" &&
        Object.values(l.avaliacao.toques ?? {}).some((v) => v === "nao_enviaria"),
    ).length,
    lote: lotes.size === 1 ? ([...lotes][0] as string) : null,
    total: letters.length,
    avaliadas: avaliadas.length,
    enviaria: aprovadas.length,
    naoEnviaria: reprovadas.length,
    geral: estimar(aprovadas.length, avaliadas.length),
    semAtributos: avaliadas.filter((l) => !l.atributos || Object.keys(l.atributos).length === 0).length,
    atributos,
    estrategia: agrupar("estrategia", letters, (l) => l.estrategia),
    motivos: { nao_enviaria: ranking(letters, "nao_enviaria"), enviaria: ranking(letters, "enviaria") },
    revisor: {
      comparadas: comparaveis.length,
      concordam: comparaveis.length - luigiSimRevisorNao - luigiNaoRevisorSim,
      luigiEnviariaRevisorReprovou: luigiSimRevisorNao,
      luigiNaoEnviariaRevisorAprovou: luigiNaoRevisorSim,
    },
    pares,
    versoes,
    versoesResumo: {
      total: todasAsVersoes.length,
      palavrasAntes: soma((d) => d.palavrasAntes),
      palavrasDepois: soma((d) => d.palavrasDepois),
      assuntosTrocados: soma((d) => (d.assuntoMudou ? 1 : 0)),
      frasesCortadas: soma((d) => d.cortou.length),
      frasesTrocadas: soma((d) => d.trocou.length),
      frasesAcrescentadas: soma((d) => d.acrescentou.length),
    },
    versoesDosToques,
    versoesDosToquesResumo: {
      total: TOQUES_SEGUINTES.reduce((acc, t) => acc + porToque[t].reescritas, 0),
      cartas: cartasComToqueReescrito,
      porToque,
    },
    comentarios,
    omitidosSemIdentidade: omitidos,
  };
}

/* ─── Relatório em texto (CLI) ────────────────────────────────────────────── */

function linhaDoValor(v: PreferenciaValor): string {
  const conta = `${v.aprovadas} de ${v.avaliadas}`.padStart(9);
  const faixa = `${pct(v.min)} a ${pct(v.max)}`.padEnd(11);
  if (v.avaliadas === 0) return `    ${v.rotulo.padEnd(18)} ${conta}    n/d   sem nota ainda`;
  return `    ${v.rotulo.padEnd(18)} ${conta}   ${pct(v.taxa).padStart(4)}   faixa ${faixa}${v.sinalFraco ? "  sinal fraco" : ""}`;
}

/** O relatório que a CLI imprime. Não leva texto de carta: só contagem, taxa e frase de leitura. */
export function relatorioDePreferencias(p: Preferencias): string {
  const linhas: string[] = [];
  linhas.push(
    `Calibragem${p.lote ? ` do lote ${p.lote}` : ""}: ${p.avaliadas} de ${p.total} cartas avaliadas (${p.enviaria} enviaria, ${p.naoEnviaria} não enviaria).`,
  );
  if (p.avaliadas === 0) {
    linhas.push("  Nenhuma nota ainda. Avalie em /interno/outbound/calibrar e rode de novo.");
    return linhas.join("\n");
  }
  linhas.push(
    `  Taxa de "enviaria": ${pct(p.geral.taxa)} (faixa ${pct(p.geral.min)} a ${pct(p.geral.max)}).${p.geral.sinalFraco ? " Sinal fraco." : ""}`,
  );
  linhas.push(
    `  Taxas suavizadas (Laplace) com faixa de ${Math.round(CONFIANCA * 100)}%. Menos de ${MIN_AVALIACOES_SINAL} notas num valor é sinal fraco.`,
  );

  if (p.porToque.length > 1) {
    linhas.push(`\n  Por toque da sequência (${TOQUES_SEGUINTES.join(", ")} com veredito rápido, sem motivo):`);
    for (const t of p.porToque) {
      const conta = `${t.enviaria} de ${t.avaliadas}`.padStart(9);
      const resto =
        t.avaliadas === 0
          ? "    n/d   sem nota ainda"
          : `   ${pct(t.estimativa.taxa).padStart(4)}   faixa ${`${pct(t.estimativa.min)} a ${pct(t.estimativa.max)}`.padEnd(11)}${t.estimativa.sinalFraco ? "  sinal fraco" : ""}`;
      linhas.push(`    ${t.toque.toUpperCase().padEnd(18)} ${conta}${resto}   (${t.cartas} com o toque)`);
    }
    if (p.sequenciaPiora > 0) {
      linhas.push(
        `    Em ${p.sequenciaPiora} ${p.sequenciaPiora === 1 ? "carta" : "cartas"} o t1 passou e um toque seguinte não: a sequência piora depois do primeiro e-mail.`,
      );
    }
  }

  const grupos = [...p.atributos, ...(p.estrategia && p.estrategia.valores.length <= 8 ? [p.estrategia] : [])];
  if (p.atributos.length === 0) {
    linhas.push("\n  As cartas deste lote não trazem atributos: não há preferência por atributo para ler.");
  }
  for (const a of grupos) {
    linhas.push(`\n  ${a.rotulo}: ${a.frase}`);
    for (const v of a.valores) linhas.push(linhaDoValor(v));
  }

  for (const veredito of ["nao_enviaria", "enviaria"] as const) {
    const usados = p.motivos[veredito].filter((m) => m.vezes > 0);
    linhas.push(`\n  Por que ${veredito === "enviaria" ? "enviaria" : "não enviaria"}:`);
    if (usados.length === 0) linhas.push("    nenhum motivo marcado");
    for (const m of usados) linhas.push(`    ${m.rotulo.padEnd(18)} ${String(m.vezes).padStart(3)}   ${pct(m.parte)}`);
  }

  if (p.revisor.comparadas > 0) {
    linhas.push(
      `\n  Contra o revisor: concordam em ${p.revisor.concordam} de ${p.revisor.comparadas}. ` +
        `Ele enviaria ${p.revisor.luigiEnviariaRevisorReprovou} que o revisor reprovou; ` +
        `não enviaria ${p.revisor.luigiNaoEnviariaRevisorAprovou} que o revisor deixou passar.`,
    );
  }

  const v = p.versoesResumo;
  if (v.total > 0) {
    linhas.push(
      `\n  "Eu escreveria assim": ${v.total} ${v.total === 1 ? "versão" : "versões"}. ` +
        `Palavras: ${v.palavrasAntes} no original, ${v.palavrasDepois} na versão dele. ` +
        `Frases cortadas ${v.frasesCortadas}, trocadas ${v.frasesTrocadas}, acrescentadas ${v.frasesAcrescentadas}. ` +
        `Assunto trocado em ${v.assuntosTrocados}.`,
    );
  }
  linhas.push(...linhasDasVersoesDosToques(p.versoesDosToquesResumo));
  linhas.push(
    `\n  Exemplos: ${p.pares.length} ${p.pares.length === 1 ? "par" : "pares"} de aprovada e reprovada, ${p.comentarios.length} ${p.comentarios.length === 1 ? "comentário" : "comentários"}.` +
      (p.omitidosSemIdentidade > 0
        ? ` ${p.omitidosSemIdentidade} ficaram de fora porque o contato saiu da base e não dá para anonimizar.`
        : ""),
  );
  return linhas.join("\n");
}

/** Seção própria das reescritas dos toques seguintes: contagem e palavras por toque (sem texto). */
function linhasDasVersoesDosToques(r: Preferencias["versoesDosToquesResumo"], quem = ""): string[] {
  if (r.total === 0) return [];
  const linhas = [
    `\n  "Eu escreveria assim" nos toques seguintes${quem}: ${r.total} ${r.total === 1 ? "reescrita" : "reescritas"} em ${r.cartas} ${r.cartas === 1 ? "carta" : "cartas"} (só o corpo; o assunto é o Re: do primeiro).`,
  ];
  for (const t of TOQUES_SEGUINTES) {
    const x = r.porToque[t];
    const conta = `${x.reescritas} ${x.reescritas === 1 ? "reescrita" : "reescritas"}`.padEnd(13);
    linhas.push(
      x.reescritas === 0
        ? `    ${t.toUpperCase()}  ${conta}`
        : `    ${t.toUpperCase()}  ${conta} palavras: ${x.palavrasAntes} no original, ${x.palavrasDepois} na versão`,
    );
  }
  return linhas;
}

/* ─── Comparar avaliadores (rodada 4: "onde vocês discordam") ─────────────── */

export interface NotaNaComparacao {
  veredito: LetterVeredito;
  motivos: string[];
  /** Anonimizado; ausente quando não há comentário ou não há identidade para anonimizar. */
  comentario?: string;
  temVersao: boolean;
  /** Toques seguintes que esta pessoa reescreveu nesta carta. */
  toquesReescritos: LetterToqueSeguinte[];
}

export interface CartaEmDiscordancia {
  /** FIM do id da carta (o começo é igual em todas as do Calibrador local: "local:ca"). */
  letterId: string;
  /** Número da carta na ordem de CADA avaliador (`numerosDoLote`): o "Carta x de N" da tela de cada um. */
  numeros: Record<string, number>;
  estrategia: string;
  atributos?: Record<string, string>;
  /** Assunto do t1, anonimizado (vazio sem identidade). */
  assunto: string;
  notas: Record<string, NotaNaComparacao>;
}

export interface AtributoComparado {
  atributo: string;
  rotulo: string;
  valor: string;
  rotuloValor: string;
  /** Taxa suavizada de "enviaria" de cada avaliador neste valor. */
  taxas: Record<string, Estimativa>;
  /** Maior diferença de taxa entre os avaliadores. */
  diferenca: number;
}

export interface ComparacaoDeAvaliadores {
  lote: string | null;
  avaliadores: [string, string];
  /** Cartas do lote, avaliadas ou não: "12 de 12" parecia 100% num lote de 16. */
  totalDoLote: number;
  /** As duas metas do dono para este tamanho de lote (`metasDoLote`). */
  metas: MetasDoLote;
  /** Cartas que os dois avaliaram. */
  comparadas: number;
  concordam: number;
  ambosEnviariam: number;
  ambosNaoEnviariam: number;
  /** Chave = avaliador que enviaria enquanto o outro não. */
  soUmEnviaria: Record<string, number>;
  /** Cartas avaliadas por um só (não entram na comparação). */
  soDeUm: Record<string, number>;
  discordancias: CartaEmDiscordancia[];
  /** Valores de atributo em que as taxas se afastam DIFERENCA_DE_TENDENCIA ou mais (só com nota suficiente dos dois). */
  atributosQueSeparam: AtributoComparado[];
  /** Motivos de cada um, contados nas cartas comparadas. */
  motivos: Record<string, Record<LetterVeredito, MotivoNoRanking[]>>;
  /** "Eu escreveria assim" de cada avaliador, anonimizado (ver `preferencias`). */
  versoes: Record<string, VersaoDoLuigi[]>;
  /** Reescritas dos toques seguintes de cada avaliador, anonimizadas, e a contagem por toque. */
  versoesDosToques: Record<string, VersaoDoToque[]>;
  versoesDosToquesResumo: Record<string, Preferencias["versoesDosToquesResumo"]>;
  omitidosSemIdentidade: number;
}

/** As metas do dono para fechar a calibragem, medidas num lote de 16 cartas. */
export const META_DE_REFERENCIA = { lote: 16, ambosEnviariam: 10, concordam: 12 } as const;

export interface MetasDoLote {
  /** Cartas em que os DOIS dizem "enviaria". */
  ambosEnviariam: number;
  /** Cartas em que os dois dão o mesmo veredito. */
  concordam: number;
}

/** As duas metas na proporção do tamanho do lote (10 e 12 em 16), arredondadas para cima. */
export function metasDoLote(total: number): MetasDoLote {
  const proporcional = (meta: number) => Math.ceil((total * meta) / META_DE_REFERENCIA.lote - 1e-9);
  return {
    ambosEnviariam: proporcional(META_DE_REFERENCIA.ambosEnviariam),
    concordam: proporcional(META_DE_REFERENCIA.concordam),
  };
}

/**
 * O número de cada carta para um avaliador, a partir de 1: o lugar dela na ordem sorteada DELE, que é o
 * "Carta x de N" que o Calibrador mostra. Cada avaliador tem a sua ordem, então o número é por pessoa.
 */
export function numerosDoLote(
  letters: ReadonlyArray<Pick<Letter, "id" | "contactId">>,
  avaliador: string,
): Map<string, number> {
  return new Map(ordemDeCalibragem(letters, avaliador).map((l, i) => [l.id, i + 1]));
}

/**
 * Lê onde dois avaliadores concordam e discordam no mesmo conjunto de cartas.
 * Texto de carta só sai anonimizado, com a mesma regra de `preferencias`.
 */
export function compararAvaliadores(
  letters: readonly CartaCalibravel[],
  avaliadores: readonly [string, string],
  opts: OpcoesDePreferencias = {},
): ComparacaoDeAvaliadores {
  const [a, b] = avaliadores;
  if (a === b) throw new Error("Para comparar, passe dois avaliadores diferentes (ex.: luigi,alicia).");
  const lotes = new Set(letters.map((l) => l.lote));
  const outras = opts.outrasEmpresas ?? [];
  let omitidos = 0;
  const limpar = (l: CartaCalibravel): ((texto: string) => string) | null => {
    const identidade = opts.identidades?.get(l.contactId);
    return identidade ? (texto) => anonimizar(texto, identidade, outras) : null;
  };

  const ambas = letters.filter((l) => avaliacaoDe(l, a) && avaliacaoDe(l, b));
  const soDeUm: Record<string, number> = { [a]: 0, [b]: 0 };
  for (const l of letters) {
    const temA = Boolean(avaliacaoDe(l, a));
    const temB = Boolean(avaliacaoDe(l, b));
    if (temA && !temB) soDeUm[a] = (soDeUm[a] ?? 0) + 1;
    if (temB && !temA) soDeUm[b] = (soDeUm[b] ?? 0) + 1;
  }

  const numeros = { [a]: numerosDoLote(letters, a), [b]: numerosDoLote(letters, b) };
  const out: ComparacaoDeAvaliadores = {
    lote: lotes.size === 1 ? ([...lotes][0] as string) : null,
    avaliadores: [a, b],
    totalDoLote: letters.length,
    metas: metasDoLote(letters.length),
    comparadas: ambas.length,
    concordam: 0,
    ambosEnviariam: 0,
    ambosNaoEnviariam: 0,
    soUmEnviaria: { [a]: 0, [b]: 0 },
    soDeUm,
    discordancias: [],
    atributosQueSeparam: [],
    motivos: {},
    versoes: {},
    versoesDosToques: {},
    versoesDosToquesResumo: {},
    omitidosSemIdentidade: 0,
  };

  for (const l of ambas) {
    const na = avaliacaoDe(l, a) as LetterAvaliacao;
    const nb = avaliacaoDe(l, b) as LetterAvaliacao;
    if (na.veredito === nb.veredito) {
      out.concordam += 1;
      if (na.veredito === "enviaria") out.ambosEnviariam += 1;
      else out.ambosNaoEnviariam += 1;
      continue;
    }
    const quemEnviaria = na.veredito === "enviaria" ? a : b;
    out.soUmEnviaria[quemEnviaria] = (out.soUmEnviaria[quemEnviaria] ?? 0) + 1;
    // O comentário sem identidade já é contado uma vez nas preferências de quem o escreveu (mais abaixo):
    // contar aqui também dobrava o número do aviso.
    const limpa = limpar(l);
    const nota = (n: LetterAvaliacao): NotaNaComparacao => ({
      veredito: n.veredito,
      motivos: [...n.motivos],
      ...(n.comentario && limpa ? { comentario: limpa(n.comentario) } : {}),
      temVersao: Boolean(n.versaoLuigi),
      toquesReescritos: toquesReescritos(n),
    });
    out.discordancias.push({
      letterId: l.id.slice(-6),
      numeros: { [a]: numeros[a]?.get(l.id) ?? 0, [b]: numeros[b]?.get(l.id) ?? 0 },
      estrategia: l.estrategia,
      ...(l.atributos ? { atributos: l.atributos } : {}),
      assunto: limpa ? limpa(l.toques[0]?.assunto ?? "") : "",
      notas: { [a]: nota(na), [b]: nota(nb) },
    });
  }

  // Atributos: a taxa de cada um nas MESMAS cartas, para a diferença ser de gosto e não de amostra.
  const pa = preferencias(comoAvaliador(ambas, a), opts);
  const pb = preferencias(comoAvaliador(ambas, b), opts);
  for (const attrA of pa.atributos) {
    const attrB = pb.atributos.find((x) => x.atributo === attrA.atributo);
    if (!attrB) continue;
    for (const va of attrA.valores) {
      const vb = attrB.valores.find((x) => x.valor === va.valor);
      if (!vb || va.sinalFraco || vb.sinalFraco) continue;
      const diferenca = Math.abs(va.taxa - vb.taxa);
      if (diferenca < DIFERENCA_DE_TENDENCIA) continue;
      const estimativa = (v: PreferenciaValor): Estimativa => ({
        avaliadas: v.avaliadas,
        aprovadas: v.aprovadas,
        taxa: v.taxa,
        min: v.min,
        max: v.max,
        sinalFraco: v.sinalFraco,
      });
      out.atributosQueSeparam.push({
        atributo: attrA.atributo,
        rotulo: attrA.rotulo,
        valor: va.valor,
        rotuloValor: va.rotulo,
        taxas: { [a]: estimativa(va), [b]: estimativa(vb) },
        diferenca,
      });
    }
  }
  out.atributosQueSeparam.sort((x, y) => y.diferenca - x.diferenca || x.atributo.localeCompare(y.atributo));

  // Reescritas: de TODAS as cartas que cada um avaliou, não só das comparadas.
  for (const [nome, p] of [
    [a, pa],
    [b, pb],
  ] as const) {
    out.motivos[nome] = p.motivos;
    const todas = preferencias(comoAvaliador(letters, nome), opts);
    out.versoes[nome] = todas.versoes;
    out.versoesDosToques[nome] = todas.versoesDosToques;
    out.versoesDosToquesResumo[nome] = todas.versoesDosToquesResumo;
    omitidos += todas.omitidosSemIdentidade;
  }
  out.omitidosSemIdentidade = omitidos;
  return out;
}

/** O relatório da comparação para a CLI. Texto de carta só anonimizado (assunto, comentário, reescrita). */
export function relatorioDeComparacao(c: ComparacaoDeAvaliadores): string {
  const [a, b] = c.avaliadores;
  const ra = rotuloAvaliador(a);
  const rb = rotuloAvaliador(b);
  const linhas: string[] = [];
  linhas.push(
    `${ra} e ${rb}${c.lote ? ` no lote ${c.lote}` : ""}: ` +
      `${c.comparadas} de ${c.totalDoLote} cartas do lote avaliadas pelos dois.`,
  );
  const soUm = [a, b].filter((n) => (c.soDeUm[n] ?? 0) > 0).map((n) => `${c.soDeUm[n]} só por ${rotuloAvaliador(n)}`);
  if (soUm.length > 0) linhas.push(`  Fora da comparação: ${soUm.join(", ")}.`);
  if (c.comparadas === 0) {
    linhas.push(`  Nada para comparar ainda. Cada um avalia em /interno/outbound/calibrar?avaliador=<nome>.`);
    return linhas.join("\n");
  }
  linhas.push(
    `  Concordam em ${c.concordam} de ${c.comparadas} (${pct(c.concordam / c.comparadas)}): ` +
      `${c.ambosEnviariam} os dois enviariam, ${c.ambosNaoEnviariam} nenhum enviaria.`,
  );
  linhas.push(
    `  Discordam em ${c.discordancias.length}: ${c.soUmEnviaria[a] ?? 0} só ${ra} enviaria, ${c.soUmEnviaria[b] ?? 0} só ${rb} enviaria.`,
  );
  // As metas valem sobre o LOTE INTEIRO: carta que um dos dois ainda não avaliou não conta a favor.
  const situacao = (hoje: number, meta: number) =>
    hoje >= meta ? `hoje ${hoje}, batida` : `hoje ${hoje}, ${meta - hoje === 1 ? "falta 1" : `faltam ${meta - hoje}`}`;
  linhas.push(
    `  Metas do lote de ${c.totalDoLote}: os dois enviariam ${c.metas.ambosEnviariam} ou mais ` +
      `(${situacao(c.ambosEnviariam, c.metas.ambosEnviariam)}); ` +
      `concordam em ${c.metas.concordam} ou mais (${situacao(c.concordam, c.metas.concordam)}).` +
      (c.comparadas < c.totalDoLote
        ? ` Ainda ${c.totalDoLote - c.comparadas === 1 ? "falta 1 carta" : `faltam ${c.totalDoLote - c.comparadas} cartas`} para os dois avaliarem.`
        : ""),
  );

  if (c.discordancias.length > 0) {
    linhas.push("\n  Cartas em que discordam:");
    for (const d of c.discordancias) {
      const attrs = d.atributos
        ? Object.entries(d.atributos)
            .map(([k, v]) => rotuloValor(k, v))
            .join(", ")
        : "sem atributos";
      linhas.push(
        `    carta ${d.numeros[a] ?? "?"} de ${ra}, ${d.numeros[b] ?? "?"} de ${rb} (id ...${d.letterId})  ` +
          `${d.estrategia}  ${d.assunto ? `"${d.assunto}"  ` : ""}(${attrs})`,
      );
      for (const nome of [a, b]) {
        const n = d.notas[nome];
        if (!n) continue;
        const motivos = n.motivos.map(rotuloMotivo).join(", ");
        linhas.push(
          `      ${rotuloAvaliador(nome).padEnd(8)} ${n.veredito === "enviaria" ? "enviaria" : "não enviaria"}` +
            `${motivos ? ` · ${motivos}` : ""}${n.temVersao ? " · reescreveu" : ""}` +
            `${n.toquesReescritos?.length ? ` · reescreveu ${n.toquesReescritos.join(", ")}` : ""}${n.comentario ? ` · "${n.comentario}"` : ""}`,
        );
      }
    }
  }

  linhas.push("\n  Atributos em que o gosto se separa (mesmas cartas, 5 notas ou mais de cada um):");
  if (c.atributosQueSeparam.length === 0) linhas.push("    nenhum até aqui");
  for (const x of c.atributosQueSeparam) {
    const ta = x.taxas[a] as Estimativa;
    const tb = x.taxas[b] as Estimativa;
    linhas.push(
      `    ${`${x.rotulo}: ${x.rotuloValor}`.padEnd(28)} ${ra} ${ta.aprovadas} de ${ta.avaliadas} (${pct(ta.taxa)})   ${rb} ${tb.aprovadas} de ${tb.avaliadas} (${pct(tb.taxa)})`,
    );
  }

  for (const nome of [a, b]) {
    const usados = (c.motivos[nome]?.nao_enviaria ?? []).filter((m) => m.vezes > 0);
    linhas.push(
      `\n  Por que ${rotuloAvaliador(nome)} não enviaria: ${usados.length === 0 ? "nenhum motivo marcado" : ""}`,
    );
    for (const m of usados) linhas.push(`    ${m.rotulo.padEnd(18)} ${String(m.vezes).padStart(3)}`);
  }

  for (const nome of [a, b]) {
    const versoes = c.versoes[nome] ?? [];
    linhas.push(`\n  Reescritas de ${rotuloAvaliador(nome)} ("eu escreveria assim"): ${versoes.length}`);
    for (const v of versoes) {
      linhas.push(`    Original: ${v.original.assunto}`);
      for (const l of v.original.corpo.split("\n")) linhas.push(`      ${l}`);
      linhas.push(`    Versão de ${rotuloAvaliador(nome)}: ${v.versao.assunto}`);
      for (const l of v.versao.corpo.split("\n")) linhas.push(`      ${l}`);
    }
  }
  for (const nome of [a, b]) {
    const resumo = c.versoesDosToquesResumo[nome];
    const versoes = c.versoesDosToques[nome] ?? [];
    if (!resumo || resumo.total === 0) continue;
    linhas.push(...linhasDasVersoesDosToques(resumo, ` de ${rotuloAvaliador(nome)}`));
    for (const v of versoes) {
      linhas.push(`    ${v.toque.toUpperCase()} original (${v.palavrasAntes} palavras): ${v.original.assunto}`);
      for (const l of v.original.corpo.split("\n")) linhas.push(`      ${l}`);
      linhas.push(`    ${v.toque.toUpperCase()} de ${rotuloAvaliador(nome)} (${v.palavrasDepois} palavras):`);
      for (const l of v.versao.corpo.split("\n")) linhas.push(`      ${l}`);
    }
  }
  if (c.omitidosSemIdentidade > 0) {
    linhas.push(
      `\n  ${c.omitidosSemIdentidade} textos ficaram de fora porque o contato saiu da base e não dá para anonimizar.`,
    );
  }
  return linhas.join("\n");
}
