import path from "node:path";
import type { EventoAoVivo } from "./ao-vivo-core";
import { sendDateKey } from "./config";
import { empresaDoDemo } from "./demo-nomes";
import { cadenciaPadrao } from "./regras-carta";
import type { SeatSlug } from "./team";
import type {
  AgentActivity,
  AiBriefing,
  Company,
  Contact,
  CrmTask,
  Deal,
  Demand,
  DemandKind,
  InboxItem,
  Letter,
  Pesquisa,
  Reply,
  ReplyClass,
  SendRecord,
} from "./types";

/**
 * DEMO VIVO: o modo demonstração do console (`?demo=1`, store em `.outbound-demo/`)
 * ganha vida sozinho. A cada "tick" (disparado pelo polling do console, com limite
 * por TEMPO e não por aba), o simulador gera 1 ou 2 acontecimentos plausíveis e
 * grava no store de demo: carta importada pelo NIX, nota da MIRA, pesquisa do THAO,
 * aprovação, envio (registro FALSO, nada sai), resposta chegando e classificada
 * pelo TAY alguns ticks depois, toque no LinkedIn, reunião de vez em quando,
 * demanda e briefing. Cada acontecimento pode vir com uma CONVERSA curta entre
 * agentes ("NIX → MORK: 6 cartas novas no lote demo-vivo-3").
 *
 * Este arquivo é PURO (sem disco, sem relógio, sem Math.random): recebe o mundo,
 * o estado e o instante e devolve o mundo novo. A parte com disco e lock fica em
 * `demo-vivo-tick.ts`, atrás de DUAS checagens (`podeSimular`): a requisição é
 * de demo E o diretório é o de demo. Fora disso nada roda.
 *
 * Tudo inventado: nomes comuns, empresas "... Demo" (demo-nomes.ts), domínios `.example` (TLD
 * reservado, nunca entrega). Só mexe no que ele mesmo criou (prefixo `demo-vivo-`);
 * os dados semeados por `pnpm outbound:demo` ficam como estão. Teto e reciclagem:
 * passou de TETO_CARTAS cartas geradas, o lote gerado mais antigo sai inteiro.
 */

export const DEMO_DIR_NOME = ".outbound-demo";
export const ARQUIVO_DO_VIVO = "vivo.json";
export const PREFIXO = "demo-vivo-";

/** Intervalo entre ticks (ms): sorteado entre o mínimo e o máximo a cada tick. */
export const TICK_MIN_MS = 5_000;
export const TICK_MAX_MS = 9_000;
/** Resposta nova espera este tempo antes de o TAY classificar (uns dois ticks). */
export const CLASSIFICAR_APOS_MS = 20_000;
/** Follow-up (t2) de carta enviada pelo simulador sai depois deste tempo (tempo comprimido de demo). */
export const FOLLOWUP_APOS_MS = 90_000;
export const TETO_CARTAS = 240;
export const TETO_DEMANDAS = 40;
export const TETO_ATIVIDADES = 80;
export const TETO_CONVERSAS = 60;
export const BRIEFING_A_CADA_MS = 10 * 60_000;
/** Rascunhos (ou aprovadas sem envio) acima disto: o NIX espera a fila andar. */
export const ESTOQUE_MAXIMO = 12;

/** Tempo entre o envio simulado e a entrega. */
const ENTREGUE_APOS_MS = 12_000;

/* ─── Guardas ────────────────────────────────────────────────────────────── */

export interface ContextoDaGuarda {
  isDemo: boolean;
  /** Diretório onde o tick vai gravar. */
  dir: string;
  env?: Record<string, string | undefined>;
  cwd?: string;
}

/**
 * As duas checagens que liberam o simulador, mais as travas de ambiente:
 * 1. a requisição é de demo (`?demo=1`);
 * 2. o diretório é EXATAMENTE `<repo>/.outbound-demo` e não é o store real
 *    (`OUTBOUND_STORE_DIR` apontando para o demo também trava);
 * 3. nunca em produção (`NODE_ENV=production`, Vercel) e nunca com
 *    `OUTBOUND_DEMO_VIVO=0` (interruptor para desligar à mão).
 */
export function podeSimular(ctx: ContextoDaGuarda): { ok: true } | { ok: false; motivo: string } {
  const env = ctx.env ?? process.env;
  const cwd = ctx.cwd ?? process.cwd();
  if (!ctx.isDemo) return { ok: false, motivo: "a requisição não é de demonstração" };
  if (env.NODE_ENV === "production" || env.VERCEL) return { ok: false, motivo: "produção: o demo vivo fica desligado" };
  if (env.OUTBOUND_DEMO_VIVO === "0") return { ok: false, motivo: "OUTBOUND_DEMO_VIVO=0 desligou o simulador" };
  const alvo = path.resolve(ctx.dir);
  const demo = path.resolve(cwd, DEMO_DIR_NOME);
  if (alvo !== demo) return { ok: false, motivo: "o diretório não é o store de demonstração" };
  const real = path.resolve(env.OUTBOUND_STORE_DIR?.trim() || path.join(cwd, ".outbound"));
  if (alvo === real) return { ok: false, motivo: "o store de demonstração coincide com o store real" };
  return { ok: true };
}

/* ─── Estado do simulador (vivo.json, dentro de .outbound-demo) ──────────── */

export interface ConversaDoDemo {
  id: string;
  em: string;
  de: SeatSlug;
  para: SeatSlug;
  texto: string;
}

export interface EstadoDoVivo {
  versao: 1;
  /** Estado do PRNG (LCG): o simulador é determinístico dado o estado. */
  rng: number;
  /** Contador de ids gerados. */
  seq: number;
  /** Ticks aplicados: o console recarrega quando muda. */
  ticks: number;
  proximoTickEm?: string;
  /** Número do lote gerado em montagem (`demo-vivo-<n>`). */
  lote: number;
  ultimoBriefingEm?: string;
  conversas: ConversaDoDemo[];
}

