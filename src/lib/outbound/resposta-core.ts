import { randomUUID } from "node:crypto";
import { addDaysToDateKey, sendDateKey } from "./config";
import { caixaPausada, ehDiaUtil, somarDiasUteis } from "./cartas-envio";
import { applyStageMove, ensureFollowUpTask, isAutoStage, stageIndex } from "./crm-core";
import { assuntoDeResposta, mensagemPessoal, type MailChannelError, type MailMessage } from "./mailbox";
import { chaveDeEmail } from "./store-common";
import type {
  Contact,
  CrmTask,
  Deal,
  InboxItem,
  InboxTratamento,
  Letter,
  OutboundState,
  Reply,
  ReplyClass,
  SendRecord,
} from "./types";

/**
 * Resposta vira reunião (PRD-PROSPECT §6.6 e §13.3): núcleo PURO, sem rede e sem store.
 *
 * - `sugerirClasse` é uma heurística conservadora que SUGERE uma classe com o motivo
 *   legível. Nunca decide: quem marca é o Luigi na tela ou o TAY em sessão.
 * - `rascunhoDeResposta` escreve, por modelo determinístico, a resposta na voz do
 *   Luigi (guia de voz v2, "Lições da rodada 1": "Fala X", calor, sem travessão).
 * - `aplicarClassificacao` devolve as coleções novas (inbox, replies, deals, tasks)
 *   que a classificação muda. Quem chama grava sob o lock.
 * - `mensagemDaResposta` monta o e-mail na MESMA conversa (In-Reply-To e References).
 *
 * Nada aqui envia: o envio tem sempre um clique humano (resposta.ts).
 */

export const CLASSES_DE_RESPOSTA: readonly ReplyClass[] = [
  "interested",
  "not_now",
  "referral",
  "negative",
  "ooo",
  "other",
];

export const ROTULO_DA_CLASSE: Record<ReplyClass, string> = {
  interested: "interessado",
  not_now: "agora não",
  referral: "indicou outra pessoa",
  negative: "sem interesse",
  ooo: "fora do escritório",
  other: "outra",
};

export function classeValida(valor: string): valor is ReplyClass {
  return (CLASSES_DE_RESPOSTA as readonly string[]).includes(valor);
}

/** `stepId` e chave de idempotência do registro de envio da resposta ao lead. */
export const STEP_DA_RESPOSTA = "resposta";
export function chaveDaResposta(inboxId: string): string {
  return `resposta/${inboxId}`;
}

/** Tamanho máximo do rascunho (uma resposta é curta; acima disto é colagem errada). */
export const MAX_RASCUNHO = 4000;

/* ─── Texto ────────────────────────────────────────────────────────────────── */

