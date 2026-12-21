import { isoAtLocalMinute, localParts, sendDateKey } from "./config";
import { wasSent } from "./metrics";
import { campaignContentHash, templateVars } from "./render";
import { TOQUE_PREVIO_CUSTOM } from "./toque-previo";
import type {
  AgentActivity,
  CampaignDefinition,
  CampaignRuntime,
  Contact,
  Deal,
  DealStage,
  Enrollment,
  ImportBatch,
  InboxItem,
  Letter,
  OutboundEvent,
  Reply,
  ReplyClass,
  SendRecord,
} from "./types";

/**
 * Central (PRD-PROSPECT §6.7): a página única que mostra a operação inteira.
 * Aqui ficam só funções PURAS (sem I/O, sem relógio implícito): recebem as
 * coleções do store e o texto do log da automação e devolvem números e textos
 * prontos para exibir. Tudo testado em `tests/unit/outbound-central.test.ts`.
 *
 * PII: nenhum texto devolvido carrega e-mail de contato. O que vem de fora
 * (linha de erro do log, resumo de atividade) passa por `textoSeguro`.
 */

const DAY_MS = 86_400_000;
const FUSO_PADRAO = "-03:00";

// ─── Texto seguro ────────────────────────────────────────────────────────────

/** Qualquer coisa com cara de endereço, inclusive pela metade ("fulano@"): na dúvida, oculta. */
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|[A-Za-z0-9._%+-]+@/g;

/**
 * Higieniza texto livre antes de ir para a tela: e-mail vira marcador (a
 * mensagem de erro do motor cita o endereço do contato), travessão vira vírgula
 * (regra da casa) e o tamanho é limitado.
 */
export function textoSeguro(texto: string, max = 220): string {
  const limpo = texto
    .replace(EMAIL_RE, "[e-mail oculto]")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
  return limpo.length > max ? `${limpo.slice(0, max - 1).trimEnd()}…` : limpo;
}

function plural(n: number, singular: string, pluralForm: string): string {
  return n === 1 ? singular : pluralForm;
}

