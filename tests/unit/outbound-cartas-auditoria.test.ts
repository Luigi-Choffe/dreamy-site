// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { imprimirPlano } from "../../scripts/outbound/cartas-enviar";
import {
  bloqueioDoVigia,
  chaveDoToque,
  conferirTetoDeHorario,
  conflitoDeIdempotencia,
  ERRO_DE_CONFLITO,
  executarEnvioDeCartas,
  janelasConfiguradas,
  planejarEnvioDeCartas,
  recusaDoServidor,
  slugDoLote,
  tetoDoDia,
  type DepsDoEnvio,
  type EntradaDoPlano,
} from "../../src/lib/outbound/cartas-envio";
import { MOTIVO_DO_DESCANSO } from "../../src/lib/outbound/descanso";
import { MailChannelError, type MailChannel, type MailMessage } from "../../src/lib/outbound/mailbox";
import { createPgliteSqlClient, ensureSchema } from "../../src/lib/outbound/sql";
import { openStore, type OutboundStore } from "../../src/lib/outbound/store";
import { createPgStore } from "../../src/lib/outbound/store-pg";
import type { Contact, Enrollment, Letter, SendRecord } from "../../src/lib/outbound/types";

/**
 * Auditoria de segurança do envio de cartas pela caixa (2026-12-09): C3, I2, I3,
 * I5, M2, M3, M6 e o descanso da base antiga ligado ao plano. Dados INVENTADOS.
 */

const UTC_OFFSET = "-03:00";
const JANELA = { startMin: 9 * 60, endMin: 17 * 60 + 30 };
const REMETENTE = { nome: "Remetente Exemplo", endereco: "remetente@remetente-exemplo.com.br" };
/** Terça-feira 15/12/2026, 10:00 em São Paulo. */
const TERCA_10H = new Date("2026-12-15T13:00:00Z");
const MIN = 60_000;

function contato(id: string, over: Partial<Contact> = {}): Contact {
  return {
    id,
    email: `${id}@${id}-exemplo.com.br`,
    nome: `Pessoa ${id}`,
    empresa: `Empresa ${id}`,
    custom: {},
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-01T12:00:00Z",
    ...over,
  };
}

function carta(id: string, contactId: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "lote-teste",
    contactId,
    estrategia: "S3",
    motivo: "motivo inventado",
    fatosUsados: ["f1"],
    toques: [
      {
        id: "t1",
        offsetDays: 0,
        assunto: `conferência no recebimento ${id.toLowerCase()}`,
        corpo: `Primeira mensagem inventada da carta ${id}, com uma pergunta simples sobre a conferência do recebimento.`,
      },
      {
        id: "t2",
        offsetDays: 3,
        assunto: "assunto do segundo toque que não é usado",
        corpo: `Segunda mensagem inventada da carta ${id}, com outro ângulo sobre o mesmo assunto.`,
      },
    ],
    status: "aprovada",
    model: "sessao",
    dossieHash: "hash",
    createdAt: "2026-12-08T12:00:00Z",
    ...over,
  };
}

function envio(letter: Letter, toqueId: string, sentAt: string, over: Partial<SendRecord> = {}): SendRecord {
  return {
    id: `s-${letter.id}-${toqueId}`,
    enrollmentId: `carta:${letter.id}`,
    contactId: letter.contactId,
    campaignSlug: slugDoLote(letter.lote),
    stepId: toqueId,
    idempotencyKey: chaveDoToque(letter.id, toqueId),
    scheduledAt: sentAt,
    sentAt,
    status: "sent",
    canal: "mailbox",
    letterId: letter.id,
    messageId: `<${letter.id}-${toqueId}@remetente-exemplo.com.br>`,
    ...over,
  };
}

function entrada(over: Partial<EntradaDoPlano> = {}): EntradaDoPlano {
  return {
    letters: [],
    contacts: [],
    sends: [],
    suppressions: [],
    replies: [],
    enrollments: [],
    state: { armed: true },
    now: TERCA_10H,
    utcOffset: UTC_OFFSET,
    window: JANELA,
    tetoConfigurado: 20,
    max: 6,
    ...over,
  };
}