function normalizar(texto: string): string {
  return texto.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const EMAIL_NO_TEXTO = /[^\s<>()"',;:]+@[^\s<>()"',;:]+\.[^\s<>()"',;:]+/g;

/** Tira endereços de e-mail de um texto que vai para a tela ou para o terminal (assinatura, citação). */
export function semEnderecos(texto: string): string {
  return texto.replace(EMAIL_NO_TEXTO, "[e-mail]");
}

/** Primeiro nome do contato, para o "Fala X". */
export function primeiroNomeDe(contato: Pick<Contact, "nome"> | undefined): string {
  const nome = contato?.nome.trim().split(/\s+/)[0] ?? "";
  if (nome === "") return "";
  return nome.charAt(0).toUpperCase() + nome.slice(1);
}

/* ─── Sugestão de classe ───────────────────────────────────────────────────── */

interface Regra {
  classe: Exclude<ReplyClass, "other">;
  padroes: readonly RegExp[];
}

/**
 * Ordem importa: a negação vem antes do interesse ("não tenho interesse" contém
 * "tenho interesse"), a indicação antes do interesse ("fala com a Ana, ela cuida
 * disso"), e "agora não" antes do interesse ("gostei, mas só ano que vem").
 * Todos os padrões rodam sobre o texto sem acento e em minúsculas.
 */
const REGRAS: readonly Regra[] = [
  {
    classe: "ooo",
    padroes: [
      /\bfora do escritorio\b/,
      /\bestou de ferias\b/,
      /\bem ferias\b/,
      /\bout of (the )?office\b/,
      /\blicenca\b/,
    ],
  },
  {
    classe: "negative",
    padroes: [
      /\bnao (tenho|temos) (nenhum )?interesse\b/,
      /\bsem interesse\b/,
      /\bnao (nos )?interessa\b/,
      /\bnao faz sentido\b/,
      /\bnao (precisamos|preciso)\b/,
      /\bja (temos|usamos|utilizamos|contratamos|possuimos)\b/,
      /\bdispenso\b/,
      /\bnao,? obrigad[oa]\b/,
      /\bnao (quero|queremos)\b/,
      /\bnao me (mande|envie)\b/,
    ],
  },
  {
    classe: "referral",
    padroes: [
      /\b(fale|falar|converse|conversar|procure|procurar) com (o|a)\b/,
      /\b(o|a) (responsavel|pessoa certa)\b/,
      /\bquem cuida (disso|dessa|desse)\b/,
      /\b(vou|vamos) (te )?(encaminhar|repassar)\b/,
      /\b(encaminhei|repassei|copiei|copiando)\b/,
      /\bem copia\b/,
      /\bnao sou (eu )?(a pessoa|o responsavel|a responsavel|quem)\b/,
    ],
  },
  {
    classe: "not_now",
    padroes: [
      /\bagora nao\b/,
      /\bnao (e|eh) (o|um bom) momento\b/,
      /\bmomento nao\b/,
      /\bmais (para|pra) (frente|o final|o fim)\b/,
      /\b(ano|mes|semestre) que vem\b/,
      /\bproximo (ano|mes|semestre|trimestre)\b/,
      /\bsegundo semestre\b/,
      /\b(me )?(procure|procura|chama|chame|retome|retoma) (em|no|na|depois|mais)\b/,
      /\bsem orcamento\b/,
      /\borcamento (fechado|ja definido|esgotado)\b/,
      /\bno futuro\b/,
      /\bdepois (do|da|de) (carnaval|ferias|fechamento|janeiro|fevereiro|marco)\b/,
    ],
  },
  {
    classe: "interested",
    padroes: [
      /\b(tenho|temos) interesse\b/,
      /\bme interess(a|ou)\b/,
      /\b(podemos|vamos|bora|topo) (conversar|falar|marcar|bater um papo)\b/,
      /\b(vamos|bora|podemos) sim\b/,
      /\btopo\b/,
      /\bpode ser\b/,
      /\bfaz sentido\b/,
      /\b(quero|queria|gostaria de) (saber|entender|conhecer|ver) mais\b/,
      /\bme (conta|conte|explica|explique) (mais|melhor)\b/,
      /\b(manda|mande|envia|envie) (mais )?(detalhes|informacoes|material|uma proposta)\b/,
      /\b(demonstracao|demo|apresentacao)\b/,
      /\b(reuniao|call|horario|horarios)\b/,
      /\b(quanto custa|qual o (valor|preco|investimento)|valores|precos)\b/,
    ],
  },
];

export interface SugestaoDeClasse {
  classe: ReplyClass;
  /** Frase legível: por que esta sugestão (com o trecho que a disparou). */
  motivo: string;
  /** Falso quando o texto bate com mais de uma classe ou com nenhuma: olhe com mais cuidado. */
  segura: boolean;
}

/** O texto normalizado (como `normalizar`) e, para cada caractere dele, a posição no texto original. */
function planoComMapa(texto: string): { plano: string; origem: number[] } {
  let plano = "";
  const origem: number[] = [];
  let espaco = false;
  for (let i = 0; i < texto.length; i++) {
    const ch = texto[i] as string;
    if (/\s/.test(ch)) {
      if (!espaco && plano !== "") {
        plano += " ";
        origem.push(i);
      }
      espaco = true;
      continue;
    }
    espaco = false;
    for (const c of ch.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()) {
      plano += c;
      origem.push(i);
    }
  }
  return { plano, origem };
}

/** O pedaço do texto da PESSOA (com acento) que o padrão achou no texto normalizado. */
function trechoOriginal(texto: string, padrao: RegExp): string | undefined {
  const { plano, origem } = planoComMapa(texto);
  const m = padrao.exec(plano);
  if (!m || m[0].length === 0) return undefined;
  const inicio = origem[m.index] as number;
  const fim = (origem[m.index + m[0].length - 1] as number) + 1;
  return texto.slice(inicio, fim).replace(/\s+/g, " ").trim();
}

/**
 * Sugere a classe de uma resposta de gente. Conservadora: com sinais de classes
 * diferentes, fica com a primeira na ordem das regras e marca `segura: false`;
 * sem sinal nenhum, sugere "other". Item que o vigia marcou para revisão (pode
 * ser descadastro) nunca vira sugestão de interesse.
 */
export function sugerirClasse(item: Pick<InboxItem, "texto" | "assunto" | "revisar" | "tipo">): SugestaoDeClasse {
  if (item.tipo === "ausencia") {
    return { classe: "ooo", motivo: "O vigia leu como resposta automática de ausência.", segura: true };
  }
  const texto = `${item.texto}`.trim();
  const plano = normalizar(texto);
  const achadas: Array<{ classe: Regra["classe"]; trecho: string }> = [];
  for (const regra of REGRAS) {
    for (const padrao of regra.padroes) {
      if (padrao.test(plano)) {
        achadas.push({ classe: regra.classe, trecho: trechoOriginal(texto, padrao) ?? "" });
        break;
      }
    }
  }
  if (item.revisar) {
    return {
      classe: "negative",
      motivo:
        "O vigia marcou para revisão: pode ser pedido para sair da lista. Se for, marque sem interesse e suprima o contato.",
      segura: false,
    };
  }
  const primeira = achadas[0];
  if (!primeira) {
    return {
      classe: "other",
      motivo:
        plano === "" ? "A resposta veio sem texto legível." : "Nenhum sinal claro no texto. Leia e marque a classe.",
      segura: false,
    };
  }
  const outras = [...new Set(achadas.slice(1).map((a) => a.classe))].filter((c) => c !== primeira.classe);
  const base = primeira.trecho
    ? `O texto diz "${primeira.trecho}": parece ${ROTULO_DA_CLASSE[primeira.classe]}.`
    : `Parece ${ROTULO_DA_CLASSE[primeira.classe]}.`;
  if (outras.length === 0) return { classe: primeira.classe, motivo: base, segura: true };
  return {
    classe: primeira.classe,
    motivo: `${base} Também tem sinal de ${outras.map((c) => ROTULO_DA_CLASSE[c]).join(" e ")}: confira.`,
    segura: false,
  };
}

/* ─── Rascunho ─────────────────────────────────────────────────────────────── */

/** O que a pessoa pediu, para escolher a variação do rascunho de interesse. */
export type PedidoDoLead = "demonstracao" | "preco" | "conversa";

export function pedidoDoLead(texto: string): PedidoDoLead {
  const plano = normalizar(texto);
  if (/\b(quanto custa|valor|valores|preco|precos|investimento|custo|orcamento|planos?)\b/.test(plano)) return "preco";
  if (/\b(demonstracao|demo|apresentacao|ver funcionando|mostrar|me mostra|como funciona)\b/.test(plano)) {
    return "demonstracao";
  }
  return "conversa";
}

const MESES = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];
const MESES_PLANOS = MESES.map((m) => normalizar(m));

