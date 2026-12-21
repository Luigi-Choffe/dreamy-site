import { randomUUID } from "node:crypto";
import { logAgentActivity } from "./agent-log";
import { addDaysToDateKey, localParts, sendDateKey, type SendWindow } from "./config";
import { feriadoNacional } from "./feriados";
import {
  dominioDoEndereco,
  MailChannelError,
  mensagemPessoal,
  novoMessageId,
  type MailChannel,
  type MailMessage,
  type Remetente,
} from "./mailbox";
import { janelasComAjustes, MEIO_DIA, regrasEfetivas, tetoEfetivo } from "./ajustes-core";
import { contatoParado, VIGIA_ATRASADO_MIN } from "./caixa-core";
import { separarContatosEmDescanso } from "./descanso";
import { normalizeEmpresa } from "./ops-core";
import { lintEmail, lintErrors } from "./render";
import { reacaoARecusa } from "./resposta-core";
import { chaveDeEmail, normalizeEmail } from "./store-common";
import type { OutboundStore } from "./store";
import {
  cartaEnviavel,
  type CaixaEstado,
  type Contact,
  type Enrollment,
  type InboxItem,
  type Letter,
  type LetterToque,
  type OutboundState,
  type Reply,
  type SendRecord,
  type Suppression,
} from "./types";

/**
 * Plano e envio das cartas únicas pela caixa própria (PRD-PROSPECT §13.1, ADR-028).
 *
 * O plano é PURO (recebe as coleções, devolve decisões). A execução recebe tudo
 * de fora (store, canal, relógio, sorteio, espera, lock) e por isso roda inteira
 * em teste, com transporte falso e sem esperar de verdade.
 *
 * O motor antigo (engine.ts, guardrails.ts, send.ts) não é tocado. Daqui se
 * reaproveita o que ele exporta: fuso e data local (config.ts), feriados, lint.
 * O que ele não exporta e este módulo refaz: a checagem de janela para envio
 * IMEDIATO (o motor agenda no futuro, com folga de 10 minutos) e a conta de
 * dias úteis (a cadência do motor é em dias corridos).
 */

/* ─── Constantes do canal ──────────────────────────────────────────────────── */

export const MAILBOX_CAP_PADRAO = 20;
/** Máximo absoluto por caixa por dia (lei 5 do MORK). Acima disto é erro de configuração. */
export const MAILBOX_CAP_MAXIMO = 80;
/** Rampa: começa em 20 e sobe 10 a cada semana de envio pelo canal, até o teto configurado. */
export const RAMPA_INICIO = 20;
export const RAMPA_PASSO_SEMANAL = 10;
/** Quantos e-mails uma execução envia, no máximo (`--max`). */
export const MAX_POR_EXECUCAO_PADRAO = 6;
/** Gotejamento: intervalo aleatório entre um e-mail e o seguinte. */
export const INTERVALO_MIN_MS = 90_000;
export const INTERVALO_MAX_MS = 240_000;
/**
 * Teto de horário FIXO no código (auditoria de 2026-12-09, M6): nenhum e-mail sai
 * da caixa fora de 08:00 a 18:00 no horário de São Paulo, seja qual for
 * `OUTBOUND_SEND_WINDOW`, `OUTBOUND_CARTAS_JANELAS` ou `OUTBOUND_UTC_OFFSET`.
 * Configuração que passa disso é erro, não é cortada em silêncio.
 */
export const HORARIO_LIMITE = { startMin: 8 * 60, endMin: 18 * 60 } as const;
/** São Paulo não tem horário de verão desde 2019: o teto é conferido neste fuso fixo. */
export const FUSO_DE_SAO_PAULO = "-03:00";
/**
 * O vigia da caixa tem de ter lido a caixa pelo menos este tempo DEPOIS do último
 * envio pela caixa antes do próximo sair (C3): o bounce imediato e a resposta
 * rápida chegam nesse intervalo.
 */
export const FOLGA_DO_VIGIA_MS = 2 * 60_000;
/** Sem envio pela caixa há mais que isto, a rampa recomeça da semana 1 (M3). */
export const RAMPA_RECOMECA_APOS_DIAS = 14;
/** Recusas do servidor no MESMO toque antes de a carta sair do plano (I3). */
export const MAX_RECUSAS_POR_TOQUE = 2;

/** No mesmo dia, no máximo este número de contatos da mesma empresa (domínio). */
export const MAX_CONTATOS_POR_EMPRESA_DIA = 1;
/** Colegas da mesma empresa: só em dias úteis diferentes, com pelo menos esta distância. */
export const DIAS_UTEIS_ENTRE_COLEGAS = 2;

/** `campaignSlug` dos registros de envio e eventos de um lote de cartas. */
export function slugDoLote(lote: string): string {
  return `cartas:${lote}`;
}

/** `carta/<letterId>/<toqueId>`: a unicidade de um toque de uma carta. */
export function chaveDoToque(letterId: string, toqueId: string): string {
  return `carta/${letterId}/${toqueId}`;
}

/* ─── Teto e rampa ─────────────────────────────────────────────────────────── */

/** Lê `OUTBOUND_MAILBOX_DAILY_CAP`. Vazio = 20. Acima de 80 é erro de configuração, não é cortado em silêncio. */
export function tetoConfigurado(raw: string | undefined): number {
  const texto = raw?.trim() ?? "";
  if (texto === "") return MAILBOX_CAP_PADRAO;
  const n = Number(texto);
  if (!Number.isInteger(n) || n < 1) {
    throw new Error(
      `OUTBOUND_MAILBOX_DAILY_CAP inválido: "${texto}". Use um número inteiro de 1 a ${MAILBOX_CAP_MAXIMO}.`,
    );
  }
  if (n > MAILBOX_CAP_MAXIMO) {
    throw new Error(
      `OUTBOUND_MAILBOX_DAILY_CAP=${n} passa do máximo de ${MAILBOX_CAP_MAXIMO} e-mails por dia por caixa. Corrija o .env.local: escala é mais caixa ou mais domínio, nunca mais volume na mesma caixa.`,
    );
  }
  return n;
}

function diasEntre(deKey: string, ateKey: string): number {
  return Math.round((Date.parse(`${ateKey}T00:00:00Z`) - Date.parse(`${deKey}T00:00:00Z`)) / 86_400_000);
}

/** Registros que contam como e-mail que saiu (ou pode ter saído) pela caixa. */
function ocupaVaga(send: SendRecord): boolean {
  return send.status !== "failed" && send.status !== "canceled";
}

const SAIU: ReadonlySet<SendRecord["status"]> = new Set(["sent", "delivered", "bounced", "complained"]);

function quando(send: SendRecord): string | undefined {
  return send.sentAt ?? send.scheduledAt;
}

export interface TetoDoDia {
  /** Quanto a caixa pode enviar hoje (rampa limitada pelo teto configurado). */
  teto: number;
  /** Semana de envio pelo canal, a partir de 1. */
  semana: number;
  usadosHoje: number;
  disponivel: number;
}

/**
 * Teto de hoje. Conta SÓ envios do canal "mailbox": a semana 1 começa no dia do
 * primeiro e-mail que saiu pela caixa, e o que o Resend enviou não entra na conta.
 * Pausa de mais de `RAMPA_RECOMECA_APOS_DIAS` dias sem envio pela caixa zera a
 * rampa: a semana 1 recomeça no primeiro envio depois da pausa (ou hoje).
 */
export function tetoDoDia(sends: readonly SendRecord[], now: Date, utcOffset: string, configurado: number): TetoDoDia {
  const hoje = sendDateKey(now, utcOffset);
  const doCanal = sends.filter((s) => s.canal === "mailbox");
  const diasComEnvio = new Set<string>();
  for (const s of doCanal) {
    if (!SAIU.has(s.status) || !s.sentAt) continue;
    const dia = sendDateKey(new Date(s.sentAt), utcOffset);
    if (dia <= hoje) diasComEnvio.add(dia);
  }
  const dias = [...diasComEnvio].sort();
  let primeiro: string | undefined;
  for (let i = 0; i < dias.length; i += 1) {
    const dia = dias[i] as string;
    if (i === 0 || diasEntre(dias[i - 1] as string, dia) > RAMPA_RECOMECA_APOS_DIAS) primeiro = dia;
  }
  const ultimo = dias.at(-1);
  if (ultimo !== undefined && diasEntre(ultimo, hoje) > RAMPA_RECOMECA_APOS_DIAS) primeiro = undefined;
  const semana = primeiro === undefined ? 1 : Math.floor(Math.max(0, diasEntre(primeiro, hoje)) / 7) + 1;
  const teto = Math.min(configurado, RAMPA_INICIO + RAMPA_PASSO_SEMANAL * (semana - 1));
  const usadosHoje = doCanal.filter((s) => {
    const ref = quando(s);
    return ocupaVaga(s) && ref !== undefined && sendDateKey(new Date(ref), utcOffset) === hoje;
  }).length;
  return { teto, semana, usadosHoje, disponivel: Math.max(0, teto - usadosHoje) };
}

/* ─── Dias úteis ───────────────────────────────────────────────────────────── */

/** Segunda a sexta e fora da tabela de feriados nacionais (feriados.ts). */
export function ehDiaUtil(dateKey: string): boolean {
  const dia = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  return dia >= 1 && dia <= 5 && feriadoNacional(dateKey) === null;
}

/** A data `dias` dias ÚTEIS depois de `dateKey` (sexta + 1 = segunda; feriado não conta). */
export function somarDiasUteis(dateKey: string, dias: number): string {
  let key = dateKey;
  for (let faltam = dias; faltam > 0;) {
    key = addDaysToDateKey(key, 1);
    if (ehDiaUtil(key)) faltam -= 1;
  }
  return key;
}

/* ─── Empresa ──────────────────────────────────────────────────────────────── */

