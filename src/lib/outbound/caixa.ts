import { createHash } from "node:crypto";
import { logger } from "../observability/logger";
import {
  citaIdProprioDesconhecido,
  classificar,
  enderecoDe,
  destinatariosComFalha,
  indexarEstado,
  inicioDaReleitura,
  lerRelatorio,
  mascararContato,
  pedeRecarga,
  planoDeLeitura,
  resumoCaixa,
  triar,
  vinculoPelosCabecalhos,
  TEXTO_DE_MENSAGEM_ILEGIVEL,
  type Classificacao,
  type IndiceDaCaixa,
  type Pasta,
  type RelatorioDeEntrega,
  type ResumoCaixa,
  type TipoDeClassificacao,
} from "./caixa-core";
import { lembretesDeClassificacao, regrasEfetivas } from "./ajustes-core";
import { ErroDaCaixaImap, ErroDaMensagemImap, parsearMensagem, type ClienteDaCaixa } from "./caixa-imap";
import { sendDateKey } from "./config";
import { isTerminalSendStatus } from "./sync-core";
import { newId, normalizeEmail, type OutboundStore } from "./store";
import type { LeituraDoStore } from "./store-leitura";
import type {
  AgentActivity,
  CaixaCursor,
  CaixaEstado,
  Contact,
  InboxItem,
  SendRecord,
  StopReason,
  Suppression,
} from "./types";

/**
 * Vigia da caixa (PRD-PROSPECT §6.6, ADR-029): efeitos e a passada de leitura.
 *
 * Uma passada tem duas metades que nunca se misturam:
 * 1. REDE, fora do lock: lê cabeçalhos desde o cursor, tria, baixa só o que é
 *    nosso e classifica (`caixa-core.ts`, sem IA).
 * 2. STORE, curta e sob o lock que quem chama entrega em `exclusivo`: grava o
 *    que foi achado (`registrarNaCaixa`) e o cursor.
 *
 * Nada de mensagem sem relação com envio nosso chega à metade 2: dela só se
 * guarda o número do UID já lido. Log daqui leva só ids, tipo e contagem.
 */

/** Com que frequência o vigia grava "estou lendo" no store quando não há nada novo (o banco hospedado cobra por tempo acordado). */
export const BATIMENTO_NO_STORE_MS = 30 * 60_000;
/** Validade do estado (envios, contatos, supressões) em memória do vigia. */
export const BASE_TTL_MS = 10 * 60_000;
/**
 * Mensagem que chegou depois de (carga do estado menos esta folga) pode ser
 * resposta a envio que a memória não conhece: cobre relógio do servidor IMAP
 * adiantado e o intervalo entre o SMTP aceitar e o envio ser gravado no store.
 */
export const FOLGA_DA_BASE_MS = 5 * 60_000;
/** Texto gravado de uma mensagem, no máximo. */
export const MAX_TEXTO_GRAVADO = 8000;
const MAX_ASSUNTO_GRAVADO = 300;
const MAX_FALHAS_GUARDADAS = 50;

export type ClassificacaoNossa = Exclude<Classificacao, { tipo: "ignorar" }>;

/** Uma mensagem da caixa já classificada como nossa, pronta para gravar. */
export interface Achado {
  classificacao: ClassificacaoNossa;
  /** `Message-ID` normalizado da mensagem recebida (ou a chave de reserva quando ela não tem). */
  messageId: string;
  /** O id como veio no cabeçalho, só quando difere do normalizado (ver `InboxItem.messageIdOriginal`). */
  messageIdOriginal?: string;
  assunto: string;
  recebidaEm: string;
  /**
   * Endereços ligados à mensagem (quem pediu para sair, quem não recebeu). Ficam
   * SÓ em memória, para a supressão: nunca vão para o documento nem para o log.
   */
  enderecos: string[];
}

export interface AvisoDeResposta {
  tipo: "resposta" | "descadastro";
  primeiroNome: string;
  empresa: string;
  revisar: boolean;
}

export interface ResultadoDoRegistro {
  gravadas: InboxItem[];
  duplicadas: number;
  suprimidos: number;
  avisos: AvisoDeResposta[];
}

/** Chave de evento sem expor o `Message-ID` de terceiros. */
export function chaveDaMensagem(messageId: string): string {
  return createHash("sha256").update(messageId).digest("hex").slice(0, 20);
}

