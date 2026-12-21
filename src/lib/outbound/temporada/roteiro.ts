import { placarDasCharadas, type RespostaDaCharada } from "./charadas";
import { nomesDosBichos } from "./fase3";
import { gatilhoAtingido } from "./gatilhos";
import type { TotaisDoJogo } from "./jogo";
import { construcoesDoTema, type EstadoDoMundo } from "./mundo";
import {
  EVENTOS,
  preencherSemSobra,
  VEREDITOS,
  type CenaDoTema,
  type EventoDoTema,
  type QuandoDaCena,
  type Tema,
} from "./tema";

/**
 * ROTEIRO (docs/TEMPORADAS.md): cenas que contam uma história ao longo do
 * lote. Uma cena é uma fala do MORK que aparece UMA vez, quando a condição
 * dela acontece, e depois mora no diário. É decoração: aqui só entram a
 * contagem dos eventos da temporada e o que já foi visto; nunca uma nota, um
 * assunto, uma ideia ou uma edição. PURO.
 */

export type GatilhoDaCena = "cartas" | "evento" | "seguidas" | "charada" | "volta" | "fim" | "jogo";
export const GATILHOS_DA_CENA: readonly GatilhoDaCena[] = [
  "cartas",
  "evento",
  "seguidas",
  "charada",
  "volta",
  "fim",
  "jogo",
];

export function gatilhoDe(quando: QuandoDaCena): GatilhoDaCena {
  if ("cartas" in quando) return "cartas";
  if ("evento" in quando) return "evento";
  if ("seguidas" in quando) return "seguidas";
  if ("charada" in quando) return "charada";
  if ("volta" in quando) return "volta";
  if ("fim" in quando) return "fim";
  // Os gatilhos do jogo da vila (pista, caso, missão, troféu...): cena própria, como a de cartas.
  return "jogo";
}

/**
 * Cena PRÓPRIA: tem o momento dela (não pega carona na reação de um evento) e
 * aparece como uma reação só dela. As de `evento` e `seguidas` entram no lugar
 * da fala da reação do evento.
 */
export function cenaPropria(cena: Pick<CenaDoTema, "quando">): boolean {
  const g = gatilhoDe(cena.quando);
  return g !== "evento" && g !== "seguidas";
}

type Veredito = (typeof VEREDITOS)[number];

/** O que fica salvo de cada cena vista. */
export interface CenaVista {
  /** Quando ela viu (a primeira vez). */
  em: string;
  /** Só na cena de volta, que repete: a última vez. */
  ultima?: string;
  /** A fala como apareceu, com os números daquele momento (é o que o diário mostra). */
  fala?: string;
}

/** O mesmo veredito em cartas seguidas: só a contagem do evento, nunca a nota de uma carta. */
export interface SequenciaDeVereditos {
  evento: Veredito;
  n: number;
  /** A sequência como estava antes da carta atual (para quando ela troca o veredito da mesma carta). */
  antes?: { evento: Veredito; n: number };
}

export interface EstadoDoRoteiro {
  casa?: string;
  cenas: Readonly<Record<string, CenaVista>>;
  /** Quantas vezes cada evento aconteceu na temporada. */
  vezes: Readonly<Partial<Record<EventoDoTema, number>>>;
  sequencia?: SequenciaDeVereditos;
  /** Cartas avaliadas no último "Próxima". */
  avancadas: number;
  charadas: Readonly<Record<string, RespostaDaCharada>>;
}

/** A ação que acabou de acontecer, vista pelo roteiro. */
export type AcaoDoRoteiro =
  | { tipo: EventoDoTema; troca?: boolean }
  | { tipo: "avancou" }
  | { tipo: "charada" }
  | { tipo: "volta" }
  | { tipo: "outra" };

/* ─── Leitura com defesa ──────────────────────────────────────────────────── */

const ID_RE = /^[a-z0-9-]{1,40}$/;
const CENAS_MAX = 60;
export const FALA_SALVA_MAX = 400;

const iso = (v: unknown): string | undefined =>
  typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : undefined;
