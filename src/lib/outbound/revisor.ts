import { problemasDosAjustes, REGRAS_PADRAO, type RegrasEfetivas } from "./ajustes-core";
import { contarPalavras, dossieFraco, resolverFato, type Dossie } from "./dossie";
import { avisosDasRegras, type RegraEnsinada } from "./ensinar-core";
import { normalizeEmpresa } from "./ops-core";
import { REGRAS_CARTA, type PalavrasDoToque } from "./regras-carta";
import { lintLinkedin } from "./linkedin-carta";
import { lintEmail } from "./render";
import type { Letter, LetterNotas, LetterToqueId } from "./types";

/**
 * Revisor da carta única (PRD-PROSPECT §6.4). Determinístico e PURO: sem LLM,
 * sem rede, sem store. Três provas, mais o lint de e-mail da casa:
 *   1. Fato: a carta só cita fato que existe no dossiê e nenhum nome de fora;
 *   2. Humanidade: nada de frase-carimbo, abertura de crachá ou assunto de mala direta;
 *   3. Semelhança: no máximo 35% em comum com outra carta do lote, e abertura
 *      nunca repetida (o defeito medido: a mesma frase para dois colegas).
 *   4. Molde (PRD-PROSPECT §15): no lote, nenhuma abertura, ponte ou pedido em
 *      mais de 30% das cartas (`moldeDoLote`).
 *
 * A nota final desconta também o que não reprova (aviso de humanidade, formato
 * comum no lote, gancho sem fonte e data), para separar a carta boa da só correta.
 *
 * O que ele NÃO faz: não julga se o texto é bom nem se o motivo é forte. Passar
 * aqui é condição para a amostra do Luigi, não substituto dela.
 */

/** PRD §6.4: nenhuma carta com mais de 35% em comum com outra do lote. */
export const LIMITE_SEMELHANCA = 0.35;
/** Nota mínima de humanidade para aprovar: uma penalidade grave já reprova. */
export const MIN_HUMANIDADE = 8;
/** Carta reprovada nunca aparece com nota acima disto, para a nota não contradizer o status. */
export const TETO_NOTA_REPROVADA = 5;

/* ─── Texto ───────────────────────────────────────────────────────────────── */

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "");
}

function chave(s: string): string {
  return semAcento(s).toLowerCase();
}

/** Minúsculas, sem acento, sem pontuação, espaços colapsados. */
export function normalizarTexto(s: string): string {
  return chave(s)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const SAUDACAO_RE = /^(oi|ola|opa|bom dia|boa tarde|boa noite|e ai|fala|caro|cara|prezad[oa]|tudo bem|tudo certo)\b/;

function ehSaudacao(fraseNormalizada: string): boolean {
  return SAUDACAO_RE.test(fraseNormalizada) && contarPalavras(fraseNormalizada) <= 6;
}

/** Frases normalizadas com pelo menos `minPalavras` palavras (saudação e despedida curtas ficam de fora). */
function frasesDe(texto: string, minPalavras = 4): string[] {
  return texto
    .split(/[.!?…\n]+/)
    .map(normalizarTexto)
    .filter((f) => contarPalavras(f) >= minPalavras && !ehSaudacao(f));
}

function shingles(texto: string, n: number): Set<string> {
  const palavras = normalizarTexto(texto).split(" ").filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i + n <= palavras.length; i += 1) out.add(palavras.slice(i, i + n).join(" "));
  return out;
}

function contencao(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let comum = 0;
  for (const x of a) if (b.has(x)) comum += 1;
  return comum / Math.min(a.size, b.size);
}

function arredondar(n: number): number {
  return Math.round(n * 10) / 10;
}

/* ─── Semelhança ──────────────────────────────────────────────────────────── */

/**
 * Fração em comum entre dois textos, de 0 a 1: o maior entre frases iguais
 * (normalizadas) e trechos de 5 palavras em comum, sempre sobre o texto menor.
 * Os trechos pegam o molde com nome trocado, que frase inteira não pega.
 */
export function semelhanca(a: string, b: string): number {
  const porFrase = contencao(new Set(frasesDe(a)), new Set(frasesDe(b)));
  const porTrecho = contencao(shingles(a, 5), shingles(b, 5));
  return Math.max(porFrase, porTrecho);
}

/** Corpo de todos os toques (assunto fica de fora: é curto e varia pouco por natureza). */
export function textoDaCarta(letter: Pick<Letter, "toques">): string {
  return letter.toques.map((t) => t.corpo).join("\n");
}

/** Primeira frase de verdade do corpo (depois da saudação), normalizada. */
export function aberturaDe(corpo: string): string {
  return frasesDe(corpo, 5)[0] ?? "";
}

/** Mesma abertura: idêntica, ou o mesmo molde com nome e empresa trocados. */
export function aberturaRepetida(a: string, b: string): boolean {
  if (a === "" || b === "") return false;
  if (a === b) return true;
  return contencao(shingles(a, 3), shingles(b, 3)) >= 0.6;
}

export interface SemelhancaNoLote {
  /** Maior fração em comum com outra carta do lote (0 a 1). */
  max: number;
  /** Carta mais parecida, quando houver alguma. */
  comLetterId?: string;
  comContactId?: string;
  /** A abertura do t1 repete a de outra carta do lote. */
  aberturaRepetida: boolean;
  aberturaComContactId?: string;
}

/**
 * Compara a carta com as outras do lote. Cartas do MESMO lead (versões por
 * estratégia) ficam de fora: só uma delas sai, então parecer uma com a outra
 * não é molde. A abertura repetida é cobrada entre colegas da mesma empresa
 * (`colegas` = contactIds); sem essa informação, é cobrada contra o lote todo.
 */
export function semelhancaMaxNoLote(
  letter: Pick<Letter, "id" | "contactId" | "toques">,
  outras: ReadonlyArray<Pick<Letter, "id" | "contactId" | "toques">>,
  colegas?: ReadonlySet<string>,
): SemelhancaNoLote {
  const texto = textoDaCarta(letter);
  const abertura = aberturaDe(letter.toques[0]?.corpo ?? "");
  const out: SemelhancaNoLote = { max: 0, aberturaRepetida: false };
  for (const outra of outras) {
    if (outra.id === letter.id || outra.contactId === letter.contactId) continue;
    const s = semelhanca(texto, textoDaCarta(outra));
    if (s > out.max) {
      out.max = s;
      out.comLetterId = outra.id;
      out.comContactId = outra.contactId;
    }
    if (colegas !== undefined && !colegas.has(outra.contactId)) continue;
    if (!out.aberturaRepetida && aberturaRepetida(abertura, aberturaDe(outra.toques[0]?.corpo ?? ""))) {
      out.aberturaRepetida = true;
      out.aberturaComContactId = outra.contactId;
    }
  }
  return out;
}

/* ─── Molde no lote (PRD-PROSPECT §15, plano 3) ───────────────────────────── */

/**
 * A rodada 2 mostrou que carta a carta tudo passa e, no lote, o esqueleto aparece:
 * 38 de 50 abriam com "Oi X, tudo bem?", 39 pediam "30 minutos". Aqui o lote é
 * medido por formato (abertura, ponte, pedido) e nenhum formato pode passar do teto.
 */