function cortar(texto: string, max: number): string {
  return texto.length <= max ? texto : `${texto.slice(0, max - 1)}…`;
}

function primeiroNome(contato: Contact | undefined): string {
  return contato?.nome.trim().split(/\s+/)[0] ?? "";
}

const RESUMO_DA_ATIVIDADE: Record<string, string> = {
  resposta: "Resposta de gente recebida na caixa. Aguardando classificação.",
  "resposta-revisar":
    "Resposta de gente recebida na caixa, marcada para revisão: pode ser pedido de descadastro. Aguardando classificação.",
  descadastro: "Pedido de descadastro recebido na caixa. Supressão aplicada na hora e toques seguintes cancelados.",
  bounce: "Bounce definitivo lido na caixa. Endereço suprimido e sequência parada.",
  "bounce-revisar": "Relatório de entrega sem código legível na caixa. Sequência parada até alguém conferir.",
};

/**
 * Grava o que o vigia achou. Chame SOB o lock (`runExclusive`); aqui não há rede.
 *
 * Idempotente: dedupe pelo `Message-ID` da mensagem recebida, e cada efeito é
 * seguro de repetir. A ordem é a do que não pode falhar primeiro: supressão,
 * depois contato, sequências e envio, e por último o documento da `inbox` (que é
 * a marca de "já tratado"). Se o processo morrer no meio, a próxima passada refaz.
 */
