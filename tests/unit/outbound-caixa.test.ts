// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BATIMENTO_NO_STORE_MS,
  LEITURA_DIRETA_MS,
  TENTATIVAS_POR_MENSAGEM,
  passada,
  registrarNaCaixa,
  statusDaCaixa,
  type DepsDaPassada,
  type SessaoDaCaixa,
} from "../../src/lib/outbound/caixa";
import {
  contatoParado,
  indexarEstado,
  sequenciaParada,
  TEXTO_DE_MENSAGEM_ILEGIVEL,
  vinculoPelosCabecalhos,
} from "../../src/lib/outbound/caixa-core";
import { ErroDaCaixaImap, ErroDaMensagemImap } from "../../src/lib/outbound/caixa-imap";
import { createPgliteSqlClient, ensureSchema } from "../../src/lib/outbound/sql";
import { createPgStore } from "../../src/lib/outbound/store-pg";
import { openStore, type OutboundStore } from "../../src/lib/outbound/store";
import type { CaixaEstado, Enrollment, InboxItem } from "../../src/lib/outbound/types";
import { CaixaFalsa, CONTATOS, ENVIOS, envio, idNosso, msg, PROPRIO } from "../fixtures/caixa/base";

const AGORA = new Date("2026-12-08T12:00:00Z");

interface Cena {
  dir: string;
  store: OutboundStore;
  deps: DepsDaPassada;
  /** Quantas vezes a gravação entrou no lock. */
  locks: { n: number };
  relogio: { agora: Date };
}

async function cena(): Promise<Cena> {
  const dir = mkdtempSync(path.join(tmpdir(), "outbound-caixa-"));
  const store = openStore(dir);
  await store.saveContacts(structuredClone(CONTATOS));
  await store.saveSends(structuredClone(ENVIOS));
  const locks = { n: 0 };
  const relogio = { agora: AGORA };
  return {
    dir,
    store,
    locks,
    relogio,
    deps: {
      store,
      exclusivo: async (fn) => {
        locks.n += 1;
        return fn();
      },
      agora: () => relogio.agora,
      enderecoProprio: PROPRIO,
    },
  };
}

function ativa(id: string, contactId: string): Enrollment {
  return {
    id,
    contactId,
    campaignSlug: "cartas-lote-fixture",
    status: "active",
    nextStep: 1,
    createdAt: "2026-12-01T12:00:00Z",
  };
}

function tudoNoDisco(dir: string): string {
  return readdirSync(dir)
    .map((f) => readFileSync(path.join(dir, f), "utf8"))
    .join("\n");
}