interface Cenario {
  store: OutboundStore;
  deps: DepsDoEnvio;
  enviadas: MailMessage[];
  relogio: { agora: number };
}

async function cenario(opts: {
  letters: Letter[];
  contacts: Contact[];
  sends?: SendRecord[];
  enrollments?: Enrollment[];
  /** ISO da última leitura do vigia; null = nunca leu. Padrão: leu agora e relê a cada espera. */
  vigia?: string | null;
  max?: number;
  travaAtiva?: () => boolean;
  deps?: Partial<DepsDoEnvio>;
  aoEnviar?: (msg: MailMessage, n: number, store: OutboundStore) => Promise<void> | void;
}): Promise<Cenario> {
  const store = openStore(mkdtempSync(path.join(tmpdir(), "cartas-auditoria-")));
  await store.saveLetters(opts.letters);
  await store.saveContacts(opts.contacts);
  await store.saveSends(opts.sends ?? []);
  await store.saveEnrollments(opts.enrollments ?? []);
  await store.saveState({ armed: true });
  const relogio = { agora: TERCA_10H.getTime() };
  const acompanha = opts.vigia === undefined;
  const vigiaLeu = async () => {
    if (acompanha) {
      await store.saveCaixaEstado([{ id: "caixa", ultimaLeituraEm: new Date(relogio.agora).toISOString() }]);
    }
  };
  if (acompanha) await vigiaLeu();
  else if (opts.vigia !== null) await store.saveCaixaEstado([{ id: "caixa", ultimaLeituraEm: opts.vigia }]);

  const enviadas: MailMessage[] = [];
  const canal: MailChannel = {
    async send(msg) {
      enviadas.push(msg);
      await opts.aoEnviar?.(msg, enviadas.length, store);
      return { messageId: msg.messageId };
    },
    async verify() {},
  };
  let seq = 0;
  const deps: DepsDoEnvio = {
    store,
    canal,
    remetente: REMETENTE,
    utcOffset: UTC_OFFSET,
    window: JANELA,
    tetoConfigurado: 20,
    max: opts.max ?? 6,
    agora: () => new Date(relogio.agora),
    sortear: () => 0.2,
    esperar: async (ms) => {
      relogio.agora += ms;
      await vigiaLeu();
    },
    exclusivo: (fn) => fn(),
    travaAtiva: opts.travaAtiva ?? (() => true),
    novoId: () => `send-${++seq}`,
    ...opts.deps,
  };
  return { store, deps, enviadas, relogio };
}

const duasCartas = () => ({
  letters: [
    carta("L1", "c1", { createdAt: "2026-12-08T10:00:00Z" }),
    carta("L2", "c2", { createdAt: "2026-12-08T11:00:00Z" }),
  ],
  contacts: [contato("c1"), contato("c2")],
});

/* ─── C3: o vigia tem de estar em dia ─────────────────────────────────────── */