/** Provedores de caixa pessoal: o domínio do e-mail não diz de que empresa a pessoa é. */
const CAIXA_PESSOAL = new Set([
  "gmail.com",
  "googlemail.com",
  "hotmail.com",
  "hotmail.com.br",
  "outlook.com",
  "outlook.com.br",
  "live.com",
  "msn.com",
  "yahoo.com",
  "yahoo.com.br",
  "icloud.com",
  "me.com",
  "uol.com.br",
  "bol.com.br",
  "terra.com.br",
  "ig.com.br",
]);

/** Terminações que não dizem de quem é o domínio (genéricas e de segundo nível, como em `.com.br`). */
const TERMINACAO_DE_DOMINIO = new Set(
  "com net org edu gov mil ind co io app dev biz info tech adv eng srv agr art emp eco far imb inf tur".split(" "),
);

/**
 * O nome que identifica a empresa dentro do domínio: `empresa.com`, `empresa.com.br` e
 * `mail.empresa.com.br` dão todos `empresa`. Antes a chave era o domínio cru, e dois colegas (um em cada
 * domínio da mesma empresa, ou num subdomínio) recebiam no mesmo dia. Errar para o lado de juntar duas
 * empresas de mesmo nome só atrasa um envio em um dia.
 */
export function nomeNoDominio(dominio: string): string {
  const partes = dominio.trim().toLowerCase().split(".").filter(Boolean);
  if (partes.length <= 1) return partes[0] ?? "";
  // A última parte é sempre a terminação (.com, .br, .io...). Se era de país e antes dela vem uma
  // terminação de segundo nível (.com.br, .ind.br, .co.uk), essa sai também. O que sobra por último é o nome.
  const terminacao = partes.pop() as string;
  if (terminacao.length === 2 && partes.length > 1 && TERMINACAO_DE_DOMINIO.has(partes.at(-1) as string)) partes.pop();
  return partes.at(-1) as string;
}

/**
 * Chave de "mesma empresa" para o limite por dia: o domínio do e-mail; se for de
 * caixa pessoal, o domínio cadastrado do contato; sem nenhum dos dois, o nome da
 * empresa normalizado. Contato sem nada disso é empresa de um só.
 */
export function chaveDaEmpresa(contact: Contact): string {
  const doEmail = dominioDoEndereco(contact.email);
  if (doEmail !== "" && !CAIXA_PESSOAL.has(doEmail)) return `dominio:${nomeNoDominio(doEmail)}`;
  const doContato = (contact.dominio ?? "")
    .trim()
    .toLowerCase()
    .replace(/^www\./, "");
  if (doContato !== "" && !CAIXA_PESSOAL.has(doContato)) return `dominio:${nomeNoDominio(doContato)}`;
  const nome = normalizeEmpresa(contact.empresa);
  return nome !== "" ? `empresa:${nome}` : `contato:${contact.id}`;
}

/** Ids dos contatos da mesma empresa (pela `chaveDaEmpresa`), incluindo o próprio. */
export function contatosDaMesmaEmpresa(alvo: Contact, contacts: readonly Contact[]): Set<string> {
  const chave = chaveDaEmpresa(alvo);
  const ids = new Set<string>([alvo.id]);
  for (const c of contacts) if (chaveDaEmpresa(c) === chave) ids.add(c.id);
  return ids;
}

/* ─── Ritmo de gente: distribuição no dia (PRD-PROSPECT §14, melhoria 1) ─────── */

/**
 * 71% dos 1.444 envios antigos saíram às 9h e 31% na sexta: ritmo de robô, que na
 * caixa pessoal do Luigi arrisca a conta. A cota do dia (o teto da rampa com o peso
 * do dia da semana) é repartida entre janelas curtas, e cada janela tem a sua cota.
 * O que uma janela não usou NÃO passa para a seguinte: Mac desligado de manhã
 * significa menos e-mail no dia, nunca uma rajada à tarde.
 */
export interface JanelaDeCartas {
  /** Minutos desde 00:00 no fuso de envio. */
  startMin: number;
  endMin: number;
}

/** 09:00 a 11:30 e 14:00 a 16:30 (sobrescreva com `OUTBOUND_CARTAS_JANELAS`). */
export const JANELAS_PADRAO: readonly JanelaDeCartas[] = [
  { startMin: 9 * 60, endMin: 11 * 60 + 30 },
  { startMin: 14 * 60, endMin: 16 * 60 + 30 },
];
/** Peso do dia sobre o teto: terça a quinta cheio, segunda 80%, sexta 50% e só a primeira janela. */
export const PESO_SEGUNDA = 0.8;
export const PESO_SEXTA = 0.5;
/** Gatilhos do agendamento do Mac em cada janela (e base do `--max auto`). */
export const GATILHOS_POR_JANELA = 3;

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/** "09:00 a 11:30 e 14:00 a 16:30". */
export function descreverJanelas(janelas: readonly JanelaDeCartas[]): string {
  const partes = janelas.map((j) => `${hhmm(j.startMin)} a ${hhmm(j.endMin)}`);
  return partes.length <= 1 ? (partes[0] ?? "nenhuma") : `${partes.slice(0, -1).join(", ")} e ${partes.at(-1)}`;
}

/**
 * Lê `OUTBOUND_CARTAS_JANELAS` ("09:00-11:30,14:00-16:30"). Vazio = padrão. Formato
 * errado, janela invertida ou sobreposta é erro de configuração, não é ignorado.
 */
export function janelasConfiguradas(raw: string | undefined): JanelaDeCartas[] {
  const texto = raw?.trim() ?? "";
  if (texto === "") return JANELAS_PADRAO.map((j) => ({ ...j }));
  const erro = (detalhe: string) =>
    new Error(
      `OUTBOUND_CARTAS_JANELAS inválido (${detalhe}): "${texto}". Use HH:MM-HH:MM separados por vírgula, em ordem e sem sobreposição, por exemplo 09:00-11:30,14:00-16:30.`,
    );
  const janelas: JanelaDeCartas[] = [];
  for (const parte of texto.split(",")) {
    const m = parte.trim().match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
    if (!m) throw erro(`"${parte.trim()}" não é HH:MM-HH:MM`);
    const [h1, m1, h2, m2] = [m[1], m[2], m[3], m[4]].map(Number) as [number, number, number, number];
    if (h1 > 23 || h2 > 23 || m1 > 59 || m2 > 59) throw erro(`"${parte.trim()}" tem hora inexistente`);
    const janela = { startMin: h1 * 60 + m1, endMin: h2 * 60 + m2 };
    if (janela.endMin - janela.startMin < 30) throw erro(`"${parte.trim()}" precisa de pelo menos 30 minutos`);
    if (janela.startMin < HORARIO_LIMITE.startMin || janela.endMin > HORARIO_LIMITE.endMin) {
      throw erro(
        `"${parte.trim()}" passa do teto fixo de ${hhmm(HORARIO_LIMITE.startMin)} a ${hhmm(HORARIO_LIMITE.endMin)} (horário de São Paulo)`,
      );
    }
    const anterior = janelas.at(-1);
    if (anterior && janela.startMin < anterior.endMin) throw erro("janelas fora de ordem ou sobrepostas");
    janelas.push(janela);
  }
  return janelas;
}

/**
 * Confere a configuração de horário do envio pela caixa contra o teto fixo de
 * 08:00 a 18:00 em São Paulo (M6). Lança com o que corrigir no `.env.local`.
 */
export function conferirTetoDeHorario(config: {
  window: SendWindow;
  janelas: readonly JanelaDeCartas[];
  utcOffset: string;
}): void {
  const teto = `${hhmm(HORARIO_LIMITE.startMin)} a ${hhmm(HORARIO_LIMITE.endMin)}`;
  if (config.utcOffset !== FUSO_DE_SAO_PAULO) {
    throw new Error(
      `OUTBOUND_UTC_OFFSET=${config.utcOffset}: o envio pela caixa só roda no fuso de São Paulo (${FUSO_DE_SAO_PAULO}), onde vale o teto fixo de ${teto}. Corrija o .env.local.`,
    );
  }
  if (config.window.startMin < HORARIO_LIMITE.startMin || config.window.endMin > HORARIO_LIMITE.endMin) {
    throw new Error(
      `OUTBOUND_SEND_WINDOW ${hhmm(config.window.startMin)} a ${hhmm(config.window.endMin)} passa do teto fixo de ${teto} (horário de São Paulo) para o envio pela caixa. Corrija o .env.local.`,
    );
  }
  for (const j of config.janelas) {
    if (j.startMin < HORARIO_LIMITE.startMin || j.endMin > HORARIO_LIMITE.endMin) {
      throw new Error(
        `Janela de cartas ${hhmm(j.startMin)} a ${hhmm(j.endMin)} passa do teto fixo de ${teto} (horário de São Paulo). Corrija OUTBOUND_CARTAS_JANELAS no .env.local.`,
      );
    }
  }
}

/** Fora de 08:00 a 18:00 em São Paulo (ou fora de dia útil lá)? Devolve o motivo. Vale com qualquer configuração. */
export function foraDoHorarioLimite(now: Date): string | undefined {
  const { minutesOfDay } = localParts(now, FUSO_DE_SAO_PAULO);
  if (minutesOfDay >= HORARIO_LIMITE.startMin && minutesOfDay < HORARIO_LIMITE.endMin) return undefined;
  return `fora do teto fixo de horário da caixa (${hhmm(HORARIO_LIMITE.startMin)} a ${hhmm(HORARIO_LIMITE.endMin)} em São Paulo): nada sai agora, seja qual for a configuração`;
}

/** Peso do dia: 0 fora de dia útil (fim de semana e feriado nacional). */
export function pesoDoDia(dateKey: string): number {
  if (!ehDiaUtil(dateKey)) return 0;
  const dia = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  if (dia === 1) return PESO_SEGUNDA;
  if (dia === 5) return PESO_SEXTA;
  return 1;
}

/**
 * Sexta só de manhã: a primeira janela que COMEÇA antes de 12:00. Antes valia "a primeira da lista": com
 * a janela da manhã desligada no console, a primeira era a da tarde, e a sexta enviava à tarde.
 */
