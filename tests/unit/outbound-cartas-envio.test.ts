// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AprovacaoRecusada, aprovarLote } from "../../src/lib/outbound/cartas-aprovacao";
import {
  BATIMENTO_LOCAL_MAX_MS,
  bloqueioDoBatimento,
  chaveDaEmpresa,
  nomeNoDominio,
  chaveDoToque,
  cotaDoDia,
  cotasDasJanelas,
  ehDiaUtil,
  envioDeCartasAtivo,
  gatilhosDaSemana,
  JANELAS_PADRAO,
  janelasConfiguradas,
  janelasDoDia,
  maxDoGatilho,
  pesoDoDia,
  ritmoAgora,
  executarEnvioDeCartas,
  INTERVALO_MAX_MS,
  INTERVALO_MIN_MS,
  intervaloDoGotejamento,
  planejarEnvioDeCartas,
  resolverPendentesDaCaixa,
  slugDoLote,
  somarDiasUteis,
  tetoConfigurado,
  tetoDoDia,
  type DepsDoEnvio,
  type EntradaDoPlano,
} from "../../src/lib/outbound/cartas-envio";
import { MailChannelError, type MailChannel, type MailMessage } from "../../src/lib/outbound/mailbox";
import { cadenciaPadrao } from "../../src/lib/outbound/regras-carta";
import { openStore, type OutboundStore } from "../../src/lib/outbound/store";
import { isPollable } from "../../src/lib/outbound/sync-core";
import { cartaEnviavel } from "../../src/lib/outbound/types";
import { chaveDeEmail } from "../../src/lib/outbound/store-common";
import type {
  InboxItem,
  Contact,
  Enrollment,
  Letter,
  Reply,
  SendRecord,
  Suppression,
} from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */
const UTC_OFFSET = "-03:00";
const JANELA = { startMin: 9 * 60, endMin: 17 * 60 + 30 };
const REMETENTE = { nome: "Remetente Exemplo", endereco: "remetente@remetente-exemplo.com.br" };

/** Terça-feira 15/12/2026, 10:00 em São Paulo. */
const TERCA_10H = new Date("2026-12-15T13:00:00Z");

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
        // Em minúsculas: "L18" no assunto seria palavra em caixa alta para o lint da casa.
        assunto: `conferência no recebimento ${id.toLowerCase()}`,
        corpo: `Primeira mensagem inventada da carta ${id}, com uma pergunta simples sobre a conferência do recebimento.`,
      },
      {
        id: "t2",
        offsetDays: 3,
        assunto: "assunto do segundo toque que não é usado",
        corpo: `Segunda mensagem inventada da carta ${id}, com outro ângulo sobre o mesmo assunto.`,
      },
      {
        id: "t3",
        offsetDays: 4,
        assunto: "assunto do terceiro toque que não é usado",
        corpo: `Terceira e última mensagem inventada da carta ${id}.`,
      },
    ],
    status: "aprovada",
    model: "sessao",
    dossieHash: "hash",
    createdAt: "2026-12-08T12:00:00Z",
    ...over,
  };
}

/** Registro de envio pela caixa de um toque de uma carta. */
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

function resposta(contactId: string, classification: Reply["classification"]): Reply {
  return {
    id: `r-${contactId}`,
    contactId,
    campaignSlug: slugDoLote("lote-teste"),
    classification,
    receivedAt: "2026-12-14T15:00:00Z",
    recordedAt: "2026-12-14T15:00:00Z",
  };
}

describe("elegibilidade", () => {
  it("carta aprovada de contato ativo sai com o primeiro toque", () => {
    const plano = planejarEnvioDeCartas(entrada({ letters: [carta("L1", "c1")], contacts: [contato("c1")] }));
    expect(plano.bloqueio).toBeUndefined();
    expect(plano.itens).toEqual([
      {
        letterId: "L1",
        lote: "lote-teste",
        contactId: "c1",
        toqueId: "t1",
        toqueIndex: 0,
        idempotencyKey: "carta/L1/t1",
        empresa: "dominio:c1-exemplo",
      },
    ]);
  });

  it("draft e reprovada não entram; simulada nunca sai, nem marcada como aprovada", () => {
    const simulada = carta("L3", "c3", { simulada: true });
    expect(cartaEnviavel(simulada)).toBe(false);
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [carta("L1", "c1", { status: "draft" }), carta("L2", "c2", { status: "reprovada" }), simulada],
        contacts: [contato("c1"), contato("c2"), contato("c3")],
      }),
    );
    expect(plano.itens).toEqual([]);
    expect(plano.pulados).toEqual([
      { letterId: "L3", contactId: "c3", motivo: "carta simulada (calibragem): nunca é enviada" },
    ]);
  });

  it("supressão, resposta, contato inativo e e-mail não verificado ficam de fora, com o motivo", () => {
    const suppressions: Suppression[] = [
      { email: "C1@c1-exemplo.com.br", reason: "unsubscribe", createdAt: "2026-12-10T00:00:00Z" },
    ];
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [
          carta("L1", "c1"),
          carta("L2", "c2"),
          carta("L3", "c3"),
          carta("L4", "c4"),
          carta("L5", "c5"),
          carta("L6", "c6"),
        ],
        contacts: [
          contato("c1"),
          contato("c2"),
          contato("c3", { status: "excluded", excludedReason: "fora do ICP" }),
          contato("c4", { verification: "risky" }),
          contato("c5"),
        ],
        suppressions,
        replies: [resposta("c2", "not_now"), resposta("c5", "ooo")],
      }),
    );
    // Só o c5 passa: ausência automática ("ooo") não é resposta de verdade.
    expect(plano.itens.map((i) => i.contactId)).toEqual(["c5"]);
    const motivo = (id: string) => plano.pulados.find((p) => p.letterId === id)?.motivo ?? "";
    expect(motivo("L1")).toMatch(/supressão/);
    expect(motivo("L2")).toMatch(/já respondeu/);
    expect(motivo("L3")).toMatch(/excluded \(fora do ICP\)/);
    expect(motivo("L4")).toMatch(/verificação "risky"/);
    expect(motivo("L6")).toMatch(/não está mais na base/);
  });

  it("um contato, uma carta: duas liberadas e nenhuma começada, nenhuma sai", () => {
    const plano = planejarEnvioDeCartas(
      entrada({ letters: [carta("L1", "c1"), carta("L2", "c1", { estrategia: "S1" })], contacts: [contato("c1")] }),
    );
    expect(plano.itens).toEqual([]);
    expect(plano.pulados.map((p) => p.letterId).sort()).toEqual(["L1", "L2"]);
    expect(plano.pulados[0]?.motivo).toMatch(/2 cartas liberadas para o mesmo contato/);
  });

  it("um contato, uma carta: a que já começou continua e a outra fica de fora", () => {
    const emCurso = carta("L1", "c1", { status: "enviada" });
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [emCurso, carta("L2", "c1")],
        contacts: [contato("c1")],
        sends: [envio(emCurso, "t1", "2026-12-08T14:00:00Z")],
      }),
    );
    expect(plano.itens.map((i) => `${i.letterId}/${i.toqueId}`)).toEqual(["L1/t2"]);
    expect(plano.pulados).toEqual([{ letterId: "L2", contactId: "c1", motivo: "o contato já recebe outra carta" }]);
  });

  it("no máximo 1 contato da mesma empresa (domínio) no mesmo dia", () => {
    const mesmoDominio = (id: string) => contato(id, { email: `${id}@aurora-exemplo.com.br` });
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [
          carta("L1", "c1", { createdAt: "2026-12-08T10:00:00Z" }),
          carta("L2", "c2", { createdAt: "2026-12-08T11:00:00Z" }),
          carta("L3", "c3", { createdAt: "2026-12-08T12:00:00Z" }),
          carta("L4", "c4"),
        ],
        contacts: [mesmoDominio("c1"), mesmoDominio("c2"), mesmoDominio("c3"), contato("c4")],
      }),
    );
    expect(plano.itens.map((i) => i.contactId)).toEqual(["c1", "c4"]);
    const motivo = "a empresa já tem 1 contato hoje (colegas só com 2 dias úteis de distância)";
    expect(plano.pulados).toEqual([
      { letterId: "L2", contactId: "c2", toqueId: "t1", motivo },
      { letterId: "L3", contactId: "c3", toqueId: "t1", motivo },
    ]);
  });

  it("o limite por empresa conta o que já saiu hoje pela caixa", () => {
    const mesmoDominio = (id: string) => contato(id, { email: `${id}@aurora-exemplo.com.br` });
    const jaFoi = carta("L1", "c1", { status: "enviada" });
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [jaFoi, carta("L2", "c2"), carta("L3", "c3"), carta("L4", "c4")],
        contacts: [mesmoDominio("c1"), mesmoDominio("c2"), mesmoDominio("c3"), contato("c4")],
        sends: [envio(jaFoi, "t1", "2026-12-15T12:30:00Z")],
      }),
    );
    expect(plano.itens.map((i) => i.contactId)).toEqual(["c4"]);
  });

  it("empresa.com, empresa.com.br e subdomínio são a MESMA empresa para o limite de um contato por dia", () => {
    const chave = (email: string) => chaveDaEmpresa(contato("c1", { email }));
    expect(chave("a@aurora-exemplo.com")).toBe(chave("b@aurora-exemplo.com.br"));
    expect(chave("a@mail.aurora-exemplo.com.br")).toBe(chave("b@aurora-exemplo.com.br"));
    expect(chave("a@aurora-exemplo.ind.br")).toBe(chave("b@aurora-exemplo.io"));
    expect(chave("a@aurora-exemplo.com.br")).not.toBe(chave("b@outra-exemplo.com.br"));
    expect(nomeNoDominio("empresa.xyz")).toBe("empresa");
    expect(nomeNoDominio("tech.br")).toBe("tech");
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [carta("L1", "c1"), carta("L2", "c2")],
        contacts: [
          contato("c1", { email: "ana@aurora-exemplo.com.br" }),
          contato("c2", { email: "bia@aurora-exemplo.com" }),
        ],
      }),
    );
    expect(plano.itens).toHaveLength(1);
  });

  it("supressão compara a caixa, não a grafia: gmail com ponto, +algo e googlemail são o mesmo endereço", () => {
    expect(chaveDeEmail("Ana.Silva+lista@GoogleMail.com")).toBe("anasilva@gmail.com");
    expect(chaveDeEmail("ana.silva+lista@empresa-exemplo.com.br")).toBe("ana.silva@empresa-exemplo.com.br");
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [carta("L1", "c1")],
        contacts: [contato("c1", { email: "ana.silva+novo@aurora-exemplo.com.br" })],
        suppressions: [
          { email: "ana.silva@aurora-exemplo.com.br", reason: "unsubscribe", createdAt: "2026-12-01T00:00:00Z" },
        ] as Suppression[],
      }),
    );
    expect(plano.itens).toEqual([]);
  });

  it("caixa pessoal não é empresa: cai no domínio cadastrado ou no nome", () => {
    expect(chaveDaEmpresa(contato("c1", { email: "a@aurora-exemplo.com.br" }))).toBe("dominio:aurora-exemplo");
    expect(chaveDaEmpresa(contato("c1", { email: "a@gmail.com", dominio: "www.Aurora-Exemplo.com.br" }))).toBe(
      "dominio:aurora-exemplo",
    );
    expect(chaveDaEmpresa(contato("c1", { email: "a@gmail.com", empresa: "Transportes Aurora Ltda." }))).toBe(
      "empresa:transportes aurora",
    );
    expect(chaveDaEmpresa(contato("c1", { email: "a@gmail.com", empresa: undefined }))).toBe("contato:c1");
  });

  it("texto com travessão não sai (lei 2 do MORK), com o motivo do lint", () => {
    const letter = carta("L1", "c1");
    letter.toques[0]!.corpo =
      "Mensagem inventada com travessão — que o lint da casa proíbe em qualquer e-mail enviado.";
    const plano = planejarEnvioDeCartas(entrada({ letters: [letter], contacts: [contato("c1")] }));
    expect(plano.itens).toEqual([]);
    expect(plano.pulados[0]?.motivo).toMatch(/lint do texto: cara-de-ia/);
  });
});

