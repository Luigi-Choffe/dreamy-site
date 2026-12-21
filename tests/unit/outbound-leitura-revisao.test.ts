// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { passada, type DepsDaPassada, type SessaoDaCaixa } from "../../src/lib/outbound/caixa";
import { comSinalDeMudanca, gravacoesDoProcesso } from "../../src/lib/outbound/sinal-de-mudanca";
import type { SqlClient } from "../../src/lib/outbound/sql";
import { openStore } from "../../src/lib/outbound/store";
import { criarLeitura, PAUSA_ECONOMICA_MS, type LeituraDoStore } from "../../src/lib/outbound/store-leitura";
import type { SendRecord } from "../../src/lib/outbound/types";
import { CaixaFalsa, CONTATOS, ENVIOS, msg, PROPRIO } from "../fixtures/caixa/base";

/**
 * Leitura com memória: o que ela não pode fazer nunca (falha 22). Servir dado
 * velho depois de uma gravação desta máquina ou deste processo, derrubar a
 * página quando o banco não responde, e entregar a foto de antes a quem
 * conferiu depois.
 */

function base(dados: { demands: unknown[]; sends: unknown[] }): LeituraDoStore {
  const naoUsado = async () => [];
  return new Proxy({} as LeituraDoStore, {
    get: (_t, nome: string) =>
      nome === "demands"
        ? async () => structuredClone(dados.demands)
        : nome === "sends"
          ? async () => structuredClone(dados.sends)
          : naoUsado,
  });
}

describe("leitura com memória: gravação local sempre conta", () => {
  it("modo econômico: o sinal local faz conferir; sem sinal, só depois da pausa longa", async () => {
    const dados = { demands: [{ id: "d1" }], sends: [{ id: "s1" }] };
    let sinal = "a";
    let agora = 1_000_000;
    let consultas = 0;
    const leitura = criarLeitura({
      base: base(dados),
      impressoes: async () => {
        consultas += 1;
        return new Map([
          ["demands", String(dados.demands.length)],
          ["sends", String(dados.sends.length)],
        ]);
      },
      lerSinal: async () => sinal,
      conferirAposMs: 30 * 60_000,
      economia: () => true,
      agora: () => agora,
    });
    expect(await leitura.demands()).toHaveLength(1);
    expect(await leitura.sends()).toHaveLength(1);
    expect(consultas).toBe(1);
    // Sem gravação local, a economia vale: 5 h depois, nenhuma ida ao banco.
    agora += 5 * 60 * 60_000;
    expect(await leitura.demands()).toHaveLength(1);
    expect(consultas).toBe(1);
    // Gravação desta máquina (o sinal mudou): confere e mostra o dado novo, mesmo em economia.
    dados.demands.push({ id: "d2" });
    dados.sends.push({ id: "s2" });
    sinal = "b";
    expect(await leitura.demands()).toHaveLength(2);
    expect(await leitura.sends()).toHaveLength(2);
    expect(consultas).toBe(2);
    // Gravação de FORA (sem sinal): em economia só aparece depois da pausa longa.
    dados.demands.push({ id: "d3" });
    agora += 60 * 60_000;
    expect(await leitura.demands()).toHaveLength(2);
    agora += PAUSA_ECONOMICA_MS;
    expect(await leitura.demands()).toHaveLength(3);
  });

  it("sem sinal gravável (hospedado): a gravação do próprio processo aparece na leitura seguinte", async () => {
    const dados = { demands: [{ id: "d1" }], sends: [] as unknown[] };
    let agora = 1_000_000;
    let gravacoes = 0;
    let consultas = 0;
    const leitura = criarLeitura({
      base: base(dados),
      impressoes: async () => {
        consultas += 1;
        return new Map([["demands", String(dados.demands.length)]]);
      },
      lerSinal: async () => null, // disco só de leitura
      conferirAposMs: 60_000,
      gravacoes: () => gravacoes,
      agora: () => agora,
    });
    expect(await leitura.demands()).toHaveLength(1);
    // A action grava: o contador do processo anda, o arquivo de sinal não.
    dados.demands.push({ id: "d2" });
    gravacoes += 1;
    agora += 1000;
    expect(await leitura.demands()).toHaveLength(2);
    expect(consultas).toBe(2);
    // Sem gravação nova, volta a responder da memória.
    agora += 1000;
    expect(await leitura.demands()).toHaveLength(2);
    expect(consultas).toBe(2);
  });

  it("o cliente SQL conta cada gravação na memória do processo (e leitura não conta)", async () => {
    const cliente: SqlClient = { query: async () => [], transaction: async () => undefined };
    const comSinal = comSinalDeMudanca(cliente, async () => {
      throw new Error("disco só de leitura");
    });
    const antes = gravacoesDoProcesso();
    await comSinal.query("SELECT 1");
    expect(gravacoesDoProcesso()).toBe(antes);
    await comSinal.query("INSERT INTO outbound_documents VALUES (1)").catch(() => undefined);
    expect(gravacoesDoProcesso()).toBe(antes + 1);
    await comSinal.transaction([{ text: "DELETE FROM outbound_documents" }]).catch(() => undefined);
    expect(gravacoesDoProcesso()).toBe(antes + 2);
    // O lock não é dado: não conta.
    await comSinal.query("DELETE FROM outbound_locks WHERE name = $1", ["x"]);
    expect(gravacoesDoProcesso()).toBe(antes + 2);
  });
});

