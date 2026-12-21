import { describe, expect, it } from "vitest";
import { MOTOR_ANTIGO_DESLIGADO, motorAntigoAtivo, type OutboundEnv } from "../../src/lib/outbound/config";
import { MOTIVO_DO_DESCANSO } from "../../src/lib/outbound/descanso";
import { computePlan, dailyCap, usedTodayCount } from "../../src/lib/outbound/engine";
import { campaignContentHash } from "../../src/lib/outbound/render";
import type {
  CampaignDefinition,
  CampaignRuntime,
  Contact,
  Enrollment,
  OutboundState,
  SendRecord,
} from "../../src/lib/outbound/types";

/** Terça-feira, 10:00 em São Paulo (janela 09:00–17:30). */
const NOW = new Date("2026-09-01T13:00:00Z");

const ENV: OutboundEnv = {
  apiKey: null,
  from: null,
  anthropicKey: null,
  replyTo: "vendas@dreamy.app.br",
  replyToAll: ["vendas@dreamy.app.br"],
  replyToError: null,
  utcOffset: "-03:00",
  window: { startMin: 9 * 60, endMin: 17 * 60 + 30 },
  dailyCapEnv: null,
};

function contact(over: Partial<Contact> = {}): Contact {
  return {
    id: "c1",
    email: "maria@acme.com.br",
    nome: "Maria",
    empresa: "Acme",
    industria: "distribuição",
    custom: {},
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-08-20T12:00:00Z",
    ...over,
  };
}

function campaign(over: Partial<CampaignDefinition> = {}): CampaignDefinition {
  const body =
    "vi que a operação de vocês cresceu e, quando isso acontece, planilha e sistema " +
    "começam a contar histórias diferentes. queria entender como está aí na {{empresa}}. " +
    "faz sentido conversar sobre isso?\n\nRafael · Dreamy";
  return {
    slug: "dist-teste",
    industria: "distribuição",
    anchor: "sistema",
    status: "ready",
    steps: [
      { id: "e1", offsetDays: 0, subject: "pedidos em planilha na {{empresa}}?", body },
      { id: "e2", offsetDays: 3, subject: "sobre o que te escrevi", body },
      { id: "e3", offsetDays: 7, subject: "um caminho possível", body, withLink: true },
      { id: "e4", offsetDays: 7, subject: "encerro por aqui", body },
    ],
    ...over,
  };
}

function enrollment(over: Partial<Enrollment> = {}): Enrollment {
  return {
    id: "en1",
    contactId: "c1",
    campaignSlug: "dist-teste",
    status: "active",
    nextStep: 0,
    createdAt: "2026-08-25T12:00:00Z",
    ...over,
  };
}

function runtime(over: Partial<CampaignRuntime> = {}): CampaignRuntime {
  return { slug: "dist-teste", approvedAt: "2026-08-26T12:00:00Z", ...over };
}

/** Runtime aprovado COM o hash da definição (o motor recusa hash divergente/ausente). */
function approvedRuntime(def: CampaignDefinition, over: Partial<CampaignRuntime> = {}): CampaignRuntime {
  return { slug: def.slug, approvedAt: "2026-08-26T12:00:00Z", approvedHash: campaignContentHash(def), ...over };
}

function send(over: Partial<SendRecord> = {}): SendRecord {
  return {
    id: "s1",
    enrollmentId: "en-x",
    contactId: "c-x",
    campaignSlug: "dist-teste",
    stepId: "e1",
    idempotencyKey: "dist-teste/c-x/e1",
    status: "delivered",
    scheduledAt: "2026-08-31T13:00:00-03:00",
    sentAt: "2026-08-31T13:00:00-03:00",
    ...over,
  };
}

