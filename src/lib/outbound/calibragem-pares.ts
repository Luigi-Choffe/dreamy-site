import {
  anonimizar,
  estimar,
  frasesDoTexto,
  resumoPorLote,
  comoAvaliador,
  rotuloAtributo,
  rotuloAvaliador,
  rotuloValor,
  type Estimativa,
  type OpcoesDePreferencias,
} from "./calibragem";
import { comLapide, semLapide } from "./calibragem-lapides";
import {
  AVALIADOR_PADRAO,
  LETTER_ATRIBUTOS,
  type Letter,
  type LetterEscolhaPar,
  type LetterFraseMarcada,
  type LetterMarcaFrase,
} from "./types";

/**
 * Calibragem por pares (PRD-PROSPECT §15, plano 5; formato em docs/CALIBRAGEM-PARES.md).
 * Duas cartas para o MESMO lead lado a lado: o avaliador escolhe A, B ou
 * "nenhuma serve" e toca nas frases ruins (ou boas). Comparar é mais rápido e
 * ensina mais que dar nota absoluta, e a frase marcada é o sinal que a rodada 1
 * mostrou ser o útil.
 *
 * Contrato de dados (aditivo, sem DDL, lotes antigos seguem iguais):
 * - a carta ganha `par` (id do par no lote) e `variante` (rótulo de quem escreveu);
 *   duas cartas do mesmo lote, do mesmo contato e com o mesmo `par` formam o par;
 * - a escolha de cada avaliador vai em `escolhasPar[avaliador]` nas DUAS cartas,
 *   cada uma com o próprio resultado ("venceu", "perdeu" ou "nenhuma");
 * - `avaliacao` e `avaliacoes` (modo carta a carta) não são tocadas.
 *
 * Módulo PURO, sem Node: roda na CLI, no servidor e no navegador.
 */

export type LadoDoPar = "A" | "B";
export type VencedoraDoPar = LadoDoPar | "nenhuma";

const LIMITE_COMENTARIO = 2000;
const LIMITE_FRASE = 600;
const LIMITE_FRASES_POR_LADO = 40;

/** O mínimo de uma carta que o modo por pares precisa. */
export type CartaDePar = Pick<Letter, "id" | "lote" | "contactId" | "estrategia" | "toques"> &
  Partial<
    Pick<
      Letter,
      "par" | "variante" | "atributos" | "escolhasPar" | "notasDesfeitas" | "status" | "createdAt" | "simulada"
    >
  >;

/* ─── Os pares do lote ────────────────────────────────────────────────────── */

export interface ParDoLote<T extends CartaDePar = CartaDePar> {
  /** "contactId|par": único no lote. */
  chave: string;
  par: string;
  contactId: string;
  /** As duas cartas, na ordem do id (estável); o lado A/B é por avaliador (`ladosDoPar`). */
  cartas: [T, T];
}

export interface ParesDoLote<T extends CartaDePar = CartaDePar> {
  pares: Array<ParDoLote<T>>;
  /** Pares com uma carta só ou com mais de duas: não entram na tela. */
  incompletos: Array<{ par: string; contactId: string; cartas: number }>;
  /** Cartas do lote sem `par` (o modo por pares não mostra). */
  soltas: number;
}

export function chaveDoPar(l: Pick<CartaDePar, "contactId" | "par">): string {
  return `${l.contactId}|${l.par ?? ""}`;
}