/** Primeiro dia útil a partir de `dateKey` (inclusive). */
function primeiroDiaUtil(dateKey: string): string {
  return ehDiaUtil(dateKey) ? dateKey : somarDiasUteis(dateKey, 1);
}

/** Dias corridos padrão até retomar quando a pessoa não diz quando. */
export const RETOMADA_PADRAO_DIAS = 60;

/**
 * Dia (YYYY-MM-DD, dia útil) para retomar um "agora não": o mês citado no texto
 * (o próximo a acontecer), "mês que vem", "semestre que vem", "ano que vem" ou,
 * sem pista, 60 dias depois da resposta.
 */
export function dataDeRetomada(texto: string, recebidaEm: Date, utcOffset: string): string {
  const plano = normalizar(texto);
  const hoje = sendDateKey(recebidaEm, utcOffset);
  const [ano, mes] = hoje.split("-").map(Number) as [number, number];
  const inicioDoMes = (a: number, m: number) => `${a}-${String(m).padStart(2, "0")}-01`;
  for (let i = 0; i < MESES_PLANOS.length; i++) {
    if (new RegExp(`\\b${MESES_PLANOS[i]}\\b`).test(plano)) {
      const alvo = i + 1;
      return primeiroDiaUtil(inicioDoMes(alvo > mes ? ano : ano + 1, alvo));
    }
  }
  if (/\b(ano que vem|proximo ano)\b/.test(plano)) return primeiroDiaUtil(inicioDoMes(ano + 1, 2));
  if (/\b(semestre que vem|proximo semestre|segundo semestre)\b/.test(plano)) {
    return primeiroDiaUtil(mes < 7 ? inicioDoMes(ano, 7) : inicioDoMes(ano + 1, 2));
  }
  if (/\b(trimestre que vem|proximo trimestre)\b/.test(plano)) return primeiroDiaUtil(addDaysToDateKey(hoje, 90));
  if (/\b(mes que vem|proximo mes)\b/.test(plano)) {
    return primeiroDiaUtil(mes === 12 ? inicioDoMes(ano + 1, 1) : inicioDoMes(ano, mes + 1));
  }
  return primeiroDiaUtil(addDaysToDateKey(hoje, RETOMADA_PADRAO_DIAS));
}

/** "março" a partir de "2027-03-01". */
export function mesPorExtenso(dateKey: string): string {
  const mes = Number(dateKey.slice(5, 7));
  return MESES[mes - 1] ?? "";
}

export interface EntradaDoRascunho {
  classe: ReplyClass;
  /** O que o lead escreveu (escolhe a variação). */
  texto: string;
  primeiroNome: string;
  /** `OUTBOUND_BOOKING_URL`. Sem link, o rascunho pede dois horários. */
  linkDaAgenda?: string | null;
  /** "not_now": dia combinado para retomar. */
  retomarEm?: string;
}

export interface Rascunho {
  corpo: string;
  /** "interesse-conversa", "interesse-demonstracao", "interesse-preco", "indicacao", "agora-nao". */
  variacao: string;
}

function saudacao(nome: string): string {
  return nome ? `Fala ${nome}, tudo bem?` : "Oi, tudo bem?";
}

function convite(link: string | null | undefined): string {
  return link
    ? `Deixo minha agenda aqui para você escolher o melhor horário: ${link}\n\nOu, se preferir, me diz dois horários que funcionam para você e eu me encaixo.`
    : "Me diz dois horários que funcionam para você nos próximos dias e eu me encaixo.";
}

/**
 * Rascunho determinístico da resposta ao lead. "interested" tem três variações
 * (pediu demonstração, perguntou preço, quer conversar); "referral" agradece e
 * pede a apresentação; "not_now" agradece e combina a retomada. Para "negative",
 * "ooo" e "other" não há rascunho (null): nada a enviar, ou o Luigi escreve.
 */