describe("follow-up em dias úteis", () => {
  it("somarDiasUteis pula fim de semana e feriado nacional", () => {
    expect(ehDiaUtil("2026-12-12")).toBe(false); // sábado
    expect(ehDiaUtil("2026-12-25")).toBe(false); // Natal, sexta-feira
    expect(somarDiasUteis("2026-12-10", 3)).toBe("2026-12-15"); // quinta + 3 = terça
    expect(somarDiasUteis("2026-12-11", 1)).toBe("2026-12-14"); // sexta + 1 = segunda
    expect(somarDiasUteis("2026-12-24", 1)).toBe("2026-12-28"); // quinta + 1, pulando Natal e fim de semana
    expect(somarDiasUteis("2026-12-10", 0)).toBe("2026-12-10");
  });

  it("t2 só vence depois de offsetDays dias ÚTEIS do t1, contados pela data local", () => {
    const letter = carta("L1", "c1", { status: "enviada" });
    // t1 saiu quinta 10/12 às 16:40 de São Paulo. t2 (+3 dias úteis) vence terça 15/12.
    const sends = [envio(letter, "t1", "2026-12-10T19:40:00Z")];
    const base = { letters: [letter], contacts: [contato("c1")], sends };

    const segunda = planejarEnvioDeCartas(entrada({ ...base, now: new Date("2026-12-14T13:00:00Z") }));
    expect(segunda.itens).toEqual([]);
    expect(segunda.aguardando).toEqual([{ letterId: "L1", contactId: "c1", toqueId: "t2", venceEm: "2026-12-15" }]);

    // Terça às 09:05: a hora do t1 (16:40) não conta, só a data.
    const terca = planejarEnvioDeCartas(entrada({ ...base, now: new Date("2026-12-15T12:05:00Z") }));
    expect(terca.itens.map((i) => `${i.letterId}/${i.toqueId}`)).toEqual(["L1/t2"]);
  });

  it("follow-up só sai se o anterior foi enviado e não houve bounce nem resposta", () => {
    const comBounce = carta("L1", "c1", { status: "enviada" });
    const comResposta = carta("L2", "c2", { status: "enviada" });
    const semMessageId = carta("L3", "c3", { status: "enviada" });
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [comBounce, comResposta, semMessageId],
        contacts: [contato("c1"), contato("c2"), contato("c3")],
        sends: [
          envio(comBounce, "t1", "2026-12-08T14:00:00Z", { status: "bounced" }),
          envio(comResposta, "t1", "2026-12-08T14:00:00Z"),
          envio(semMessageId, "t1", "2026-12-08T14:00:00Z", { messageId: undefined }),
        ],
        replies: [resposta("c2", "interested")],
      }),
    );
    expect(plano.itens).toEqual([]);
    const motivo = (id: string) => plano.pulados.find((p) => p.letterId === id)?.motivo ?? "";
    expect(motivo("L1")).toMatch(/bounce ou reclamação/);
    expect(motivo("L2")).toMatch(/já respondeu/);
    expect(motivo("L3")).toMatch(/Message-ID/);
  });

  it("follow-up vencido passa na frente de primeiro toque; sequência concluída não volta", () => {
    const emCurso = carta("L2", "c2", { status: "enviada" });
    const concluida = carta("L3", "c3", { status: "enviada" });
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [carta("L1", "c1"), emCurso, concluida],
        contacts: [contato("c1"), contato("c2"), contato("c3")],
        sends: [
          envio(emCurso, "t1", "2026-12-08T14:00:00Z"),
          envio(concluida, "t1", "2026-11-23T14:00:00Z"),
          envio(concluida, "t2", "2026-11-26T14:00:00Z"),
          envio(concluida, "t3", "2026-12-02T14:00:00Z"),
        ],
      }),
    );
    expect(plano.itens.map((i) => `${i.letterId}/${i.toqueId}`)).toEqual(["L2/t2", "L1/t1"]);
  });

  it("toque que falhou volta a ser elegível (failed não ocupa a vaga)", () => {
    const letter = carta("L1", "c1");
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [letter],
        contacts: [contato("c1")],
        sends: [envio(letter, "t1", "2026-12-14T14:00:00Z", { status: "failed", sentAt: undefined })],
      }),
    );
    expect(plano.itens.map((i) => i.toqueId)).toEqual(["t1"]);
  });
});

