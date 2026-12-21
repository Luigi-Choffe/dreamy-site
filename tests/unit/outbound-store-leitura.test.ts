// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { comSinalDeMudanca, ehGravacao, lerSinal, tocarSinal } from "../../src/lib/outbound/sinal-de-mudanca";
import { createPgliteSqlClient, ensureSchema, type SqlClient } from "../../src/lib/outbound/sql";
import type { OutboundStore } from "../../src/lib/outbound/store";
import { createPgStore } from "../../src/lib/outbound/store-pg";
import { criarLeitura, impressoesDoBanco, type LeituraComMemoria } from "../../src/lib/outbound/store-leitura";
import type { Contact, SendRecord } from "../../src/lib/outbound/types";

/**
 * Leitura com memória sobre um Postgres de verdade (pglite). O que importa aqui:
 * sem mudança, NENHUMA consulta vai ao banco; com mudança, só a coleção que
 * mudou é lida de novo. Dados inventados.
 */

const DIR = mkdtempSync(path.join(tmpdir(), "leitura-"));
let db: PGlite;
/** Toda consulta que chega ao banco, na ordem. */
let consultas: string[] = [];
/** Store de quem grava NESTA máquina: toca o sinal. */
let local: OutboundStore;
/** Store de quem grava de fora (outra máquina): não toca o sinal. */
let deFora: OutboundStore;
let cru: SqlClient;
let relogio = 0;
let leitura: LeituraComMemoria;

const contato = (id: string, nome = "Ana"): Contact => ({
  id,
  email: `${id}@empresa.example`,
  nome,
  custom: {},
  importBatchId: "b1",
  verification: "ok",
  status: "active",
  createdAt: "2026-12-01T12:00:00Z",
});

const envio = (id: string, status: SendRecord["status"]): SendRecord => ({
  id,
  enrollmentId: "e1",
  contactId: "c1",
  campaignSlug: "exemplo",
  stepId: "e1",
  idempotencyKey: `exemplo/c1/${id}`,
  status,
});

/** Só as leituras de coleção inteira (o que pesa na cota). */
const cargas = () => consultas.filter((q) => /SELECT data FROM outbound_(documents|events|state)/.test(q)).length;
const conferencias = () => consultas.filter((q) => q.includes("string_agg")).length;

beforeAll(async () => {
  db = await PGlite.create();
  const base = createPgliteSqlClient(db);
  await ensureSchema(base);
  cru = {
    query: (text, params) => {
      consultas.push(text);
      return base.query(text, params);
    },
    transaction: (statements) => {
      consultas.push(...statements.map((s) => s.text));
      return base.transaction(statements);
    },
  };
  local = createPgStore(
    comSinalDeMudanca(cru, () => tocarSinal(DIR)),
    DIR,
  );
  deFora = createPgStore(cru, DIR);
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await local.saveContacts([contato("c1")]);
  await local.saveSends([envio("s1", "sent")]);
  relogio = 1_000_000;
  leitura = criarLeitura({
    base: createPgStore(cru, DIR),
    impressoes: () => impressoesDoBanco(cru),
    lerSinal: () => lerSinal(DIR),
    conferirAposMs: 30 * 60_000,
    agora: () => relogio,
  });
  consultas = [];
});