export function estadoInicial(semente = 20261216): EstadoDoVivo {
  return { versao: 1, rng: semente >>> 0, seq: 0, ticks: 0, lote: 1, conversas: [] };
}

/** Lê o JSON do arquivo com tolerância: qualquer coisa estranha vira estado inicial. */
export function lerEstado(bruto: unknown): EstadoDoVivo {
  const e = bruto as Partial<EstadoDoVivo> | null;
  if (!e || typeof e !== "object" || e.versao !== 1) return estadoInicial();
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);
  return {
    versao: 1,
    rng: num(e.rng, 20261216) >>> 0,
    seq: num(e.seq, 0),
    ticks: num(e.ticks, 0),
    lote: Math.max(1, num(e.lote, 1)),
    ...(typeof e.proximoTickEm === "string" ? { proximoTickEm: e.proximoTickEm } : {}),
    ...(typeof e.ultimoBriefingEm === "string" ? { ultimoBriefingEm: e.ultimoBriefingEm } : {}),
    conversas: Array.isArray(e.conversas) ? e.conversas.slice(-TETO_CONVERSAS) : [],
  };
}

/** Limite por tempo: o tick só roda quando o prazo sorteado venceu (não importa quantas abas pedem). */
export function deveTicar(estado: EstadoDoVivo, agora: Date): boolean {
  if (!estado.proximoTickEm) return true;
  const prazo = Date.parse(estado.proximoTickEm);
  // Prazo ilegível ou longe demais no futuro (relógio mudou): vale como vencido.
  return Number.isNaN(prazo) || agora.getTime() >= prazo || prazo - agora.getTime() > TICK_MAX_MS * 4;
}

/* ─── Mundo (as coleções que o simulador toca) ───────────────────────────── */

export interface MundoDoDemo {
  contacts: Contact[];
  companies: Company[];
  letters: Letter[];
  sends: SendRecord[];
  inbox: InboxItem[];
  replies: Reply[];
  tasks: CrmTask[];
  demands: Demand[];
  deals: Deal[];
  pesquisas: Pesquisa[];
  agentActivities: AgentActivity[];
  briefings: AiBriefing[];
}

export type ColecaoDoDemo = keyof MundoDoDemo;

export type TipoDeAcao =
  | "importar"
  | "criticar"
  | "pesquisar"
  | "aprovar"
  | "enviar"
  | "responder"
  | "classificar"
  | "linkedin"
  | "reuniao"
  | "demanda"
  | "briefing";

export interface Ocorrencia {
  tipo: TipoDeAcao;
  texto: string;
}

export interface ResultadoDoTick {
  mundo: MundoDoDemo;
  estado: EstadoDoVivo;
  ocorrencias: Ocorrencia[];
  /** Coleções que mudaram (só estas são regravadas). */
  mudou: ColecaoDoDemo[];
}

/** Peso de cada ação no sorteio: envio é o mais comum, reunião é rara. */
export const PESOS: Record<Exclude<TipoDeAcao, "classificar">, number> = {
  enviar: 32,
  linkedin: 9,
  importar: 8,
  criticar: 8,
  pesquisar: 7,
  responder: 5,
  aprovar: 6,
  demanda: 6,
  briefing: 2,
  reuniao: 1.5,
};

const NOMES = [
  "Ana",
  "Bruno",
  "Camila",
  "Daniel",
  "Eduarda",
  "Felipe",
  "Gabriel",
  "Helena",
  "Igor",
  "Juliana",
  "Lucas",
  "Mariana",
  "Natália",
  "Otávio",
  "Patrícia",
  "Rafael",
  "Sofia",
  "Thiago",
  "Vanessa",
  "Vinícius",
];
const CARGOS = ["Diretor de Operações", "Diretora Comercial", "CEO", "COO", "Gerente de Operações", "Sócio-diretor"];
const SETORES = ["Logística", "Construção", "Indústria", "Saúde", "Varejo", "Serviços"];

const FATOS = [
  "Abriu uma unidade nova neste semestre.",
  "Anunciou a contratação de uma equipe de operações.",
  "Publicou que vai dobrar a capacidade de atendimento.",
  "Lançou uma linha nova de produtos no último mês.",
  "Comemorou dez anos de operação.",
  "Abriu vagas para analista de planejamento.",
];

/** O que o lead inventado escreve. O TAY classifica pelo texto, então tela e etiqueta sempre combinam. */
const RESPOSTAS: Array<{ texto: string; classe: ReplyClass }> = [
  { texto: "Gostei da ideia, vamos conversar? Quero entender como funcionaria aqui.", classe: "interested" },
  { texto: "Gostei da ideia, vamos conversar. Terça de manhã funciona para você?", classe: "interested" },
  { texto: "Faz sentido sim. Me manda dois horários que eu chamo meu sócio.", classe: "interested" },
  { texto: "Boa ideia, mas agora estamos no fechamento do ano. Me procura mês que vem?", classe: "not_now" },
  { texto: "Neste momento não é prioridade. Podemos retomar no próximo trimestre.", classe: "not_now" },
  { texto: "Quem cuida disso aqui é a nossa diretora de operações. Vou te passar o contato dela.", classe: "referral" },
  { texto: "Obrigado pelo contato, mas não temos interesse.", classe: "negative" },
];

const APAGARIA = [
  "está com cara de anúncio",
  "pede reunião cedo demais",
  "abre genérica, parece mala direta",
  "não deixa claro quem escreve",
];