beforeEach(() => {
  // o log estruturado do vigia não polui a saída dos testes (os testes de privacidade conferem o que ele escreve)
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("store: coleções inbox e caixa", () => {
  const doc: InboxItem = {
    id: "i1",
    contactId: "ana",
    letterId: "carta-ana",
    sendId: "s-ana-2",
    recebidaEm: "2026-12-08T11:00:00Z",
    assunto: "Re: recebimento em três armazéns",
    texto: "Faz sentido sim.",
    messageId: "<resposta-1@mail.example.com>",
    tipo: "resposta",
    revisar: false,
    registradaEm: "2026-12-08T11:00:04Z",
  };
  const estado: CaixaEstado = {
    id: "caixa",
    entrada: { uidValidity: "1700000001", ultimoUid: 42 },
    ultimaLeituraEm: "2026-12-08T11:00:04Z",
  };

  it("arquivos: default vazio, roundtrip e nenhuma coleção do motor é tocada", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "outbound-caixa-store-"));
    const store = openStore(dir);
    expect(await store.inbox()).toEqual([]);
    expect(await store.caixaEstado()).toEqual([]);
    await store.saveInbox([doc]);
    await store.saveCaixaEstado([estado]);
    expect(await store.inbox()).toEqual([doc]);
    expect(await store.caixaEstado()).toEqual([estado]);
    expect(readdirSync(dir).sort()).toEqual(["caixa.json", "inbox.json"]);
    expect(await store.sends()).toEqual([]);
  });

  it("Postgres: mesmas coleções em outbound_documents, sem DDL nova", async () => {
    const db = await PGlite.create();
    try {
      const client = createPgliteSqlClient(db);
      await ensureSchema(client);
      const store = createPgStore(client, "/tmp/outbound-caixa-pg");
      expect(await store.inbox()).toEqual([]);
      await store.saveInbox([
        doc,
        { ...doc, id: "i2", messageId: "<resposta-2@mail.example.com>", tipo: "ausencia", voltaEm: "2027-01-05" },
      ]);
      await store.saveCaixaEstado([estado]);
      expect((await store.inbox()).map((i) => i.id)).toEqual(["i1", "i2"]);
      expect((await store.inbox())[1]?.voltaEm).toBe("2027-01-05");
      expect(await store.caixaEstado()).toEqual([estado]);
      await store.saveCaixaEstado([{ ...estado, entrada: { uidValidity: "1700000001", ultimoUid: 50 } }]);
      expect((await store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(50);
      await ensureSchema(client);
      const linhas = await client.query<{ collection: string; n: number }>(
        "SELECT collection, count(*)::int AS n FROM outbound_documents GROUP BY collection ORDER BY collection",
      );
      expect(linhas).toEqual([
        { collection: "caixa", n: 1 },
        { collection: "inbox", n: 2 },
      ]);
    } finally {
      await db.close();
    }
    // Subir o PGlite leva segundos com a máquina carregada: o limite padrão de 5 s estourava na suíte inteira.
  }, 30_000);
});

describe("passada: cada tipo, do .eml ao store", () => {
  it("resposta de gente: grava só o que a pessoa escreveu, pára a sequência e não classifica interesse", async () => {
    const c = await cena();
    await c.store.saveEnrollments([ativa("e-ana", "ana"), ativa("e-bruno", "bruno")]);
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "resposta-citacao-gmail")] } });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });

    expect(r.contagem).toEqual({ ignorar: 0, resposta: 1, descadastro: 0, ausencia: 0, bounce: 0 });
    expect(r.gravadas).toBe(1);
    const inbox = await c.store.inbox();
    expect(inbox).toHaveLength(1);
    const doc = inbox[0] as InboxItem;
    expect(doc).toMatchObject({
      contactId: "ana",
      letterId: "carta-ana",
      sendId: "s-ana-2",
      tipo: "resposta",
      revisar: false,
      assunto: "Re: recebimento em três armazéns",
      messageId: "<cafixture0001anaprado@mail.gmail.example.com>",
      recebidaEm: "2026-12-08T11:00:00Z",
    });
    // O id como veio (com maiúsculas) fica num campo à parte, para os cabeçalhos da resposta ao lead.
    expect(doc.messageIdOriginal).toMatch(/^<CAFixture0001/);
    expect(doc.messageIdOriginal?.toLowerCase()).toBe(doc.messageId);
    expect(doc.texto).toContain("Consegue me mostrar como funciona na quinta de manhã?");
    expect(doc.texto).not.toContain("escreveu:");
    // o vigia nunca decide interesse nem rascunha
    expect(doc.classificacao).toBeUndefined();
    expect(doc.rascunho).toBeUndefined();
    expect(await c.store.replies()).toEqual([]);
    // documento sem e-mail de ninguém
    expect(JSON.stringify(doc)).not.toContain("@transportes-aurora");

    expect(sequenciaParada("carta-ana", { inbox })).toBe(true);
    expect(sequenciaParada("carta-bruno", { inbox })).toBe(false);
    const enrollments = await c.store.enrollments();
    expect(enrollments.find((e) => e.id === "e-ana")).toMatchObject({ status: "replied", stopReason: "reply" });
    expect(enrollments.find((e) => e.id === "e-bruno")?.status).toBe("active");
    // resposta não é supressão
    expect(await c.store.suppressions()).toEqual([]);
    expect((await c.store.contacts()).find((x) => x.id === "ana")?.status).toBe("active");

    expect(r.avisos).toEqual([
      { tipo: "resposta", primeiroNome: "Ana", empresa: "Transportes Aurora", revisar: false },
    ]);
    const atividades = await c.store.agentActivities();
    expect(atividades).toHaveLength(1);
    expect(atividades[0]).toMatchObject({ actor: "sistema", kind: "crm", refs: { contactId: "ana" } });
    expect(atividades[0]?.summary).not.toMatch(/@|[—–]/);
  });

  it("descadastro: supressão unsubscribe NA HORA, contato suprimido e toques seguintes cancelados", async () => {
    const c = await cena();
    await c.store.saveEnrollments([ativa("e-elisa", "elisa")]);
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "descadastro-claro")] } });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });

    expect(r.contagem.descadastro).toBe(1);
    const supressoes = await c.store.suppressions();
    expect(supressoes).toHaveLength(1);
    expect(supressoes[0]).toMatchObject({
      email: "elisa@distribuidora-leste.example.net",
      reason: "unsubscribe",
      origin: "caixa",
    });
    expect((await c.store.contacts()).find((x) => x.id === "elisa")?.status).toBe("suppressed");
    expect((await c.store.enrollments())[0]).toMatchObject({ status: "stopped", stopReason: "unsubscribe" });
    const inbox = await c.store.inbox();
    expect(inbox[0]).toMatchObject({ tipo: "descadastro", texto: "Por favor, não me escreva mais.", revisar: false });
    expect(sequenciaParada("carta-elisa", { inbox })).toBe(true);
    const eventos = await c.store.events();
    expect(eventos.map((e) => e.type)).toEqual(["suppressed"]);
    expect(eventos[0]).toMatchObject({ sendId: "s-elisa-1", campaignSlug: "cartas-lote-fixture" });
    expect(eventos[0]?.sourceKey).not.toContain("@");
    expect(r.avisos).toEqual([
      { tipo: "descadastro", primeiroNome: "Elisa", empresa: "Distribuidora Leste", revisar: false },
    ]);
  });

  it("descadastro ambíguo: resposta comum com revisar, sem suprimir ninguém", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "descadastro-ambiguo")] } });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r.contagem).toMatchObject({ resposta: 1, descadastro: 0 });
    expect((await c.store.inbox())[0]).toMatchObject({ tipo: "resposta", contactId: "fabio", revisar: true });
    expect(await c.store.suppressions()).toEqual([]);
    expect((await c.store.contacts()).find((x) => x.id === "fabio")?.status).toBe("active");
    expect(r.avisos[0]).toMatchObject({ tipo: "resposta", revisar: true });
    // mesmo sem supressão, é resposta de gente: a sequência pára
    expect(sequenciaParada("carta-fabio", { inbox: await c.store.inbox() })).toBe(true);
  });

  it("ausência: registra a data de volta, não pára a sequência e não avisa", async () => {
    const c = await cena();
    await c.store.saveEnrollments([ativa("e-diego", "diego")]);
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "ausencia-ferias"), msg(2, "ausencia-gmail-en")] },
    });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r.contagem.ausencia).toBe(2);
    const inbox = await c.store.inbox();
    expect(inbox.map((i) => [i.tipo, i.contactId, i.voltaEm])).toEqual([
      ["ausencia", "diego", "2027-01-05"],
      ["ausencia", "kleber", "2027-01-12"],
    ]);
    expect(inbox[0]?.assunto).toBe("Resposta automática: docas e agendamento");
    expect(sequenciaParada("carta-diego", { inbox })).toBe(false);
    expect((await c.store.enrollments())[0]?.status).toBe("active");
    expect(await c.store.suppressions()).toEqual([]);
    expect(r.avisos).toEqual([]);
    expect(await c.store.agentActivities()).toEqual([]);
  });

  it("bounce definitivo (Gmail e Microsoft): supressão hard_bounce imediata, envio marcado e sequência parada", async () => {
    const c = await cena();
    await c.store.saveEnrollments([ativa("e-gil", "gil"), ativa("e-helena", "helena")]);
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "bounce-gmail"), msg(2, "bounce-microsoft")] },
    });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r.contagem.bounce).toBe(2);
    const supressoes = await c.store.suppressions();
    expect(supressoes.map((s) => [s.email, s.reason])).toEqual([
      ["gil@nao-existe.example.com", "hard_bounce"],
      ["helena@grupo-oeste.example.com", "hard_bounce"],
    ]);
    const contatos = await c.store.contacts();
    expect(contatos.find((x) => x.id === "gil")?.status).toBe("suppressed");
    expect(contatos.find((x) => x.id === "helena")?.status).toBe("suppressed");
    const sends = await c.store.sends();
    expect(sends.find((s) => s.id === "s-gil-1")).toMatchObject({ status: "bounced", error: "DSN 5.1.1" });
    expect(sends.find((s) => s.id === "s-helena-1")).toMatchObject({ status: "bounced", error: "DSN 5.1.10" });
    expect(sends.find((s) => s.id === "s-ana-1")?.status).toBe("sent");
    expect((await c.store.enrollments()).map((e) => [e.status, e.stopReason])).toEqual([
      ["stopped", "bounce"],
      ["stopped", "bounce"],
    ]);
    const inbox = await c.store.inbox();
    expect(inbox.map((i) => [i.tipo, i.texto, i.bounce])).toEqual([
      ["bounce", "", { definitivo: true, status: "5.1.1" }],
      ["bounce", "", { definitivo: true, status: "5.1.10" }],
    ]);
    expect(sequenciaParada("carta-gil", { inbox })).toBe(true);
    expect((await c.store.events()).map((e) => e.type)).toEqual(["bounced", "suppressed", "bounced", "suppressed"]);
    // bounce não é resposta de gente: sem aviso no Mac
    expect(r.avisos).toEqual([]);
  });

  it("bounce temporário: só registra", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "bounce-gmail-temporario")] } });
    await passada(caixa, c.deps, {}, { gravarSempre: true });
    const inbox = await c.store.inbox();
    expect(inbox[0]).toMatchObject({
      tipo: "bounce",
      contactId: "igor",
      bounce: { definitivo: false, status: "4.4.1" },
      revisar: false,
    });
    expect(await c.store.suppressions()).toEqual([]);
    expect((await c.store.sends()).find((s) => s.id === "s-igor-1")?.status).toBe("sent");
    expect(sequenciaParada("carta-igor", { inbox })).toBe(false);
    expect((await c.store.events()).map((e) => e.type)).toEqual(["delivery_delayed"]);
  });

  it("DSN na pasta de spam: bounce sem vínculo no cabeçalho é sondado e só então baixado; resposta em spam que cita e-mail nosso é lida", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [] },
      spam: { uidValidity: "200", mensagens: [msg(7, "bounce-postfix-sem-vinculo"), msg(8, "resposta-citacao-gmail")] },
    });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r.contagem).toMatchObject({ bounce: 1, ignorar: 0, resposta: 1 });
    expect(caixa.chamadas).toEqual([
      "abrir:spam",
      "desde:spam",
      "cabecalhos:spam>6",
      "sondar:spam:7",
      "baixar:spam:7",
      "baixar:spam:8",
      "abrir:entrada",
      "desde:entrada",
      "cabecalhos:entrada>0",
    ]);
    expect((await c.store.suppressions()).map((s) => s.email)).toEqual(["joana@transportadora-sul.example.com"]);
    // O bounce da Joana e a resposta da Ana, que o filtro do provedor jogou no spam.
    expect((await c.store.inbox()).map((i) => i.contactId)).toEqual(["joana", "ana"]);
    expect((await c.store.caixaEstado())[0]).toMatchObject({
      spam: { uidValidity: "200", ultimoUid: 8 },
      entrada: { uidValidity: "100", ultimoUid: 0 },
    });
  });

  it("caixa sem pasta de spam: lê só a entrada", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "resposta-outlook")] },
      spam: null,
    });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r.contagem.resposta).toBe(1);
    expect((await c.store.caixaEstado())[0]?.spam).toBeUndefined();
  });
});

