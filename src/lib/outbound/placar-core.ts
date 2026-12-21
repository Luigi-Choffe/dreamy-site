import { avaliacoesDe, rotuloAvaliador } from "./calibragem";
import { addDaysToDateKey, sendDateKey } from "./config";
import { META_DO_PILOTO, type MetaDoPiloto } from "./meta-central";
import { noticiaRecente } from "./pesquisa";
import type { Contact, Deal, InboxItem, Letter, LetterStatus, Pesquisa, Reply, SendRecord } from "./types";

/**
 * Placar da Central (PRD-PROSPECT §4, §9 e §13): "estamos indo bem ou não?".
 * PURO: recebe as coleções e o relógio, devolve números prontos para a tela.
 *
 * Regras de contagem, iguais em todo o placar:
 * - Lead alcançado: pessoa com pelo menos um e-mail que saiu (sent, delivered,
 *   bounced ou complained). Carta única = envio pela caixa própria com `letterId`;
 *   molde antigo = qualquer outro envio.
 * - Resposta, interessado e reunião contam uma vez por pessoa, na primeira vez.
 * - O evento vai para a carta única quando aconteceu depois da primeira carta
 *   daquela pessoa; senão, para o molde, se ela já tinha recebido o molde. Evento
 *   sem envio antes (registro à mão de alguém que nunca recebeu nada) fica de fora.
 */

export type Escopo = "cartas" | "molde" | "tudo";
export type Periodo = "7d" | "30d" | "tudo";

export const ESCOPOS: readonly Escopo[] = ["cartas", "molde", "tudo"];
export const PERIODOS: readonly Periodo[] = ["7d", "30d", "tudo"];

export const ROTULO_ESCOPO: Record<Escopo, string> = {
  cartas: "Carta única",
  molde: "Molde antigo",
  tudo: "Tudo",
};
export const ROTULO_PERIODO: Record<Periodo, string> = { "7d": "7 dias", "30d": "30 dias", tudo: "Tudo" };

const DIAS_DO_PERIODO: Record<Exclude<Periodo, "tudo">, number> = { "7d": 7, "30d": 30 };

/** Abaixo disto de envios de carta, o bounce não decide o veredito (2 bounces em 10 seria 20%). */
export const AMOSTRA_MINIMA_BOUNCE = 20;
/** Semanas no máximo na tendência de "tudo". */
export const SEMANAS_NO_MAXIMO = 26;

export function lerEscopo(raw: string | undefined): Escopo {
  return ESCOPOS.includes(raw as Escopo) ? (raw as Escopo) : "cartas";
}
export function lerPeriodo(raw: string | undefined): Periodo {
  return PERIODOS.includes(raw as Periodo) ? (raw as Periodo) : "30d";
}

const SAIU: ReadonlySet<SendRecord["status"]> = new Set(["sent", "delivered", "bounced", "complained"]);

/** E-mail que saiu de verdade (agendado, pendente, falho e cancelado não contam). */
export function envioSaiu(s: Pick<SendRecord, "status">): boolean {
  return SAIU.has(s.status);
}

/** Carta única: saiu pela caixa própria e veio de uma carta. */
export function ehEnvioDeCarta(s: Pick<SendRecord, "canal" | "letterId">): boolean {
  return s.canal === "mailbox" && Boolean(s.letterId);
}

/**
 * Quando o e-mail saiu para a pessoa. No molde antigo (Resend) é o horário AGENDADO do gotejamento:
 * `sentAt` ali é a hora em que o lote foi entregue ao Resend ou sincronizado, que pode ser depois da
 * resposta, e a resposta rápida sumia da conta ("respondeu antes de receber"). Na caixa só existe `sentAt`.
 */
function quandoSaiu(s: Pick<SendRecord, "sentAt" | "scheduledAt">): string | undefined {
  return s.scheduledAt ?? s.sentAt;
}

/** O `stepId` da resposta que o time manda ao lead pela Central (`STEP_DA_RESPOSTA` em resposta-core.ts). */
const STEP_DA_RESPOSTA_AO_LEAD = "resposta";

/**
 * Conta como e-mail de prospecção: saiu de verdade e NÃO é a resposta ao lead enviada pela Central. Essa
 * resposta sai pela caixa sem `letterId`, e entrava na conta como e-mail (e lead) do molde antigo.
 */
function contaComoEnvio(s: Pick<SendRecord, "status" | "stepId">): boolean {
  return envioSaiu(s) && s.stepId !== STEP_DA_RESPOSTA_AO_LEAD;
}

/* ─── Linha do tempo de cada lead ─────────────────────────────────────────── */

type Marco = "resposta" | "interessado" | "reuniao";
type Lado = Exclude<Escopo, "tudo">;

