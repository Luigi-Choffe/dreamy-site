// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openStore } from "../../src/lib/outbound/store";
import type { Contact, InboxItem, Letter } from "../../src/lib/outbound/types";

/** Rota do chat com o modelo e a sessão de mentira; store numa pasta temporária. Dados INVENTADOS. */

const sessao = vi.hoisted(() => ({ atual: { email: "operador@exemplo.com" } as { email: string } | null }));
const modelo = vi.hoisted(() => ({ prompts: [] as string[], saida: "" }));

vi.mock("@/lib/outbound/auth", () => ({ getSession: async () => sessao.atual }));
vi.mock("@/lib/outbound/ai", async (original) => ({
  ...(await original<typeof import("../../src/lib/outbound/ai")>()),
  aiAvailable: () => true,
  aiModelLabel: () => "modelo-de-teste",
  responderComoAgente: async (prompt: string) => {
    modelo.prompts.push(prompt);
    return modelo.saida;
  },
}));

const DIR = mkdtempSync(path.join(tmpdir(), "chat-rota-"));
let POST: (req: NextRequest) => Promise<Response>;

function contato(id: string): Contact {
  return {
    id,
    email: `${id}.secreto@${id}-exemplo.com.br`,
    nome: `Ana${id} Silva`,
    empresa: `Empresa ${id}`,
    custom: {},
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-01T12:00:00Z",
  };
}

beforeAll(async () => {
  vi.stubEnv("OUTBOUND_STORE_DIR", DIR);
  vi.stubEnv("OUTBOUND_DATABASE_URL", "");
  const store = openStore(DIR);
  await store.saveContacts([contato("c1"), contato("c2")]);
  const carta: Letter = {
    id: "carta-baixa",
    lote: "lote-a",
    contactId: "c1",
    estrategia: "S1",
    motivo: "m",
    fatosUsados: [],
    toques: [{ id: "t1", offsetDays: 0, assunto: "a", corpo: "c" }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-10T12:00:00Z",
    critica: {
      nota: 5.5,
      rubrica: { gente: 5, especifico: 6, fato: 6, pedido: 5, apagaria: 5, corrido: 6 },
      apagaria: "abertura genérica",
      textoHash: "x",
      por: "critico",
      em: "2026-12-14T12:00:00Z",
    },
  };
  await store.saveLetters([carta]);
  const resposta: InboxItem = {
    id: "i1",
    contactId: "c2",
    sendId: "s1",
    recebidaEm: "2026-12-13T12:00:00Z",
    assunto: "re",
    texto: "Pode me escrever em c2.secreto@c2-exemplo.com.br",
    messageId: "<i1@x>",
    tipo: "resposta",
    revisar: false,
    registradaEm: "2026-12-13T12:00:00Z",
  };
  await store.saveInbox([resposta]);
  ({ POST } = await import("../../src/app/api/outbound/chat/route"));
});

afterAll(() => vi.unstubAllEnvs());

beforeEach(() => {
  sessao.atual = { email: "operador@exemplo.com" };
  modelo.prompts = [];
});

function pedir(body: unknown) {
  return POST(
    new NextRequest("http://localhost/api/outbound/chat", {
      method: "POST",
      body: JSON.stringify(body),
      // O navegador manda a origem em todo POST da própria página; a rota recusa pedido sem ela.
      headers: { "content-type": "application/json", origin: "http://localhost", host: "localhost" },
    }),
  );
}

describe("POST /api/outbound/chat", () => {
  it("sem sessão: 401", async () => {
    sessao.atual = null;
    expect((await pedir({ pergunta: "oi" })).status).toBe(401);
  });

  it("a MIRA responde com o contexto dela e a proposta validada; nada de e-mail no prompt", async () => {
    modelo.saida = JSON.stringify({
      resposta: "A carta da Anac1 tirou 5,5.",
      demanda: { titulo: "Reescrever carta: Anac1", cadeira: "verbo", prioridade: "alta", ref: "carta:carta-baixa" },
    });
    const res = await pedir({ agente: "mira", pergunta: "Por que a carta da ana@x.com tirou 5,5?", historico: [] });
    const data = (await res.json()) as Record<string, unknown>;
    expect(res.status).toBe(200);
    expect(data).toMatchObject({
      ok: true,
      agente: "mira",
      resposta: "A carta da Anac1 tirou 5,5.",
      demanda: { titulo: "Reescrever carta: Anac1", cadeira: "verbo", prioridade: "alta", ref: "carta:carta-baixa" },
      model: "modelo-de-teste",
    });
    const prompt = modelo.prompts[0] ?? "";
    expect(prompt).toContain("Sou a MIRA");
    expect(prompt).toContain("[carta:carta-baixa]");
    expect(prompt).not.toMatch(/secreto|ana@x\.com/);
  });

  it("saída fora do formato vira só texto, sem proposta; agente desconhecido cai no MORK", async () => {
    modelo.saida = "Não sei responder em JSON — desculpe.";
    const res = await pedir({ agente: "ceo", pergunta: "Como está o funil?" });
    const data = (await res.json()) as Record<string, unknown>;
    expect(data.agente).toBe("mork");
    expect(data.resposta).toBe("Não sei responder em JSON, desculpe.");
    expect(data).not.toHaveProperty("demanda");
    expect(modelo.prompts[0]).toContain("Sou o MORK");
  });

  it("TAY: a resposta do lead chega redigida ao modelo", async () => {
    modelo.saida = '{"resposta":"Tem uma resposta esperando.","demanda":null}';
    await pedir({ agente: "trato", pergunta: "Tem resposta esperando?" });
    expect(modelo.prompts[0]).toContain("[resposta:i1]");
    expect(modelo.prompts[0]).toContain("[contato]");
    expect(modelo.prompts[0]).not.toContain("secreto");
  });
});