export async function registrarNaCaixa(
  store: OutboundStore,
  achados: readonly Achado[],
  agora: Date,
): Promise<ResultadoDoRegistro> {
  const resultado: ResultadoDoRegistro = { gravadas: [], duplicadas: 0, suprimidos: 0, avisos: [] };
  if (achados.length === 0) return resultado;

  const [inbox, sends, contacts, enrollments] = await Promise.all([
    store.inbox(),
    store.sends(),
    store.contacts(),
    store.enrollments(),
  ]);
  const jaTratadas = new Set(inbox.map((i) => i.messageId));
  const contatoPorId = new Map(contacts.map((c) => [c.id, c]));
  const sendPorId = new Map(sends.map((s) => [s.id, s]));
  let contatosMudaram = false;
  let sequenciasMudaram = false;
  let enviosMudaram = false;
  const atividades: AgentActivity[] = [];

  const pararSequencias = (contactId: string, status: "replied" | "stopped", stopReason: StopReason) => {
    for (const e of enrollments) {
      if (e.contactId !== contactId || e.status !== "active") continue;
      e.status = status;
      e.stopReason = stopReason;
      sequenciasMudaram = true;
    }
  };

  const suprimir = async (
    contato: Contact | undefined,
    extras: readonly string[],
    reason: "unsubscribe" | "hard_bounce",
  ) => {
    const emails = new Set([contato?.email ?? "", ...extras].map((e) => normalizeEmail(e)).filter((e) => e !== ""));
    for (const email of emails) {
      if (await store.suppress({ email, reason, origin: "caixa" })) resultado.suprimidos += 1;
    }
    if (contato && contato.status !== "suppressed") {
      contato.status = "suppressed";
      contatosMudaram = true;
    }
  };

  for (const achado of achados) {
    if (jaTratadas.has(achado.messageId)) {
      resultado.duplicadas += 1;
      continue;
    }
    jaTratadas.add(achado.messageId);
    const c = achado.classificacao;
    const contato = contatoPorId.get(c.contactId);
    const send = sendPorId.get(c.sendId);
    const campaignSlug = send?.campaignSlug ?? "caixa";
    const chave = chaveDaMensagem(achado.messageId);
    const evento = (type: "suppressed" | "bounced" | "delivery_delayed") =>
      store.appendEvent({
        sendId: c.sendId,
        campaignSlug,
        type,
        sourceKey: `caixa:${chave}:${type}`,
        occurredAt: achado.recebidaEm,
      });

    const item: InboxItem = {
      id: newId(),
      contactId: c.contactId,
      ...(c.letterId ? { letterId: c.letterId } : {}),
      sendId: c.sendId,
      recebidaEm: achado.recebidaEm,
      assunto: cortar(mascararContato(achado.assunto), MAX_ASSUNTO_GRAVADO),
      // Citação e assinatura que ficam (resposta intercalada, ausência) trazem endereço e telefone: nunca vão para o documento.
      texto: c.tipo === "bounce" ? "" : cortar(mascararContato(c.texto), MAX_TEXTO_GRAVADO),
      messageId: achado.messageId,
      ...(achado.messageIdOriginal && achado.messageIdOriginal !== achado.messageId
        ? { messageIdOriginal: achado.messageIdOriginal }
        : {}),
      tipo: c.tipo,
      revisar: c.revisar,
      registradaEm: agora.toISOString(),
    };
    let atividade: string | undefined;

    if (c.tipo === "descadastro") {
      // Lei 3 do MORK: fora para sempre, em todas as campanhas, na hora.
      await suprimir(contato, achado.enderecos, "unsubscribe");
      pararSequencias(c.contactId, "stopped", "unsubscribe");
      await evento("suppressed");
      atividade = "descadastro";
      resultado.avisos.push({
        tipo: "descadastro",
        primeiroNome: primeiroNome(contato),
        empresa: contato?.empresa ?? "",
        revisar: false,
      });
    } else if (c.tipo === "bounce") {
      item.bounce = { definitivo: c.definitivo, ...(c.status ? { status: c.status } : {}) };
      if (c.definitivo) {
        await suprimir(contato, achado.enderecos, "hard_bounce");
        pararSequencias(c.contactId, "stopped", "bounce");
        if (send && !isTerminalSendStatus(send.status)) {
          send.status = "bounced";
          send.error = c.status ? `DSN ${c.status}` : "DSN sem código";
          enviosMudaram = true;
        }
        await evento("bounced");
        await evento("suppressed");
        atividade = "bounce";
      } else if (c.revisar) {
        atividade = "bounce-revisar";
      } else {
        await evento("delivery_delayed");
      }
    } else if (c.tipo === "ausencia") {
      if (c.voltaEm) item.voltaEm = c.voltaEm;
      // Resposta automática não é resposta de gente: nenhuma sequência pára.
    } else {
      // Resposta de gente: nenhum toque a mais. Quem decide interesse é o TAY ou o Luigi.
      pararSequencias(c.contactId, "replied", "reply");
      atividade = c.revisar ? "resposta-revisar" : "resposta";
      resultado.avisos.push({
        tipo: "resposta",
        primeiroNome: primeiroNome(contato),
        empresa: contato?.empresa ?? "",
        revisar: c.revisar,
      });
    }

    resultado.gravadas.push(item);
    if (atividade) {
      atividades.push({
        id: newId(),
        actor: "sistema",
        kind: "crm",
        summary: RESUMO_DA_ATIVIDADE[atividade] as string,
        refs: { contactId: c.contactId, campaignSlug },
        at: agora.toISOString(),
      });
    }
  }

  if (resultado.gravadas.length === 0) return resultado;
  if (contatosMudaram) await store.saveContacts(contacts);
  if (sequenciasMudaram) await store.saveEnrollments(enrollments);
  if (enviosMudaram) await store.saveSends(sends);
  await store.saveInbox([...inbox, ...resultado.gravadas]);
  if (atividades.length > 0) {
    await store.saveAgentActivities([...(await store.agentActivities()), ...atividades]);
  }
  for (const item of resultado.gravadas) {
    logger.info("outbound.caixa.registrada", {
      tipo: item.tipo,
      inboxId: item.id,
      contactId: item.contactId,
      letterId: item.letterId ?? null,
      revisar: item.revisar,
    });
  }
  return resultado;
}

/* ─── Passada ──────────────────────────────────────────────────────────────── */

/** O que o vigia mantém em memória entre uma passada e outra. Uma execução de `check` usa uma sessão nova. */
export interface SessaoDaCaixa {
  caixa?: CaixaEstado;
  indice?: IndiceDaCaixa;
  sends?: SendRecord[];
  /** Contatos e supressões da última carga: a leitura direta dos envios (`lerEnviosDireto`) reusa os dois. */
  contatos?: Contact[];
  supressoes?: Suppression[];
  /** Última leitura dos envios feita direto no store, por fora da memória (no máximo uma a cada `LEITURA_DIRETA_MS`). */
  leituraDiretaEm?: number;
  baseEm?: number;
  /** Última vez em que cursor e última leitura foram para o store. */
  gravadoEm?: number;
}

