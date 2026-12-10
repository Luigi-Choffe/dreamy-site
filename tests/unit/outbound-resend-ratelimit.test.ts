/**
 * Salvaguarda da falha #20 (docs/FALHAS-E-SALVAGUARDAS.md): desde 02/12 o sync
 * recebia HTTP 429 do Resend (limite 10 req/s por conta) em todo ciclo — os lotes
 * de 5 com pausa fixa de 250 ms passavam do limite quando as respostas eram rápidas,
 * e um único 429 sem retentativa abortava o auto (44 enrollments parados).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { setFetchResilienteParaTestes } from "@/lib/outbound/http";
import { createRateLimiter, createResendClient, ResendApiError, retryDelayMs } from "@/lib/outbound/resend";

/** Relógio falso: `sleep` só avança o tempo, sem esperar de verdade. */
function fakeClock() {
  let t = 1_000_000;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms: number) => {
      sleeps.push(ms);
      t += ms;
    },
    sleeps,
  };
}

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers }) as never;
}

afterEach(() => {
  setFetchResilienteParaTestes(null);
  vi.useRealTimers();
});

/** Nenhuma janela de 1 s contém mais que `max` inícios. */
function maxPorSegundo(starts: number[]): number {
  return Math.max(...starts.map((s) => starts.filter((x) => x >= s && x < s + 1000).length));
}

describe("#20 createRateLimiter", () => {
  it("espaça os inícios em 1000/maxRps ms, inclusive com chamadas concorrentes", async () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    const throttle = createRateLimiter(5);
    // 10 chamadas "ao mesmo tempo" (como o Promise.all do sync): reservas síncronas.
    const all = Promise.all(
      Array.from({ length: 10 }, async () => {
        await throttle();
        starts.push(Date.now());
      }),
    );
    await vi.runAllTimersAsync();
    await all;
    const t0 = Math.min(...starts);
    expect(starts.map((s) => s - t0).sort((a, b) => a - b)).toEqual([
      0, 200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800,
    ]);
    expect(maxPorSegundo(starts)).toBe(5);
  });

  it("não espera quando já passou o intervalo", async () => {
    const clock = fakeClock();
    const throttle = createRateLimiter(5, clock.now, clock.sleep);
    await throttle();
    await clock.sleep(5_000);
    clock.sleeps.length = 0;
    await throttle();
    expect(clock.sleeps).toEqual([]);
  });
});

describe("#20 retryDelayMs", () => {
  it("respeita retry-after em segundos, com piso e teto", () => {
    expect(retryDelayMs("1", 0)).toBe(1000);
    expect(retryDelayMs("0", 0)).toBe(250);
    expect(retryDelayMs("120", 0)).toBe(10_000);
  });
  it("sem retry-after (ou inválido) usa backoff exponencial", () => {
    expect(retryDelayMs(null, 0)).toBe(1000);
    expect(retryDelayMs(null, 1)).toBe(2000);
    expect(retryDelayMs("abc", 2)).toBe(4000);
  });
});

describe("#20 cliente Resend com 429", () => {
  it("repete após 429 e devolve o status quando o limite libera", async () => {
    const clock = fakeClock();
    let calls = 0;
    setFetchResilienteParaTestes(async () => {
      calls++;
      return calls <= 2
        ? json(429, { name: "rate_limit_exceeded" }, { "retry-after": "1" })
        : json(200, { id: "em_1", last_event: "delivered" });
    });
    const client = createResendClient("re_test", { sleep: clock.sleep, now: clock.now });
    await expect(client.getEmail("em_1")).resolves.toEqual({ id: "em_1", last_event: "delivered" });
    expect(calls).toBe(3);
    expect(clock.sleeps.filter((ms) => ms === 1000).length).toBeGreaterThanOrEqual(2);
  });

  it("desiste após o teto de tentativas e propaga o 429 (o sync registra a falha)", async () => {
    const clock = fakeClock();
    let calls = 0;
    setFetchResilienteParaTestes(async () => {
      calls++;
      return json(429, { name: "rate_limit_exceeded" });
    });
    const client = createResendClient("re_test", { sleep: clock.sleep, now: clock.now, maxRetries: 2 });
    const err = await client.getEmail("em_1").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ResendApiError);
    expect((err as ResendApiError).status).toBe(429);
    expect(calls).toBe(3);
  });

  it("não repete outros erros (ex.: 404 fica com o sync decidir expiração)", async () => {
    const clock = fakeClock();
    let calls = 0;
    setFetchResilienteParaTestes(async () => {
      calls++;
      return json(404, { name: "not_found" });
    });
    const client = createResendClient("re_test", { sleep: clock.sleep, now: clock.now });
    await expect(client.getEmail("em_1")).rejects.toMatchObject({ status: 404 });
    expect(calls).toBe(1);
  });

  it("reenvio de lote após 429 mantém a mesma idempotency-key (sem duplicar e-mail)", async () => {
    const clock = fakeClock();
    const keys: Array<string | undefined> = [];
    setFetchResilienteParaTestes(async (_url, init) => {
      keys.push((init?.headers as Record<string, string>)["idempotency-key"]);
      return keys.length === 1 ? json(429, {}) : json(200, { data: [{ id: "em_1" }] });
    });
    const client = createResendClient("re_test", { sleep: clock.sleep, now: clock.now });
    const ids = await client.sendBatch([{ from: "a@x", to: ["b@y"], subject: "s", text: "t" }], "camp/c1/e3");
    expect(ids).toEqual(["em_1"]);
    expect(keys).toEqual(["camp/c1/e3", "camp/c1/e3"]);
  });

  it("88 consultas em 5 concorrentes nunca passam de 10 req/s (cenário real do log)", async () => {
    vi.useFakeTimers();
    const starts: number[] = [];
    setFetchResilienteParaTestes(async () => {
      starts.push(Date.now());
      return json(200, { id: "x", last_event: "delivered" });
    });
    const client = createResendClient("re_test"); // ritmo padrão (RESEND_MAX_RPS)
    const ids = Array.from({ length: 88 }, (_, i) => `em_${i}`);
    const run = (async () => {
      for (let i = 0; i < ids.length; i += 5) {
        await Promise.all(ids.slice(i, i + 5).map((id) => client.getEmail(id)));
      }
    })();
    await vi.runAllTimersAsync();
    await run;
    expect(starts).toHaveLength(88);
    expect(maxPorSegundo(starts)).toBeLessThanOrEqual(5);
  });
});
