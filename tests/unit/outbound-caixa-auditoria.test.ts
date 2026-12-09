// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  gravarCursor,
  passada,
  registrarNaCaixa,
  type DepsDaPassada,
  type SessaoDaCaixa,
} from "../../src/lib/outbound/caixa";
import { openStore, type OutboundStore } from "../../src/lib/outbound/store";
import type { InboxItem, SendRecord } from "../../src/lib/outbound/types";
import { CaixaFalsa, CONTATOS, ENVIOS, msg, PROPRIO } from "../fixtures/caixa/base";

/**
 * Defeitos da auditoria de segurança do vigia da caixa (ADR-029):
 * C1 falha ao gravar não pode perder mensagem; C2 memória velha não pode fazer o
 * cursor passar por cima de resposta ou bounce de envio recente; M1 texto guardado
 * sem e-mail nem telefone. Tudo com base e mensagens inventadas.
 */

interface Cena {
  store: OutboundStore;
  deps: DepsDaPassada;
  relogio: { agora: Date };
}

async function cena(agora: string, sends: SendRecord[] = ENVIOS): Promise<Cena> {
  const dir = mkdtempSync(path.join(tmpdir(), "outbound-caixa-auditoria-"));
  const store = openStore(dir);
  await store.saveContacts(structuredClone(CONTATOS));
  await store.saveSends(structuredClone(sends));
  const relogio = { agora: new Date(agora) };
  return {
    store,
    relogio,
    deps: { store, exclusivo: (fn) => fn(), agora: () => relogio.agora, enderecoProprio: PROPRIO },
  };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("C1: falha ao gravar não perde a mensagem", () => {
  it("lock ocupado na MESMA sessão do vigia: o cursor não anda, gravarCursor não salva o UID perdido e a próxima passada grava o descadastro", async () => {
    const c = await cena("2026-12-08T12:00:00Z");
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "pessoal-sem-relacao")] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao); // primeira leitura: cursor gravado no UID 1
    expect((await c.store.caixaEstado())[0]?.entrada).toEqual({ uidValidity: "100", ultimoUid: 1 });

    caixa.pastas.entrada.mensagens.push(msg(2, "descadastro-claro"));
    const ocupado: DepsDaPassada = {
      ...c.deps,
      exclusivo: () => Promise.reject(new Error("outro comando outbound está rodando")),
    };
    await expect(passada(caixa, ocupado, sessao)).rejects.toThrow("outro comando");
    // a memória do vigia continua antes da mensagem não gravada
    expect(sessao.caixa?.entrada?.ultimoUid).toBe(1);

    // o vigia encerra aqui: o cursor salvo não pode pular o descadastro
    await gravarCursor(c.deps, sessao);
    expect((await c.store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(1);

    // a nova tentativa (mesma sessão, como no laço do vigia) relê o UID 2 e aplica a supressão
    const r = await passada(caixa, c.deps, sessao);
    expect(r).toMatchObject({ vistas: 1, gravadas: 1 });
    expect((await c.store.suppressions()).map((s) => s.reason)).toEqual(["unsubscribe"]);
    expect((await c.store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(2);
  });

  it("banco fora no meio da gravação: nada avança, e a repetição completa sem duplicar", async () => {
    const c = await cena("2026-12-08T12:00:00Z");
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "pessoal-sem-relacao")] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao);
    caixa.pastas.entrada.mensagens.push(msg(2, "resposta-citacao-gmail"), msg(3, "bounce-gmail"));

    const saveInbox = c.store.saveInbox.bind(c.store);
    let quebrado = true;
    c.store.saveInbox = async (itens: InboxItem[]) => {
      if (quebrado) throw new Error("conexão com o banco recusada");
      return saveInbox(itens);
    };
    await expect(passada(caixa, c.deps, sessao)).rejects.toThrow("banco");
    expect(sessao.caixa?.entrada?.ultimoUid).toBe(1);
    expect((await c.store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(1);

    quebrado = false;
    const r = await passada(caixa, c.deps, sessao);
    expect(r).toMatchObject({ vistas: 2, gravadas: 2 });
    expect((await c.store.inbox()).map((i) => i.tipo)).toEqual(["resposta", "bounce"]);
    // a supressão do bounce já tinha entrado na primeira tentativa: não duplica
    expect(await c.store.suppressions()).toHaveLength(1);
    expect((await c.store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(3);
  });
});

describe("C2: estado em memória velho não faz o cursor passar por cima", () => {
  const semCarla = ENVIOS.filter((s) => s.contactId !== "carla");
  const semJoana = ENVIOS.filter((s) => s.contactId !== "joana");

  it("carta sai às 11:01, memória das 11:00, resposta em conversa nova às 11:04: é lida e para a sequência", async () => {
    const c = await cena("2026-12-08T11:00:00Z", semCarla);
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao); // carrega o estado às 11:00

    const carla = ENVIOS.find((s) => s.contactId === "carla") as SendRecord;
    await c.store.saveSends([...semCarla, { ...carla, sentAt: "2026-12-08T11:01:00Z" }]);
    caixa.pastas.entrada.mensagens.push(msg(1, "resposta-conversa-nova", "2026-12-08T11:04:00Z"));
    c.relogio.agora = new Date("2026-12-08T11:05:00Z"); // dentro da validade de 10 minutos

    const r = await passada(caixa, c.deps, sessao);
    expect(r.contagem).toMatchObject({ ignorar: 0, resposta: 1 });
    expect((await c.store.inbox())[0]).toMatchObject({ contactId: "carla", sendId: "s-carla-1", tipo: "resposta" });
  });

  it("bounce de servidor sem In-Reply-To nem References para envio mais novo que a memória: é sondado, lido e suprime", async () => {
    const c = await cena("2026-12-08T11:00:00Z", semJoana);
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao);

    const joana = ENVIOS.find((s) => s.contactId === "joana") as SendRecord;
    await c.store.saveSends([...semJoana, { ...joana, sentAt: "2026-12-08T11:01:00Z" }]);
    caixa.pastas.entrada.mensagens.push(msg(1, "bounce-postfix-sem-vinculo", "2026-12-08T11:02:00Z"));
    c.relogio.agora = new Date("2026-12-08T11:03:00Z");

    const r = await passada(caixa, c.deps, sessao);
    expect(r.contagem).toMatchObject({ ignorar: 0, bounce: 1 });
    // a sonda foi ao servidor uma vez só, e só depois do vínculo provado a mensagem foi baixada
    expect(caixa.chamadas.filter((x) => x.startsWith("sondar"))).toEqual(["sondar:entrada:1"]);
    expect(caixa.chamadas).toContain("baixar:entrada:1");
    expect((await c.store.suppressions()).map((s) => s.reason)).toEqual(["hard_bounce"]);
    expect((await c.store.sends()).find((s) => s.id === "s-joana-1")?.status).toBe("bounced");
  });

  it("mensagem pessoal que chega depois da carga: recarrega uma vez e continua sem corpo baixado, sem gravação e sem log", async () => {
    const c = await cena("2026-12-08T11:00:00Z");
    const saidas = (["log", "info", "warn", "error", "debug"] as const).map((nivel) =>
      vi.spyOn(console, nivel).mockImplementation(() => {}),
    );
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao);
    const lerEnvios = vi.spyOn(c.store, "sends");

    caixa.pastas.entrada.mensagens.push(
      msg(1, "pessoal-sem-relacao", "2026-12-08T11:02:00Z"),
      msg(2, "pessoal-sem-relacao", "2026-12-08T11:03:00Z"),
    );
    c.relogio.agora = new Date("2026-12-08T11:04:00Z");
    const r = await passada(caixa, c.deps, sessao);

    expect(r.contagem.ignorar).toBe(2);
    expect(lerEnvios).toHaveBeenCalledTimes(1); // uma carga basta para a passada inteira
    expect(caixa.chamadas.filter((x) => x.startsWith("baixar") || x.startsWith("sondar"))).toEqual([]);
    expect(await c.store.inbox()).toEqual([]);
    expect(sessao.caixa?.entrada?.ultimoUid).toBe(2);
    for (const saida of saidas) expect(saida).not.toHaveBeenCalled();
  });

  it("sem conseguir recarregar o estado, o cursor não passa por cima da mensagem", async () => {
    const c = await cena("2026-12-08T11:00:00Z", semCarla);
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao);

    caixa.pastas.entrada.mensagens.push(msg(1, "resposta-conversa-nova", "2026-12-08T11:04:00Z"));
    c.relogio.agora = new Date("2026-12-08T11:05:00Z");
    const sends = c.store.sends.bind(c.store);
    c.store.sends = () => Promise.reject(new Error("banco fora do ar"));
    await expect(passada(caixa, c.deps, sessao)).rejects.toThrow("banco fora do ar");
    expect(sessao.caixa?.entrada?.ultimoUid).toBe(0);
    expect((await c.store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(0);

    c.store.sends = sends;
    const carla = ENVIOS.find((s) => s.contactId === "carla") as SendRecord;
    await c.store.saveSends([...semCarla, { ...carla, sentAt: "2026-12-08T11:01:00Z" }]);
    const r = await passada(caixa, c.deps, sessao);
    expect(r.contagem.resposta).toBe(1);
  });
});

describe("M1: texto guardado sem e-mail nem telefone", () => {
  it("resposta intercalada (texto inteiro como reserva) guarda a citação com o endereço mascarado", async () => {
    const c = await cena("2026-12-08T12:00:00Z");
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "resposta-inline")] } });
    await passada(caixa, c.deps, {}, { gravarSempre: true });
    const doc = (await c.store.inbox())[0] as InboxItem;
    expect(doc.tipo).toBe("resposta");
    expect(doc.texto).toContain("Planilha, e é o que mais me toma tempo.");
    expect(doc.texto).toContain("[e-mail]");
    expect(doc.texto).not.toContain("@");
  });

  it("ausência e resposta: e-mail e telefone do texto bruto viram marcador; data e valores ficam", async () => {
    const c = await cena("2026-12-08T12:00:00Z");
    const texto = [
      "Estou de férias até 05/01/2027 (de 2026-12-08 a 2027-01-04).",
      "Urgências: falar com a equipe em expedicao.fixture@logistica-norte.example.com",
      "ou pelo telefone +55 11 98765-4321, (11) 3456-7890 ou 11987654321.",
      "Orçamento de R$ 10.000.000 aprovado.",
    ].join("\n");
    await registrarNaCaixa(
      c.store,
      [
        {
          classificacao: { tipo: "ausencia", sendId: "s-diego-1", contactId: "diego", texto, revisar: false },
          messageId: "<ausencia-mascara@mail.example.com>",
          assunto: "Resposta automática: fale com suporte.fixture@logistica-norte.example.com",
          recebidaEm: "2026-12-08T11:00:00Z",
          enderecos: [],
        },
        {
          classificacao: {
            tipo: "resposta",
            sendId: "s-ana-1",
            contactId: "ana",
            texto: "Me liga no 98765-4321 ou escreve para ana.pessoal@correio.example.org",
            revisar: false,
            conversaNova: false,
          },
          messageId: "<resposta-mascara@mail.example.com>",
          assunto: "Re: coleta",
          recebidaEm: "2026-12-08T11:01:00Z",
          enderecos: [],
        },
      ],
      new Date("2026-12-08T12:00:00Z"),
    );
    const [ausencia, resposta] = (await c.store.inbox()) as [InboxItem, InboxItem];
    // o Message-ID recebido é a chave de dedupe; texto e assunto não podem levar contato de ninguém
    const tudo = JSON.stringify((await c.store.inbox()).map((i) => [i.assunto, i.texto]));
    expect(tudo).not.toContain("@");
    expect(tudo).not.toMatch(/98765|3456-7890|11987654321/);
    expect(ausencia.texto).toContain("[e-mail]");
    expect(ausencia.texto.match(/\[telefone\]/g)).toHaveLength(3);
    expect(ausencia.texto).toContain("05/01/2027");
    expect(ausencia.texto).toContain("2026-12-08 a 2027-01-04");
    expect(ausencia.texto).toContain("R$ 10.000.000");
    expect(ausencia.assunto).toBe("Resposta automática: fale com [e-mail]");
    expect(resposta.texto).toBe("Me liga no [telefone] ou escreve para [e-mail]");
  });
});