describe("privacidade: mensagem sem relação com envio nosso", () => {
  it("não é baixada, não é gravada e não aparece em log", async () => {
    const c = await cena();
    const saidas = (["log", "info", "warn", "error", "debug"] as const).map((nivel) =>
      vi.spyOn(console, nivel).mockImplementation(() => {}),
    );
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "pessoal-sem-relacao"), msg(2, "bounce-pessoal-sem-relacao")] },
    });
    const sessao: SessaoDaCaixa = {};
    const r = await passada(caixa, c.deps, sessao, { gravarSempre: true });

    expect(r.vistas).toBe(2);
    expect(r.contagem).toEqual({ ignorar: 2, resposta: 0, descadastro: 0, ausencia: 0, bounce: 0 });
    // o corpo nunca foi pedido ao servidor: da pessoal, só cabeçalhos; do relatório, só as partes de máquina
    expect(caixa.chamadas.filter((x) => x.startsWith("baixar"))).toEqual([]);
    expect(caixa.chamadas.filter((x) => x.startsWith("sondar"))).toEqual(["sondar:entrada:2"]);

    expect(await c.store.inbox()).toEqual([]);
    expect(await c.store.events()).toEqual([]);
    expect(await c.store.agentActivities()).toEqual([]);
    expect(await c.store.suppressions()).toEqual([]);
    // do que foi visto, o store só guarda o número do UID
    expect((await c.store.caixaEstado())[0]).toEqual({
      id: "caixa",
      entrada: { uidValidity: "100", ultimoUid: 2 },
      ultimaLeituraEm: AGORA.toISOString(),
    });
    const disco = tudoNoDisco(c.dir);
    for (const proibido of [
      "Marlene",
      "familia-fixture",
      "Almoço",
      "exame",
      "Segredo",
      "clube-fixture",
      "tesouraria",
      "mensalidade",
      "Recado-pessoal",
    ]) {
      expect(disco, proibido).not.toContain(proibido);
    }
    for (const saida of saidas) expect(saida).not.toHaveBeenCalled();
    // nem a memória do vigia guarda algo da mensagem
    expect(JSON.stringify(sessao.caixa)).not.toMatch(/Marlene|clube/);
  });

  it("o log de uma resposta nossa leva só ids e tipo: nem e-mail, nem assunto, nem texto", async () => {
    const c = await cena();
    const linhas: string[] = [];
    for (const nivel of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, nivel).mockImplementation((...args: unknown[]) => void linhas.push(args.map(String).join(" ")));
    }
    const caixa = new CaixaFalsa({
      entrada: {
        uidValidity: "100",
        mensagens: [msg(1, "resposta-citacao-gmail"), msg(2, "descadastro-claro"), msg(3, "bounce-gmail")],
      },
    });
    await passada(caixa, c.deps, {}, { gravarSempre: true });
    const log = linhas.join("\n");
    expect(log).toContain("outbound.caixa.registrada");
    expect(log).not.toMatch(/@/);
    expect(log).not.toMatch(/armazéns|planilha|escreva|Prado|Rocha/i);
  });
});

