import { describe, expect, it } from "vitest";
import {
  agruparPorDia,
  BASE_MINIMA_GARGALO,
  esteira,
  linhaDoTempo,
  nextCycle,
  parseAutoLog,
  previaDosPassos,
  previousCycle,
  segmentar,
  statusCampanha,
  textoSeguro,
  type LinhaDoTempoData,
} from "../../src/lib/outbound/central-core";
import { campaignContentHash, renderTemplate } from "../../src/lib/outbound/render";
import type {
  CampaignDefinition,
  Contact,
  Deal,
  Enrollment,
  Reply,
  ReplyClass,
  SendRecord,
  SendStatus,
} from "../../src/lib/outbound/types";

// Todos os dados abaixo são INVENTADOS (nomes, empresas e endereços de teste).

const DEF: CampaignDefinition = {
  slug: "central-teste",
  titulo: "Controladoria",
  industria: "controladoria",
  anchor: "sistema",
  status: "ready",
  steps: [
    { id: "e1", offsetDays: 0, subject: "{{empresa}} e a planilha", body: "Oi {{nome}}, {{abertura}} Faz sentido?" },
    { id: "e2", offsetDays: 3, subject: "sobre a planilha", body: "Oi {{nome}}, voltando ao assunto da semana." },
    { id: "e3", offsetDays: 4, subject: "um exemplo", body: "Segue um exemplo do que falei." },
    { id: "e4", offsetDays: 7, subject: "encerrando", body: "Encerro por aqui. Abraços!" },
  ],
};

function contact(id: string, over: Partial<Contact> = {}): Contact {
  return {
    id,
    email: `${id}@empresa-ficticia.test`,
    nome: `Nome${id}`,
    cargo: "Controller",
    empresa: `Empresa ${id}`,
    custom: { abertura: `vi a operação da Empresa ${id}.` },
    importBatchId: "lote-1",
    verification: "ok",
    status: "active",
    createdAt: "2026-11-01T12:00:00Z",
    ...over,
  };
}

function enrollment(contactId: string, over: Partial<Enrollment> = {}): Enrollment {
  return {
    id: `en-${contactId}`,
    contactId,
    campaignSlug: DEF.slug,
    status: "active",
    nextStep: 0,
    createdAt: "2026-11-02T12:00:00Z",
    ...over,
  };
}

function send(contactId: string, stepId: string, at: string, status: SendStatus = "delivered"): SendRecord {
  return {
    id: `s-${contactId}-${stepId}`,
    enrollmentId: `en-${contactId}`,
    contactId,
    campaignSlug: DEF.slug,
    stepId,
    idempotencyKey: `${DEF.slug}/${contactId}/${stepId}`,
    status,
    scheduledAt: at,
    sentAt: at,
  };
}

function reply(contactId: string, classification: ReplyClass, at: string): Reply {
  return {
    id: `r-${contactId}`,
    contactId,
    campaignSlug: DEF.slug,
    classification,
    receivedAt: at,
    recordedAt: at,
  };
}

function deal(contactId: string, stages: Array<Deal["stage"]>): Deal {
  return {
    id: `d-${contactId}`,
    contactId,
    campaignSlug: DEF.slug,
    empresa: `Empresa ${contactId}`,
    stage: stages.at(-1) ?? "novo",
    stageHistory: stages.map((stage, i) => ({ stage, at: `2026-12-0${i + 1}T15:00:00Z`, by: "sistema" })),
    stageChangedAt: "2026-12-01T15:00:00Z",
    stageChangedBy: "sistema",
    createdAt: "2026-11-02T12:00:00Z",
  };
}

const ids = (n: number, prefixo = "c") => Array.from({ length: n }, (_, i) => `${prefixo}${i + 1}`);

// ─── parseAutoLog ────────────────────────────────────────────────────────────

const linha = (ts: string, event: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ ts, level: "info", event, ...extra });