export interface DepsDaPassada {
  store: OutboundStore;
  /**
   * Leitura com memória (store-leitura.ts), só para TRIAGEM: a base do vigia e a
   * prévia dos lembretes. Sem ela, tudo lê do `store`. O que grava continua lendo
   * do `store`, dentro do lock.
   */
  leitura?: LeituraDoStore & { forcar?: () => void };
  /** Lock do store. A CLI passa `(fn) => runExclusive("caixa", fn)`. */
  exclusivo: <T>(fn: () => Promise<T>) => Promise<T>;
  agora: () => Date;
  /** Endereço da própria caixa (`OUTBOUND_SMTP_USER`). */
  enderecoProprio: string;
  utcOffset?: string;
  /** Pausa entre tentativas de ler UMA mensagem recusada pelo servidor. Os testes passam uma que não espera. */
  pausa?: (ms: number) => Promise<void>;
}

export interface OpcoesDaPassada {
  /** Classifica e conta, sem gravar nada (nem o cursor). */
  dryRun?: boolean;
  pastas?: readonly Pasta[];
  /** Grava cursor e última leitura mesmo sem nada novo (`check`). O vigia grava só quando há o que gravar ou no batimento. */
  gravarSempre?: boolean;
}

export interface ResultadoDaPassada {
  /** Mensagens novas cujos cabeçalhos foram triados. */
  vistas: number;
  contagem: Record<TipoDeClassificacao, number>;
  gravadas: number;
  duplicadas: number;
  falhas: number;
  /**
   * Mensagens em que o cursor PAROU nesta passada: citam um Message-ID do nosso domínio que a base ainda
   * não conhece. A próxima passada as relê com os envios lidos direto do store.
   */
  seguradas: number;
  avisos: AvisoDeResposta[];
  /** Pastas em que a leitura recomeçou (primeira vez ou UIDVALIDITY novo). */
  recomecos: Array<{ pasta: Pasta; motivo: "primeira-leitura" | "uidvalidity-mudou" }>;
}

async function carregarBase(deps: DepsDaPassada, sessao: SessaoDaCaixa, desconfiado = false): Promise<void> {
  // Com a leitura com memória, recarregar a base não custa nada ao banco quando nada mudou.
  // Recarga pedida por uma mensagem suspeita (`pedeRecarga`): a memória é conferida no banco de qualquer
  // jeito (uma consulta pequena) antes de servir. Triar com a base velha fazia o cursor passar por cima
  // da resposta de quem acabou de receber a carta.
  if (desconfiado) deps.leitura?.forcar?.();
  const fonte = deps.leitura ?? deps.store;
  const [sends, contatos, supressoes] = await Promise.all([fonte.sends(), fonte.contacts(), fonte.suppressions()]);
  sessao.sends = sends;
  sessao.contatos = contatos;
  sessao.supressoes = supressoes;
  sessao.indice = indexarEstado({ sends, contatos, supressoes, enderecoProprio: deps.enderecoProprio });
  sessao.baseEm = deps.agora().getTime();
}

/** A mensagem cita um id nosso desconhecido há menos tempo que isto: vale conferir os envios direto no store. */
export const ID_DESCONHECIDO_RECENTE_MS = 30 * 60_000;
/** No máximo uma leitura direta dos envios a cada tanto: o banco tem cota, e a regra é não gastar à toa. */
export const LEITURA_DIRETA_MS = 5 * 60_000;
/** Tentativas de ler UMA mensagem que o servidor recusou, antes de registrar a falha e seguir. */
export const TENTATIVAS_POR_MENSAGEM = 3;

/**
 * Reforço da recarga: os ENVIOS lidos direto do store, por fora da leitura com memória (uma coleção só;
 * contatos e supressões vêm da última carga). É para a mensagem que cita um Message-ID do nosso domínio
 * que a base, mesmo recarregada, não conhece: se a memória estiver errada, é aqui que aparece.
 */
async function lerEnviosDireto(deps: DepsDaPassada, sessao: SessaoDaCaixa): Promise<void> {
  const sends = await deps.store.sends();
  sessao.sends = sends;
  sessao.indice = indexarEstado({
    sends,
    contatos: sessao.contatos ?? [],
    supressoes: sessao.supressoes ?? [],
    enderecoProprio: deps.enderecoProprio,
  });
  sessao.leituraDiretaEm = deps.agora().getTime();
}

/** Falha ao recarregar o estado no meio da passada: não é defeito da mensagem, a passada inteira pára sem avançar o cursor. */
class FalhaAoRecarregar extends Error {
  constructor(readonly causa: unknown) {
    super("falha ao recarregar o estado da caixa");
    this.name = "FalhaAoRecarregar";
  }
}