export function janelasDeSexta(janelas: readonly JanelaDeCartas[]): JanelaDeCartas[] {
  return janelas.filter((j) => j.startMin < MEIO_DIA).slice(0, 1);
}

/**
 * Para as TELAS (ficha, prévia de ajuste, chat): as janelas e o teto do ambiente, ou o padrão quando o
 * valor do ambiente é inválido. Tela não pode cair por causa de variável mal escrita; quem recusa e diz
 * o erro é a CLI de envio (e a Central mostra o aviso).
 */
export function janelasDoAmbienteOuPadrao(raw: string | undefined): JanelaDeCartas[] {
  try {
    return janelasConfiguradas(raw);
  } catch {
    return JANELAS_PADRAO.map((j) => ({ ...j }));
  }
}

export function tetoDoAmbienteOuPadrao(raw: string | undefined): number {
  try {
    return tetoConfigurado(raw);
  } catch {
    return MAILBOX_CAP_PADRAO;
  }
}

/** As janelas que valem no dia: nenhuma fora de dia útil; na sexta, só a da manhã (`janelasDeSexta`). */
export function janelasDoDia(dateKey: string, janelas: readonly JanelaDeCartas[]): JanelaDeCartas[] {
  if (!ehDiaUtil(dateKey)) return [];
  const dia = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  return dia === 5 ? janelasDeSexta(janelas) : [...janelas];
}

/** Cota do dia: o teto da rampa vezes o peso do dia, arredondado para baixo. */
export function cotaDoDia(dateKey: string, tetoDaRampa: number): number {
  return Math.floor(Math.max(0, tetoDaRampa) * pesoDoDia(dateKey));
}

/** Reparte a cota entre `n` janelas; a sobra da divisão vai para as primeiras. */
export function cotasDasJanelas(cota: number, n: number): number[] {
  if (n <= 0) return [];
  const base = Math.floor(cota / n);
  return Array.from({ length: n }, (_, i) => base + (i < cota % n ? 1 : 0));
}

export interface JanelaDeHoje extends JanelaDeCartas {
  cota: number;
  /** Envios da caixa (que ocupam vaga) feitos hoje dentro desta janela. */
  usados: number;
}

export interface RitmoAgora {
  pesoDoDia: number;
  cotaDoDia: number;
  /** Envios da caixa hoje, dentro ou fora das janelas. */
  usadosHoje: number;
  janelas: JanelaDeHoje[];
  /** Índice da janela em que `now` está; ausente fora de todas. */
  janelaAtual?: number;
  /** Quanto ainda pode sair AGORA: cota da janela atual menos o usado, limitado pela cota do dia. */
  disponivel: number;
  /** Preenchido quando nada pode sair agora por causa do ritmo. */
  bloqueio?: string;
}

/** O ritmo de agora: em que janela estamos, a cota dela e quanto já saiu. Puro. */
export function ritmoAgora(
  sends: readonly SendRecord[],
  now: Date,
  utcOffset: string,
  tetoDaRampa: number,
  janelas: readonly JanelaDeCartas[] = JANELAS_PADRAO,
): RitmoAgora {
  const { date: hoje, minutesOfDay } = localParts(now, utcOffset);
  const peso = pesoDoDia(hoje);
  const cota = cotaDoDia(hoje, tetoDaRampa);
  const doDia = janelasDoDia(hoje, janelas);
  const cotas = cotasDasJanelas(cota, doDia.length);
  const minutosDeHoje: number[] = [];
  for (const s of sends) {
    const ref = quando(s);
    if (s.canal !== "mailbox" || !ocupaVaga(s) || ref === undefined) continue;
    const local = localParts(new Date(ref), utcOffset);
    if (local.date === hoje) minutosDeHoje.push(local.minutesOfDay);
  }
  const lista: JanelaDeHoje[] = doDia.map((j, i) => ({
    ...j,
    cota: cotas[i] ?? 0,
    usados: minutosDeHoje.filter((m) => m >= j.startMin && m < j.endMin).length,
  }));
  const usadosHoje = minutosDeHoje.length;
  const base = { pesoDoDia: peso, cotaDoDia: cota, usadosHoje, janelas: lista };
  const indice = lista.findIndex((j) => minutesOfDay >= j.startMin && minutesOfDay < j.endMin);
  const proxima = lista.find((j) => j.startMin > minutesOfDay);

  if (lista.length === 0)
    return { ...base, disponivel: 0, bloqueio: "fora de dia útil (cartas só de segunda a sexta)" };
  if (indice === -1) {
    const quadro = `janelas de cartas: ${descreverJanelas(lista)}`;
    const bloqueio = proxima
      ? `fora das janelas de cartas: a próxima abre às ${hhmm(proxima.startMin)} (${quadro})`
      : `janelas de cartas de hoje encerradas (${quadro}${lista.length < janelas.length ? "; sexta só de manhã" : ""})`;
    return { ...base, disponivel: 0, bloqueio };
  }
  const atual = lista[indice] as JanelaDeHoje;
  const disponivel = Math.max(0, Math.min(atual.cota - atual.usados, cota - usadosHoje));
  if (disponivel > 0) return { ...base, janelaAtual: indice, disponivel };
  const depois = proxima ? `; a próxima janela abre às ${hhmm(proxima.startMin)}` : "; amanhã tem mais";
  const bloqueio =
    cota - usadosHoje <= 0
      ? `cota de cartas do dia atingida (${usadosHoje}/${cota}, peso ${peso} sobre o teto ${tetoDaRampa})`
      : `cota desta janela atingida (${atual.usados}/${atual.cota}, ${hhmm(atual.startMin)} a ${hhmm(atual.endMin)})${depois}`;
  return { ...base, janelaAtual: indice, disponivel: 0, bloqueio };
}

/**
 * `--max auto`: a cota da janela atual dividida pelos gatilhos da janela, para
 * cima. Como a cota da janela é rígida no plano, o último gatilho só leva o que
 * sobrou. Fora de janela devolve 0 (o plano já bloqueia).
 */
export function maxDoGatilho(ritmo: RitmoAgora, gatilhosPorJanela = GATILHOS_POR_JANELA): number {
  if (ritmo.janelaAtual === undefined) return 0;
  const atual = ritmo.janelas[ritmo.janelaAtual];
  if (!atual) return 0;
  return Math.ceil(atual.cota / Math.max(1, gatilhosPorJanela));
}

/** Um disparo do agendamento do Mac: dia da semana do launchd (1 = segunda) e hora local. */
export interface GatilhoDoAgendamento {
  weekday: number;
  hour: number;
  minute: number;
}

/** Folga antes do fim de cada fatia: uma execução de 4 e-mails leva até 12 minutos. */
const FOLGA_DO_GATILHO_MIN = 15;

/**
 * Horários do LaunchAgent das cartas: cada janela de cada dia útil é cortada em
 * `porJanela` fatias iguais, e o gatilho cai num minuto sorteado dentro da fatia
 * (com folga no fim). Sexta só tem a janela da manhã. Os minutos mudam de um dia
 * da semana para outro. `sortear` devolve [0, 1).
 */
export function gatilhosDaSemana(
  janelas: readonly JanelaDeCartas[],
  sortear: () => number,
  porJanela = GATILHOS_POR_JANELA,
  /** Dias com envio (ajustes do MORK; 1 = segunda). Ausente = segunda a sexta. */
  dias: readonly number[] = [1, 2, 3, 4, 5],
): GatilhoDoAgendamento[] {
  const gatilhos: GatilhoDoAgendamento[] = [];
  for (let weekday = 1; weekday <= 5; weekday += 1) {
    if (!dias.includes(weekday)) continue;
    const doDia = weekday === 5 ? janelasDeSexta(janelas) : janelas;
    for (const j of doDia) {
      const fatia = Math.floor((j.endMin - j.startMin) / porJanela);
      for (let k = 0; k < porJanela; k += 1) {
        const inicio = j.startMin + k * fatia;
        const espaco = Math.max(1, fatia - FOLGA_DO_GATILHO_MIN);
        const s = Math.min(Math.max(sortear(), 0), 0.999_999);
        const minuto = inicio + Math.floor(s * espaco);
        gatilhos.push({ weekday, hour: Math.floor(minuto / 60), minute: minuto % 60 });
      }
    }
  }
  return gatilhos;
}

/** Valores de `OUTBOUND_CARTAS_ATIVO` que ligam o envio real. Qualquer outro (ou ausente) desliga. */
const ATIVO_SIM = new Set(["1", "sim", "true"]);

/** Trava extra do envio real (`enviar --confirm`): ausente = não envia, mesmo com a automação armada. */
export function envioDeCartasAtivo(raw: string | undefined): boolean {
  return ATIVO_SIM.has((raw ?? "").trim().toLowerCase());
}

/* ─── Plano ────────────────────────────────────────────────────────────────── */

export interface EntradaDoPlano {
  letters: readonly Letter[];
  contacts: readonly Contact[];
  sends: readonly SendRecord[];
  suppressions: readonly Suppression[];
  replies: readonly Reply[];
  /** Inscrições do motor antigo: contato da base antiga descansa até 01/06/2027 (descanso.ts). */
  enrollments: readonly Enrollment[];
  /**
   * Respostas, descadastros e bounces lidos da caixa pelo vigia (caixa-core).
   * Contato com resposta de gente ou bounce na caixa não recebe mais nenhum toque.
   */
  inbox?: readonly InboxItem[];
  state: OutboundState;
  now: Date;
  utcOffset: string;
  window: SendWindow;
  /** Saída de `tetoConfigurado`. */
  tetoConfigurado: number;
  /** Quantos itens o plano devolve no máximo (`--max`). */
  max?: number;
  /** Janelas de cartas do dia (`janelasConfiguradas`). Ausente = 09:00 a 11:30 e 14:00 a 16:30. */
  janelas?: readonly JanelaDeCartas[];
}