/** "09:05" no fuso de envio. */
export function horaLocal(iso: string, utcOffset: string = FUSO_PADRAO): string {
  const min = localParts(new Date(iso), utcOffset).minutesOfDay;
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function listaPt(partes: string[]): string {
  if (partes.length <= 1) return partes.join("");
  return `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)}`;
}

/** Mesmo nome de exibição do console: `titulo`, senão a indústria capitalizada. */
function tituloCampanha(defs: CampaignDefinition[], slug: string): string {
  const def = defs.find((d) => d.slug === slug);
  if (!def) return slug;
  return def.titulo ?? def.industria.charAt(0).toUpperCase() + def.industria.slice(1);
}

// ─── Ciclos da automação (log local) ─────────────────────────────────────────

export interface CicloAuto {
  /** ISO do `outbound.auto.start`. */
  startedAt: string;
  /** ISO do `outbound.auto.done`; ausente quando o ciclo não concluiu. */
  endedAt?: string;
  /** Só é verdadeiro com `outbound.auto.done` registrado. */
  ok: boolean;
  /**
   * Último ciclo do log, sem conclusão e sem marca de falha: pode estar rodando
   * agora. Quem tem relógio (a página) decide se é "em andamento" ou abandono.
   */
  emAberto: boolean;
  dryRun: boolean;
  syncConsultados: number | null;
  syncFalhas: number | null;
  planItems: number | null;
  planBlocked: string | null;
  /** E-mails disparados no ciclo (soma dos `outbound.send`). */
  sent: number;
  motivoFalha: string | null;
}

interface CicloEmConstrucao extends CicloAuto {
  http: Map<string, number>;
  textoFalha: string | null;
  interrompido: boolean;
  marcaDeFalha: boolean;
}

function numero(valor: unknown): number | null {
  return typeof valor === "number" && Number.isFinite(valor) ? valor : null;
}

function motivoDaFalha(ciclo: CicloEmConstrucao): string {
  if (ciclo.interrompido) return "interrompido manualmente (Ctrl+C)";
  if (ciclo.syncFalhas !== null && ciclo.syncFalhas > 0) {
    const base = `sync com ${ciclo.syncFalhas} ${plural(ciclo.syncFalhas, "consulta falha", "consultas falhas")}${
      ciclo.syncConsultados !== null ? ` de ${ciclo.syncConsultados}` : ""
    }`;
    if (ciclo.http.has("429")) return `${base} (HTTP 429 do Resend: limite de requisições por segundo)`;
    if (ciclo.http.size > 0) return `${base} (HTTP ${[...ciclo.http.keys()].sort().join(", ")})`;
    return base;
  }
  if (ciclo.textoFalha) return ciclo.textoFalha;
  return "ciclo interrompido sem registrar conclusão";
}

function fechar(ciclo: CicloEmConstrucao, ultimo: boolean): CicloAuto {
  const emAberto = !ciclo.ok && ultimo && !ciclo.marcaDeFalha && !ciclo.interrompido && !ciclo.textoFalha;
  return {
    startedAt: ciclo.startedAt,
    endedAt: ciclo.endedAt,
    ok: ciclo.ok,
    emAberto,
    dryRun: ciclo.dryRun,
    syncConsultados: ciclo.syncConsultados,
    syncFalhas: ciclo.syncFalhas,
    planItems: ciclo.planItems,
    planBlocked: ciclo.planBlocked,
    sent: ciclo.sent,
    motivoFalha: ciclo.ok || emAberto ? null : motivoDaFalha(ciclo),
  };
}

/**
 * Lê o `.outbound/auto.log` (linhas JSON do logger misturadas com a saída de
 * texto dos comandos) e devolve os ciclos em ordem cronológica. Um ciclo começa
 * em `outbound.auto.start` e só é "ok" se chegar a `outbound.auto.done`; sem
 * isso, falhou, e o motivo sai do próprio log (sync com falhas de consulta,
 * linha "✖ ..." ou Ctrl+C). Linha ilegível é ignorada, nunca derruba a leitura.
 */
export function parseAutoLog(text: string): CicloAuto[] {
  const ciclos: CicloEmConstrucao[] = [];
  let atual: CicloEmConstrucao | null = null;

  for (const bruta of text.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (linha === "") continue;

    if (linha.startsWith("{")) {
      let registro: Record<string, unknown>;
      try {
        registro = JSON.parse(linha) as Record<string, unknown>;
      } catch {
        continue;
      }
      const evento = registro.event;
      const ts = registro.ts;
      if (typeof evento !== "string" || typeof ts !== "string") continue;

      if (evento === "outbound.auto.start") {
        atual = {
          startedAt: ts,
          ok: false,
          emAberto: false,
          dryRun: registro.dryRun === true,
          syncConsultados: null,
          syncFalhas: null,
          planItems: null,
          planBlocked: null,
          sent: 0,
          motivoFalha: null,
          http: new Map(),
          textoFalha: null,
          interrompido: false,
          marcaDeFalha: false,
        };
        ciclos.push(atual);
        continue;
      }
      if (!atual) continue;

      if (evento === "outbound.sync") {
        atual.syncConsultados = numero(registro.consultados);
        atual.syncFalhas = numero(registro.falhasConsulta);
      } else if (evento === "outbound.sync.consulta_falhou") {
        const codigo = typeof registro.error === "string" ? registro.error.match(/HTTP (\d{3})/)?.[1] : undefined;
        if (codigo) atual.http.set(codigo, (atual.http.get(codigo) ?? 0) + 1);
      } else if (evento === "outbound.plan") {
        atual.planItems = numero(registro.items);
        atual.planBlocked = typeof registro.blocked === "string" ? textoSeguro(registro.blocked) : null;
      } else if (evento === "outbound.send") {
        atual.sent += numero(registro.sends) ?? 0;
      } else if (evento === "outbound.auto.done") {
        atual.endedAt = ts;
        atual.ok = true;
        atual = null;
      }
      continue;
    }

    if (!atual) continue;
    if (linha.includes("^C")) atual.interrompido = true;
    if (linha.includes("[ELIFECYCLE]")) atual.marcaDeFalha = true;
    const falha = linha.match(/✖\s*(.+)$/)?.[1];
    // A primeira linha "✖" é a causa; as seguintes só repetem a consequência.
    if (falha && !atual.textoFalha) atual.textoFalha = textoSeguro(falha);
  }

  return ciclos.map((ciclo, i) => fechar(ciclo, i === ciclos.length - 1));
}

// ─── Agenda do ciclo ─────────────────────────────────────────────────────────

/** Minutos do dia em que a tarefa agendada roda (seg a sex, fuso de envio). */
export const HORARIOS_CICLO_MIN: readonly number[] = [9 * 60 + 5, 12 * 60 + 5, 15 * 60 + 5];

function diaUtil(dia: Date, utcOffset: string): boolean {
  const dow = localParts(dia, utcOffset).dayOfWeek;
  return dow >= 1 && dow <= 5;
}

/**
 * Próximo ciclo da automação depois de `now`: seg a sex, 09:05, 12:05 e 15:05
 * no fuso de envio. Fim de semana é pulado. Feriado não: a tarefa roda e é o
 * motor que se recusa a enviar.
 */
export function nextCycle(now: Date, utcOffset: string = FUSO_PADRAO): Date {
  for (let d = 0; d <= 7; d += 1) {
    const dia = new Date(now.getTime() + d * DAY_MS);
    if (!diaUtil(dia, utcOffset)) continue;
    const dateKey = sendDateKey(dia, utcOffset);
    for (const minuto of HORARIOS_CICLO_MIN) {
      const quando = new Date(isoAtLocalMinute(dateKey, minuto, utcOffset));
      if (quando.getTime() > now.getTime()) return quando;
    }
  }
  throw new Error("nextCycle: nenhum horário de ciclo encontrado em 7 dias (fuso inválido?)");
}

/** Ciclo agendado mais recente em ou antes de `now` (para detectar ciclo que não rodou). */
export function previousCycle(now: Date, utcOffset: string = FUSO_PADRAO): Date {
  for (let d = 0; d <= 7; d += 1) {
    const dia = new Date(now.getTime() - d * DAY_MS);
    if (!diaUtil(dia, utcOffset)) continue;
    const dateKey = sendDateKey(dia, utcOffset);
    for (const minuto of [...HORARIOS_CICLO_MIN].reverse()) {
      const quando = new Date(isoAtLocalMinute(dateKey, minuto, utcOffset));
      if (quando.getTime() <= now.getTime()) return quando;
    }
  }
  throw new Error("previousCycle: nenhum horário de ciclo encontrado em 7 dias (fuso inválido?)");
}

// ─── Esteira ─────────────────────────────────────────────────────────────────

export interface EtapaEsteira {
  key: string;
  label: string;
  /** Leads (contatos únicos) que chegaram a esta etapa. */
  valor: number;
  /** Queda proporcional em relação à etapa anterior (0 a 1); null na primeira ou com a anterior zerada. */
  queda: number | null;
  /** Leads que ficaram pelo caminho entre a etapa anterior e esta; null na primeira. */
  perdidos: number | null;
}

export interface GargaloEsteira {
  de: string;
  para: string;
  deLabel: string;
  paraLabel: string;
  queda: number;
  perdidos: number;
}

export interface Esteira {
  etapas: EtapaEsteira[];
  gargalo: GargaloEsteira | null;
}

export interface EsteiraData {
  contacts: Contact[];
  enrollments: Enrollment[];
  sends: SendRecord[];
  replies: Reply[];
  deals: Deal[];
  /** Respostas lidas na caixa (carta única). Ausente = só as respostas registradas à mão. */
  inbox?: ReadonlyArray<Pick<InboxItem, "contactId" | "tipo" | "classificacao">>;
}

/**
 * Uma etapa só disputa o gargalo se a anterior tiver pelo menos este tanto de
 * leads: "1 interessado, 0 reuniões" é queda de 100% sobre uma amostra de um, e
 * marcar isso como gargalo esconderia a etapa em que centenas ficam pelo caminho.
 * Sem nenhuma transição com essa base, vale a maior queda, seja qual for a base.
 */
export const BASE_MINIMA_GARGALO = 10;

/**
 * A esteira da planilha à reunião, por CONTATO único, na ordem em que o lead
 * anda: Importados, Verificados, Inscritos, E1 a E4 enviados, Respondeu,
 * Interessado, Reunião marcada. O gargalo é a maior queda proporcional entre
 * etapas vizinhas (empate: a que perde mais leads).
 */
export function esteira(data: EsteiraData): Esteira {
  const unicos = (ids: Iterable<string>) => new Set(ids).size;
  const enviados = data.sends.filter(wasSent);
  // O toque N vale nos dois moldes: `eN` (campanha antiga) e `tN` (carta única). Só com `eN`, a Esteira
  // mostrava zero para tudo o que saiu em carta única.
  const passo = (n: number) =>
    unicos(enviados.filter((s) => s.stepId === `e${n}` || s.stepId === `t${n}`).map((s) => s.contactId));
  // Na carta única não há inscrição: quem tem carta enviada entrou na cadência.
  const comCarta = enviados.filter((s) => s.canal === "mailbox" && s.letterId).map((s) => s.contactId);
  const respostasDaCaixa = (data.inbox ?? []).filter((i) => i.tipo === "resposta" && i.classificacao !== "ooo");
  const reunioes = data.deals.filter((d) => d.stageHistory.some((h) => h.stage === "reuniao_marcada"));

  const brutas: Array<{ key: string; label: string; valor: number }> = [
    { key: "importados", label: "Importados", valor: data.contacts.length },
    { key: "verificados", label: "Verificados", valor: data.contacts.filter((c) => c.verification === "ok").length },
    { key: "inscritos", label: "Inscritos", valor: unicos([...data.enrollments.map((e) => e.contactId), ...comCarta]) },
    { key: "e1", label: "E1 enviado", valor: passo(1) },
    { key: "e2", label: "E2 enviado", valor: passo(2) },
    { key: "e3", label: "E3 enviado", valor: passo(3) },
    { key: "e4", label: "E4 enviado", valor: passo(4) },
    {
      key: "respondeu",
      label: "Respondeu",
      valor: unicos([
        ...data.replies.filter((r) => r.classification !== "ooo").map((r) => r.contactId),
        ...respostasDaCaixa.map((i) => i.contactId),
      ]),
    },
    {
      key: "interessado",
      label: "Interessado",
      valor: unicos([
        ...data.replies.filter((r) => r.classification === "interested").map((r) => r.contactId),
        ...respostasDaCaixa.filter((i) => i.classificacao === "interested").map((i) => i.contactId),
      ]),
    },
    { key: "reuniao", label: "Reunião marcada", valor: unicos(reunioes.map((d) => d.contactId)) },
  ];

  const etapas: EtapaEsteira[] = brutas.map((etapa, i) => {
    const anterior = brutas[i - 1];
    if (!anterior) return { ...etapa, queda: null, perdidos: null };
    const perdidos = Math.max(0, anterior.valor - etapa.valor);
    return { ...etapa, queda: anterior.valor > 0 ? perdidos / anterior.valor : null, perdidos };
  });

  const transicoes: Array<GargaloEsteira & { base: number }> = [];
  etapas.forEach((etapa, i) => {
    const anterior = etapas[i - 1];
    if (!anterior || etapa.queda === null || etapa.perdidos === null || etapa.queda <= 0) return;
    transicoes.push({
      de: anterior.key,
      para: etapa.key,
      deLabel: anterior.label,
      paraLabel: etapa.label,
      queda: etapa.queda,
      perdidos: etapa.perdidos,
      base: anterior.valor,
    });
  });
  const comBase = transicoes.filter((t) => t.base >= BASE_MINIMA_GARGALO);
  const disputa = comBase.length > 0 ? comBase : transicoes;
  const pior = [...disputa].sort((a, b) => b.queda - a.queda || b.perdidos - a.perdidos)[0];
  const gargalo = pior
    ? {
        de: pior.de,
        para: pior.para,
        deLabel: pior.deLabel,
        paraLabel: pior.paraLabel,
        queda: pior.queda,
        perdidos: pior.perdidos,
      }
    : null;

  return { etapas, gargalo };
}

// ─── Status de campanha ──────────────────────────────────────────────────────

export type SituacaoCampanha = "ativa" | "pausada" | "terminada" | "aguardando";

export interface StatusCampanha {
  situacao: SituacaoCampanha;
  rotulo: string;
  /** Sempre preenchido: por que a campanha está nessa situação. */
  motivo: string;
}

const MOTIVOS_DE_PAUSA: Record<string, string> = {
  "bounce-rate": "taxa de bounce acima do limite",
};

/** Em que pé a campanha está e por quê (mesmas regras do motor para aprovação e pausa). */
export function statusCampanha(
  def: CampaignDefinition,
  runtime: CampaignRuntime | undefined,
  enrollments: Enrollment[],
): StatusCampanha {
  const inscritos = enrollments.filter((e) => e.campaignSlug === def.slug);
  if (runtime?.pausedAt) {
    const motivo = runtime.pausedReason
      ? (MOTIVOS_DE_PAUSA[runtime.pausedReason] ?? textoSeguro(runtime.pausedReason))
      : "sem motivo registrado";
    return { situacao: "pausada", rotulo: "pausada", motivo };
  }
  if (!runtime?.approvedAt) {
    return {
      situacao: "aguardando",
      rotulo: def.status === "draft" ? "rascunho" : "sem aprovação",
      motivo: def.status === "draft" ? "rascunho, fora do envio" : "copy pronta, falta a aprovação",
    };
  }
  if (runtime.approvedHash !== campaignContentHash(def)) {
    return {
      situacao: "aguardando",
      rotulo: "aprovação vencida",
      motivo: "a copy mudou depois de aprovada, falta aprovar de novo",
    };
  }
  if (inscritos.length === 0) {
    return { situacao: "aguardando", rotulo: "sem inscritos", motivo: "aprovada, nenhum contato inscrito" };
  }
  const ativos = inscritos.filter((e) => e.status === "active").length;
  if (ativos > 0) {
    return {
      situacao: "ativa",
      rotulo: "ativa",
      motivo: `${ativos} de ${inscritos.length} ${plural(inscritos.length, "inscrito", "inscritos")} ainda na cadência`,
    };
  }
  const concluidos = inscritos.filter((e) => e.status === "finished").length;
  const responderam = inscritos.filter((e) => e.status === "replied").length;
  const parados = inscritos.filter((e) => e.status === "stopped").length;
  const partes: string[] = [];
  if (concluidos > 0) partes.push(`${concluidos} ${plural(concluidos, "recebeu", "receberam")} todos os passos`);
  if (responderam > 0) partes.push(`${responderam} ${plural(responderam, "respondeu", "responderam")}`);
  if (parados > 0) partes.push(`${parados} ${plural(parados, "parado", "parados")} por bounce ou descadastro`);
  return { situacao: "terminada", rotulo: "terminada", motivo: listaPt(partes) || "ninguém mais na cadência" };
}

// ─── O que está saindo (prévia do e-mail real) ───────────────────────────────

/** Pedaço do texto renderizado: literal do template ou valor de uma variável do contato. */
export interface Segmento {
  texto: string;
  /** Nome da variável quando o pedaço muda de pessoa para pessoa. */
  variavel?: string;
  /** Variável sem valor para este contato: o texto mostra o marcador cru. */
  faltando?: boolean;
}

/** Mesma gramática de `renderTemplate` (render.ts); o teste garante que as duas não divergem. */
const VAR_RE = /\{\{\s*([\w.]+)\s*\}\}/g;

/**
 * Renderiza o template guardando QUAIS trechos vieram de variável: é o que deixa
 * a tela mostrar o quanto do e-mail é igual para todo mundo. Com todas as
 * variáveis presentes, a junção dos segmentos é idêntica a `renderTemplate`.
 */
export function segmentar(template: string, vars: Record<string, string>): Segmento[] {
  const segmentos: Segmento[] = [];
  let cursor = 0;
  for (const match of template.matchAll(VAR_RE)) {
    const inicio = match.index;
    if (inicio > cursor) segmentos.push({ texto: template.slice(cursor, inicio) });
    const nome = match[1] as string;
    const valor = vars[nome]?.trim();
    segmentos.push(valor ? { texto: valor, variavel: nome } : { texto: match[0], variavel: nome, faltando: true });
    cursor = inicio + match[0].length;
  }
  if (cursor < template.length) segmentos.push({ texto: template.slice(cursor) });
  return segmentos;
}

function palavras(texto: string): number {
  return texto.split(/\s+/).filter(Boolean).length;
}

export interface PreviaPasso {
  stepId: string;
  offsetDays: number;
  assunto: Segmento[];
  corpo: Segmento[];
  /** Quem recebeu por último este passo; null quando o passo ainda não saiu para ninguém. */
  destinatario: { primeiroNome: string; cargo?: string; empresa?: string } | null;
  enviadoEm?: string;
  /** Contatos que já receberam este passo. */
  enviados: number;
  palavrasTotal: number;
  /** Palavras que mudam de pessoa para pessoa (vieram de variável). */
  palavrasPessoais: number;
}

/**
 * O texto REAL de cada passo, renderizado para o último contato que o recebeu
 * (entregue ou enviado; bounce não conta). Do contato saem só primeiro nome,
 * cargo e empresa: e-mail nunca. Passo que ainda não saiu volta como modelo,
 * com os marcadores crus.
 */
export function previaDosPassos(def: CampaignDefinition, sends: SendRecord[], contacts: Contact[]): PreviaPasso[] {
  const porId = new Map(contacts.map((c) => [c.id, c]));
  const daCampanha = sends.filter((s) => s.campaignSlug === def.slug);
  return def.steps.map((step) => {
    const doPasso = daCampanha.filter((s) => s.stepId === step.id);
    const recebidos = doPasso
      .filter((s) => s.status === "sent" || s.status === "delivered")
      .map((s) => ({ send: s, quando: s.scheduledAt ?? s.sentAt ?? "" }))
      .sort((a, b) => b.quando.localeCompare(a.quando));
    const ultimo = recebidos.find((r) => porId.has(r.send.contactId));
    const contato = ultimo ? porId.get(ultimo.send.contactId) : undefined;

    const vars = contato ? templateVars(contato) : {};
    const assunto = segmentar(step.subject, vars);
    const corpo = segmentar(step.body, vars);
    return {
      stepId: step.id,
      offsetDays: step.offsetDays,
      assunto,
      corpo,
      destinatario: contato
        ? {
            primeiroNome: contato.nome.trim().split(/\s+/)[0] || "(sem nome)",
            cargo: contato.cargo?.trim() || undefined,
            empresa: contato.empresa?.trim() || undefined,
          }
        : null,
      enviadoEm: ultimo?.quando || undefined,
      enviados: new Set(doPasso.filter(wasSent).map((s) => s.contactId)).size,
      // Total sobre o texto já montado: contar por segmento faria "," virar palavra.
      palavrasTotal: palavras(corpo.map((s) => s.texto).join("")),
      palavrasPessoais: corpo.reduce((n, s) => n + (s.variavel && !s.faltando ? palavras(s.texto) : 0), 0),
    };
  });
}

// ─── Linha do tempo ──────────────────────────────────────────────────────────

export type TipoLinhaDoTempo =
  "envio" | "bounce" | "alerta" | "resposta" | "negocio" | "importacao" | "campanha" | "agente" | "ciclo";

export type TomLinhaDoTempo = "neutro" | "bom" | "atencao" | "ruim";

export interface ItemLinhaDoTempo {
  id: string;
  /** Momento mais recente do grupo (ISO). */
  at: string;
  /** YYYY-MM-DD no fuso de envio. */
  dateKey: string;
  tipo: TipoLinhaDoTempo;
  tom: TomLinhaDoTempo;
  titulo: string;
  detalhe?: string;
  /** Quantos registros o item agrupa. */
  quantidade: number;
  campaignSlug?: string;
}

export interface LinhaDoTempoData {
  defs: CampaignDefinition[];
  contacts: Contact[];
  sends: SendRecord[];
  events: OutboundEvent[];
  replies: Reply[];
  imports: ImportBatch[];
  agentActivities: AgentActivity[];
  deals?: Deal[];
  runtimes?: CampaignRuntime[];
}

const ROTULO_RESPOSTA: Record<ReplyClass, string> = {
  interested: "interessado",
  not_now: "agora não",
  referral: "indicação",
  negative: "negativa",
  ooo: "fora do escritório",
  other: "outra",
};

const TOM_RESPOSTA: Record<ReplyClass, TomLinhaDoTempo> = {
  interested: "bom",
  not_now: "neutro",
  referral: "bom",
  negative: "atencao",
  ooo: "neutro",
  other: "neutro",
};

/** Só o que o humano move à mão entra na linha do tempo (o resto já aparece como envio ou resposta). */
const ESTAGIO_NEGOCIO: Partial<Record<DealStage, { rotulo: string; tom: TomLinhaDoTempo }>> = {
  reuniao_marcada: { rotulo: "Reunião marcada", tom: "bom" },
  reuniao_realizada: { rotulo: "Reunião realizada", tom: "bom" },
  proposta: { rotulo: "Proposta enviada", tom: "bom" },
  ganho: { rotulo: "Negócio ganho", tom: "bom" },
  perdido: { rotulo: "Negócio perdido", tom: "atencao" },
};

const ROTULO_ATOR: Record<AgentActivity["actor"], string> = { mork: "MORK", console: "console", sistema: "sistema" };

const ROTULO_ATIVIDADE: Record<AgentActivity["kind"], string> = {
  demanda: "demanda",
  briefing: "briefing",
  sugestao: "sugestão",
  crm: "CRM",
  observacao: "observação",
};

function nomeArquivo(caminho: string): string {
  return caminho.split(/[\\/]/).at(-1) ?? caminho;
}

function quemRespondeu(contato: Contact | undefined): string | undefined {
  if (!contato) return undefined;
  const nome = contato.nome.trim().split(/\s+/)[0];
  const partes = [nome, contato.cargo?.trim()].filter(Boolean).join(", ");
  return contato.empresa ? `${partes} (${contato.empresa.trim()})` : partes || undefined;
}

/** Parêntese final do motivo de sync ("(HTTP 429 do Resend: ...)"), que é o que identifica a causa. */
function causaDoSync(motivo: string | null): string {
  return motivo?.match(/\(.*\)$/)?.[0] ?? "";
}

/** Chave de agrupamento da falha: sync com consultas falhas agrupa pela causa, não pela contagem. */
function causaDaFalha(ciclo: CicloAuto): string {
  if (ciclo.syncFalhas !== null && ciclo.syncFalhas > 0) return `sync|${causaDoSync(ciclo.motivoFalha)}`;
  return ciclo.motivoFalha ?? "";
}

/** Motivo de um grupo de ciclos que falharam pela mesma causa ("sync com 10 a 18 consultas falhas ..."). */
function motivoDoGrupo(grupo: CicloAuto[]): string {
  const ultimo = grupo.at(-1);
  const motivos = new Set(grupo.map((c) => c.motivoFalha ?? ""));
  if (motivos.size <= 1) return ultimo?.motivoFalha ?? "motivo não registrado";
  const falhas = grupo.map((c) => c.syncFalhas ?? 0);
  const causa = causaDoSync(ultimo?.motivoFalha ?? null);
  return `sync com ${Math.min(...falhas)} a ${Math.max(...falhas)} consultas falhas por ciclo${causa ? ` ${causa}` : ""}`;
}

/**
 * Tudo o que a máquina fez, num feed só, do mais recente ao mais antigo e
 * AGRUPADO: 32 envios do mesmo passo no mesmo dia viram uma linha, não 32.
 * Entram envios (por dia, campanha e passo), bounces e alertas de entrega,
 * respostas (com a classificação), mudanças de negócio feitas à mão, importações,
 * aprovação e pausa de campanha, atividades do agente e os ciclos da automação.
 */
export function linhaDoTempo(
  data: LinhaDoTempoData,
  ciclos: CicloAuto[],
  limite: number,
  utcOffset: string = FUSO_PADRAO,
): ItemLinhaDoTempo[] {
  const itens: ItemLinhaDoTempo[] = [];
  const dia = (iso: string) => sendDateKey(new Date(iso), utcOffset);
  const campanha = (slug: string) => tituloCampanha(data.defs, slug);

  // Envios: um item por dia + campanha + passo.
  const envios = new Map<
    string,
    { at: string; dateKey: string; slug: string; stepId: string; total: number; entregues: number; bounces: number }
  >();
  for (const send of data.sends) {
    if (!wasSent(send)) continue;
    const ref = send.scheduledAt ?? send.sentAt;
    if (!ref) continue;
    const dateKey = dia(ref);
    const chave = `${dateKey}|${send.campaignSlug}|${send.stepId}`;
    const grupo = envios.get(chave) ?? {
      at: ref,
      dateKey,
      slug: send.campaignSlug,
      stepId: send.stepId,
      total: 0,
      entregues: 0,
      bounces: 0,
    };
    grupo.total += 1;
    if (send.status === "delivered") grupo.entregues += 1;
    if (send.status === "bounced") grupo.bounces += 1;
    if (Date.parse(ref) > Date.parse(grupo.at)) grupo.at = ref;
    envios.set(chave, grupo);
  }
  for (const [chave, g] of envios) {
    const partes = [`${g.entregues} ${plural(g.entregues, "entregue", "entregues")}`];
    if (g.bounces > 0) partes.push(`${g.bounces} ${plural(g.bounces, "bounce", "bounces")}`);
    itens.push({
      id: `envio|${chave}`,
      at: g.at,
      dateKey: g.dateKey,
      tipo: "envio",
      tom: "neutro",
      titulo: `${g.total} ${g.stepId.toUpperCase()} ${plural(g.total, "enviado", "enviados")} · ${campanha(g.slug)}`,
      detalhe: partes.join(", "),
      quantidade: g.total,
      campaignSlug: g.slug,
    });
  }

  // Bounces, denúncias e falhas de envio: um item por dia + campanha + tipo.
  const ALERTAS = {
    bounced: { tipo: "bounce", um: "bounce", varios: "bounces" },
    complained: { tipo: "alerta", um: "denúncia de spam", varios: "denúncias de spam" },
    failed: { tipo: "alerta", um: "falha de envio", varios: "falhas de envio" },
  } as const;
  const alertas = new Map<
    string,
    { at: string; dateKey: string; slug: string; type: keyof typeof ALERTAS; n: number }
  >();
  for (const event of data.events) {
    if (event.type !== "bounced" && event.type !== "complained" && event.type !== "failed") continue;
    const dateKey = dia(event.occurredAt);
    const chave = `${dateKey}|${event.campaignSlug}|${event.type}`;
    const grupo = alertas.get(chave) ?? {
      at: event.occurredAt,
      dateKey,
      slug: event.campaignSlug,
      type: event.type,
      n: 0,
    };
    grupo.n += 1;
    if (Date.parse(event.occurredAt) > Date.parse(grupo.at)) grupo.at = event.occurredAt;
    alertas.set(chave, grupo);
  }
  for (const [chave, g] of alertas) {
    const rotulo = ALERTAS[g.type];
    itens.push({
      id: `alerta|${chave}`,
      at: g.at,
      dateKey: g.dateKey,
      tipo: rotulo.tipo,
      tom: "ruim",
      titulo: `${g.n} ${plural(g.n, rotulo.um, rotulo.varios)} · ${campanha(g.slug)}`,
      quantidade: g.n,
      campaignSlug: g.slug,
    });
  }

  // Respostas: um item por dia + campanha + classificação; resposta única diz de quem veio.
  const contatos = new Map(data.contacts.map((c) => [c.id, c]));
  const respostas = new Map<
    string,
    { at: string; dateKey: string; slug: string; classe: ReplyClass; lista: Reply[] }
  >();
  for (const reply of data.replies) {
    const dateKey = dia(reply.receivedAt);
    const chave = `${dateKey}|${reply.campaignSlug}|${reply.classification}`;
    const grupo = respostas.get(chave) ?? {
      at: reply.receivedAt,
      dateKey,
      slug: reply.campaignSlug,
      classe: reply.classification,
      lista: [],
    };
    grupo.lista.push(reply);
    if (Date.parse(reply.receivedAt) > Date.parse(grupo.at)) grupo.at = reply.receivedAt;
    respostas.set(chave, grupo);
  }
  for (const [chave, g] of respostas) {
    const n = g.lista.length;
    itens.push({
      id: `resposta|${chave}`,
      at: g.at,
      dateKey: g.dateKey,
      tipo: "resposta",
      tom: TOM_RESPOSTA[g.classe],
      titulo: `${n} ${plural(n, "resposta", "respostas")} · ${ROTULO_RESPOSTA[g.classe]} · ${campanha(g.slug)}`,
      detalhe: n === 1 ? quemRespondeu(contatos.get(g.lista[0]!.contactId)) : undefined,
      quantidade: n,
      campaignSlug: g.slug,
    });
  }

  // Negócios: só os movimentos manuais (de reunião marcada em diante).
  for (const deal of data.deals ?? []) {
    deal.stageHistory.forEach((mudanca, i) => {
      const rotulo = ESTAGIO_NEGOCIO[mudanca.stage];
      if (!rotulo) return;
      const empresa = deal.empresa?.trim() || contatos.get(deal.contactId)?.empresa?.trim();
      itens.push({
        id: `negocio|${deal.id}|${i}`,
        at: mudanca.at,
        dateKey: dia(mudanca.at),
        tipo: "negocio",
        tom: rotulo.tom,
        titulo: empresa ? `${rotulo.rotulo} · ${empresa}` : rotulo.rotulo,
        detalhe: mudanca.motivo ? textoSeguro(mudanca.motivo) : undefined,
        quantidade: 1,
        campaignSlug: deal.campaignSlug,
      });
    });
  }

  // Importações: uma por lote.
  for (const lote of data.imports) {
    const partes = [`${lote.rows} ${plural(lote.rows, "linha", "linhas")} em ${nomeArquivo(lote.file)}`];
    if (lote.duplicates > 0) partes.push(`${lote.duplicates} ${plural(lote.duplicates, "duplicado", "duplicados")}`);
    if (lote.invalid > 0) partes.push(`${lote.invalid} ${plural(lote.invalid, "inválido", "inválidos")}`);
    if (lote.excluded > 0) partes.push(`${lote.excluded} ${plural(lote.excluded, "excluído", "excluídos")}`);
    itens.push({
      id: `importacao|${lote.id}`,
      at: lote.importedAt,
      dateKey: dia(lote.importedAt),
      tipo: "importacao",
      tom: "neutro",
      titulo: `${lote.imported} ${plural(lote.imported, "contato importado", "contatos importados")}`,
      detalhe: textoSeguro(partes.join(", ")),
      quantidade: lote.imported,
    });
  }

  // Campanhas: aprovação e pausa (o que o humano decidiu).
  for (const runtime of data.runtimes ?? []) {
    if (runtime.approvedAt) {
      itens.push({
        id: `campanha|${runtime.slug}|aprovada`,
        at: runtime.approvedAt,
        dateKey: dia(runtime.approvedAt),
        tipo: "campanha",
        tom: "neutro",
        titulo: `Campanha aprovada · ${campanha(runtime.slug)}`,
        quantidade: 1,
        campaignSlug: runtime.slug,
      });
    }
    if (runtime.pausedAt) {
      const motivo = runtime.pausedReason
        ? (MOTIVOS_DE_PAUSA[runtime.pausedReason] ?? textoSeguro(runtime.pausedReason))
        : undefined;
      itens.push({
        id: `campanha|${runtime.slug}|pausada`,
        at: runtime.pausedAt,
        dateKey: dia(runtime.pausedAt),
        tipo: "campanha",
        tom: "atencao",
        titulo: `Campanha pausada · ${campanha(runtime.slug)}`,
        detalhe: motivo,
        quantidade: 1,
        campaignSlug: runtime.slug,
      });
    }
  }

  // Atividades do agente: uma por registro (cada resumo é único).
  for (const atividade of data.agentActivities) {
    itens.push({
      id: `agente|${atividade.id}`,
      at: atividade.at,
      dateKey: dia(atividade.at),
      tipo: "agente",
      tom: "neutro",
      titulo: textoSeguro(atividade.summary, 280),
      detalhe: `${ROTULO_ATOR[atividade.actor]} · ${ROTULO_ATIVIDADE[atividade.kind]}`,
      quantidade: 1,
      campaignSlug: atividade.refs?.campaignSlug,
    });
  }

  // Ciclos da automação: por dia, os concluídos juntos e as falhas juntas por causa
  // (a contagem de consultas falhas muda a cada ciclo; a causa é a mesma).
  const gruposDeCiclo = new Map<string, { dateKey: string; ciclos: CicloAuto[] }>();
  for (const ciclo of ciclos) {
    const dateKey = dia(ciclo.startedAt);
    const desfecho = ciclo.ok ? "ok" : ciclo.emAberto ? "aberto" : `falhou|${causaDaFalha(ciclo)}`;
    const chave = `${dateKey}|${desfecho}`;
    const grupo = gruposDeCiclo.get(chave) ?? { dateKey, ciclos: [] };
    grupo.ciclos.push(ciclo);
    gruposDeCiclo.set(chave, grupo);
  }
  for (const [chave, g] of gruposDeCiclo) {
    const n = g.ciclos.length;
    const horas = listaPt(g.ciclos.map((c) => horaLocal(c.startedAt, utcOffset)));
    // Com um ciclo só, a hora já está na coluna do horário: não repete no detalhe.
    const comHoras = (texto: string | null) => (n === 1 ? (texto ?? undefined) : texto ? `${horas} · ${texto}` : horas);
    const ultimo = g.ciclos.at(-1)!;
    const at = ultimo.endedAt ?? ultimo.startedAt;
    const base = { id: `ciclo|${chave}`, at, dateKey: g.dateKey, tipo: "ciclo" as const, quantidade: n };
    if (ultimo.ok) {
      const disparados = g.ciclos.reduce((soma, c) => soma + c.sent, 0);
      const bloqueio = disparados === 0 ? ultimo.planBlocked : null;
      itens.push({
        ...base,
        tom: disparados > 0 ? "bom" : "neutro",
        titulo: `${n} ${plural(n, "ciclo concluído", "ciclos concluídos")} · ${
          disparados > 0
            ? `${disparados} ${plural(disparados, "e-mail disparado", "e-mails disparados")}`
            : "nenhum e-mail disparado"
        }`,
        detalhe: comHoras(bloqueio),
      });
    } else if (ultimo.emAberto) {
      itens.push({
        ...base,
        tom: "atencao",
        titulo: "Ciclo iniciado, sem conclusão registrada",
        detalhe: comHoras(null),
      });
    } else {
      itens.push({
        ...base,
        tom: "ruim",
        titulo: `${n} ${plural(n, "ciclo falhou", "ciclos falharam")}`,
        detalhe: comHoras(motivoDoGrupo(g.ciclos)),
      });
    }
  }

  return itens
    .filter((item) => Number.isFinite(Date.parse(item.at)))
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at) || a.id.localeCompare(b.id))
    .slice(0, Math.max(0, limite));
}