interface PlanOverrides {
  contacts?: Contact[];
  enrollments?: Enrollment[];
  sends?: SendRecord[];
  suppressions?: Array<{ email: string; reason: "unsubscribe"; createdAt: string }>;
  campaignDefs?: CampaignDefinition[];
  runtimes?: CampaignRuntime[];
  state?: OutboundState;
  env?: OutboundEnv;
  now?: Date;
  rng?: () => number;
  campaignFilter?: string;
  simulacao?: boolean;
}

function plan(over: PlanOverrides = {}) {
  const campaignDefs = over.campaignDefs ?? [campaign()];
  // Sem runtimes explícitos, cada definição é considerada aprovada com o hash atual.
  const runtimes = over.runtimes ?? campaignDefs.map((d) => approvedRuntime(d));
  return computePlan({
    contacts: [contact()],
    enrollments: [enrollment()],
    sends: [],
    suppressions: [],
    state: { armed: true },
    env: ENV,
    now: NOW,
    rng: () => 0.5,
    // A cadência é testada como simulação (store fictício): as duas travas do mundo real (variável do
    // motor antigo e descanso da base) têm os testes delas em "travas do motor antigo", mais abaixo.
    simulacao: true,
    ...over,
    campaignDefs,
    runtimes,
  });
}

describe("dailyCap / usedTodayCount", () => {
  it("segue a rampa quando não há override (dia 0 = 15)", () => {
    expect(dailyCap({ armed: true }, ENV, NOW)).toBe(15);
  });

  it("rampa por idade do primeiro envio (15 → 30 → 50 → 80)", () => {
    expect(dailyCap({ armed: true, firstSendAt: "2026-08-27T12:00:00Z" }, ENV, NOW)).toBe(15);
    expect(dailyCap({ armed: true, firstSendAt: "2026-08-22T12:00:00Z" }, ENV, NOW)).toBe(30);
    expect(dailyCap({ armed: true, firstSendAt: "2026-08-15T12:00:00Z" }, ENV, NOW)).toBe(50);
    expect(dailyCap({ armed: true, firstSendAt: "2026-08-01T12:00:00Z" }, ENV, NOW)).toBe(80);
  });

  it("o menor entre rampa, override do estado e env vence", () => {
    expect(dailyCap({ armed: true, dailyCapOverride: 5 }, ENV, NOW)).toBe(5);
    expect(dailyCap({ armed: true }, { ...ENV, dailyCapEnv: 3 }, NOW)).toBe(3);
  });

  it("conta só envios de hoje que não foram cancelados/falharam", () => {
    const today = "2026-09-01T09:30:00-03:00";
    const sends = [
      send({ id: "a", scheduledAt: today }),
      send({ id: "b", scheduledAt: today, status: "canceled" }),
      send({ id: "c", scheduledAt: today, status: "failed" }),
      send({ id: "d", scheduledAt: "2026-08-31T09:30:00-03:00" }),
    ];
    expect(usedTodayCount(sends, NOW, ENV.utcOffset)).toBe(1);
  });
});

describe("computePlan — bloqueios globais", () => {
  it("breaker global disparado bloqueia tudo", () => {
    const r = plan({ state: { armed: true, breakerTrippedAt: "2026-08-31T12:00:00Z" } });
    expect(r.items).toHaveLength(0);
    expect(r.blockedReason).toMatch(/breaker/);
  });

  it("fim de semana bloqueia (sábado)", () => {
    const r = plan({ now: new Date("2026-09-05T13:00:00Z") });
    expect(r.blockedReason).toMatch(/dia útil/);
  });

  it("depois do fim da janela bloqueia", () => {
    // 21:30 em São Paulo (terça)
    const r = plan({ now: new Date("2026-09-02T00:30:00Z") });
    expect(r.blockedReason).toMatch(/janela/);
  });

  it("cap diário atingido bloqueia", () => {
    const today = "2026-09-01T09:15:00-03:00";
    const sends = Array.from({ length: 15 }, (_, i) =>
      send({ id: `t${i}`, idempotencyKey: `k${i}`, scheduledAt: today }),
    );
    const r = plan({ sends });
    expect(r.blockedReason).toMatch(/cap diário/);
  });
});

