// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { openStore } from "../../src/lib/outbound/store";
import type { Demand } from "../../src/lib/outbound/types";

/** Rota GET /api/outbound/ao-vivo com sessão de mentira; store numa pasta temporária. Dados INVENTADOS. */

const sessao = vi.hoisted(() => ({ atual: { email: "operador@exemplo.com" } as { email: string } | null }));
vi.mock("@/lib/outbound/auth", () => ({ getSession: async () => sessao.atual }));

const DIR = mkdtempSync(path.join(tmpdir(), "ao-vivo-rota-"));
let GET: (req: NextRequest) => Promise<Response>;

const pedir = (qs = "") => GET(new NextRequest(`http://localhost/api/outbound/ao-vivo${qs}`));

beforeAll(async () => {
  vi.stubEnv("OUTBOUND_STORE_DIR", DIR);
  vi.stubEnv("OUTBOUND_DATABASE_URL", "");
  const demanda: Demand = {
    id: "d1",
    title: "Pesquisar quem escreveu de ana.secreta@cliente.com.br",
    kind: "leads",
    status: "pendente",
    priority: "normal",
    createdBy: "operador@exemplo.com",
    createdAt: "2026-12-11T10:00:00Z",
  };
  await openStore(DIR).saveDemands([demanda]);
  ({ GET } = await import("../../src/app/api/outbound/ao-vivo/route"));
});

describe("GET /api/outbound/ao-vivo", () => {
  it("sem sessão: 401", async () => {
    sessao.atual = null;
    const res = await pedir();
    expect(res.status).toBe(401);
    sessao.atual = { email: "operador@exemplo.com" };
  });

  it("primeira leitura: cursor, recentes sem PII e um hash curto de quem pede", async () => {
    const res = await pedir();
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const corpo = (await res.json()) as {
      cursor: string;
      eventos: unknown[];
      recentes: Array<{ texto: string }>;
      quem: string;
    };
    expect(corpo.eventos).toEqual([]);
    expect(corpo.recentes[0]!.texto).toContain("Demanda nova para THAO");
    expect(corpo.quem).toMatch(/^[a-f0-9]{12}$/);
    expect(JSON.stringify(corpo)).not.toContain("@");

    const depois = (await (await pedir(`?desde=${encodeURIComponent(corpo.cursor)}`)).json()) as {
      eventos: unknown[];
    };
    expect(depois.eventos).toEqual([]);
  });
});