describe("bloqueios do canal", () => {
  const base = { letters: [carta("L1", "c1")], contacts: [contato("c1")] };
  const bloqueio = (over: Partial<EntradaDoPlano>) => {
    const plano = planejarEnvioDeCartas(entrada({ ...base, ...over }));
    expect(plano.itens).toEqual([]);
    expect(plano.elegiveis).toBe(1);
    return plano.bloqueio ?? "";
  };

  it("fim de semana, feriado nacional e fora da janela 09:00 a 17:30", () => {
    expect(bloqueio({ now: new Date("2026-12-12T13:00:00Z") })).toMatch(/fora de dia útil/);
    expect(bloqueio({ now: new Date("2026-12-25T13:00:00Z") })).toMatch(/feriado nacional: Natal/);
    expect(bloqueio({ now: new Date("2026-12-15T11:59:00Z") })).toMatch(/antes da janela/);
    expect(bloqueio({ now: new Date("2026-12-15T20:30:00Z") })).toMatch(/janela de envio encerrada/);
    // 16:29 ainda está na janela da tarde; 17:29 está na janela geral, mas fora das janelas de cartas.
    expect(planejarEnvioDeCartas(entrada({ ...base, now: new Date("2026-12-15T19:29:00Z") })).bloqueio).toBeUndefined();
    expect(bloqueio({ now: new Date("2026-12-15T20:29:00Z") })).toMatch(/janelas de cartas de hoje encerradas/);
  });

  it("breaker global", () => {
    expect(
      bloqueio({ state: { armed: true, breakerTrippedAt: "2026-12-14T12:00:00Z", breakerReason: "complaint" } }),
    ).toMatch(/circuit breaker global.*complaint/);
  });

  it("qualquer pending bloqueia, e a mensagem diz como resolver cada canal", () => {
    const outra = carta("L9", "c9", { status: "enviada" });
    const daCaixa = envio(outra, "t1", "2026-12-15T12:30:00Z", { status: "pending", sentAt: undefined });
    expect(bloqueio({ sends: [daCaixa] })).toMatch(/1 da caixa própria \(pnpm outbound:cartas pendentes\)/);
    const doResend: SendRecord = {
      id: "s-r",
      enrollmentId: "en1",
      contactId: "c8",
      campaignSlug: "campanha-antiga",
      stepId: "e1",
      idempotencyKey: "campanha-antiga/c8/e1",
      status: "pending",
    };
    expect(bloqueio({ sends: [doResend] })).toMatch(/1 do Resend \(pnpm outbound:send --resolve-pending/);
  });
});

describe("teto e rampa da caixa", () => {
  it("OUTBOUND_MAILBOX_DAILY_CAP: padrão 20, máximo 80, acima disso é erro de configuração", () => {
    expect(tetoConfigurado(undefined)).toBe(20);
    expect(tetoConfigurado("  ")).toBe(20);
    expect(tetoConfigurado("50")).toBe(50);
    expect(tetoConfigurado("80")).toBe(80);
    expect(() => tetoConfigurado("81")).toThrow(/passa do máximo de 80/);
    expect(() => tetoConfigurado("0")).toThrow(/inválido/);
    expect(() => tetoConfigurado("vinte")).toThrow(/inválido/);
    expect(() => tetoConfigurado("20.5")).toThrow(/inválido/);
  });

  it("rampa: 20 na primeira semana, mais 10 por semana, até o teto configurado", () => {
    const letter = carta("L1", "c1");
    // Envio contínuo (um por semana desde o primeiro e um ontem): sem pausa, a rampa não recomeça.
    const desde = (primeiroEnvio: string, configurado: number) => {
      const sends: SendRecord[] = [];
      for (let t = Date.parse(primeiroEnvio); t < TERCA_10H.getTime() - 86_400_000; t += 7 * 86_400_000) {
        sends.push(envio(letter, `t${sends.length}`, new Date(t).toISOString()));
      }
      sends.push(envio(letter, "ontem", new Date(TERCA_10H.getTime() - 86_400_000).toISOString()));
      return tetoDoDia(sends, TERCA_10H, UTC_OFFSET, configurado);
    };
    expect(tetoDoDia([], TERCA_10H, UTC_OFFSET, 80)).toMatchObject({ teto: 20, semana: 1, usadosHoje: 0 });
    expect(desde("2026-12-09T14:00:00Z", 80)).toMatchObject({ teto: 20, semana: 1 }); // 6 dias
    expect(desde("2026-12-08T14:00:00Z", 80)).toMatchObject({ teto: 30, semana: 2 }); // 7 dias
    expect(desde("2026-12-01T14:00:00Z", 80)).toMatchObject({ teto: 40, semana: 3 });
    expect(desde("2026-10-06T14:00:00Z", 80)).toMatchObject({ teto: 80, semana: 11 });
    expect(desde("2026-10-06T14:00:00Z", 50)).toMatchObject({ teto: 50 });
    expect(desde("2026-12-01T14:00:00Z", 20)).toMatchObject({ teto: 20, semana: 3 }); // teto padrão segura a rampa
    expect(desde("2026-12-01T14:00:00Z", 10)).toMatchObject({ teto: 10 });
  });

  it("conta só envios do canal mailbox: o que o Resend enviou não gasta teto nem começa a rampa", () => {
    const doResend = (i: number): SendRecord => ({
      id: `r${i}`,
      enrollmentId: "en",
      contactId: `x${i}`,
      campaignSlug: "campanha-antiga",
      stepId: "e1",
      idempotencyKey: `campanha-antiga/x${i}/e1`,
      resendEmailId: `re_${i}`,
      scheduledAt: "2026-12-15T12:30:00Z",
      sentAt: "2026-08-31T12:30:00Z",
      status: "delivered",
    });
    const letter = carta("L1", "c1");
    const sends = [
      ...Array.from({ length: 30 }, (_, i) => doResend(i)),
      envio(letter, "t1", "2026-12-15T12:10:00Z"),
      envio(carta("L2", "c2"), "t1", "2026-12-15T12:20:00Z", { status: "pending", sentAt: undefined }),
      envio(carta("L3", "c3"), "t1", "2026-12-15T12:30:00Z", { status: "failed", sentAt: undefined }),
      envio(carta("L4", "c4"), "t1", "2026-12-14T12:30:00Z"),
    ];
    // Hoje: 1 enviado + 1 pending. O failed e o de ontem não contam. A rampa começou ontem (semana 1).
    expect(tetoDoDia(sends, TERCA_10H, UTC_OFFSET, 80)).toEqual({ teto: 20, semana: 1, usadosHoje: 2, disponivel: 18 });
  });

  it("teto atingido bloqueia; o plano nunca passa do que sobra no dia", () => {
    const cartas = Array.from({ length: 25 }, (_, i) => carta(`L${i}`, `c${i}`));
    const contatos = cartas.map((l) => contato(l.contactId));
    const jaForam = cartas.slice(0, 18).map((l) => envio({ ...l, status: "enviada" }, "t1", "2026-12-15T12:10:00Z"));
    // Uma janela só, do tamanho da janela geral: aqui o assunto é o teto, não a distribuição no dia.
    const umaJanela = [JANELA];
    const quase = planejarEnvioDeCartas(
      entrada({ letters: cartas, contacts: contatos, sends: jaForam, max: 6, janelas: umaJanela }),
    );
    expect(quase.teto).toMatchObject({ teto: 20, usadosHoje: 18, disponivel: 2 });
    expect(quase.itens).toHaveLength(2);
    expect(quase.elegiveis).toBe(7);

    const cheio = cartas.slice(0, 20).map((l) => envio({ ...l, status: "enviada" }, "t1", "2026-12-15T12:10:00Z"));
    const plano = planejarEnvioDeCartas(
      entrada({ letters: cartas, contacts: contatos, sends: cheio, janelas: umaJanela }),
    );
    expect(plano.itens).toEqual([]);
    expect(plano.bloqueio).toMatch(/teto diário da caixa atingido \(20\/20\)/);
  });
});

/* ─── Execução: transporte falso, relógio e sorteio injetados (nada espera de verdade) ─── */

interface Cenario {
  store: OutboundStore;
  deps: DepsDoEnvio;
  enviadas: MailMessage[];
  esperas: number[];
  relogio: { agora: number };
  verificacoes: { n: number };
}

async function cenario(opts: {
  letters: Letter[];
  contacts: Contact[];
  sends?: SendRecord[];
  armed?: boolean;
  agora?: Date;
  max?: number;
  sorteios?: number[];
  aoEnviar?: (msg: MailMessage, n: number, store: OutboundStore) => Promise<void> | void;
  aoVerificar?: () => void;
  /** Trava OUTBOUND_CARTAS_ATIVO relida a cada e-mail (padrão: ligada). */
  travaAtiva?: () => boolean;
  /**
   * Vigia da caixa. Padrão "acompanha": leu agora e relê a cada espera (o relógio
   * andou, ele leu). Uma string fixa grava essa leitura e não muda mais; null = nunca leu.
   */
  vigia?: "acompanha" | string | null;
  enrollments?: Enrollment[];
}): Promise<Cenario> {
  const store = openStore(mkdtempSync(path.join(tmpdir(), "cartas-envio-")));
  await store.saveLetters(opts.letters);
  await store.saveContacts(opts.contacts);
  await store.saveSends(opts.sends ?? []);
  await store.saveState({ armed: opts.armed ?? true });
  await store.saveEnrollments(opts.enrollments ?? []);

  const relogio = { agora: (opts.agora ?? TERCA_10H).getTime() };
  const vigia = opts.vigia === undefined ? "acompanha" : opts.vigia;
  const vigiaLeu = async () => {
    if (vigia === "acompanha") {
      await store.saveCaixaEstado([{ id: "caixa", ultimaLeituraEm: new Date(relogio.agora).toISOString() }]);
    }
  };
  if (vigia === "acompanha") await vigiaLeu();
  else if (vigia !== null) await store.saveCaixaEstado([{ id: "caixa", ultimaLeituraEm: vigia }]);
  const enviadas: MailMessage[] = [];
  const esperas: number[] = [];
  const verificacoes = { n: 0 };
  const sorteios = [...(opts.sorteios ?? [])];
  const canal: MailChannel = {
    async send(msg) {
      enviadas.push(msg);
      await opts.aoEnviar?.(msg, enviadas.length, store);
      return { messageId: msg.messageId };
    },
    async verify() {
      verificacoes.n += 1;
      opts.aoVerificar?.();
    },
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
    // 0.2 = 120 s: com a folga do vigia (2 min depois do último envio) o seguinte pode sair.
    sortear: () => sorteios.shift() ?? 0.2,
    esperar: async (ms) => {
      esperas.push(ms);
      relogio.agora += ms;
      await vigiaLeu();
    },
    exclusivo: (fn) => fn(),
    travaAtiva: opts.travaAtiva ?? (() => true),
    novoId: () => `send-${++seq}`,
  };
  return { store, deps, enviadas, esperas, relogio, verificacoes };
}

const tresCartas = () => ({
  letters: [
    carta("L1", "c1", { createdAt: "2026-12-08T10:00:00Z" }),
    carta("L2", "c2", { createdAt: "2026-12-08T11:00:00Z" }),
    carta("L3", "c3", { createdAt: "2026-12-08T12:00:00Z" }),
  ],
  contacts: [contato("c1"), contato("c2"), contato("c3")],
});

describe("gotejamento", () => {
  it("o intervalo sorteado fica entre 90 e 240 segundos", () => {
    expect(intervaloDoGotejamento(0)).toBe(90_000);
    expect(intervaloDoGotejamento(0.5)).toBe(165_000);
    expect(intervaloDoGotejamento(1)).toBe(240_000);
    expect(intervaloDoGotejamento(-3)).toBe(INTERVALO_MIN_MS);
    expect(intervaloDoGotejamento(7)).toBe(INTERVALO_MAX_MS);
  });

  it("envia um de cada vez, com intervalo aleatório entre eles, e grava tudo", async () => {
    const c = await cenario({ ...tresCartas(), sorteios: [0.2, 0.5, 0.9] });
    const resultado = await executarEnvioDeCartas(c.deps);

    expect(resultado.parada.motivo).toBe("sem-elegivel");
    expect(resultado.enviados.map((e) => e.letterId)).toEqual(["L1", "L2", "L3"]);
    // Duas esperas para três e-mails: depois do último a fila está vazia e ninguém espera à toa.
    expect(c.esperas).toEqual([120_000, 165_000]);
    expect(c.verificacoes.n).toBe(1);

    expect(c.enviadas.map((m) => m.to)).toEqual([
      "c1@c1-exemplo.com.br",
      "c2@c2-exemplo.com.br",
      "c3@c3-exemplo.com.br",
    ]);
    expect(c.enviadas[0]?.subject).toBe("conferência no recebimento l1");
    expect(new Set(c.enviadas.map((m) => m.messageId)).size).toBe(3);
    for (const m of c.enviadas) {
      expect(m.messageId).toMatch(/^<[0-9a-f-]{36}@remetente-exemplo\.com\.br>$/);
      expect(m.inReplyTo).toBeUndefined();
    }

    const sends = await c.store.sends();
    expect(sends).toHaveLength(3);
    expect(sends[0]).toEqual({
      id: "send-1",
      enrollmentId: "carta:L1",
      contactId: "c1",
      campaignSlug: "cartas:lote-teste",
      stepId: "t1",
      idempotencyKey: "carta/L1/t1",
      scheduledAt: "2026-12-15T13:00:00.000Z",
      sentAt: "2026-12-15T13:00:00.000Z",
      status: "sent",
      canal: "mailbox",
      messageId: c.enviadas[0]?.messageId,
      letterId: "L1",
    });
    expect(sends[1]?.sentAt).toBe("2026-12-15T13:02:00.000Z");
    expect(sends[2]?.sentAt).toBe("2026-12-15T13:04:45.000Z");

    // O t1 saiu: a carta vira "enviada".
    expect((await c.store.letters()).map((l) => l.status)).toEqual(["enviada", "enviada", "enviada"]);

    const eventos = await c.store.events();
    expect(eventos.map((e) => `${e.type}|${e.sourceKey}|${e.campaignSlug}`)).toEqual([
      "sent|mailbox:send-1|cartas:lote-teste",
      "sent|mailbox:send-2|cartas:lote-teste",
      "sent|mailbox:send-3|cartas:lote-teste",
    ]);

    // Uma linha de atividade por envio, sem e-mail de contato.
    const atividades = await c.store.agentActivities();
    expect(atividades).toHaveLength(3);
    expect(atividades[0]?.summary).toBe("Carta enviada pela caixa própria: t1 do lote lote-teste (contato c1).");
    expect(atividades[0]?.refs).toEqual({ contactId: "c1", campaignSlug: "cartas:lote-teste" });
    expect(JSON.stringify(atividades)).not.toContain("@");
  });

  it("cada execução envia no máximo --max e não espera depois do último", async () => {
    const letters = Array.from({ length: 8 }, (_, i) =>
      carta(`L${i}`, `c${i}`, { createdAt: `2026-12-08T1${i}:00:00Z` }),
    );
    const c = await cenario({ letters, contacts: letters.map((l) => contato(l.contactId)), max: 2, sorteios: [1] });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.enviados).toHaveLength(2);
    expect(resultado.parada.motivo).toBe("limite");
    expect(c.esperas).toEqual([240_000]);
    expect((await c.store.sends()).filter((s) => s.status === "sent")).toHaveLength(2);
  });

  it("para se o próximo e-mail cairia fora da janela de cartas", async () => {
    // 11:28 em São Paulo. Com 240 s de intervalo o seguinte sairia 11:32, depois do fim da manhã (11:30).
    const c = await cenario({ ...tresCartas(), agora: new Date("2026-12-15T14:28:00Z"), sorteios: [1] });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.enviados).toHaveLength(1);
    expect(resultado.parada.motivo).toBe("janela");
    expect(c.esperas).toEqual([]);
  });

  it("refaz o plano a cada e-mail: resposta registrada no meio da execução tira o contato da fila", async () => {
    const c = await cenario({
      ...tresCartas(),
      aoEnviar: async (_msg, n, store) => {
        if (n === 1) await store.saveReplies([resposta("c2", "interested")]);
      },
    });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.enviados.map((e) => e.contactId)).toEqual(["c1", "c3"]);
  });

  it("automação desarmada: nada sai e nada é gravado", async () => {
    const c = await cenario({ ...tresCartas(), armed: false });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.enviados).toEqual([]);
    expect(resultado.parada.motivo).toBe("desarmada");
    expect(c.enviadas).toEqual([]);
    expect(await c.store.sends()).toEqual([]);
  });

  it("outra execução enviou há 30 segundos para OUTRA empresa: esta espera o intervalo de gente e então envia", async () => {
    const anterior = carta("L0", "c0", { status: "enviada" });
    const c = await cenario({
      letters: [anterior, carta("L1", "c1")],
      contacts: [contato("c0"), contato("c1")],
      sends: [envio(anterior, "t1", new Date(TERCA_10H.getTime() - 30_000).toISOString())],
      max: 1,
    });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.parada.motivo).not.toBe("aguardando-vigia");
    expect(c.esperas.length).toBeGreaterThan(0);
    expect(c.esperas[0]).toBeLessThanOrEqual(90_000);
    expect(c.enviadas).toHaveLength(1);
  });
});