describe("idempotência e cursor", () => {
  it("rodar duas vezes não duplica nada (cursor) e reler tudo também não (dedupe por Message-ID)", async () => {
    const c = await cena();
    await c.store.saveEnrollments([ativa("e-elisa", "elisa")]);
    const mensagens = [
      msg(1, "resposta-citacao-gmail"),
      msg(2, "descadastro-claro"),
      msg(3, "bounce-gmail"),
      msg(4, "ausencia-ferias"),
    ];
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens } });
    const primeira = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(primeira.gravadas).toBe(4);
    const foto = {
      inbox: await c.store.inbox(),
      eventos: await c.store.events(),
      supressoes: await c.store.suppressions(),
      atividades: await c.store.agentActivities(),
    };

    // 2ª vez, sessão nova (como um novo `check`): o cursor não deixa reler
    caixa.chamadas.length = 0;
    const segunda = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(segunda).toMatchObject({ vistas: 0, gravadas: 0, duplicadas: 0 });
    expect(caixa.chamadas).toEqual(["abrir:spam", "abrir:entrada", "cabecalhos:entrada>4"]);

    // 3ª vez com o cursor apagado: relê as quatro, o dedupe segura tudo
    await c.store.saveCaixaEstado([]);
    const terceira = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(terceira).toMatchObject({ vistas: 4, gravadas: 0, duplicadas: 4 });
    expect(terceira.avisos).toEqual([]);
    expect(await c.store.inbox()).toEqual(foto.inbox);
    expect(await c.store.events()).toEqual(foto.eventos);
    expect(await c.store.suppressions()).toEqual(foto.supressoes);
    expect(await c.store.agentActivities()).toEqual(foto.atividades);
  });

  it("UIDVALIDITY mudou: relê do primeiro envio, sem duplicar, pega o que é novo e grava o cursor novo", async () => {
    const c = await cena();
    const antes = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(10, "pessoal-sem-relacao"), msg(11, "resposta-citacao-gmail")] },
    });
    await passada(antes, c.deps, {}, { gravarSempre: true });
    expect((await c.store.caixaEstado())[0]?.entrada).toEqual({ uidValidity: "100", ultimoUid: 11 });
    expect(await c.store.inbox()).toHaveLength(1);

    // o servidor renumerou a pasta: os mesmos e-mails com UID novos, mais uma resposta nova
    const depois = new CaixaFalsa({
      entrada: {
        uidValidity: "101",
        mensagens: [
          { ...msg(1, "pessoal-sem-relacao"), recebidaEm: "2026-11-01T10:00:00Z" },
          msg(2, "pessoal-sem-relacao"),
          msg(3, "resposta-citacao-gmail"),
          msg(4, "resposta-outlook"),
        ],
      },
    });
    const r = await passada(depois, c.deps, {}, { gravarSempre: true });
    expect(r.recomecos).toEqual([{ pasta: "entrada", motivo: "uidvalidity-mudou" }]);
    // a mensagem de antes do primeiro envio pela caixa (01/12) nem tem o cabeçalho lido
    expect(depois.chamadas).toContain("cabecalhos:entrada>1");
    expect(r).toMatchObject({ vistas: 3, gravadas: 1, duplicadas: 1 });
    expect((await c.store.inbox()).map((i) => i.contactId)).toEqual(["ana", "bruno"]);
    expect((await c.store.caixaEstado())[0]?.entrada).toEqual({ uidValidity: "101", ultimoUid: 4 });
  });

  it("primeira leitura sem nenhum envio pela caixa: não lê o passado, começa do agora", async () => {
    const c = await cena();
    await c.store.saveSends([]);
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "pessoal-sem-relacao"), msg(2, "pessoal-sem-relacao")] },
    });
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r.vistas).toBe(0);
    expect(caixa.chamadas).toEqual(["abrir:spam", "abrir:entrada", "cabecalhos:entrada>2"]);
    expect((await c.store.caixaEstado())[0]?.entrada).toEqual({ uidValidity: "100", ultimoUid: 2 });
  });

  it("--dry-run classifica e conta, sem gravar nada nem entrar no lock", async () => {
    const c = await cena();
    const antes = tudoNoDisco(c.dir);
    const caixa = new CaixaFalsa({
      entrada: {
        uidValidity: "100",
        mensagens: [
          msg(1, "resposta-citacao-gmail"),
          msg(2, "descadastro-claro"),
          msg(3, "bounce-gmail"),
          msg(4, "pessoal-sem-relacao"),
        ],
      },
    });
    const r = await passada(caixa, c.deps, {}, { dryRun: true });
    expect(r.contagem).toEqual({ ignorar: 1, resposta: 1, descadastro: 1, ausencia: 0, bounce: 1 });
    expect(r.gravadas).toBe(0);
    expect(c.locks.n).toBe(0);
    expect(tudoNoDisco(c.dir)).toBe(antes);
    expect(await c.store.caixaEstado()).toEqual([]);
    expect(await c.store.suppressions()).toEqual([]);
  });

  it("vigia: sem novidade não vai ao store a cada passada, só no batimento", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "pessoal-sem-relacao")] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao); // primeira leitura grava (recomeço)
    expect(c.locks.n).toBe(1);
    caixa.pastas.entrada.mensagens.push(msg(2, "pessoal-sem-relacao"));
    await passada(caixa, c.deps, sessao);
    await passada(caixa, c.deps, sessao);
    expect(c.locks.n).toBe(1);
    expect(sessao.caixa?.entrada?.ultimoUid).toBe(2);
    c.relogio.agora = new Date(AGORA.getTime() + BATIMENTO_NO_STORE_MS + 1000);
    await passada(caixa, c.deps, sessao);
    expect(c.locks.n).toBe(2);
    expect((await c.store.caixaEstado())[0]).toMatchObject({
      entrada: { ultimoUid: 2 },
      ultimaLeituraEm: c.relogio.agora.toISOString(),
    });
  });

  it("envio feito depois da última carga: a citação de um Message-ID nosso desconhecido recarrega o estado", async () => {
    const c = await cena();
    await c.store.saveSends(ENVIOS.filter((s) => s.contactId !== "bruno"));
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, c.deps, sessao);
    // o módulo de envio grava o toque do Bruno; logo depois chega a resposta dele
    await c.store.saveSends(ENVIOS);
    caixa.pastas.entrada.mensagens.push(msg(1, "resposta-outlook"));
    const r = await passada(caixa, c.deps, sessao);
    expect(r.contagem.resposta).toBe(1);
    expect((await c.store.inbox())[0]?.sendId).toBe("s-bruno-1");
  });
});

