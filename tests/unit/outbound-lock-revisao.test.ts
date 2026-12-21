// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPgliteSqlClient, ensureSchema, withNetworkRetry, type SqlClient } from "../../src/lib/outbound/sql";
import { comGuardaDoLock, comLockRenovado, LockPerdido, runExclusive } from "../../src/lib/outbound/store";
import { acquireDbLock, createPgStore, releaseDbLock, renewDbLock } from "../../src/lib/outbound/store-pg";
import { logAgentActivity } from "../../src/lib/outbound/agent-log";
import { ARQUIVO_DE_USO, gravarUso, registrarUso, usoDoMes } from "../../src/lib/outbound/uso-do-banco";

/** Lock do banco, diário e medidor: o que se perdia entre processos ou com a rede caindo no meio. */

let db: PGlite;
let real: SqlClient;

// Um PGlite só para o arquivo inteiro, com folga para subir quando a máquina está carregada.
beforeAll(async () => {
  db = await PGlite.create();
  real = createPgliteSqlClient(db);
  await ensureSchema(real);
}, 30_000);
afterAll(async () => {
  await db.close();
});
beforeEach(async () => {
  await real.query("DELETE FROM outbound_locks");
  await real.query("DELETE FROM outbound_documents");
});

describe("lock no banco", () => {
  it("resposta perdida no acquire: a repetição do MESMO dono pega o lock que já era dele", async () => {
    let derrubar = true;
    // Como o cliente do Neon: cada consulta passa pelo `withNetworkRetry`; a primeira executa no servidor
    // e a resposta se perde no caminho.
    const client: SqlClient = {
      query: (text, params) =>
        withNetworkRetry(
          async () => {
            const linhas = await real.query(text, params);
            if (derrubar && /outbound_locks/.test(text)) {
              derrubar = false;
              const e = new Error("fetch failed") as Error & { cause?: unknown };
              e.cause = { code: "UND_ERR_HEADERS_TIMEOUT" };
              throw e;
            }
            return linhas as never;
          },
          { baseMs: 1 },
        ),
      transaction: (s) => real.transaction(s),
    };
    expect(await acquireDbLock(client, "outbound", "maquina:123:abcd", 600_000)).toBe(true);
    expect(await real.query("SELECT holder FROM outbound_locks")).toEqual([{ holder: "maquina:123:abcd" }]);
    // Outro dono continua de fora enquanto o lock está vivo.
    expect(await acquireDbLock(real, "outbound", "maquina:456:efgh", 600_000)).toBe(false);
  });

  it("renovar estica o prazo de quem é dono e avisa quem já perdeu", async () => {
    expect(await acquireDbLock(real, "outbound", "a", 50)).toBe(true);
    expect(await renewDbLock(real, "outbound", "a", 600_000)).toBe(true);
    // Renovado: o prazo curto não vale mais, e outro dono não entra.
    await new Promise((r) => setTimeout(r, 80));
    expect(await acquireDbLock(real, "outbound", "b", 600_000)).toBe(false);
    // Vencido de verdade e roubado: a renovação do antigo dono diz que ele perdeu.
    await real.query("UPDATE outbound_locks SET expires_at = now() - interval '1 second'");
    expect(await acquireDbLock(real, "outbound", "b", 600_000)).toBe(true);
    expect(await renewDbLock(real, "outbound", "a", 600_000)).toBe(false);
    await releaseDbLock(real, "outbound", "b");
  });

  it("quem perdeu o lock no meio do trabalho não grava mais nada (a leitura continua)", async () => {
    const client = comGuardaDoLock(real);
    const store = createPgStore(client, "/tmp/outbound-lock-teste");
    expect(await acquireDbLock(real, "outbound", "lento", 600_000)).toBe(true);
    let chegouAoFim = false;
    const trabalho = comLockRenovado(
      real,
      "outbound",
      "lento",
      async () => {
        await store.saveDemands([{ id: "d1" } as never]); // ainda dono: grava
        // O prazo vence e outro comando assume o lock enquanto este espera a rede.
        await real.query("UPDATE outbound_locks SET expires_at = now() - interval '1 second'");
        expect(await acquireDbLock(real, "outbound", "seguinte", 600_000)).toBe(true);
        await new Promise((r) => setTimeout(r, 60)); // a renovação (a cada 10 ms aqui) descobre a perda
        expect(await store.demands()).toHaveLength(1); // ler pode
        await store.saveDemands([]); // regravar a coleção com a foto velha, não
        chegouAoFim = true;
      },
      { renovarMs: 10 },
    );
    await expect(trabalho).rejects.toBeInstanceOf(LockPerdido);
    expect(chegouAoFim).toBe(false);
    expect(await store.demands()).toHaveLength(1);
    // Fora de `runExclusive` (uma leitura de tela, um script sem lock) a guarda não interfere.
    await store.saveDemands([]);
    expect(await store.demands()).toHaveLength(0);
  });
});