function chaveDeReserva(pasta: Pasta, uidValidity: string, uid: number): string {
  return `<sem-id-${chaveDaMensagem(`${pasta}:${uidValidity}:${uid}`)}@caixa.local>`;
}

/** O cursor em memória vale, salvo quando outro processo já leu mais longe no MESMO UIDVALIDITY. */
function mesclarCursor(salvo: CaixaCursor | undefined, lido: CaixaCursor | undefined): CaixaCursor | undefined {
  if (!lido) return salvo;
  if (salvo && salvo.uidValidity === lido.uidValidity && salvo.ultimoUid > lido.ultimoUid) return salvo;
  return lido;
}

/**
 * Uma passada: lê o que chegou desde o cursor nas pastas pedidas e grava o que é
 * nosso. Idempotente. Erro de UMA mensagem não derruba a passada (vira falha
 * registrada por pasta e UID); erro de conexão interrompe, grava o que já foi
 * lido e sobe como `ErroDaCaixaImap`.
 */
export async function passada(
  cliente: ClienteDaCaixa,
  deps: DepsDaPassada,
  sessao: SessaoDaCaixa,
  opts: OpcoesDaPassada = {},
): Promise<ResultadoDaPassada> {
  const pastas = opts.pastas ?? (["spam", "entrada"] as const);
  const resultado: ResultadoDaPassada = {
    vistas: 0,
    contagem: { ignorar: 0, resposta: 0, descadastro: 0, ausencia: 0, bounce: 0 },
    gravadas: 0,
    duplicadas: 0,
    falhas: 0,
    seguradas: 0,
    avisos: [],
    recomecos: [],
  };
  if (!sessao.caixa) sessao.caixa = (await deps.store.caixaEstado())[0] ?? { id: "caixa" };
  if (!sessao.indice || deps.agora().getTime() - (sessao.baseEm ?? 0) > BASE_TTL_MS) await carregarBase(deps, sessao);

  const achados: Achado[] = [];
  const falhas: NonNullable<CaixaEstado["falhas"]> = [];
  const cursores: Partial<Record<Pasta, CaixaCursor>> = {};
  let erroDeConexao: ErroDaCaixaImap | null = null;
  let segurou = false;
  // Envios lidos direto do store nesta passada: daí em diante a base é a mais nova que existe.
  let enviosLidosDireto = false;
  const pausa = deps.pausa ?? ((ms: number) => new Promise<void>((ok) => setTimeout(ok, ms)));
  /** Recusa do servidor a UMA mensagem: tenta de novo antes de desistir dela (a conexão segue de pé). */
  const insistir = async <T>(fn: () => Promise<T>): Promise<T> => {
    for (let tentativa = 1; ; tentativa += 1) {
      try {
        return await fn();
      } catch (err) {
        if (!(err instanceof ErroDaMensagemImap) || tentativa >= TENTATIVAS_POR_MENSAGEM) throw err;
        await pausa(400 * tentativa);
      }
    }
  };

  try {
    for (const pasta of pastas) {
      const info = await cliente.abrir(pasta);
      if (!info) continue;
      // Uma recarga por PASTA: a segunda pasta é lida depois, e um envio pode ter sido feito nesse intervalo.
      // Com uma recarga só para a passada inteira, a entrada era triada com a base carregada para o spam.
      let baseRecarregada = false;
      const plano = planoDeLeitura(sessao.caixa[pasta], info);
      let depois: number;
      if (plano.modo === "continuar") depois = plano.depoisDoUid;
      else {
        const desde = inicioDaReleitura(sessao.sends ?? [], deps.agora());
        const primeiro = desde ? await cliente.primeiroUidDesde(desde) : null;
        depois = primeiro === null ? info.uidNext - 1 : primeiro - 1;
        resultado.recomecos.push({ pasta, motivo: plano.motivo });
      }
      cursores[pasta] = { uidValidity: info.uidValidity, ultimoUid: depois };

      for (const lido of await cliente.listarCabecalhos(depois)) {
        resultado.vistas += 1;
        try {
          const quando = new Date(lido.recebidaEm);
          // A sonda só vai ao servidor uma vez por mensagem, mesmo que a decisão se repita com o estado recarregado.
          let sondado: { relatorio: RelatorioDeEntrega | undefined } | null = null;
          const decidir = async (indice: IndiceDaCaixa): Promise<"ler" | "ignorar"> => {
            const triagem = triar(lido.cabecalhos, indice, pasta, quando);
            if (triagem.acao !== "sondar") return triagem.acao;
            if (!sondado) {
              const partes = await insistir(() => cliente.sondarRelatorio(lido.uid));
              sondado = { relatorio: partes ? lerRelatorio(partes) : undefined };
            }
            if (!sondado.relatorio) return "ignorar";
            const sondada = classificar(
              {
                cabecalhos: lido.cabecalhos,
                remetente: enderecoDe(lido.cabecalhos.from),
                recebidaEm: lido.recebidaEm,
                relatorio: sondado.relatorio,
              },
              indice,
              { pasta, utcOffset: deps.utcOffset },
            );
            // Só com o vínculo provado pelos campos de máquina a mensagem pode ser baixada.
            return sondada.tipo === "ignorar" ? "ignorar" : "ler";
          };

          let indice = sessao.indice as IndiceDaCaixa;
          let decisao = await decidir(indice);
          const chegada = quando.getTime();
          const chegouDepoisDaBase = Number.isNaN(chegada) || chegada >= (sessao.baseEm ?? 0) - FOLGA_DA_BASE_MS;
          if (
            decisao === "ignorar" &&
            !baseRecarregada &&
            pedeRecarga(lido.cabecalhos, indice, pasta, chegouDepoisDaBase)
          ) {
            // Antes de o cursor passar por cima: o estado pode não conhecer um envio feito depois da última carga.
            // Uma carga basta para a passada inteira: toda mensagem listada chegou antes dela.
            try {
              await carregarBase(deps, sessao, true);
            } catch (err) {
              throw new FalhaAoRecarregar(err);
            }
            baseRecarregada = true;
            indice = sessao.indice as IndiceDaCaixa;
            decisao = await decidir(indice);
          }
          // Reforço: mesmo com a base recarregada, a mensagem cita um Message-ID do NOSSO domínio que a base
          // não conhece. Se a base veio da memória, os envios são lidos direto do store antes de o cursor
          // passar; sem poder ler agora (uma leitura direta a cada `LEITURA_DIRETA_MS`), o cursor PÁRA aqui e a
          // próxima passada tenta de novo. Resposta a e-mail que o dono mandou à mão cai aqui também: por
          // isso a leitura direta é uma coleção só e tem intervalo mínimo.
          const recente = Number.isNaN(chegada) || deps.agora().getTime() - chegada < ID_DESCONHECIDO_RECENTE_MS;
          if (
            decisao === "ignorar" &&
            deps.leitura &&
            !enviosLidosDireto &&
            recente &&
            pasta !== "spam" &&
            citaIdProprioDesconhecido(lido.cabecalhos, indice)
          ) {
            if (deps.agora().getTime() - (sessao.leituraDiretaEm ?? 0) < LEITURA_DIRETA_MS) {
              resultado.seguradas += 1;
              segurou = true;
              break;
            }
            try {
              await lerEnviosDireto(deps, sessao);
            } catch (err) {
              throw new FalhaAoRecarregar(err);
            }
            enviosLidosDireto = true;
            indice = sessao.indice as IndiceDaCaixa;
            decisao = await decidir(indice);
          }

          let classificacao: Classificacao = { tipo: "ignorar" };
          if (decisao === "ler") {
            const fonte = await insistir(() => cliente.baixar(lido.uid));
            if (fonte) {
              const lida = await parsearMensagem(fonte, lido.recebidaEm);
              classificacao = classificar(lida.mensagem, indice, { pasta, utcOffset: deps.utcOffset });
              if (classificacao.tipo !== "ignorar") {
                achados.push({
                  classificacao,
                  messageId: lida.messageId || chaveDeReserva(pasta, info.uidValidity, lido.uid),
                  ...(lida.messageIdOriginal ? { messageIdOriginal: lida.messageIdOriginal } : {}),
                  assunto: lida.mensagem.assunto ?? "",
                  recebidaEm: lido.recebidaEm,
                  enderecos:
                    classificacao.tipo === "descadastro"
                      ? [lida.mensagem.remetente]
                      : classificacao.tipo === "bounce"
                        ? [
                            ...destinatariosComFalha(lida.mensagem.cabecalhos),
                            lida.mensagem.relatorio?.destinatario ?? "",
                          ]
                        : [],
                });
              }
            }
          }
          resultado.contagem[classificacao.tipo] += 1;
        } catch (err) {
          if (err instanceof ErroDaCaixaImap || err instanceof FalhaAoRecarregar) throw err;
          // Uma mensagem com defeito não pára o vigia. No log vai só onde ela está, nunca o que ela diz.
          resultado.falhas += 1;
          falhas.push({ pasta, uid: lido.uid, em: deps.agora().toISOString() });
          logger.warn("outbound.caixa.mensagem_falhou", {
            pasta,
            uid: lido.uid,
            erro: err instanceof Error ? err.name : "erro",
          });
          // A mensagem não foi lida, mas os cabeçalhos provam de quem é: o contato fica SEGURO (nenhum toque
          // novo) até alguém conferir, e o caso aparece na caixa do console. Antes o cursor passava, a falha
          // ficava só num contador e o próximo toque saía para quem talvez tivesse respondido.
          const vinculo = vinculoPelosCabecalhos(
            lido.cabecalhos,
            sessao.indice as IndiceDaCaixa,
            pasta,
            new Date(lido.recebidaEm),
          );
          if (vinculo) {
            achados.push({
              classificacao: { tipo: "resposta", ...vinculo, texto: TEXTO_DE_MENSAGEM_ILEGIVEL, revisar: true },
              messageId: chaveDeReserva(pasta, info.uidValidity, lido.uid),
              assunto: "",
              recebidaEm: lido.recebidaEm,
              enderecos: [],
            });
            resultado.contagem.resposta += 1;
          }
        }
        (cursores[pasta] as CaixaCursor).ultimoUid = Math.max((cursores[pasta] as CaixaCursor).ultimoUid, lido.uid);
      }
    }
  } catch (err) {
    // Sem o estado não há como saber o que é nosso: nada desta passada é gravado e o cursor não anda.
    if (err instanceof FalhaAoRecarregar) throw err.causa;
    if (!(err instanceof ErroDaCaixaImap)) throw err;
    erroDeConexao = err;
  }

  if (opts.dryRun) {
    if (erroDeConexao) throw erroDeConexao;
    return resultado;
  }

  const agora = deps.agora();
  // Passada com mensagem segurada não conta como leitura completa: ainda há o que ler.
  const leuTudo = erroDeConexao === null && !segurou;
  const emMemoria: CaixaEstado = {
    ...sessao.caixa,
    ...(cursores.entrada ? { entrada: cursores.entrada } : {}),
    ...(cursores.spam ? { spam: cursores.spam } : {}),
    ...(leuTudo ? { ultimaLeituraEm: agora.toISOString() } : {}),
  };
  const batimentoVencido = agora.getTime() - (sessao.gravadoEm ?? 0) >= BATIMENTO_NO_STORE_MS;
  if (
    achados.length > 0 ||
    falhas.length > 0 ||
    opts.gravarSempre ||
    batimentoVencido ||
    resultado.recomecos.length > 0
  ) {
    // O cursor (em memória e no store) só anda depois que os efeitos foram gravados. Se o lock ou o
    // banco falharem, `sessao.caixa` fica como estava e a próxima passada relê as mesmas mensagens.
    await deps.exclusivo(async () => {
      const registro = await registrarNaCaixa(deps.store, achados, agora);
      await gerarLembretesDaTay(deps, agora);
      resultado.gravadas = registro.gravadas.length;
      resultado.duplicadas = registro.duplicadas;
      resultado.avisos = registro.avisos;
      const salvo = (await deps.store.caixaEstado())[0];
      const novo: CaixaEstado = {
        id: "caixa",
        ...(mesclarCursor(salvo?.entrada, emMemoria.entrada)
          ? { entrada: mesclarCursor(salvo?.entrada, emMemoria.entrada) }
          : {}),
        ...(mesclarCursor(salvo?.spam, emMemoria.spam) ? { spam: mesclarCursor(salvo?.spam, emMemoria.spam) } : {}),
        ...((emMemoria.ultimaLeituraEm ?? salvo?.ultimaLeituraEm)
          ? { ultimaLeituraEm: emMemoria.ultimaLeituraEm ?? salvo?.ultimaLeituraEm }
          : {}),
        ...([...(salvo?.falhas ?? []), ...falhas].length > 0
          ? { falhas: [...(salvo?.falhas ?? []), ...falhas].slice(-MAX_FALHAS_GUARDADAS) }
          : {}),
      };
      await deps.store.saveCaixaEstado([novo]);
      sessao.caixa = novo;
      sessao.gravadoEm = agora.getTime();
    });
    // O que acabou de ser gravado (supressão, envio devolvido) muda o estado: a próxima passada recarrega.
    if (resultado.gravadas > 0) sessao.baseEm = 0;
  } else {
    // Nada a gravar: só mensagens sem relação, decididas com o estado em dia. O cursor anda em memória.
    sessao.caixa = emMemoria;
  }
  if (erroDeConexao) throw erroDeConexao;
  return resultado;
}

