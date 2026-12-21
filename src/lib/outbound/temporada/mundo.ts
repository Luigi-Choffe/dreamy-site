import { gatilhoAtingido, type EstadoDosGatilhos } from "./gatilhos";
import { contextoDoJogo, type TemaDoJogo } from "./jogo";
import {
  preencherSemSobra,
  type CasaDoTema,
  type ConstrucaoDoTema,
  type MoradorDoTema,
  type QuandoDoMundo,
  type SeletorDoTema,
  type Tema,
} from "./tema";

/**
 * MUNDO (docs/TEMPORADAS.md): o mini mundo que cresce com o trabalho. Aqui só
 * as contas: o que já foi construído, quem mora lá, fome e carinho, o terreno
 * e a votação do seletor de casa. O que existe é DERIVADO do que a temporada
 * já guarda (cartas fechadas, vezes dos eventos, figurinhas, charadas, casa);
 * o documento só guarda a ORDEM em que as construções ficaram prontas, as
 * barras e a faixa recolhida. Nunca uma nota, um assunto ou uma edição. PURO.
 */

/* ─── Estado ──────────────────────────────────────────────────────────────── */

export interface BarrasDoMorador {
  /** 0 (com fome) a 100 (de barriga cheia). */
  fome: number;
  /** 0 a 100. */
  carinho: number;
}

export interface EstadoDoMundo {
  /** Ids das construções prontas, na ordem em que ficaram prontas (a última é a mais nova). */
  feitas: string[];
  /** Só de quem já teve a barra mexida; os outros valem o começo (`BARRAS_INICIAIS`). */
  barras: Record<string, BarrasDoMorador>;
  /** No celular, ela recolheu a faixa. */
  recolhida?: boolean;
}

export const BARRAS_INICIAIS: BarrasDoMorador = Object.freeze({ fome: 90, carinho: 75 });
/** Quanto cada coisa mexe nas barras. A fome e o carinho descem por CARTA, nunca pelo relógio. */
export const REGRAS_DAS_BARRAS = Object.freeze({
  fomePorCarta: -5,
  carinhoPorCarta: -2,
  porcao: 40,
  carinho: 30,
  /** Abaixo disto a fome está "baixa" (só vale a frase discreta; nada de ruim acontece). */
  fomeBaixa: 25,
});

const ID_RE = /^[a-z0-9-]{1,40}$/;
const barra = (v: unknown, padrao: number) =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : padrao;

export function lerMundo(raw: unknown): EstadoDoMundo {
  const vazio: EstadoDoMundo = { feitas: [], barras: {} };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return vazio;
  const r = raw as Record<string, unknown>;
  const feitas = Array.isArray(r.feitas)
    ? [...new Set(r.feitas.filter((id): id is string => typeof id === "string" && ID_RE.test(id)))].slice(0, 60)
    : [];
  const barras: Record<string, BarrasDoMorador> = {};
  if (r.barras && typeof r.barras === "object" && !Array.isArray(r.barras)) {
    for (const [id, v] of Object.entries(r.barras as Record<string, unknown>).slice(0, 20)) {
      if (!ID_RE.test(id) || !v || typeof v !== "object" || Array.isArray(v)) continue;
      const b = v as Record<string, unknown>;
      barras[id] = { fome: barra(b.fome, BARRAS_INICIAIS.fome), carinho: barra(b.carinho, BARRAS_INICIAIS.carinho) };
    }
  }
  return { feitas, barras, ...(r.recolhida === true ? { recolhida: true } : {}) };
}

/** O que o mundo lê do documento da temporada. */
export interface EstadoParaOMundo extends EstadoDosGatilhos {
  casa?: string;
  /** Cartas avaliadas no último "Próxima". */
  avancadas: number;
  mundo: EstadoDoMundo;
}

export interface BaseDoMundo {
  /** Cartas FECHADAS agora, pela conta real da tela (nota dada e "Próxima" dado). */
  fechadas: number;
  total: number;
}

/** As cartas fechadas nunca voltam atrás: vale a maior entre a conta da tela e a do último "Próxima". */
/** O tema visto pelo mundo: o bloco `mundo` e, se houver, as peças do jogo (para os gatilhos dele). */
type TemaDoMundo = Pick<Tema, "mundo"> & TemaDoJogo;