export function rascunhoDeResposta(input: EntradaDoRascunho): Rascunho | null {
  const oi = saudacao(input.primeiroNome);
  if (input.classe === "interested") {
    const pedido = pedidoDoLead(input.texto);
    const meio =
      pedido === "demonstracao"
        ? "Te mostro sim! Em uns 30 minutos dá para eu entender o cenário de vocês e mostrar funcionando, já com a cara do que vocês fazem."
        : pedido === "preco"
          ? "Boa pergunta! O valor depende do tamanho do que a gente for construir junto, então não quero te passar um número solto. Numa conversa de uns 30 minutos eu entendo o cenário de vocês e já te digo uma faixa honesta."
          : "Que bom que fez sentido! Vamos marcar uns 30 minutos para eu entender melhor o cenário de vocês e te mostrar o que pensei.";
    return { corpo: `${oi}\n\n${meio}\n\n${convite(input.linkDaAgenda)}`, variacao: `interesse-${pedido}` };
  }
  if (input.classe === "referral") {
    const agenda = input.linkDaAgenda
      ? `E se fizer sentido você participar da conversa, minha agenda está aqui: ${input.linkDaAgenda}, ou me diz dois horários que funcionam.`
      : "E se fizer sentido você participar da conversa, me diz dois horários que funcionam.";
    return {
      corpo: `${oi}\n\nMuito obrigado pela indicação, ajudou demais! Se puder me apresentar por aqui mesmo, copiando a pessoa no e-mail, fica mais fácil para ela saber quem eu sou.\n\n${agenda}`,
      variacao: "indicacao",
    };
  }
  if (input.classe === "not_now") {
    const quando = input.retomarEm ? `em ${mesPorExtenso(input.retomarEm)}` : "mais para frente";
    return {
      corpo: `${oi}\n\nObrigado pela resposta, de verdade. Entendo que agora não é o momento.\n\nTe procuro de novo ${quando}, pode ser? Se antes disso fizer sentido, é só me responder aqui.`,
      variacao: "agora-nao",
    };
  }
  return null;
}

/** Valida o texto que vai sair (rascunho editado na tela ou arquivo do TAY). Lança com mensagem acionável. */
export function validarCorpo(corpo: string): string {
  const limpo = corpo.replace(/\r\n/g, "\n").trim();
  if (limpo === "") throw new Error("A resposta está vazia. Escreva o texto antes de enviar.");
  if (limpo.length > MAX_RASCUNHO) {
    throw new Error(`A resposta passou de ${MAX_RASCUNHO} caracteres. Encurte o texto: resposta boa é curta.`);
  }
  if (limpo.includes("—")) throw new Error('A resposta tem travessão ("—"). Troque por vírgula ou ponto.');
  return limpo;
}

/* ─── Estado na fila ───────────────────────────────────────────────────────── */

export type EstadoDaResposta =
  /** Ninguém marcou a classe ainda. */
  | "a-classificar"
  /** Classe marcada, resposta ao lead ainda não saiu. */
  | "a-responder"
  /** Resposta enviada a um interessado (ou indicação): falta a reunião ficar marcada. */
  | "aguardando-reuniao"
  /** Nada mais a fazer aqui. */
  | "encerrada";

/** Classes que pedem resposta ao lead. */
const PEDEM_RESPOSTA: ReadonlySet<ReplyClass> = new Set(["interested", "referral", "not_now", "other"]);
/** Classes em que a resposta enviada espera virar reunião. */
const ESPERAM_REUNIAO: ReadonlySet<ReplyClass> = new Set(["interested", "referral"]);

export function estadoDaResposta(item: InboxItem, deal: Deal | undefined): EstadoDaResposta {
  if (item.tipo !== "resposta") return "encerrada";
  if (!item.classificacao) return "a-classificar";
  if (deal && stageIndex(deal.stage) >= stageIndex("reuniao_marcada")) return "encerrada";
  if (!item.tratamento) return PEDEM_RESPOSTA.has(item.classificacao) ? "a-responder" : "encerrada";
  if (item.tratamento.como === "nada") return "encerrada";
  return ESPERAM_REUNIAO.has(item.classificacao) ? "aguardando-reuniao" : "encerrada";
}

export interface RespostaNaFila {
  item: InboxItem;
  estado: Exclude<EstadoDaResposta, "encerrada">;
  sugestao: SugestaoDeClasse;
  /** A classe que vale para a tela: a marcada ou, sem ela, a sugerida. */
  classe: ReplyClass;
  /** Interessado (marcado ou sugerido): vai para o topo, com destaque. */
  quente: boolean;
  minutosDesdeAChegada: number;
}

/**
 * A fila da tela: só respostas de gente que ainda pedem alguém. Ordem: interessado
 * primeiro, depois quem espera classificação, depois quem espera resposta, e por
 * último quem espera a reunião; dentro de cada grupo, quem chegou antes.
 */