/** Padrão: nenhum formato em mais de 30% do lote. */
export const TETO_MOLDE = 0.3;
/** Abaixo disto o lote é pequeno demais para falar em molde (3 cartas: uma já é 33%). */
export const MIN_CARTAS_MOLDE = 10;
/** Formato que aparece em ao menos esta fração do lote, mesmo sem estourar, tira um pouco da nota. */
export const PARTE_MOLDE_ALERTA = 0.15;
/** Precisa repetir pelo menos isto para virar molde, qualquer que seja o tamanho do lote. */
const MIN_REPETICOES_MOLDE = 3;

export type TipoDeMolde = "abertura" | "ponte" | "pedido";

export interface FormatoDaCarta {
  tipo: TipoDeMolde;
  /** Chave estável do formato (ex.: "abertura:oi [nome] tudo bem"). */
  formato: string;
  /** Como aparece na mensagem. */
  rotulo: string;
}

const CUMPRIMENTO_INICIAL_RE = /^(?:oi|ola|opa|fala|e ai|bom dia|boa tarde|boa noite)\b/;

/** Fórmulas de ponte entre o fato e a oferta que viraram muleta na rodada 2. */
export const PONTES_DE_MOLDE: ReadonlyArray<{ id: string; re: RegExp; rotulo: string }> = [
  { id: "pensei", re: /\bpensei (?:num|numa|em um|em uma|no|na|em)\b/, rotulo: '"pensei num/numa"' },
  { id: "vi-linkedin", re: /\bvi (?:no|pelo|em) (?:seu |teu )?linkedin\b/, rotulo: '"vi no seu LinkedIn"' },
  { id: "vi-perfil", re: /\bvi (?:no|pelo|em) (?:seu |teu )?perfil\b/, rotulo: '"vi no seu perfil"' },
  { id: "vi-que", re: /\bvi que\b/, rotulo: '"vi que"' },
  { id: "me-chamou", re: /\bme chamou (?:a )?atencao\b/, rotulo: '"me chamou atenção"' },
];

const PEDIDO_DURACAO: ReadonlyArray<{ id: string; re: RegExp; rotulo: string }> = [
  { id: "30-minutos", re: /\b(?:30|trinta) minutos\b|\bmeia hora\b/, rotulo: '"30 minutos" ou "meia hora"' },
  { id: "15-minutos", re: /\b(?:15|quinze) minutos\b/, rotulo: '"15 minutos"' },
  { id: "20-minutos", re: /\b(?:20|vinte) minutos\b/, rotulo: '"20 minutos"' },
];
const PEDIDO_DIA_RE = /\b(?:segunda|terca|quarta|quinta|sexta)\b/;

function trocarNome(normalizada: string, primeiroNome: string | undefined): string {
  const nome = normalizarTexto(primeiroNome ?? "");
  if (nome === "") return normalizada;
  return normalizada.replace(new RegExp(`(?<![a-z0-9])${nome}(?![a-z0-9])`, "g"), "[nome]");
}

/**
 * Os formatos que esta carta usa no t1. Abertura: as primeiras palavras (até 5,
 * sem passar do fim da primeira frase), com o nome do lead trocado por [nome] e
 * qualquer cumprimento ("Oi", "Fala", "Olá") por "oi". Ponte: as fórmulas de
 * PONTES_DE_MOLDE. Pedido: a duração pedida e se o pedido cita dia da semana,
 * juntos (é a forma inteira do pedido que repete, não um pedaço dele).
 */
export function formatosDaCarta(letter: Pick<Letter, "toques">, primeiroNome?: string): FormatoDaCarta[] {
  const t1 = letter.toques.find((t) => t.id === "t1") ?? letter.toques[0];
  if (!t1) return [];
  const out: FormatoDaCarta[] = [];
  const primeiraFrase = t1.corpo.split(/[.!?…\n]+/).find((f) => normalizarTexto(f) !== "") ?? "";
  const abertura = trocarNome(normalizarTexto(primeiraFrase), primeiroNome)
    .replace(CUMPRIMENTO_INICIAL_RE, "oi")
    .split(" ")
    .slice(0, 5)
    .join(" ");
  if (abertura !== "")
    out.push({ tipo: "abertura", formato: `abertura:${abertura}`, rotulo: `abertura "${abertura}"` });

  const texto = normalizarTexto(t1.corpo);
  for (const p of PONTES_DE_MOLDE) {
    if (p.re.test(texto)) out.push({ tipo: "ponte", formato: `ponte:${p.id}`, rotulo: `ponte ${p.rotulo}` });
  }

  // O pedido mora no fim: as duas últimas frases.
  const frases = t1.corpo
    .split(/[.!?…\n]+/)
    .map(normalizarTexto)
    .filter(Boolean);
  const fim = frases.slice(-2).join(" ");
  const duracao = PEDIDO_DURACAO.find((d) => d.re.test(fim));
  const dia = PEDIDO_DIA_RE.test(fim);
  if (duracao || dia) {
    const partes = [duracao?.id, dia ? "dia-da-semana" : undefined].filter(Boolean).join("+");
    const rotulo = [duracao?.rotulo, dia ? "dia da semana" : undefined].filter(Boolean).join(" com ");
    out.push({ tipo: "pedido", formato: `pedido:${partes}`, rotulo: `pedido ${rotulo}` });
  }
  return out;
}

export interface FormatoNoLote extends FormatoDaCarta {
  /** Ids das cartas com este formato. */
  cartas: string[];
  /** Fração do lote (0 a 1). */
  parte: number;
  /** Passou do teto: toda carta com este formato reprova. */
  estoura: boolean;
}

export interface MoldeDoLote {
  total: number;
  teto: number;
  /** O lote é pequeno demais para medir (menos de `minimo` cartas): nada estoura. */
  pequeno: boolean;
  /** Formatos repetidos (2 cartas ou mais), do mais comum para o menos. */
  formatos: FormatoNoLote[];
  /** Formatos de cada carta que contam (estouram ou passam de PARTE_MOLDE_ALERTA). */
  porCarta: Map<string, FormatoNoLote[]>;
}

export interface OpcoesDeMolde {
  /** Fração máxima do lote para um formato (padrão TETO_MOLDE). */
  teto?: number;
  /** Lote menor que isto não é medido (padrão MIN_CARTAS_MOLDE). */
  minimo?: number;
}

/**
 * Mede o esqueleto repetido no lote. `primeiroNome` diz o nome do lead de cada
 * carta (vem do dossiê), para "Oi Ana" e "Oi Bruno" contarem como o mesmo formato.
 */
