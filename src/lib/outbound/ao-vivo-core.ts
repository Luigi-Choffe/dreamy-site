import type { AjustesDoTime } from "./ajustes-core";
import type { Ensinamento } from "./ensinar-core";
import { cadeiraDaDemanda } from "./team-bi";
import { TEAM, type SeatSlug } from "./team";
import type { AgentActivity, CrmTask, Demand, InboxItem, Letter, Pesquisa, ReplyClass, SendRecord } from "./types";

/**
 * AO VIVO (etapa 6 do Aquário interativo, docs/AQUARIO-INTERATIVO.md): eventos
 * REAIS derivados do store, para o palco acender com o que de fato aconteceu.
 * Puro e testado: o endpoint `GET /api/outbound/ao-vivo` só carrega as coleções
 * e chama `derivarEventos` + `eventosDepois`.
 *
 * Sem PII: nenhum e-mail, nome de contato ou texto de mensagem entra no evento.
 * Só lote, contagem, cadeira, empresa pesquisada e o título da demanda (com
 * e-mail, link e telefone redigidos).
 *
 * Cartas, críticas, pesquisas, respostas e toques chegam em rajadas (um import
 * grava 25 cartas no mesmo instante): agrupam por lote e minuto, e a contagem
 * entra no id. Se o grupo crescer depois, sai um evento novo com a contagem
 * nova, nunca um evento perdido.
 */

export type TipoDeEvento =
  | "carta_importada"
  | "carta_aprovada"
  | "carta_enviada"
  | "critica"
  | "pesquisa"
  | "resposta_nova"
  | "resposta_classificada"
  | "demanda_criada"
  | "demanda_concluida"
  | "linkedin"
  | "pausa"
  | "retomada"
  | "ajuste"
  | "ensinamento"
  /** Só no modo demonstração (demo-vivo.ts): fala curta de um agente para outro. Nunca derivada do store real. */
  | "conversa";

export interface EventoAoVivo {
  id: string;
  /** ISO do momento do evento (o mais recente do grupo). */
  em: string;
  tipo: TipoDeEvento;
  /** Quem age (o corpo que se mexe no palco). */
  agente: SeatSlug;
  /** Para onde vai o movimento: outra cadeira ou o card "Ações". */
  para?: SeatSlug | "acoes";
  /** Uma linha, em pt-BR, sem PII. */
  texto: string;
  /** Caminho do console onde o trabalho está (sem `demo=1`: o cliente acrescenta). */
  href?: string;
}

export interface FonteAoVivo {
  letters: ReadonlyArray<Pick<Letter, "id" | "lote" | "createdAt" | "aprovadaEm" | "critica" | "simulada">>;
  sends: ReadonlyArray<Pick<SendRecord, "id" | "letterId" | "sentAt" | "status">>;
  inbox: ReadonlyArray<Pick<InboxItem, "id" | "tipo" | "registradaEm" | "classificadaEm" | "classificacao">>;
  demands: ReadonlyArray<
    Pick<Demand, "id" | "title" | "kind" | "cadeira" | "status" | "createdAt" | "doneAt" | "createdBy">
  >;
  tasks: ReadonlyArray<Pick<CrmTask, "id" | "kind" | "status" | "doneAt">>;
  pesquisas: ReadonlyArray<Pick<Pesquisa, "id" | "empresa" | "atualizadoEm">>;
  activities: ReadonlyArray<Pick<AgentActivity, "id" | "summary" | "at">>;
  ajustes?: Pick<AjustesDoTime, "historico">;
  ensinamentos: ReadonlyArray<Pick<Ensinamento, "id" | "em" | "por" | "agente" | "tipo">>;
}

const NOMES = new Map<string, string>(TEAM.map((s) => [s.slug, s.nome]));
const nomeDe = (slug: string): string => NOMES.get(slug) ?? slug.toUpperCase();

const ROTULO_CLASSE: Record<ReplyClass, string> = {
  interested: "interessado",
  not_now: "agora não",
  referral: "indicação",
  negative: "sem interesse",
  ooo: "ausente",
  other: "outro",
};