describe("falhas", () => {
  it("uma mensagem com defeito não derruba a passada: vira falha por pasta e UID, e as outras seguem", async () => {
    const c = await cena();
    const avisos: string[] = [];
    vi.spyOn(console, "warn").mockImplementation((linha: unknown) => void avisos.push(String(linha)));
    vi.spyOn(console, "info").mockImplementation(() => {});
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "resposta-citacao-gmail"), msg(2, "resposta-outlook")] },
    });
    const baixar = caixa.baixar.bind(caixa);
    caixa.baixar = async (uid) => {
      if (uid === 1) throw new TypeError("conteúdo secreto de ana.prado@transportes-aurora.example.com");
      return baixar(uid);
    };
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    // A mensagem com defeito vem de um contato conhecido (os cabeçalhos citam um e-mail nosso): além da
    // falha, ele fica SEGURO até alguém conferir, com um item "a revisar" na caixa e sem o texto dela.
    expect(r).toMatchObject({ falhas: 1, gravadas: 2 });
    const inbox = await c.store.inbox();
    expect(inbox.map((i) => i.contactId).sort()).toEqual(["ana", "bruno"]);
    const ilegivel = inbox.find((i) => i.contactId === "ana");
    expect(ilegivel).toMatchObject({ tipo: "resposta", revisar: true, texto: TEXTO_DE_MENSAGEM_ILEGIVEL });
    expect(contatoParado("ana", { inbox })).toBe(true);
    expect((await c.store.caixaEstado())[0]).toMatchObject({
      entrada: { ultimoUid: 2 },
      falhas: [{ pasta: "entrada", uid: 1, em: AGORA.toISOString() }],
    });
    expect(avisos.join("\n")).toContain("outbound.caixa.mensagem_falhou");
    expect(avisos.join("\n")).not.toMatch(/@|secreto/);
  });

  it("sem vínculo nos cabeçalhos, a mensagem com defeito não segura ninguém", () => {
    const indice = indexarEstado({ sends: ENVIOS, contatos: CONTATOS, supressoes: [], enderecoProprio: PROPRIO });
    const quando = new Date("2026-12-08T11:00:00Z");
    const estranho = { from: "Alguém <alguem@outra-empresa.example.com>" };
    expect(vinculoPelosCabecalhos(estranho, indice, "entrada", quando)).toBeUndefined();
    expect(vinculoPelosCabecalhos({ from: PROPRIO }, indice, "entrada", quando)).toBeUndefined();
    const citando = { from: "Alguém <alguem@outra-empresa.example.com>", "in-reply-to": idNosso(1, 1) };
    expect(vinculoPelosCabecalhos(citando, indice, "spam", quando)).toMatchObject({ contactId: "ana" });
  });

  it("cita um Message-ID do nosso domínio que a base em memória não conhece: lê os envios direto do store antes de passar", async () => {
    const c = await cena();
    vi.spyOn(console, "info").mockImplementation(() => {});
    const semBruno = ENVIOS.filter((s) => s.contactId !== "bruno");
    // Leitura com memória ERRADA: continua servindo a base velha mesmo depois de `forcar`.
    let diretas = 0;
    const sendsDoStore = c.store.sends.bind(c.store);
    c.store.sends = async () => {
      diretas += 1;
      return sendsDoStore();
    };
    const leitura = {
      ...c.store,
      sends: async () => structuredClone(semBruno),
      contacts: () => c.store.contacts(),
      suppressions: () => c.store.suppressions(),
      forcar: () => {},
    } as unknown as NonNullable<DepsDaPassada["leitura"]>;
    const deps = { ...c.deps, leitura };
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [] } });
    const sessao: SessaoDaCaixa = {};
    await passada(caixa, deps, sessao);
    caixa.pastas.entrada.mensagens.push({ ...msg(1, "resposta-outlook"), recebidaEm: AGORA.toISOString() });
    diretas = 0;
    const r = await passada(caixa, deps, sessao);
    expect(r).toMatchObject({ seguradas: 0, gravadas: 1 });
    expect(r.contagem.resposta).toBe(1);
    expect((await c.store.inbox())[0]?.sendId).toBe("s-bruno-1");
    expect(diretas).toBeGreaterThanOrEqual(1); // os envios foram lidos direto do store

    // Outra mensagem do mesmo tipo logo depois, e nenhuma leitura direta permitida ainda: o cursor PÁRA nela.
    await c.store.saveSends(semBruno);
    await c.store.saveInbox([]);
    sessao.indice = undefined;
    caixa.pastas.entrada.mensagens.push({ ...msg(2, "resposta-outlook"), recebidaEm: AGORA.toISOString() });
    diretas = 0;
    const segurada = await passada(caixa, deps, sessao, { gravarSempre: true });
    expect(segurada).toMatchObject({ seguradas: 1, gravadas: 0 });
    expect(diretas).toBe(0); // dentro do intervalo, nenhuma leitura direta a mais (o banco tem cota)
    expect((await c.store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(1);
    // Passou o intervalo: lê direto de novo; continua desconhecido (não é envio nosso), e aí o cursor passa.
    c.relogio.agora = new Date(AGORA.getTime() + LEITURA_DIRETA_MS + 1000);
    const depois = await passada(caixa, deps, sessao, { gravarSempre: true });
    expect(depois).toMatchObject({ seguradas: 0, gravadas: 0 });
    expect((await c.store.caixaEstado())[0]?.entrada?.ultimoUid).toBe(2);
  });

  it("o servidor recusa UMA mensagem: tenta de novo, registra a falha e segue; a passada não repete para sempre", async () => {
    const c = await cena();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "resposta-citacao-gmail"), msg(2, "resposta-outlook")] },
    });
    const baixar = caixa.baixar.bind(caixa);
    let tentativas = 0;
    caixa.baixar = async (uid) => {
      if (uid !== 1) return baixar(uid);
      tentativas += 1;
      throw new ErroDaMensagemImap("NO");
    };
    const r = await passada(caixa, { ...c.deps, pausa: async () => {} }, {}, { gravarSempre: true });
    expect(tentativas).toBe(TENTATIVAS_POR_MENSAGEM);
    expect(r).toMatchObject({ falhas: 1 });
    expect((await c.store.caixaEstado())[0]).toMatchObject({
      entrada: { ultimoUid: 2 },
      ultimaLeituraEm: AGORA.toISOString(),
    });
    // recusa passageira: a segunda tentativa lê, e não há falha
    const outra = new CaixaFalsa({ entrada: { uidValidity: "200", mensagens: [msg(1, "resposta-outlook")] } });
    const baixarOutra = outra.baixar.bind(outra);
    let vez = 0;
    outra.baixar = async (uid) => {
      vez += 1;
      if (vez === 1) throw new ErroDaMensagemImap("NO");
      return baixarOutra(uid);
    };
    const d = await cena();
    const r2 = await passada(outra, { ...d.deps, pausa: async () => {} }, {}, { gravarSempre: true });
    expect(r2).toMatchObject({ falhas: 0, gravadas: 1 });
  });

  it("queda de conexão no meio: grava o que já leu, o cursor pára antes da mensagem interrompida e o erro sobe", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({
      entrada: { uidValidity: "100", mensagens: [msg(1, "resposta-citacao-gmail"), msg(2, "resposta-outlook")] },
    });
    caixa.falharEm = "baixar:entrada:2";
    await expect(passada(caixa, c.deps, {}, { gravarSempre: true })).rejects.toBeInstanceOf(ErroDaCaixaImap);
    expect((await c.store.inbox()).map((i) => i.contactId)).toEqual(["ana"]);
    const estado = (await c.store.caixaEstado())[0];
    expect(estado?.entrada).toEqual({ uidValidity: "100", ultimoUid: 1 });
    // passada incompleta não conta como leitura
    expect(estado?.ultimaLeituraEm).toBeUndefined();

    caixa.falharEm = null;
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r).toMatchObject({ vistas: 1, gravadas: 1 });
    expect((await c.store.inbox()).map((i) => i.contactId)).toEqual(["ana", "bruno"]);
  });

  it("lock ocupado: nada é perdido, a próxima passada relê os mesmos UIDs", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "descadastro-claro")] } });
    const ocupado: DepsDaPassada = {
      ...c.deps,
      exclusivo: async () => Promise.reject(new Error("outro comando outbound está rodando")),
    };
    await expect(passada(caixa, ocupado, {}, { gravarSempre: true })).rejects.toThrow("outro comando");
    expect(await c.store.inbox()).toEqual([]);
    const r = await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(r.gravadas).toBe(1);
    expect(await c.store.suppressions()).toHaveLength(1);
  });
});