export function moldeDoLote(
  letters: ReadonlyArray<Pick<Letter, "id" | "toques" | "contactId">>,
  primeiroNome: (contactId: string) => string | undefined = () => undefined,
  opts: OpcoesDeMolde = {},
): MoldeDoLote {
  const teto = opts.teto ?? TETO_MOLDE;
  const minimo = opts.minimo ?? MIN_CARTAS_MOLDE;
  const total = letters.length;
  const pequeno = total < minimo;
  const porFormato = new Map<string, FormatoNoLote>();
  for (const l of letters) {
    for (const f of formatosDaCarta(l, primeiroNome(l.contactId))) {
      const atual = porFormato.get(f.formato) ?? { ...f, cartas: [], parte: 0, estoura: false };
      if (!atual.cartas.includes(l.id)) atual.cartas.push(l.id);
      porFormato.set(f.formato, atual);
    }
  }
  const formatos = [...porFormato.values()]
    .filter((f) => f.cartas.length >= 2)
    .map((f) => {
      const parte = total === 0 ? 0 : f.cartas.length / total;
      return { ...f, parte, estoura: !pequeno && f.cartas.length >= MIN_REPETICOES_MOLDE && parte > teto };
    })
    .sort((a, b) => b.cartas.length - a.cartas.length || a.formato.localeCompare(b.formato));
  const porCarta = new Map<string, FormatoNoLote[]>();
  if (!pequeno) {
    for (const f of formatos) {
      if (!f.estoura && (f.parte < PARTE_MOLDE_ALERTA || f.cartas.length < MIN_REPETICOES_MOLDE)) continue;
      for (const id of f.cartas) porCarta.set(id, [...(porCarta.get(id) ?? []), f]);
    }
  }
  return { total, teto, pequeno, formatos, porCarta };
}

function pctMolde(n: number): string {
  return `${Math.round(n * 100)}%`;
}

const CONSELHO_DO_MOLDE: Record<TipoDeMolde, string> = {
  abertura: "varie o começo",
  ponte: "ligue o fato à oferta com outras palavras",
  pedido: "varie a forma do pedido",
};

/** A frase que explica o formato estourado (vai para `motivos`). */
export function motivoDeMolde(f: FormatoNoLote, total: number, teto: number): string {
  return `molde: ${f.rotulo} em ${f.cartas.length} de ${total} cartas do lote (${pctMolde(f.parte)}, teto ${pctMolde(teto)}); ${CONSELHO_DO_MOLDE[f.tipo]}`;
}

/** O resumo do molde para a CLI: só formatos repetidos, sem texto de carta além do esqueleto. */
export function relatorioDeMolde(m: MoldeDoLote): string {
  const linhas: string[] = [];
  if (m.pequeno) {
    linhas.push(`Molde do lote: ${m.total} cartas, pequeno demais para medir (mínimo ${MIN_CARTAS_MOLDE}).`);
    return linhas.join("\n");
  }
  const estourados = m.formatos.filter((f) => f.estoura);
  linhas.push(
    `Molde do lote (teto ${pctMolde(m.teto)} por formato): ${estourados.length === 0 ? "nenhum formato estourou" : `${estourados.length} ${estourados.length === 1 ? "formato estourou" : "formatos estouraram"}`}.`,
  );
  for (const f of m.formatos.slice(0, 8)) {
    if (f.cartas.length < MIN_REPETICOES_MOLDE) continue;
    linhas.push(`  ${f.estoura ? "✖" : " "} ${f.rotulo}: ${f.cartas.length} de ${m.total} (${pctMolde(f.parte)})`);
  }
  return linhas.join("\n");
}

/* ─── Fato ────────────────────────────────────────────────────────────────── */

/**
 * Nomes próprios que podem aparecer sem estar no dossiê: a casa, o remetente,
 * calendário e as ferramentas genéricas que a oferta cita. Ferramenta específica
 * (um ERP pelo nome, por exemplo) só passa se estiver no dossiê.
 */
export const NOMES_PERMITIDOS: ReadonlySet<string> = new Set([
  "dreamy",
  "luigi",
  "choffe",
  "brasil",
  // casos da casa contados sem nome de cliente (o galpão em São Paulo, por exemplo) e a apresentação do Luigi
  "sao",
  "paulo",
  "excel",
  "whatsapp",
  "linkedin",
  "google",
  "meet",
  "zoom",
  "teams",
  "segunda",
  "terca",
  "quarta",
  "quinta",
  "sexta",
  "sabado",
  "domingo",
  "janeiro",
  "fevereiro",
  "marco",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
  "natal",
  "sr",
  "sra",
]);

interface Palavra {
  texto: string;
  chave: string;
  /** Começa frase (ou linha): maiúscula aqui não prova nome próprio. */
  inicial: boolean;
  maiuscula: boolean;
}