describe("C3: envio exige o vigia da caixa em dia", () => {
  it("vigia que nunca leu: nada sai, nada é gravado, motivo claro", async () => {
    const c = await cenario({ ...duasCartas(), vigia: null });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.parada.motivo).toBe("vigia-atrasado");
    expect(r.parada.detalhe).toMatch(/vigia da caixa nunca registrou leitura/);
    expect(c.enviadas).toEqual([]);
    expect(await c.store.sends()).toEqual([]);
  });

  it("Mac dormiu: última leitura há 50 minutos bloqueia o follow-up das 09:0x", async () => {
    const letter = carta("L1", "c1", { status: "enviada" });
    const c = await cenario({
      letters: [letter],
      contacts: [contato("c1")],
      sends: [envio(letter, "t1", "2026-12-09T14:00:00Z")],
      vigia: new Date(TERCA_10H.getTime() - 50 * MIN).toISOString(),
    });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.parada.motivo).toBe("vigia-atrasado");
    expect(r.parada.detalhe).toMatch(/não lê a caixa há 50 minutos \(limite 45\)/);
    expect(c.enviadas).toEqual([]);
  });

  it("envio recente a OUTRA empresa não segura o t1 seguinte (a espera do vigia vale por empresa)", async () => {
    const anterior = carta("L0", "c0", { status: "enviada" });
    const ultimoEnvio = new Date(TERCA_10H.getTime() - 5 * MIN);
    const c = await cenario({
      letters: [anterior, carta("L1", "c1")],
      contacts: [contato("c0"), contato("c1")],
      sends: [envio(anterior, "t1", ultimoEnvio.toISOString())],
      // Leu 1 minuto depois do envio: ainda não é a folga de 2 minutos.
      vigia: new Date(ultimoEnvio.getTime() + MIN).toISOString(),
    });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.parada.motivo).not.toBe("aguardando-vigia");
    expect(r.enviados.map((e) => e.letterId)).toEqual(["L1"]);
  });

  it("duas empresas diferentes na mesma execução: saem as duas, com o intervalo de gente entre elas", async () => {
    const c = await cenario({ ...duasCartas(), vigia: TERCA_10H.toISOString() });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.enviados.map((e) => e.letterId)).toEqual(["L1", "L2"]);
    // O relógio andou pelo intervalo sorteado entre os dois (90 a 240 s).
    expect(c.relogio.agora - TERCA_10H.getTime()).toBeGreaterThanOrEqual(90_000);
  });

  it("bloqueioDoVigia: puro, com os dois tipos", () => {
    const letter = carta("L1", "c1");
    const sends = [envio(letter, "t1", TERCA_10H.toISOString())];
    const agora = new Date(TERCA_10H.getTime() + 10 * MIN);
    expect(bloqueioDoVigia(undefined, [], agora)?.tipo).toBe("atrasado");
    expect(
      bloqueioDoVigia({ id: "caixa", ultimaLeituraEm: new Date(TERCA_10H.getTime() + MIN).toISOString() }, sends, agora)
        ?.tipo,
    ).toBe("aguardando");
    expect(
      bloqueioDoVigia(
        { id: "caixa", ultimaLeituraEm: new Date(TERCA_10H.getTime() + 2 * MIN).toISOString() },
        sends,
        agora,
      ),
    ).toBeUndefined();
    // Envio que falhou não saiu: não exige leitura depois dele.
    expect(
      bloqueioDoVigia(
        { id: "caixa", ultimaLeituraEm: agora.toISOString() },
        [{ ...sends[0]!, status: "failed" }],
        agora,
      ),
    ).toBeUndefined();
  });
});

/* ─── I2: a trava é relida a cada e-mail ──────────────────────────────────── */

describe("I2: OUTBOUND_CARTAS_ATIVO relido dentro do lock a cada e-mail", () => {
  it("desligar no meio da execução pára antes do próximo e-mail", async () => {
    let leituras = 0;
    const ligada = { valor: true };
    const c = await cenario({
      ...duasCartas(),
      travaAtiva: () => {
        leituras += 1;
        return ligada.valor;
      },
      aoEnviar: () => {
        ligada.valor = false;
      },
    });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.enviados.map((e) => e.letterId)).toEqual(["L1"]);
    expect(r.parada.motivo).toBe("desligada");
    expect(leituras).toBe(2);
    expect((await c.store.sends()).map((s) => s.letterId)).toEqual(["L1"]);
  });
});

/* ─── I3: recusa definitiva do SMTP não trava a fila ─────────────────────── */