describe("diário de atividades", () => {
  it("cada registro é UM insert no fim da coleção, sem reler nem regravar o diário", async () => {
    const consultas: string[] = [];
    const espiao: SqlClient = {
      query: (text, params) => {
        consultas.push(text);
        return real.query(text, params);
      },
      transaction: (s) => {
        consultas.push("TRANSACAO");
        return real.transaction(s);
      },
    };
    const store = createPgStore(espiao, "/tmp/outbound-lock-teste");
    await logAgentActivity(store, { actor: "console", kind: "sugestao", summary: "primeira" });
    await logAgentActivity(store, { actor: "console", kind: "sugestao", summary: "segunda" });
    expect(consultas).toHaveLength(2);
    expect(consultas.every((c) => /^\s*INSERT INTO outbound_documents/.test(c))).toBe(true);
    // O formato e a ordem que as telas leem são os mesmos.
    const lidas = await store.agentActivities();
    expect(lidas.map((a) => a.summary)).toEqual(["primeira", "segunda"]);
    expect(lidas[0]).toMatchObject({ actor: "console", kind: "sugestao" });
    expect(typeof lidas[0]?.id).toBe("string");
    expect(typeof lidas[0]?.at).toBe("string");
  });
});

describe("medidor de uso: dois processos no mesmo arquivo", () => {
  const AGORA = new Date("2026-12-20T12:00:00Z");

  it("com a trava ocupada o pendente NÃO é descartado; liberada, ele soma em cima do que o outro gravou", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "uso-trava-"));
    registrarUso(dir, 1000, AGORA);
    // Outro processo está no meio de ler, somar e gravar.
    writeFileSync(path.join(dir, ".uso-do-banco.lock"), "");
    gravarUso(dir, AGORA);
    expect(() => readFileSync(path.join(dir, ARQUIVO_DE_USO), "utf8")).toThrow();
    expect(usoDoMes(dir, AGORA)).toMatchObject({ bytes: 1000, consultas: 1 });
    // O outro termina: gravou 300 e soltou a trava.
    writeFileSync(path.join(dir, ARQUIVO_DE_USO), JSON.stringify({ "2026-12": { bytes: 300, consultas: 2 } }));
    unlinkSync(path.join(dir, ".uso-do-banco.lock"));
    gravarUso(dir, AGORA);
    expect(JSON.parse(readFileSync(path.join(dir, ARQUIVO_DE_USO), "utf8"))["2026-12"]).toMatchObject({
      bytes: 1300,
      consultas: 3,
    });
    expect(usoDoMes(dir, AGORA)).toMatchObject({ bytes: 1300, consultas: 3 });
  });
});

describe("lock de arquivo: token, roubo por rename e liberação conferida", () => {
  const pasta = () => mkdtempSync(path.join(tmpdir(), "lock-arquivo-"));
  const envelhecer = (arquivo: string) => {
    const velho = new Date(Date.now() - 60 * 60_000);
    utimesSync(arquivo, velho, velho);
  };

  it("o lock grava um token e some no fim; um lock vencido de outro processo é assumido", async () => {
    const dir = pasta();
    const lock = path.join(dir, ".lock");
    writeFileSync(lock, JSON.stringify({ pid: 1, label: "antigo", token: "token-antigo" }));
    envelhecer(lock);
    let dentro = "";
    await runExclusive("teste", async () => void (dentro = readFileSync(lock, "utf8")), dir);
    const lido = JSON.parse(dentro) as { token: string; label: string };
    expect(lido.label).toBe("teste");
    expect(lido.token).not.toBe("token-antigo");
    expect(existsSync(lock)).toBe(false);
    // nada do roubo fica para trás
    expect(readdirSync(dir).filter((f) => f.includes("vencido"))).toEqual([]);
  });

  it("dois processos diante do mesmo lock vencido: só um entra por vez", async () => {
    const dir = pasta();
    const lock = path.join(dir, ".lock");
    writeFileSync(lock, JSON.stringify({ pid: 1, label: "antigo", token: "token-antigo" }));
    envelhecer(lock);
    let dentroAgora = 0;
    let maximo = 0;
    const trabalho = async () => {
      dentroAgora += 1;
      maximo = Math.max(maximo, dentroAgora);
      await new Promise((ok) => setTimeout(ok, 30));
      dentroAgora -= 1;
    };
    await Promise.all([1, 2, 3].map((n) => runExclusive(`p${n}`, trabalho, dir)));
    expect(maximo).toBe(1);
    expect(existsSync(lock)).toBe(false);
  });

  it("quem perdeu o lock (venceu e outro assumiu) não apaga o lock do novo dono ao terminar", async () => {
    const dir = pasta();
    const lock = path.join(dir, ".lock");
    await runExclusive(
      "lento",
      async () => {
        // O lock deste processo venceu e outro processo assumiu: o arquivo agora é do outro.
        writeFileSync(lock, JSON.stringify({ pid: 2, label: "novo-dono", token: "token-do-outro" }));
      },
      dir,
    );
    expect(existsSync(lock)).toBe(true);
    expect(JSON.parse(readFileSync(lock, "utf8"))).toMatchObject({ token: "token-do-outro" });
  });
});