/** Agrupa o feed (já ordenado) por dia, preservando a ordem. */
export function agruparPorDia(itens: ItemLinhaDoTempo[]): Array<{ dateKey: string; itens: ItemLinhaDoTempo[] }> {
  const grupos: Array<{ dateKey: string; itens: ItemLinhaDoTempo[] }> = [];
  for (const item of itens) {
    const ultimo = grupos.at(-1);
    if (ultimo && ultimo.dateKey === item.dateKey) ultimo.itens.push(item);
    else grupos.push({ dateKey: item.dateKey, itens: [item] });
  }
  return grupos;
}

/* ─── Respostas das cartas por 1.000 envios (PRD-PROSPECT §14, melhoria 5) ─── */

/** Abaixo disto de envios num grupo, a taxa sai com "amostra pequena". */
export const AMOSTRA_MINIMA_ENVIOS = 200;

/** Envio de carta que saiu de verdade (mesma regra do `resumoCaixa`: pending, failed e canceled não contam). */
function cartaSaiu(s: SendRecord): boolean {
  return (
    s.canal === "mailbox" &&
    Boolean(s.letterId) &&
    s.status !== "pending" &&
    s.status !== "failed" &&
    s.status !== "canceled"
  );
}

export interface GrupoDeResposta {
  /** Rótulo pronto para a tela (lote, estratégia, "com convite"). */
  grupo: string;
  cartas: number;
  envios: number;
  /** Cartas com resposta de gente (uma por carta, por mais mensagens que a pessoa mande). */
  respostas: number;
  /** respostas / envios × 1.000; null sem envio. */
  porMil: number | null;
  /** Menos de `AMOSTRA_MINIMA_ENVIOS` envios: a taxa é pista, não conclusão. */
  amostraPequena: boolean;
}