describe("follow-up na mesma conversa (execução)", () => {
  it("o t2 sai como resposta ao t1 gravado: Re:, In-Reply-To e References", async () => {
    const letter = carta("L1", "c1", { status: "enviada" });
    const t1 = envio(letter, "t1", "2026-12-08T14:00:00Z");
    const c = await cenario({ letters: [letter], contacts: [contato("c1")], sends: [t1] });
    const resultado = await executarEnvioDeCartas(c.deps);

    expect(resultado.enviados.map((e) => e.toqueId)).toEqual(["t2"]);
    const msg = c.enviadas[0] as MailMessage;
    expect(msg.subject).toBe("Re: conferência no recebimento l1");
    expect(msg.inReplyTo).toBe(t1.messageId);
    expect(msg.references).toEqual([t1.messageId]);
    expect(msg.text).toContain("Segunda mensagem inventada da carta L1");
    const gravado = (await c.store.sends()).find((s) => s.stepId === "t2");
    expect(gravado).toMatchObject({ status: "sent", idempotencyKey: "carta/L1/t2", messageId: msg.messageId });
  });

  it("o t3 lista o t1 e o t2 em References", async () => {
    const letter = carta("L1", "c1", { status: "enviada" });
    const t1 = envio(letter, "t1", "2026-12-01T14:00:00Z");
    const t2 = envio(letter, "t2", "2026-12-04T14:00:00Z");
    const c = await cenario({ letters: [letter], contacts: [contato("c1")], sends: [t1, t2] });
    await executarEnvioDeCartas(c.deps);
    const msg = c.enviadas[0] as MailMessage;
    expect(msg.inReplyTo).toBe(t1.messageId);
    expect(msg.references).toEqual([t1.messageId, t2.messageId]);
  });
});