interface LinhaDoLead {
  primeiroEnvio: Partial<Record<Lado, string>>;
  bounce: Partial<Record<Lado, boolean>>;
  emails: Record<Lado, number>;
  /** Primeira vez de cada marco, por lado. */
  marcos: Record<Lado, Partial<Record<Marco, string>>>;
}

export interface PlacarData {
  sends: readonly SendRecord[];
  replies: ReadonlyArray<Pick<Reply, "contactId" | "classification" | "receivedAt">>;
  inbox: ReadonlyArray<Pick<InboxItem, "contactId" | "tipo" | "recebidaEm" | "classificacao">>;
  deals: ReadonlyArray<Pick<Deal, "contactId" | "stageHistory">>;
}

function novaLinha(): LinhaDoLead {
  return { primeiroEnvio: {}, bounce: {}, emails: { cartas: 0, molde: 0 }, marcos: { cartas: {}, molde: {} } };
}

/** Lado do evento para aquela pessoa, ou null quando nada tinha saído antes dele. */
function ladoDoEvento(linha: LinhaDoLead, quando: string): Lado | null {
  const carta = linha.primeiroEnvio.cartas;
  if (carta && quando >= carta) return "cartas";
  const molde = linha.primeiroEnvio.molde;
  if (molde && quando >= molde) return "molde";
  return null;
}

export function linhasDosLeads(data: PlacarData): Map<string, LinhaDoLead> {
  const linhas = new Map<string, LinhaDoLead>();
  const linhaDe = (id: string) => {
    let l = linhas.get(id);
    if (!l) {
      l = novaLinha();
      linhas.set(id, l);
    }
    return l;
  };
  for (const s of data.sends) {
    if (!contaComoEnvio(s)) continue;
    const quando = quandoSaiu(s);
    if (!quando) continue;
    const lado: Lado = ehEnvioDeCarta(s) ? "cartas" : "molde";
    const l = linhaDe(s.contactId);
    l.emails[lado] += 1;
    const antes = l.primeiroEnvio[lado];
    if (!antes || quando < antes) l.primeiroEnvio[lado] = quando;
    if (s.status === "bounced" || s.status === "complained") l.bounce[lado] = true;
  }
  const marcar = (contactId: string, marco: Marco, quando: string) => {
    const l = linhas.get(contactId);
    if (!l || !quando) return;
    const lado = ladoDoEvento(l, quando);
    if (!lado) return;
    const antes = l.marcos[lado][marco];
    if (!antes || quando < antes) l.marcos[lado][marco] = quando;
  };
  for (const item of data.inbox) {
    // "Fora do escritório" não é resposta de gente (a mesma regra das respostas antigas, logo abaixo).
    if (item.tipo !== "resposta" || item.classificacao === "ooo") continue;
    marcar(item.contactId, "resposta", item.recebidaEm);
    if (item.classificacao === "interested") marcar(item.contactId, "interessado", item.recebidaEm);
  }
  for (const r of data.replies) {
    if (r.classification === "ooo") continue;
    marcar(r.contactId, "resposta", r.receivedAt);
    if (r.classification === "interested") marcar(r.contactId, "interessado", r.receivedAt);
  }
  for (const d of data.deals) {
    const marcada = d.stageHistory
      .filter((h) => h.stage === "reuniao_marcada")
      .map((h) => h.at)
      .sort()[0];
    if (marcada) marcar(d.contactId, "reuniao", marcada);
  }
  return linhas;
}

/** Primeiro envio e marcos da pessoa no escopo ("tudo" junta os dois lados). */
function visaoNoEscopo(l: LinhaDoLead, escopo: Escopo) {
  if (escopo !== "tudo") {
    return {
      primeiroEnvio: l.primeiroEnvio[escopo],
      bounce: Boolean(l.bounce[escopo]),
      emails: l.emails[escopo],
      marcos: l.marcos[escopo],
    };
  }
  const menor = (a?: string, b?: string) => (!a ? b : !b ? a : a < b ? a : b);
  const marcos: Partial<Record<Marco, string>> = {};
  for (const m of ["resposta", "interessado", "reuniao"] as const) {
    const v = menor(l.marcos.cartas[m], l.marcos.molde[m]);
    if (v) marcos[m] = v;
  }
  return {
    primeiroEnvio: menor(l.primeiroEnvio.cartas, l.primeiroEnvio.molde),
    bounce: Boolean(l.bounce.cartas || l.bounce.molde),
    emails: l.emails.cartas + l.emails.molde,
    marcos,
  };
}

/* ─── Totais e comparação com o molde ─────────────────────────────────────── */