const inteiroEntre = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= min ? Math.min(max, v) : undefined;
const veredito = (v: unknown): Veredito | undefined => VEREDITOS.find((x) => x === v);

export function lerCenas(raw: unknown): Record<string, CenaVista> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, CenaVista> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, CENAS_MAX)) {
    if (!ID_RE.test(id) || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const r = v as Record<string, unknown>;
    const em = iso(r.em);
    if (!em) continue;
    const ultima = iso(r.ultima);
    const fala = typeof r.fala === "string" ? r.fala.replace(/\s+/g, " ").trim().slice(0, FALA_SALVA_MAX) : "";
    out[id] = { em, ...(ultima ? { ultima } : {}), ...(fala ? { fala } : {}) };
  }
  return out;
}

export function lerVezes(raw: unknown): Partial<Record<EventoDoTema, number>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Partial<Record<EventoDoTema, number>> = {};
  for (const e of EVENTOS) {
    const n = inteiroEntre((raw as Record<string, unknown>)[e], 1, 9999);
    if (n) out[e] = n;
  }
  return out;
}

export function lerSequencia(raw: unknown): SequenciaDeVereditos | undefined {
  const par = (v: unknown): { evento: Veredito; n: number } | undefined => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
    const r = v as Record<string, unknown>;
    const evento = veredito(r.evento);
    const n = inteiroEntre(r.n, 1, 999);
    return evento && n ? { evento, n } : undefined;
  };
  const atual = par(raw);
  if (!atual) return undefined;
  const antes = par((raw as Record<string, unknown>).antes);
  return { ...atual, ...(antes ? { antes } : {}) };
}

/* ─── Contagem e escolha da cena ──────────────────────────────────────────── */

/** A ação entra na conta da temporada: vezes do evento, vereditos seguidos, cartas avançadas. */
export function contarAcao<T extends EstadoDoRoteiro>(estado: T, acao: AcaoDoRoteiro, avaliadas: number): T {
  if (acao.tipo === "avancou") {
    const avancadas = Math.max(estado.avancadas, Math.min(500, Math.max(0, Math.floor(avaliadas))));
    return avancadas === estado.avancadas ? estado : { ...estado, avancadas };
  }
  if (acao.tipo === "charada" || acao.tipo === "volta" || acao.tipo === "outra") return estado;
  const evento = acao.tipo;
  const vezes = { ...estado.vezes, [evento]: Math.min(9999, (estado.vezes[evento] ?? 0) + 1) };
  const v = veredito(evento);
  if (!v) return { ...estado, vezes };
  // Trocar o veredito da MESMA carta não soma uma carta: a conta volta para antes dela.
  const s = estado.sequencia;
  const base = acao.troca && s ? s.antes : s ? { evento: s.evento, n: s.n } : undefined;
  const n = base && base.evento === v ? Math.min(999, base.n + 1) : 1;
  return { ...estado, vezes, sequencia: { evento: v, n, ...(base ? { antes: base } : {}) } };
}

const mesmoDia = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export interface MomentoDoRoteiro {
  /** Cartas com nota DEPOIS da ação. */
  avaliadas: number;
  total: number;
  agora: Date;
  /** As contas do jogo da vila, para as cenas com gatilho dele (temporada/jogo.ts). */
  jogo?: TotaisDoJogo | undefined;
}

/** A condição da cena vale agora? (sem olhar se ela já foi vista) */
function condicaoVale(cena: CenaDoTema, estado: EstadoDoRoteiro, acao: AcaoDoRoteiro, m: MomentoDoRoteiro): boolean {
  if (cena.casa && cena.casa !== estado.casa) return false;
  const q = cena.quando;
  // Cartas FECHADAS: neste "Próxima", as avaliadas; em qualquer outra ação, as do último "Próxima".
  // É o que faz a cena de momento único (cartas, fim, charada) que perdeu a vez valer na ação seguinte.
  const base = { cartas: acao.tipo === "avancou" ? m.avaliadas : estado.avancadas, total: m.total };
  if ("cartas" in q || "fim" in q || "charada" in q) return gatilhoAtingido(q, estado, base);
  if ("evento" in q) return acao.tipo === q.evento && gatilhoAtingido(q, estado, base);
  if ("seguidas" in q) {
    return acao.tipo === q.veredito && estado.sequencia?.evento === q.veredito && estado.sequencia.n >= q.seguidas;
  }
  if ("volta" in q) return false;
  // Gatilho do jogo: vale enquanto valer (como o de cartas), e sai na primeira ação depois disso.
  return gatilhoAtingido(q, estado, { ...base, jogo: m.jogo });
}