const baseDosGatilhos = (estado: EstadoParaOMundo, base: BaseDoMundo, tema: TemaDoMundo) => ({
  cartas: Math.max(estado.avancadas, Math.max(0, Math.floor(base.fechadas))),
  total: base.total,
  // Gatilhos do jogo (pista, caso, missão, troféu): as contas que dependem do tema.
  jogo: contextoDoJogo(estado, base, tema),
});

const atingido = (q: QuandoDoMundo | undefined, estado: EstadoParaOMundo, base: BaseDoMundo, tema: TemaDoMundo) =>
  q === undefined ? undefined : gatilhoAtingido(q, estado, baseDosGatilhos(estado, base, tema));

/* ─── Construções ─────────────────────────────────────────────────────────── */

/** As construções que valem para a casa dela, na ordem do terreno. */
export function construcoesDoTema(estado: { casa?: string }, tema: TemaDoMundo): ConstrucaoDoTema[] {
  return (tema.mundo?.construcoes ?? []).filter((c) => !c.casa || c.casa === estado.casa);
}

/**
 * As construções PRONTAS, da mais antiga para a mais nova: primeiro as que o
 * documento registrou (na ordem em que ficaram prontas), depois as que o
 * estado já garante e ainda não foram registradas (tema novo no meio do lote),
 * na ordem do terreno. É o que a tela mostra ao abrir, sem animação.
 */
export function construcoesFeitas(estado: EstadoParaOMundo, base: BaseDoMundo, tema: TemaDoMundo): ConstrucaoDoTema[] {
  const doTema = construcoesDoTema(estado, tema);
  const porId = new Map(doTema.map((c) => [c.id, c]));
  const registradas = estado.mundo.feitas.map((id) => porId.get(id)).filter((c): c is ConstrucaoDoTema => Boolean(c));
  const jaFoi = new Set(registradas.map((c) => c.id));
  return [...registradas, ...doTema.filter((c) => !jaFoi.has(c.id) && atingido(c.quando, estado, base, tema))];
}

/** Registra no documento o que ficou pronto e diz o que é NOVO (o que ainda não estava registrado). */
export function registrarConstrucoes<T extends EstadoParaOMundo>(
  estado: T,
  base: BaseDoMundo,
  tema: TemaDoMundo,
): { estado: T; novas: ConstrucaoDoTema[] } {
  const antes = new Set(estado.mundo.feitas);
  const feitas = construcoesFeitas(estado, base, tema);
  const novas = feitas.filter((c) => !antes.has(c.id));
  if (novas.length === 0) return { estado, novas };
  return { estado: { ...estado, mundo: { ...estado.mundo, feitas: feitas.map((c) => c.id) } }, novas };
}

export interface ResumoDoMundo {
  feitas: number;
  total: number;
  faltam: number;
  /** O nome da construção mais nova. */
  maisNova?: string;
  /** Para o leitor de tela: "Mundo: 5 de 20 construções; a mais nova: X". */
  texto: string;
}

export function resumoDoMundo(estado: EstadoParaOMundo, base: BaseDoMundo, tema: TemaDoMundo): ResumoDoMundo {
  const feitas = construcoesFeitas(estado, base, tema);
  const total = construcoesDoTema(estado, tema).length;
  const maisNova = feitas.at(-1)?.nome;
  const nome = tema.mundo?.nome ?? "Mundo";
  return {
    feitas: feitas.length,
    total,
    faltam: Math.max(0, total - feitas.length),
    ...(maisNova ? { maisNova } : {}),
    texto: `${nome}: ${feitas.length} de ${total} ${total === 1 ? "construção" : "construções"}${
      maisNova ? `; a mais nova: ${maisNova}` : ""
    }.`,
  };
}

/* ─── Terreno ─────────────────────────────────────────────────────────────── */

/**
 * As medidas do diorama em UNIDADES (a tela escolhe quantos pixels vale uma):
 * a construção tem `tamanho` unidades de altura e a largura da arte dela; o
 * morador tem `ALTURA_DO_MORADOR`.
 */
export const MEDIDAS_DO_MUNDO = Object.freeze({
  /** Altura do diorama: o chão, quatro unidades de construção e uma folga de céu. */
  altura: 5.5,
  chao: 0.9,
  morador: 1.4,
  margem: 1,
  vao: 0.55,
  /** "fundo" fica um pouco menor e mais alto no horizonte. */
  escalaDoFundo: 0.86,
});