/** E-mail, link e telefone viram marcadores; corta no limite com reticências. */
export function redigirLinha(texto: string, max = 70): string {
  const limpo = texto
    .replace(/\S+@\S+/g, "[contato]")
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, "[link]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[telefone]")
    .replace(/\s+/g, " ")
    .trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1).trimEnd()}…` : limpo;
}

function plural(n: number, um: string, varios: string): string {
  return n === 1 ? `1 ${um}` : `${n} ${varios}`;
}

const valido = (iso: string | undefined): iso is string => typeof iso === "string" && !Number.isNaN(Date.parse(iso));
const minuto = (iso: string) => new Date(Date.parse(iso)).toISOString().slice(0, 16);

/** Agrupa por chave (lote, minuto...) e devolve contagem, o instante mais recente e um item de exemplo. */
function agrupar<T>(itens: Iterable<T>, chave: (item: T) => { grupo: string; em: string } | null) {
  const grupos = new Map<string, { em: string; n: number; itens: T[] }>();
  for (const item of itens) {
    const k = chave(item);
    if (!k) continue;
    const g = grupos.get(k.grupo) ?? { em: k.em, n: 0, itens: [] };
    g.n += 1;
    g.itens.push(item);
    if (k.em > g.em) g.em = k.em;
    grupos.set(k.grupo, g);
  }
  return grupos;
}

const ENVIADO = new Set(["sent", "delivered", "bounced", "complained"]);

/** Todos os eventos que o store sustenta hoje, em ordem (em, id) crescente. */
export function derivarEventos(fonte: FonteAoVivo): EventoAoVivo[] {
  const eventos: EventoAoVivo[] = [];
  const iso = (s: string) => new Date(Date.parse(s)).toISOString();

  // Cartas importadas: o NIX entrega ao MORK.
  for (const [grupo, g] of agrupar(fonte.letters, (l) =>
    valido(l.createdAt) ? { grupo: `${l.lote}:${minuto(l.createdAt)}`, em: iso(l.createdAt) } : null,
  )) {
    const lote = g.itens[0]!.lote;
    eventos.push({
      id: `carta_importada:${grupo}:${g.n}`,
      em: g.em,
      tipo: "carta_importada",
      agente: "verbo",
      para: "mork",
      texto: `${plural(g.n, "carta importada", "cartas importadas")} no lote ${lote}`,
      href: `/interno/outbound/calibrar?lote=${encodeURIComponent(lote)}`,
    });
  }

  // Aprovadas (o "aprovo" do Luigi, na CLI).
  for (const [grupo, g] of agrupar(fonte.letters, (l) =>
    valido(l.aprovadaEm) ? { grupo: `${l.lote}:${minuto(l.aprovadaEm)}`, em: iso(l.aprovadaEm) } : null,
  )) {
    eventos.push({
      id: `carta_aprovada:${grupo}:${g.n}`,
      em: g.em,
      tipo: "carta_aprovada",
      agente: "mork",
      texto: `${plural(g.n, "carta aprovada", "cartas aprovadas")} no lote ${g.itens[0]!.lote}`,
    });
  }

  // Enviadas: do MORK para o card "Ações".
  const loteDaCarta = new Map(fonte.letters.map((l) => [l.id, l.lote]));
  for (const [grupo, g] of agrupar(fonte.sends, (s) => {
    if (!s.letterId || !valido(s.sentAt) || !ENVIADO.has(s.status)) return null;
    const lote = loteDaCarta.get(s.letterId);
    return lote ? { grupo: `${lote}:${minuto(s.sentAt)}`, em: iso(s.sentAt) } : null;
  })) {
    const lote = loteDaCarta.get(g.itens[0]!.letterId!)!;
    eventos.push({
      id: `carta_enviada:${grupo}:${g.n}`,
      em: g.em,
      tipo: "carta_enviada",
      agente: "mork",
      para: "acoes",
      texto: `${plural(g.n, "carta enviada", "cartas enviadas")} do lote ${lote}`,
    });
  }

  // Críticas da MIRA.
  for (const [grupo, g] of agrupar(fonte.letters, (l) =>
    l.critica && valido(l.critica.em) ? { grupo: `${l.lote}:${minuto(l.critica.em)}`, em: iso(l.critica.em) } : null,
  )) {
    const notas = g.itens.map((l) => l.critica!.nota).filter((n) => Number.isFinite(n));
    const media = notas.length ? notas.reduce((a, b) => a + b, 0) / notas.length : undefined;
    const lote = g.itens[0]!.lote;
    eventos.push({
      id: `critica:${grupo}:${g.n}`,
      em: g.em,
      tipo: "critica",
      agente: "mira",
      texto: `MIRA deu nota a ${plural(g.n, "carta", "cartas")} do lote ${lote}${
        media === undefined ? "" : ` (média ${media.toFixed(1).replace(".", ",")})`
      }`,
      href: `/interno/outbound/calibrar?lote=${encodeURIComponent(lote)}`,
    });
  }

  // Pesquisas do THAO.
  for (const [grupo, g] of agrupar(fonte.pesquisas, (p) =>
    valido(p.atualizadoEm) ? { grupo: minuto(p.atualizadoEm), em: iso(p.atualizadoEm) } : null,
  )) {
    eventos.push({
      id: `pesquisa:${grupo}:${g.n}`,
      em: g.em,
      tipo: "pesquisa",
      agente: "garimpo",
      texto: g.n === 1 ? `THAO pesquisou ${redigirLinha(g.itens[0]!.empresa, 40)}` : `THAO pesquisou ${g.n} empresas`,
    });
  }

  // Resposta nova na caixa (o vigia registrou). Ausência e bounce não são resposta de gente.
  for (const [grupo, g] of agrupar(fonte.inbox, (i) =>
    (i.tipo === "resposta" || i.tipo === "descadastro") && valido(i.registradaEm)
      ? { grupo: minuto(i.registradaEm), em: iso(i.registradaEm) }
      : null,
  )) {
    eventos.push({
      id: `resposta_nova:${grupo}:${g.n}`,
      em: g.em,
      tipo: "resposta_nova",
      agente: "trato",
      texto: g.n === 1 ? "Nova resposta na caixa" : `${g.n} respostas novas na caixa`,
      // Resposta nova só existe na caixa (`inbox`) e só aparece na Central; a aba Respostas mostra outra lista.
      href: "/interno/outbound/central#respostas",
    });
  }

  // Resposta classificada.
  for (const [grupo, g] of agrupar(fonte.inbox, (i) =>
    i.classificacao && valido(i.classificadaEm) ? { grupo: minuto(i.classificadaEm), em: iso(i.classificadaEm) } : null,
  )) {
    const classe = g.itens[0]!.classificacao!;
    eventos.push({
      id: `resposta_classificada:${grupo}:${g.n}`,
      em: g.em,
      tipo: "resposta_classificada",
      agente: "trato",
      texto: g.n === 1 ? `TAY classificou uma resposta: ${ROTULO_CLASSE[classe]}` : `TAY classificou ${g.n} respostas`,
      href: "/interno/outbound/central#respostas",
    });
  }

  // Demandas: o MORK passa a cadeira; quem conclui é a cadeira.
  for (const d of fonte.demands) {
    const cadeira = cadeiraDaDemanda(d);
    const titulo = redigirLinha(d.title, 60);
    if (valido(d.createdAt)) {
      eventos.push({
        id: `demanda_criada:${d.id}`,
        em: iso(d.createdAt),
        tipo: "demanda_criada",
        agente: "mork",
        para: cadeira === "mork" ? undefined : cadeira,
        texto: `Demanda nova para ${nomeDe(cadeira)}: ${titulo}`,
        href: "/interno/outbound/demandas",
      });
    }
    if (d.status === "concluida" && valido(d.doneAt)) {
      eventos.push({
        id: `demanda_concluida:${d.id}`,
        em: iso(d.doneAt),
        tipo: "demanda_concluida",
        agente: cadeira,
        texto: `${nomeDe(cadeira)} concluiu: ${titulo}`,
        href: "/interno/outbound/demandas",
      });
    }
  }

  // Toque no LinkedIn feito (tarefa da carta concluída no Hoje).
  for (const [grupo, g] of agrupar(fonte.tasks, (t) =>
    t.kind === "toque-previo" && t.status === "concluida" && valido(t.doneAt)
      ? { grupo: minuto(t.doneAt), em: iso(t.doneAt) }
      : null,
  )) {
    eventos.push({
      id: `linkedin:${grupo}:${g.n}`,
      em: g.em,
      tipo: "linkedin",
      agente: "mork",
      texto: g.n === 1 ? "Toque no LinkedIn feito" : `${g.n} toques no LinkedIn feitos`,
      href: "/interno/outbound/hoje",
    });
  }

  // Pausa e retomada do envio de cartas (o diário registra as duas pontas).
  for (const a of fonte.activities) {
    if (!valido(a.at)) continue;
    const pausa = a.summary.startsWith("Envio de cartas pausado");
    const retomada = a.summary.startsWith("Envio de cartas retomado");
    if (!pausa && !retomada) continue;
    eventos.push({
      id: `${pausa ? "pausa" : "retomada"}:${a.id}`,
      em: iso(a.at),
      tipo: pausa ? "pausa" : "retomada",
      agente: "mork",
      texto: pausa ? "Envio de cartas pausado" : "Envio de cartas retomado",
    });
  }

  // Ajustes salvos (um salvar pode mudar vários campos de uma vez).
  for (const [grupo, g] of agrupar(fonte.ajustes?.historico ?? [], (h) =>
    valido(h.em) ? { grupo: `${h.agente}:${minuto(h.em)}`, em: iso(h.em) } : null,
  )) {
    const agente = g.itens[0]!.agente;
    eventos.push({
      id: `ajuste:${grupo}:${g.n}`,
      em: g.em,
      tipo: "ajuste",
      agente,
      texto: `${g.n === 1 ? "Ajuste salvo" : `${g.n} ajustes salvos`} no ${nomeDe(agente)}`,
    });
  }

  // Ensinamentos (etapa 5): só quem, para quem e o tipo; a frase fica na ficha.
  for (const e of fonte.ensinamentos) {
    if (!valido(e.em)) continue;
    const por = e.por.charAt(0).toUpperCase() + e.por.slice(1);
    eventos.push({
      id: `ensinamento:${e.id}`,
      em: iso(e.em),
      tipo: "ensinamento",
      agente: e.agente,
      texto: `${por} ensinou ${e.agente === "mira" ? "à MIRA" : "ao NIX"} (${e.tipo})`,
    });
  }

  return eventos.sort(compararEventos);
}

export function compararEventos(a: Pick<EventoAoVivo, "em" | "id">, b: Pick<EventoAoVivo, "em" | "id">): number {
  if (a.em !== b.em) return a.em < b.em ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/* ─── Cursor ─────────────────────────────────────────────────────────────── */

/** Cursor opaco para o cliente: o (em, id) do último evento visto. */
export function cursorDe(evento: Pick<EventoAoVivo, "em" | "id">): string {
  // O id vai codificado: lote com espaço ou acento no nome ("carta_importada:lote de março") quebrava a
  // leitura do cursor, que virava "sem cursor", e nenhum evento novo chegava mais ao palco.
  return `${evento.em}|${encodeURIComponent(evento.id)}`;
}

/**
 * Cursor de um store que ainda NÃO tem evento nenhum: um ponto antes de qualquer evento. Com o cursor
 * vazio de antes, a leitura seguinte era tratada como "primeira leitura" e o primeiro evento da vida do
 * store nunca era encenado.
 */
export const CURSOR_DO_COMECO = "1970-01-01T00:00:00.000Z|-";

const CURSOR_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z)\|([^|\s]{1,900})$/;

/** Cursor válido vira (em, id); qualquer outra coisa é "sem cursor". */
export function lerCursor(raw: string | null | undefined): { em: string; id: string } | null {
  if (!raw || raw.length > 960) return null;
  const m = CURSOR_RE.exec(raw);
  if (!m) return null;
  try {
    return { em: m[1]!, id: decodeURIComponent(m[2]!) };
  } catch {
    return null;
  }
}

export interface RespostaAoVivo {
  /** Cursor para a próxima leitura (o último evento existente; vazio quando não há nenhum). */
  cursor: string;
  /** Eventos novos desde o cursor, em ordem; no máximo `limite` (os mais recentes). */
  eventos: EventoAoVivo[];
  /** Na primeira leitura (sem cursor): os últimos eventos, para a legenda e o modo foco. */
  recentes?: EventoAoVivo[];
}

/**
 * Sem cursor: nada é "novo" (o palco não reencena o passado), só o cursor e os
 * recentes. Com cursor: tudo depois dele, cortado nos `limite` mais recentes (o
 * cursor avança até o fim mesmo assim: uma rajada grande não trava a fila).
 */
export function eventosDepois(
  eventos: readonly EventoAoVivo[],
  cursorBruto: string | null | undefined,
  limite = 12,
  recentes = 12,
): RespostaAoVivo {
  const ordenados = [...eventos].sort(compararEventos);
  const ultimo = ordenados.at(-1);
  const cursor = ultimo ? cursorDe(ultimo) : CURSOR_DO_COMECO;
  const desde = lerCursor(cursorBruto);
  if (!desde) return { cursor, eventos: [], recentes: ordenados.slice(-recentes) };
  const novos = ordenados.filter((e) => compararEventos(e, desde) > 0);
  // Cursor do cliente à frente de tudo (store trocado, demo zerado): volta ao último existente.
  return { cursor, eventos: novos.slice(-limite) };
}