describe("computePlan — elegibilidade", () => {
  it("planeja e1 imediatamente para campanha aprovada", () => {
    const r = plan();
    expect(r.blockedReason).toBeUndefined();
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ stepId: "e1", campaignSlug: "dist-teste", email: "maria@acme.com.br" });
  });

  it("campanha draft, não aprovada ou pausada não envia", () => {
    expect(plan({ campaignDefs: [campaign({ status: "draft" })] }).skipped[0]?.reason).toMatch(/draft/);
    expect(plan({ runtimes: [] }).skipped[0]?.reason).toMatch(/sem aprovação/);
    expect(
      plan({ runtimes: [runtime({ pausedAt: "2026-09-01T00:00:00Z", pausedReason: "bounce-rate" })] }).skipped[0]
        ?.reason,
    ).toMatch(/pausada/);
  });

  it("contato suprimido, não verificado ou inativo não recebe", () => {
    expect(
      plan({ suppressions: [{ email: "maria@acme.com.br", reason: "unsubscribe", createdAt: "" }] }).skipped[0]?.reason,
    ).toMatch(/supressão/);
    expect(plan({ contacts: [contact({ verification: "risky" })] }).skipped[0]?.reason).toMatch(/verificação/);
    expect(
      plan({ contacts: [contact({ status: "excluded", excludedReason: "cargo-fora-icp" })] }).skipped[0]?.reason,
    ).toMatch(/excluded/);
  });

  it("follow-up respeita o offset em dias", () => {
    const naoDevido = plan({
      enrollments: [enrollment({ nextStep: 1, lastSendAt: "2026-08-31T10:00:00-03:00" })],
    });
    expect(naoDevido.items).toHaveLength(0);
    expect(naoDevido.skipped[0]?.reason).toMatch(/aguardando cadência/);

    const devido = plan({
      enrollments: [enrollment({ nextStep: 1, lastSendAt: "2026-08-28T10:00:00-03:00" })],
    });
    expect(devido.items).toHaveLength(1);
    expect(devido.items[0]?.stepId).toBe("e2");
  });

  it("idempotência: passo já enviado não repete", () => {
    const r = plan({ sends: [send({ idempotencyKey: "dist-teste/c1/e1", scheduledAt: "2026-08-31T10:00:00-03:00" })] });
    expect(r.items).toHaveLength(0);
    expect(r.skipped[0]?.reason).toMatch(/idempotência/);
  });

  it("lint bloqueia copy com termo vetado", () => {
    const ruim = campaign();
    ruim.steps[0] = { ...ruim.steps[0], body: `${ruim.steps[0].body}\n\nnosso chatbot resolve.` };
    const r = plan({ campaignDefs: [ruim] });
    expect(r.items).toHaveLength(0);
    expect(r.skipped[0]?.reason).toMatch(/lint/);
  });

  it("variável de personalização ausente bloqueia o envio", () => {
    const comVar = campaign();
    comVar.steps[0] = { ...comVar.steps[0], body: `{{abertura}}\n\n${comVar.steps[0].body}` };
    const r = plan({ campaignDefs: [comVar] });
    expect(r.items).toHaveLength(0);
    expect(r.skipped[0]?.reason).toMatch(/abertura/);
  });

  it("bounce acima do guard-rail pausa a campanha no plano", () => {
    const ontem = "2026-08-31T10:00:00-03:00";
    // 2 bounces em 15 (13%): um bounce isolado não pausa mais (falha #13).
    const sends = Array.from({ length: 15 }, (_, i) =>
      send({
        id: `g${i}`,
        idempotencyKey: `g${i}`,
        scheduledAt: ontem,
        status: i < 2 ? "bounced" : "delivered",
      }),
    );
    const r = plan({ sends });
    expect(r.items).toHaveLength(0);
    expect(r.skipped[0]?.reason).toMatch(/bounce/);
  });

  it("retomada com checkpoint destrava o plano mesmo com a taxa acumulada acima do guard-rail (falha #17)", () => {
    const ontem = "2026-08-31T10:00:00-03:00";
    const sends = Array.from({ length: 15 }, (_, i) =>
      send({
        id: `g${i}`,
        idempotencyKey: `g${i}`,
        scheduledAt: ontem,
        status: i < 2 ? "bounced" : "delivered",
      }),
    );
    const def = campaign();
    const bounceCheckpoint = { at: "2026-08-31T18:00:00Z", sent: 15, bounced: 2 };
    const r = plan({ sends, campaignDefs: [def], runtimes: [approvedRuntime(def, { bounceCheckpoint })] });
    expect(r.items).toHaveLength(1);
  });

  it("sequência concluída não gera envio", () => {
    const r = plan({ enrollments: [enrollment({ nextStep: 4, lastSendAt: "2026-08-20T10:00:00-03:00" })] });
    expect(r.items).toHaveLength(0);
    expect(r.skipped[0]?.reason).toMatch(/concluída/);
  });

  it("copy editada depois da aprovação invalida o envio (hash divergente)", () => {
    const editada = campaign();
    editada.steps[0] = { ...editada.steps[0], subject: "assunto novo depois do approve" };
    // runtime aprovado com o hash da versão ANTIGA
    const r = plan({ campaignDefs: [editada], runtimes: [approvedRuntime(campaign())] });
    expect(r.items).toHaveLength(0);
    expect(r.skipped[0]?.reason).toMatch(/mudou depois da aprovação/);
  });

  it("aprovação antiga sem hash também exige re-approve", () => {
    const r = plan({ runtimes: [runtime()] });
    expect(r.items).toHaveLength(0);
    expect(r.skipped[0]?.reason).toMatch(/aprovação/);
  });

  it("send canceled não bloqueia o replanejamento do passo (rebobinado pelo sync)", () => {
    const r = plan({
      sends: [
        send({
          idempotencyKey: "dist-teste/c1/e1",
          status: "canceled",
          scheduledAt: "2026-08-31T10:00:00-03:00",
        }),
      ],
    });
    expect(r.items).toHaveLength(1);
    expect(r.items[0]?.stepId).toBe("e1");
  });

  it("send pending (run interrompido) bloqueia TODO envio até resolução", () => {
    const r = plan({
      sends: [send({ idempotencyKey: "k-pend", status: "pending", scheduledAt: "2026-09-01T09:20:00-03:00" })],
    });
    expect(r.items).toHaveLength(0);
    expect(r.blockedReason).toMatch(/pending/);
  });
});