describe("I3: reação à recusa do servidor", () => {
  const recusa = (codigo: string) => new MailChannelError("rejeitado", codigo, `O servidor recusou (${codigo}).`);

  it("5.1.1: supressão hard_bounce, contato suprimido, e a fila segue com o próximo", async () => {
    const c = await cenario({
      ...duasCartas(),
      aoEnviar: (_m, n) => {
        if (n === 1) throw recusa("SMTP 550 5.1.1");
      },
    });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.parada.motivo).toBe("erro-envio");
    expect(r.parada.detalhe).toMatch(/contato suprimido \(hard_bounce\)/);
    expect((await c.store.suppressions()).map((s) => [s.email, s.reason, s.origin])).toEqual([
      ["c1@c1-exemplo.com.br", "hard_bounce", "cartas"],
    ]);
    expect((await c.store.contacts()).find((x) => x.id === "c1")?.status).toBe("suppressed");

    // Próximo gatilho: c1 fora, c2 sai.
    c.relogio.agora += 10 * MIN;
    await c.store.saveCaixaEstado([{ id: "caixa", ultimaLeituraEm: new Date(c.relogio.agora).toISOString() }]);
    const depois = await executarEnvioDeCartas({
      ...c.deps,
      canal: { send: async (m) => ({ messageId: m.messageId }), verify: async () => {} },
    });
    expect(depois.enviados.map((e) => e.letterId)).toEqual(["L2"]);
  });

  it.each([
    ["SMTP 550 5.4.5", /limite diário/],
    ["SMTP 421 4.7.0", /recusou por enquanto/],
  ])("%s: a caixa pára até a meia-noite seguinte e o plano bloqueia", async (codigo, motivo) => {
    const c = await cenario({
      ...duasCartas(),
      aoEnviar: () => {
        throw recusa(codigo);
      },
    });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.parada.motivo).toBe("erro-envio");
    const state = await c.store.state();
    expect(state.caixaPausadaAte).toBe("2026-12-16T03:00:00.000Z");
    expect(state.caixaPausadaMotivo).toMatch(motivo);
    const plano = planejarEnvioDeCartas(
      entrada({ ...duasCartas(), sends: await c.store.sends(), state, now: new Date(TERCA_10H.getTime() + 60 * MIN) }),
    );
    expect(plano.bloqueio).toMatch(/caixa parada até 2026-12-16T03:00:00.000Z/);
  });

  it("no máximo 2 recusas por toque: a carta sai do plano com motivo (login recusado não conta)", () => {
    const letter = carta("L1", "c1");
    const falha = (n: number, error: string): SendRecord =>
      envio(letter, "t1", TERCA_10H.toISOString(), { id: `f${n}`, status: "failed", sentAt: undefined, error });
    const uma = planejarEnvioDeCartas(
      entrada({ letters: [letter], contacts: [contato("c1")], sends: [falha(1, "SMTP 554 5.7.1")] }),
    );
    expect(uma.itens.map((i) => i.letterId)).toEqual(["L1"]);

    const duas = planejarEnvioDeCartas(
      entrada({
        letters: [letter],
        contacts: [contato("c1")],
        sends: [falha(1, "SMTP 554 5.7.1"), falha(2, "SMTP 554 5.7.1")],
      }),
    );
    expect(duas.itens).toEqual([]);
    expect(duas.pulados).toEqual([
      {
        letterId: "L1",
        contactId: "c1",
        toqueId: "t1",
        motivo:
          "o servidor recusou este toque 2 vezes: a carta saiu do plano (confira o endereço e o texto antes de liberar de novo)",
      },
    ]);

    const login = planejarEnvioDeCartas(
      entrada({
        letters: [letter],
        contacts: [contato("c1")],
        sends: [falha(1, "SMTP 535 5.7.8"), falha(2, "SMTP 535 5.7.8"), falha(3, "ETIMEDOUT")],
      }),
    );
    expect(login.itens.map((i) => i.letterId)).toEqual(["L1"]);
    expect(recusaDoServidor(falha(4, "resolvido manualmente: não saiu da caixa"))).toBe(false);
  });
});

/* ─── I5: gravação condicional e só do registro alterado ─────────────────── */