export interface ItemDoPlano {
  letterId: string;
  lote: string;
  contactId: string;
  toqueId: LetterToque["id"];
  /** 0 = primeiro toque. */
  toqueIndex: number;
  idempotencyKey: string;
  empresa: string;
}

export interface CartaPulada {
  letterId: string;
  contactId: string;
  toqueId?: string;
  motivo: string;
}

export interface CartaAguardando {
  letterId: string;
  contactId: string;
  toqueId: string;
  /** Primeiro dia (YYYY-MM-DD) em que o toque pode sair. */
  venceEm: string;
}

export interface PlanoDeCartas {
  /** O que esta execução enviaria, em ordem (até `max` e até o teto do dia). */
  itens: ItemDoPlano[];
  /** Tudo que está pronto para sair hoje, antes do limite por execução e do teto. */
  elegiveis: number;
  /** Follow-up cujo prazo em dias úteis ainda não venceu. */
  aguardando: CartaAguardando[];
  pulados: CartaPulada[];
  teto: TetoDoDia;
  /** Distribuição no dia: peso, cota do dia, janela atual e quanto ainda cabe nela. */
  ritmo: RitmoAgora;
  /** Preenchido quando NADA pode sair agora (breaker, pending, dia, janela, teto, ritmo). */
  bloqueio?: string;
}

/* ─── Trava de pausa do console (ficha do MORK) ──────────────────────────── */

export type PausaDasCartas = NonNullable<OutboundState["cartasPausadas"]>;

export const COMANDO_RETOMAR = "pnpm outbound:cartas retomar --confirm";

/** A trava do console está puxada? (`OutboundState.cartasPausadas`.) */
export function pausaDasCartas(state: Pick<OutboundState, "cartasPausadas">): PausaDasCartas | undefined {
  const p = state.cartasPausadas;
  return p && p.em ? p : undefined;
}

/** Puxa a trava. Idempotente: se já está pausado, mantém quem pausou primeiro. */
export function pausarCartas(state: OutboundState, quem: { por: string; motivo: string; agora: Date }): OutboundState {
  if (pausaDasCartas(state)) return state;
  const motivo = quem.motivo.trim() || "pausa pelo console";
  return { ...state, cartasPausadas: { em: quem.agora.toISOString(), por: quem.por, motivo } };
}

/** Solta a trava (só a CLI chama). */
export function retomarCartas(state: OutboundState): OutboundState {
  if (!pausaDasCartas(state)) return state;
  const resto = { ...state };
  delete resto.cartasPausadas;
  return resto;
}

/** Motivo legível da trava, como aparece no dry-run, no log e na execução. */
export function motivoDaPausa(state: Pick<OutboundState, "cartasPausadas">): string | undefined {
  const p = pausaDasCartas(state);
  if (!p) return undefined;
  return `envio de cartas pausado em ${p.em} por ${p.por} (${p.motivo}): nada sai até ${COMANDO_RETOMAR}`;
}

/** O canal da caixa está parado (`OutboundState.caixaPausadaAte` no futuro)? Devolve o motivo legível. */
export function caixaPausada(state: OutboundState, now: Date): string | undefined {
  const ate = state.caixaPausadaAte ? Date.parse(state.caixaPausadaAte) : NaN;
  if (Number.isNaN(ate) || ate <= now.getTime()) return undefined;
  return `caixa parada até ${state.caixaPausadaAte} (${state.caixaPausadaMotivo ?? "recusa do servidor"}): nada sai pela caixa antes disso`;
}

export interface BloqueioDoVigia {
  /** "atrasado": o vigia não lê a caixa há mais de `VIGIA_ATRASADO_MIN` (ou nunca leu); "aguardando": leu, mas não depois do último envio. */
  tipo: "atrasado" | "aguardando";
  motivo: string;
}

/**
 * O vigia da caixa está em dia para mais um envio (C3)? Vale para TODO envio pela
 * caixa (t1, follow-up e resposta ao lead): um descadastro ou bounce lido na caixa
 * muda quem pode receber, inclusive colega da mesma empresa. Bloqueia quando a
 * última leitura gravada no store (`CaixaEstado.ultimaLeituraEm`):
 * - não existe ou tem mais de `VIGIA_ATRASADO_MIN` minutos (Mac dormiu, vigia parado);
 * - é anterior ao último envio pela caixa mais `FOLGA_DO_VIGIA_MS` (o vigia ainda
 *   não viu o que chegou depois dele).
 * Puro: quem chama relê o estado DENTRO do lock.
 */
export function bloqueioDoVigia(
  caixa: CaixaEstado | undefined,
  sends: readonly SendRecord[],
  now: Date,
  /**
   * Contatos da mesma empresa do PRÓXIMO destinatário. Com ele, a espera "aguardando"
   * só considera envios a essa empresa: o que importa é o vigia ter lido uma eventual
   * resposta de quem vai receber (ou de um colega dele) antes do próximo toque. Sem
   * ele, vale o último envio da caixa inteira (mais conservador, e derrubava o ritmo
   * para 1 e-mail por gatilho, porque o vigia só grava a leitura a cada 30 minutos).
   */
  contatosDaEmpresaAlvo?: ReadonlySet<string>,
): BloqueioDoVigia | undefined {
  const lida = caixa?.ultimaLeituraEm ? Date.parse(caixa.ultimaLeituraEm) : NaN;
  if (Number.isNaN(lida)) {
    return {
      tipo: "atrasado",
      motivo:
        "o vigia da caixa nunca registrou leitura: nada sai pela caixa sem ele ler as respostas antes (pnpm outbound:caixa status)",
    };
  }
  const minutos = Math.floor((now.getTime() - lida) / 60_000);
  if (minutos > VIGIA_ATRASADO_MIN) {
    return {
      tipo: "atrasado",
      motivo: `o vigia da caixa não lê a caixa há ${minutos} minutos (limite ${VIGIA_ATRASADO_MIN}): nada sai antes de ele ler as respostas (o Mac dormiu? pnpm outbound:caixa status)`,
    };
  }
  let ultimo = 0;
  for (const s of sends) {
    const ref = quando(s);
    if (contatosDaEmpresaAlvo && !contatosDaEmpresaAlvo.has(s.contactId)) continue;
    if (s.canal === "mailbox" && ocupaVaga(s) && ref) ultimo = Math.max(ultimo, Date.parse(ref));
  }
  if (ultimo > 0 && lida < ultimo + FOLGA_DO_VIGIA_MS) {
    return {
      tipo: "aguardando",
      motivo: `o vigia ainda não leu a caixa ${FOLGA_DO_VIGIA_MS / 60_000} minutos depois do último envio (leitura às ${new Date(lida).toISOString()}, envio às ${new Date(ultimo).toISOString()}): o próximo fica para quando ele ler`,
    };
  }
  return undefined;
}

/** Idade máxima do batimento LOCAL do vigia para um toque seguinte sair (o vigia bate a cada 5 minutos). */
export const BATIMENTO_LOCAL_MAX_MS = 7 * 60_000;

/**
 * O vigia está VIVO e CONECTADO agora, nesta máquina? A leitura gravada no store (`bloqueioDoVigia`) só é
 * renovada a cada 30 minutos e vale por 45: com o vigia caído, um toque seguinte podia sair até 45 minutos
 * depois da última leitura, para alguém que já tinha respondido. O batimento local (`caixa-vigia.json`, na
 * mesma máquina, sem custo de banco) fecha essa janela: sem ele recente e com `conectado: true`, nenhum
 * toque seguinte (t2 a t4) sai. Puro.
 */
export function bloqueioDoBatimento(
  batimento: { conectado: boolean; batimentoEm: string } | null | undefined,
  now: Date,
): BloqueioDoVigia | undefined {
  if (!batimento) {
    return {
      tipo: "atrasado",
      motivo:
        "o vigia da caixa não está rodando nesta máquina (sem batimento local): nenhum toque seguinte sai sem ele lendo as respostas (pnpm outbound:caixa status)",
    };
  }
  const idade = now.getTime() - Date.parse(batimento.batimentoEm);
  if (Number.isNaN(idade) || idade > BATIMENTO_LOCAL_MAX_MS || idade < -BATIMENTO_LOCAL_MAX_MS) {
    const minutos = Number.isNaN(idade) ? "?" : String(Math.floor(Math.abs(idade) / 60_000));
    return {
      tipo: "atrasado",
      motivo: `o último batimento local do vigia tem ${minutos} minutos (limite ${BATIMENTO_LOCAL_MAX_MS / 60_000}): nenhum toque seguinte sai antes de ele voltar a ler a caixa (pnpm outbound:caixa status)`,
    };
  }
  if (!batimento.conectado) {
    return {
      tipo: "atrasado",
      motivo:
        "o vigia da caixa está sem conexão agora (tentando reconectar): nenhum toque seguinte sai até ele voltar a ler a caixa (pnpm outbound:caixa status)",
    };
  }
  return undefined;
}

/** Códigos de recusa de LOGIN (não dizem nada do toque): não contam para `MAX_RECUSAS_POR_TOQUE`. */
const RESPOSTAS_DE_LOGIN = /^SMTP (?:454|530|534|535)\b/;

/**
 * Registro `failed` gravado por recusa do servidor (código "SMTP 5xx/4xx ..."), que
 * não seja de login. Falha de conexão (nada chegou ao servidor) e a resolução
 * manual de um "pending" não contam.
 */
export function recusaDoServidor(s: SendRecord): boolean {
  return s.status === "failed" && /^SMTP [45]\d\d\b/.test(s.error ?? "") && !RESPOSTAS_DE_LOGIN.test(s.error ?? "");
}

/**
 * Teto, janelas e dias que o plano usa: os do .env.local com os ajustes do MORK
 * (console) por cima. Sem ajuste gravado, exatamente o de antes.
 */