export interface RespostasDasCartas {
  envios: number;
  cartasEnviadas: number;
  respostas: number;
  geral: GrupoDeResposta;
  porLote: GrupoDeResposta[];
  porEstrategia: GrupoDeResposta[];
  /** "com convite" primeiro. Convite que veio DEPOIS da resposta não conta como "com". */
  porConvite: GrupoDeResposta[];
}

export interface RespostasDasCartasData {
  letters: ReadonlyArray<Pick<Letter, "id" | "lote" | "contactId" | "estrategia">>;
  sends: readonly SendRecord[];
  /** Respostas lidas pelo vigia da caixa. Só `tipo: "resposta"` é gente (descadastro, ausência e bounce não contam). */
  inbox: ReadonlyArray<Pick<InboxItem, "contactId" | "letterId" | "tipo" | "recebidaEm" | "classificacao">>;
  /** Respostas registradas à mão (`outbound:reply`). Só as de lote de carta (`cartas:<lote>`) e sem "ooo". */
  replies: ReadonlyArray<Pick<Reply, "contactId" | "campaignSlug" | "classification" | "receivedAt">>;
  contacts: ReadonlyArray<Pick<Contact, "id" | "custom">>;
}

function grupoDeResposta(grupo: string, cartas: number, envios: number, respostas: number): GrupoDeResposta {
  return {
    grupo,
    cartas,
    envios,
    respostas,
    porMil: envios === 0 ? null : (respostas / envios) * 1000,
    amostraPequena: envios < AMOSTRA_MINIMA_ENVIOS,
  };
}