describe("travas do motor antigo (caminho real, sem simulação)", () => {
  const LIGADO: OutboundEnv = { ...ENV, resendAtivo: true };
  /** Depois do fim do descanso da base antiga (01/06/2027): terça, 10:00 em São Paulo. */
  const DEPOIS_DO_DESCANSO = new Date("2027-06-08T13:00:00Z");

  it("sem a variável do dono o plano recusa, com o motivo; ambiente montado sem o campo conta como desligado", () => {
    const r = plan({ simulacao: false });
    expect(r.items).toEqual([]);
    expect(r.blockedReason).toBe(MOTOR_ANTIGO_DESLIGADO);
    expect(plan({ simulacao: false, env: { ...ENV, resendAtivo: false } }).blockedReason).toBe(MOTOR_ANTIGO_DESLIGADO);
    // A variável só liga com o valor exato 1.
    expect(motorAntigoAtivo({})).toBe(false);
    expect(motorAntigoAtivo({ OUTBOUND_RESEND_ATIVO: "true" })).toBe(false);
    expect(motorAntigoAtivo({ OUTBOUND_RESEND_ATIVO: "0" })).toBe(false);
    expect(motorAntigoAtivo({ OUTBOUND_RESEND_ATIVO: " 1 " })).toBe(true);
  });

  it("com a variável ligada, quem está em descanso é pulado com o motivo; depois do descanso volta a entrar", () => {
    const descansando = plan({ simulacao: false, env: LIGADO });
    expect(descansando.blockedReason).toBeUndefined();
    expect(descansando.items).toEqual([]);
    expect(descansando.skipped.map((x) => x.reason)).toEqual([MOTIVO_DO_DESCANSO]);
    const depois = plan({ simulacao: false, env: LIGADO, now: DEPOIS_DO_DESCANSO });
    expect(depois.items).toHaveLength(1);
  });

  it("pending da caixa (carta única) não manda resolver pelo comando do Resend; os dois tipos saem separados", () => {
    const daCaixa = send({ id: "s-carta", idempotencyKey: "carta/L1/t1", status: "pending", canal: "mailbox" });
    const antigo = send({ id: "s-antigo", idempotencyKey: "k-pend", status: "pending" });
    const soCaixa = plan({ sends: [daCaixa] }).blockedReason ?? "";
    expect(soCaixa).toContain('1 envio(s) "pending" da caixa');
    expect(soCaixa).toContain("pasta Enviados");
    expect(soCaixa).toContain("pnpm outbound:cartas pendentes");
    expect(soCaixa).not.toContain("--resolve-pending");
    const osDois = plan({ sends: [daCaixa, antigo] }).blockedReason ?? "";
    expect(osDois).toContain('1 envio(s) "pending" do motor antigo');
    expect(osDois).toContain("--resolve-pending");
    expect(osDois).toContain('1 envio(s) "pending" da caixa');
  });

  it("variável ausente no template: o motivo gravado traz o id do contato, nunca o e-mail", () => {
    const def = campaign({
      steps: [
        {
          id: "e1",
          offsetDays: 0,
          subject: "oi {{empresa}}",
          body: "{{abertura_que_nao_existe}} faz sentido conversar?",
        },
      ],
    });
    const r = plan({ campaignDefs: [def] });
    expect(r.items).toEqual([]);
    const motivo = r.skipped[0]?.reason ?? "";
    expect(motivo).toContain("abertura_que_nao_existe");
    expect(motivo).toContain("contato c1");
    expect(motivo).not.toContain("@");
  });
});