describe("toque seguinte exige o vigia vivo nesta máquina (batimento local)", () => {
  const agora = TERCA_10H;
  const ha = (min: number) => new Date(agora.getTime() - min * 60_000).toISOString();

  it("a regra: sem batimento, batimento velho ou sem conexão bloqueiam; recente e conectado libera", () => {
    expect(bloqueioDoBatimento(null, agora)?.tipo).toBe("atrasado");
    expect(bloqueioDoBatimento({ conectado: true, batimentoEm: ha(8) }, agora)?.motivo).toContain("8 minutos");
    expect(bloqueioDoBatimento({ conectado: false, batimentoEm: ha(1) }, agora)?.motivo).toContain("sem conexão");
    expect(bloqueioDoBatimento({ conectado: true, batimentoEm: "data torta" }, agora)?.tipo).toBe("atrasado");
    expect(bloqueioDoBatimento({ conectado: true, batimentoEm: ha(6) }, agora)).toBeUndefined();
    expect(BATIMENTO_LOCAL_MAX_MS).toBe(7 * 60_000);
  });

  it("o t2 não sai com o vigia caído, mesmo com a leitura do store ainda dentro dos 45 minutos", async () => {
    const letter = carta("L1", "c1", { status: "enviada" });
    const t1 = envio(letter, "t1", "2026-12-08T14:00:00Z");
    // A leitura gravada no store tem 44 minutos: a regra antiga deixava o toque sair.
    const c = await cenario({ letters: [letter], contacts: [contato("c1")], sends: [t1], vigia: ha(44) });
    const caido = await executarEnvioDeCartas({ ...c.deps, batimentoDoVigia: async () => null });
    expect(caido.enviados).toEqual([]);
    expect(caido.parada.motivo).toBe("vigia-atrasado");
    expect(c.enviadas).toEqual([]);
    expect((await c.store.sends()).map((s) => s.stepId)).toEqual(["t1"]);

    const vivo = await executarEnvioDeCartas({
      ...c.deps,
      batimentoDoVigia: async () => ({ conectado: true, batimentoEm: ha(2) }),
    });
    expect(vivo.enviados.map((e) => e.toqueId)).toEqual(["t2"]);
  });

  it("o primeiro toque não depende do batimento local (só da leitura gravada)", async () => {
    const c = await cenario({ letters: [carta("L1", "c1")], contacts: [contato("c1")], max: 1 });
    const r = await executarEnvioDeCartas({ ...c.deps, batimentoDoVigia: async () => null });
    expect(r.enviados.map((e) => e.toqueId)).toEqual(["t1"]);
  });
});

describe("write-ahead e erros", () => {
  it("o registro pending, já com o Message-ID, existe ANTES de o SMTP ser chamado", async () => {
    let vistoNoEnvio: SendRecord[] = [];
    const c = await cenario({
      ...tresCartas(),
      max: 1,
      aoEnviar: async (_msg, _n, store) => {
        vistoNoEnvio = await store.sends();
      },
    });
    await executarEnvioDeCartas(c.deps);
    expect(vistoNoEnvio).toHaveLength(1);
    expect(vistoNoEnvio[0]).toMatchObject({
      status: "pending",
      canal: "mailbox",
      idempotencyKey: "carta/L1/t1",
      messageId: c.enviadas[0]?.messageId,
      letterId: "L1",
    });
    expect(vistoNoEnvio[0]?.sentAt).toBeUndefined();
  });

  it("recusa do servidor: marca failed sem PII, registra e PÁRA (não tenta o seguinte)", async () => {
    const c = await cenario({
      ...tresCartas(),
      aoEnviar: (_msg, n) => {
        if (n === 2)
          throw new MailChannelError("rejeitado", "SMTP 554 5.7.1", "O servidor recusou a mensagem (SMTP 554 5.7.1).");
      },
    });
    const resultado = await executarEnvioDeCartas(c.deps);

    expect(resultado.enviados.map((e) => e.letterId)).toEqual(["L1"]);
    expect(resultado.parada.motivo).toBe("erro-envio");
    expect(c.enviadas).toHaveLength(2);

    const sends = await c.store.sends();
    expect(sends.map((s) => `${s.letterId}:${s.status}`)).toEqual(["L1:sent", "L2:failed"]);
    expect(sends[1]?.error).toBe("SMTP 554 5.7.1");
    expect((await c.store.letters()).map((l) => l.status)).toEqual(["enviada", "aprovada", "aprovada"]);
    expect((await c.store.events()).map((e) => e.type)).toEqual(["sent", "failed"]);
    const atividades = await c.store.agentActivities();
    expect(atividades.at(-1)?.summary).toMatch(
      /falhou e a execução parou: t1 do lote lote-teste \(contato c2\), SMTP 554 5\.7\.1/,
    );
    expect(JSON.stringify([sends, atividades])).not.toContain("c2@");

    // failed libera o toque: a próxima execução volta a considerá-lo.
    const depois = await cenario({
      letters: await c.store.letters(),
      contacts: [contato("c1"), contato("c2"), contato("c3")],
      sends,
      max: 1,
      vigia: new Date(TERCA_10H.getTime() + 10 * 60_000).toISOString(),
    });
    depois.relogio.agora += 10 * 60_000;
    expect((await executarEnvioDeCartas(depois.deps)).enviados.map((e) => e.letterId)).toEqual(["L2"]);
  });

  it("erro de autenticação no login: pára tudo antes de gravar qualquer coisa", async () => {
    const c = await cenario({
      ...tresCartas(),
      aoVerificar: () => {
        throw new MailChannelError("auth", "SMTP 535 5.7.8", "Login recusado pelo servidor.");
      },
    });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.parada).toEqual({ motivo: "erro-auth", detalhe: "Login recusado pelo servidor." });
    expect(c.enviadas).toEqual([]);
    expect(await c.store.sends()).toEqual([]);
  });

  it("erro de autenticação no meio da execução: failed e parada por auth", async () => {
    const c = await cenario({
      ...tresCartas(),
      aoEnviar: () => {
        throw new MailChannelError("auth", "SMTP 535 5.7.8", "Login recusado pelo servidor.");
      },
    });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.parada.motivo).toBe("erro-auth");
    expect((await c.store.sends()).map((s) => `${s.status}:${s.error}`)).toEqual(["failed:SMTP 535 5.7.8"]);
  });

  it("envio incerto: o pending fica, bloqueia a próxima execução e só a resolução manual libera", async () => {
    const c = await cenario({
      ...tresCartas(),
      aoEnviar: () => {
        throw new MailChannelError("incerto", "ETIMEDOUT", "A conexão caiu no meio da operação (ETIMEDOUT).");
      },
    });
    const primeira = await executarEnvioDeCartas(c.deps);
    expect(primeira.parada.motivo).toBe("incerto");
    expect(primeira.enviados).toEqual([]);
    const pendentes = await c.store.sends();
    expect(pendentes.map((s) => s.status)).toEqual(["pending"]);
    expect(pendentes[0]?.messageId).toBe(c.enviadas[0]?.messageId);

    // Nova execução, com o canal já funcionando: recusa por causa do pending.
    const segunda = await cenario({
      letters: await c.store.letters(),
      contacts: tresCartas().contacts,
      sends: pendentes,
    });
    const bloqueada = await executarEnvioDeCartas(segunda.deps);
    expect(bloqueada.parada.motivo).toBe("bloqueio");
    expect(bloqueada.parada.detalhe).toMatch(/1 envio\(s\) "pending".*pnpm outbound:cartas pendentes/);
    expect(segunda.enviadas).toEqual([]);

    // Conferido na pasta Enviados: saiu. Vira sent, com o Message-ID que já estava gravado, e a carta vira enviada.
    const saiu = resolverPendentesDaCaixa(pendentes, await c.store.letters(), "sent");
    expect(saiu.resolvidos).toHaveLength(1);
    expect(saiu.sends[0]).toMatchObject({
      status: "sent",
      sentAt: "2026-12-15T13:00:00.000Z",
      messageId: pendentes[0]?.messageId,
    });
    expect(saiu.letters.map((l) => l.status)).toEqual(["enviada", "aprovada", "aprovada"]);

    // Conferido e não saiu: vira failed e o toque volta a ser elegível.
    const naoSaiu = resolverPendentesDaCaixa(pendentes, await c.store.letters(), "failed");
    expect(naoSaiu.sends[0]?.status).toBe("failed");
    expect(naoSaiu.letters.map((l) => l.status)).toEqual(["aprovada", "aprovada", "aprovada"]);
  });

  it("a resolução da caixa não toca em pending do Resend", () => {
    const doResend: SendRecord = {
      id: "s-r",
      enrollmentId: "en1",
      contactId: "c8",
      campaignSlug: "campanha-antiga",
      stepId: "e1",
      idempotencyKey: "campanha-antiga/c8/e1",
      status: "pending",
    };
    const r = resolverPendentesDaCaixa([doResend], [], "failed");
    expect(r.resolvidos).toEqual([]);
    expect(r.sends).toEqual([doResend]);
  });
});