export interface Totais {
  /** E-mails que saíram. */
  enviados: number;
  /** Pessoas alcançadas. */
  leads: number;
  /** E-mails que voltaram (bounce ou reclamação). */
  bounces: number;
  respostas: number;
  interessados: number;
  reunioes: number;
  /** Por 100 e-mails enviados; null sem envio. */
  respostasPor100: number | null;
  interessadosPor100: number | null;
  reunioesPor100: number | null;
}

export function totaisDoEscopo(data: PlacarData, escopo: Escopo, linhas = linhasDosLeads(data)): Totais {
  let enviados = 0;
  let bounces = 0;
  for (const s of data.sends) {
    if (!contaComoEnvio(s) || !quandoSaiu(s)) continue;
    const lado: Lado = ehEnvioDeCarta(s) ? "cartas" : "molde";
    if (escopo !== "tudo" && lado !== escopo) continue;
    enviados += 1;
    if (s.status === "bounced" || s.status === "complained") bounces += 1;
  }
  let leads = 0;
  let respostas = 0;
  let interessados = 0;
  let reunioes = 0;
  for (const l of linhas.values()) {
    const v = visaoNoEscopo(l, escopo);
    if (!v.primeiroEnvio) continue;
    leads += 1;
    if (v.marcos.resposta) respostas += 1;
    if (v.marcos.interessado) interessados += 1;
    if (v.marcos.reuniao) reunioes += 1;
  }
  const por100 = (n: number) => (enviados === 0 ? null : (n / enviados) * 100);
  return {
    enviados,
    leads,
    bounces,
    respostas,
    interessados,
    reunioes,
    respostasPor100: por100(respostas),
    interessadosPor100: por100(interessados),
    reunioesPor100: por100(reunioes),
  };
}

/* ─── Placar contra a meta (só carta única) ───────────────────────────────── */

export interface Regua {
  atual: number;
  meta: number;
  /** Quanto já era de esperar a esta altura, pelo ritmo da meta (pode ter casa decimal). */
  esperado: number;
}

export interface Placar {
  meta: MetaDoPiloto;
  leads: Regua;
  reunioes: Regua;
  interessados: Regua;
  respostas: Regua;
  /** Soma de min(1, dias desde a primeira carta / maturação): leads "maduros" equivalentes. */
  leadsMaduros: number;
  enviados: number;
  bounces: number;
  /** null sem envio. */
  bounceRate: number | null;
}

export function placarDaCarta(
  data: PlacarData,
  agora: Date,
  meta: MetaDoPiloto = META_DO_PILOTO,
  linhas = linhasDosLeads(data),
): Placar {
  const t = totaisDoEscopo(data, "cartas", linhas);
  const diaMs = 86_400_000;
  let maduros = 0;
  for (const l of linhas.values()) {
    const inicio = l.primeiroEnvio.cartas;
    if (!inicio) continue;
    const dias = Math.max(0, (agora.getTime() - Date.parse(inicio)) / diaMs);
    maduros += Math.min(1, dias / Math.max(1, meta.diasDeMaturacao));
  }
  const porLead = (alvo: number) => (meta.leads > 0 ? alvo / meta.leads : 0);
  const regua = (atual: number, alvo: number): Regua => ({ atual, meta: alvo, esperado: porLead(alvo) * maduros });
  return {
    meta,
    leads: { atual: t.leads, meta: meta.leads, esperado: t.leads },
    reunioes: regua(t.reunioes, meta.reunioes),
    interessados: regua(t.interessados, meta.interessados),
    respostas: regua(t.respostas, meta.respostas),
    leadsMaduros: maduros,
    enviados: t.enviados,
    bounces: t.bounces,
    bounceRate: t.enviados === 0 ? null : t.bounces / t.enviados,
  };
}

/* ─── Veredito ────────────────────────────────────────────────────────────── */

export type EstadoDoVeredito = "bom" | "atencao" | "ruim" | "cedo" | "sem-placar";

export interface Veredito {
  estado: EstadoDoVeredito;
  /** Duas a quatro palavras, para ler em 1 segundo. */
  titulo: string;
  /** O porquê, sempre com números reais. */
  porque: string;
}

const nInt = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const nDec = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const nPct = new Intl.NumberFormat("pt-BR", { style: "percent", maximumFractionDigits: 1 });

function contar(n: number, um: string, varios: string): string {
  return `${nInt.format(n)} ${n === 1 ? um : varios}`;
}

/** "0,4" para esperado fracionário; "2" quando é inteiro. */
export function fmtEsperado(n: number): string {
  return Number.isInteger(n) ? nInt.format(n) : nDec.format(n);
}

export interface ContextoDoVeredito {
  breaker?: boolean;
  /** Totais do molde, para a frase de quem ainda não começou. */
  molde?: Pick<Totais, "enviados" | "respostas" | "reunioes">;
}