/** Dia do convite no LinkedIn (`custom.toque_previo = "enviado 2026-12-09"`); undefined sem convite feito. */
function diaDoConvite(contact: Pick<Contact, "custom"> | undefined): string | undefined {
  const valor = (contact?.custom[TOQUE_PREVIO_CUSTOM] ?? "").trim();
  const m = /^enviado\s+(\d{4}-\d{2}-\d{2})/.exec(valor);
  return m?.[1];
}

/**
 * Respostas de gente por 1.000 envios das cartas, por lote, por estratégia e com
 * ou sem convite no LinkedIn. Uma carta conta uma resposta no máximo. Resposta do
 * vigia vale pelo `letterId`; sem ele (conversa nova), vale pelo contato quando
 * chegou depois do primeiro envio da carta. É contagem, não causalidade: com
 * poucas centenas de envios a diferença entre grupos é pista.
 */
export function respostasDasCartas(data: RespostasDasCartasData): RespostasDasCartas {
  const enviosPorCarta = new Map<string, number>();
  const primeiroEnvio = new Map<string, string>();
  for (const s of data.sends) {
    if (!cartaSaiu(s)) continue;
    const id = s.letterId as string;
    enviosPorCarta.set(id, (enviosPorCarta.get(id) ?? 0) + 1);
    const quando = s.sentAt ?? s.scheduledAt ?? "";
    const antes = primeiroEnvio.get(id);
    if (quando && (!antes || quando < antes)) primeiroEnvio.set(id, quando);
  }
  const enviadas = data.letters.filter((l) => (enviosPorCarta.get(l.id) ?? 0) > 0);
  const contatoPorId = new Map(data.contacts.map((c) => [c.id, c]));

  // Primeira resposta de gente de cada carta (ISO), se houve.
  const respostaDa = new Map<string, string>();
  const marcar = (letterId: string, quando: string) => {
    const antes = respostaDa.get(letterId);
    if (!antes || quando < antes) respostaDa.set(letterId, quando);
  };
  const cartasDoContato = new Map<string, Array<(typeof enviadas)[number]>>();
  for (const l of enviadas) {
    const lista = cartasDoContato.get(l.contactId);
    if (lista) lista.push(l);
    else cartasDoContato.set(l.contactId, [l]);
  }
  const porContatoDepoisDoEnvio = (contactId: string, quando: string, lote?: string) => {
    for (const l of cartasDoContato.get(contactId) ?? []) {
      if (lote !== undefined && l.lote !== lote) continue;
      const inicio = primeiroEnvio.get(l.id) ?? "";
      if (inicio && quando >= inicio) marcar(l.id, quando);
    }
  };
  for (const item of data.inbox) {
    // "Fora do escritório" não é resposta de gente.
    if (item.tipo !== "resposta" || item.classificacao === "ooo") continue;
    if (item.letterId) {
      if (enviosPorCarta.has(item.letterId)) marcar(item.letterId, item.recebidaEm);
    } else porContatoDepoisDoEnvio(item.contactId, item.recebidaEm);
  }
  for (const r of data.replies) {
    if (r.classification === "ooo" || !r.campaignSlug.startsWith("cartas:")) continue;
    porContatoDepoisDoEnvio(r.contactId, r.receivedAt, r.campaignSlug.slice("cartas:".length));
  }

  const agrupar = (chave: (l: (typeof enviadas)[number]) => string): GrupoDeResposta[] => {
    const grupos = new Map<string, { cartas: number; envios: number; respostas: number }>();
    for (const l of enviadas) {
      const k = chave(l);
      const g = grupos.get(k) ?? { cartas: 0, envios: 0, respostas: 0 };
      g.cartas += 1;
      g.envios += enviosPorCarta.get(l.id) ?? 0;
      if (respostaDa.has(l.id)) g.respostas += 1;
      grupos.set(k, g);
    }
    return [...grupos.entries()]
      .map(([k, g]) => grupoDeResposta(k, g.cartas, g.envios, g.respostas))
      .sort((a, b) => b.envios - a.envios || a.grupo.localeCompare(b.grupo));
  };

  const comConvite = (l: (typeof enviadas)[number]): boolean => {
    const dia = diaDoConvite(contatoPorId.get(l.contactId));
    if (!dia) return false;
    const resposta = respostaDa.get(l.id);
    // Convite feito depois de a pessoa responder não ajudou a resposta: a carta fica em "sem convite".
    return !resposta || dia <= resposta.slice(0, 10);
  };
  const porConvite = agrupar((l) => (comConvite(l) ? "com convite" : "sem convite")).sort(
    (a, b) => Number(b.grupo === "com convite") - Number(a.grupo === "com convite"),
  );

  const envios = enviadas.reduce((acc, l) => acc + (enviosPorCarta.get(l.id) ?? 0), 0);
  const respostas = enviadas.filter((l) => respostaDa.has(l.id)).length;
  return {
    envios,
    cartasEnviadas: enviadas.length,
    respostas,
    geral: grupoDeResposta("todas", enviadas.length, envios, respostas),
    porLote: agrupar((l) => l.lote),
    porEstrategia: agrupar((l) => l.estrategia),
    porConvite,
  };
}