describe("sync do Resend ignora o canal mailbox", () => {
  it("isPollable devolve false para envio da caixa própria, mesmo com cara de consultável", () => {
    const agora = new Date("2026-12-15T13:00:00Z");
    const daCaixa = envio(carta("L1", "c1"), "t1", "2026-12-15T12:00:00Z");
    expect(isPollable(daCaixa, agora)).toBe(false);
    // Nem que um id do Resend apareça no registro por engano.
    expect(isPollable({ ...daCaixa, resendEmailId: "re_engano" }, agora)).toBe(false);
    // O caminho antigo continua igual: sem `canal` (ou "resend") e com id, consulta.
    const antigo: SendRecord = { ...daCaixa, canal: undefined, letterId: undefined, resendEmailId: "re_1" };
    expect(isPollable(antigo, agora)).toBe(true);
    expect(isPollable({ ...antigo, canal: "resend" }, agora)).toBe(true);
  });
});

describe("aprovação por amostra", () => {
  const AGORA = new Date("2026-12-14T18:00:00Z");
  const SEM_HISTORICO = { enrollments: [], sends: [] };
  const draft = (id: string, contactId: string, over: Partial<Letter> = {}) =>
    carta(id, contactId, { status: "draft", ...over });

  it("draft vira aprovada, com quem e quando; reprovada fica de fora e o resto não é mexido", () => {
    const deOutroLote = draft("L9", "c9", { lote: "outro-lote" });
    const letters = [draft("L1", "c1"), draft("L2", "c2"), draft("L3", "c3", { status: "reprovada" }), deOutroLote];
    const r = aprovarLote(letters, "lote-teste", " Fulano de Tal ", AGORA, SEM_HISTORICO);
    expect(r.aprovadas.map((l) => l.id)).toEqual(["L1", "L2"]);
    expect(r.reprovadas).toBe(1);
    expect(r.rows[0]).toMatchObject({
      status: "aprovada",
      aprovadaPor: "Fulano de Tal",
      aprovadaEm: "2026-12-14T18:00:00.000Z",
    });
    expect(r.rows[2]).toBe(letters[2]);
    expect(r.rows[3]).toBe(deOutroLote);
    expect(r.aprovadas.every(cartaEnviavel)).toBe(true);
    // A coleção original não é mutada.
    expect(letters[0]?.status).toBe("draft");
  });

  it("recusa lote com carta simulada: nada é aprovado", () => {
    const letters = [draft("L1", "c1"), draft("L2", "c2", { simulada: true })];
    expect(() => aprovarLote(letters, "lote-teste", "Fulano", AGORA, SEM_HISTORICO)).toThrow(AprovacaoRecusada);
    expect(() => aprovarLote(letters, "lote-teste", "Fulano", AGORA, SEM_HISTORICO)).toThrow(
      /1 carta simulada.*nunca é enviada/,
    );
  });

  it("recusa lote sem nenhuma carta em draft e lote que não existe", () => {
    const letters = [draft("L1", "c1", { status: "reprovada" }), carta("L2", "c2", { status: "aprovada" })];
    expect(() => aprovarLote(letters, "lote-teste", "Fulano", AGORA, SEM_HISTORICO)).toThrow(
      /não tem nenhuma carta em draft/,
    );
    expect(() => aprovarLote(letters, "lote-fantasma", "Fulano", AGORA, SEM_HISTORICO)).toThrow(/não tem cartas/);
  });

  it("recusa quando um contato ficaria com duas cartas liberadas", () => {
    expect(() =>
      aprovarLote(
        [draft("L1", "c1"), draft("L2", "c1", { estrategia: "S1" })],
        "lote-teste",
        "Fulano",
        AGORA,
        SEM_HISTORICO,
      ),
    ).toThrow(/1 contato ficaria com mais de uma carta liberada/);
    const jaEnviada = carta("L0", "c1", { lote: "lote-anterior", status: "enviada" });
    expect(() => aprovarLote([jaEnviada, draft("L1", "c1")], "lote-teste", "Fulano", AGORA, SEM_HISTORICO)).toThrow(
      /mais de uma carta liberada/,
    );
  });

  it("exige o nome de quem aprovou, e agente não aprova (lei 1 do MORK)", () => {
    const letters = [draft("L1", "c1")];
    expect(() => aprovarLote(letters, "lote-teste", "  ", AGORA, SEM_HISTORICO)).toThrow(/--by/);
    expect(() => aprovarLote(letters, "lote-teste", "MORK", AGORA, SEM_HISTORICO)).toThrow(/não pode aprovar/);
    expect(() => aprovarLote(letters, "lote-teste", "claude", AGORA, SEM_HISTORICO)).toThrow(/não pode aprovar/);
  });
});

/* ─── Vigia da caixa: resposta lida pela caixa pára a sequência ─── */

function daCaixa(contactId: string, letterId: string, tipo: InboxItem["tipo"]): InboxItem {
  return {
    id: `i-${contactId}`,
    contactId,
    letterId,
    sendId: `s-${letterId}`,
    recebidaEm: "2026-12-09T15:00:00Z",
    assunto: "Re: teste",
    texto: tipo === "ausencia" ? "Estou de férias." : "Pode ser, me conta mais.",
    messageId: `<m-${contactId}@example.com>`,
    tipo,
    revisar: false,
    registradaEm: "2026-12-09T15:00:01Z",
  };
}

describe("plano respeita a caixa (vigia)", () => {
  it("resposta de gente lida na caixa pára o follow-up; ausência automática não", () => {
    const respondeu = carta("L1", "c1", { status: "enviada" });
    const deFerias = carta("L2", "c2", { status: "enviada" });
    const base = {
      letters: [respondeu, deFerias],
      contacts: [contato("c1"), contato("c2")],
      sends: [envio(respondeu, "t1", "2026-12-08T14:00:00Z"), envio(deFerias, "t1", "2026-12-08T14:00:00Z")],
      now: new Date("2026-12-15T13:00:00Z"),
    };
    const semCaixa = planejarEnvioDeCartas(entrada(base));
    expect(semCaixa.itens.map((i) => i.letterId).sort()).toEqual(["L1", "L2"]);

    const comCaixa = planejarEnvioDeCartas(
      entrada({ ...base, inbox: [daCaixa("c1", "L1", "resposta"), daCaixa("c2", "L2", "ausencia")] }),
    );
    expect(comCaixa.itens.map((i) => i.letterId)).toEqual(["L2"]);
    expect(comCaixa.pulados.find((p) => p.letterId === "L1")?.motivo ?? "").toMatch(/já respondeu/);
  });
});

/* ─── Ritmo de gente: distribuição no dia (PRD-PROSPECT §14, melhoria 1) ─── */

/** Hora local de São Paulo (UTC-3) num dia de dezembro de 2026, como Date. */
function em(dia: string, hora: string): Date {
  return new Date(`${dia}T${hora}:00-03:00`);
}

/** `n` envios da caixa já feitos no instante dado, para contatos que não estão no plano. */
function enviosFeitos(n: number, instante: Date, prefixo = "x"): SendRecord[] {
  return Array.from({ length: n }, (_, i) =>
    envio(carta(`${prefixo}L${i}`, `${prefixo}c${i}`, { status: "enviada" }), "t1", instante.toISOString()),
  );
}