describe("leitura com memória: banco fora e carga em curso", () => {
  it("falha na consulta das impressões: serve a memória, diz desde quando e tenta de novo com recuo", async () => {
    const dados = { demands: [{ id: "d1" }], sends: [] as unknown[] };
    let agora = 1_000_000;
    let fora = false;
    let consultas = 0;
    const leitura = criarLeitura({
      base: base(dados),
      impressoes: async () => {
        consultas += 1;
        if (fora) throw new Error("HTTP 402");
        return new Map([["demands", String(dados.demands.length)]]);
      },
      lerSinal: async () => "a",
      conferirAposMs: 60_000,
      agora: () => agora,
    });
    expect(await leitura.demands()).toHaveLength(1);
    const conferido = leitura.situacao().conferidoEm;
    expect(leitura.situacao().falha).toBeUndefined();
    fora = true;
    agora += 61_000;
    // Não derruba a página: sai o que está em memória, marcado como não conferido.
    expect(await leitura.demands()).toHaveLength(1);
    expect(leitura.situacao()).toMatchObject({ conferidoEm: conferido, falha: { erro: "HTTP 402", desde: agora } });
    expect(consultas).toBe(2);
    // Dentro do recuo não martela o banco.
    agora += 10_000;
    expect(await leitura.demands()).toHaveLength(1);
    expect(consultas).toBe(2);
    // Passado o recuo tenta de novo; com o banco de volta, a falha some e o dado novo aparece.
    dados.demands.push({ id: "d2" });
    fora = false;
    agora += 30_000;
    expect(await leitura.demands()).toHaveLength(2);
    expect(leitura.situacao().falha).toBeUndefined();
    expect(leitura.situacao().conferidoEm).toBe(agora);
  });

  it("sem nada em memória, a falha sobe (não há o que servir); e conferência FORÇADA que falha também", async () => {
    let fora = true;
    const dados = { demands: [{ id: "d1" }], sends: [] as unknown[] };
    const leitura = criarLeitura({
      base: base(dados),
      impressoes: async () => {
        if (fora) throw new Error("HTTP 402");
        return new Map([["demands", "1"]]);
      },
      lerSinal: async () => "a",
      conferirAposMs: 60_000,
    });
    await expect(leitura.demands()).rejects.toThrow("HTTP 402");
    fora = false;
    expect(await leitura.demands()).toHaveLength(1);
    // O vigia desconfia de uma mensagem e força: se o banco não responde, ele NÃO pode triar com a memória.
    fora = true;
    leitura.forcar();
    await expect(leitura.demands()).rejects.toThrow(/conferência forçada/);
  });

  it("carga em curso de antes da gravação não é entregue a quem conferiu depois, nem fica na memória", async () => {
    const dados = { demands: [{ id: "d1" }], sends: [] as unknown[] };
    let sinal = "a";
    let soltar: (() => void) | null = null;
    let cargas = 0;
    const lenta = new Proxy({} as LeituraDoStore, {
      get: (_t, nome: string) => async () => {
        if (nome !== "demands") return [];
        cargas += 1;
        const foto = structuredClone(dados.demands);
        if (cargas === 1) {
          await new Promise<void>((r) => {
            soltar = r;
          });
        }
        return foto;
      },
    });
    const leitura = criarLeitura({
      base: lenta,
      impressoes: async () => new Map([["demands", String(dados.demands.length)]]),
      lerSinal: async () => sinal,
      conferirAposMs: 60_000,
    });
    const antes = leitura.demands(); // o palco ao vivo começa a carregar
    await new Promise((r) => setTimeout(r, 10));
    dados.demands.push({ id: "d2" });
    sinal = "b"; // a action grava
    const depois = leitura.demands(); // a página relê depois da action
    await new Promise((r) => setTimeout(r, 10));
    (soltar as (() => void) | null)?.();
    expect(await antes).toHaveLength(1);
    expect(await depois).toHaveLength(2);
    // A carga antiga terminou por último, mas não passou por cima da nova na memória.
    expect(await leitura.demands()).toHaveLength(2);
    expect(cargas).toBe(2);
  });
});