/**
 * A cena de VOLTA da vez: no máximo uma por dia (somando todas as de volta);
 * primeiro as que ela ainda não viu, na ordem do tema, depois a vista há mais tempo.
 */
function cenaDeVolta(cenas: readonly CenaDoTema[], estado: EstadoDoRoteiro, m: MomentoDoRoteiro) {
  if (m.total <= 0 || m.avaliadas <= 0 || m.avaliadas >= m.total) return undefined;
  const voltas = cenas.filter((c) => "volta" in c.quando && (!c.casa || c.casa === estado.casa));
  const ultima = (c: CenaDoTema) => estado.cenas[c.id]?.ultima ?? estado.cenas[c.id]?.em;
  if (voltas.some((c) => ultima(c) && mesmoDia(new Date(ultima(c) as string), m.agora))) return undefined;
  const nova = voltas.find((c) => !estado.cenas[c.id]);
  if (nova) return nova;
  return [...voltas].sort((a, b) => Date.parse(ultima(a) as string) - Date.parse(ultima(b) as string))[0];
}

/**
 * A cena desta ação: no máximo UMA, a primeira na ordem do tema entre as que
 * casam e ainda não foram vistas. A que perdeu a vez espera a condição dela
 * valer de novo (as de cartas, fim e charada valem já na ação seguinte).
 * O estado já precisa ter a ação contada (`contarAcao`).
 */
export function cenaDaVez(
  estado: EstadoDoRoteiro,
  acao: AcaoDoRoteiro,
  momento: MomentoDoRoteiro,
  tema: Pick<Tema, "roteiro">,
): CenaDoTema | undefined {
  const cenas = tema.roteiro?.cenas ?? [];
  if (cenas.length === 0) return undefined;
  const volta = acao.tipo === "volta" ? cenaDeVolta(cenas, estado, momento) : undefined;
  return cenas.find((c) =>
    "volta" in c.quando ? c === volta : !estado.cenas[c.id] && condicaoVale(c, estado, acao, momento),
  );
}

/** A cena foi vista: entra no diário com a fala como apareceu. */
export function verCena<T extends EstadoDoRoteiro>(estado: T, cena: Pick<CenaDoTema, "id">, fala: string, agora: Date) {
  const quando = agora.toISOString();
  const antes = estado.cenas[cena.id];
  const salva = fala.replace(/\s+/g, " ").trim().slice(0, FALA_SALVA_MAX);
  const vista: CenaVista = antes
    ? { ...antes, ultima: quando, ...(salva ? { fala: salva } : {}) }
    : { em: quando, ...(salva ? { fala: salva } : {}) };
  return { ...estado, cenas: { ...estado.cenas, [cena.id]: vista } } as T;
}

/* ─── Marcadores ──────────────────────────────────────────────────────────── */

/** Quantas cenas do tema ela já viu. */
export function cenasVistas(estado: Pick<EstadoDoRoteiro, "cenas">, tema: Pick<Tema, "roteiro">): number {
  return (tema.roteiro?.cenas ?? []).filter((c) => estado.cenas[c.id]).length;
}

/** Quantas construções do mundo já ficaram prontas (pelo registro do documento). */
export function construcoesRegistradas(
  estado: { casa?: string; mundo?: EstadoDoMundo },
  tema: Pick<Tema, "mundo">,
): number {
  const prontas = new Set(estado.mundo?.feitas ?? []);
  return construcoesDoTema(estado, tema).filter((c) => prontas.has(c.id)).length;
}