describe("ritmo de gente: janelas e cota do dia", () => {
  it("OUTBOUND_CARTAS_JANELAS: padrão 09:00 a 11:30 e 14:00 a 16:30; formato errado é erro de configuração", () => {
    expect(janelasConfiguradas(undefined)).toEqual([
      { startMin: 540, endMin: 690 },
      { startMin: 840, endMin: 990 },
    ]);
    expect(janelasConfiguradas(" ")).toEqual(JANELAS_PADRAO);
    expect(janelasConfiguradas("08:30-10:00, 13:00-15:00")).toEqual([
      { startMin: 510, endMin: 600 },
      { startMin: 780, endMin: 900 },
    ]);
    expect(() => janelasConfiguradas("9h-11h")).toThrow(/OUTBOUND_CARTAS_JANELAS inválido/);
    expect(() => janelasConfiguradas("14:00-16:30,09:00-11:30")).toThrow(/fora de ordem ou sobrepostas/);
    expect(() => janelasConfiguradas("09:00-09:15")).toThrow(/pelo menos 30 minutos/);
    expect(() => janelasConfiguradas("25:00-26:00")).toThrow(/hora inexistente/);
  });

  it("semana com teto 20: segunda 16, terça a quinta 20, sexta 10 só de manhã, fim de semana e feriado 0", () => {
    const semana = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
    expect(semana.map(pesoDoDia)).toEqual([0.8, 1, 1, 1, 0.5, 0, 0]);
    expect(semana.map((d) => cotaDoDia(d, 20))).toEqual([16, 20, 20, 20, 10, 0, 0]);
    expect(semana.map((d) => cotasDasJanelas(cotaDoDia(d, 20), janelasDoDia(d, JANELAS_PADRAO).length))).toEqual([
      [8, 8],
      [10, 10],
      [10, 10],
      [10, 10],
      [10],
      [],
      [],
    ]);
    // Natal (sexta, 25/12) é feriado nacional: nada sai.
    expect(cotaDoDia("2026-12-25", 20)).toBe(0);
    expect(janelasDoDia("2026-12-25", JANELAS_PADRAO)).toEqual([]);
    // Sobra da divisão vai para a primeira janela; o peso arredonda para baixo.
    expect(cotasDasJanelas(11, 2)).toEqual([6, 5]);
    expect(cotaDoDia("2026-12-14", 25)).toBe(20);
    expect(cotaDoDia("2026-12-18", 25)).toBe(12);
  });

  it("cota da janela atingida bloqueia com a hora da próxima; a sobra da manhã não passa para a tarde", () => {
    const manha = enviosFeitos(10, em("2026-12-15", "09:20"));
    const r = ritmoAgora(manha, em("2026-12-15", "10:40"), UTC_OFFSET, 20);
    expect(r).toMatchObject({ cotaDoDia: 20, usadosHoje: 10, janelaAtual: 0, disponivel: 0 });
    expect(r.bloqueio).toBe("cota desta janela atingida (10/10, 09:00 a 11:30); a próxima janela abre às 14:00");

    // Entre as janelas: nada sai, e a mensagem diz quando volta.
    expect(ritmoAgora([], em("2026-12-15", "12:10"), UTC_OFFSET, 20).bloqueio).toMatch(
      /fora das janelas de cartas: a próxima abre às 14:00/,
    );
    // Manhã sem nenhum envio (Mac desligado): à tarde cabem 10, não 20.
    expect(ritmoAgora([], em("2026-12-15", "14:30"), UTC_OFFSET, 20)).toMatchObject({ janelaAtual: 1, disponivel: 10 });
    // Envio feito fora das janelas (manual) gasta a cota do dia, não a da janela.
    const tarde = ritmoAgora(enviosFeitos(14, em("2026-12-15", "12:00")), em("2026-12-15", "14:30"), UTC_OFFSET, 20);
    expect(tarde).toMatchObject({ disponivel: 6 });
  });

  it("sexta só de manhã, com metade da cota", () => {
    expect(ritmoAgora([], em("2026-12-18", "09:10"), UTC_OFFSET, 20)).toMatchObject({
      pesoDoDia: 0.5,
      cotaDoDia: 10,
      disponivel: 10,
    });
    expect(ritmoAgora([], em("2026-12-18", "14:30"), UTC_OFFSET, 20).bloqueio).toMatch(
      /janelas de cartas de hoje encerradas .*sexta só de manhã/,
    );
  });

  it("o plano nunca passa da cota da janela, mesmo com --max maior", () => {
    const letters = Array.from({ length: 15 }, (_, i) => carta(`L${i}`, `c${i}`));
    const contacts = letters.map((l) => contato(l.contactId));
    const terca = planejarEnvioDeCartas(entrada({ letters, contacts, now: em("2026-12-15", "09:05"), max: 20 }));
    expect(terca.itens).toHaveLength(10);
    expect(terca.elegiveis).toBe(15);
    const segunda = planejarEnvioDeCartas(entrada({ letters, contacts, now: em("2026-12-14", "09:05"), max: 20 }));
    expect(segunda.itens).toHaveLength(8);
    const sextaTarde = planejarEnvioDeCartas(entrada({ letters, contacts, now: em("2026-12-18", "15:00"), max: 20 }));
    expect(sextaTarde.itens).toEqual([]);
    expect(sextaTarde.bloqueio).toMatch(/sexta só de manhã/);
  });

  it("--max auto: cota da janela dividida pelos 3 gatilhos, para cima; fora de janela, 0", () => {
    const max = (quando: Date) => maxDoGatilho(ritmoAgora([], quando, UTC_OFFSET, 20));
    expect(max(em("2026-12-15", "09:30"))).toBe(4); // 10 na janela
    expect(max(em("2026-12-14", "14:10"))).toBe(3); // segunda: 8 na janela
    expect(max(em("2026-12-18", "10:00"))).toBe(4); // sexta: 10 só de manhã
    expect(max(em("2026-12-15", "12:30"))).toBe(0);
    expect(max(em("2026-12-19", "10:00"))).toBe(0); // sábado
  });

  it("a execução pára na cota da janela, sem rajada, mesmo com --max alto", async () => {
    const letters = Array.from({ length: 12 }, (_, i) =>
      carta(`L${i}`, `c${i}`, { createdAt: `2026-12-08T${String(10 + i).padStart(2, "0")}:00:00Z` }),
    );
    const c = await cenario({
      letters,
      contacts: letters.map((l) => contato(l.contactId)),
      agora: em("2026-12-15", "09:05"),
      max: 20,
    });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.enviados).toHaveLength(10);
    expect(resultado.parada.motivo).toBe("sem-elegivel");
    // Nove esperas de 120 s (sorteio 0.2) entre dez e-mails: nada saiu no mesmo minuto.
    expect(c.esperas).toEqual(Array.from({ length: 9 }, () => 120_000));
  });
});

describe("ritmo de gente: colegas da mesma empresa", () => {
  const daAurora = (id: string) => contato(id, { email: `${id}@aurora-exemplo.com.br` });

  it("colega só com 2 dias úteis de distância: segunda para um, quarta para o outro", () => {
    const jaFoi = carta("L1", "c1", { status: "enviada" });
    const base = {
      letters: [jaFoi, carta("L2", "c2")],
      contacts: [daAurora("c1"), daAurora("c2")],
      sends: [envio(jaFoi, "t1", em("2026-12-14", "09:30").toISOString())],
    };
    const terca = planejarEnvioDeCartas(entrada({ ...base, now: em("2026-12-15", "09:30") }));
    expect(terca.itens).toEqual([]);
    expect(terca.pulados).toContainEqual({
      letterId: "L2",
      contactId: "c2",
      toqueId: "t1",
      motivo: "um colega da mesma empresa recebeu e-mail há menos de 2 dias úteis (fica para depois)",
    });
    const quarta = planejarEnvioDeCartas(entrada({ ...base, now: em("2026-12-16", "09:30") }));
    expect(quarta.itens.map((i) => i.contactId)).toEqual(["c2"]);
  });

  it("a distância é em dias úteis: colega na sexta, o próximo só na terça", () => {
    const jaFoi = carta("L1", "c1", { status: "enviada" });
    const base = {
      letters: [jaFoi, carta("L2", "c2")],
      contacts: [daAurora("c1"), daAurora("c2")],
      sends: [envio(jaFoi, "t1", em("2026-12-18", "09:30").toISOString())],
    };
    expect(planejarEnvioDeCartas(entrada({ ...base, now: em("2026-12-21", "09:30") })).itens).toEqual([]);
    expect(
      planejarEnvioDeCartas(entrada({ ...base, now: em("2026-12-22", "09:30") })).itens.map((i) => i.contactId),
    ).toEqual(["c2"]);
  });

  it("vale também para follow-up: o t2 de um espera o t1 recente do colega", () => {
    const l1 = carta("L1", "c1", { status: "enviada" });
    const l2 = carta("L2", "c2", { status: "enviada" });
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [l1, l2],
        contacts: [daAurora("c1"), daAurora("c2")],
        // t1 de c1 na quinta 10/12 (t2 vence na terça 15); t1 de c2 na segunda 14.
        sends: [
          envio(l1, "t1", em("2026-12-10", "09:30").toISOString()),
          envio(l2, "t1", em("2026-12-14", "09:30").toISOString()),
        ],
        now: em("2026-12-15", "09:30"),
      }),
    );
    expect(plano.itens).toEqual([]);
    expect(plano.pulados.map((p) => [p.contactId, p.toqueId])).toContainEqual(["c1", "t2"]);
  });

  it("o próprio histórico do contato não conta como colega", () => {
    const l1 = carta("L1", "c1", { status: "enviada" });
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [l1],
        contacts: [daAurora("c1")],
        sends: [envio(l1, "t1", em("2026-12-10", "09:30").toISOString())],
        now: em("2026-12-15", "09:30"),
      }),
    );
    expect(plano.itens.map((i) => [i.contactId, i.toqueId])).toEqual([["c1", "t2"]]);
  });
});

