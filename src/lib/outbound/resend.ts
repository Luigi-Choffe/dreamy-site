/**
 * Cliente Resend via REST (fetch, sem SDK — mesmo padrão de `src/lib/email/index.ts`, ADR-011).
 * Endpoints usados: POST /emails/batch (envio), GET /emails/:id (sync por polling),
 * POST /emails/:id/cancel (circuit breaker cancela agendados).
 */

import { fetchResiliente } from "./http";

const BASE = "https://api.resend.com";
const TIMEOUT_MS = 15_000;

export interface ResendEmailPayload {
  from: string;
  to: string[];
  subject: string;
  text: string;
  html?: string;
  /** Um endereço (string) ou vários (array) — a API do Resend aceita os dois. */
  reply_to?: string | string[];
  headers?: Record<string, string>;
  tags?: Array<{ name: string; value: string }>;
  scheduled_at?: string;
}

export interface ResendEmailStatus {
  id: string;
  /** ex.: sent, delivered, delivery_delayed, bounced, complained, opened, clicked, canceled, failed, scheduled */
  last_event: string | null;
}

export class ResendApiError extends Error {
  constructor(
    readonly status: number,
    readonly body: string,
  ) {
    super(`Resend HTTP ${status}: ${body.slice(0, 300)}`);
    this.name = "ResendApiError";
  }
}

/**
 * Falha #20 (02/12): o limite do Resend é 10 req/s POR CONTA. O sync fazia lotes de 5
 * com pausa fixa de 250 ms — abaixo do limite só se cada resposta levasse ≥ 250 ms.
 * Com respostas rápidas (h2, falha #19) o ritmo real passava de 16 req/s, vinham 429
 * e um único 429 sem retentativa abortava o ciclo inteiro do auto.
 * Agora: (1) espaçamento mínimo entre INÍCIOS de requisição, compartilhado pelo
 * cliente (5 req/s = metade do limite, folga para o console na Vercel usar a mesma
 * conta); (2) 429 é repetido respeitando `retry-after`, com backoff e teto.
 * Repetir 429 é seguro: a requisição não foi processada, e o envio em lote leva
 * `idempotency-key`.
 */
export const RESEND_MAX_RPS = 5;
export const RESEND_429_MAX_RETRIES = 4;
const RETRY_BACKOFF_MS = 1_000;
const RETRY_MAX_WAIT_MS = 10_000;

export interface ResendClientOptions {
  /** Requisições por segundo (início a início). Padrão: RESEND_MAX_RPS. */
  maxRps?: number;
  /** Tentativas extras após um 429. Padrão: RESEND_429_MAX_RETRIES. */
  maxRetries?: number;
  /** Injetáveis só para testes. */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Limitador por espaçamento: cada chamada reserva, de forma síncrona, o próximo
 * horário livre (≥ intervalo do anterior) e espera até ele. Vale para chamadas
 * concorrentes (Promise.all) sem fila explícita.
 */
export function createRateLimiter(
  maxRps: number,
  now: () => number = Date.now,
  sleep: (ms: number) => Promise<void> = realSleep,
): () => Promise<void> {
  const intervalMs = 1000 / maxRps;
  let nextSlot = 0;
  return async () => {
    const t = now();
    const slot = Math.max(t, nextSlot);
    nextSlot = slot + intervalMs;
    if (slot > t) await sleep(slot - t);
  };
}

/** Espera antes da tentativa `attempt` (0-based) após um 429: `retry-after` (s) se vier, senão backoff exponencial. */
export function retryDelayMs(retryAfter: string | null, attempt: number): number {
  const seconds = retryAfter === null ? NaN : Number(retryAfter);
  const base = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : RETRY_BACKOFF_MS * 2 ** attempt;
  return Math.min(Math.max(base, 250), RETRY_MAX_WAIT_MS);
}

interface RequestContext {
  apiKey: string;
  throttle: () => Promise<void>;
  maxRetries: number;
  sleep: (ms: number) => Promise<void>;
}

async function request(
  ctx: RequestContext,
  method: "GET" | "POST",
  pathName: string,
  body?: unknown,
  extraHeaders?: Record<string, string>,
): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    await ctx.throttle();
    // Fetch resiliente (IPv4, h2, 30 s): o global do Node estourava o connect timeout
    // nesta rede e derrubava sync e envio (falha #19).
    const res = await fetchResiliente(`${BASE}${pathName}`, {
      method,
      headers: {
        authorization: `Bearer ${ctx.apiKey}`,
        "content-type": "application/json",
        ...extraHeaders,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const text = await res.text().catch(() => "");
    if (res.status === 429 && attempt < ctx.maxRetries) {
      await ctx.sleep(retryDelayMs(res.headers.get("retry-after"), attempt));
      continue;
    }
    if (!res.ok) throw new ResendApiError(res.status, text);
    try {
      return text ? JSON.parse(text) : null;
    } catch {
      return null;
    }
  }
}

export interface ResendClient {
  /** Até 100 e-mails por chamada. Retorna ids na mesma ordem do payload. */
  sendBatch(emails: ResendEmailPayload[], idempotencyKey: string): Promise<string[]>;
  getEmail(emailId: string): Promise<ResendEmailStatus>;
  cancelEmail(emailId: string): Promise<void>;
}

export function createResendClient(apiKey: string, opts: ResendClientOptions = {}): ResendClient {
  const sleep = opts.sleep ?? realSleep;
  const ctx: RequestContext = {
    apiKey,
    throttle: createRateLimiter(opts.maxRps ?? RESEND_MAX_RPS, opts.now, sleep),
    maxRetries: opts.maxRetries ?? RESEND_429_MAX_RETRIES,
    sleep,
  };
  return {
    async sendBatch(emails, idempotencyKey) {
      if (emails.length === 0) return [];
      if (emails.length > 100) throw new Error("Batch Resend aceita no máximo 100 e-mails.");
      const res = (await request(ctx, "POST", "/emails/batch", emails, {
        "idempotency-key": idempotencyKey,
      })) as { data?: Array<{ id: string }> } | null;
      const ids = res?.data?.map((d) => d.id) ?? [];
      if (ids.length !== emails.length) {
        throw new Error(`Batch retornou ${ids.length} ids para ${emails.length} e-mails.`);
      }
      return ids;
    },

    async getEmail(emailId) {
      const res = (await request(ctx, "GET", `/emails/${emailId}`)) as {
        id?: string;
        last_event?: string | null;
      } | null;
      return { id: res?.id ?? emailId, last_event: res?.last_event ?? null };
    },

    async cancelEmail(emailId) {
      await request(ctx, "POST", `/emails/${emailId}/cancel`);
    },
  };
}