/**
 * A regra, em ordem (a primeira que bate decide):
 * 1. Breaker disparado: vermelho, nada sai.
 * 2. Nenhuma carta saiu: sem placar (cinza).
 * 3. Bounce das cartas acima do teto, com pelo menos 20 envios: vermelho.
 * 4. Reuniões ou interessados no ritmo esperado ou acima (e pelo menos 1): verde.
 * 5. Ritmo esperado de interessados ainda abaixo de 1: cedo para julgar (cinza).
 * 6. Interessados em pelo menos metade do esperado: amarelo. Abaixo disso: vermelho.
 */
export function veredito(p: Placar, ctx: ContextoDoVeredito = {}): Veredito {
  const { reunioes, interessados } = p;
  if (ctx.breaker) {
    return {
      estado: "ruim",
      titulo: "Envio travado",
      porque: "O breaker de segurança disparou e nada sai até alguém religar.",
    };
  }
  if (p.enviados === 0) {
    const m = ctx.molde;
    return {
      estado: "sem-placar",
      titulo: "Ainda sem placar",
      porque:
        m && m.enviados > 0
          ? `Nenhuma carta única saiu ainda. A linha de base é o molde antigo: ${contar(m.enviados, "e-mail enviado", "e-mails enviados")}, ${contar(m.respostas, "resposta", "respostas")} e ${contar(m.reunioes, "reunião", "reuniões")}.`
          : "Nenhuma carta única saiu ainda. O placar começa no primeiro envio aprovado.",
    };
  }
  if (p.bounceRate !== null && p.enviados >= AMOSTRA_MINIMA_BOUNCE && p.bounceRate > p.meta.bounceMaximo) {
    return {
      estado: "ruim",
      titulo: "Bounce alto",
      porque: `${nPct.format(p.bounceRate)} das cartas voltaram (${nInt.format(p.bounces)} de ${nInt.format(p.enviados)}), acima do teto de ${nPct.format(p.meta.bounceMaximo)}. Isso pesa na caixa do Luigi.`,
    };
  }
  const meta = `meta: ${contar(p.meta.reunioes, "reunião", "reuniões")} e ${contar(p.meta.interessados, "interessado", "interessados")} em ${nInt.format(p.meta.leads)} leads`;
  if (reunioes.atual >= 1 && reunioes.atual >= reunioes.esperado) {
    return {
      estado: "bom",
      titulo: "No ritmo",
      porque: `${contar(reunioes.atual, "reunião marcada", "reuniões marcadas")} contra ${fmtEsperado(reunioes.esperado)} esperada${reunioes.esperado === 1 ? "" : "s"} a esta altura (${meta}).`,
    };
  }
  if (interessados.atual >= 1 && interessados.atual >= interessados.esperado) {
    return {
      estado: "bom",
      titulo: "No ritmo",
      porque: `${contar(interessados.atual, "interessado", "interessados")} contra ${fmtEsperado(interessados.esperado)} esperado${interessados.esperado === 1 ? "" : "s"} a esta altura, ${contar(reunioes.atual, "reunião", "reuniões")} até agora (${meta}).`,
    };
  }
  if (interessados.esperado < 1) {
    return {
      estado: "cedo",
      titulo: "Cedo para julgar",
      porque: `${contar(p.leads.atual, "lead alcançado", "leads alcançados")}; pelo ritmo da meta, o primeiro interessado só é esperado quando a conta passar de 1 (hoje ${fmtEsperado(interessados.esperado)}). Cada lead conta inteiro ${nInt.format(p.meta.diasDeMaturacao)} dias depois da primeira carta.`,
    };
  }
  const proporcao = interessados.atual / interessados.esperado;
  if (proporcao >= 0.5) {
    return {
      estado: "atencao",
      titulo: "Abaixo do ritmo",
      porque: `${contar(interessados.atual, "interessado", "interessados")} contra ${fmtEsperado(interessados.esperado)} esperados a esta altura, em ${contar(p.leads.atual, "lead", "leads")} (${meta}).`,
    };
  }
  return {
    estado: "ruim",
    titulo: "Fora do ritmo",
    porque: `${contar(interessados.atual, "interessado", "interessados")} contra ${fmtEsperado(interessados.esperado)} esperados a esta altura, em ${contar(p.leads.atual, "lead", "leads")}. Menos da metade do ritmo da meta (${meta}).`,
  };
}

/* ─── Funil e tendência ───────────────────────────────────────────────────── */

export type IdEtapa = "alcancados" | "entregues" | "responderam" | "interessados" | "reunioes";

export interface EtapaDoFunil {
  id: IdEtapa;
  rotulo: string;
  n: number;
  /** n / etapa anterior; null na primeira etapa ou com a anterior em zero. */
  daAnterior: number | null;
}