export function filaDeRespostas(inbox: readonly InboxItem[], deals: readonly Deal[], agora: Date): RespostaNaFila[] {
  const dealPorContato = new Map(deals.map((d) => [d.contactId, d]));
  // Mensagem nova do mesmo contato depois de uma tratada: a antiga sai da fila, a nova fica.
  const fila: RespostaNaFila[] = [];
  for (const item of inbox) {
    const estado = estadoDaResposta(item, dealPorContato.get(item.contactId));
    if (estado === "encerrada") continue;
    const sugestao = sugerirClasse(item);
    const classe = item.classificacao ?? sugestao.classe;
    fila.push({
      item,
      estado,
      sugestao,
      classe,
      quente: classe === "interested" && estado !== "aguardando-reuniao",
      minutosDesdeAChegada: Math.max(0, Math.floor((agora.getTime() - Date.parse(item.recebidaEm)) / 60_000)),
    });
  }
  const ordemDoEstado: Record<RespostaNaFila["estado"], number> = {
    "a-classificar": 0,
    "a-responder": 1,
    "aguardando-reuniao": 2,
  };
  return fila.sort(
    (a, b) =>
      Number(b.quente) - Number(a.quente) ||
      ordemDoEstado[a.estado] - ordemDoEstado[b.estado] ||
      a.item.recebidaEm.localeCompare(b.item.recebidaEm),
  );
}

/** "agora", "12 min", "3 h 05", "2 dias". */
export function tempoDesde(minutos: number): string {
  if (minutos < 1) return "agora";
  if (minutos < 60) return `${minutos} min`;
  if (minutos < 48 * 60) {
    const h = Math.floor(minutos / 60);
    const m = minutos % 60;
    return m === 0 ? `${h} h` : `${h} h ${String(m).padStart(2, "0")}`;
  }
  return `${Math.floor(minutos / (24 * 60))} dias`;
}

/** Acha um item pelo id inteiro ou pelo começo dele (a CLI mostra 8 caracteres). Lança se for ambíguo. */
export function acharItem(inbox: readonly InboxItem[], id: string): InboxItem {
  const alvo = id.trim();
  if (alvo === "") throw new Error("Informe o id da resposta (--id). Veja os ids com: pnpm outbound:respostas listar");
  const exato = inbox.find((i) => i.id === alvo);
  if (exato) return exato;
  const comeco = inbox.filter((i) => i.id.startsWith(alvo));
  if (comeco.length === 1) return comeco[0] as InboxItem;
  if (comeco.length > 1) throw new Error(`O id "${alvo}" serve para ${comeco.length} respostas. Use mais caracteres.`);
  throw new Error(`Nenhuma resposta com id "${alvo}". Veja os ids com: pnpm outbound:respostas listar`);
}

/* ─── Classificação (efeitos no CRM) ───────────────────────────────────────── */

export interface ColecoesDaResposta {
  inbox: InboxItem[];
  replies: Reply[];
  deals: Deal[];
  tasks: CrmTask[];
  contacts: readonly Contact[];
  sends: readonly SendRecord[];
}

export interface EntradaDaClassificacao {
  inboxId: string;
  classe: ReplyClass;
  /** "tay", "mork" ou o e-mail da sessão. */
  por: string;
  agora: Date;
  utcOffset: string;
}

export interface ResultadoDaClassificacao {
  inbox: InboxItem[];
  replies: Reply[];
  deals: Deal[];
  tasks: CrmTask[];
  item: InboxItem;
  reply: Reply;
  /** Tarefas criadas nesta classificação. */
  tarefas: CrmTask[];
  /** O negócio foi criado ou avançou para "respondeu". */
  negocioMudou: boolean;
}

/** Título da tarefa de retomada de um "agora não". */
export const TAREFA_RETOMAR = "Retomar contato: pediu para falar mais para frente";
/** Título da tarefa de indicação. */
export const TAREFA_INDICACAO = "Procurar a pessoa indicada";

/**
 * Negócio do contato depois de uma resposta real: cria se não existe (cartas não
 * têm enrollment, então o `reconcileDeals` não as enxerga) e avança o piso
 * automático para "respondeu", sem nunca rebaixar estágio manual.
 */
export function negocioDepoisDaResposta(
  deals: readonly Deal[],
  contato: Contact | undefined,
  contactId: string,
  campaignSlug: string,
  agora: Date,
): { deals: Deal[]; mudou: boolean } {
  const at = agora.toISOString();
  const copia = deals.map((d) => ({ ...d, stageHistory: [...d.stageHistory] }));
  const existente = copia.find((d) => d.contactId === contactId);
  if (!existente) {
    copia.push({
      id: randomUUID(),
      contactId,
      campaignSlug,
      ...(contato?.empresa ? { empresa: contato.empresa } : {}),
      stage: "respondeu",
      autoStage: "respondeu",
      stageHistory: [
        { stage: "novo", at, by: "sistema" },
        { stage: "respondeu", at, by: "sistema" },
      ],
      stageChangedAt: at,
      stageChangedBy: "sistema",
      createdAt: at,
    });
    return { deals: copia, mudou: true };
  }
  let mudou = false;
  if (stageIndex(existente.autoStage ?? "novo") < stageIndex("respondeu")) {
    existente.autoStage = "respondeu";
    mudou = true;
  }
  if (isAutoStage(existente.stage) && stageIndex(existente.stage) < stageIndex("respondeu")) {
    existente.stage = "respondeu";
    existente.stageChangedAt = at;
    existente.stageChangedBy = "sistema";
    existente.stageHistory.push({ stage: "respondeu", at, by: "sistema" });
    mudou = true;
  }
  return { deals: copia, mudou };
}