/**
 * Lembrete da TAY (ajuste do console): resposta sem classificação além do prazo
 * vira tarefa no Hoje, uma por resposta. Chame SOB o lock. Desligado = nada.
 */
async function gerarLembretesDaTay(deps: DepsDaPassada, agora: Date): Promise<void> {
  const hojeKey = sendDateKey(agora, deps.utcOffset ?? "-03:00");
  const calcular = async (fonte: LeituraDoStore) => {
    const regras = regrasEfetivas((await fonte.state()).ajustes);
    if (!regras.lembreteClassificar) return null;
    const [inbox, tasks, contacts] = await Promise.all([fonte.inbox(), fonte.tasks(), fonte.contacts()]);
    return {
      tasks,
      novas: lembretesDeClassificacao({ inbox, tasks, contacts, regras, agora, hojeKey, novoId: newId }),
    };
  };
  // Prévia pela leitura com memória: o vigia chega aqui a cada batimento (30 min), quase sempre sem
  // nada a criar, e reler caixa, tarefas e contatos inteiros toda vez pesava na cota do banco.
  if (deps.leitura && !(await calcular(deps.leitura))?.novas.length) return;
  // Há o que criar (ou não há leitura com memória): vale a leitura direta do banco, sob o lock.
  const direto = await calcular(deps.store);
  if (!direto || direto.novas.length === 0) return;
  const { tasks, novas } = direto;
  await deps.store.saveTasks([...tasks, ...novas]);
  logger.info("outbound.caixa.lembretes-tay", { criadas: novas.length });
}