/** Largura sobre altura de um SVG (pelo viewBox, ou por width e height); sem nada disso, quadrado. */
export function proporcaoDoSvg(svg: string | undefined): number {
  if (!svg) return 1;
  const abertura = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  const vb = /viewBox\s*=\s*["']\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)\s*["']/i.exec(abertura);
  const medida = (nome: string) => Number(new RegExp(`\\b${nome}\\s*=\\s*["']([\\d.]+)`, "i").exec(abertura)?.[1]);
  const w = vb ? Number(vb[1]) : medida("width");
  const h = vb ? Number(vb[2]) : medida("height");
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 1;
  return Math.max(0.25, Math.min(4, w / h));
}

export interface LoteDoMundo {
  id: string;
  /** Borda esquerda, em unidades. */
  x: number;
  largura: number;
  altura: number;
}

/** O terreno: um lote por construção, da esquerda para a direita, na ordem do tema (pronta ou não). */
export function terrenoDoMundo(
  construcoes: ReadonlyArray<Pick<ConstrucaoDoTema, "id" | "tamanho" | "camada">>,
  proporcoes: Readonly<Record<string, number>> = {},
): { lotes: LoteDoMundo[]; comprimento: number } {
  const lotes: LoteDoMundo[] = [];
  let x: number = MEDIDAS_DO_MUNDO.margem;
  for (const c of construcoes) {
    const escala = c.camada === "fundo" ? MEDIDAS_DO_MUNDO.escalaDoFundo : 1;
    const altura = c.tamanho * escala;
    const largura = Math.max(0.8, altura * (proporcoes[c.id] ?? 1));
    lotes.push({ id: c.id, x, largura, altura });
    x += largura + MEDIDAS_DO_MUNDO.vao;
  }
  return { lotes, comprimento: x - MEDIDAS_DO_MUNDO.vao + MEDIDAS_DO_MUNDO.margem };
}

/* ─── Moradores e necessidades ────────────────────────────────────────────── */

/** Quem mora no mundo agora: já chegou (`quando`) e ainda não foi embora (`ate`). */
export function moradoresPresentes(estado: EstadoParaOMundo, base: BaseDoMundo, tema: TemaDoMundo): MoradorDoTema[] {
  return (tema.mundo?.moradores ?? []).filter(
    (m) => atingido(m.quando, estado, base, tema) !== false && atingido(m.ate, estado, base, tema) !== true,
  );
}

/** O nome do morador: aceita {bicho1}, {bicho2}, {bicho3} e {nome}. */
export function nomeDoMorador(
  morador: Pick<MoradorDoTema, "nome">,
  valores: Readonly<Record<string, string | number>>,
) {
  return preencherSemSobra(morador.nome, valores) || morador.nome.replace(/\{\w*\}/g, "").trim();
}

const temBarras = (m: MoradorDoTema, tema: TemaDoMundo) => Boolean(tema.mundo?.necessidades && m.necessidades);

export function barrasDe(estado: { mundo: EstadoDoMundo }, id: string): BarrasDoMorador {
  return estado.mundo.barras[id] ?? BARRAS_INICIAIS;
}

export type Humor = "alto" | "medio" | "baixo";

/** A cor do losango: alto (verde), médio (amarelo), baixo (laranja). Sem barras, alto. */
export function humorDe(barras: BarrasDoMorador | undefined): Humor {
  if (!barras) return "alto";
  const media = (barras.fome + barras.carinho) / 2;
  return media >= 60 ? "alto" : media >= 30 ? "medio" : "baixo";
}

/** O humor do mundo inteiro (o do mascote): a média de quem tem barras. */
export function humorDoMundo(
  estado: { mundo: EstadoDoMundo },
  presentes: readonly MoradorDoTema[],
  tema: TemaDoMundo,
): Humor {
  const comBarras = presentes.filter((m) => temBarras(m, tema)).map((m) => barrasDe(estado, m.id));
  if (comBarras.length === 0) return "alto";
  const soma = comBarras.reduce((s, b) => ({ fome: s.fome + b.fome, carinho: s.carinho + b.carinho }), {
    fome: 0,
    carinho: 0,
  });
  return humorDe({ fome: soma.fome / comBarras.length, carinho: soma.carinho / comBarras.length });
}

function mexerNasBarras<T extends { mundo: EstadoDoMundo }>(
  estado: T,
  ids: readonly string[],
  delta: { fome?: number; carinho?: number },
): T {
  if (ids.length === 0) return estado;
  const barras = { ...estado.mundo.barras };
  for (const id of ids) {
    const b = barras[id] ?? BARRAS_INICIAIS;
    barras[id] = {
      fome: barra(b.fome + (delta.fome ?? 0), b.fome),
      carinho: barra(b.carinho + (delta.carinho ?? 0), b.carinho),
    };
  }
  return { ...estado, mundo: { ...estado.mundo, barras } };
}

/** Mais uma carta fechada: a fome desce um pouco e o carinho, bem devagar. Só para quem está no mundo. */
export function passarCarta<T extends EstadoParaOMundo>(estado: T, base: BaseDoMundo, tema: TemaDoMundo): T {
  const ids = moradoresPresentes(estado, base, tema)
    .filter((m) => temBarras(m, tema))
    .map((m) => m.id);
  return mexerNasBarras(estado, ids, {
    fome: REGRAS_DAS_BARRAS.fomePorCarta,
    carinho: REGRAS_DAS_BARRAS.carinhoPorCarta,
  });
}

/** Quem come quando ela serve uma porção: os moradores ligados a um bichinho; sem nenhum ligado, todos. */
export function quemCome(presentes: readonly MoradorDoTema[], tema: TemaDoMundo): MoradorDoTema[] {
  const comBarras = presentes.filter((m) => temBarras(m, tema));
  const ligados = comBarras.filter((m) => m.bichinho !== undefined);
  return ligados.length > 0 ? ligados : comBarras;
}

export function alimentarMoradores<T extends EstadoParaOMundo>(estado: T, base: BaseDoMundo, tema: TemaDoMundo): T {
  const ids = quemCome(moradoresPresentes(estado, base, tema), tema).map((m) => m.id);
  return mexerNasBarras(estado, ids, { fome: REGRAS_DAS_BARRAS.porcao });
}

/** Carinho num morador: a barra sobe. Morador sem barras (ou que não é do tema) não muda nada. */
export function fazerCarinho<T extends { mundo: EstadoDoMundo }>(estado: T, id: string, tema: TemaDoMundo): T {
  const m = tema.mundo?.moradores.find((x) => x.id === id);
  if (!m || !temBarras(m, tema)) return estado;
  return mexerNasBarras(estado, [id], { carinho: REGRAS_DAS_BARRAS.carinho });
}

/** A frase do carinho, em rodízio pela vez. Marcador: {morador}. */
export function fraseDoCarinho(tema: TemaDoMundo, morador: string, vez: number): string {
  const frases = tema.mundo?.necessidades?.carinhoFeito ?? [];
  if (frases.length === 0) return "";
  return preencherSemSobra(frases[Math.abs(vez) % frases.length] as string, { morador });
}

/** Quem está com a fome baixa (para a frase discreta `comFome`). */
export function quemTemFome(estado: { mundo: EstadoDoMundo }, presentes: readonly MoradorDoTema[], tema: TemaDoMundo) {
  return presentes.filter((m) => temBarras(m, tema) && barrasDe(estado, m.id).fome < REGRAS_DAS_BARRAS.fomeBaixa);
}

/* ─── Seletor de casa (abertura) ──────────────────────────────────────────── */

/**
 * A casa que o seletor anuncia: a mais votada pelas respostas. Empate: a do
 * `desempate`, se ela estiver entre as empatadas; senão, a primeira das
 * empatadas na ordem do tema. Sem voto válido, o `desempate` (ou a primeira casa).
 */
export function casaDoSeletor(
  votos: readonly string[],
  seletor: Pick<SeletorDoTema, "desempate">,
  casas: ReadonlyArray<Pick<CasaDoTema, "id">>,
): string | undefined {
  if (casas.length === 0) return undefined;
  const contagem = new Map<string, number>(casas.map((c) => [c.id, 0]));
  for (const v of votos) if (contagem.has(v)) contagem.set(v, (contagem.get(v) ?? 0) + 1);
  const maior = Math.max(...contagem.values());
  const empatadas = casas.filter((c) => contagem.get(c.id) === maior).map((c) => c.id);
  if (seletor.desempate && empatadas.includes(seletor.desempate)) return seletor.desempate;
  return empatadas[0];
}