/**
 * Marca a classe de uma resposta lida pela caixa. Efeitos (idempotentes):
 * - grava a classe no item (e a data de retomada, em "agora não");
 * - cria o `Reply` ligado ao item (ou atualiza o mesmo ao reclassificar): é ele que
 *   alimenta as métricas e para as sequências antigas;
 * - resposta real (não "ooo") cria ou avança o negócio para "respondeu";
 * - "interested" ganha a tarefa "Responder e propor reunião"; "not_now", a tarefa
 *   de retomada no dia combinado; "referral", a de procurar a pessoa indicada.
 * Reclassificar não desfaz tarefa nem estágio (desfazer é decisão humana no CRM).
 */
export function aplicarClassificacao(
  colecoes: ColecoesDaResposta,
  input: EntradaDaClassificacao,
): ResultadoDaClassificacao {
  const original = colecoes.inbox.find((i) => i.id === input.inboxId);
  if (!original) throw new Error("Resposta não encontrada na caixa. Recarregue a lista.");
  if (original.tipo !== "resposta") {
    throw new Error(`Esta mensagem é "${original.tipo}", não resposta de gente: não há classe a marcar.`);
  }
  if (!classeValida(input.classe)) throw new Error(`Classe inválida: "${input.classe}".`);
  const at = input.agora.toISOString();
  const item: InboxItem = {
    ...original,
    classificacao: input.classe,
    classificadaPor: input.por,
    classificadaEm: at,
  };
  if (input.classe === "not_now") {
    item.retomarEm =
      original.retomarEm ?? dataDeRetomada(original.texto, new Date(original.recebidaEm), input.utcOffset);
  }
  const inbox = colecoes.inbox.map((i) => (i.id === item.id ? item : i));

  const send = colecoes.sends.find((s) => s.id === original.sendId);
  const campaignSlug = send?.campaignSlug ?? "caixa";
  const replies = colecoes.replies.map((r) => ({ ...r }));
  let reply = replies.find((r) => r.inboxId === item.id);
  if (reply) reply.classification = input.classe;
  else {
    reply = {
      id: randomUUID(),
      contactId: item.contactId,
      campaignSlug,
      classification: input.classe,
      notes: "lida pelo vigia da caixa",
      receivedAt: item.recebidaEm,
      recordedAt: at,
      inboxId: item.id,
    };
    replies.push(reply);
  }

  const contato = colecoes.contacts.find((c) => c.id === item.contactId);
  let deals = colecoes.deals;
  let negocioMudou = false;
  if (input.classe !== "ooo") {
    const r = negocioDepoisDaResposta(colecoes.deals, contato, item.contactId, campaignSlug, input.agora);
    deals = r.deals;
    negocioMudou = r.mudou;
  }
  const dealId = deals.find((d) => d.contactId === item.contactId)?.id;

  const tasks = [...colecoes.tasks];
  const tarefas: CrmTask[] = [];
  const abertaCom = (titulo: string) =>
    tasks.some((t) => t.status === "aberta" && t.contactId === item.contactId && t.titulo === titulo);
  const nova = (titulo: string, dueDate: string): CrmTask => ({
    id: randomUUID(),
    titulo,
    contactId: item.contactId,
    ...(dealId ? { dealId } : {}),
    dueDate,
    status: "aberta",
    origin: "regra",
    createdBy: input.por,
    createdAt: at,
  });
  if (input.classe === "interested") {
    const t = ensureFollowUpTask(tasks, {
      contactId: item.contactId,
      dealId,
      by: input.por,
      now: input.agora,
      utcOffset: input.utcOffset,
    });
    if (t) tarefas.push(t);
  } else if (input.classe === "not_now" && item.retomarEm && !abertaCom(TAREFA_RETOMAR)) {
    tarefas.push(nova(TAREFA_RETOMAR, item.retomarEm));
  } else if (input.classe === "referral" && !abertaCom(TAREFA_INDICACAO)) {
    tarefas.push(nova(TAREFA_INDICACAO, somarDiasUteis(sendDateKey(input.agora, input.utcOffset), 1)));
  }
  tasks.push(...tarefas);

  return { inbox, replies, deals, tasks, item, reply, tarefas, negocioMudou };
}

/** Guarda o rascunho (da tela ou do TAY) no item. */
export function aplicarRascunho(
  inbox: readonly InboxItem[],
  input: { inboxId: string; corpo: string; por: string; agora: Date },
): InboxItem[] {
  const corpo = validarCorpo(input.corpo);
  if (!inbox.some((i) => i.id === input.inboxId))
    throw new Error("Resposta não encontrada na caixa. Recarregue a lista.");
  return inbox.map((i) =>
    i.id === input.inboxId ? { ...i, rascunho: { corpo, criadoEm: input.agora.toISOString(), por: input.por } } : i,
  );
}

/** "Já respondi pelo Gmail" ou "Nada a responder": tira o item da fila sem enviar nada. */
export function aplicarTratamento(
  inbox: readonly InboxItem[],
  input: { inboxId: string; tratamento: InboxTratamento },
): InboxItem[] {
  if (!inbox.some((i) => i.id === input.inboxId))
    throw new Error("Resposta não encontrada na caixa. Recarregue a lista.");
  return inbox.map((i) => (i.id === input.inboxId ? { ...i, tratamento: input.tratamento } : i));
}