export interface Funil {
  escopo: Escopo;
  periodo: Periodo;
  /** Primeiro dia do período (YYYY-MM-DD) ou null em "tudo". */
  desde: string | null;
  etapas: EtapaDoFunil[];
  /** E-mails que saíram para a coorte (todos os toques). */
  emails: number;
}

const ROTULO_ETAPA: Record<IdEtapa, string> = {
  alcancados: "Leads alcançados",
  entregues: "Entregues, sem bounce",
  responderam: "Responderam",
  interessados: "Interessados",
  reunioes: "Reuniões marcadas",
};

function inicioDoPeriodo(periodo: Periodo, agora: Date, utcOffset: string): string | null {
  if (periodo === "tudo") return null;
  return addDaysToDateKey(sendDateKey(agora, utcOffset), -(DIAS_DO_PERIODO[periodo] - 1));
}

/**
 * Funil por coorte: as pessoas cujo PRIMEIRO e-mail do escopo saiu no período, e
 * o que aconteceu com elas até agora. Assim cada etapa é parte da anterior.
 */
export function funil(
  data: PlacarData,
  escopo: Escopo,
  periodo: Periodo,
  agora: Date,
  utcOffset: string,
  linhas = linhasDosLeads(data),
): Funil {
  const desde = inicioDoPeriodo(periodo, agora, utcOffset);
  const conta: Record<IdEtapa, number> = { alcancados: 0, entregues: 0, responderam: 0, interessados: 0, reunioes: 0 };
  let emails = 0;
  for (const l of linhas.values()) {
    const v = visaoNoEscopo(l, escopo);
    if (!v.primeiroEnvio) continue;
    if (desde && sendDateKey(new Date(v.primeiroEnvio), utcOffset) < desde) continue;
    conta.alcancados += 1;
    emails += v.emails;
    // Quem respondeu recebeu: um bounce num toque seguinte não tira a pessoa de "entregues" (sem isso,
    // "responderam" passava de "entregues" e a taxa passava de 100%).
    if (!v.bounce || v.marcos.resposta) conta.entregues += 1;
    if (v.marcos.resposta) conta.responderam += 1;
    if (v.marcos.interessado) conta.interessados += 1;
    if (v.marcos.reuniao) conta.reunioes += 1;
  }
  const ordem: IdEtapa[] = ["alcancados", "entregues", "responderam", "interessados", "reunioes"];
  const etapas = ordem.map((id, i) => {
    const anterior = i > 0 ? conta[ordem[i - 1] as IdEtapa] : 0;
    return {
      id,
      rotulo: ROTULO_ETAPA[id],
      n: conta[id],
      daAnterior: i === 0 || anterior === 0 ? null : Math.min(1, conta[id] / anterior),
    };
  });
  return { escopo, periodo, desde, etapas, emails };
}

export interface PontoDaTendencia {
  /** Primeiro dia do balde (YYYY-MM-DD). */
  inicio: string;
  /** Último dia do balde. */
  fim: string;
  enviados: number;
  respostas: number;
  interessados: number;
  reunioes: number;
}

export interface Tendencia {
  granularidade: "dia" | "semana";
  pontos: PontoDaTendencia[];
}

/** Segunda-feira da semana do dia. */
export function segundaDaSemana(dateKey: string): string {
  const dow = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  return addDaysToDateKey(dateKey, -((dow + 6) % 7));
}

/**
 * Por dia (7 dias) ou por semana de segunda a domingo (30 dias e tudo): e-mails
 * que saíram e as primeiras respostas, interesses e reuniões de cada pessoa,
 * pela data do evento.
 */