describe("leitura com memória", () => {
  it("lê do banco uma vez e depois responde da memória, sem consulta nenhuma", async () => {
    expect((await leitura.contacts()).map((c) => c.id)).toEqual(["c1"]);
    expect(conferencias()).toBe(1);
    expect(cargas()).toBe(1);

    for (let i = 0; i < 50; i += 1) {
      await leitura.contacts();
      await leitura.versao();
    }
    expect(consultas).toHaveLength(2);
  });

  it("gravação desta máquina aparece na leitura seguinte, e só a coleção que mudou é relida", async () => {
    await leitura.contacts();
    await leitura.sends();
    const antes = await leitura.versao();
    consultas = [];

    await local.saveContacts([contato("c1"), contato("c2", "Bruno")]);
    consultas = [];
    expect((await leitura.contacts()).map((c) => c.id)).toEqual(["c1", "c2"]);
    expect((await leitura.sends()).map((s) => s.id)).toEqual(["s1"]);
    expect(conferencias()).toBe(1);
    expect(cargas()).toBe(1); // contatos sim, envios não
    expect(await leitura.versao()).toBe(antes + 1);
  });

  it("mudança de uma linha só (upsert, mesma posição) também é percebida", async () => {
    expect((await leitura.sends())[0]!.status).toBe("sent");
    await local.upsertSend(envio("s1", "delivered"));
    expect((await leitura.sends())[0]!.status).toBe("delivered");
  });

  it("regravar o MESMO conteúdo não conta como mudança: nada é relido", async () => {
    await leitura.contacts();
    const antes = await leitura.versao();
    await local.saveContacts([contato("c1")]);
    consultas = [];
    await leitura.contacts();
    expect(cargas()).toBe(0);
    expect(await leitura.versao()).toBe(antes);
  });

  it("gravação de fora (sem sinal) só aparece depois do prazo de conferência", async () => {
    await leitura.contacts();
    await deFora.saveContacts([contato("c9", "Carla")]);
    consultas = [];

    relogio += 29 * 60_000;
    expect((await leitura.contacts()).map((c) => c.id)).toEqual(["c1"]);
    expect(consultas).toHaveLength(0);

    relogio += 2 * 60_000;
    expect((await leitura.contacts()).map((c) => c.id)).toEqual(["c9"]);
  });

  it("cada leitura entrega uma cópia: mexer no resultado não estraga a memória", async () => {
    const a = await leitura.contacts();
    a[0]!.nome = "ALTERADO";
    a.push(contato("intruso"));
    const b = await leitura.contacts();
    expect(b).toHaveLength(1);
    expect(b[0]!.nome).toBe("Ana");
  });

  it("eventos e estado também entram na versão", async () => {
    await leitura.events();
    await leitura.state();
    const antes = await leitura.versao();
    await local.appendEvent({
      sendId: "s1",
      campaignSlug: "exemplo",
      type: "sent",
      sourceKey: `t:${antes}`,
      occurredAt: "2026-12-01T12:00:00Z",
    });
    expect(await leitura.versao()).toBe(antes + 1);
    expect((await leitura.events()).length).toBeGreaterThan(0);
    await local.saveState({ ...(await local.state()), armed: !(await local.state()).armed });
    expect(await leitura.versao()).toBe(antes + 2);
  });

  it("leituras simultâneas dividem uma conferência e uma carga por coleção", async () => {
    await Promise.all([leitura.contacts(), leitura.contacts(), leitura.sends(), leitura.versao()]);
    expect(conferencias()).toBe(1);
    expect(cargas()).toBe(2);
  });
});

describe("sinal de mudança", () => {
  it("só gravação conta, e o lock não é gravação de dado", () => {
    expect(ehGravacao("SELECT data FROM outbound_documents WHERE collection = $1")).toBe(false);
    expect(ehGravacao("  select 1")).toBe(false);
    expect(ehGravacao("INSERT INTO outbound_documents (collection, id, data) VALUES ($1,$2,$3)")).toBe(true);
    expect(ehGravacao("DELETE FROM outbound_documents WHERE collection = $1")).toBe(true);
    expect(ehGravacao("INSERT INTO outbound_locks (name, holder, expires_at) VALUES ($1,$2,now())")).toBe(false);
    expect(ehGravacao("DELETE FROM outbound_locks WHERE name = $1 AND holder = $2")).toBe(false);
  });

  it("o sinal muda a cada gravação e fica igual nas leituras", async () => {
    const antes = await lerSinal(DIR);
    await local.contacts();
    await local.isSuppressed("x@empresa.example");
    expect(await lerSinal(DIR)).toBe(antes);
    await local.suppress({ email: "x@empresa.example", reason: "manual", origin: "teste" });
    const depois = await lerSinal(DIR);
    expect(depois).not.toBe(antes);
    await local.saveContacts([contato("c1")]);
    expect(await lerSinal(DIR)).not.toBe(depois);
  });

  it("toca o sinal mesmo quando a gravação falha, e não engole o erro", async () => {
    let toques = 0;
    const quebrado = comSinalDeMudanca(
      {
        query: async () => Promise.reject(new Error("banco fora")),
        transaction: async () => Promise.reject(new Error("banco fora")),
      },
      async () => {
        toques += 1;
      },
    );
    await expect(quebrado.query("INSERT INTO x VALUES (1)")).rejects.toThrow("banco fora");
    await expect(quebrado.transaction([{ text: "DELETE FROM x" }])).rejects.toThrow("banco fora");
    await expect(quebrado.query("SELECT 1")).rejects.toThrow("banco fora");
    expect(toques).toBe(2);
  });

  it("pasta que não existe ou não deixa gravar: não lança e a leitura devolve null", async () => {
    await expect(tocarSinal("/dev/null/nao-existe")).resolves.toBeUndefined();
    expect(await lerSinal("/dev/null/nao-existe")).toBeNull();
  });
});