/**
 * "Reunião marcada": move o negócio para `reuniao_marcada` com a data (applyStageMove)
 * e conclui a tarefa "Responder e propor reunião" que estiver aberta.
 */
export function aplicarReuniaoMarcada(
  colecoes: { deals: readonly Deal[]; tasks: readonly CrmTask[]; contacts: readonly Contact[] },
  input: { contactId: string; campaignSlug: string; reuniaoEm: string; por: string; agora: Date },
): { deals: Deal[]; tasks: CrmTask[] } {
  const quando = input.reuniaoEm.trim();
  if (quando === "" || Number.isNaN(Date.parse(quando))) {
    throw new Error("Informe a data e a hora da reunião (ex.: 2026-12-15T10:00-03:00).");
  }
  const contato = colecoes.contacts.find((c) => c.id === input.contactId);
  const base = negocioDepoisDaResposta(colecoes.deals, contato, input.contactId, input.campaignSlug, input.agora);
  const deal = base.deals.find((d) => d.contactId === input.contactId) as Deal;
  applyStageMove(deal, { to: "reuniao_marcada", by: input.por, reuniaoEm: quando, now: input.agora });
  const tasks = colecoes.tasks.map((t) =>
    t.status === "aberta" && t.contactId === input.contactId && t.titulo === "Responder e propor reunião"
      ? { ...t, status: "concluida" as const, doneAt: input.agora.toISOString() }
      : t,
  );
  return { deals: base.deals, tasks };
}

/* ─── A mensagem na mesma conversa ─────────────────────────────────────────── */

/** Chave de reserva que o vigia usa quando a mensagem não tem Message-ID: não é de verdade, não vai em cabeçalho. */
function messageIdReal(id: string): boolean {
  return id !== "" && !id.startsWith("<sem-id-");
}

/**
 * O e-mail de resposta ao lead, na MESMA conversa: `In-Reply-To` é a mensagem dele
 * e `References` leva os nossos toques daquela conversa (o primeiro na frente) e
 * a mensagem dele no fim. Assunto "Re: ..." do que ele mandou (sem dobrar o "Re:").
 */
export function mensagemDaResposta(input: {
  item: InboxItem;
  contato: Contact;
  /** Todos os envios do store (daqui saem os nossos Message-ID da conversa). */
  sends: readonly SendRecord[];
  letters: readonly Letter[];
  corpo: string;
  messageId: string;
}): MailMessage {
  const { item } = input;
  const nossos = input.sends
    .filter(
      (s) =>
        s.canal === "mailbox" &&
        s.contactId === item.contactId &&
        s.messageId &&
        s.status !== "failed" &&
        s.status !== "canceled" &&
        (item.letterId ? s.letterId === item.letterId || s.id === item.sendId : s.id === item.sendId),
    )
    .sort((a, b) => (a.sentAt ?? a.scheduledAt ?? "").localeCompare(b.sentAt ?? b.scheduledAt ?? ""))
    .map((s) => s.messageId as string);
  // Para os cabeçalhos vale o id como a pessoa o mandou; o normalizado (minúsculas) é só para comparar.
  const doLead = messageIdReal(item.messageId) ? (item.messageIdOriginal ?? item.messageId) : undefined;
  const cadeia = [...new Set([...nossos, ...(doLead ? [doLead] : [])])];
  const assuntoDaCarta = item.letterId
    ? input.letters.find((l) => l.id === item.letterId)?.toques[0]?.assunto
    : undefined;
  const assunto = item.assunto.trim() || assuntoDaCarta?.trim() || "nossa conversa";
  const primeiro = cadeia[0];
  return mensagemPessoal({
    para: input.contato.email,
    assunto: assuntoDeResposta(assunto),
    corpo: validarCorpo(input.corpo),
    messageId: input.messageId,
    ...(primeiro
      ? {
          conversa: {
            assuntoDoPrimeiroToque: assunto,
            messageIdDoPrimeiroToque: primeiro,
            messageIdsSeguintes: cadeia.slice(1),
            ...(doLead ? { respondendoA: doLead } : {}),
          },
        }
      : {}),
  });
}

/** Registro write-ahead ("pending") do envio da resposta. */
export function registroDaResposta(input: {
  id: string;
  item: InboxItem;
  sends: readonly SendRecord[];
  messageId: string;
  agora: Date;
}): SendRecord {
  const origem = input.sends.find((s) => s.id === input.item.sendId);
  return {
    id: input.id,
    enrollmentId: `resposta:${input.item.id}`,
    contactId: input.item.contactId,
    campaignSlug: origem?.campaignSlug ?? "caixa",
    stepId: STEP_DA_RESPOSTA,
    idempotencyKey: chaveDaResposta(input.item.id),
    scheduledAt: input.agora.toISOString(),
    status: "pending",
    canal: "mailbox",
    messageId: input.messageId,
  };
}

export interface EstadoDaTrava {
  sends: readonly SendRecord[];
  contato: Contact | undefined;
  suprimidos: ReadonlySet<string>;
  /** A caixa inteira: um descadastro do contato em qualquer mensagem bloqueia. */
  inbox: readonly InboxItem[];
  /** Relido do store DENTRO do lock a cada envio. */
  state: OutboundState;
  /** `OUTBOUND_CARTAS_ATIVO`, relido do `.env.local` DENTRO do lock a cada envio. */
  travaAtiva: boolean;
  agora: Date;
}

