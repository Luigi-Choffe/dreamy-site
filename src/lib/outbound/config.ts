/**
 * Configuração operacional do outbound (PRD §17, §25).
 * Secrets ficam em env (nunca em NEXT_PUBLIC_*); janelas/caps têm defaults seguros.
 */

export interface SendWindow {
  /** minutos desde 00:00 no fuso de envio */
  startMin: number;
  endMin: number;
}

export interface OutboundEnv {
  apiKey: string | null;
  from: string | null;
  /** PRIMEIRO endereço de resposta (usos "single": List-Unsubscribe, UI). Null se ausente ou inválido. */
  replyTo: string | null;
  /** Todos os endereços de `OUTBOUND_REPLY_TO` (separados por vírgula), na ordem. Vazio se ausente ou inválido. */
  replyToAll: string[];
  /** Mensagem acionável quando `OUTBOUND_REPLY_TO` tem endereço inválido (envio real recusa). */
  replyToError: string | null;
  /** Copiloto de IA do console (briefing/triagem). Sem a chave, os recursos degradam com aviso. */
  anthropicKey: string | null;
  /** offset fixo do fuso de envio (São Paulo, sem DST desde 2019) */
  utcOffset: string;
  window: SendWindow;
  dailyCapEnv: number | null;
  /**
   * Trava dura do motor ANTIGO (campanhas pelo Resend): só `OUTBOUND_RESEND_ATIVO` com o valor exato `1`
   * liga. Ausente ou qualquer outro valor: o plano do motor antigo recusa e o `outbound:send` não envia.
   * Opcional no tipo para que um ambiente montado à mão sem o campo conte como DESLIGADO.
   */
  resendAtivo?: boolean;
}

/**
 * O motor antigo está ligado neste ambiente? Só com `OUTBOUND_RESEND_ATIVO` valendo exatamente `1`.
 * O molde antigo foi encerrado e a base dele descansa (descanso.ts): religar é decisão do dono, nunca
 * de agente, do console ou de um agendador que ficou instalado.
 */
export function motorAntigoAtivo(env: Record<string, string | undefined> = process.env): boolean {
  return env.OUTBOUND_RESEND_ATIVO?.trim() === "1";
}

export const MOTOR_ANTIGO_DESLIGADO =
  "motor antigo (campanhas pelo Resend) desligado por decisão do dono: nada sai por ele. Religar é decisão do dono, com a variável OUTBOUND_RESEND_ATIVO no .env.local (explicada no .env.example)";

function parseWindow(raw: string | undefined): SendWindow {
  const fallback: SendWindow = { startMin: 9 * 60, endMin: 17 * 60 + 30 };
  if (!raw) return fallback;
  const m = raw.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!m) return fallback;
  const startMin = Number(m[1]) * 60 + Number(m[2]);
  const endMin = Number(m[3]) * 60 + Number(m[4]);
  if (startMin >= endMin) return fallback;
  return { startMin, endMin };
}

/** Formato básico de e-mail (local@dominio.tld), sem nome de exibição. */
const EMAIL_RE = /^[^\s@<>,]+@[^\s@<>,]+\.[^\s@<>,]+$/;

/**
 * `OUTBOUND_REPLY_TO` aceita um ou mais endereços separados por vírgula
 * (ex.: "contact@bedreamy.com.br, luigi.choffe@bedreamy.com.br"). Trim, ignora
 * vazios, valida formato básico. Lança com mensagem acionável se algum for inválido.
 */
export function parseReplyTo(raw: string | undefined): string[] {
  const parts = (raw ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p.length > 0);
  const invalid = parts.filter((p) => !EMAIL_RE.test(p));
  if (invalid.length > 0) {
    throw new Error(
      `OUTBOUND_REPLY_TO tem endereço inválido: ${invalid.map((p) => `"${p}"`).join(", ")}. ` +
        "Use e-mails simples separados por vírgula (ex.: contact@bedreamy.com.br, luigi.choffe@bedreamy.com.br).",
    );
  }
  return parts;
}

/** Valor de `reply_to` para o Resend: string quando há um endereço, array quando há mais de um. */
export function replyToField(env: OutboundEnv): string | string[] | undefined {
  if (env.replyToAll.length > 1) return env.replyToAll;
  return env.replyToAll[0];
}