describe("registrarNaCaixa: bordas", () => {
  it("processo morto depois da supressão e antes do documento: a repetição completa sem duplicar supressão", async () => {
    const c = await cena();
    await c.store.suppress({ email: "elisa@distribuidora-leste.example.net", reason: "unsubscribe", origin: "caixa" });
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "descadastro-claro")] } });
    await passada(caixa, c.deps, {}, { gravarSempre: true });
    expect(await c.store.suppressions()).toHaveLength(1);
    expect(await c.store.inbox()).toHaveLength(1);
    expect((await c.store.contacts()).find((x) => x.id === "elisa")?.status).toBe("suppressed");
  });

  it("descadastro vindo de outro endereço da mesma conversa suprime o contato E quem pediu", async () => {
    const c = await cena();
    const r = await registrarNaCaixa(
      c.store,
      [
        {
          classificacao: {
            tipo: "descadastro",
            sendId: "s-elisa-1",
            contactId: "elisa",
            letterId: "carta-elisa",
            texto: "remover",
            revisar: false,
            conversaNova: false,
          },
          messageId: "<outro@mail.example.com>",
          assunto: "Re: pedidos",
          recebidaEm: "2026-12-08T11:00:00Z",
          enderecos: ["Secretaria@Distribuidora-Leste.example.net"],
        },
      ],
      AGORA,
    );
    expect(r.suprimidos).toBe(2);
    expect((await c.store.suppressions()).map((s) => s.email).sort()).toEqual([
      "elisa@distribuidora-leste.example.net",
      "secretaria@distribuidora-leste.example.net",
    ]);
    expect(JSON.stringify(await c.store.inbox())).not.toContain("secretaria");
  });

  it("bounce a revisar pára a sequência sem suprimir; envio já final não é reaberto", async () => {
    const c = await cena();
    await c.store.saveSends([envio("s-x", "gil", idNosso(7), "2026-12-07T12:00:00Z", { status: "canceled" })]);
    await registrarNaCaixa(
      c.store,
      [
        {
          classificacao: {
            tipo: "bounce",
            sendId: "s-x",
            contactId: "gil",
            letterId: "carta-gil",
            definitivo: false,
            revisar: true,
          },
          messageId: "<dsn-1@mx.example.net>",
          assunto: "Undelivered",
          recebidaEm: "2026-12-08T11:00:00Z",
          enderecos: [],
        },
        {
          classificacao: {
            tipo: "bounce",
            sendId: "s-x",
            contactId: "gil",
            letterId: "carta-gil",
            definitivo: true,
            status: "5.0.0",
            revisar: false,
          },
          messageId: "<dsn-2@mx.example.net>",
          assunto: "Undelivered",
          recebidaEm: "2026-12-08T11:05:00Z",
          enderecos: [],
        },
      ],
      AGORA,
    );
    const inbox = await c.store.inbox();
    expect(inbox.map((i) => [i.revisar, i.bounce?.definitivo])).toEqual([
      [true, false],
      [false, true],
    ]);
    expect(sequenciaParada("carta-gil", { inbox: inbox.slice(0, 1) })).toBe(true);
    expect((await c.store.sends())[0]?.status).toBe("canceled");
    expect((await c.store.suppressions()).map((s) => s.reason)).toEqual(["hard_bounce"]);
  });

  it("texto muito longo é cortado no documento", async () => {
    const c = await cena();
    await registrarNaCaixa(
      c.store,
      [
        {
          classificacao: {
            tipo: "resposta",
            sendId: "s-ana-1",
            contactId: "ana",
            texto: "a".repeat(20_000),
            revisar: false,
            conversaNova: false,
          },
          messageId: "<longo@mail.example.com>",
          assunto: "b".repeat(1000),
          recebidaEm: "2026-12-08T11:00:00Z",
          enderecos: [],
        },
      ],
      AGORA,
    );
    const doc = (await c.store.inbox())[0];
    expect(doc?.texto.length).toBe(8000);
    expect(doc?.assunto.length).toBe(300);
  });
});