describe("I5: lock roubado não apaga o registro de outro processo", () => {
  it("registro gravado por outro processo durante o SMTP sobrevive ao desfecho", async () => {
    const outra = carta("L9", "c9");
    const doOutro = envio(outra, "t1", TERCA_10H.toISOString(), { id: "outro", status: "pending", sentAt: undefined });
    const c = await cenario({
      ...duasCartas(),
      max: 1,
      aoEnviar: async (_m, _n, store) => {
        // O lock expirou: outro processo entrou e gravou o pending dele.
        await store.saveSends([...(await store.sends()), doOutro]);
      },
    });
    await executarEnvioDeCartas(c.deps);
    const sends = await c.store.sends();
    expect(sends.map((s) => `${s.id}:${s.status}`)).toEqual(["send-1:sent", "outro:pending"]);
  });

  it("outro registro ocupa o MESMO toque: o desfecho é recusado e o próprio fica pending com o motivo", async () => {
    const c = await cenario({
      ...duasCartas(),
      aoEnviar: async (_m, _n, store) => {
        const atuais = await store.sends();
        // Foto antiga regravada por quem roubou o lock: o nosso pending sumiu e o dele ocupa a chave.
        await store.saveSends([
          ...atuais.filter((s) => s.id !== "send-1"),
          { ...(atuais[0] as SendRecord), id: "intruso", status: "sent", sentAt: TERCA_10H.toISOString() },
        ]);
      },
    });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.parada.motivo).toBe("incerto");
    expect(r.enviados).toEqual([]);
    const sends = await c.store.sends();
    expect(sends.map((s) => `${s.id}:${s.status}`)).toEqual(["intruso:sent", "send-1:pending"]);
    expect(sends[1]?.error).toBe(ERRO_DE_CONFLITO);
    expect(await c.store.events()).toEqual([]);
  });

  it("conflitoDeIdempotencia ignora o próprio registro e tentativas que falharam", () => {
    const letter = carta("L1", "c1");
    const proprio = envio(letter, "t1", TERCA_10H.toISOString(), { id: "a", status: "pending" });
    expect(conflitoDeIdempotencia([proprio], proprio)).toBeUndefined();
    expect(conflitoDeIdempotencia([proprio, { ...proprio, id: "b", status: "failed" }], proprio)).toBeUndefined();
    expect(conflitoDeIdempotencia([proprio, { ...proprio, id: "c" }], proprio)?.id).toBe("c");
  });
});

describe("I5: upsertSend grava um registro só", () => {
  const letter = carta("L1", "c1");
  const a = envio(letter, "t1", TERCA_10H.toISOString(), { id: "a" });
  const b = envio(letter, "t2", TERCA_10H.toISOString(), { id: "b" });

  async function contrato(store: OutboundStore) {
    await store.saveSends([a, b]);
    await store.upsertSend({ ...a, status: "failed", error: "SMTP 554 5.7.1" });
    await store.upsertSend({ ...b, id: "novo" });
    const rows = await store.sends();
    expect(rows.map((s) => `${s.id}:${s.status}`)).toEqual(["a:failed", "b:sent", "novo:sent"]);
  }

  it("store em arquivos: substitui pelo id, acrescenta o novo e não mexe no resto", async () => {
    await contrato(openStore(mkdtempSync(path.join(tmpdir(), "upsert-send-"))));
  });

  describe("store Postgres (pglite)", () => {
    let db: PGlite;
    beforeAll(async () => {
      db = await PGlite.create();
    });
    afterAll(async () => {
      await db.close();
    });
    it("substitui pelo id preservando a ordem, acrescenta o novo e não mexe no resto", async () => {
      const client = createPgliteSqlClient(db);
      await ensureSchema(client);
      await contrato(createPgStore(client, "/tmp/upsert-send-pg"));
    });
  });
});

/* ─── M3: rampa recomeça depois de pausa ─────────────────────────────────── */

describe("M3: rampa recomeça depois de 14 dias sem envio pela caixa", () => {
  const letter = carta("L1", "c1");
  const semanas = (inicio: string, n: number) =>
    Array.from({ length: n }, (_, i) =>
      envio(letter, `t${i}`, new Date(Date.parse(inicio) + i * 7 * 86_400_000).toISOString()),
    );

  it("último envio há mais de 14 dias: volta para a semana 1 (teto 20)", () => {
    // Seis semanas seguidas de envio em setembro e outubro, nada desde então.
    const teto = tetoDoDia(semanas("2026-09-01T14:00:00Z", 6), TERCA_10H, UTC_OFFSET, 80);
    expect(teto).toMatchObject({ semana: 1, teto: 20 });
  });

  it("envio depois da pausa: a semana 1 conta do primeiro envio depois dela", () => {
    const sends = [...semanas("2026-09-01T14:00:00Z", 6), envio(letter, "volta", "2026-12-07T14:00:00Z")];
    expect(tetoDoDia(sends, TERCA_10H, UTC_OFFSET, 80)).toMatchObject({ semana: 2, teto: 30 });
  });

  it("sem pausa, a rampa segue", () => {
    const sends = semanas("2026-11-03T14:00:00Z", 6); // último em 08/12, 7 dias antes
    expect(tetoDoDia(sends, TERCA_10H, UTC_OFFSET, 80)).toMatchObject({ semana: 7, teto: 80 }); // 42 dias desde o primeiro
  });
});