/**
 * Por que esta resposta não pode sair agora (undefined = pode). Passa pelas MESMAS
 * travas do envio de cartas: automação armada, breaker, canal parado,
 * `OUTBOUND_CARTAS_ATIVO`, nenhum "pending" na caixa, contato fora da supressão e
 * sem descadastro. Quem chama confere DENTRO do lock, logo antes de gravar o "pending".
 */
export function bloqueioDaResposta(item: InboxItem, estado: EstadoDaTrava): string | undefined {
  if (!estado.state.armed) {
    return "A automação está desarmada: nada sai pela caixa. Armar é decisão do Luigi: pnpm outbound:arm arm --confirm";
  }
  if (estado.state.breakerTrippedAt) {
    return `Circuit breaker disparado em ${estado.state.breakerTrippedAt} (${estado.state.breakerReason ?? "sem motivo registrado"}): nada sai. Religar exige pnpm outbound:arm reset-breaker --confirm`;
  }
  const pausa = caixaPausada(estado.state, estado.agora);
  if (pausa) return `A ${pausa}.`;
  if (!estado.travaAtiva) {
    return "Envio pela caixa desligado: OUTBOUND_CARTAS_ATIVO não está ligado no .env.local. Ligar é decisão do Luigi.";
  }
  const pendentes = estado.sends.filter((s) => s.status === "pending");
  if (pendentes.length > 0) {
    return `Há ${pendentes.length} envio(s) "pending" de uma execução interrompida: nada sai até a conferência na pasta Enviados e a resolução com pnpm outbound:cartas pendentes`;
  }
  if (item.tipo !== "resposta") return `Esta mensagem é "${item.tipo}": não há resposta a enviar.`;
  if (estado.inbox.some((i) => i.contactId === item.contactId && i.tipo === "descadastro")) {
    return "O contato pediu para sair da lista (descadastro lido na caixa): nada é enviado.";
  }
  if (!item.classificacao) return "Marque a classe da resposta antes de enviar.";
  if (item.classificacao === "negative" || item.classificacao === "ooo") {
    return `Classe "${ROTULO_DA_CLASSE[item.classificacao]}": nada a enviar. Se quiser responder mesmo assim, mude a classe.`;
  }
  const anterior = estado.sends.find((s) => s.idempotencyKey === chaveDaResposta(item.id));
  if (anterior?.status === "pending") {
    return "Já há um envio desta resposta pendente (a conexão caiu no meio). Confira a pasta Enviados e resolva com: pnpm outbound:cartas pendentes";
  }
  if (anterior && anterior.status !== "failed" && anterior.status !== "canceled") {
    return "Esta resposta já foi enviada.";
  }
  if (item.tratamento) return "Esta resposta já foi resolvida (enviada ou respondida pelo Gmail).";
  if (!estado.contato) return "O contato desta resposta não está mais na base.";
  // Supressão compara pela `chaveDeEmail`: a mesma caixa escrita de outro jeito continua fora.
  const suprimidos = new Set([...estado.suprimidos].map(chaveDeEmail));
  if (estado.contato.status === "suppressed" || suprimidos.has(chaveDeEmail(estado.contato.email))) {
    return "O contato está na lista de supressão (pediu para sair): nada é enviado.";
  }
  return undefined;
}

/** O que fazer depois de uma recusa do servidor SMTP. */
export type ReacaoARecusa =
  /** 5.1.x: o endereço não existe. Supressão `hard_bounce` do contato. */
  | { tipo: "suprimir" }
  /** 5.4.5 (limite diário) ou 4.x.x (recusa por enquanto): o canal para até o começo do dia seguinte. */
  | { tipo: "pausar"; ate: string; motivo: string }
  | { tipo: "nada" };

/** Lê o código gravado pelo canal ("SMTP 550 5.1.1", "SMTP 421 4.7.0") e decide a reação. */
export function reacaoARecusa(
  erro: Pick<MailChannelError, "tipo" | "codigo">,
  agora: Date,
  utcOffset: string,
): ReacaoARecusa {
  if (erro.tipo !== "rejeitado") return { tipo: "nada" };
  const resposta = /^SMTP (\d{3})/.exec(erro.codigo)?.[1] ?? "";
  const status = /\b([245])\.(\d{1,3})\.(\d{1,3})\b/.exec(erro.codigo);
  if (status && status[1] === "5" && status[2] === "1") return { tipo: "suprimir" };
  const limiteDiario = status !== null && status[0] === "5.4.5";
  const temporaria = resposta.startsWith("4") || status?.[1] === "4";
  if (limiteDiario || temporaria) {
    const amanha = addDaysToDateKey(sendDateKey(agora, utcOffset), 1);
    return {
      tipo: "pausar",
      ate: new Date(`${amanha}T00:00:00${utcOffset}`).toISOString(),
      motivo: limiteDiario
        ? `limite diário do provedor atingido (${erro.codigo})`
        : `servidor recusou por enquanto (${erro.codigo})`,
    };
  }
  return { tipo: "nada" };
}