describe("computePlan — cap e agendamento", () => {
  function many(n: number) {
    // Uma pessoa por empresa (o caso das campanhas atuais); o agrupamento por empresa não interfere.
    const contacts = Array.from({ length: n }, (_, i) =>
      contact({ id: `c${i}`, email: `pessoa${i}@empresa${i}.com.br`, empresa: `Empresa ${i}` }),
    );
    const enrollments = contacts.map((c, i) => enrollment({ id: `en${i}`, contactId: c.id }));
    return { contacts, enrollments };
  }

  it("respeita o cap disponível e marca o excedente", () => {
    const { contacts, enrollments } = many(20);
    const r = plan({ contacts, enrollments });
    expect(r.items).toHaveLength(15);
    expect(r.skipped.filter((s) => s.reason.includes("fora do cap"))).toHaveLength(5);
  });

  it("agenda em goteo: horário crescente, gap ≥ 3 min, dentro da janela", () => {
    const { contacts, enrollments } = many(10);
    const r = plan({ contacts, enrollments, rng: () => 0.5 });
    expect(r.items).toHaveLength(10);
    const minutos = r.items.map((it) => {
      const d = new Date(it.scheduledAt);
      return d.getUTCHours() * 60 + d.getUTCMinutes(); // ISO com offset -03:00 → UTC já normalizado
    });
    for (let i = 1; i < minutos.length; i += 1) {
      expect(minutos[i] - minutos[i - 1]).toBeGreaterThanOrEqual(3);
    }
    for (const it of r.items) {
      expect(it.scheduledAt.endsWith("-03:00")).toBe(true);
      const [, time] = it.scheduledAt.split("T");
      const [hh, mm] = time.split(":").map(Number);
      const local = hh * 60 + mm;
      expect(local).toBeGreaterThanOrEqual(9 * 60);
      expect(local).toBeLessThan(17 * 60 + 30);
    }
  });

  it("primeiro horário nunca antes de agora + 10 min", () => {
    const r = plan();
    const [, time] = r.items[0].scheduledAt.split("T");
    const [hh, mm] = time.split(":").map(Number);
    expect(hh * 60 + mm).toBeGreaterThanOrEqual(10 * 60 + 10);
  });

  it("round-robin entre campanhas", () => {
    const defB = campaign({ slug: "outra-campanha", industria: "saúde" });
    const { contacts, enrollments } = many(4);
    enrollments[1] = { ...enrollments[1], campaignSlug: "outra-campanha" };
    enrollments[3] = { ...enrollments[3], campaignSlug: "outra-campanha" };
    const r = plan({
      contacts,
      enrollments,
      campaignDefs: [campaign(), defB],
      runtimes: [approvedRuntime(campaign()), approvedRuntime(defB)],
    });
    expect(
      r.items
        .map((i) => i.campaignSlug)
        .slice(0, 2)
        .sort(),
    ).toEqual(["dist-teste", "outra-campanha"]);
  });

  it("é determinístico: mesma entrada, mesmo plano", () => {
    const { contacts, enrollments } = many(20);
    const a = plan({ contacts, enrollments });
    const b = plan({ contacts, enrollments });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("campaignFilter restringe o plano", () => {
    const defB = campaign({ slug: "outra-campanha" });
    const { contacts, enrollments } = many(2);
    enrollments[1] = { ...enrollments[1], campaignSlug: "outra-campanha" };
    const r = plan({
      contacts,
      enrollments,
      campaignDefs: [campaign(), defB],
      runtimes: [approvedRuntime(campaign()), approvedRuntime(defB)],
      campaignFilter: "outra-campanha",
    });
    expect(r.items).toHaveLength(1);
    expect(r.items[0].campaignSlug).toBe("outra-campanha");
  });
});

describe("computePlan — agrupamento por empresa (colegas saem no mesmo dia)", () => {
  /** Contato + enrollment; `ordem` vira o createdAt do enrollment (prioridade dentro do passo). */
  function pessoa(id: string, empresa: string, ordem: number) {
    return {
      contact: contact({ id, email: `${id}@exemplo.com.br`, nome: `Nome ${id}`, empresa }),
      enrollment: enrollment({
        id: `en-${id}`,
        contactId: id,
        createdAt: `2026-08-25T12:${String(ordem).padStart(2, "0")}:00Z`,
      }),
    };
  }
  function base(pessoas: ReturnType<typeof pessoa>[]) {
    return { contacts: pessoas.map((p) => p.contact), enrollments: pessoas.map((p) => p.enrollment) };
  }
  const ids = (r: ReturnType<typeof plan>) => r.items.map((i) => i.contactId);

  it("grupo que cabe sai junto, na posição do primeiro membro", () => {
    const r = plan(
      base([
        pessoa("a", "Alfa", 1),
        pessoa("p1", "Pierserv", 2),
        pessoa("b", "Beta", 3),
        pessoa("c", "Gama", 4),
        pessoa("p2", "PIERSERV LTDA.", 5),
        pessoa("p3", "Pierserv S.A.", 6),
        pessoa("d", "Delta", 7),
      ]),
    );
    expect(ids(r)).toEqual(["a", "p1", "p2", "p3", "b", "c", "d"]);
  });

  it("grupo que não cabe fica inteiro para o próximo dia; o cap restante vai para um grupo menor", () => {
    // cap 5: G1 (3) entra; G2 (3) não cabe nos 2 restantes; G3 (2) cabe; X (1) já não cabe.
    const r = plan({
      ...base([
        pessoa("g1a", "Empresa Um", 1),
        pessoa("g1b", "Empresa Um", 2),
        pessoa("g1c", "Empresa Um", 3),
        pessoa("g2a", "Empresa Dois", 4),
        pessoa("g2b", "Empresa Dois", 5),
        pessoa("g2c", "Empresa Dois", 6),
        pessoa("g3a", "Empresa Três", 7),
        pessoa("g3b", "Empresa Três", 8),
        pessoa("x", "Solo", 9),
      ]),
      state: { armed: true, dailyCapOverride: 5 },
    });
    expect(ids(r)).toEqual(["g1a", "g1b", "g1c", "g3a", "g3b"]);
    const skippedIds = r.skipped.map((s) => s.enrollmentId).sort();
    expect(skippedIds).toEqual(["en-g2a", "en-g2b", "en-g2c", "en-x"]);
    for (const s of r.skipped) expect(s.reason).toMatch(/fora do cap/);
  });

  it("explica quando o grupo não coube mesmo sobrando cap", () => {
    // cap 2 e um único grupo de 3: nada sai hoje, motivo cita o grupo.
    const r = plan({
      ...base([pessoa("p1", "Pierserv", 1), pessoa("p2", "Pierserv", 2), pessoa("p3", "Pierserv", 3)]),
      state: { armed: true, dailyCapOverride: 2 },
    });
    expect(r.items).toHaveLength(0);
    expect(r.skipped).toHaveLength(3);
    for (const s of r.skipped) expect(s.reason).toMatch(/grupo de 3 contatos da mesma empresa/);
  });

  it("grafia diferente NÃO casa (normalização simples, sem fuzzy); sufixo societário casa", () => {
    const semFuzzy = plan({
      ...base([
        pessoa("p1", "Pierserv", 1),
        pessoa("o", "Outra", 2),
        pessoa("p2", "PierServ Logística Promocional", 3),
      ]),
      state: { armed: true, dailyCapOverride: 2 },
    });
    expect(ids(semFuzzy)).toEqual(["p1", "o"]);

    const comSufixo = plan({
      ...base([pessoa("p1", "Pierserv", 1), pessoa("o", "Outra", 2), pessoa("p2", "Pierserv Ltda.", 3)]),
      state: { armed: true, dailyCapOverride: 2 },
    });
    expect(ids(comSufixo)).toEqual(["p1", "p2"]);
  });

  it("mesma empresa em passos diferentes não agrupa (o passo mais avançado continua primeiro)", () => {
    const e2 = pessoa("p2", "Pierserv", 1);
    e2.enrollment = { ...e2.enrollment, nextStep: 1, lastSendAt: "2026-08-28T10:00:00-03:00" };
    const r = plan(base([pessoa("o", "Outra", 2), pessoa("p1", "Pierserv", 3), e2]));
    expect(r.items.map((i) => `${i.contactId}:${i.stepId}`)).toEqual(["p2:e2", "o:e1", "p1:e1"]);
  });

  it("contato sem empresa é grupo de um (não agrupa entre si)", () => {
    // Copy sem {{empresa}}: contato sem empresa precisa passar no render.
    const semEmpresa = campaign();
    semEmpresa.steps = semEmpresa.steps.map((s) => ({
      ...s,
      subject: s.subject.replace(" na {{empresa}}", ""),
      body: s.body.replace(" na {{empresa}}", ""),
    }));
    const r = plan({
      ...base([pessoa("s1", "", 1), pessoa("o", "Outra", 2), pessoa("s2", "", 3)]),
      campaignDefs: [semEmpresa],
      state: { armed: true, dailyCapOverride: 2 },
    });
    expect(ids(r)).toEqual(["s1", "o"]);
  });
});