/** Grava o cursor que está em memória (o vigia chama ao encerrar). */
export async function gravarCursor(deps: DepsDaPassada, sessao: SessaoDaCaixa): Promise<void> {
  const emMemoria = sessao.caixa;
  if (!emMemoria) return;
  await deps.exclusivo(async () => {
    const salvo = (await deps.store.caixaEstado())[0];
    const entrada = mesclarCursor(salvo?.entrada, emMemoria.entrada);
    const spam = mesclarCursor(salvo?.spam, emMemoria.spam);
    const ultimaLeituraEm = emMemoria.ultimaLeituraEm ?? salvo?.ultimaLeituraEm;
    await deps.store.saveCaixaEstado([
      {
        id: "caixa",
        ...(entrada ? { entrada } : {}),
        ...(spam ? { spam } : {}),
        ...(ultimaLeituraEm ? { ultimaLeituraEm } : {}),
        ...(salvo?.falhas ? { falhas: salvo.falhas } : {}),
      },
    ]);
    sessao.gravadoEm = deps.agora().getTime();
  });
}

/* ─── Status ───────────────────────────────────────────────────────────────── */

export interface StatusDaCaixa {
  estado: CaixaEstado | undefined;
  resumo: ResumoCaixa;
}

/** Leitura pura do store para `pnpm outbound:caixa status` (sem lock, sem rede). */
export async function statusDaCaixa(
  store: OutboundStore,
  opts: { agora: Date; utcOffset?: string; batimentoLocalEm?: string },
): Promise<StatusDaCaixa> {
  const [estados, inbox, sends] = await Promise.all([store.caixaEstado(), store.inbox(), store.sends()]);
  const estado = estados[0];
  const noStore = estado?.ultimaLeituraEm;
  const local = opts.batimentoLocalEm;
  const ultimaLeituraEm = noStore && local ? (noStore > local ? noStore : local) : (noStore ?? local);
  return {
    estado,
    resumo: resumoCaixa(inbox, sends, {
      agora: opts.agora,
      ...(ultimaLeituraEm ? { ultimaLeituraEm } : {}),
      ...(opts.utcOffset ? { utcOffset: opts.utcOffset } : {}),
    }),
  };
}