/* ─── M6: teto fixo de horário ───────────────────────────────────────────── */

describe("M6: nenhum envio fora de 08:00 a 18:00 em São Paulo", () => {
  it("OUTBOUND_CARTAS_JANELAS fora do teto é erro de configuração", () => {
    expect(() => janelasConfiguradas("07:30-11:30")).toThrow(/teto fixo de 08:00 a 18:00/);
    expect(() => janelasConfiguradas("14:00-18:30")).toThrow(/teto fixo de 08:00 a 18:00/);
    expect(janelasConfiguradas("08:00-12:00,14:00-18:00")).toHaveLength(2);
  });

  it("OUTBOUND_SEND_WINDOW fora do teto, ou fuso que não é o de São Paulo, é erro", () => {
    const janelas = janelasConfiguradas(undefined);
    expect(() =>
      conferirTetoDeHorario({ window: { startMin: 7 * 60, endMin: 17 * 60 }, janelas, utcOffset: UTC_OFFSET }),
    ).toThrow(/OUTBOUND_SEND_WINDOW 07:00 a 17:00 passa do teto fixo/);
    expect(() => conferirTetoDeHorario({ window: JANELA, janelas, utcOffset: "+00:00" })).toThrow(
      /OUTBOUND_UTC_OFFSET=\+00:00/,
    );
    expect(() => conferirTetoDeHorario({ window: JANELA, janelas, utcOffset: UTC_OFFSET })).not.toThrow();
  });

  it("o plano bloqueia fora do teto mesmo com janela e fuso configurados para deixar", () => {
    // 19:00 em São Paulo = 22:00 UTC. Fuso e janelas "abertos" de propósito.
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [carta("L1", "c1")],
        contacts: [contato("c1")],
        now: new Date("2026-12-15T22:00:00Z"),
        utcOffset: "+00:00",
        window: { startMin: 0, endMin: 24 * 60 },
        janelas: [{ startMin: 0, endMin: 24 * 60 - 1 }],
      }),
    );
    expect(plano.itens).toEqual([]);
    expect(plano.bloqueio).toMatch(/fora do teto fixo de horário da caixa \(08:00 a 18:00 em São Paulo\)/);
  });

  it("a execução recusa configuração fora do teto antes de qualquer coisa", async () => {
    const c = await cenario({ ...duasCartas(), deps: { window: { startMin: 6 * 60, endMin: 17 * 60 } } });
    await expect(executarEnvioDeCartas(c.deps)).rejects.toThrow(/teto fixo/);
    expect(c.enviadas).toEqual([]);
  });
});

/* ─── Descanso da base antiga no plano ───────────────────────────────────── */

