// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { cancelScheduledSends } from "../../src/lib/outbound/cancel";
import { ResendApiError } from "../../src/lib/outbound/resend";
import { confirmacaoDoDisparo, pendentesPorCanal, recusaDefinitivaDoResend } from "../../src/lib/outbound/send-core";
import { openStore } from "../../src/lib/outbound/store";
import { campanhasDaReguaDeBounce } from "../../src/lib/outbound/sync-core";
import type { SendRecord } from "../../src/lib/outbound/types";

/**
 * Travas do motor antigo (falha 24 de docs/FALHAS-E-SALVAGUARDAS.md). Dados INVENTADOS, store em pasta
 * temporária, nenhum cliente de envio de verdade: o script é rodado sem chave, sem banco e sem rede.
 */

const RAIZ = path.resolve(__dirname, "../..");
const TSX = path.join(RAIZ, "node_modules", ".bin", "tsx");

function envio(over: Partial<SendRecord>): SendRecord {
  return {
    id: "s1",
    enrollmentId: "en1",
    contactId: "c1",
    campaignSlug: "campanha-exemplo",
    stepId: "e1",
    idempotencyKey: "campanha-exemplo/c1/e1",
    status: "pending",
    scheduledAt: "2026-12-01T13:00:00Z",
    ...over,
  };
}

const DA_CAIXA = envio({
  id: "s-carta",
  campaignSlug: "cartas:lote-exemplo",
  stepId: "t1",
  idempotencyKey: "carta/L1/t1",
  canal: "mailbox",
  letterId: "L1",
});
const ANTIGO = envio({ id: "s-antigo" });

/** Roda um script do outbound numa pasta vazia, com ambiente limpo (sem .env.local, sem banco, sem chave). */
function rodar(script: string, args: string[], env: Record<string, string> = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), "motor-antigo-"));
  const store = path.join(dir, ".outbound");
  const r = spawnSync(TSX, [path.join(RAIZ, "scripts", "outbound", script), ...args], {
    cwd: dir,
    env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", HOME: dir, OUTBOUND_STORE_DIR: store, ...env },
    encoding: "utf8",
    timeout: 60_000,
  });
  return { dir, store, status: r.status, saida: `${r.stdout}\n${r.stderr}` };
}

describe("decisões puras do outbound:send", () => {
  it("pending da caixa não entra no que o comando do motor antigo resolve", () => {
    const r = pendentesPorCanal([DA_CAIXA, ANTIGO, envio({ id: "s-ok", status: "delivered" })]);
    expect(r.doMotorAntigo.map((s) => s.id)).toEqual(["s-antigo"]);
    expect(r.daCaixa).toBe(1);
  });

  it("5xx e 409 são INCERTOS (pending fica); só 4xx que não é 409 é recusa", () => {
    expect(recusaDefinitivaDoResend(new ResendApiError(422, "x"))).toBe(true);
    expect(recusaDefinitivaDoResend(new ResendApiError(401, "x"))).toBe(true);
    for (const status of [409, 500, 502, 503, 504]) {
      expect(recusaDefinitivaDoResend(new ResendApiError(status, "x")), String(status)).toBe(false);
    }
    expect(recusaDefinitivaDoResend(new Error("timeout"))).toBe(false);
  });

  it("sem terminal e sem --yes o disparo é recusado; o agendado (--yes) não pergunta", () => {
    expect(confirmacaoDoDisparo({ yes: false, tty: false })).toBe("recusar");
    expect(confirmacaoDoDisparo({ yes: false, tty: true })).toBe("perguntar");
    expect(confirmacaoDoDisparo({ yes: true, tty: false })).toBe("dispensada");
  });
});

describe("registro de carta nunca é tratado como agendamento do Resend", () => {
  it("cancelamento em massa pula o canal mailbox, mesmo que o registro esteja scheduled por engano", async () => {
    const store = openStore(mkdtempSync(path.join(tmpdir(), "cancel-carta-")));
    const sends = [
      { ...DA_CAIXA, status: "scheduled" as const },
      { ...ANTIGO, status: "scheduled" as const },
    ];
    const r = await cancelScheduledSends(null, store, {
      sends,
      enrollments: [],
      defsBySlug: new Map(),
      match: () => true,
      motivo: "teste",
      now: new Date("2026-12-21T12:00:00Z"),
    });
    expect(r.canceled).toBe(1);
    expect(sends.map((s) => s.status)).toEqual(["scheduled", "canceled"]);
  });
});

describe("régua de bounce do sync", () => {
  it("lote de carta única não entra: nenhuma pausa fantasma para o slug cartas:<lote>", () => {
    expect(campanhasDaReguaDeBounce([DA_CAIXA, ANTIGO, { campaignSlug: "campanha-exemplo" }])).toEqual([
      "campanha-exemplo",
    ]);
  });
});

describe("o script outbound:send, rodado de verdade numa pasta vazia", () => {
  it("sem a variável do dono: não envia, diz o motivo e sai com 0 (o ciclo agendado não entra em laço de erro)", () => {
    const r = rodar("send.ts", ["--confirm", "--yes"]);
    expect(r.saida).toContain("motor antigo");
    expect(r.saida).toContain("desligado por decisão do dono");
    expect(r.status).toBe(0);
  }, 60_000);

  it("valor diferente de 1 não liga", () => {
    const r = rodar("send.ts", ["--confirm", "--yes"], { OUTBOUND_RESEND_ATIVO: "true" });
    expect(r.saida).toContain("desligado por decisão do dono");
    expect(r.status).toBe(0);
  }, 60_000);

  it("--resolve-pending não toca no pending da caixa, nem para failed nem para sent", async () => {
    for (const modo of ["failed", "sent"]) {
      const dir = mkdtempSync(path.join(tmpdir(), "resolve-"));
      const store = path.join(dir, ".outbound");
      await openStore(store).saveSends([DA_CAIXA, ANTIGO]);
      const r = spawnSync(TSX, [path.join(RAIZ, "scripts", "outbound", "send.ts"), "--resolve-pending", modo], {
        cwd: dir,
        env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", HOME: dir, OUTBOUND_STORE_DIR: store },
        encoding: "utf8",
        timeout: 60_000,
      });
      expect(r.status, modo).toBe(0);
      expect(r.stdout).toContain("pnpm outbound:cartas pendentes");
      const gravados = JSON.parse(readFileSync(path.join(store, "sends.json"), "utf8")) as SendRecord[];
      expect(gravados.find((s) => s.id === "s-carta")?.status, modo).toBe("pending");
      expect(gravados.find((s) => s.id === "s-antigo")?.status, modo).toBe(modo === "failed" ? "failed" : "scheduled");
    }
  }, 60_000);

  it("nenhum caminho de envio passa a simulação ao plano", () => {
    for (const arquivo of ["plan.ts", "send.ts", "auto.ts"]) {
      expect(readFileSync(path.join(RAIZ, "scripts", "outbound", arquivo), "utf8"), arquivo).not.toContain("simulacao");
    }
  });
});