describe("vigia da caixa: a resposta de quem acabou de receber a carta não se perde", () => {
  async function rodar(economia: boolean) {
    const dir = mkdtempSync(path.join(tmpdir(), "vigia-economia-"));
    const store = openStore(dir);
    const semCarla = ENVIOS.filter((s) => s.contactId !== "carla");
    await store.saveContacts(structuredClone(CONTATOS));
    await store.saveSends(structuredClone(semCarla));
    const relogio = { agora: new Date("2026-12-08T11:00:00Z") };
    let sinal = "a";
    const leitura = criarLeitura({
      base: store,
      impressoes: async () => new Map([["sends", JSON.stringify(await store.sends()).length.toString()]]),
      lerSinal: async () => sinal,
      conferirAposMs: 30 * 60_000,
      economia: () => economia,
      agora: () => relogio.agora.getTime(),
    });
    const deps: DepsDaPassada = {
      store,
      leitura,
      exclusivo: (fn) => fn(),
      agora: () => relogio.agora,
      enderecoProprio: PROPRIO,
    };
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, deps, sessao); // base carregada às 11:00
    // 11:01: o envio sai e toca o sinal local. 11:04: ela responde em conversa nova.
    const carla = ENVIOS.find((s) => s.contactId === "carla") as SendRecord;
    await store.saveSends([...semCarla, { ...carla, sentAt: "2026-12-08T11:01:00Z" }]);
    sinal = "b";
    caixa.pastas.entrada.mensagens.push(msg(1, "resposta-conversa-nova", "2026-12-08T11:04:00Z"));
    relogio.agora = new Date("2026-12-08T11:05:00Z");
    const r = await passada(caixa, deps, sessao);
    return { r, inbox: await store.inbox() };
  }

  it.each([
    ["modo normal", false],
    ["modo econômico", true],
  ])("%s: o sinal faz a base recarregar e a resposta é gravada", async (_nome, economia) => {
    const { r, inbox } = await rodar(economia);
    expect(r.contagem).toMatchObject({ ignorar: 0, resposta: 1 });
    expect(inbox).toHaveLength(1);
  });
});