export function ritmoDoEnvio(input: Pick<EntradaDoPlano, "state" | "tetoConfigurado" | "janelas">): {
  teto: number;
  janelas: readonly JanelaDeCartas[];
  dias: readonly number[];
} {
  const regras = regrasEfetivas(input.state.ajustes);
  return {
    teto: tetoEfetivo(input.tetoConfigurado, regras),
    janelas: janelasComAjustes(input.janelas ?? JANELAS_PADRAO, regras.envio),
    dias: regras.envio.dias,
  };
}

/** Dia da semana de uma data YYYY-MM-DD (1 = segunda ... 7 = domingo). */
function diaDaSemana(dateKey: string): number {
  const d = new Date(`${dateKey}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** Bloqueio que vale para o canal inteiro, na mesma ordem do motor. A automação armada é conferida na execução. */
function bloqueioGlobal(input: EntradaDoPlano, teto: TetoDoDia, ritmo: RitmoAgora): string | undefined {
  const { state, now, utcOffset, window } = input;
  if (state.breakerTrippedAt) {
    return `circuit breaker global disparado em ${state.breakerTrippedAt} (${state.breakerReason ?? "sem motivo registrado"}). Religar exige outbound:arm reset-breaker --confirm`;
  }
  // Trava puxada à mão no console (ficha do MORK): vem logo depois do breaker.
  const pausaManual = motivoDaPausa(state);
  if (pausaManual) return pausaManual;
  const pausa = caixaPausada(state, now);
  if (pausa) return pausa;
  const pendentes = input.sends.filter((s) => s.status === "pending");
  if (pendentes.length > 0) {
    const daCaixa = pendentes.filter((s) => s.canal === "mailbox").length;
    const doResend = pendentes.length - daCaixa;
    const como = [
      daCaixa > 0 ? `${daCaixa} da caixa própria (pnpm outbound:cartas pendentes)` : "",
      doResend > 0 ? `${doResend} do Resend (pnpm outbound:send --resolve-pending <failed|sent>)` : "",
    ]
      .filter(Boolean)
      .join(" e ");
    return `${pendentes.length} envio(s) "pending" de uma execução interrompida: ${como}. Nada sai até a resolução manual`;
  }
  const foraDoTeto = foraDoHorarioLimite(now);
  if (foraDoTeto) return foraDoTeto;
  const { date: hoje, minutesOfDay } = localParts(now, utcOffset);
  const feriado = feriadoNacional(hoje);
  if (feriado) return `feriado nacional: ${feriado} (envios só em dia útil)`;
  if (!ehDiaUtil(hoje)) return "fora de dia útil (envios só de segunda a sexta)";
  const dias = ritmoDoEnvio(input).dias;
  if (!dias.includes(diaDaSemana(hoje))) return "dia sem envio de cartas nos ajustes do MORK (console)";
  if (minutesOfDay < window.startMin) return "antes da janela de envio de hoje";
  if (minutesOfDay >= window.endMin) return "janela de envio encerrada por hoje";
  if (teto.disponivel === 0) return `teto diário da caixa atingido (${teto.usadosHoje}/${teto.teto})`;
  return ritmo.bloqueio;
}

/** Só para o plano conferir que a mensagem fecha. Nunca é enviado nem gravado. */
const MESSAGE_ID_DE_PLANO = "<plano@plano.invalid>";

interface Candidato {
  letter: Letter;
  contact: Contact;
  toque: LetterToque;
  toqueIndex: number;
  /** Data de referência para a fila: o toque anterior (follow-up) ou a criação da carta. */
  desde: string;
}

/**
 * Quem pode receber e-mail AGORA. Elegível = carta aprovada (ou já em curso), não
 * simulada, contato ativo e verificado, fora da supressão, sem resposta, sem
 * bounce, com o toque vencido. Follow-up tem prioridade sobre primeiro toque.
 */
export function planejarEnvioDeCartas(input: EntradaDoPlano): PlanoDeCartas {
  const { now, utcOffset } = input;
  const hoje = sendDateKey(now, utcOffset);
  // Ajustes do MORK no console (OutboundState.ajustes): teto = o menor entre o do
  // .env.local e o do console (a rampa vem depois); janelas do console, se houver.
  const ritmoDoConsole = ritmoDoEnvio(input);
  const teto = tetoDoDia(input.sends, now, utcOffset, ritmoDoConsole.teto);
  const ritmo = ritmoAgora(input.sends, now, utcOffset, teto.teto, ritmoDoConsole.janelas);
  const pulados: CartaPulada[] = [];
  const aguardando: CartaAguardando[] = [];

  const contatos = new Map(input.contacts.map((c) => [c.id, c]));
  // Supressão compara pela `chaveDeEmail` (gmail com ponto ou +algo é a mesma caixa); o envio usa o endereço como está.
  const suprimidos = new Set(input.suppressions.map((s) => chaveDeEmail(s.email)));
  // "ooo" (ausência automática) não é resposta de verdade: a sequência continua (PRD-EMAIL-OUTBOUND §14).
  const responderam = new Set(input.replies.filter((r) => r.classification !== "ooo").map((r) => r.contactId));
  // Resposta lida da caixa (vigia) vale como resposta registrada, mesmo antes de alguém classificar.
  const estadoCaixa = { inbox: input.inbox ?? [] };
  for (const c of input.contacts) if (contatoParado(c.id, estadoCaixa)) responderam.add(c.id);
  const daCaixa = input.sends.filter((s) => s.canal === "mailbox");
  const porCarta = new Map<string, SendRecord[]>();
  for (const s of daCaixa) {
    if (!s.letterId) continue;
    const lista = porCarta.get(s.letterId);
    if (lista) lista.push(s);
    else porCarta.set(s.letterId, [s]);
  }
  const emCurso = (letter: Letter) => (porCarta.get(letter.id) ?? []).some(ocupaVaga);

  // Um contato, uma carta: com duas liberadas, segue só a que já começou; se nenhuma começou, nenhuma sai.
  const liberadas = input.letters.filter((l) => l.status === "aprovada" || l.status === "enviada");
  // Base antiga descansa até 01/06/2027 (descanso.ts): nem carta aprovada nem follow-up saem para ela.
  const descanso = separarContatosEmDescanso(liberadas, { enrollments: input.enrollments, sends: input.sends }, now);
  pulados.push(...descanso.pulados);
  const porContato = new Map<string, Letter[]>();
  for (const l of descanso.seguem) {
    if (l.simulada === true) {
      pulados.push({ letterId: l.id, contactId: l.contactId, motivo: "carta simulada (calibragem): nunca é enviada" });
      continue;
    }
    const lista = porContato.get(l.contactId);
    if (lista) lista.push(l);
    else porContato.set(l.contactId, [l]);
  }

  const candidatos: Candidato[] = [];
  for (const [contactId, cartas] of porContato) {
    let letter = cartas[0] as Letter;
    if (cartas.length > 1) {
      const comecadas = cartas.filter(emCurso);
      const motivo =
        comecadas.length === 1
          ? "o contato já recebe outra carta"
          : `${cartas.length} cartas liberadas para o mesmo contato: deixe uma só (o envio não escolhe)`;
      for (const outra of cartas) {
        if (comecadas.length === 1 && outra === comecadas[0]) continue;
        pulados.push({ letterId: outra.id, contactId, motivo });
      }
      if (comecadas.length !== 1) continue;
      letter = comecadas[0] as Letter;
    }
    const pular = (motivo: string, toqueId?: string) =>
      pulados.push({ letterId: letter.id, contactId, toqueId, motivo });

    const envios = porCarta.get(letter.id) ?? [];
    if (envios.some((s) => s.status === "bounced" || s.status === "complained")) {
      pular("bounce ou reclamação em toque anterior: sequência encerrada");
      continue;
    }
    const efetivo = (toqueId: string) =>
      envios.find((s) => s.idempotencyKey === chaveDoToque(letter.id, toqueId) && ocupaVaga(s));
    const toqueIndex = letter.toques.findIndex((t) => efetivo(t.id) === undefined);
    if (toqueIndex === -1) continue; // sequência concluída (ou carta sem toques): nada a fazer
    const toque = letter.toques[toqueIndex] as LetterToque;
    let desde = letter.createdAt;
    const recusas = envios.filter(
      (s) => s.idempotencyKey === chaveDoToque(letter.id, toque.id) && recusaDoServidor(s),
    ).length;
    if (recusas >= MAX_RECUSAS_POR_TOQUE) {
      pular(
        `o servidor recusou este toque ${recusas} vezes: a carta saiu do plano (confira o endereço e o texto antes de liberar de novo)`,
        toque.id,
      );
      continue;
    }

    if (toqueIndex === 0) {
      if (!cartaEnviavel(letter)) {
        pular(
          'carta marcada como "enviada" sem registro de envio do primeiro toque: conferir antes de reenviar',
          toque.id,
        );
        continue;
      }
    } else {
      const primeiro = efetivo((letter.toques[0] as LetterToque).id);
      const anterior = efetivo((letter.toques[toqueIndex - 1] as LetterToque).id);
      if (!anterior || !anterior.sentAt || (anterior.status !== "sent" && anterior.status !== "delivered")) {
        pular("o toque anterior ainda não foi confirmado como enviado", toque.id);
        continue;
      }
      if (!primeiro?.messageId) {
        pular("o primeiro toque não tem Message-ID gravado: o follow-up não entraria na mesma conversa", toque.id);
        continue;
      }
      // Follow-up nunca sai no mesmo dia do toque anterior, mesmo com offset zero na carta.
      const venceEm = somarDiasUteis(sendDateKey(new Date(anterior.sentAt), utcOffset), Math.max(1, toque.offsetDays));
      if (hoje < venceEm) {
        aguardando.push({ letterId: letter.id, contactId, toqueId: toque.id, venceEm });
        continue;
      }
      desde = anterior.sentAt;
    }

    const contact = contatos.get(contactId);
    if (!contact) {
      pular("contato não está mais na base", toque.id);
      continue;
    }
    if (contact.status !== "active") {
      pular(`contato ${contact.status}${contact.excludedReason ? ` (${contact.excludedReason})` : ""}`, toque.id);
      continue;
    }
    if (contact.verification !== "ok") {
      pular(
        `verificação "${contact.verification}": só e-mail verificado recebe carta (pnpm outbound:verify)`,
        toque.id,
      );
      continue;
    }
    if (suprimidos.has(chaveDeEmail(contact.email))) {
      pular("e-mail na lista de supressão", toque.id);
      continue;
    }
    if (responderam.has(contactId)) {
      pular("o contato já respondeu: a sequência não continua", toque.id);
      continue;
    }
    const assunto = toqueIndex === 0 ? toque.assunto : `Re: ${(letter.toques[0] as LetterToque).assunto}`;
    const erros = lintErrors(lintEmail(assunto, toque.corpo));
    if (erros.length > 0) {
      pular(`lint do texto: ${erros.map((e) => `${e.rule} (${e.detail})`).join("; ")}`, toque.id);
      continue;
    }
    try {
      // O mesmo construtor do envio: o que não fecha aqui não chegaria a sair, e não pode travar a fila.
      mensagemDoToque({ letter, toqueIndex, contact, messageId: MESSAGE_ID_DE_PLANO, enviosDaCarta: envios });
    } catch (err) {
      pular(err instanceof Error ? err.message : String(err), toque.id);
      continue;
    }
    candidatos.push({ letter, contact, toque, toqueIndex, desde });
  }

  // Follow-up antes de primeiro toque (conversa aberta não envelhece); depois, o mais antigo na frente.
  candidatos.sort(
    (a, b) => b.toqueIndex - a.toqueIndex || a.desde.localeCompare(b.desde) || a.letter.id.localeCompare(b.letter.id),
  );

  // Um contato por empresa por dia, e colegas só com DIAS_UTEIS_ENTRE_COLEGAS dias úteis de distância.
  // Conta o que já saiu pela caixa (em qualquer dia) e o que este plano escolhe.
  const jaHoje = new Set<string>();
  /** Por empresa: o último dia local em que cada contato dela recebeu e-mail pela caixa. */
  const ultimoPorEmpresa = new Map<string, Map<string, string>>();
  const registrar = (empresa: string, contactId: string, dia: string) => {
    const porContato = ultimoPorEmpresa.get(empresa) ?? new Map<string, string>();
    const antes = porContato.get(contactId);
    if (antes === undefined || dia > antes) porContato.set(contactId, dia);
    ultimoPorEmpresa.set(empresa, porContato);
  };
  for (const s of daCaixa) {
    const ref = quando(s);
    if (!ocupaVaga(s) || ref === undefined) continue;
    const dia = sendDateKey(new Date(ref), utcOffset);
    if (dia === hoje) jaHoje.add(s.contactId);
    const contact = contatos.get(s.contactId);
    if (contact) registrar(chaveDaEmpresa(contact), s.contactId, dia);
  }
  const prontos: ItemDoPlano[] = [];
  for (const c of candidatos) {
    const base = { letterId: c.letter.id, contactId: c.contact.id, toqueId: c.toque.id };
    if (jaHoje.has(c.contact.id)) {
      pulados.push({ ...base, motivo: "o contato já recebeu e-mail hoje" });
      continue;
    }
    const empresa = chaveDaEmpresa(c.contact);
    let ultimoColega: string | undefined;
    for (const [outro, dia] of ultimoPorEmpresa.get(empresa) ?? []) {
      if (outro !== c.contact.id && (ultimoColega === undefined || dia > ultimoColega)) ultimoColega = dia;
    }
    if (ultimoColega === hoje) {
      pulados.push({
        ...base,
        motivo: `a empresa já tem ${MAX_CONTATOS_POR_EMPRESA_DIA} contato hoje (colegas só com ${DIAS_UTEIS_ENTRE_COLEGAS} dias úteis de distância)`,
      });
      continue;
    }
    if (ultimoColega !== undefined && hoje < somarDiasUteis(ultimoColega, DIAS_UTEIS_ENTRE_COLEGAS)) {
      pulados.push({
        ...base,
        motivo: `um colega da mesma empresa recebeu e-mail há menos de ${DIAS_UTEIS_ENTRE_COLEGAS} dias úteis (fica para depois)`,
      });
      continue;
    }
    registrar(empresa, c.contact.id, hoje);
    prontos.push({
      ...base,
      lote: c.letter.lote,
      toqueIndex: c.toqueIndex,
      idempotencyKey: chaveDoToque(c.letter.id, c.toque.id),
      empresa,
    });
  }

  const bloqueio = bloqueioGlobal(input, teto, ritmo);
  const limite = Math.min(teto.disponivel, ritmo.disponivel, Math.max(0, input.max ?? MAX_POR_EXECUCAO_PADRAO));
  return {
    itens: bloqueio ? [] : prontos.slice(0, limite),
    elegiveis: prontos.length,
    aguardando,
    pulados,
    teto,
    ritmo,
    bloqueio,
  };
}

/* ─── Mensagem de um toque ─────────────────────────────────────────────────── */

/**
 * A mensagem de um toque. O primeiro abre a conversa; os seguintes entram NELA:
 * assunto "Re: <assunto do primeiro>", `In-Reply-To` no primeiro toque e
 * `References` com o primeiro e os follow-ups já enviados.
 */
export function mensagemDoToque(input: {
  letter: Letter;
  toqueIndex: number;
  contact: Contact;
  messageId: string;
  /** Envios da caixa já feitos para esta carta (de onde saem os Message-ID da conversa). */
  enviosDaCarta: readonly SendRecord[];
}): MailMessage {
  const { letter, toqueIndex } = input;
  const toque = letter.toques[toqueIndex];
  const primeiroToque = letter.toques[0];
  if (!toque || !primeiroToque) throw new Error(`A carta ${letter.id.slice(0, 8)} não tem o toque pedido.`);
  if (toqueIndex === 0) {
    return mensagemPessoal({
      para: input.contact.email,
      assunto: toque.assunto,
      corpo: toque.corpo,
      messageId: input.messageId,
    });
  }
  const idDe = (toqueId: string) =>
    input.enviosDaCarta.find((s) => s.idempotencyKey === chaveDoToque(letter.id, toqueId) && ocupaVaga(s))?.messageId;
  const doPrimeiro = idDe(primeiroToque.id);
  if (!doPrimeiro) {
    throw new Error(
      `A carta ${letter.id.slice(0, 8)} não tem o Message-ID do primeiro toque: o follow-up não sai solto.`,
    );
  }
  const seguintes = letter.toques
    .slice(1, toqueIndex)
    .map((t) => idDe(t.id))
    .filter((id): id is string => Boolean(id));
  return mensagemPessoal({
    para: input.contact.email,
    assunto: toque.assunto,
    corpo: toque.corpo,
    messageId: input.messageId,
    conversa: {
      assuntoDoPrimeiroToque: primeiroToque.assunto,
      messageIdDoPrimeiroToque: doPrimeiro,
      messageIdsSeguintes: seguintes,
    },
  });
}

/* ─── Execução (gotejamento) ───────────────────────────────────────────────── */

/** Intervalo até o próximo e-mail: aleatório entre 90 e 240 segundos. `sorteio` em [0, 1). */
export function intervaloDoGotejamento(sorteio: number): number {
  const s = Math.min(Math.max(sorteio, 0), 1);
  return Math.round(INTERVALO_MIN_MS + s * (INTERVALO_MAX_MS - INTERVALO_MIN_MS));
}

/** Dentro da janela geral E da MESMA janela de cartas em que o e-mail anterior saiu. */
function dentroDaJanela(
  anterior: Date,
  proximo: Date,
  utcOffset: string,
  window: SendWindow,
  janelas: readonly JanelaDeCartas[],
): boolean {
  const { date, minutesOfDay } = localParts(proximo, utcOffset);
  if (!ehDiaUtil(date) || minutesOfDay < window.startMin || minutesOfDay >= window.endMin) return false;
  const antes = localParts(anterior, utcOffset);
  if (antes.date !== date) return false;
  const daJanela = janelasDoDia(date, janelas).find(
    (j) => antes.minutesOfDay >= j.startMin && antes.minutesOfDay < j.endMin,
  );
  return daJanela !== undefined && minutesOfDay < daJanela.endMin;
}

export interface DepsDoEnvio {
  store: OutboundStore;
  canal: MailChannel;
  remetente: Remetente;
  utcOffset: string;
  window: SendWindow;
  tetoConfigurado: number;
  /** `--max`: quantos e-mails esta execução envia no máximo. */
  max: number;
  /** Janelas de cartas (`janelasConfiguradas`). Ausente = 09:00 a 11:30 e 14:00 a 16:30. */
  janelas?: readonly JanelaDeCartas[];
  agora: () => Date;
  /** Número em [0, 1) para o intervalo do gotejamento. */
  sortear: () => number;
  esperar: (ms: number) => Promise<void>;
  /** Seção crítica: `runExclusive` na CLI. UM e-mail por seção; a espera entre e-mails fica FORA do lock. */
  exclusivo: <T>(fn: () => Promise<T>) => Promise<T>;
  /** `OUTBOUND_CARTAS_ATIVO`, relido DENTRO do lock a cada e-mail (`travaDoEnvLocal` em produção). */
  travaAtiva: () => boolean;
  /**
   * Batimento LOCAL do vigia (`lerBatimento` na CLI), relido a cada e-mail: exigido para todo toque
   * seguinte (`bloqueioDoBatimento`). Ausente só em teste, onde não há vigia; a CLI sempre passa.
   */
  batimentoDoVigia?: () => Promise<{ conectado: boolean; batimentoEm: string } | null>;
  novoId?: () => string;
  /** Aviso de progresso para a CLI (sem PII). */
  aoAvancar?: (linha: string) => void;
}

export type MotivoDaParada =
  /** Enviou `max` e-mails. */
  | "limite"
  /** Não sobrou carta elegível. */
  | "sem-elegivel"
  | "desarmada"
  /** `OUTBOUND_CARTAS_ATIVO` desligado no meio da execução. */
  | "desligada"
  /** O vigia da caixa não lê há mais de 45 minutos (ou nunca leu): nada sai. */
  | "vigia-atrasado"
  /** O vigia está vivo, mas ainda não leu a caixa depois do último envio: fica para o próximo gatilho. */
  | "aguardando-vigia"
  /** Breaker, pending, dia, janela ou teto (o detalhe diz qual). */
  | "bloqueio"
  /** O próximo e-mail cairia fora da janela. */
  | "janela"
  /** Outra execução está enviando agora. */
  | "ritmo"
  | "erro-auth"
  /** O servidor recusou ou não deu para conectar: registro `failed`, nada saiu. */
  | "erro-envio"
  /** A conexão caiu no meio: o registro fica `pending` e bloqueia até resolução manual. */
  | "incerto";

export interface EnvioFeito {
  sendId: string;
  letterId: string;
  contactId: string;
  toqueId: string;
  messageId: string;
}

export interface ResultadoDoEnvio {
  enviados: EnvioFeito[];
  parada: { motivo: MotivoDaParada; detalhe: string };
}

type Passo =
  | { tipo: "enviado"; envio: EnvioFeito; /** Quantas ainda podem sair hoje depois desta. */ restantes: number }
  | { tipo: "esperar"; ms: number }
  | { tipo: "parar"; motivo: MotivoDaParada; detalhe: string };

/* ─── Desfecho de um envio pela caixa (reaproveitado pela resposta ao lead, resposta.ts) ─── */

/** O erro do canal como `MailChannelError`. Qualquer outro erro é incerto: pode ter saído. */
export function comoErroDoCanal(err: unknown): MailChannelError {
  return err instanceof MailChannelError
    ? err
    : new MailChannelError(
        "incerto",
        "erro inesperado",
        "Erro inesperado no envio. Não dá para saber se a mensagem saiu.",
      );
}

export type DesfechoDoEnvio = { ok: true } | { ok: false; erro: MailChannelError };

/**
 * Outro registro, que não `proprio`, ocupa a mesma `idempotencyKey`? (I5) Acontece
 * quando o lock expirou no meio de uma seção lenta e outro processo entrou: a
 * gravação de quem perdeu o lock é recusada em vez de passar por cima.
 */
export function conflitoDeIdempotencia(sends: readonly SendRecord[], proprio: SendRecord): SendRecord | undefined {
  return sends.find((s) => s.id !== proprio.id && s.idempotencyKey === proprio.idempotencyKey && ocupaVaga(s));
}

/** Motivo gravado no registro quando o desfecho foi recusado por conflito de idempotência. */
export const ERRO_DE_CONFLITO = "conflito de idempotencia: outro registro ocupa este toque; conferir na pasta Enviados";

/**
 * Fecha um envio que já está gravado como "pending" (write-ahead): sucesso vira
 * "sent" com o evento "sent"; recusa ou falha de conexão vira "failed" com o evento
 * "failed" (nada saiu); erro "incerto" NÃO mexe em nada: o "pending" fica e bloqueia
 * novos envios até a conferência na pasta Enviados (`pnpm outbound:cartas pendentes`).
 *
 * Gravação CONDICIONAL (I5): relê `sends` e grava SÓ este registro (`upsertSend`),
 * nunca a coleção inteira a partir de uma foto antiga. Se outro registro já ocupa a
 * mesma chave, o desfecho é recusado: este fica (ou volta a ficar) "pending", com o
 * motivo, e bloqueia tudo até a conferência humana. Devolve o status final.
 */
export async function gravarDesfechoDoEnvio(
  store: OutboundStore,
  registro: SendRecord,
  desfecho: DesfechoDoEnvio,
  agora: Date,
): Promise<"sent" | "failed" | "pending"> {
  if (!desfecho.ok && desfecho.erro.tipo === "incerto") return "pending";
  const atuais = await store.sends();
  if (conflitoDeIdempotencia(atuais, registro)) {
    registro.status = "pending";
    registro.error = ERRO_DE_CONFLITO;
    await store.upsertSend(registro);
    return "pending";
  }
  const quando = agora.toISOString();
  if (desfecho.ok) {
    registro.status = "sent";
    registro.sentAt = quando;
  } else {
    registro.status = "failed";
    registro.error = desfecho.erro.codigo;
  }
  await store.upsertSend(registro);
  await store.appendEvent({
    sendId: registro.id,
    campaignSlug: registro.campaignSlug,
    type: desfecho.ok ? "sent" : "failed",
    sourceKey: desfecho.ok ? `mailbox:${registro.id}` : `mailbox:${registro.id}:failed`,
    occurredAt: quando,
  });
  return registro.status;
}

/**
 * Reação à recusa do servidor (I3, a mesma da resposta ao lead): 5.1.x suprime o
 * contato como `hard_bounce`; 5.4.5 e 4.x param a caixa até a meia-noite seguinte
 * (`OutboundState.caixaPausadaAte`). Devolve a frase da consequência ("" se nada).
 */
export async function reagirARecusa(
  store: OutboundStore,
  erro: MailChannelError,
  contactId: string,
  agora: Date,
  utcOffset: string,
  origem: string,
): Promise<string> {
  const reacao = reacaoARecusa(erro, agora, utcOffset);
  if (reacao.tipo === "suprimir") {
    const contacts = await store.contacts();
    const contato = contacts.find((c) => c.id === contactId);
    if (contato) {
      await store.suppress({ email: normalizeEmail(contato.email), reason: "hard_bounce", origin: origem });
      if (contato.status !== "suppressed") {
        contato.status = "suppressed";
        await store.saveContacts(contacts);
      }
    }
    return " O endereço não existe: contato suprimido (hard_bounce).";
  }
  if (reacao.tipo === "pausar") {
    const state = await store.state();
    await store.saveState({ ...state, caixaPausadaAte: reacao.ate, caixaPausadaMotivo: reacao.motivo });
    return ` A caixa ficou parada até ${reacao.ate}: nada sai por ela antes disso.`;
  }
  return "";
}

/** UM e-mail, do plano ao registro final, dentro do lock. */
async function enviarProximo(deps: DepsDoEnvio): Promise<Passo> {
  const { store } = deps;
  const now = deps.agora();
  // I2: a trava é relida AQUI, a cada e-mail (desligar no .env.local vale para o próximo).
  if (!deps.travaAtiva()) {
    return {
      tipo: "parar",
      motivo: "desligada",
      detalhe: "OUTBOUND_CARTAS_ATIVO foi desligado no .env.local: nada mais sai nesta execução",
    };
  }
  const state = await store.state();
  if (!state.armed) {
    return { tipo: "parar", motivo: "desarmada", detalhe: "automação desarmada (pnpm outbound:arm arm --confirm)" };
  }
  const [letters, contacts, sends, suppressions, replies, inbox, enrollments, caixa] = await Promise.all([
    store.letters(),
    store.contacts(),
    store.sends(),
    store.suppressions(),
    store.replies(),
    store.inbox(),
    store.enrollments(),
    store.caixaEstado(),
  ]);
  const plano = planejarEnvioDeCartas({
    letters,
    contacts,
    sends,
    suppressions,
    replies,
    inbox,
    enrollments,
    state,
    now,
    utcOffset: deps.utcOffset,
    window: deps.window,
    tetoConfigurado: deps.tetoConfigurado,
    max: 1,
    janelas: deps.janelas,
  });
  if (plano.bloqueio) return { tipo: "parar", motivo: "bloqueio", detalhe: plano.bloqueio };
  const item = plano.itens[0];
  if (!item) return { tipo: "parar", motivo: "sem-elegivel", detalhe: "nenhuma carta elegível agora" };

  // C3: o vigia tem de ter lido a caixa depois do último envio (vale para todo toque, t1 incluído).
  const alvo = contacts.find((c) => c.id === item.contactId);
  const vigia = bloqueioDoVigia(caixa[0], sends, now, alvo ? contatosDaMesmaEmpresa(alvo, contacts) : undefined);
  if (vigia) {
    return {
      tipo: "parar",
      motivo: vigia.tipo === "atrasado" ? "vigia-atrasado" : "aguardando-vigia",
      detalhe: vigia.motivo,
    };
  }
  // Toque seguinte: além da leitura gravada no store, o vigia tem de estar vivo e conectado AGORA.
  if (item.toqueIndex > 0 && deps.batimentoDoVigia) {
    const parado = bloqueioDoBatimento(await deps.batimentoDoVigia(), now);
    if (parado) return { tipo: "parar", motivo: "vigia-atrasado", detalhe: parado.motivo };
  }

  // Ritmo entre PROCESSOS: se outra execução enviou há menos de 90 s, esta espera a vez.
  // (Com a folga do vigia de 2 minutos isto quase nunca dispara; fica como segunda trava.)
  let ultimo = 0;
  for (const s of sends) {
    const ref = quando(s);
    if (s.canal === "mailbox" && ocupaVaga(s) && ref) ultimo = Math.max(ultimo, Date.parse(ref));
  }
  const desdeOUltimo = now.getTime() - ultimo;
  if (ultimo > 0 && desdeOUltimo < INTERVALO_MIN_MS) {
    return { tipo: "esperar", ms: Math.min(INTERVALO_MIN_MS, INTERVALO_MIN_MS - desdeOUltimo) };
  }

  const letter = letters.find((l) => l.id === item.letterId);
  const contact = contacts.find((c) => c.id === item.contactId);
  if (!letter || !contact) {
    return {
      tipo: "parar",
      motivo: "erro-envio",
      detalhe: "plano inconsistente (carta ou contato sumiu): rode de novo",
    };
  }
  // Montar ANTES de gravar: se a mensagem não fecha, nada foi escrito e parar é seguro.
  let messageId: string;
  let msg: MailMessage;
  try {
    messageId = novoMessageId(deps.remetente.endereco);
    msg = mensagemDoToque({
      letter,
      toqueIndex: item.toqueIndex,
      contact,
      messageId,
      enviosDaCarta: sends.filter((s) => s.letterId === letter.id),
    });
  } catch (err) {
    return { tipo: "parar", motivo: "erro-envio", detalhe: err instanceof Error ? err.message : String(err) };
  }

  // 1. WRITE-AHEAD: o registro "pending" (já com o Message-ID) existe ANTES de o SMTP ser chamado.
  const slug = slugDoLote(letter.lote);
  const registro: SendRecord = {
    id: (deps.novoId ?? randomUUID)(),
    enrollmentId: `carta:${letter.id}`,
    contactId: contact.id,
    campaignSlug: slug,
    stepId: item.toqueId,
    idempotencyKey: item.idempotencyKey,
    scheduledAt: now.toISOString(),
    status: "pending",
    canal: "mailbox",
    messageId,
    letterId: letter.id,
  };
  // I5: gravação condicional. Relê `sends` logo antes de gravar e grava SÓ o registro novo.
  const atuais = await store.sends();
  if (conflitoDeIdempotencia(atuais, registro) || atuais.some((s) => s.status === "pending")) {
    return {
      tipo: "parar",
      motivo: "bloqueio",
      detalhe:
        "outro processo gravou um envio enquanto este planejava (lock expirado?): nada foi gravado nem enviado; rode de novo",
    };
  }
  await store.upsertSend(registro);
  const rotulo = `${item.toqueId} do lote ${letter.lote} (contato ${contact.id.slice(0, 8)})`;
  const refs = { contactId: contact.id, campaignSlug: slug };

  // 2. Envio.
  try {
    await deps.canal.send(msg);
  } catch (err) {
    const erro = comoErroDoCanal(err);
    if (erro.tipo === "incerto") {
      // Não dá para saber se saiu: o "pending" fica e bloqueia novos envios (regra da casa).
      await logAgentActivity(store, {
        actor: "mork",
        kind: "observacao",
        summary: `Envio incerto pela caixa própria: ${rotulo}, ${erro.codigo}. O registro ficou pending e bloqueia novos envios até a conferência na pasta Enviados.`,
        refs,
      });
      return { tipo: "parar", motivo: "incerto", detalhe: erro.message };
    }
    const status = await gravarDesfechoDoEnvio(store, registro, { ok: false, erro }, deps.agora());
    if (status === "pending") return pararPorConflito(store, rotulo, refs);
    const consequencia = await reagirARecusa(store, erro, contact.id, deps.agora(), deps.utcOffset, "cartas");
    await logAgentActivity(store, {
      actor: "mork",
      kind: "observacao",
      summary: `Envio pela caixa própria falhou e a execução parou: ${rotulo}, ${erro.codigo}. Nada saiu.${consequencia}`,
      refs,
    });
    return {
      tipo: "parar",
      motivo: erro.tipo === "auth" ? "erro-auth" : "erro-envio",
      detalhe: `${erro.message}${consequencia}`,
    };
  }

  // 3. Sucesso: pending vira sent, a carta vira "enviada" no primeiro toque.
  const status = await gravarDesfechoDoEnvio(store, registro, { ok: true }, deps.agora());
  if (status === "pending") return pararPorConflito(store, rotulo, refs);
  // Toque enviado = carta "enviada" (no follow-up isto só conserta um estado que ficou para trás).
  // Relida agora: a foto do começo da seção pode estar velha.
  if (letter.status !== "enviada") {
    const atuaisCartas = await store.letters();
    await store.saveLetters(
      atuaisCartas.map((l) =>
        l.id === letter.id && l.status !== "enviada" ? { ...l, status: "enviada" as const } : l,
      ),
    );
  }
  await logAgentActivity(store, {
    actor: "mork",
    kind: "observacao",
    summary: `Carta enviada pela caixa própria: ${rotulo}.`,
    refs,
  });
  return {
    tipo: "enviado",
    envio: { sendId: registro.id, letterId: letter.id, contactId: contact.id, toqueId: item.toqueId, messageId },
    restantes: Math.min(plano.elegiveis, plano.teto.disponivel, plano.ritmo.disponivel) - 1,
  };
}

async function pararPorConflito(
  store: OutboundStore,
  rotulo: string,
  refs: { contactId: string; campaignSlug: string },
): Promise<Passo> {
  await logAgentActivity(store, {
    actor: "mork",
    kind: "observacao",
    summary: `Conflito de idempotência no envio pela caixa própria: ${rotulo}. Outro registro ocupa o mesmo toque; este ficou pending e bloqueia novos envios até a conferência na pasta Enviados.`,
    refs,
  });
  return {
    tipo: "parar",
    motivo: "incerto",
    detalhe:
      "outro processo gravou o mesmo toque durante o envio (lock expirado?): o registro ficou pending; confira a pasta Enviados e resolva com pnpm outbound:cartas pendentes",
  };
}

/** Quantas vezes esta execução cede a vez a outra que está enviando, antes de desistir. */
const MAX_ESPERAS_POR_RITMO = 3;

/**
 * Envia até `max` cartas, uma de cada vez. Entre um e-mail e outro espera um
 * intervalo aleatório de 90 a 240 segundos (a caixa não agenda no futuro, e uma
 * pessoa não manda 20 e-mails no mesmo minuto). A cada e-mail o plano é refeito
 * dentro do lock: resposta, supressão, breaker ou desarme que cheguem no meio da
 * execução valem para o e-mail seguinte. Qualquer erro PÁRA a execução.
 */
export async function executarEnvioDeCartas(deps: DepsDoEnvio): Promise<ResultadoDoEnvio> {
  const enviados: EnvioFeito[] = [];
  const parar = (motivo: MotivoDaParada, detalhe: string): ResultadoDoEnvio => ({
    enviados,
    parada: { motivo, detalhe },
  });

  // M6: configuração de horário fora do teto fixo (08:00 a 18:00 em São Paulo) é erro, antes de tudo.
  conferirTetoDeHorario({ window: deps.window, janelas: deps.janelas ?? JANELAS_PADRAO, utcOffset: deps.utcOffset });

  // O login é conferido ANTES de qualquer gravação: senha errada não deixa rastro no store.
  try {
    await deps.canal.verify();
  } catch (err) {
    if (err instanceof MailChannelError && err.tipo === "auth") return parar("erro-auth", err.message);
    return parar("erro-envio", err instanceof Error ? err.message : "Não deu para abrir a conexão com a caixa.");
  }

  let esperas = 0;
  while (enviados.length < deps.max) {
    const passo = await deps.exclusivo(() => enviarProximo(deps));
    if (passo.tipo === "parar") return parar(passo.motivo, passo.detalhe);
    if (passo.tipo === "esperar") {
      esperas += 1;
      if (esperas > MAX_ESPERAS_POR_RITMO) {
        return parar("ritmo", "outra execução está enviando pela caixa agora: esta não disputa o ritmo com ela");
      }
      await deps.esperar(passo.ms);
      continue;
    }
    enviados.push(passo.envio);
    deps.aoAvancar?.(`enviado ${passo.envio.toqueId} (contato ${passo.envio.contactId.slice(0, 8)})`);
    if (enviados.length >= deps.max) break;
    // Fila vazia ou teto do dia gasto: não há por que esperar minutos para descobrir isso.
    if (passo.restantes <= 0) return parar("sem-elegivel", "nenhuma outra carta pode sair agora");

    const intervalo = intervaloDoGotejamento(deps.sortear());
    const agora = deps.agora();
    const proximo = new Date(agora.getTime() + intervalo);
    if (!dentroDaJanela(agora, proximo, deps.utcOffset, deps.window, deps.janelas ?? JANELAS_PADRAO)) {
      return parar("janela", "o próximo e-mail cairia fora da janela de envio: o resto fica para a próxima execução");
    }
    deps.aoAvancar?.(`próximo em ${Math.round(intervalo / 1000)} s`);
    await deps.esperar(intervalo);
  }
  return parar("limite", `limite de ${deps.max} e-mail(s) por execução`);
}

/* ─── Pendências ───────────────────────────────────────────────────────────── */

export interface ResolucaoDePendentes {
  sends: SendRecord[];
  letters: Letter[];
  resolvidos: SendRecord[];
}

/**
 * Resolve os "pending" da CAIXA PRÓPRIA depois da conferência humana na pasta
 * Enviados (os do Resend continuam com `outbound:send --resolve-pending`).
 * - "sent": a mensagem ESTÁ em Enviados. O registro vira `sent` (o Message-ID já
 *   estava gravado) e a carta vira `enviada` se era o primeiro toque.
 * - "failed": a mensagem NÃO está em Enviados. O registro vira `failed` e o toque
 *   volta a ser elegível.
 */
export function resolverPendentesDaCaixa(
  sends: readonly SendRecord[],
  letters: readonly Letter[],
  modo: "sent" | "failed",
): ResolucaoDePendentes {
  const resolvidos: SendRecord[] = [];
  const primeirosToques = new Set<string>();
  const novos = sends.map((s) => {
    if (s.status !== "pending" || s.canal !== "mailbox") return s;
    const resolvido: SendRecord =
      modo === "sent"
        ? {
            ...s,
            status: "sent",
            sentAt: s.sentAt ?? s.scheduledAt,
            error: "resolvido manualmente: conferido na pasta Enviados",
          }
        : { ...s, status: "failed", error: "resolvido manualmente: não saiu da caixa" };
    resolvidos.push(resolvido);
    if (modo === "sent" && s.letterId) {
      const letter = letters.find((l) => l.id === s.letterId);
      if (letter && letter.toques[0]?.id === s.stepId) primeirosToques.add(letter.id);
    }
    return resolvido;
  });
  return {
    sends: novos,
    resolvidos,
    letters: letters.map((l) =>
      primeirosToques.has(l.id) && l.status === "aprovada" ? { ...l, status: "enviada" as const } : l,
    ),
  };
}