const LOG = [
  "$ tsx scripts/outbound/auto.ts",
  linha("2026-12-01T12:05:01.000Z", "outbound.auto.start", { dryRun: false }),
  "",
  "── outbound:auto · sincronizar eventos ──",
  "Resultado do sync",
  "  consultados:         40",
  linha("2026-12-01T12:05:20.000Z", "outbound.sync", { consultados: 40, falhasConsulta: 0 }),
  linha("2026-12-01T12:05:30.000Z", "outbound.plan", { items: 44, skipped: 12, blocked: null }),
  linha("2026-12-01T12:05:40.000Z", "outbound.send", { sends: 30, campaigns: ["central-teste"], capUsed: 30 }),
  linha("2026-12-01T12:05:41.000Z", "outbound.send", { sends: 14, campaigns: ["central-teste"], capUsed: 44 }),
  linha("2026-12-01T12:05:50.000Z", "outbound.auto.done", { dryRun: false, armed: true }),
  "$ tsx scripts/outbound/auto.ts",
  linha("2026-12-02T12:05:01.000Z", "outbound.auto.start", { dryRun: false }),
  JSON.stringify({
    ts: "2026-12-02T12:05:10.000Z",
    level: "warn",
    event: "outbound.sync.consulta_falhou",
    sendId: "abc",
    error: 'Resend HTTP 429: {"statusCode":429,"name":"rate_limit_exceeded"}',
  }),
  linha("2026-12-02T12:05:20.000Z", "outbound.sync", { consultados: 88, falhasConsulta: 15 }),
  "✖ auto interrompido: sync falhou (eventos/guard-rails desatualizados — não é seguro enviar).",
  "[ELIFECYCLE] Command failed with exit code 1.",
  "$ tsx scripts/outbound/auto.ts",
  linha("2026-12-02T15:05:01.000Z", "outbound.auto.start", { dryRun: false }),
  "✖ sync falhou: Variáveis ausentes para fulano@empresa-ficticia.test em central-teste/e1: abertura",
  "✖ auto interrompido: sync falhou (eventos/guard-rails desatualizados — não é seguro enviar).",
  "[ELIFECYCLE] Command failed with exit code 1.",
  "{linha json quebrada",
  linha("2026-12-02T18:05:01.000Z", "outbound.auto.start", { dryRun: false }),
  linha("2026-12-02T18:05:20.000Z", "outbound.sync", { consultados: 10, falhasConsulta: 0 }),
  linha("2026-12-02T18:05:30.000Z", "outbound.plan", {
    items: 0,
    skipped: 0,
    blocked: "janela de envio encerrada por hoje (PRD §7: janela comercial)",
  }),
].join("\n");

describe("parseAutoLog", () => {
  const ciclos = parseAutoLog(LOG);

  it("devolve um ciclo por auto.start, em ordem cronológica", () => {
    expect(ciclos.map((c) => c.startedAt)).toEqual([
      "2026-12-01T12:05:01.000Z",
      "2026-12-02T12:05:01.000Z",
      "2026-12-02T15:05:01.000Z",
      "2026-12-02T18:05:01.000Z",
    ]);
  });

  it("ciclo com auto.done é ok e soma os envios", () => {
    expect(ciclos[0]).toMatchObject({
      ok: true,
      emAberto: false,
      endedAt: "2026-12-01T12:05:50.000Z",
      syncConsultados: 40,
      syncFalhas: 0,
      planItems: 44,
      planBlocked: null,
      sent: 44,
      motivoFalha: null,
    });
  });

  it("ciclo sem auto.done falhou, e o motivo cita o sync e o 429", () => {
    expect(ciclos[1]).toMatchObject({ ok: false, emAberto: false, syncConsultados: 88, syncFalhas: 15, sent: 0 });
    expect(ciclos[1]?.endedAt).toBeUndefined();
    expect(ciclos[1]?.motivoFalha).toBe(
      "sync com 15 consultas falhas de 88 (HTTP 429 do Resend: limite de requisições por segundo)",
    );
  });

  it("usa a primeira linha de erro como motivo, sem e-mail nem travessão", () => {
    const motivo = ciclos[2]?.motivoFalha ?? "";
    expect(motivo).toContain("Variáveis ausentes");
    expect(motivo).toContain("[e-mail oculto]");
    expect(motivo).not.toContain("@");
    expect(motivo).not.toMatch(/[—–]/);
  });

  it("o último ciclo sem conclusão nem marca de falha fica em aberto", () => {
    expect(ciclos[3]).toMatchObject({
      ok: false,
      emAberto: true,
      motivoFalha: null,
      planItems: 0,
      planBlocked: "janela de envio encerrada por hoje (PRD §7: janela comercial)",
    });
  });

  it("Ctrl+C vira interrupção manual", () => {
    const texto = [
      linha("2026-12-03T12:05:01.000Z", "outbound.auto.start"),
      "^C✖ auto interrompido: sync falhou (eventos/guard-rails desatualizados — não é seguro enviar).",
      "^C[ELIFECYCLE] Command failed with exit code 3221225786.",
    ].join("\n");
    expect(parseAutoLog(texto)[0]).toMatchObject({ ok: false, motivoFalha: "interrompido manualmente (Ctrl+C)" });
  });

  it("texto vazio ou sem ciclo devolve lista vazia", () => {
    expect(parseAutoLog("")).toEqual([]);
    expect(parseAutoLog("linha solta\n{}\n")).toEqual([]);
  });
});