describe("descanso: base antiga não entra no plano antes de 01/06/2027", () => {
  const antiga: Enrollment = {
    id: "e1",
    contactId: "c1",
    campaignSlug: "molde-antigo-galpao",
    status: "finished",
    nextStep: 3,
    createdAt: "2026-09-01T12:00:00Z",
  };

  it("carta aprovada, não simulada, de contato com inscrição antiga: pulada com o motivo", () => {
    const plano = planejarEnvioDeCartas(entrada({ ...duasCartas(), enrollments: [antiga] }));
    expect(plano.itens.map((i) => i.contactId)).toEqual(["c2"]);
    expect(plano.pulados).toEqual([{ letterId: "L1", contactId: "c1", motivo: MOTIVO_DO_DESCANSO }]);
  });

  it("envio antigo pelo Resend também põe em descanso", () => {
    const doResend: SendRecord = {
      id: "r1",
      enrollmentId: "e1",
      contactId: "c2",
      campaignSlug: "molde-antigo-galpao",
      stepId: "e1",
      idempotencyKey: "molde-antigo-galpao/c2/e1",
      status: "delivered",
      sentAt: "2026-09-02T12:00:00Z",
    };
    const plano = planejarEnvioDeCartas(entrada({ ...duasCartas(), sends: [doResend] }));
    expect(plano.itens.map((i) => i.contactId)).toEqual(["c1"]);
  });

  it("a partir de 01/06/2027 o contato volta a entrar", () => {
    const plano = planejarEnvioDeCartas(
      entrada({ ...duasCartas(), enrollments: [antiga], now: new Date("2027-06-01T13:00:00Z") }),
    );
    expect(plano.pulados.filter((p) => p.motivo === MOTIVO_DO_DESCANSO)).toEqual([]);
    expect(plano.elegiveis).toBe(2);
  });

  it("a execução lê as inscrições do store", async () => {
    const c = await cenario({ ...duasCartas(), enrollments: [antiga] });
    const r = await executarEnvioDeCartas(c.deps);
    expect(r.enviados.map((e) => e.contactId)).toEqual(["c2"]);
  });
});

/* ─── M2: log do agendamento sem nome nem empresa ────────────────────────── */

describe("M2: no agendamento o relatório mostra só ids curtos", () => {
  it("semPii esconde nome e empresa; no terminal eles aparecem", () => {
    const contatos = new Map([
      ["c1-abcdefgh", contato("c1-abcdefgh", { nome: "Fulana Inventada", empresa: "Indústria Inventada" })],
    ]);
    const plano = planejarEnvioDeCartas(
      entrada({ letters: [carta("L1", "c1-abcdefgh")], contacts: [...contatos.values()] }),
    );
    const linhas: string[] = [];
    const espiao = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => {
      linhas.push(a.join(" "));
    });
    try {
      imprimirPlano(plano, contatos, 20, true);
      const agendado = linhas.join("\n");
      expect(agendado).toContain("contato c1-abcde");
      expect(agendado).not.toMatch(/Fulana|Inventada/);
      linhas.length = 0;
      imprimirPlano(plano, contatos, 20, false);
      expect(linhas.join("\n")).toContain("Fulana");
    } finally {
      espiao.mockRestore();
    }
  });
});

describe("C3 com escopo: a espera do vigia vale para a empresa do próximo destinatário", () => {
  it("envio recente a OUTRA empresa não segura; à mesma empresa segura", async () => {
    const { bloqueioDoVigia, contatosDaMesmaEmpresa } = await import("@/lib/outbound/cartas-envio");
    const agora = new Date("2026-12-15T13:00:00Z");
    const caixa = {
      id: "caixa",
      cursores: {},
      ultimaLeituraEm: "2026-12-15T12:40:00Z",
    } as never;
    const pessoa = (id: string, email: string) =>
      ({ id, email, nome: id, empresa: "", status: "active", custom: {} }) as never;
    const contatos = [
      pessoa("a1", "ana@alfa-exemplo.com.br"),
      pessoa("a2", "beto@alfa-exemplo.com.br"),
      pessoa("b1", "caio@beta-exemplo.com.br"),
    ];
    const enviadoAgora = [
      {
        id: "s1",
        contactId: "a1",
        canal: "mailbox",
        status: "sent",
        sentAt: "2026-12-15T12:55:00Z",
        idempotencyKey: "k1",
      },
    ] as never;
    // Próximo destinatário de outra empresa: segue.
    expect(bloqueioDoVigia(caixa, enviadoAgora, agora, contatosDaMesmaEmpresa(contatos[2], contatos))).toBeUndefined();
    // Próximo destinatário colega de quem acabou de receber: espera o vigia ler.
    expect(bloqueioDoVigia(caixa, enviadoAgora, agora, contatosDaMesmaEmpresa(contatos[1], contatos))?.tipo).toBe(
      "aguardando",
    );
    // Sem alvo: comportamento conservador antigo (caixa inteira).
    expect(bloqueioDoVigia(caixa, enviadoAgora, agora)?.tipo).toBe("aguardando");
  });
});