/**
 * Os marcadores que a temporada inteira divide (falas das cenas, recado final,
 * bilhetes do paraquedas): {nome}, {total}, {casa}, {kg}, {bichos} (e
 * {bicho1}...), {charadasCertas}, {charadasTotal}, {figurinhas}, {cenas},
 * {construcoes} (quantas construções do mundo ficaram prontas) e {mundo} (o nome).
 * Sempre com valor: número vira "0" e nome ausente vira texto vazio.
 */
export function valoresDaTemporada(
  estado: Pick<EstadoDoRoteiro, "casa" | "cenas" | "charadas"> & {
    figurinhas: Readonly<Record<string, number>>;
    bichos: readonly string[];
    mundo?: EstadoDoMundo;
  },
  tema: Pick<Tema, "casas" | "bichinhos" | "charadas" | "figurinhas" | "roteiro" | "mundo">,
  base: { nome: string; total: number; /** Já formatado ("2,5 kg"); ausente = tema sem doação. */ kg?: string },
): Record<string, string | number> {
  const charadas = placarDasCharadas(estado, tema);
  return {
    nome: base.nome,
    total: base.total,
    casa: tema.casas?.find((c) => c.id === estado.casa)?.nome ?? "",
    kg: base.kg ?? "",
    ...nomesDosBichos(estado, tema),
    charadasCertas: charadas.certas,
    charadasTotal: charadas.total,
    figurinhas: tema.figurinhas.filter((f) => (estado.figurinhas[f.id] ?? 0) > 0).length,
    cenas: cenasVistas(estado, tema),
    construcoes: construcoesRegistradas(estado, tema),
    mundo: tema.mundo?.nome ?? "",
  };
}

/** A fala da cena com os marcadores; o que não tem valor some (nunca "{chave}" cru). */
export function falaDaCena(cena: Pick<CenaDoTema, "fala">, valores: Readonly<Record<string, string | number>>): string {
  return preencherSemSobra(cena.fala, valores);
}

/* ─── Diário ──────────────────────────────────────────────────────────────── */

export interface CenaNoDiario {
  id: string;
  fala: string;
  arte?: string;
  em: string;
}

export interface GrupoDoDiario {
  /** Ausente: cenas vistas antes de qualquer capítulo. */
  capitulo?: string;
  cenas: CenaNoDiario[];
}

/**
 * O diário: só as cenas JÁ vistas (sem spoiler), na ordem em que ela viu,
 * agrupadas por capítulo. Cena sem capítulo entra no grupo da anterior.
 */
export function diarioDoRoteiro(
  estado: Pick<EstadoDoRoteiro, "cenas">,
  tema: Pick<Tema, "roteiro">,
  valores: Readonly<Record<string, string | number>> = {},
): GrupoDoDiario[] {
  const vistas = (tema.roteiro?.cenas ?? [])
    .map((cena, i) => ({ cena, i, vista: estado.cenas[cena.id] }))
    .filter((x): x is { cena: CenaDoTema; i: number; vista: CenaVista } => Boolean(x.vista))
    .sort((a, b) => Date.parse(a.vista.em) - Date.parse(b.vista.em) || a.i - b.i);
  const grupos: GrupoDoDiario[] = [];
  let atual: string | undefined;
  for (const { cena, vista } of vistas) {
    atual = cena.capitulo ? preencherSemSobra(cena.capitulo, valores) || atual : atual;
    const rotulo = atual;
    let grupo = grupos.find((g) => g.capitulo === rotulo);
    if (!grupo) {
      grupo = { ...(rotulo ? { capitulo: rotulo } : {}), cenas: [] };
      grupos.push(grupo);
    }
    grupo.cenas.push({
      id: cena.id,
      fala: vista.fala ?? falaDaCena(cena, valores),
      ...(cena.arte ? { arte: cena.arte } : {}),
      em: vista.em,
    });
  }
  return grupos;
}