describe("textoSeguro", () => {
  it("oculta e-mail, troca travessão e limita o tamanho", () => {
    expect(textoSeguro("erro para a@b.test — tente de novo")).toBe("erro para [e-mail oculto], tente de novo");
    expect(textoSeguro("x".repeat(300), 50)).toHaveLength(50);
    // Endereço pela metade também some: na dúvida, oculta.
    expect(textoSeguro("Reply-To duplo (contato@ + fulano.silva@)")).toBe(
      "Reply-To duplo ([e-mail oculto] + [e-mail oculto])",
    );
    expect(textoSeguro("falou com ana@empresa-ficticia.test. Depois ligou.")).toBe(
      "falou com [e-mail oculto]. Depois ligou.",
    );
  });
});

// ─── nextCycle / previousCycle ───────────────────────────────────────────────

describe("nextCycle", () => {
  const iso = (d: Date) => d.toISOString();

  it("antes das 09:05 de um dia útil: o ciclo das 09:05 do mesmo dia", () => {
    // Terça 2026-12-08, 08:00 em São Paulo.
    expect(iso(nextCycle(new Date("2026-12-08T11:00:00Z")))).toBe("2026-12-08T12:05:00.000Z");
  });

  it("entre ciclos: o próximo horário do mesmo dia", () => {
    expect(iso(nextCycle(new Date("2026-12-08T12:05:00Z")))).toBe("2026-12-08T15:05:00.000Z");
    expect(iso(nextCycle(new Date("2026-12-08T16:00:00Z")))).toBe("2026-12-08T18:05:00.000Z");
  });

  it("depois das 15:05: 09:05 do dia útil seguinte", () => {
    // Terça 20:45 em São Paulo.
    expect(iso(nextCycle(new Date("2026-12-08T23:45:00Z")))).toBe("2026-12-09T12:05:00.000Z");
  });

  it("pula o fim de semana", () => {
    // Sexta 2026-12-11, 16:00 em São Paulo.
    expect(iso(nextCycle(new Date("2026-12-11T19:00:00Z")))).toBe("2026-12-14T12:05:00.000Z");
    // Sábado e domingo.
    expect(iso(nextCycle(new Date("2026-12-12T15:00:00Z")))).toBe("2026-12-14T12:05:00.000Z");
    expect(iso(nextCycle(new Date("2026-12-13T15:00:00Z")))).toBe("2026-12-14T12:05:00.000Z");
  });

  it("usa a data do fuso de envio, não a UTC", () => {
    // Sexta 22:30 em São Paulo já é sábado em UTC.
    expect(iso(nextCycle(new Date("2026-12-12T01:30:00Z")))).toBe("2026-12-14T12:05:00.000Z");
  });

  it("previousCycle devolve o último horário agendado, voltando pelo fim de semana", () => {
    expect(iso(previousCycle(new Date("2026-12-08T23:45:00Z")))).toBe("2026-12-08T18:05:00.000Z");
    expect(iso(previousCycle(new Date("2026-12-08T11:00:00Z")))).toBe("2026-12-07T18:05:00.000Z");
    expect(iso(previousCycle(new Date("2026-12-13T15:00:00Z")))).toBe("2026-12-11T18:05:00.000Z");
  });
});

// ─── esteira ─────────────────────────────────────────────────────────────────