describe("agendamento das cartas no Mac (gatilhos)", () => {
  it("3 gatilhos por janela: 6 por dia de segunda a quinta e 3 na sexta, todos dentro das janelas", () => {
    for (const sorteio of [0, 0.5, 0.999]) {
      const gatilhos = gatilhosDaSemana(JANELAS_PADRAO, () => sorteio);
      expect(gatilhos).toHaveLength(27);
      for (let dia = 1; dia <= 5; dia += 1) {
        expect(gatilhos.filter((g) => g.weekday === dia)).toHaveLength(dia === 5 ? 3 : 6);
      }
      for (const g of gatilhos) {
        const min = g.hour * 60 + g.minute;
        const janela = JANELAS_PADRAO.find((j) => min >= j.startMin && min < j.endMin - 15);
        expect(janela, `${g.weekday} ${g.hour}:${g.minute}`).toBeDefined();
        if (g.weekday === 5) expect(min).toBeLessThan(12 * 60);
      }
    }
  });

  it("o minuto é sorteado dentro de cada fatia da janela", () => {
    const noInicio = gatilhosDaSemana(JANELAS_PADRAO, () => 0).filter((g) => g.weekday === 2);
    expect(noInicio.map((g) => `${g.hour}:${g.minute}`)).toEqual(["9:0", "9:50", "10:40", "14:0", "14:50", "15:40"]);
    const noFim = gatilhosDaSemana(JANELAS_PADRAO, () => 0.999).filter((g) => g.weekday === 2);
    expect(noFim.map((g) => `${g.hour}:${g.minute}`)).toEqual(["9:34", "10:24", "11:14", "14:34", "15:24", "16:14"]);
    const sorteios = [0.1, 0.9, 0.4, 0.7];
    let i = 0;
    const variado = gatilhosDaSemana(JANELAS_PADRAO, () => sorteios[i++ % sorteios.length] ?? 0);
    const segunda = variado.filter((g) => g.weekday === 1).map((g) => g.minute);
    const terca = variado.filter((g) => g.weekday === 2).map((g) => g.minute);
    expect(segunda).not.toEqual(terca);
  });
});

describe("trava extra OUTBOUND_CARTAS_ATIVO", () => {
  it("ausente, vazio ou qualquer outro valor não envia; só 1, sim ou true ligam", () => {
    for (const desligado of [undefined, "", " ", "0", "nao", "false", "ativo"]) {
      expect(envioDeCartasAtivo(desligado), String(desligado)).toBe(false);
    }
    for (const ligado of ["1", " SIM ", "true", "True"]) expect(envioDeCartasAtivo(ligado)).toBe(true);
  });
});

/* ─── t4 (PRD-PROSPECT §16): 4 toques, cadência 0, +3, +5, +7 dias úteis ─── */

describe("t4: despedida na mesma conversa", () => {
  const comT4 = (id: string, contactId: string, over: Partial<Letter> = {}): Letter => {
    const base = carta(id, contactId, { status: "enviada", ...over });
    return {
      ...base,
      toques: [
        { ...(base.toques[0] as Letter["toques"][number]) },
        { ...(base.toques[1] as Letter["toques"][number]), offsetDays: cadenciaPadrao("t2") },
        { ...(base.toques[2] as Letter["toques"][number]), offsetDays: cadenciaPadrao("t3") },
        {
          id: "t4",
          offsetDays: cadenciaPadrao("t4"),
          assunto: "assunto do quarto toque que não é usado",
          corpo: `Quarta mensagem inventada da carta ${id}: faz sentido retomar no próximo trimestre?`,
        },
      ],
    };
  };
  // t1 segunda 30/11, t2 quinta 03/12 (+3 úteis), t3 +5 úteis; o t4 vence 7 dias úteis depois do t3.
  const T3_EM = somarDiasUteis("2026-12-03", cadenciaPadrao("t3"));
  const VENCE = somarDiasUteis(T3_EM, cadenciaPadrao("t4"));
  const enviosAteT3 = (letter: Letter, t3: Partial<SendRecord> = {}) => [
    envio(letter, "t1", "2026-11-30T14:00:00Z"),
    envio(letter, "t2", "2026-12-03T14:00:00Z"),
    envio(letter, "t3", `${T3_EM}T14:00:00Z`, t3),
  ];
  const dezHoras = (dia: string) => new Date(`${dia}T13:00:00Z`);

  it("a cadência padrão é dia 0, 3, 8 e 15 em dias úteis", () => {
    expect([cadenciaPadrao("t1"), cadenciaPadrao("t2"), cadenciaPadrao("t3"), cadenciaPadrao("t4")]).toEqual([
      0, 3, 5, 7,
    ]);
    expect(T3_EM).toBe("2026-12-10");
    expect(VENCE).toBe("2026-12-21");
  });

  it("o t4 só vence 7 dias úteis depois do t3", () => {
    const letter = comT4("L1", "c1");
    const base = { letters: [letter], contacts: [contato("c1")], sends: enviosAteT3(letter) };
    const antes = planejarEnvioDeCartas(entrada({ ...base, now: dezHoras("2026-12-18") }));
    expect(antes.itens).toEqual([]);
    expect(antes.aguardando).toEqual([{ letterId: "L1", contactId: "c1", toqueId: "t4", venceEm: VENCE }]);
    const noDia = planejarEnvioDeCartas(entrada({ ...base, now: dezHoras(VENCE) }));
    expect(noDia.itens.map((i) => `${i.letterId}/${i.toqueId}`)).toEqual(["L1/t4"]);
  });

  it("resposta, descadastro, supressão e bounce no t3 param o t4", () => {
    const respondeu = comT4("L1", "c1");
    const descadastrou = comT4("L2", "c2");
    const suprimido = comT4("L3", "c3");
    const bounce = comT4("L4", "c4");
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [respondeu, descadastrou, suprimido, bounce],
        contacts: [contato("c1"), contato("c2"), contato("c3"), contato("c4")],
        sends: [
          ...enviosAteT3(respondeu),
          ...enviosAteT3(descadastrou),
          ...enviosAteT3(suprimido),
          ...enviosAteT3(bounce, { status: "bounced" }),
        ],
        inbox: [daCaixa("c1", "L1", "resposta"), daCaixa("c2", "L2", "descadastro")],
        suppressions: [{ email: "c3@c3-exemplo.com.br", reason: "unsubscribe", createdAt: "2026-12-11T00:00:00Z" }],
        now: dezHoras(VENCE),
      }),
    );
    expect(plano.itens).toEqual([]);
    const motivo = (id: string) => plano.pulados.find((p) => p.letterId === id)?.motivo ?? "";
    expect(motivo("L1")).toMatch(/já respondeu/);
    expect(motivo("L2")).toMatch(/já respondeu/);
    expect(motivo("L3")).toMatch(/supressão/);
    expect(motivo("L4")).toMatch(/bounce ou reclamação/);
  });

  it("colega da mesma empresa: o t4 respeita um contato por empresa por dia", () => {
    const mesmoDominio = (id: string) => contato(id, { email: `${id}@aurora-exemplo.com.br` });
    const a = comT4("L1", "c1");
    const b = comT4("L2", "c2");
    const plano = planejarEnvioDeCartas(
      entrada({
        letters: [a, b],
        contacts: [mesmoDominio("c1"), mesmoDominio("c2")],
        sends: [...enviosAteT3(a), ...enviosAteT3(b)],
        now: dezHoras(VENCE),
      }),
    );
    expect(plano.itens).toHaveLength(1);
    expect(plano.pulados.some((p) => /empresa|colega/.test(p.motivo))).toBe(true);
  });

  it("o t4 sai como Re: do t1, com o t1, o t2 e o t3 em References", async () => {
    const letter = comT4("L1", "c1");
    const sends = enviosAteT3(letter);
    const c = await cenario({ letters: [letter], contacts: [contato("c1")], sends, agora: dezHoras(VENCE) });
    const resultado = await executarEnvioDeCartas(c.deps);
    expect(resultado.enviados.map((e) => e.toqueId)).toEqual(["t4"]);
    const msg = c.enviadas[0] as MailMessage;
    expect(msg.subject).toBe("Re: conferência no recebimento l1");
    expect(msg.inReplyTo).toBe(sends[0]?.messageId);
    expect(msg.references).toEqual(sends.map((s) => s.messageId));
    expect(msg.text).toContain("Quarta mensagem inventada da carta L1");
    expect(msg.text).toContain("é só me avisar que eu não escrevo mais");
  });
});