const DEMANDAS: Array<{ titulo: string; kind: DemandKind; cadeira: SeatSlug }> = [
  { titulo: "Separar empresas de logística para o próximo lote", kind: "leads", cadeira: "garimpo" },
  { titulo: "Revisar a cadência dos follow-ups", kind: "copy", cadeira: "verbo" },
  { titulo: "Resumo semanal das respostas", kind: "resposta", cadeira: "trato" },
  { titulo: "Conferir os bounces da semana", kind: "operacao", cadeira: "forja" },
  { titulo: "Ajustar o filtro de cargos da lista", kind: "leads", cadeira: "garimpo" },
  { titulo: "Painel de reuniões por segmento", kind: "analise", cadeira: "mork" },
  { titulo: "Reescrever as aberturas mais longas", kind: "copy", cadeira: "verbo" },
  { titulo: "Atalho para marcar reunião no Hoje", kind: "operacao", cadeira: "forja" },
  { titulo: "Reler as cartas com nota abaixo de 8", kind: "copy", cadeira: "mira" },
  { titulo: "Comparar as notas dos dois últimos lotes", kind: "analise", cadeira: "mira" },
];

const NOME_DO_AGENTE: Record<SeatSlug, string> = {
  mork: "MORK",
  verbo: "NIX",
  garimpo: "THAO",
  trato: "TAY",
  forja: "ZED",
  mira: "MIRA",
};

/* ─── PRNG ───────────────────────────────────────────────────────────────── */

class Sorteio {
  constructor(public estado: number) {}
  proximo(): number {
    this.estado = (Math.imul(this.estado, 1664525) + 1013904223) >>> 0;
    return this.estado / 4_294_967_296;
  }
  inteiro(min: number, max: number): number {
    return min + Math.floor(this.proximo() * (max - min + 1));
  }
  um<T>(lista: readonly T[]): T {
    return lista[Math.floor(this.proximo() * lista.length)] as T;
  }
  chance(p: number): boolean {
    return this.proximo() < p;
  }
}

/* ─── Utilidades ─────────────────────────────────────────────────────────── */

const ehGerado = (id: string | undefined) => typeof id === "string" && id.startsWith(PREFIXO);
const loteGerado = (lote: string) => lote.startsWith(PREFIXO);
const numeroDoLote = (lote: string) => Number(lote.slice(PREFIXO.length)) || 0;

/** Janela plausível de envio: dia útil, 08:00 às 19:00 em São Paulo (UTC-3). */
export function dentroDaJanela(agora: Date): boolean {
  const local = new Date(agora.getTime() - 3 * 3_600_000);
  const dia = local.getUTCDay();
  const hora = local.getUTCHours();
  return dia >= 1 && dia <= 5 && hora >= 8 && hora < 19;
}

function diaLocal(agora: Date, mais = 0): string {
  return new Date(agora.getTime() - 3 * 3_600_000 + mais * 86_400_000).toISOString().slice(0, 10);
}

/** Próximo dia útil às 10:00 de São Paulo (ISO). */
function proximoDiaUtilAs10(agora: Date): string {
  for (let k = 1; k <= 4; k += 1) {
    const chave = diaLocal(agora, k);
    const dow = new Date(`${chave}T12:00:00Z`).getUTCDay();
    if (dow >= 1 && dow <= 5) return new Date(`${chave}T13:00:00Z`).toISOString();
  }
  return new Date(agora.getTime() + 86_400_000).toISOString();
}

const fmtDia = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "long" });

function toques(n: number, empresa: string): Letter["toques"] {
  return [
    {
      id: "t1",
      offsetDays: 0,
      assunto: `uma ideia para a ${empresa}`,
      corpo: "Texto de demonstração do primeiro toque, gerado pelo simulador.",
    },
    {
      id: "t2",
      offsetDays: cadenciaPadrao("t2"),
      assunto: `re: uma ideia para a ${empresa}`,
      corpo: "Texto de demonstração do segundo toque.",
    },
    {
      id: "t3",
      offsetDays: cadenciaPadrao("t3"),
      assunto: `re: uma ideia para a ${empresa}`,
      corpo: `Texto de demonstração do terceiro toque (${n}).`,
    },
  ];
}

/* ─── O tick ─────────────────────────────────────────────────────────────── */

/**
 * Um passo do simulador: 1 ou 2 acontecimentos (a classificação pendente do TAY
 * entra primeiro quando há), aplicados sobre CÓPIAS das coleções. Puro.
 */