describe("esteira", () => {
  const todos = ids(40);
  const data = {
    contacts: todos.map((id, i) => contact(id, { verification: i < 30 ? "ok" : "risky" })),
    enrollments: todos.slice(0, 24).map((id) => enrollment(id)),
    sends: [
      ...todos.slice(0, 20).map((id) => send(id, "e1", "2026-11-03T13:00:00Z")),
      ...todos.slice(0, 18).map((id) => send(id, "e2", "2026-11-06T13:00:00Z")),
      ...todos.slice(0, 16).map((id) => send(id, "e3", "2026-11-10T13:00:00Z")),
      ...todos.slice(0, 15).map((id) => send(id, "e4", "2026-11-17T13:00:00Z")),
      // Não saiu de fato: não conta como E1 enviado.
      send("c21", "e1", "2026-11-03T13:00:00Z", "canceled"),
      send("c22", "e1", "2026-11-03T13:00:00Z", "scheduled"),
    ],
    replies: [
      reply("c1", "interested", "2026-11-18T13:00:00Z"),
      reply("c2", "not_now", "2026-11-18T14:00:00Z"),
      reply("c3", "ooo", "2026-11-18T15:00:00Z"),
    ],
    deals: [deal("c1", ["respondeu"]), deal("c2", ["respondeu"])],
  };
  const resultado = esteira(data);

  it("conta contatos únicos por etapa, na ordem da esteira", () => {
    expect(resultado.etapas.map((e) => [e.key, e.valor])).toEqual([
      ["importados", 40],
      ["verificados", 30],
      ["inscritos", 24],
      ["e1", 20],
      ["e2", 18],
      ["e3", 16],
      ["e4", 15],
      ["respondeu", 2],
      ["interessado", 1],
      ["reuniao", 0],
    ]);
  });

  it("calcula a queda e os perdidos em relação à etapa anterior", () => {
    expect(resultado.etapas[0]).toMatchObject({ queda: null, perdidos: null });
    expect(resultado.etapas[1]).toMatchObject({ queda: 0.25, perdidos: 10 });
    expect(resultado.etapas[7]?.perdidos).toBe(13);
    expect(resultado.etapas[9]).toMatchObject({ queda: 1, perdidos: 1 });
  });

  it("o gargalo é a maior queda entre etapas com base suficiente (1 interessado para 0 reuniões não disputa)", () => {
    expect(BASE_MINIMA_GARGALO).toBe(10);
    expect(resultado.gargalo).toMatchObject({ de: "e4", para: "respondeu", perdidos: 13 });
    expect(resultado.gargalo?.queda).toBeCloseTo(13 / 15, 5);
  });

  it("sem nenhuma base suficiente, vale a maior queda de todas", () => {
    const pequeno = esteira({
      contacts: ids(4).map((id) => contact(id)),
      enrollments: ids(4).map((id) => enrollment(id)),
      sends: ids(4).map((id) => send(id, "e1", "2026-11-03T13:00:00Z")),
      replies: [reply("c1", "interested", "2026-11-18T13:00:00Z")],
      deals: [],
    });
    expect(pequeno.gargalo).toMatchObject({ de: "e1", para: "e2", queda: 1, perdidos: 4 });
  });

  it("reunião marcada conta pelo histórico do negócio, mesmo que o estágio tenha andado", () => {
    const comReuniao = esteira({ ...data, deals: [deal("c1", ["respondeu", "reuniao_marcada", "proposta"])] });
    expect(comReuniao.etapas.at(-1)).toMatchObject({ key: "reuniao", valor: 1, queda: 0, perdidos: 0 });
  });

  it("store vazio: tudo zero e nenhum gargalo", () => {
    const vazio = esteira({ contacts: [], enrollments: [], sends: [], replies: [], deals: [] });
    expect(vazio.etapas.every((e) => e.valor === 0)).toBe(true);
    expect(vazio.gargalo).toBeNull();
  });
});

// ─── statusCampanha ──────────────────────────────────────────────────────────