export function tendencia(
  data: PlacarData,
  escopo: Escopo,
  periodo: Periodo,
  agora: Date,
  utcOffset: string,
  linhas = linhasDosLeads(data),
): Tendencia {
  const hoje = sendDateKey(agora, utcOffset);
  const granularidade = periodo === "7d" ? "dia" : "semana";
  const chave = (dateKey: string) => (granularidade === "dia" ? dateKey : segundaDaSemana(dateKey));

  const enviosNoEscopo = data.sends.filter((s) => {
    if (!contaComoEnvio(s) || !quandoSaiu(s)) return false;
    if (escopo === "tudo") return true;
    return (escopo === "cartas") === ehEnvioDeCarta(s);
  });

  let primeiraChave: string;
  if (periodo === "7d") primeiraChave = addDaysToDateKey(hoje, -6);
  else if (periodo === "30d") primeiraChave = segundaDaSemana(addDaysToDateKey(hoje, -29));
  else {
    const datas = enviosNoEscopo.map((s) => sendDateKey(new Date(quandoSaiu(s) as string), utcOffset)).sort();
    const minimo = addDaysToDateKey(segundaDaSemana(hoje), -(SEMANAS_NO_MAXIMO - 1) * 7);
    primeiraChave = datas[0] ? segundaDaSemana(datas[0] > minimo ? datas[0] : minimo) : segundaDaSemana(hoje);
  }

  const passo = granularidade === "dia" ? 1 : 7;
  const pontos: PontoDaTendencia[] = [];
  for (let k = primeiraChave; k <= hoje; k = addDaysToDateKey(k, passo)) {
    pontos.push({
      inicio: k,
      fim: addDaysToDateKey(k, passo - 1),
      enviados: 0,
      respostas: 0,
      interessados: 0,
      reunioes: 0,
    });
  }
  const porChave = new Map(pontos.map((p) => [p.inicio, p]));
  // A semana do primeiro ponto começa na segunda, que pode ser até 6 dias ANTES do período pedido: o que
  // aconteceu nesses dias fica de fora (antes "30 dias" somava até 36).
  const limite = periodo === "7d" ? addDaysToDateKey(hoje, -6) : periodo === "30d" ? addDaysToDateKey(hoje, -29) : null;
  const ponto = (iso: string) => {
    const dia = sendDateKey(new Date(iso), utcOffset);
    return limite && dia < limite ? undefined : porChave.get(chave(dia));
  };
  const primeiro = pontos[0];
  if (primeiro && limite && primeiro.inicio < limite) primeiro.inicio = limite;

  for (const s of enviosNoEscopo) {
    const p = ponto(quandoSaiu(s) as string);
    if (p) p.enviados += 1;
  }
  for (const l of linhas.values()) {
    const v = visaoNoEscopo(l, escopo);
    if (v.marcos.resposta) {
      const p = ponto(v.marcos.resposta);
      if (p) p.respostas += 1;
    }
    if (v.marcos.interessado) {
      const p = ponto(v.marcos.interessado);
      if (p) p.interessados += 1;
    }
    if (v.marcos.reuniao) {
      const p = ponto(v.marcos.reuniao);
      if (p) p.reunioes += 1;
    }
  }
  return { granularidade, pontos };
}

/* ─── Qualidade antes do envio ────────────────────────────────────────────── */

export type CartaParaQualidade = Pick<
  Letter,
  "lote" | "status" | "simulada" | "createdAt" | "avaliacao" | "avaliacoes"
>;

export interface NotaDoAvaliador {
  avaliador: string;
  rotulo: string;
  avaliadas: number;
  enviaria: number;
  /** enviaria / avaliadas; null sem nota. */
  taxa: number | null;
}

export interface RodadaDeCalibragem {
  lote: string;
  total: number;
  avaliadores: NotaDoAvaliador[];
  /** Ninguém terminou de avaliar este lote. */
  esperando: boolean;
  /** Menor número de cartas ainda sem nota entre quem avaliou (ou o total, se ninguém avaliou). */
  faltam: number;
}

/** Lotes de calibragem seguem o nome `calibragem-NN` (PRD-PROSPECT §12); o piloto de 08/12 não é rodada. */
export const PREFIXO_DE_RODADA = /^calibragem-/;

/**
 * Rodadas de calibragem: lotes `calibragem-*` só de cartas simuladas, na ordem de criação.
 * "% enviaria" por avaliador (a rodada 1 do Luigi foi 11 de 50).
 */
export function rodadasDeCalibragem(letters: readonly CartaParaQualidade[]): RodadaDeCalibragem[] {
  const porLote = new Map<string, CartaParaQualidade[]>();
  for (const l of letters) {
    const lista = porLote.get(l.lote);
    if (lista) lista.push(l);
    else porLote.set(l.lote, [l]);
  }
  const rodadas: Array<RodadaDeCalibragem & { criadoEm: string }> = [];
  for (const [lote, cartas] of porLote) {
    if (!PREFIXO_DE_RODADA.test(lote) || !cartas.every((c) => c.simulada)) continue;
    const notas = new Map<string, { avaliadas: number; enviaria: number }>();
    for (const c of cartas) {
      for (const [avaliador, a] of Object.entries(avaliacoesDe(c))) {
        const n = notas.get(avaliador) ?? { avaliadas: 0, enviaria: 0 };
        n.avaliadas += 1;
        if (a.veredito === "enviaria") n.enviaria += 1;
        notas.set(avaliador, n);
      }
    }
    const avaliadores = [...notas.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([avaliador, n]) => ({
        avaliador,
        rotulo: rotuloAvaliador(avaliador),
        avaliadas: n.avaliadas,
        enviaria: n.enviaria,
        taxa: n.avaliadas === 0 ? null : n.enviaria / n.avaliadas,
      }));
    const terminou = avaliadores.some((a) => a.avaliadas >= cartas.length);
    rodadas.push({
      lote,
      total: cartas.length,
      avaliadores,
      esperando: !terminou,
      faltam:
        avaliadores.length === 0 ? cartas.length : Math.min(...avaliadores.map((a) => cartas.length - a.avaliadas)),
      criadoEm: cartas.map((c) => c.createdAt ?? "").sort()[0] ?? "",
    });
  }
  return rodadas
    .sort((a, b) => a.criadoEm.localeCompare(b.criadoEm) || a.lote.localeCompare(b.lote))
    .map(({ criadoEm: _c, ...r }) => r);
}