export function simularTick(
  mundoAntes: MundoDoDemo,
  estadoAntes: EstadoDoVivo,
  agora: Date,
  /**
   * O limite diário que a pílula "envios hoje" do console mostra (e o fuso da conta). Com ele o simulador
   * pára de enviar ao chegar no limite: antes a pílula do demo estourava (147/80, em tom de alerta).
   */
  opts: { limiteDeEnviosHoje?: number; utcOffset?: string } = {},
): ResultadoDoTick {
  const r = new Sorteio(estadoAntes.rng);
  const estado: EstadoDoVivo = { ...estadoAntes, conversas: [...estadoAntes.conversas] };
  const mundo: MundoDoDemo = { ...mundoAntes };
  const mudou = new Set<ColecaoDoDemo>();
  const ocorrencias: Ocorrencia[] = [];
  const iso = agora.toISOString();
  const agoraMs = agora.getTime();
  let offsetConversa = 0;

  /** Copia a coleção na primeira escrita (o mundo de entrada nunca é mutado). */
  const escrever = <K extends ColecaoDoDemo>(k: K): MundoDoDemo[K] => {
    if (!mudou.has(k)) {
      mundo[k] = [...mundoAntes[k]] as MundoDoDemo[K];
      mudou.add(k);
    }
    return mundo[k];
  };
  const novoId = (tipo: string) => `${PREFIXO}${tipo}-${(estado.seq += 1)}`;
  const conversa = (de: SeatSlug, para: SeatSlug, texto: string) => {
    offsetConversa += 400;
    const id = novoId("conversa");
    estado.conversas.push({ id, em: new Date(agoraMs + offsetConversa).toISOString(), de, para, texto });
  };
  const atividade = (summary: string, kind: AgentActivity["kind"] = "observacao") => {
    escrever("agentActivities").push({ id: novoId("atividade"), actor: "mork", kind, summary, at: iso });
  };
  const contatoPorId = new Map(mundo.contacts.map((c) => [c.id, c]));

  /* O que saiu há alguns segundos já chegou: sem isto "entregues" ficaria parado enquanto "enviados" sobe. */
  const chegou = (s: SendRecord) =>
    ehGerado(s.id) && s.status === "sent" && !!s.sentAt && agoraMs - Date.parse(s.sentAt) >= ENTREGUE_APOS_MS;
  if (mundo.sends.some(chegou)) {
    escrever("sends");
    mundo.sends = mundo.sends.map((s) => (chegou(s) ? { ...s, status: "delivered" as const } : s));
  }
  const empresaDe = (contactId: string) => contatoPorId.get(contactId)?.empresa ?? "empresa demo";

  /* ── Leituras do mundo (só o que o simulador gerou) ── */
  const cartasGeradas = () => mundo.letters.filter((l) => loteGerado(l.lote));
  const t1Enviado = new Set(
    mundo.sends.filter((s) => ehGerado(s.id) && s.stepId === "t1" && s.letterId).map((s) => s.letterId as string),
  );
  const t2Enviado = new Set(
    mundo.sends.filter((s) => ehGerado(s.id) && s.stepId === "t2" && s.letterId).map((s) => s.letterId as string),
  );
  const t1Em = new Map(
    mundo.sends
      .filter((s) => ehGerado(s.id) && s.stepId === "t1" && s.letterId && s.sentAt)
      .map((s) => [s.letterId as string, s] as const),
  );
  const comResposta = new Set(mundo.inbox.filter((i) => ehGerado(i.id)).map((i) => i.letterId));
  // Quem respondeu, pediu para sair ou voltou (bounce) não recebe o segundo toque: por carta e por contato,
  // contando também o que veio semeado. Antes o simulador mandava follow-up para quem já tinha respondido.
  // Lido na hora de usar (e não no começo do tick): a resposta que entrou NESTE tick também conta.
  const quemRespondeu = () => ({
    contatos: new Set([
      ...mundo.inbox.filter((i) => i.tipo !== "ausencia").map((i) => i.contactId),
      ...mundo.replies.filter((x) => x.classification !== "ooo").map((x) => x.contactId),
      ...mundo.contacts.filter((c) => c.status === "suppressed").map((c) => c.id),
    ]),
    cartas: new Set(mundo.inbox.filter((i) => i.tipo !== "ausencia").map((i) => i.letterId)),
  });
  const cartasParaFollowUp = (letters: readonly Letter[]): Letter[] => {
    const respondeu = quemRespondeu();
    return letters.filter(
      (l) =>
        t1Em.has(l.id) &&
        !t2Enviado.has(l.id) &&
        !respondeu.cartas.has(l.id) &&
        !respondeu.contatos.has(l.contactId) &&
        agoraMs - Date.parse(t1Em.get(l.id)!.sentAt!) > FOLLOWUP_APOS_MS,
    );
  };
  // A mesma conta da pílula do console (`usedTodayCount`): o que foi enviado ou agendado hoje, no fuso da conta.
  const hoje = sendDateKey(agora, opts.utcOffset ?? "-03:00");
  const enviadosHoje = mundo.sends.filter((s) => {
    if (s.status === "canceled" || s.status === "failed") return false;
    const ref = s.scheduledAt ?? s.sentAt;
    return ref !== undefined && sendDateKey(new Date(ref), opts.utcOffset ?? "-03:00") === hoje;
  }).length;
  const vagasHoje =
    opts.limiteDeEnviosHoje === undefined ? Infinity : Math.max(0, opts.limiteDeEnviosHoje - enviadosHoje);

  const viavel = {
    enviar: () =>
      vagasHoje > 0 &&
      (cartasGeradas().some((l) => l.status === "aprovada" && !t1Enviado.has(l.id)) ||
        cartasParaFollowUp(cartasGeradas()).length > 0),
    linkedin: () => mundo.tasks.some((t) => ehGerado(t.id) && t.status === "aberta"),
    // O NIX só escreve mais quando a fila andou: sem isso o lote novo empurra o enviado para a reciclagem.
    importar: () =>
      cartasGeradas().filter((l) => l.status === "draft").length < ESTOQUE_MAXIMO &&
      cartasGeradas().filter((l) => l.status === "aprovada").length < ESTOQUE_MAXIMO,
    criticar: () => cartasGeradas().some((l) => l.status === "draft" && !l.critica),
    pesquisar: () => {
      const feitas = new Set(mundo.pesquisas.map((p) => p.dominio));
      return mundo.companies.some((c) => ehGerado(c.id) && !feitas.has(c.dominio));
    },
    responder: () =>
      cartasGeradas().some(
        (l) => t1Em.has(l.id) && !comResposta.has(l.id) && agoraMs - Date.parse(t1Em.get(l.id)!.sentAt!) > 30_000,
      ),
    aprovar: () => cartasGeradas().some((l) => l.status === "draft" && l.critica),
    demanda: () => true,
    briefing: () => !estado.ultimoBriefingEm || agoraMs - Date.parse(estado.ultimoBriefingEm) >= BRIEFING_A_CADA_MS,
    reuniao: () =>
      mundo.deals.some((d) => ehGerado(d.id) && d.stage === "respondeu") &&
      !mundo.deals.some(
        (d) =>
          ehGerado(d.id) &&
          d.stageHistory.some((h) => h.stage === "reuniao_marcada" && agoraMs - Date.parse(h.at) < 5 * 60_000),
      ),
  } satisfies Record<Exclude<TipoDeAcao, "classificar">, () => boolean>;

  /* ── Ações ── */

  const acoes: Record<TipoDeAcao, () => void> = {
    importar() {
      let lote = `${PREFIXO}${estado.lote}`;
      if (mundo.letters.filter((l) => l.lote === lote).length >= 12) {
        estado.lote += 1;
        lote = `${PREFIXO}${estado.lote}`;
      }
      const n = r.inteiro(3, 7);
      const contacts = escrever("contacts");
      const companies = escrever("companies");
      const letters = escrever("letters");
      for (let i = 0; i < n; i += 1) {
        const num = 100 + (estado.seq += 1);
        const empresa = empresaDoDemo(num);
        const dominio = `empresa-demo-${num}.example`;
        const contato: Contact = {
          id: `${PREFIXO}contato-${num}`,
          email: `contato@${dominio}`,
          nome: r.um(NOMES),
          sobrenome: `Demo ${num}`,
          cargo: r.um(CARGOS),
          empresa,
          dominio,
          industria: r.um(SETORES),
          custom: {},
          importBatchId: `${PREFIXO}import`,
          verification: "ok",
          status: "active",
          createdAt: iso,
        };
        contacts.push(contato);
        contatoPorId.set(contato.id, contato);
        companies.push({
          id: `${PREFIXO}empresa-${num}`,
          nome: empresa,
          dominio,
          descricao: "Empresa simulada pelo demo vivo.",
          industria: contato.industria,
          custom: {},
          importBatchId: `${PREFIXO}import`,
          createdAt: iso,
        });
        letters.push({
          id: `${PREFIXO}carta-${num}`,
          lote,
          contactId: contato.id,
          estrategia: "S4",
          motivo: "Motivo de demonstração gerado pelo simulador.",
          fatosUsados: [],
          toques: toques(num, empresa),
          status: "draft",
          model: "sessao",
          dossieHash: `${PREFIXO}${num}`,
          createdAt: iso,
          linkedin: `Oi, te mandei um e-mail com uma ideia para a ${empresa}. Se fizer sentido, adoraria conversar.`,
        });
      }
      ocorrencias.push({ tipo: "importar", texto: `${n} cartas no lote ${lote}` });
      conversa(
        "verbo",
        "mork",
        r.um([`${n} cartas novas no lote ${lote}`, `Fechei ${n} cartas do lote ${lote}, pode conferir`]),
      );
      if (r.chance(0.5))
        conversa(
          "mork",
          "mira",
          r.um([`Dá uma lida no ${lote} antes de eu aprovar?`, "Passa o olho nessas antes do aprovo?"]),
        );
    },

    criticar() {
      const letters = escrever("letters");
      const alvo = letters
        .filter((l) => loteGerado(l.lote) && l.status === "draft" && !l.critica)
        .slice(0, r.inteiro(2, 5));
      const baixas: number[] = [];
      let soma = 0;
      for (const l of alvo) {
        const nota = Math.round((5.6 + r.proximo() * 3.8) * 10) / 10;
        soma += nota;
        const i = letters.indexOf(l);
        const apagaria = nota < 7 ? r.um(APAGARIA) : undefined;
        letters[i] = {
          ...l,
          critica: {
            nota,
            rubrica: {
              gente: nota,
              especifico: nota,
              fato: 9,
              pedido: nota,
              apagaria: nota,
              corrido: nota,
              ideia: nota,
            },
            ...(apagaria ? { apagaria } : {}),
            textoHash: `${PREFIXO}critica-${l.id}`,
            por: "critico",
            em: iso,
          },
        };
        if (nota < 7) baixas.push(numeroNoLote(letters, l));
      }
      const lote = alvo[0]?.lote ?? "";
      const media = alvo.length > 0 ? soma / alvo.length : 0;
      ocorrencias.push({ tipo: "criticar", texto: `${alvo.length} cartas lidas no lote ${lote}` });
      if (baixas.length > 0) {
        const k = baixas[0]!;
        conversa("mira", "verbo", `A ${k} do ${lote} ${r.um(APAGARIA)}`);
      } else {
        conversa(
          "mira",
          "mork",
          `Li ${alvo.length} do ${lote}, média ${media.toFixed(1).replace(".", ",")}. Pode seguir`,
        );
      }
    },

    pesquisar() {
      const feitas = new Set(mundo.pesquisas.map((p) => p.dominio));
      const empresa = mundo.companies.find((c) => ehGerado(c.id) && !feitas.has(c.dominio));
      if (!empresa) return;
      const fato = r.um(FATOS);
      escrever("pesquisas").push({
        id: empresa.dominio,
        dominio: empresa.dominio,
        empresa: empresa.nome,
        fatos: [
          {
            id: "site-1",
            fonte: "site",
            texto: fato,
            url: `https://${empresa.dominio}/`,
            gancho: true,
            coletadoEm: iso,
          },
        ],
        atualizadoEm: iso,
      });
      ocorrencias.push({ tipo: "pesquisar", texto: `pesquisa da ${empresa.nome}` });
      if (r.chance(0.6))
        conversa(
          "garimpo",
          "verbo",
          r.um([`Achei um gancho bom na ${empresa.nome}`, `${empresa.nome}: ${fato.toLowerCase()}`]),
        );
    },

    aprovar() {
      const letters = escrever("letters");
      const lote = letters.find((l) => loteGerado(l.lote) && l.status === "draft" && l.critica)?.lote;
      if (!lote) return;
      let aprovadas = 0;
      let reprovadas = 0;
      for (let i = 0; i < letters.length; i += 1) {
        const l = letters[i]!;
        if (l.lote !== lote || l.status !== "draft" || !l.critica) continue;
        if (l.critica.nota >= 7) {
          letters[i] = { ...l, status: "aprovada", aprovadaEm: iso, aprovadaPor: "demo" };
          aprovadas += 1;
        } else {
          letters[i] = { ...l, status: "reprovada" };
          reprovadas += 1;
        }
      }
      ocorrencias.push({ tipo: "aprovar", texto: `${aprovadas} aprovadas no ${lote}` });
      conversa(
        "mork",
        "verbo",
        reprovadas > 0
          ? `Aprovei ${aprovadas} do ${lote}; ${reprovadas} voltam para você`
          : `Aprovei ${aprovadas} do ${lote}, sobe para a fila`,
      );
      atividade(`Lote ${lote}: ${aprovadas} cartas aprovadas (demonstração).`, "observacao");
    },

    enviar() {
      const letters = escrever("letters");
      const sends = escrever("sends");
      const tasks = escrever("tasks");
      const aprovadas = letters.filter((l) => loteGerado(l.lote) && l.status === "aprovada" && !t1Enviado.has(l.id));
      const followups = cartasParaFollowUp(letters);
      const quantos = Math.min(vagasHoje, aprovadas.length > 0 ? r.inteiro(1, 3) : r.inteiro(1, 2));
      const lista = (aprovadas.length > 0 ? aprovadas : followups).slice(0, quantos);
      const toque = aprovadas.length > 0 ? "t1" : "t2";
      for (const l of lista) {
        const id = novoId("envio");
        sends.push({
          id,
          enrollmentId: `carta:${l.id}`,
          contactId: l.contactId,
          campaignSlug: `cartas:${l.lote}`,
          stepId: toque,
          idempotencyKey: `${PREFIXO}carta/${l.id}/${toque}`,
          sentAt: iso,
          status: "sent",
          canal: "mailbox",
          messageId: `<${id}@demo.example>`,
          letterId: l.id,
        });
        if (toque === "t1") {
          t1Enviado.add(l.id);
          letters[letters.indexOf(l)] = { ...l, status: "enviada" };
          const contato = contatoPorId.get(l.contactId);
          tasks.push({
            id: novoId("toque"),
            kind: "toque-previo",
            titulo: `Mensagem no LinkedIn: ${[contato?.nome, contato?.sobrenome].filter(Boolean).join(" ")} · ${empresaDe(l.contactId)}`,
            contactId: l.contactId,
            letterId: l.id,
            dueDate: diaLocal(agora),
            status: "aberta",
            origin: "regra",
            createdBy: "sistema",
            createdAt: iso,
          });
        } else {
          t2Enviado.add(l.id);
        }
      }
      if (lista.length === 0) return;
      ocorrencias.push({ tipo: "enviar", texto: `${lista.length} e-mails (${toque})` });
      if (r.chance(0.3)) {
        conversa(
          "mork",
          "trato",
          toque === "t1"
            ? `Saíram mais ${lista.length} cartas, fica de olho na caixa`
            : `Follow-up saindo para ${lista.length} leads`,
        );
      }
    },

    responder() {
      const candidatas = cartasGeradas().filter(
        (l) => t1Em.has(l.id) && !comResposta.has(l.id) && agoraMs - Date.parse(t1Em.get(l.id)!.sentAt!) > 30_000,
      );
      if (candidatas.length === 0) return;
      const l = r.um(candidatas);
      const envio = t1Em.get(l.id)!;
      const descadastro = r.chance(0.15);
      escrever("inbox").push({
        id: novoId("resposta"),
        contactId: l.contactId,
        letterId: l.id,
        sendId: envio.id,
        recebidaEm: iso,
        assunto: `re: ${l.toques[0]?.assunto ?? "uma ideia"}`,
        texto: descadastro ? "Por favor, me tire da lista." : r.um(RESPOSTAS).texto,
        messageId: `<${PREFIXO}in-${estado.seq}@lead.example>`,
        tipo: descadastro ? "descadastro" : "resposta",
        revisar: false,
        registradaEm: iso,
      });
      comResposta.add(l.id);
      ocorrencias.push({ tipo: "responder", texto: `resposta da ${empresaDe(l.contactId)}` });
      if (r.chance(0.5)) conversa("trato", "mork", `Chegou resposta da ${empresaDe(l.contactId)}, vou ler`);
    },

    classificar() {
      const inbox = escrever("inbox");
      const item = inbox.find(
        (i) => ehGerado(i.id) && !i.classificacao && agoraMs - Date.parse(i.registradaEm) >= CLASSIFICAR_APOS_MS,
      );
      if (!item) return;
      const classe: ReplyClass =
        item.tipo === "descadastro" ? "negative" : (RESPOSTAS.find((x) => x.texto === item.texto)?.classe ?? "not_now");
      inbox[inbox.indexOf(item)] = {
        ...item,
        classificacao: classe,
        classificadaPor: "tay",
        classificadaEm: iso,
        ...(classe === "not_now" ? { retomarEm: diaLocal(agora, 30) } : {}),
      };
      const letter = mundo.letters.find((l) => l.id === item.letterId);
      escrever("replies").push({
        id: novoId("reply"),
        contactId: item.contactId,
        campaignSlug: `cartas:${letter?.lote ?? PREFIXO}`,
        classification: classe,
        notes: "classificada pelo TAY (demonstração)",
        receivedAt: item.recebidaEm,
        recordedAt: iso,
        inboxId: item.id,
      });
      const empresa = empresaDe(item.contactId);
      if (classe === "interested") {
        escrever("deals").push({
          id: novoId("negocio"),
          contactId: item.contactId,
          campaignSlug: `cartas:${letter?.lote ?? PREFIXO}`,
          empresa,
          stage: "respondeu",
          autoStage: "respondeu",
          stageHistory: [{ stage: "respondeu", at: iso, by: "sistema" }],
          stageChangedAt: iso,
          stageChangedBy: "sistema",
          createdAt: iso,
        });
        conversa("trato", "mork", `Chegou um interessado da ${empresa}`);
      } else if (item.tipo === "descadastro") {
        conversa("trato", "mork", `${empresa} pediu descadastro, já tirei da fila`);
      } else if (classe === "not_now") {
        conversa("trato", "mork", `${empresa} pediu para falar mais para frente`);
      } else if (classe === "referral") {
        conversa("trato", "mork", `${empresa} indicou outra pessoa da casa`);
      }
      ocorrencias.push({ tipo: "classificar", texto: `${empresa}: ${classe}` });
    },

    linkedin() {
      const tasks = escrever("tasks");
      const t = tasks.find((x) => ehGerado(x.id) && x.status === "aberta");
      if (!t) return;
      tasks[tasks.indexOf(t)] = { ...t, status: "concluida", doneAt: iso, dueDate: diaLocal(agora) };
      ocorrencias.push({ tipo: "linkedin", texto: "toque no LinkedIn" });
    },

    reuniao() {
      const deals = escrever("deals");
      const d = deals.find((x) => ehGerado(x.id) && x.stage === "respondeu");
      if (!d) return;
      const reuniaoEm = proximoDiaUtilAs10(agora);
      deals[deals.indexOf(d)] = {
        ...d,
        stage: "reuniao_marcada",
        reuniaoEm,
        stageHistory: [...d.stageHistory, { stage: "reuniao_marcada", at: iso, by: "demo" }],
        stageChangedAt: iso,
        stageChangedBy: "demo",
      };
      ocorrencias.push({ tipo: "reuniao", texto: `reunião com a ${d.empresa}` });
      conversa("trato", "mork", `Reunião marcada com a ${d.empresa} para ${fmtDia.format(new Date(reuniaoEm))}`);
      conversa("mork", "trato", "Boa! Prepara o resumo da conversa");
      atividade(`Reunião marcada com a ${d.empresa} (demonstração).`, "crm");
    },

    demanda() {
      const demands = escrever("demands");
      const aberta = demands.find((d) => ehGerado(d.id) && d.status === "em_andamento");
      const abertas = demands.filter((d) => ehGerado(d.id) && d.status === "em_andamento").length;
      if (aberta && (abertas >= 6 || r.chance(0.5))) {
        demands[demands.indexOf(aberta)] = {
          ...aberta,
          status: "concluida",
          doneAt: iso,
          resolution: "entregue (demonstração)",
        };
        const cadeira = (aberta.cadeira ?? "mork") as SeatSlug;
        ocorrencias.push({ tipo: "demanda", texto: `concluída: ${aberta.title}` });
        if (cadeira !== "mork") conversa(cadeira, "mork", `Entreguei: ${aberta.title}`);
        return;
      }
      const modelo = r.um(DEMANDAS);
      demands.push({
        id: novoId("demanda"),
        title: modelo.titulo,
        kind: modelo.kind,
        status: "em_andamento",
        priority: r.chance(0.2) ? "alta" : "normal",
        createdBy: "mork",
        createdAt: iso,
        claimedBy: "mork",
        claimedAt: iso,
        cadeira: modelo.cadeira,
      });
      ocorrencias.push({ tipo: "demanda", texto: `nova: ${modelo.titulo}` });
      if (modelo.cadeira !== "mork") conversa("mork", modelo.cadeira, `Passei uma demanda para você: ${modelo.titulo}`);
    },

    briefing() {
      const briefings = escrever("briefings");
      const dateKey = diaLocal(agora);
      const interessados = mundo.inbox.filter((i) => i.classificacao === "interested").length;
      const reunioes = mundo.deals.filter((d) => d.stage === "reuniao_marcada").length;
      const esperando = mundo.inbox.filter((i) => i.tipo === "resposta" && !i.tratamento).length;
      const content = `Funil em movimento: ${interessados} interessados na caixa e ${reunioes} reuniões marcadas. ${esperando} respostas esperam alguém. Ação mais importante: responder hoje quem demonstrou interesse. (Conteúdo de demonstração, gerado sem IA.)`;
      const resto = briefings.filter((b) => b.dateKey !== dateKey);
      briefings.length = 0;
      briefings.push(...resto, {
        id: novoId("briefing"),
        dateKey,
        generatedAt: iso,
        generatedBy: "demo",
        model: "exemplo",
        content,
        demo: true,
      });
      estado.ultimoBriefingEm = iso;
      atividade("Briefing do dia atualizado (exemplo).", "briefing");
      ocorrencias.push({ tipo: "briefing", texto: "briefing do dia" });
      conversa("mork", "trato", `Briefing pronto: ${interessados} interessados, ${reunioes} reuniões`);
    },
  };

  /* ── Ninguém sem trabalho: cada cadeira com uma demanda em andamento (fichas e BI contam o mesmo do palco) ── */
  for (const cadeira of ["verbo", "garimpo", "trato", "forja", "mira"] as const) {
    if (mundo.demands.some((d) => d.status === "em_andamento" && d.cadeira === cadeira)) continue;
    const modelo = r.um(DEMANDAS.filter((d) => d.cadeira === cadeira));
    escrever("demands").push({
      id: novoId("demanda"),
      title: modelo.titulo,
      kind: modelo.kind,
      status: "em_andamento",
      priority: "normal",
      createdBy: "mork",
      createdAt: iso,
      claimedBy: "mork",
      claimedAt: iso,
      cadeira,
    });
  }

  /* ── Sorteio do que acontece neste tick ── */
  const pendente = mundo.inbox.some(
    (i) => ehGerado(i.id) && !i.classificacao && agoraMs - Date.parse(i.registradaEm) >= CLASSIFICAR_APOS_MS,
  );
  const quantos = r.chance(0.65) ? 1 : 2;
  const feitas: TipoDeAcao[] = [];
  if (pendente) {
    acoes.classificar();
    feitas.push("classificar");
  }
  const janela = dentroDaJanela(agora);
  while (feitas.length < quantos) {
    const opcoes = (Object.keys(PESOS) as Array<keyof typeof PESOS>)
      .filter((k) => !feitas.includes(k) && viavel[k]())
      .map((k) => ({ k, peso: PESOS[k] * (!janela && (k === "enviar" || k === "linkedin") ? 0.25 : 1) }));
    const total = opcoes.reduce((a, o) => a + o.peso, 0);
    if (total <= 0) break;
    let alvo = r.proximo() * total;
    const escolhida = opcoes.find((o) => (alvo -= o.peso) < 0) ?? opcoes[opcoes.length - 1]!;
    acoes[escolhida.k]();
    feitas.push(escolhida.k);
  }

  /* ── Teto e reciclagem ── */
  reciclar(mundo, mudou);
  if (mundo.demands.filter((d) => ehGerado(d.id)).length > TETO_DEMANDAS) {
    const demands = escrever("demands");
    const geradas = demands.filter((d) => ehGerado(d.id)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const sai = new Set(geradas.slice(0, geradas.length - TETO_DEMANDAS).map((d) => d.id));
    mundo.demands = demands.filter((d) => !sai.has(d.id));
  }
  if (mundo.agentActivities.filter((a) => ehGerado(a.id)).length > TETO_ATIVIDADES) {
    const acts = escrever("agentActivities");
    const geradas = acts.filter((a) => ehGerado(a.id)).sort((a, b) => a.at.localeCompare(b.at));
    const sai = new Set(geradas.slice(0, geradas.length - TETO_ATIVIDADES).map((a) => a.id));
    mundo.agentActivities = acts.filter((a) => !sai.has(a.id));
  }
  estado.conversas = estado.conversas.slice(-TETO_CONVERSAS);

  estado.rng = r.estado;
  estado.ticks += 1;
  estado.proximoTickEm = new Date(agoraMs + TICK_MIN_MS + r.proximo() * (TICK_MAX_MS - TICK_MIN_MS)).toISOString();
  return { mundo, estado, ocorrencias, mudou: [...mudou] };
}

/** Posição (1, 2, 3...) da carta dentro do lote, como o NIX e a MIRA falam dela. */
function numeroNoLote(letters: Letter[], l: Letter): number {
  return letters.filter((x) => x.lote === l.lote).findIndex((x) => x.id === l.id) + 1;
}

/**
 * Passou de TETO_CARTAS cartas geradas: o lote gerado mais antigo é ENXUGADO. Saem as cartas (o texto, que
 * é o que pesa), as pesquisas e as tarefas dele. Ficam o que alimenta os totais do console: contatos,
 * empresas, envios, respostas e negócios. Antes o lote saía inteiro, e "e-mails enviados", "contatos" e
 * "respostas" andavam para trás diante de quem assistia. Com o limite diário de envios, o que fica cresce
 * devagar (no máximo o limite por dia). Dados semeados por `pnpm outbound:demo` nunca saem.
 */
export function reciclar(mundo: MundoDoDemo, mudou: Set<ColecaoDoDemo>): void {
  for (;;) {
    const geradas = mundo.letters.filter((l) => loteGerado(l.lote));
    if (geradas.length <= TETO_CARTAS) return;
    const lotes = [...new Set(geradas.map((l) => l.lote))].sort((a, b) => numeroDoLote(a) - numeroDoLote(b));
    const velho = lotes[0];
    // Um lote só (o atual) acima do teto: não há o que reciclar sem apagar o presente.
    if (!velho || lotes.length < 2) return;
    const cartas = new Set(geradas.filter((l) => l.lote === velho).map((l) => l.id));
    const contatos = new Set(geradas.filter((l) => l.lote === velho).map((l) => l.contactId));
    const dominios = new Set(
      mundo.contacts.filter((c) => contatos.has(c.id) && ehGerado(c.id)).map((c) => c.dominio ?? ""),
    );
    const filtrar = <K extends ColecaoDoDemo>(k: K, manter: (row: MundoDoDemo[K][number]) => boolean) => {
      const antes = mundo[k] as Array<MundoDoDemo[K][number]>;
      const depois = antes.filter(manter);
      if (depois.length !== antes.length) {
        (mundo as unknown as Record<ColecaoDoDemo, unknown[]>)[k] = depois;
        mudou.add(k);
      }
    };
    filtrar("letters", (l) => !cartas.has(l.id));
    filtrar("pesquisas", (p) => !dominios.has(p.dominio));
    // Só as tarefas já resolvidas: tarefa aberta de carta que saiu não teria o que mostrar.
    filtrar("tasks", (t) => !(ehGerado(t.id) && t.letterId && cartas.has(t.letterId)));
  }
}

/* ─── Conversas no Aquário ───────────────────────────────────────────────── */

/** As conversas do demo como eventos do palco ao vivo (tipo "conversa"). */
export function eventosDasConversas(estado: Pick<EstadoDoVivo, "conversas">): EventoAoVivo[] {
  return estado.conversas.map((c) => ({
    id: `conversa:${c.id}`,
    em: c.em,
    tipo: "conversa" as const,
    agente: c.de,
    para: c.para,
    texto: c.texto,
  }));
}

/** "NIX → MORK" para a legenda e testes. */
export function rotuloDaConversa(de: SeatSlug, para: SeatSlug): string {
  return `${NOME_DO_AGENTE[de]} → ${NOME_DO_AGENTE[para]}`;
}