describe("statusCampanha", () => {
  const aprovada = { slug: DEF.slug, approvedAt: "2026-11-01T12:00:00Z", approvedHash: campaignContentHash(DEF) };

  it("pausa vence tudo e carrega o motivo", () => {
    const status = statusCampanha(DEF, { ...aprovada, pausedAt: "2026-11-05T12:00:00Z", pausedReason: "bounce-rate" }, [
      enrollment("c1"),
    ]);
    expect(status).toMatchObject({ situacao: "pausada", motivo: "taxa de bounce acima do limite" });
  });

  it("sem aprovação ou com a copy alterada depois dela: aguardando", () => {
    expect(statusCampanha(DEF, undefined, [])).toMatchObject({ situacao: "aguardando", rotulo: "sem aprovação" });
    expect(statusCampanha({ ...DEF, status: "draft" }, undefined, [])).toMatchObject({ rotulo: "rascunho" });
    expect(statusCampanha(DEF, { ...aprovada, approvedHash: "outro" }, [enrollment("c1")])).toMatchObject({
      situacao: "aguardando",
      rotulo: "aprovação vencida",
    });
  });

  it("ativa enquanto houver inscrito na cadência", () => {
    const status = statusCampanha(DEF, aprovada, [enrollment("c1"), enrollment("c2", { status: "finished" })]);
    expect(status).toMatchObject({ situacao: "ativa", motivo: "1 de 2 inscritos ainda na cadência" });
  });

  it("terminada quando ninguém mais está ativo, com o porquê", () => {
    const status = statusCampanha(DEF, aprovada, [
      enrollment("c1", { status: "finished" }),
      enrollment("c2", { status: "finished" }),
      enrollment("c3", { status: "replied" }),
      enrollment("c4", { status: "stopped", stopReason: "bounce" }),
      enrollment("x1", { campaignSlug: "outra", status: "active" }),
    ]);
    expect(status.situacao).toBe("terminada");
    expect(status.motivo).toBe("2 receberam todos os passos, 1 respondeu e 1 parado por bounce ou descadastro");
  });
});

// ─── prévia do e-mail ────────────────────────────────────────────────────────

describe("segmentar e previaDosPassos", () => {
  it("a junção dos segmentos é idêntica ao renderTemplate do motor", () => {
    const vars = { nome: "Marina", empresa: "Fictícia Ltda", abertura: "  vi o painel de vocês.  " };
    for (const template of [DEF.steps[0]!.subject, DEF.steps[0]!.body, "sem variável", "{{ nome }}{{empresa}}"]) {
      const junto = segmentar(template, vars)
        .map((s) => s.texto)
        .join("");
      expect(junto).toBe(renderTemplate(template, vars).value);
    }
  });

  it("marca o que veio de variável e o que faltou", () => {
    expect(segmentar("Oi {{nome}}, {{abertura}}", { nome: "Marina" })).toEqual([
      { texto: "Oi " },
      { texto: "Marina", variavel: "nome" },
      { texto: ", " },
      { texto: "{{abertura}}", variavel: "abertura", faltando: true },
    ]);
  });

  it("renderiza cada passo para o último contato que o recebeu, sem e-mail", () => {
    const contatos = [contact("a", { nome: "Marina Souza" }), contact("b", { nome: "Paulo" }), contact("z")];
    const previas = previaDosPassos(
      DEF,
      [
        send("a", "e1", "2026-11-03T13:00:00Z"),
        send("b", "e1", "2026-11-04T13:00:00Z"),
        // Bounce mais recente não vira o destinatário de exemplo.
        send("z", "e1", "2026-11-05T13:00:00Z", "bounced"),
        send("a", "e2", "2026-11-06T13:00:00Z"),
      ],
      contatos,
    );
    expect(previas.map((p) => p.stepId)).toEqual(["e1", "e2", "e3", "e4"]);

    const e1 = previas[0]!;
    expect(e1.destinatario).toEqual({ primeiroNome: "Paulo", cargo: "Controller", empresa: "Empresa b" });
    expect(e1.enviadoEm).toBe("2026-11-04T13:00:00Z");
    expect(e1.enviados).toBe(3);
    expect(e1.corpo.map((s) => s.texto).join("")).toBe("Oi Paulo, vi a operação da Empresa b. Faz sentido?");
    expect(e1.assunto.map((s) => s.texto).join("")).toBe("Empresa b e a planilha");
    // "Paulo," + "vi a operação da Empresa b." = 7 palavras pessoais de 10.
    expect(e1).toMatchObject({ palavrasTotal: 10, palavrasPessoais: 7 });

    expect(previas[1]?.destinatario?.primeiroNome).toBe("Marina");
    expect(JSON.stringify(previas)).not.toContain("@");
  });

  it("passo que ainda não saiu volta como modelo, sem destinatário", () => {
    const e3 = previaDosPassos(DEF, [], [])[2]!;
    expect(e3).toMatchObject({ destinatario: null, enviados: 0, palavrasPessoais: 0 });
    expect(e3.enviadoEm).toBeUndefined();
  });
});

// ─── linhaDoTempo ────────────────────────────────────────────────────────────