function palavrasDe(texto: string): Palavra[] {
  const partes = texto.split(/([\p{L}\p{M}][\p{L}\p{M}\d]*)/u);
  const out: Palavra[] = [];
  for (let i = 1; i < partes.length; i += 2) {
    const token = partes[i] as string;
    const antes = partes[i - 1] ?? "";
    const inicial = i === 1 || /[.!?…:\n]["'“”‘’()\s]*$/.test(antes);
    out.push({ texto: token, chave: chave(token), inicial, maiuscula: /^\p{Lu}/u.test(token) });
  }
  return out;
}

function textosDaCarta(letter: Pick<Letter, "toques">): string[] {
  return letter.toques.flatMap((t) => [t.assunto, t.corpo]);
}

function vocabularioDoDossie(dossie: Dossie): Set<string> {
  const fonte = [
    dossie.primeiroNome,
    dossie.cargo,
    dossie.empresa,
    ...dossie.colegas,
    ...dossie.fatos.map((f) => f.texto),
  ];
  return new Set(palavrasDe(fonte.join("\n")).map((p) => p.chave));
}

/** Nomes próprios no meio da frase que não estão no dossiê nem na lista permitida. */
function nomesForaDoDossie(letter: Pick<Letter, "toques">, dossie: Dossie): string[] {
  const conhecidos = vocabularioDoDossie(dossie);
  const fora: string[] = [];
  for (const texto of textosDaCarta(letter)) {
    for (const p of palavrasDe(texto)) {
      if (!p.maiuscula || p.inicial || p.texto.length < 2) continue;
      if (conhecidos.has(p.chave) || NOMES_PERMITIDOS.has(p.chave)) continue;
      // Sigla curta (ERP, IA, RH, DRE) é vocabulário, não nome próprio.
      if (p.texto.length <= 4 && p.texto === p.texto.toUpperCase()) continue;
      if (!fora.includes(p.texto)) fora.push(p.texto);
    }
  }
  return fora;
}

/** Empresas da base (que não a do dossiê) citadas na carta. A ocorrência precisa vir com maiúscula. */
function outrasEmpresasCitadas(letter: Pick<Letter, "toques">, dossie: Dossie, empresas: readonly string[]): string[] {
  const propria = normalizeEmpresa(dossie.empresa);
  const dossieNormalizado = ` ${normalizarTexto(dossie.fatos.map((f) => f.texto).join(" "))} `;
  const citadas: string[] = [];
  const palavras = textosDaCarta(letter).map(palavrasDe);
  for (const nome of empresas) {
    const alvo = normalizarTexto(normalizeEmpresa(nome));
    if (alvo.length < 4 || alvo === normalizarTexto(propria)) continue;
    if (dossieNormalizado.includes(` ${alvo} `)) continue;
    const tokens = alvo.split(" ");
    const achou = palavras.some((lista) =>
      lista.some(
        // Nome de uma palavra só em início de frase é ambíguo ("Integra bem com..."): não conta.
        (p, i) => p.maiuscula && (tokens.length > 1 || !p.inicial) && tokens.every((t, j) => lista[i + j]?.chave === t),
      ),
    );
    if (achou && !citadas.includes(nome)) citadas.push(nome);
  }
  return citadas;
}

export interface ChecagemDeFatos {
  ok: boolean;
  /** 0 a 10. */
  nota: number;
  problemas: string[];
}

export interface OpcoesDeRevisao {
  /** Nomes das empresas da base: citar outra que não a do dossiê reprova, mesmo em início de frase. */
  empresasConhecidas?: readonly string[];
  /** contactIds dos colegas da mesma empresa: entre eles a abertura não pode repetir. Sem isto, vale o lote todo. */
  colegas?: ReadonlySet<string>;
  /** O molde do lote já medido (`moldeDoLote`): formato estourado reprova, formato comum tira nota. */
  molde?: MoldeDoLote;
  /**
   * Regras efetivas (padrão + ajustes do console, ajustes-core.ts). Ausente = o
   * padrão de REGRAS_CARTA, idêntico ao comportamento de antes dos ajustes.
   */
  regras?: RegrasEfetivas;
  /** Regras ensinadas no console ("nunca diga X"): viram aviso leve, nunca reprovam (provisório). */
  regrasEnsinadas?: readonly RegraEnsinada[];
}

/**
 * Prova da casa que a carta pode citar em `fatosUsados` sem que ela exista no
 * dossiê. Desde 2026-12-09 todos os casos de `.outbound/casos/casos.md` valem,
 * sem nome do cliente (PRD-PROSPECT §15 e §16): a carta registra "caso: <rótulo>"
 * (com os dois-pontos; "case-cliente" ou "case da padaria" continuam sendo fato inventado).
 * O case do galpão (GUIA-COPY.md) continua aceito do jeito antigo.
 */
export function ehProvaAprovada(ref: string): boolean {
  return /galp[aã]o/i.test(ref) || /^\s*caso\s*:\s*\S/i.test(ref);
}

export function checarFatos(
  letter: Pick<Letter, "fatosUsados" | "toques"> & Partial<Pick<Letter, "atributos">>,
  dossie: Dossie,
  opts: OpcoesDeRevisao = {},
): ChecagemDeFatos {
  const problemas: string[] = [];
  // Ajustes do NIX (console): caso desligado citado ou forma de pedido desligada reprova.
  problemas.push(...problemasDosAjustes(letter, opts.regras ?? REGRAS_PADRAO));
  if (dossieFraco(dossie)) problemas.push("dossiê fraco: lead sem gancho não recebe carta");
  let doDossie = 0;
  for (const ref of letter.fatosUsados) {
    if (resolverFato(ref, dossie).length > 0) doDossie += 1;
    else if (!ehProvaAprovada(ref)) problemas.push(`fato "${ref}" não existe no dossiê`);
  }
  // A prova da casa sozinha não liga a carta a esta pessoa: precisa de ao menos um fato dela.
  if (doDossie === 0) problemas.push("a carta não cita nenhum fato do dossiê");
  const outras = outrasEmpresasCitadas(letter, dossie, opts.empresasConhecidas ?? []);
  for (const nome of outras) problemas.push(`cita a empresa "${nome}", que não é a do dossiê`);
  const outrasTokens = new Set(outras.flatMap((nome) => palavrasDe(nome).map((p) => p.chave)));
  const fora = nomesForaDoDossie(letter, dossie).filter((n) => !outrasTokens.has(chave(n)));
  if (fora.length > 0) problemas.push(`nome próprio fora do dossiê: ${fora.join(", ")}`);
  return { ok: problemas.length === 0, nota: Math.max(0, 10 - 4 * problemas.length), problemas };
}

/* ─── Humanidade ──────────────────────────────────────────────────────────── */

const ABERTURA_CRACHA_RE = /^(\w+ )?(vi|notei|percebi|reparei) que (voce|vc) (e|atua|trabalha|esta)\b/;
const ASSUNTO_MALA_RE = /(^|\s)(e|x|\+|&)\s+dreamy\b|\bdreamy\s+(e|x|\+|&)\s+\S/i;
/** Pedido sem ponto de interrogação ("responde com um dia", "você escolhe a hora"). Roda no texto sem acento. */
const PEDIDO_RE =
  /\bme (diz|diga|fala|fale|avisa|avise|conta|conte|manda|mande|chama|chame|da|de)\b|\b(responde|responda|responder|escolhe|escolha|topa|topar|que tal|podemos|consegue|pode ser|qual das duas)\b/;
const DIA_DA_SEMANA_RE = /\b(segunda|terca|quarta|quinta|sexta)\b/g;

/**
 * O toque dá ao leitor o que responder? Vale pergunta, pedido no imperativo ou
 * oferta com caminho ("tenho quinta e sexta livres", "quarta, 15 minutos").
 * É frouxo de propósito: só acusa o e-mail que termina sem pedir nada.
 */
function temPedido(corpo: string): boolean {
  if (corpo.includes("?")) return true;
  const texto = chave(corpo);
  if (PEDIDO_RE.test(texto)) return true;
  const dias = new Set(texto.match(DIA_DA_SEMANA_RE) ?? []);
  return dias.size >= 2 || (dias.size === 1 && /\bminutos\b/.test(texto));
}

export interface Humanidade {
  /** 0 a 10. */
  nota: number;
  problemas: string[];
  /** O que chama atenção mas não reprova sozinho (abertura sem cumprimento, t1 longo, um termo técnico). */
  avisos: string[];
}

/* Lições da rodada 1 de calibragem (GUIA-VOZ-V2.md, topo). Tudo roda no texto
   em minúsculas e sem acento (`chave`). Cada regra cita a lição que a justifica. */

/**
 * t1 acima disto ganha aviso; acima de PALAVRAS_MAX_T1, reprova. Os números
 * moram em REGRAS_CARTA (regras-carta.ts), provisórios até a calibragem final.
 */
/** Padrões (sem ajuste); o efetivo vem de `RegrasEfetivas.palavras.t1`. */
export const PALAVRAS_AVISO_T1 = REGRAS_CARTA.palavras.t1.aviso;
export const PALAVRAS_MAX_T1 = REGRAS_CARTA.palavras.t1.max;
/** Termos técnicos distintos na carta a partir dos quais ela reprova (lição 5). */
export const MAX_JARGOES = 3;

/**
 * Lição 1: afirmar o que o perfil diz ("seu perfil junta", "você escreve que").
 * "Vi no seu LinkedIn que..." e "vi no seu perfil que..." são a forma aprovada: contam onde viu.
 */
const PERFIL_RE =
  /\b(?:seu|teu) (?:perfil|linkedin)\b|\b(?:no|do|pelo) perfil\b(?! (?:de|da|do|parecido|semelhante)\b)/g;
const PERFIL_PERMITIDO_ANTES_RE = /\bvi (?:no |em |pelo )?$/;
const LEITURA_AFIRMADA: ReadonlyArray<RegExp> = [
  /\bvoce (?:escreve|descreve|cita|menciona)\b/,
  /\bvoce (?:conta|diz|fala) (?:no (?:seu )?perfil|que)\b/,
  /\bvoces se apresentam como\b/,
  /\bpelo que (?:li|vi) (?:d|n)o (?:seu )?perfil\b/,
];

/** Lição 2 e "contar o que viu": post ou notícia só com fato de post ou notícia no dossiê. */
const VI_POST_RE =
  /\bvi (?:um |uma |o |a |no |na |seu |sua )*(?:post|posts|publicacao|noticia|materia|artigo)\b|\b(?:seu|sua) (?:post|publicacao)\b/;
/** A página da empresa no LinkedIn (`pesquisa.linkedin-empresa`) publica post: "vi o post de vocês" vale com ela. */
const FONTE_POST_RE = /post|publica|noticia|news|imprensa|materia|artigo|linkedin-empresa/i;
/** Notícia "recente" só com fato de notícia dos últimos 12 meses (pesquisa da empresa, `recente: true`). */
const NOTICIA_RECENTE_RE =
  /\b(?:noticia|materia)s? (?:bem |mais |muito )?recentes?\b|\brecentemente\b[^.!?\n]{0,40}\b(?:noticia|materia)\b/;

/** Lições 2 e 6: pedido miúdo ou estranho, e o começo frio "ideia para a sua mesa". */
const PEDIDOS_REPROVADOS: ReadonlyArray<{ re: RegExp; rotulo: string }> = [
  { re: /\bposso (?:te |lhe )?(?:mandar|enviar|escrever)\b/, rotulo: "posso te mandar" },
  { re: /\bquer que eu (?:te |lhe )?(?:mande|envie|escreva)\b/, rotulo: "quer que eu te mande" },
  { re: /\bmando\?/, rotulo: "mando?" },
  {
    re: /\b(?:mando|envio|mandar|enviar|mande|envie|escrevo)\b(?: \S+){0,4} (?:exemplos?|resumo|desenho|descritivo|linhas|paragrafo|pagina|esboco)\b/,
    rotulo: "oferecer material antes da conversa",
  },
  { re: /\btempo no (?:seguro|escuro)\b/, rotulo: "tempo no escuro" },
  { re: /\bsem pressa nenhuma\b/, rotulo: "sem pressa nenhuma" },
  { re: /\bideia para (?:a )?sua mesa\b/, rotulo: "ideia para a sua mesa" },
];

/** Lição 4: IA que substitui quem lê. IA ajuda a pessoa, nunca toma o lugar dela. */
const SUBSTITUICAO: ReadonlyArray<RegExp> = [
  /\bfaz(?:em|er)? o (?:seu |teu )?trabalho\b/,
  /\bno seu lugar\b|\bno lugar (?:de voce|do seu time|da sua equipe|do time|da equipe)\b/,
  /\bsubstitu\w* (?:voce|o time|a equipe|seu time|sua equipe|o seu time|a sua equipe|pessoas|gente|funcionarios)\b/,
  /\bsem precisar de (?:voce|gente|ninguem|pessoas?|funcionarios?)\b/,
  /\b(?:agentes?|ia|ele|eles)\b(?: \S+){0,3} assum(?:e|em|ir) (?:essa|esta|a|as|o|os|sozinh[oa]s?|etapas?)\b/,
];

/** Lição 3: hipótese declarada sobre a rotina do leitor ("meu palpite", "meu chute"). */
const HIPOTESE_RE = /\b(?:meu|um) (?:palpite|chute)\b|\b(?:minha|uma) hipotese\b/;
/**
 * Suposição mais leve ("aposto", "arrisco"): só aviso, aparece também em cartas
 * aprovadas. "Imagino" saiu no guia v4: é a linguagem de possibilidade que ele
 * recomenda ("Imagino o tamanho desse passo para vocês").
 */
const SUPOSICAO_RE = /\b(?:aposto|arrisco dizer)\b/;

/**
 * Lição 5: termos que soaram técnicos nas cartas reprovadas da rodada 1. Cada um
 * gera aviso; MAX_JARGOES ou mais distintos na carta reprovam.
 */
export const JARGOES: ReadonlyArray<{ termo: string; re: RegExp }> = [
  { termo: "S&OP", re: /\bs ?& ?op\b/ },
  { termo: "ERP", re: /\berp\b/ },
  { termo: "SAP", re: /\bsap\b/ },
  { termo: "WMS/TMS/YMS", re: /\b(?:wms|tms|yms)\b/ },
  { termo: "BIM", re: /\bbim\b/ },
  { termo: "API", re: /\bapis?\b/ },
  { termo: "KPI", re: /\bkpis?\b/ },
  { termo: "pipeline", re: /\bpipelines?\b/ },
  { termo: "dashboard", re: /\bdashboards?\b/ },
  { termo: "workflow", re: /\bworkflows?\b/ },
  { termo: "forecast", re: /\bforecasts?\b/ },
  { termo: "EBITDA", re: /\bebitda\b/ },
  { termo: "VBA", re: /\bvba\b/ },
  { termo: "integração", re: /\bintegra(?:cao|coes)\b/ },
  { termo: "conciliação", re: /\b(?:re)?concilia(?:cao|coes|r)\b/ },
  { termo: "orçado contra realizado", re: /\borcado (?:contra|x|vs\.?|versus) (?:o )?realizado\b/ },
  { termo: "arquitetura", re: /\barquitetura\b/ },
  { termo: "requisito", re: /\brequisitos?\b/ },
  { termo: "implantação", re: /\bimplantac(?:ao|oes)\b/ },
  // Guia v4 ("Como soar"): os que ainda não estavam na lista.
  ...REGRAS_CARTA.jargaoV4.filter((j) => !["KPI", "dashboard"].includes(j.termo)),
];

/** Começa com letra maiúscula (aspas e pontuação do começo não contam; número vale). */
export function comecaComMaiuscula(texto: string): boolean {
  const primeiro = texto.trim().match(/[\p{L}\p{N}]/u)?.[0];
  if (!primeiro) return false;
  if (/\p{N}/u.test(primeiro)) return true;
  return primeiro === primeiro.toLocaleUpperCase("pt-BR") && primeiro !== primeiro.toLocaleLowerCase("pt-BR");
}

/** Guia v4: "Para um X, construímos Y" no t1. Devolve o trecho achado (como está na carta) ou undefined. */
export function caseDiretoNoT1(corpo: string): string | undefined {
  const mapa = comMapa(corpo);
  for (const re of REGRAS_CARTA.caseDiretoNoT1) {
    const m = re.exec(mapa.texto);
    if (m) return trechoEm(mapa, m.index);
  }
  return undefined;
}

/**
 * Guia v4: avisos que não reprovam sobre assunto, ideias e alternativas. Carta S4
 * sem `ideias`, ou com a ideia escolhida abaixo do fator "caramba" mínimo, avisa;
 * assunto do t1 e alternativas começam com letra maiúscula.
 */
export function avisosDoGuiaV4(
  letter: Pick<Letter, "toques"> & Partial<Pick<Letter, "estrategia" | "ideias" | "assuntosAlternativos">>,
): string[] {
  const avisos: string[] = [];
  const t1 = letter.toques.find((t) => t.id === "t1");
  if (t1 && t1.assunto.trim() !== "" && !comecaComMaiuscula(t1.assunto)) {
    avisos.push(
      `t1: assunto começa com minúscula ("${t1.assunto.trim().slice(0, 40)}"); no guia v4 ele começa com maiúscula`,
    );
  }
  for (const [i, alt] of (letter.assuntosAlternativos ?? []).entries()) {
    if (!comecaComMaiuscula(alt)) {
      avisos.push(`assunto alternativo ${i + 1} começa com minúscula ("${alt.trim().slice(0, 40)}")`);
    }
  }
  if (letter.estrategia === REGRAS_CARTA.estrategiaDaIdeia) {
    const ideias = letter.ideias ?? [];
    const escolhida = ideias.find((i) => i.escolhida);
    if (ideias.length === 0) {
      avisos.push(`ideia: carta ${REGRAS_CARTA.estrategiaDaIdeia} sem as ideias candidatas (campo "ideias")`);
    } else if (!escolhida) {
      avisos.push("ideia: nenhuma das ideias está marcada como escolhida");
    } else if (escolhida.caramba < REGRAS_CARTA.carambaMinimo) {
      avisos.push(
        `ideia: a escolhida tem fator "caramba" ${escolhida.caramba} (mínimo ${REGRAS_CARTA.carambaMinimo}); ache uma ideia que faça o dono pensar "que legal"`,
      );
    }
  }
  return avisos;
}

/** PRD-PROSPECT §16: linguagem de anúncio ou de IA (lista em REGRAS_CARTA, provisória). */
const FRASES_DE_ANUNCIO: ReadonlyArray<{ frase: string; re: RegExp }> = REGRAS_CARTA.frasesDeAnuncio.map((frase) => ({
  frase,
  re: new RegExp(`(?<![a-z0-9])${chave(frase).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`),
}));

function primeiroIndice(texto: string, padroes: readonly RegExp[]): number {
  let menor = -1;
  for (const re of padroes) {
    const m = re.exec(texto);
    if (m && (menor === -1 || m.index < menor)) menor = m.index;
  }
  return menor;
}

/**
 * PRD-PROSPECT §16: no t1, quem escreve se apresenta antes do caso. "sem" = não
 * se apresenta; "depois" = se apresenta só depois de contar o caso; "ok" = antes
 * do caso (ou se apresenta e não conta caso).
 */
export function ordemDaApresentacao(corpo: string): "ok" | "sem" | "depois" {
  const texto = chave(corpo);
  const apresentacao = primeiroIndice(texto, REGRAS_CARTA.apresentacao);
  if (apresentacao === -1) return "sem";
  const caso = primeiroIndice(texto, REGRAS_CARTA.mencaoDeCaso);
  return caso !== -1 && caso < apresentacao ? "depois" : "ok";
}

/** Lição 2: abertura que soa como gente ("Fala Thiago", "Oi Marina", "Thiago, tudo bem?"). */
const CUMPRIMENTO_RE =
  /^(?:fala|oi|ola|opa|e ai|bom dia|boa tarde|boa noite|tudo bem|tudo certo)\b|^[\p{L}]+,? (?:tudo (?:bem|certo|bom|joia|tranquilo)|como vai)\b/u;

/** Texto em `chave` (minúsculas, sem acento) com o índice de cada caractere no original. */
interface TextoChave {
  texto: string;
  original: string;
  origem: number[];
}

function comMapa(original: string): TextoChave {
  let texto = "";
  const origem: number[] = [];
  let i = 0;
  for (const ch of original) {
    const n = chave(ch);
    texto += n;
    for (let k = 0; k < n.length; k += 1) origem.push(i);
    i += ch.length;
  }
  return { texto, original, origem };
}

/** O achado e até quatro palavras depois, na mesma frase, como está na carta. */
function trechoEm(t: TextoChave, inicio: number): string {
  const resto = t.original.slice(t.origem[inicio] ?? 0).split(/[.!?;:\n]/)[0] ?? "";
  return resto.split(/\s+/).filter(Boolean).slice(0, 5).join(" ");
}

function leituraDePerfil(t: TextoChave): string | undefined {
  for (const m of t.texto.matchAll(PERFIL_RE)) {
    if (!PERFIL_PERMITIDO_ANTES_RE.test(t.texto.slice(0, m.index))) return trechoEm(t, m.index);
  }
  for (const re of LEITURA_AFIRMADA) {
    const m = re.exec(t.texto);
    if (m) return trechoEm(t, m.index);
  }
  return undefined;
}

function temFatoDePostOuNoticia(fatosUsados: readonly string[], dossie: Dossie | undefined): boolean {
  if (!dossie) return false;
  return dossie.fatos.some(
    (f) =>
      (fatosUsados.includes(f.id) || fatosUsados.some((ref) => resolverFato(ref, dossie).includes(f.id))) &&
      (FONTE_POST_RE.test(f.fonte) || FONTE_POST_RE.test(f.id)),
  );
}

function temNoticiaRecente(fatosUsados: readonly string[], dossie: Dossie | undefined): boolean {
  if (!dossie) return false;
  return dossie.fatos.some(
    (f) =>
      f.recente === true &&
      (fatosUsados.includes(f.id) || fatosUsados.some((ref) => resolverFato(ref, dossie).includes(f.id))),
  );
}

/**
 * Heurística: desconta o que denuncia molde ou máquina, e o que o Luigi reprovou
 * na rodada 1 de calibragem. Não mede qualidade de texto. `dossie` (opcional)
 * permite aceitar "vi um post seu" quando a carta usa um fato de post ou notícia.
 */
export function humanidadeHeuristica(
  letter: Pick<Letter, "toques"> &
    Partial<Pick<Letter, "fatosUsados" | "estrategia" | "ideias" | "assuntosAlternativos">>,
  dossie?: Dossie,
  regras: RegrasEfetivas = REGRAS_PADRAO,
): Humanidade {
  const limiteDo = (id: string): PalavrasDoToque =>
    (regras.palavras as Record<string, PalavrasDoToque>)[id] ?? regras.palavras.t3;
  const problemas: string[] = [];
  const avisos: string[] = [];
  let nota = 10;
  const penalizar = (pontos: number, problema: string) => {
    nota -= pontos;
    problemas.push(problema);
  };
  const jargoes = new Map<string, LetterToqueId>();
  for (const t of letter.toques) {
    const carimbos = lintEmail(t.assunto, t.corpo).filter(
      (i) => i.rule === "cara-de-ia" && i.detail.startsWith("frase-carimbo"),
    );
    for (const c of carimbos) penalizar(3, `${t.id}: ${c.detail}`);
    if (ABERTURA_CRACHA_RE.test(aberturaDe(t.corpo))) {
      penalizar(3, `${t.id}: abertura de crachá ("vi que você é..."), não prova que alguém leu o perfil`);
    }
    if (ASSUNTO_MALA_RE.test(t.assunto)) {
      penalizar(3, `${t.id}: assunto no padrão "empresa e Dreamy" denuncia prospecção em massa`);
    }
    const exclamacoes = (`${t.assunto}\n${t.corpo}`.match(/!/g) ?? []).length;
    if (exclamacoes > 1) penalizar(2, `${t.id}: ${exclamacoes} exclamações (máx. 1)`);
    const palavras = contarPalavras(t.corpo);
    const limite = limiteDo(t.id);
    if (t.id === "t1" && palavras > limite.max) {
      penalizar(
        REGRAS_CARTA.peso.t1Longo,
        `${t.id}: primeiro e-mail com ${palavras} palavras (máx. ${limite.max}): corte o que não ajuda a pessoa a responder`,
      );
    } else if (palavras > limite.max) {
      penalizar(REGRAS_CARTA.peso.longo, `${t.id}: corpo com ${palavras} palavras (máx. ${limite.max} no ${t.id})`);
    } else if (limite.aviso !== undefined && palavras > limite.aviso) {
      avisos.push(`${t.id}: primeiro e-mail com ${palavras} palavras (ideal até ${limite.aviso})`);
    } else if (palavras < limite.min) {
      avisos.push(
        `${t.id}: corpo com ${palavras} palavras (mínimo ${limite.min} no ${t.id}): curto demais para soar corrido`,
      );
    }
    if (!temPedido(t.corpo)) {
      penalizar(3, `${t.id}: sem pergunta nem pedido, não há o que responder`);
    }

    const mapa = comMapa(`${t.assunto}\n${t.corpo}`);
    const texto = mapa.texto;
    const perfil = leituraDePerfil(mapa);
    if (perfil) {
      penalizar(
        3,
        `${t.id}: afirma o que leu no perfil ("${perfil}"); conte onde viu, como "vi no seu LinkedIn que..."`,
      );
    }
    if (VI_POST_RE.test(texto) && !temFatoDePostOuNoticia(letter.fatosUsados ?? [], dossie)) {
      penalizar(3, `${t.id}: cita post ou notícia, mas nenhum fato usado vem de post ou notícia (fato estranho)`);
    } else if (NOTICIA_RECENTE_RE.test(texto) && !temNoticiaRecente(letter.fatosUsados ?? [], dossie)) {
      penalizar(
        3,
        `${t.id}: chama de recente uma notícia com mais de ${regras.mesesNoticia} meses (ou sem notícia usada); tire o "recente"`,
      );
    }
    for (const frase of FRASES_DE_ANUNCIO) {
      const m = frase.re.exec(texto);
      if (m) {
        penalizar(
          REGRAS_CARTA.peso.anuncio,
          `${t.id}: linguagem de anúncio ou de IA ("${trechoEm(mapa, m.index)}"); diga com as suas palavras`,
        );
      }
    }
    if (t.id === "t4" && !t.corpo.includes("?")) {
      avisos.push(`${t.id}: despedida sem pergunta (ex.: "faz sentido retomar no próximo trimestre?")`);
    }
    for (const p of PEDIDOS_REPROVADOS) {
      if (p.re.test(texto))
        penalizar(3, `${t.id}: pedido reprovado na calibragem ("${p.rotulo}"); peça a conversa direto`);
    }
    const substitui = SUBSTITUICAO.map((re) => re.exec(texto)).find((m) => m !== null);
    if (substitui) {
      penalizar(
        3,
        `${t.id}: a IA aparece substituindo pessoas ("${trechoEm(mapa, substitui.index)}"); diga que ela ajuda o time, nunca que toma o lugar`,
      );
    }
    const hipotese = HIPOTESE_RE.exec(texto);
    if (hipotese) {
      penalizar(
        3,
        `${t.id}: hipótese sobre a rotina do leitor ("${trechoEm(mapa, hipotese.index)}"); conte o que viu e a oportunidade`,
      );
    } else {
      const suposicao = SUPOSICAO_RE.exec(texto);
      if (suposicao) avisos.push(`${t.id}: suposição sobre a rotina do leitor ("${trechoEm(mapa, suposicao.index)}")`);
    }
    for (const j of JARGOES) if (!jargoes.has(j.termo) && j.re.test(texto)) jargoes.set(j.termo, t.id);
  }

  const t1 = letter.toques.find((t) => t.id === "t1");
  if (t1 && !CUMPRIMENTO_RE.test(normalizarTexto(t1.corpo))) {
    avisos.push('t1: abertura sem cumprimento ("Fala Thiago, tudo bem?", "Oi Marina")');
  }
  if (t1) {
    const ordem = ordemDaApresentacao(t1.corpo);
    if (ordem === "sem") avisos.push("t1: não diz quem escreve antes do caso");
    else if (ordem === "depois") avisos.push("t1: apresentação depois do caso");
    const direto = caseDiretoNoT1(t1.corpo);
    if (direto) {
      const achado = `t1: case direto no t1 (o Luigi pediu o caso só no t3, de forma humana): "${direto}"`;
      penalizar(REGRAS_CARTA.peso.caseDireto, achado);
      // Penalidade leve não reprova sozinha: o achado também vai para os avisos, para aparecer no lint.
      avisos.push(achado);
    }
  }
  avisos.push(...avisosDoGuiaV4(letter));
  if (jargoes.size >= MAX_JARGOES) {
    penalizar(3, `termos técnicos demais (${[...jargoes.keys()].join(", ")}); escreva como se fala`);
  } else {
    for (const [termo, toque] of jargoes) avisos.push(`${toque}: termo técnico "${termo}"`);
  }
  return { nota: Math.max(0, nota), problemas, avisos };
}

/* ─── Gancho com fonte ────────────────────────────────────────────────────── */

/** Post ou notícia vindos do Clay: têm fonte de verdade, mesmo sem data. */
const FONTE_DO_CLAY_RE = /^custom\.(?:post|noticia):/;

/**
 * A carta usa um gancho com fonte? Vale o gancho principal da pesquisa da
 * empresa (o fato marcado `gancho`, ou o primeiro fato dela; ver
 * `ganchoDaPesquisa`), qualquer fato datado (notícia, post da página, site) ou
 * o post e a notícia vindos do Clay. Sem isso o gancho é texto parado do perfil
 * ("Sobre", cargo), o que fez a rodada 1 dizer "ele sabe que eu não li o perfil dele".
 */
export function temGanchoComFonte(letter: Pick<Letter, "fatosUsados">, dossie: Dossie): boolean {
  const usados = new Set(letter.fatosUsados.flatMap((ref) => [ref, ...resolverFato(ref, dossie)]));
  return dossie.fatos.some(
    (f) => usados.has(f.id) && (f.gancho === true || Boolean(f.data) || FONTE_DO_CLAY_RE.test(f.fonte)),
  );
}

export const ALERTA_SEM_GANCHO =
  "t1 alerta gancho: nenhum fato usado tem fonte e data (post, notícia ou pesquisa da empresa); o gancho é texto parado do perfil";

/** O alerta, apontando o gancho da pesquisa quando o dossiê tem um e a carta não usou. */
export function alertaSemGancho(dossie: Dossie): string {
  const gancho = dossie.fatos.find((f) => f.gancho === true);
  if (!gancho) return ALERTA_SEM_GANCHO;
  return `t1 alerta gancho: a carta não usa o gancho da pesquisa da empresa ("${gancho.id}") nem outro fato com fonte e data`;
}

/* ─── Revisão completa ────────────────────────────────────────────────────── */

/** Cada aviso de humanidade tira isto da nota final, até AVISOS_TETO. */
const PESO_AVISO = 0.5;
const AVISOS_TETO = 1.5;
/** Carta sem gancho com fonte perde isto da nota final. */
const PESO_SEM_GANCHO = 1.5;
/** Cada formato comum no lote (sem estourar) tira isto, até MOLDE_TETO_PENALIDADE. */
const PESO_MOLDE = 0.5;
const MOLDE_TETO_PENALIDADE = 1.5;

export interface Revisao {
  aprovado: boolean;
  notas: LetterNotas;
  /** 0 a 10. Reprovada fica em no máximo 5. */
  notaFinal: number;
  /** Por que reprovou (vazio quando aprovada). */
  motivos: string[];
  /** Fração crua em comum com a carta mais parecida do lote (0 a 1). */
  semelhancaMax: number;
  /** Avisos de humanidade que não reprovam (também vão para `notas.lint`). */
  avisos: string[];
  /** Alertas do lote e do gancho (molde comum, gancho sem fonte): não reprovam, tiram nota, vão para `notas.lint`. */
  alertas: string[];
}

export function revisar(
  letter: Letter,
  dossie: Dossie,
  outrasDoLote: readonly Letter[],
  opts: OpcoesDeRevisao = {},
): Revisao {
  const motivos: string[] = [];

  const fato = checarFatos(letter, dossie, opts);
  for (const p of fato.problemas) motivos.push(`fato: ${p}`);

  const humanidade = humanidadeHeuristica(letter, dossie, opts.regras);
  if (humanidade.nota < MIN_HUMANIDADE) for (const p of humanidade.problemas) motivos.push(`humanidade: ${p}`);

  const sem = semelhancaMaxNoLote(letter, outrasDoLote, opts.colegas);
  let notaSemelhanca = arredondar(10 * (1 - sem.max));
  if (sem.max > LIMITE_SEMELHANCA) {
    motivos.push(
      `semelhança: ${Math.round(sem.max * 100)}% em comum com a carta do contato ${sem.comContactId ?? "?"} (máx. ${Math.round(LIMITE_SEMELHANCA * 100)}%)`,
    );
  }
  if (sem.aberturaRepetida) {
    notaSemelhanca = Math.min(notaSemelhanca, 3);
    motivos.push(`semelhança: abertura repetida em relação à carta do contato ${sem.aberturaComContactId ?? "?"}`);
  }

  const lint: string[] = [];
  let errosDeLint = 0;
  for (const t of letter.toques) {
    for (const issue of lintEmail(t.assunto, t.corpo)) {
      const nivel = issue.level === "error" ? "erro" : "aviso";
      lint.push(`${t.id} ${nivel} ${issue.rule}: ${issue.detail}`);
      if (issue.level === "error") {
        errosDeLint += 1;
        motivos.push(`lint: ${t.id} ${issue.rule}: ${issue.detail}`);
      }
    }
  }

  for (const aviso of humanidade.avisos) lint.push(aviso.replace(/^(t\d): /, "$1 aviso humanidade: "));
  // Etapa 5 do Aquário: o que o Luigi ou a Alicia ensinaram a evitar só avisa.
  lint.push(...avisosDasRegras(letter.toques, opts.regrasEnsinadas ?? []));

  // Mensagem do LinkedIn (2026-12-11): fora do texto do e-mail, mas com a mesma régua.
  // Erro (acima de 200 caracteres, link, travessão, emoji, carimbo) reprova; ausente só avisa.
  if (letter.linkedin === undefined || letter.linkedin.trim() === "") {
    lint.push("linkedin aviso: sem mensagem para o LinkedIn (grave com pnpm outbound:cartas linkedin)");
  } else {
    for (const issue of lintLinkedin(letter.linkedin)) {
      const nivel = issue.level === "error" ? "erro" : "aviso";
      lint.push(`linkedin ${nivel} ${issue.rule}: ${issue.detail}`);
      if (issue.level === "error") motivos.push(`linkedin: ${issue.rule}: ${issue.detail}`);
    }
  }

  // Molde do lote: estourou o teto, reprova; comum sem estourar, só tira nota.
  const alertas: string[] = [];
  let penalidadeMolde = 0;
  for (const f of opts.molde?.porCarta.get(letter.id) ?? []) {
    if (f.estoura) {
      motivos.push(motivoDeMolde(f, opts.molde?.total ?? 0, opts.molde?.teto ?? TETO_MOLDE));
    } else {
      penalidadeMolde += PESO_MOLDE;
      alertas.push(
        `t1 alerta molde: ${f.rotulo} em ${f.cartas.length} de ${opts.molde?.total ?? 0} cartas do lote (${pctMolde(f.parte)})`,
      );
    }
  }
  const semGancho = !temGanchoComFonte(letter, dossie);
  if (semGancho) alertas.push(alertaSemGancho(dossie));
  lint.push(...alertas);

  const aprovado = motivos.length === 0;
  const descontos =
    Math.min(AVISOS_TETO, PESO_AVISO * humanidade.avisos.length) +
    (semGancho ? PESO_SEM_GANCHO : 0) +
    Math.min(MOLDE_TETO_PENALIDADE, penalidadeMolde);
  const ponderada =
    0.4 * fato.nota + 0.35 * humanidade.nota + 0.25 * notaSemelhanca - Math.min(3, errosDeLint) - descontos;
  const notaFinal = arredondar(
    Math.max(0, Math.min(10, aprovado ? ponderada : Math.min(ponderada, TETO_NOTA_REPROVADA))),
  );
  return {
    aprovado,
    notas: { fato: fato.nota, humanidade: humanidade.nota, semelhanca: notaSemelhanca, lint },
    notaFinal,
    motivos,
    semelhancaMax: sem.max,
    avisos: humanidade.avisos,
    alertas,
  };
}

/**
 * Grava o resultado na carta. Só mexe no status de quem ainda está na fila do
 * revisor ("draft" e "reprovada"): aprovada e enviada são decisão humana.
 */
export function aplicarRevisao(letter: Letter, revisao: Revisao): Letter {
  const naFila = letter.status === "draft" || letter.status === "reprovada";
  return {
    ...letter,
    notas: revisao.notas,
    notaFinal: revisao.notaFinal,
    status: naFila ? (revisao.aprovado ? "draft" : "reprovada") : letter.status,
  };
}
