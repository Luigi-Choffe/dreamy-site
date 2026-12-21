// @vitest-environment node
import { describe, expect, it } from "vitest";
import { AprovacaoRecusada, exigirTerminalDoDono } from "../../src/lib/outbound/cartas-aprovacao";
import { ensureFollowUpTask, pendingFollowUps } from "../../src/lib/outbound/crm-core";
import { TOQUE_PREVIO_KIND } from "../../src/lib/outbound/toque-previo";
import type { CrmTask, Reply } from "../../src/lib/outbound/types";
import { pedidoDaMesmaOrigem } from "../../src/lib/security/request";

/** Toda rota POST do console confere a origem do pedido (as Server Actions já nascem conferindo). */
describe("pedidoDaMesmaOrigem", () => {
  const h = (campos: Record<string, string>) => new Headers(campos);

  it("aceita a própria página e recusa outro site, origem ilegível e pedido sem pista nenhuma", () => {
    expect(pedidoDaMesmaOrigem(h({ origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
    expect(
      pedidoDaMesmaOrigem(
        h({ origin: "https://console.exemplo.com", "x-forwarded-host": "console.exemplo.com", host: "interno:3000" }),
      ),
    ).toBe(true);
    expect(pedidoDaMesmaOrigem(h({ origin: "https://outro-site.example", host: "localhost:3000" }))).toBe(false);
    // Porta diferente é outra origem.
    expect(pedidoDaMesmaOrigem(h({ origin: "http://localhost:4000", host: "localhost:3000" }))).toBe(false);
    expect(pedidoDaMesmaOrigem(h({ origin: "null", host: "localhost:3000" }))).toBe(false);
    expect(pedidoDaMesmaOrigem(h({ host: "localhost:3000" }))).toBe(false);
    // Sem Origin, vale o que o navegador declara sobre o pedido.
    expect(pedidoDaMesmaOrigem(h({ host: "localhost:3000", "sec-fetch-site": "same-origin" }))).toBe(true);
    expect(pedidoDaMesmaOrigem(h({ host: "localhost:3000", "sec-fetch-site": "cross-site" }))).toBe(false);
  });
});

describe("ligar ou retomar envio é do dono, no terminal", () => {
  it("sem terminal interativo recusa, com o nome da ação; com terminal, segue", () => {
    expect(() => exigirTerminalDoDono(false, "Retomar campanha")).toThrow(AprovacaoRecusada);
    expect(() => exigirTerminalDoDono(false, "Retomar campanha")).toThrow(/Retomar campanha é do dono/);
    expect(() => exigirTerminalDoDono(true, "Retomar campanha")).not.toThrow();
  });
});

describe("interessado com toque de LinkedIn aberto", () => {
  const toque = {
    id: "t1",
    titulo: "Toque no LinkedIn",
    contactId: "c1",
    dueDate: "2026-12-22",
    status: "aberta",
    origin: "regra",
    kind: TOQUE_PREVIO_KIND,
    createdBy: "sistema",
    createdAt: "2026-12-20T12:00:00Z",
  } as unknown as CrmTask;
  const interessada = {
    id: "r1",
    contactId: "c1",
    classification: "interested",
    receivedAt: "2026-12-21T10:00:00Z",
  } as unknown as Reply;

  it("ganha a tarefa de follow-up e continua no alerta (o toque não é follow-up de resposta)", () => {
    const nova = ensureFollowUpTask([toque], { contactId: "c1", now: new Date("2026-12-21T12:00:00Z") });
    expect(nova).toMatchObject({ contactId: "c1", status: "aberta" });
    expect(pendingFollowUps([interessada], [toque])).toHaveLength(1);
    // Com a tarefa de follow-up aberta, não duplica e sai do alerta.
    const tarefas = [toque, nova as CrmTask];
    expect(ensureFollowUpTask(tarefas, { contactId: "c1" })).toBeNull();
    expect(pendingFollowUps([interessada], tarefas)).toHaveLength(0);
  });
});