export interface FilaDeCartas {
  porStatus: Record<LetterStatus, number>;
  total: number;
  /** Lotes reais com carta em draft: esperando o "aprovo" do Luigi. */
  lotesEsperandoAprovacao: Array<{ lote: string; draft: number }>;
  /** Cartas de calibragem (nunca saem), fora da fila. */
  simuladas: number;
}

/** Cartas reais (não simuladas) por status. */
export function filaDeCartas(letters: ReadonlyArray<Pick<Letter, "lote" | "status" | "simulada">>): FilaDeCartas {
  const porStatus: Record<LetterStatus, number> = { draft: 0, aprovada: 0, reprovada: 0, enviada: 0 };
  const draftPorLote = new Map<string, number>();
  let simuladas = 0;
  let total = 0;
  for (const l of letters) {
    if (l.simulada) {
      simuladas += 1;
      continue;
    }
    total += 1;
    porStatus[l.status] += 1;
    if (l.status === "draft") draftPorLote.set(l.lote, (draftPorLote.get(l.lote) ?? 0) + 1);
  }
  return {
    porStatus,
    total,
    lotesEsperandoAprovacao: [...draftPorLote.entries()]
      .map(([lote, draft]) => ({ lote, draft }))
      .sort((a, b) => b.draft - a.draft || a.lote.localeCompare(b.lote)),
    simuladas,
  };
}

export interface CoberturaDePesquisa {
  empresas: number;
  /** Com pelo menos um fato guardado (site, notícia ou LinkedIn da empresa). */
  comPesquisa: number;
  /** Com fato datado dos últimos 12 meses, de qualquer fonte (notícia, post da página, site): o gancho recente. */
  comNoticiaRecente: number;
  semPesquisa: number;
  /** Contatos ativos sem domínio: não dá para pesquisar. */
  semDominio: number;
}

export function coberturaDePesquisa(
  mapa: { empresas: ReadonlyArray<{ dominio: string; fatos: number }>; semDominio: number },
  pesquisas: ReadonlyArray<Pick<Pesquisa, "dominio" | "fatos">>,
  agora: Date,
): CoberturaDePesquisa {
  const recente = new Set(
    pesquisas
      .filter((p) => p.fatos.some((f) => Boolean(f.data) && noticiaRecente(f.data, agora)))
      .map((p) => p.dominio),
  );
  const comPesquisa = mapa.empresas.filter((e) => e.fatos > 0).length;
  return {
    empresas: mapa.empresas.length,
    comPesquisa,
    comNoticiaRecente: mapa.empresas.filter((e) => recente.has(e.dominio)).length,
    semPesquisa: mapa.empresas.length - comPesquisa,
    semDominio: mapa.semDominio,
  };
}

/**
 * Contatos ativos que ainda podem receber carta: nunca foram inscritos no molde,
 * nunca receberam nada e não têm carta real (a base antiga descansa, descanso.ts).
 */
export function leadsAptosSemCarta(
  contacts: ReadonlyArray<Pick<Contact, "id" | "status">>,
  sends: ReadonlyArray<Pick<SendRecord, "contactId">>,
  letters: ReadonlyArray<Pick<Letter, "contactId" | "simulada">>,
  enrollments: ReadonlyArray<{ contactId: string }> = [],
): number {
  const tocados = new Set(sends.map((s) => s.contactId));
  for (const e of enrollments) tocados.add(e.contactId);
  for (const l of letters) if (!l.simulada) tocados.add(l.contactId);
  return contacts.filter((c) => c.status === "active" && !tocados.has(c.id)).length;
}

/* ─── Próxima ação ────────────────────────────────────────────────────────── */

/** Abaixo disto de leads aptos, não dá um lote (PRD-PROSPECT §13.6: lotes de 20 a 50). */
export const LOTE_MINIMO = 20;

export type TomDaAcao = "urgente" | "atencao" | "rotina";

export interface Acao {
  id: string;
  tom: TomDaAcao;
  titulo: string;
  detalhe: string;
  /** Rota interna ou âncora (sem `?demo`: a página acrescenta). */
  href?: string;
  /** Comando para o terminal, quando a ação é por CLI. */
  comando?: string;
}