export function getOutboundEnv(): OutboundEnv {
  const cap = process.env.OUTBOUND_DAILY_CAP ? Number(process.env.OUTBOUND_DAILY_CAP) : NaN;
  let replyToAll: string[] = [];
  let replyToError: string | null = null;
  try {
    replyToAll = parseReplyTo(process.env.OUTBOUND_REPLY_TO);
  } catch (err) {
    replyToError = err instanceof Error ? err.message : String(err);
  }
  return {
    apiKey: process.env.OUTBOUND_RESEND_API_KEY?.trim() || null,
    from: process.env.OUTBOUND_FROM?.trim() || null,
    replyTo: replyToAll[0] ?? null,
    replyToAll,
    replyToError,
    anthropicKey: process.env.OUTBOUND_ANTHROPIC_API_KEY?.trim() || null,
    utcOffset: process.env.OUTBOUND_UTC_OFFSET?.trim() || "-03:00",
    window: parseWindow(process.env.OUTBOUND_SEND_WINDOW),
    dailyCapEnv: Number.isFinite(cap) && cap > 0 ? Math.floor(cap) : null,
    resendAtivo: motorAntigoAtivo(),
  };
}

/** Lança com mensagem acionável se faltar env obrigatória para envio real. */
export function assertSendReady(env: OutboundEnv): asserts env is OutboundEnv & {
  apiKey: string;
  from: string;
  replyTo: string;
} {
  if (env.replyToError) throw new Error(`Envio real recusado: ${env.replyToError}`);
  const missing: string[] = [];
  if (!env.apiKey) missing.push("OUTBOUND_RESEND_API_KEY");
  if (!env.from) missing.push("OUTBOUND_FROM");
  if (!env.replyTo) missing.push("OUTBOUND_REPLY_TO");
  if (missing.length > 0) {
    throw new Error(`Envio real exige env: ${missing.join(", ")} (defina em .env.local — nomes em .env.example).`);
  }
}

/**
 * Rampa de volume por idade do domínio de envio (PRD §17).
 * Semana 1: 15/dia · 2: 30 · 3: 50 · 4+: 80 (teto da V1 — escalar = mais domínios).
 */
export function rampCap(firstSendAt: string | undefined, now: Date): number {
  if (!firstSendAt) return 15;
  const days = Math.floor((now.getTime() - new Date(firstSendAt).getTime()) / 86_400_000);
  if (days < 7) return 15;
  if (days < 14) return 30;
  if (days < 21) return 50;
  return 80;
}

/** Data-calendário (YYYY-MM-DD) no fuso de envio. */
export function sendDateKey(now: Date, utcOffset: string): string {
  return localParts(now, utcOffset).date;
}

/**
 * Segunda a sexta no fuso de envio. Feriado nacional NÃO entra aqui de propósito:
 * o motor e a Agenda o tratam à parte (`feriadoNacional`, src/lib/outbound/feriados.ts)
 * para o bloqueio carregar o nome do feriado; tarefas do CRM seguem por dia da semana.
 */
export function isBusinessDay(now: Date, utcOffset: string): boolean {
  const dow = localParts(now, utcOffset).dayOfWeek;
  return dow >= 1 && dow <= 5;
}

/** Data-calendário (YYYY-MM-DD) `days` dias corridos depois de `dateKey`. */
export function addDaysToDateKey(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * Cadência por DATA-CALENDÁRIO no fuso de envio: o passo seguinte vence quando
 * a data local de `now` é igual ou posterior à data local do último envio mais
 * `offsetDays` dias corridos. A hora do último envio NÃO conta: o goteo espalha
 * os envios pela tarde e o ciclo roda às 09:05, então contar horas empurrava
 * todo follow-up para o dia útil seguinte (E2 da construção saiu 04/09 em vez
 * de 03/09). Dias corridos, não úteis: +3 de quinta vence domingo e sai segunda.
 */
export function cadenceDue(lastSendAt: string, offsetDays: number, now: Date, utcOffset: string): boolean {
  const dueKey = addDaysToDateKey(sendDateKey(new Date(lastSendAt), utcOffset), offsetDays);
  return sendDateKey(now, utcOffset) >= dueKey;
}

export interface LocalParts {
  date: string;
  minutesOfDay: number;
  /** 0=domingo … 6=sábado */
  dayOfWeek: number;
}

const OFFSET_RE = /^([+-])(\d{2}):(\d{2})$/;

export function offsetMinutes(utcOffset: string): number {
  const m = utcOffset.match(OFFSET_RE);
  if (!m) return -180;
  const sign = m[1] === "-" ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3]));
}

export function localParts(now: Date, utcOffset: string): LocalParts {
  const shifted = new Date(now.getTime() + offsetMinutes(utcOffset) * 60_000);
  return {
    date: shifted.toISOString().slice(0, 10),
    minutesOfDay: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    dayOfWeek: shifted.getUTCDay(),
  };
}

/** ISO com offset para `scheduled_at` do Resend (minuto local do dia indicado). */
export function isoAtLocalMinute(dateKey: string, minutesOfDay: number, utcOffset: string): string {
  const h = String(Math.floor(minutesOfDay / 60)).padStart(2, "0");
  const min = String(minutesOfDay % 60).padStart(2, "0");
  return `${dateKey}T${h}:${min}:00${utcOffset}`;
}