/** Agrupa as cartas de UM lote em pares. */
export function paresDoLote<T extends CartaDePar>(letters: readonly T[]): ParesDoLote<T> {
  const grupos = new Map<string, T[]>();
  let soltas = 0;
  for (const l of letters) {
    if (!l.par) {
      soltas += 1;
      continue;
    }
    const k = chaveDoPar(l);
    grupos.set(k, [...(grupos.get(k) ?? []), l]);
  }
  const out: ParesDoLote<T> = { pares: [], incompletos: [], soltas };
  for (const [chave, cartas] of grupos) {
    const primeira = cartas[0] as T;
    if (cartas.length !== 2) {
      out.incompletos.push({ par: primeira.par ?? "", contactId: primeira.contactId, cartas: cartas.length });
      continue;
    }
    const [x, y] = [...cartas].sort((a, b) => a.id.localeCompare(b.id)) as [T, T];
    out.pares.push({ chave, par: primeira.par ?? "", contactId: primeira.contactId, cartas: [x, y] });
  }
  out.pares.sort((a, b) => a.chave.localeCompare(b.chave));
  return out;
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // Finalizador do murmur3: sem ele, nomes parecidos ("luigi|x", "alicia|x") dão a mesma ordem.
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Qual carta fica em A e qual em B para ESTE avaliador: embaralhado, mas sempre
 * igual para a mesma pessoa (recarregar não troca os lados) e diferente entre
 * pessoas (a posição não decide pelo lote inteiro).
 */
export function ladosDoPar<T extends CartaDePar>(par: ParDoLote<T>, avaliador: string): { A: T; B: T } {
  const [x, y] = par.cartas;
  return hash(`${avaliador}|${par.chave}|lado`) % 2 === 0 ? { A: x, B: y } : { A: y, B: x };
}

/** Ordem dos pares na tela: embaralhada e estável por avaliador. */
export function ordemDosPares<T extends CartaDePar>(
  pares: ReadonlyArray<ParDoLote<T>>,
  avaliador: string,
): ParDoLote<T>[] {
  return [...pares].sort(
    (a, b) => hash(`${avaliador}|${a.chave}`) - hash(`${avaliador}|${b.chave}`) || a.chave.localeCompare(b.chave),
  );
}

/** Frases do t1 que podem ser marcadas: o assunto inteiro e cada frase do corpo. */
export function frasesMarcaveis(letter: Pick<CartaDePar, "toques">): string[] {
  const t1 = letter.toques.find((t) => t.id === "t1") ?? letter.toques[0];
  if (!t1) return [];
  return [...new Set([...frasesDoTexto(t1.assunto), ...frasesDoTexto(t1.corpo)])];
}

/**
 * O corpo em pedaços para a tela: cada frase marcável e o espaço entre elas,
 * na ordem e sem perder quebra de linha. `frase` é o texto que vai para a
 * marcação (o mesmo de `frasesDoTexto`).
 */
export function segmentosDoTexto(texto: string): Array<{ texto: string; frase?: string }> {
  const out: Array<{ texto: string; frase?: string }> = [];
  for (const parte of texto.split(/(\n+)/)) {
    if (parte === "") continue;
    if (/^\n+$/.test(parte)) {
      out.push({ texto: parte });
      continue;
    }
    for (const pedaco of parte.split(/(?<=[.!?…])(\s+)/)) {
      if (pedaco === "") continue;
      const frase = pedaco.trim();
      out.push(frase === "" ? { texto: pedaco } : { texto: pedaco, frase });
    }
  }
  return out;
}

/* ─── Gravar a escolha ────────────────────────────────────────────────────── */

/** O que a tela manda por par. */
export interface EscolhaDeParEntrada {
  vencedora: VencedoraDoPar;
  frases?: Partial<Record<LadoDoPar, LetterFraseMarcada[]>>;
  comentario?: string;
}

export interface OperacaoDePar {
  /** Id da carta que estava em A e da que estava em B. */
  a: string;
  b: string;
  /** `null` desfaz a escolha do par. */
  escolha: EscolhaDeParEntrada | null;
}

function ehObjeto(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function validarFrases(raw: unknown, lado: LadoDoPar): LetterFraseMarcada[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new Error(`Frases da carta ${lado} fora do formato: esperado uma lista.`);
  if (raw.length > LIMITE_FRASES_POR_LADO) {
    throw new Error(`Frases demais marcadas na carta ${lado}: o limite é ${LIMITE_FRASES_POR_LADO}.`);
  }
  const out: LetterFraseMarcada[] = [];
  for (const item of raw) {
    if (!ehObjeto(item) || typeof item.frase !== "string") {
      throw new Error(`Frase marcada na carta ${lado} fora do formato: esperado { frase, marca }.`);
    }
    const marca = item.marca;
    if (marca !== "ruim" && marca !== "boa") throw new Error('Marca de frase inválida: use "ruim" ou "boa".');
    const frase = item.frase.trim();
    if (frase === "" || frase.length > LIMITE_FRASE) continue;
    const ja = out.findIndex((f) => f.frase === frase);
    if (ja >= 0) out[ja] = { frase, marca };
    else out.push({ frase, marca });
  }
  return out;
}

export function validarEscolhaDePar(raw: unknown): EscolhaDeParEntrada {
  if (!ehObjeto(raw)) throw new Error("Escolha fora do formato: esperado um objeto com a vencedora.");
  const vencedora = raw.vencedora;
  if (vencedora !== "A" && vencedora !== "B" && vencedora !== "nenhuma") {
    throw new Error('Escolha inválida: use "A", "B" ou "nenhuma".');
  }
  const out: EscolhaDeParEntrada = { vencedora };
  if (raw.frases !== undefined && raw.frases !== null) {
    if (!ehObjeto(raw.frases)) throw new Error("Frases fora do formato: esperado { A: [...], B: [...] }.");
    const frases: Partial<Record<LadoDoPar, LetterFraseMarcada[]>> = {};
    for (const lado of ["A", "B"] as const) {
      const lista = validarFrases(raw.frases[lado], lado);
      if (lista.length > 0) frases[lado] = lista;
    }
    if (Object.keys(frases).length > 0) out.frases = frases;
  }
  if (raw.comentario !== undefined && raw.comentario !== null) {
    if (typeof raw.comentario !== "string") throw new Error("Comentário fora do formato: esperado texto.");
    const comentario = raw.comentario.trim();
    if (comentario.length > LIMITE_COMENTARIO) {
      throw new Error(`Comentário longo demais: o limite é ${LIMITE_COMENTARIO} caracteres.`);
    }
    if (comentario !== "") out.comentario = comentario;
  }
  return out;
}

/** Lê a lista de operações que a tela manda (JSON já parseado). */
export function validarOperacoesDePar(raw: unknown): OperacaoDePar[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new Error("Nenhuma escolha para gravar: a lista veio vazia ou fora do formato.");
  }
  if (raw.length > 200) throw new Error("Escolhas demais de uma vez: o limite é 200 por gravação.");
  return raw.map((item, i) => {
    if (!ehObjeto(item) || typeof item.a !== "string" || typeof item.b !== "string" || !item.a || !item.b) {
      throw new Error(`Escolha ${i + 1} sem o id das duas cartas.`);
    }
    if (item.a === item.b) throw new Error(`Escolha ${i + 1}: as duas cartas são a mesma.`);
    return {
      a: item.a.trim(),
      b: item.b.trim(),
      escolha: item.escolha === null || item.escolha === undefined ? null : validarEscolhaDePar(item.escolha),
    };
  });
}

export interface EscolhasAplicadas<T> {
  rows: T[];
  /** Pares gravados e desfeitos, como "idA|idB". */
  gravados: string[];
  desfeitos: string[];
  /** Pares com carta que não existe mais (lote reimportado com a tela aberta). */
  naoEncontrados: string[];
  /** Pares recusados: as duas cartas não formam par no store. */
  recusados: Array<{ par: string; erro: string }>;
}

function resultadoDe(vencedora: VencedoraDoPar, lado: LadoDoPar): LetterEscolhaPar["resultado"] {
  if (vencedora === "nenhuma") return "nenhuma";
  return vencedora === lado ? "venceu" : "perdeu";
}

/**
 * Aplica as escolhas na coleção, na conta de UM avaliador. Grava nas duas
 * cartas do par; só frases que existem no t1 da carta ficam. Não toca em
 * status, texto, notas do revisor nem na escolha de outro avaliador.
 */
export function aplicarEscolhasDePar<T extends CartaDePar>(
  letters: readonly T[],
  operacoes: readonly OperacaoDePar[],
  carimbo: { por: string; em: string; avaliador?: string },
): EscolhasAplicadas<T> {
  const avaliador = carimbo.avaliador ?? AVALIADOR_PADRAO;
  const porId = new Map(letters.map((l) => [l.id, l]));
  // Vale a última operação de cada par (a ordem dos lados não muda o par).
  const ultima = new Map<string, OperacaoDePar>();
  for (const op of operacoes) ultima.set([op.a, op.b].sort().join("|"), op);

  const out: EscolhasAplicadas<T> = { rows: [], gravados: [], desfeitos: [], naoEncontrados: [], recusados: [] };
  const novas = new Map<string, LetterEscolhaPar | null>();
  for (const op of ultima.values()) {
    const rotulo = `${op.a}|${op.b}`;
    const a = porId.get(op.a);
    const b = porId.get(op.b);
    if (!a || !b) {
      out.naoEncontrados.push(rotulo);
      continue;
    }
    if (!a.par || a.par !== b.par || a.lote !== b.lote || a.contactId !== b.contactId) {
      out.recusados.push({ par: rotulo, erro: "as duas cartas não formam um par no mesmo lote e para o mesmo lead" });
      continue;
    }
    if (op.escolha === null) {
      novas.set(a.id, null);
      novas.set(b.id, null);
      out.desfeitos.push(rotulo);
      continue;
    }
    const { vencedora, comentario } = op.escolha;
    for (const [carta, lado, outra] of [
      [a, "A", b],
      [b, "B", a],
    ] as const) {
      const existem = new Set(frasesMarcaveis(carta));
      const frases = (op.escolha.frases?.[lado] ?? []).filter((f) => existem.has(f.frase));
      novas.set(carta.id, {
        resultado: resultadoDe(vencedora, lado),
        contra: outra.id,
        lado,
        ...(frases.length > 0 ? { frases } : {}),
        ...(comentario ? { comentario } : {}),
        em: carimbo.em,
        por: carimbo.por,
      });
    }
    out.gravados.push(rotulo);
  }
  out.rows = letters.map((l) => {
    if (!novas.has(l.id)) return l;
    const nova = novas.get(l.id);
    const { [avaliador]: _antiga, ...outras } = l.escolhasPar ?? {};
    const todas = nova ? { ...outras, [avaliador]: nova } : outras;
    const { escolhasPar: _todas, ...resto } = l;
    const comEscolhas = (Object.keys(todas).length > 0 ? { ...resto, escolhasPar: todas } : resto) as T;
    // Desfazer deixa a lápide (a subida do Calibrador local desfaz a escolha do banco); escolha nova a tira.
    if (nova) return semLapide(comEscolhas, avaliador, "par");
    return _antiga ? comLapide(comEscolhas, avaliador, "par", carimbo.em) : comEscolhas;
  });
  return out;
}

/* ─── Progresso por lote (seletor do Calibrador) ──────────────────────────── */

export interface ProgressoDoLote {
  lote: string;
  total: number;
  avaliadas: number;
  /** O lote tem pares: abre no modo por pares, e o progresso conta pares. */
  porPares: boolean;
}

/**
 * Progresso de UM avaliador em cada lote, do mais recente para o mais antigo.
 * Lote com pares conta pares escolhidos; os outros, cartas com nota.
 */
export function progressoDosLotes(
  letters: ReadonlyArray<CartaDePar & Pick<Letter, "status" | "avaliacao">>,
  avaliador: string,
): ProgressoDoLote[] {
  return resumoPorLote(comoAvaliador(letters as Letter[], avaliador)).map((r) => {
    const { pares } = paresDoLote(letters.filter((l) => l.lote === r.lote));
    if (pares.length === 0) return { lote: r.lote, total: r.total, avaliadas: r.avaliadas, porPares: false };
    const escolhidos = pares.filter((p) => p.cartas[0].escolhasPar?.[avaliador]).length;
    return { lote: r.lote, total: pares.length, avaliadas: escolhidos, porPares: true };
  });
}

/* ─── Leitura (aprender) ──────────────────────────────────────────────────── */

/** Abaixo disto um valor de atributo é "poucos confrontos". */
export const MIN_CONFRONTOS = 3;

export interface ValorNoConfronto {
  valor: string;
  rotulo: string;
  /** Pares em que a carta com este valor venceu a outra (que tinha outro valor). */
  vitorias: number;
  derrotas: number;
  /** Pares com valores diferentes em que nenhuma serviu. */
  nenhuma: number;
  /** Taxa de vitória suavizada, com faixa (mesma conta da calibragem carta a carta). */
  estimativa: Estimativa;
}

export interface AtributoNosPares {
  atributo: string;
  rotulo: string;
  /** Pares escolhidos (A ou B) em que as duas cartas diferiam neste atributo. */
  confrontos: number;
  /** Desses, quantos diferiam SÓ neste atributo (o contraste mais limpo). */
  isolados: number;
  valores: ValorNoConfronto[];
  frase: string;
}

export interface FraseLida {
  frase: string;
  marca: LetterMarcaFrase;
  /** O que aconteceu com a carta da frase no par. */
  resultado: LetterEscolhaPar["resultado"];
  atributos?: Record<string, string>;
}

export interface LeituraDePares {
  lote: string | null;
  avaliador: string;
  pares: number;
  escolhidos: number;
  venceuA: number;
  venceuB: number;
  nenhuma: number;
  atributos: AtributoNosPares[];
  frasesRuins: FraseLida[];
  frasesBoas: FraseLida[];
  comentarios: string[];
  omitidosSemIdentidade: number;
  incompletos: number;
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

function lerConfronto(atributo: string, valores: ValorNoConfronto[], confrontos: number): string {
  if (confrontos < MIN_CONFRONTOS) return `Poucos pares diferem neste atributo (${confrontos}): é pista, não regra.`;
  const comJogo = valores.filter((v) => v.vitorias + v.derrotas > 0);
  const melhor = comJogo[0];
  const pior = comJogo.at(-1);
  if (!melhor || !pior || melhor === pior) return "Sem diferença visível até aqui.";
  const placar = (v: ValorNoConfronto) => `${v.vitorias} de ${v.vitorias + v.derrotas}`;
  if (melhor.estimativa.min > pior.estimativa.max) {
    return `Prefere "${melhor.rotulo}" (venceu ${placar(melhor)}) a "${pior.rotulo}" (venceu ${placar(pior)}): as faixas não se tocam.`;
  }
  if (melhor.estimativa.taxa - pior.estimativa.taxa >= 0.25) {
    return `Tende a "${melhor.rotulo}" (venceu ${placar(melhor)}) sobre "${pior.rotulo}" (venceu ${placar(pior)}).`;
  }
  return `Sem diferença visível entre os valores (${rotuloAtributo(atributo).toLowerCase()}).`;
}

/**
 * Lê as escolhas de UM avaliador nos pares do conjunto (normalmente um lote).
 * Texto de carta (frase marcada, comentário) só sai anonimizado, com a mesma
 * regra de `preferencias`: sem identidade do lead, fica de fora (falha fechada).
 */
export function leituraDePares(
  letters: readonly CartaDePar[],
  avaliador: string,
  opts: OpcoesDePreferencias = {},
): LeituraDePares {
  const lotes = new Set(letters.map((l) => l.lote));
  const porLote = new Map<string, CartaDePar[]>();
  for (const l of letters) porLote.set(l.lote, [...(porLote.get(l.lote) ?? []), l]);
  const pares: ParDoLote[] = [];
  let incompletos = 0;
  for (const doLote of porLote.values()) {
    const p = paresDoLote(doLote);
    pares.push(...p.pares);
    incompletos += p.incompletos.length;
  }

  const out: LeituraDePares = {
    lote: lotes.size === 1 ? ([...lotes][0] as string) : null,
    avaliador,
    pares: pares.length,
    escolhidos: 0,
    venceuA: 0,
    venceuB: 0,
    nenhuma: 0,
    atributos: [],
    frasesRuins: [],
    frasesBoas: [],
    comentarios: [],
    omitidosSemIdentidade: 0,
    incompletos,
  };

  const contagem = new Map<string, Map<string, { vitorias: number; derrotas: number; nenhuma: number }>>();
  const confrontos = new Map<string, { total: number; isolados: number }>();
  const conta = (atributo: string, valor: string, campo: "vitorias" | "derrotas" | "nenhuma") => {
    const porValor = contagem.get(atributo) ?? new Map();
    const c = porValor.get(valor) ?? { vitorias: 0, derrotas: 0, nenhuma: 0 };
    c[campo] += 1;
    porValor.set(valor, c);
    contagem.set(atributo, porValor);
  };

  for (const par of pares) {
    const [x, y] = par.cartas;
    const ex = x.escolhasPar?.[avaliador];
    const ey = y.escolhasPar?.[avaliador];
    if (!ex || !ey) continue;
    out.escolhidos += 1;
    if (ex.resultado === "nenhuma") out.nenhuma += 1;
    else if ((ex.resultado === "venceu" ? ex.lado : ey.lado) === "A") out.venceuA += 1;
    else out.venceuB += 1;

    const difere = Object.keys(LETTER_ATRIBUTOS).filter(
      (k) => x.atributos?.[k] && y.atributos?.[k] && x.atributos[k] !== y.atributos[k],
    );
    for (const k of difere) {
      const vx = x.atributos?.[k] as string;
      const vy = y.atributos?.[k] as string;
      if (ex.resultado === "nenhuma") {
        conta(k, vx, "nenhuma");
        conta(k, vy, "nenhuma");
        continue;
      }
      const [vence, perde] = ex.resultado === "venceu" ? [vx, vy] : [vy, vx];
      conta(k, vence, "vitorias");
      conta(k, perde, "derrotas");
      const c = confrontos.get(k) ?? { total: 0, isolados: 0 };
      c.total += 1;
      if (difere.length === 1) c.isolados += 1;
      confrontos.set(k, c);
    }

    const identidade = opts.identidades?.get(par.contactId);
    const limpa = identidade ? (t: string) => anonimizar(t, identidade, opts.outrasEmpresas ?? []) : null;
    for (const [carta, escolha] of [
      [x, ex],
      [y, ey],
    ] as const) {
      for (const f of escolha.frases ?? []) {
        if (!limpa) {
          out.omitidosSemIdentidade += 1;
          continue;
        }
        const lida: FraseLida = {
          frase: limpa(f.frase),
          marca: f.marca,
          resultado: escolha.resultado,
          ...(carta.atributos ? { atributos: carta.atributos } : {}),
        };
        (f.marca === "ruim" ? out.frasesRuins : out.frasesBoas).push(lida);
      }
    }
    // O comentário é do par: está igual nas duas cartas, entra uma vez.
    if (ex.comentario) {
      if (limpa) out.comentarios.push(limpa(ex.comentario));
      else out.omitidosSemIdentidade += 1;
    }
  }

  for (const atributo of Object.keys(LETTER_ATRIBUTOS)) {
    const porValor = contagem.get(atributo);
    if (!porValor) continue;
    const valores: ValorNoConfronto[] = [...porValor.entries()]
      .map(([valor, c]) => ({
        valor,
        rotulo: rotuloValor(atributo, valor),
        ...c,
        estimativa: estimar(c.vitorias, c.vitorias + c.derrotas),
      }))
      .sort((a, b) => b.estimativa.taxa - a.estimativa.taxa || a.valor.localeCompare(b.valor));
    const c = confrontos.get(atributo) ?? { total: 0, isolados: 0 };
    out.atributos.push({
      atributo,
      rotulo: rotuloAtributo(atributo),
      confrontos: c.total,
      isolados: c.isolados,
      valores,
      frase: lerConfronto(atributo, valores, c.total),
    });
  }
  out.atributos.sort((a, b) => b.confrontos - a.confrontos || a.atributo.localeCompare(b.atributo));
  return out;
}

/** O relatório da CLI. Frases e comentários só anonimizados. */
export function relatorioDePares(p: LeituraDePares): string {
  const linhas: string[] = [];
  linhas.push(
    `Pares${p.lote ? ` do lote ${p.lote}` : ""} (${rotuloAvaliador(p.avaliador)}): ${p.escolhidos} de ${p.pares} escolhidos.`,
  );
  if (p.incompletos > 0) linhas.push(`  ${p.incompletos} pares incompletos ficaram de fora (precisam de 2 cartas).`);
  if (p.escolhidos === 0) {
    linhas.push("  Nenhuma escolha ainda. Avalie em /interno/outbound/calibrar e rode de novo.");
    return linhas.join("\n");
  }
  linhas.push(
    `  Escolheu A em ${p.venceuA}, B em ${p.venceuB}; nenhuma serviu em ${p.nenhuma} (${pct(p.nenhuma / p.escolhidos)}).`,
  );
  const decididos = p.venceuA + p.venceuB;
  if (decididos >= 6 && Math.abs(p.venceuA - p.venceuB) / decididos >= 0.4) {
    linhas.push("  Atenção: um lado vence bem mais que o outro. Pode ser viés de posição, não de texto.");
  }
  linhas.push("\n  Quem venceu em cada atributo (só pares em que as duas cartas diferem nele):");
  if (p.atributos.length === 0) linhas.push("    as cartas dos pares não trazem atributos diferentes");
  for (const a of p.atributos) {
    linhas.push(`\n  ${a.rotulo}: ${a.frase}`);
    linhas.push(`    ${a.confrontos} confrontos, ${a.isolados} diferindo só neste atributo.`);
    for (const v of a.valores) {
      const jogos = v.vitorias + v.derrotas;
      linhas.push(
        `    ${v.rotulo.padEnd(18)} venceu ${String(v.vitorias).padStart(2)} de ${String(jogos).padStart(2)}` +
          (jogos > 0 ? `   ${pct(v.estimativa.taxa).padStart(4)}` : "    n/d") +
          (v.nenhuma > 0 ? `   nenhuma serviu em ${v.nenhuma}` : ""),
      );
    }
  }
  linhas.push(`\n  Frases marcadas como ruins: ${p.frasesRuins.length}`);
  for (const f of p.frasesRuins) linhas.push(`    - "${f.frase}" (carta que ${rotuloResultado(f.resultado)})`);
  linhas.push(`\n  Frases marcadas como boas: ${p.frasesBoas.length}`);
  for (const f of p.frasesBoas) linhas.push(`    + "${f.frase}" (carta que ${rotuloResultado(f.resultado)})`);
  if (p.comentarios.length > 0) {
    linhas.push(`\n  Comentários: ${p.comentarios.length}`);
    for (const c of p.comentarios) linhas.push(`    "${c}"`);
  }
  if (p.omitidosSemIdentidade > 0) {
    linhas.push(
      `\n  ${p.omitidosSemIdentidade} textos ficaram de fora porque o contato saiu da base e não dá para anonimizar.`,
    );
  }
  return linhas.join("\n");
}

function rotuloResultado(r: LetterEscolhaPar["resultado"]): string {
  return r === "venceu" ? "venceu" : r === "perdeu" ? "perdeu" : "não serviu, como a outra";
}

/* ─── Comparar avaliadores nos pares ──────────────────────────────────────── */

export interface ParEmDiscordancia {
  par: string;
  /** Assunto do t1 de cada carta, anonimizado (vazio sem identidade). Na ordem do id, não do lado. */
  assuntos: [string, string];
  /** O que cada avaliador escolheu: "1" ou "2" (carta pela ordem acima) ou "nenhuma". */
  escolhas: Record<string, "1" | "2" | "nenhuma">;
}

export interface ComparacaoDePares {
  lote: string | null;
  avaliadores: [string, string];
  /** Pares escolhidos pelos dois. */
  comparados: number;
  concordam: number;
  discordancias: ParEmDiscordancia[];
  leituras: Record<string, LeituraDePares>;
}

/** Onde dois avaliadores escolheram diferente nos mesmos pares. */
export function compararPares(
  letters: readonly CartaDePar[],
  avaliadores: readonly [string, string],
  opts: OpcoesDePreferencias = {},
): ComparacaoDePares {
  const [a, b] = avaliadores;
  if (a === b) throw new Error("Para comparar, passe dois avaliadores diferentes (ex.: luigi,alicia).");
  const lotes = new Set(letters.map((l) => l.lote));
  const porLote = new Map<string, CartaDePar[]>();
  for (const l of letters) porLote.set(l.lote, [...(porLote.get(l.lote) ?? []), l]);
  const out: ComparacaoDePares = {
    lote: lotes.size === 1 ? ([...lotes][0] as string) : null,
    avaliadores: [a, b],
    comparados: 0,
    concordam: 0,
    discordancias: [],
    leituras: { [a]: leituraDePares(letters, a, opts), [b]: leituraDePares(letters, b, opts) },
  };
  const escolhaDe = (par: ParDoLote, nome: string): "1" | "2" | "nenhuma" | undefined => {
    const e = par.cartas[0].escolhasPar?.[nome];
    if (!e || !par.cartas[1].escolhasPar?.[nome]) return undefined;
    if (e.resultado === "nenhuma") return "nenhuma";
    return e.resultado === "venceu" ? "1" : "2";
  };
  for (const doLote of porLote.values()) {
    for (const par of paresDoLote(doLote).pares) {
      const ea = escolhaDe(par, a);
      const eb = escolhaDe(par, b);
      if (!ea || !eb) continue;
      out.comparados += 1;
      if (ea === eb) {
        out.concordam += 1;
        continue;
      }
      const identidade = opts.identidades?.get(par.contactId);
      const limpa = (t: string) => (identidade ? anonimizar(t, identidade, opts.outrasEmpresas ?? []) : "");
      out.discordancias.push({
        par: par.par,
        assuntos: [limpa(par.cartas[0].toques[0]?.assunto ?? ""), limpa(par.cartas[1].toques[0]?.assunto ?? "")],
        escolhas: { [a]: ea, [b]: eb },
      });
    }
  }
  return out;
}

export function relatorioDeComparacaoDePares(c: ComparacaoDePares): string {
  const [a, b] = c.avaliadores;
  const linhas: string[] = [];
  linhas.push(
    `Pares: ${rotuloAvaliador(a)} e ${rotuloAvaliador(b)}${c.lote ? ` no lote ${c.lote}` : ""}, ${c.comparados} escolhidos pelos dois.`,
  );
  if (c.comparados === 0) {
    linhas.push("  Nada para comparar ainda: os dois precisam escolher os mesmos pares.");
    return linhas.join("\n");
  }
  linhas.push(`  Escolheram igual em ${c.concordam} de ${c.comparados} (${pct(c.concordam / c.comparados)}).`);
  if (c.discordancias.length > 0) {
    linhas.push("\n  Pares em que escolheram diferente:");
    const nome = (e: "1" | "2" | "nenhuma") => (e === "nenhuma" ? "nenhuma" : `carta ${e}`);
    for (const d of c.discordancias) {
      linhas.push(`    ${d.par}  1: "${d.assuntos[0]}"  2: "${d.assuntos[1]}"`);
      linhas.push(
        `      ${rotuloAvaliador(a)}: ${nome(d.escolhas[a] ?? "nenhuma")} · ${rotuloAvaliador(b)}: ${nome(d.escolhas[b] ?? "nenhuma")}`,
      );
    }
  }
  for (const nome of [a, b]) {
    const l = c.leituras[nome];
    if (!l) continue;
    const separa = l.atributos.filter((x) => x.confrontos >= MIN_CONFRONTOS);
    linhas.push(`\n  ${rotuloAvaliador(nome)}: ${separa.length === 0 ? "poucos confrontos por atributo." : ""}`);
    for (const x of separa) linhas.push(`    ${x.rotulo}: ${x.frase}`);
    linhas.push(`    Frases ruins marcadas: ${l.frasesRuins.length}; boas: ${l.frasesBoas.length}.`);
  }
  return linhas.join("\n");
}