export interface EntradaDasAcoes {
  interessadosEsperando: number;
  outrasRespostasEsperando: number;
  breaker: boolean;
  vigiaAtrasado: boolean;
  vigiaNuncaLeu: boolean;
  ultimoCicloFalhou: boolean;
  lotesEsperandoAprovacao: ReadonlyArray<{ lote: string; draft: number }>;
  calibragemEsperando: ReadonlyArray<{ lote: string; faltam: number; total: number }>;
  empresasSemPesquisa: number;
  leadsAptos: number;
  operador: string;
}

/** O que fazer agora, do mais urgente para o menos. Lista vazia = nada esperando o Luigi (a tela diz isso). */
export function proximasAcoes(e: EntradaDasAcoes): Acao[] {
  const acoes: Acao[] = [];
  if (e.interessadosEsperando > 0) {
    acoes.push({
      id: "interessados",
      tom: "urgente",
      titulo: `Responder ${contar(e.interessadosEsperando, "interessado", "interessados")}`,
      detalhe: "Resposta em menos de 1 hora é o que mais vira reunião. O rascunho já está pronto.",
      href: "#respostas",
    });
  }
  if (e.breaker) {
    acoes.push({
      id: "breaker",
      tom: "urgente",
      titulo: "Ver por que o breaker disparou",
      detalhe: "Nada sai enquanto ele estiver ligado.",
      comando: "pnpm outbound:arm status",
    });
  }
  if (e.vigiaNuncaLeu || e.vigiaAtrasado) {
    acoes.push({
      id: "vigia",
      tom: "atencao",
      titulo: e.vigiaNuncaLeu ? "Ligar o vigia da caixa" : "Conferir o vigia da caixa",
      detalhe: e.vigiaNuncaLeu
        ? "Sem o vigia, resposta, descadastro e bounce não entram sozinhos."
        : "A última leitura está atrasada: o Mac pode ter dormido ou o vigia parou.",
      comando: "pnpm outbound:caixa status",
    });
  }
  if (e.ultimoCicloFalhou) {
    acoes.push({
      id: "ciclo",
      tom: "atencao",
      titulo: "Olhar o último ciclo que falhou",
      detalhe: "O motivo está na faixa de ciclos, no fim da página.",
      href: "#ciclos",
    });
  }
  if (e.outrasRespostasEsperando > 0) {
    acoes.push({
      id: "respostas",
      tom: "atencao",
      titulo: `Tratar ${contar(e.outrasRespostasEsperando, "resposta", "respostas")} na fila`,
      detalhe: "Agora não, indicação ou dúvida: fechar a conversa mantém a fila limpa.",
      href: "#respostas",
    });
  }
  for (const l of e.lotesEsperandoAprovacao.slice(0, 1)) {
    acoes.push({
      id: `aprovar-${l.lote}`,
      tom: "rotina",
      titulo: `Aprovar ${l.lote}`,
      detalhe: `${contar(l.draft, "carta revisada espera", "cartas revisadas esperam")} o seu aprovo por amostra. Nada sai sem ele.`,
      comando: `pnpm outbound:cartas aprovar --lote ${l.lote} --by "${e.operador}"`,
    });
  }
  for (const r of e.calibragemEsperando.slice(0, 1)) {
    acoes.push({
      id: `calibrar-${r.lote}`,
      tom: "rotina",
      titulo: `Calibrar ${r.lote}`,
      detalhe: `Faltam ${nInt.format(r.faltam)} de ${nInt.format(r.total)} cartas. Cada nota ensina o redator antes do lote real.`,
      href: `/interno/outbound/calibrar?lote=${encodeURIComponent(r.lote)}`,
    });
  }
  if (e.leadsAptos < LOTE_MINIMO) {
    acoes.push({
      id: "planilha",
      tom: "rotina",
      titulo: "Mandar a planilha nova do Clay",
      detalhe: `${e.leadsAptos === 0 ? "Nenhum lead novo" : `Só ${contar(e.leadsAptos, "lead novo", "leads novos")}`} para receber carta, e um lote pede de ${LOTE_MINIMO} a 50. A base antiga descansa até junho de 2027.`,
      comando: 'pnpm outbound:import --file lista.xlsx --origin "Clay run X"',
    });
  } else if (e.empresasSemPesquisa > 0) {
    acoes.push({
      id: "pesquisa",
      tom: "rotina",
      titulo: "Pesquisar as empresas antes das cartas",
      detalhe: `${contar(e.empresasSemPesquisa, "empresa ainda não tem", "empresas ainda não têm")} gancho real (site, notícia). Sem gancho, sem carta.`,
      comando: "pnpm outbound:cartas pesquisa listar",
    });
  }
  return acoes;
}