describe("linhaDoTempo", () => {
  const contatos = ids(32).map((id) => contact(id));
  const base: LinhaDoTempoData = {
    defs: [DEF],
    contacts: contatos,
    sends: [
      // 32 E3 no mesmo dia (horários espalhados): UMA linha.
      ...contatos.map((c, i) =>
        send(
          c.id,
          "e3",
          `2026-12-01T${String(13 + (i % 4)).padStart(2, "0")}:10:00Z`,
          i === 0 ? "bounced" : "delivered",
        ),
      ),
      // 2 E1 em outro dia.
      send("c1", "e1", "2026-11-24T13:00:00Z"),
      send("c2", "e1", "2026-11-24T13:05:00Z"),
      // Agendado e cancelado não são história.
      send("c3", "e4", "2026-12-09T13:00:00Z", "scheduled"),
      send("c4", "e4", "2026-12-01T13:00:00Z", "canceled"),
    ],
    events: [
      {
        id: "ev1",
        sendId: "s-c1-e3",
        campaignSlug: DEF.slug,
        type: "bounced",
        sourceKey: "k1",
        occurredAt: "2026-12-01T17:30:00Z",
        recordedAt: "2026-12-01T18:00:00Z",
      },
      {
        id: "ev2",
        sendId: "s-c2-e3",
        campaignSlug: DEF.slug,
        type: "delivered",
        sourceKey: "k2",
        occurredAt: "2026-12-01T17:31:00Z",
        recordedAt: "2026-12-01T18:00:00Z",
      },
    ],
    replies: [reply("c5", "not_now", "2026-12-02T14:00:00Z")],
    imports: [
      {
        id: "lote-1",
        file: "/Users/alguem/planilhas/clay-controladoria.xlsx",
        origin: "Clay run de teste",
        importedAt: "2026-11-20T12:00:00Z",
        rows: 40,
        imported: 32,
        excluded: 0,
        duplicates: 5,
        invalid: 3,
      },
    ],
    agentActivities: [
      {
        id: "at1",
        actor: "mork",
        kind: "observacao",
        summary: "Revisei a copy do E2 — pedido do time (contato: alguem@empresa-ficticia.test)",
        at: "2026-12-02T15:00:00Z",
      },
    ],
    deals: [deal("c5", ["respondeu", "reuniao_marcada"])],
    runtimes: [
      {
        slug: DEF.slug,
        approvedAt: "2026-11-21T12:00:00Z",
        pausedAt: "2026-12-03T12:00:00Z",
        pausedReason: "bounce-rate",
      },
    ],
  };
  const ciclos = parseAutoLog(LOG);
  const feed = linhaDoTempo(base, ciclos, 100);
  const titulos = feed.map((i) => i.titulo);

  it("agrupa os envios por dia, campanha e passo", () => {
    const e3 = feed.find((i) => i.id === `envio|2026-12-01|${DEF.slug}|e3`);
    expect(e3).toMatchObject({
      tipo: "envio",
      titulo: "32 E3 enviados · Controladoria",
      detalhe: "31 entregues, 1 bounce",
      quantidade: 32,
      at: "2026-12-01T16:10:00Z",
    });
    expect(titulos).toContain("2 E1 enviados · Controladoria");
    expect(feed.filter((i) => i.tipo === "envio")).toHaveLength(2);
  });

  it("traz bounce, resposta com classificação, negócio, importação, campanha e agente", () => {
    expect(titulos).toContain("1 bounce · Controladoria");
    const resposta = feed.find((i) => i.tipo === "resposta");
    expect(resposta).toMatchObject({
      titulo: "1 resposta · agora não · Controladoria",
      detalhe: "Nomec5, Controller (Empresa c5)",
    });
    expect(titulos).toContain("Reunião marcada · Empresa c5");
    expect(feed.find((i) => i.tipo === "importacao")).toMatchObject({
      titulo: "32 contatos importados",
      detalhe: "40 linhas em clay-controladoria.xlsx, 5 duplicados, 3 inválidos",
    });
    expect(titulos).toContain("Campanha aprovada · Controladoria");
    expect(feed.find((i) => i.id.endsWith("|pausada"))).toMatchObject({
      tom: "atencao",
      detalhe: "taxa de bounce acima do limite",
    });
    expect(feed.find((i) => i.tipo === "agente")).toMatchObject({ detalhe: "MORK · observação" });
  });

  it("agrupa os ciclos do dia por desfecho, com o motivo da falha", () => {
    const dosCiclos = feed.filter((i) => i.tipo === "ciclo");
    expect(dosCiclos.map((i) => [i.dateKey, i.tom, i.titulo])).toEqual([
      ["2026-12-02", "atencao", "Ciclo iniciado, sem conclusão registrada"],
      ["2026-12-02", "ruim", "1 ciclo falhou"],
      ["2026-12-02", "ruim", "1 ciclo falhou"],
      ["2026-12-01", "bom", "1 ciclo concluído · 44 e-mails disparados"],
    ]);
    // Um ciclo só: a hora fica na coluna do horário, o detalhe traz só o motivo.
    expect(dosCiclos[2]?.detalhe).toBe(
      "sync com 15 consultas falhas de 88 (HTTP 429 do Resend: limite de requisições por segundo)",
    );
    expect(dosCiclos[3]?.detalhe).toBeUndefined();
  });

  it("falhas pela mesma causa no mesmo dia viram uma linha só, mesmo com contagens diferentes", () => {
    const falha429 = (ts: string, falhas: number) => [
      linha(`${ts}:01.000Z`, "outbound.auto.start"),
      JSON.stringify({ ts: `${ts}:10.000Z`, event: "outbound.sync.consulta_falhou", error: "Resend HTTP 429: limite" }),
      linha(`${ts}:20.000Z`, "outbound.sync", { consultados: 88, falhasConsulta: falhas }),
      "[ELIFECYCLE] Command failed with exit code 1.",
    ];
    const tresFalhas = parseAutoLog(
      [
        ...falha429("2026-12-04T12:05", 18),
        ...falha429("2026-12-04T15:05", 15),
        ...falha429("2026-12-04T18:05", 10),
        // Outra causa no mesmo dia: fica em linha própria.
        linha("2026-12-04T19:00:01.000Z", "outbound.auto.start"),
        "✖ sync falhou: Error connecting to database: TypeError: fetch failed",
        "[ELIFECYCLE] Command failed with exit code 1.",
      ].join("\n"),
    );
    const vazio = {
      ...base,
      sends: [],
      events: [],
      replies: [],
      imports: [],
      agentActivities: [],
      deals: [],
      runtimes: [],
    };
    const itens = linhaDoTempo(vazio, tresFalhas, 10);
    expect(itens.map((i) => [i.titulo, i.quantidade, i.detalhe])).toEqual([
      ["1 ciclo falhou", 1, "sync falhou: Error connecting to database: TypeError: fetch failed"],
      [
        "3 ciclos falharam",
        3,
        "09:05, 12:05 e 15:05 · sync com 10 a 18 consultas falhas por ciclo (HTTP 429 do Resend: limite de requisições por segundo)",
      ],
    ]);

    // Mesma contagem em todos: o motivo sai como está.
    const iguais = parseAutoLog([...falha429("2026-12-04T12:05", 9), ...falha429("2026-12-04T15:05", 9)].join("\n"));
    expect(linhaDoTempo(vazio, iguais, 10)[0]?.detalhe).toBe(
      "09:05 e 12:05 · sync com 9 consultas falhas de 88 (HTTP 429 do Resend: limite de requisições por segundo)",
    );
  });

  it("ordena do mais recente ao mais antigo e respeita o limite", () => {
    const tempos = feed.map((i) => Date.parse(i.at));
    expect(tempos).toEqual([...tempos].sort((a, b) => b - a));
    expect(linhaDoTempo(base, ciclos, 3)).toHaveLength(3);
    expect(linhaDoTempo(base, ciclos, 3).map((i) => i.id)).toEqual(feed.slice(0, 3).map((i) => i.id));
  });

  it("nunca carrega e-mail de contato nem travessão", () => {
    const tudo = JSON.stringify(feed);
    expect(tudo).not.toContain("@");
    expect(tudo).not.toMatch(/[—–]/);
  });

  it("agruparPorDia preserva a ordem e junta itens do mesmo dia", () => {
    const grupos = agruparPorDia(feed);
    expect(grupos.map((g) => g.dateKey)).toEqual([...new Set(feed.map((i) => i.dateKey))]);
    expect(grupos.reduce((n, g) => n + g.itens.length, 0)).toBe(feed.length);
  });
});