describe("status", () => {
  it("devolve cursor, última leitura e contagem por tipo; o batimento local mais novo vale", async () => {
    const c = await cena();
    const caixa = new CaixaFalsa({
      entrada: {
        uidValidity: "100",
        mensagens: [msg(1, "resposta-citacao-gmail"), msg(2, "bounce-gmail"), msg(3, "ausencia-ferias")],
      },
    });
    await passada(caixa, c.deps, {}, { gravarSempre: true });
    const depois = new Date(AGORA.getTime() + 20 * 60_000);
    const s = await statusDaCaixa(c.store, { agora: depois });
    expect(s.estado?.entrada).toEqual({ uidValidity: "100", ultimoUid: 3 });
    expect(s.resumo.porTipo).toEqual({ resposta: 1, descadastro: 0, ausencia: 1, bounce: 1 });
    expect(s.resumo.aguardandoClassificacao).toBe(1);
    expect(s.resumo.minutosDesdeUltimaLeitura).toBe(20);
    const comBatimento = await statusDaCaixa(c.store, {
      agora: depois,
      batimentoLocalEm: new Date(depois.getTime() - 60_000).toISOString(),
    });
    expect(comBatimento.resumo.minutosDesdeUltimaLeitura).toBe(1);
  });
});

describe("vigia com a leitura com memória (cota do banco)", () => {
  const PESADAS = ["contacts", "sends", "suppressions", "inbox", "tasks", "enrollments"] as const;

  /** O mesmo store, contando quantas vezes cada coleção inteira foi lida. */
  function contando(store: OutboundStore): { store: OutboundStore; lidas: () => number } {
    let n = 0;
    const espiao = new Proxy(store, {
      get(alvo, nome, receptor) {
        const valor = Reflect.get(alvo, nome, receptor) as unknown;
        if (typeof valor !== "function") return valor;
        return (...args: unknown[]) => {
          if ((PESADAS as readonly string[]).includes(String(nome))) n += 1;
          return (valor as (...a: unknown[]) => unknown).apply(alvo, args);
        };
      },
    });
    return { store: espiao, lidas: () => n };
  }

  /** Um dia inteiro de passadas a cada 5 minutos, com a caixa parada. */
  async function umDiaParado(c: Cena, deps: DepsDaPassada): Promise<void> {
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "pessoal-sem-relacao")] } });
    const sessao: SessaoDaCaixa = {};
    for (let k = 0; k < 288; k += 1) {
      c.relogio.agora = new Date(AGORA.getTime() + k * 5 * 60_000);
      await passada(caixa, deps, sessao);
    }
  }

  it("um dia sem novidade: nenhuma coleção inteira é lida do store, e o batimento continua saindo", async () => {
    const c = await cena();
    const espiao = contando(c.store);
    await umDiaParado(c, { ...c.deps, store: espiao.store, leitura: openStore(c.dir) });
    expect(espiao.lidas()).toBe(0);
    // O envio pela caixa depende deste registro (bloqueioDoVigia): ele não pode sumir junto.
    expect(c.locks.n).toBeGreaterThanOrEqual(47);
    const lida = Date.parse((await c.store.caixaEstado())[0]!.ultimaLeituraEm!);
    expect(c.relogio.agora.getTime() - lida).toBeLessThanOrEqual(BATIMENTO_NO_STORE_MS);
  });

  it("sem a leitura com memória o mesmo dia relê a base a cada 10 minutos (o comportamento antigo)", async () => {
    const c = await cena();
    const espiao = contando(c.store);
    await umDiaParado(c, { ...c.deps, store: espiao.store });
    expect(espiao.lidas()).toBeGreaterThan(250);
  });

  it("lembrete da TAY: a prévia pela memória não cria nada sozinha, e o que há para criar é criado pelo store", async () => {
    const c = await cena();
    await c.store.saveState({
      ...(await c.store.state()),
      ajustes: { versao: 1, valores: { trato: { lembrete: true, prazoHoras: 24 } }, historico: [] },
    });
    const parada: InboxItem = {
      id: "i-parada",
      contactId: CONTATOS[0]!.id,
      sendId: ENVIOS[0]!.id,
      recebidaEm: new Date(AGORA.getTime() - 48 * 3_600_000).toISOString(),
      assunto: "Re: uma ideia",
      texto: "Pode me explicar melhor?",
      messageId: "<parada@mail.example.com>",
      tipo: "resposta",
      revisar: false,
      registradaEm: new Date(AGORA.getTime() - 48 * 3_600_000).toISOString(),
    };
    await c.store.saveInbox([parada]);
    const caixa = new CaixaFalsa({ entrada: { uidValidity: "100", mensagens: [msg(1, "pessoal-sem-relacao")] } });
    await passada(caixa, { ...c.deps, leitura: openStore(c.dir) }, {});
    const tarefas = await c.store.tasks();
    expect(tarefas.map((t) => t.ref)).toEqual(["classificar:i-parada"]);

    // De novo, já com a tarefa criada: a prévia vê que não há nada novo e o store não é relido.
    const espiao = contando(c.store);
    c.relogio.agora = new Date(AGORA.getTime() + BATIMENTO_NO_STORE_MS + 1000);
    await passada(caixa, { ...c.deps, store: espiao.store, leitura: openStore(c.dir) }, {}, { gravarSempre: true });
    expect(await c.store.tasks()).toHaveLength(1);
    expect(espiao.lidas()).toBe(0);
  });
});
