// @vitest-environment node
import { describe, expect, it } from "vitest";
import { campanhasDaTela, hrefDaCampanha, rotuloDoSlug } from "../../src/app/interno/outbound/data";
import { janelasDoAmbienteOuPadrao, tetoDoAmbienteOuPadrao } from "../../src/lib/outbound/cartas-envio";
import { esteira } from "../../src/lib/outbound/central-core";
import { applyStageMove } from "../../src/lib/outbound/crm-core";
import { redigirPii } from "../../src/lib/outbound/chat-agentes";
import { numerosDaMira, semNomes } from "../../src/lib/outbound/ficha-core";
import { meetingStats } from "../../src/lib/outbound/metrics";
import { ritmoDoTime } from "../../src/lib/outbound/team-bi";
import { progressoToques, TOQUE_PREVIO_KIND } from "../../src/lib/outbound/toque-previo";
import { bloqueioDaResposta } from "../../src/lib/outbound/resposta-core";
import { estadoDoDemo } from "../../src/lib/outbound/resposta";
import type { CampaignDefinition, InboxItem, OutboundState } from "../../src/lib/outbound/types";

/** O que o demo (mostrado a clientes em potencial) não pode mostrar, e para onde os chips levam. */

const def = (slug: string): CampaignDefinition =>
  ({ slug, industria: slug, anchor: "sistema", status: "ready", steps: [] }) as unknown as CampaignDefinition;

describe("campanhas na tela", () => {
  const registro = [def("real-b"), def("exemplo-a"), def("real-a"), def("exemplo-b")];

  it("no demo só aparecem as campanhas com atividade no store do demo; no real, o registro inteiro", () => {
    const store = {
      enrollments: [{ campaignSlug: "exemplo-a" }],
      sends: [{ campaignSlug: "exemplo-b" }, { campaignSlug: "cartas:lote-x" }],
      runtimes: [],
    };
    expect(campanhasDaTela(true, store, registro).map((d) => d.slug)).toEqual(["exemplo-a", "exemplo-b"]);
    expect(campanhasDaTela(false, store, registro).map((d) => d.slug)).toEqual([
      "exemplo-a",
      "exemplo-b",
      "real-a",
      "real-b",
    ]);
    expect(campanhasDaTela(true, { enrollments: [], sends: [], runtimes: [] }, registro)).toEqual([]);
  });

  it("chip de slug que não é campanha (carta única, caixa) leva às respostas da Central, com o demo antes da âncora", () => {
    const slugs = new Set(["exemplo-a"]);
    expect(hrefDaCampanha("exemplo-a", slugs, false)).toBe("/interno/outbound/exemplo-a");
    expect(hrefDaCampanha("cartas:lote-x", slugs, false)).toBe("/interno/outbound/central#respostas");
    expect(hrefDaCampanha("caixa", slugs, true)).toBe("/interno/outbound/central?demo=1#respostas");
    expect(rotuloDoSlug("cartas:lote-x")).toBe("cartas · lote-x");
    expect(rotuloDoSlug("caixa")).toBe("caixa de respostas");
  });
});

describe("resposta ao lead no demo", () => {
  const item = {
    id: "i1",
    contactId: "c1",
    sendId: "s1",
    tipo: "resposta",
    classificacao: "interested",
  } as unknown as InboxItem;
  const base = {
    sends: [],
    contato: { id: "c1", email: "pessoa@empresa-exemplo.example.com", status: "active" } as never,
    suprimidos: new Set<string>(),
    inbox: [],
    travaAtiva: true,
    agora: new Date("2026-12-21T12:00:00Z"),
  };
  const desarmado: OutboundState = { armed: false, breakerTrippedAt: "2026-12-01T00:00:00Z", breakerReason: "teste" };

  it("o store do demo nasce desarmado: na tela e na action do demo ele conta como armado, sem aviso interno", () => {
    expect(bloqueioDaResposta(item, { ...base, state: desarmado })).toMatch(/desarmada/);
    expect(bloqueioDaResposta(item, { ...base, state: estadoDoDemo(desarmado) })).toBeUndefined();
  });

  it("o que protege gente continua valendo no demo: contato suprimido não recebe", () => {
    const suprimidos = new Set(["pessoa@empresa-exemplo.example.com"]);
    expect(bloqueioDaResposta(item, { ...base, suprimidos, state: estadoDoDemo(desarmado) })).toMatch(/supressão/);
  });
});

describe("taxa de interessado para reunião", () => {
  it("nunca passa de 100%: quem marcou reunião sem ser 'interessado' entra na base", () => {
    const deals = [
      { contactId: "a", stageHistory: [{ stage: "reuniao_marcada", at: "x" }] },
      { contactId: "b", stageHistory: [{ stage: "reuniao_marcada", at: "x" }] },
    ] as never;
    const replies = [
      { contactId: "a", classification: "interested" },
      { contactId: "b", classification: "referral" },
      { contactId: "c", classification: "interested" },
    ] as never;
    const m = meetingStats(deals, replies);
    expect(m.geradas).toBe(2);
    expect(m.taxaInteressadoReuniao).toBeCloseTo(2 / 3);
    expect(meetingStats([], []).taxaInteressadoReuniao).toBeNull();
  });
});

describe("números do console: carta única, fuso e ajustes", () => {
  const envio = (contactId: string, stepId: string, mais: Record<string, unknown> = {}) =>
    ({ id: `${contactId}-${stepId}`, contactId, stepId, status: "delivered", campaignSlug: "x", ...mais }) as never;

  it("a Esteira conta os toques da carta única (t1 a t4) e as respostas lidas na caixa", () => {
    const e = esteira({
      contacts: [{ id: "a" }, { id: "b" }] as never,
      enrollments: [],
      sends: [
        envio("a", "t1", { canal: "mailbox", letterId: "L1" }),
        envio("a", "t2", { canal: "mailbox", letterId: "L1" }),
        envio("b", "e1"),
      ],
      replies: [],
      deals: [],
      inbox: [{ contactId: "a", tipo: "resposta", classificacao: "interested" }],
    });
    const valor = (k: string) => e.etapas.find((x) => x.key === k)?.valor;
    expect([valor("inscritos"), valor("e1"), valor("e2"), valor("respondeu"), valor("interessado")]).toEqual([
      1, 2, 1, 1, 1,
    ]);
  });

  it("ritmo do time: o dia é o de São Paulo, e carimbo inválido não derruba a conta", () => {
    const agora = new Date("2026-12-21T15:00:00.000Z");
    // 21/12 00:30 UTC ainda é 20/12 (21:30) em São Paulo.
    const r = ritmoDoTime(
      [{ at: "2026-12-21T00:30:00.000Z" }, { at: "carimbo torto" }, { at: "2026-12-21T14:00:00.000Z" }] as never,
      agora,
      3,
    );
    expect(r.map((d) => [d.dateKey, d.total])).toEqual([
      ["2026-12-19", 0],
      ["2026-12-20", 1],
      ["2026-12-21", 1],
    ]);
  });

  it("barra dos toques: o toque vencido ontem e feito hoje conta como feito hoje", () => {
    const toque = (mais: Record<string, unknown>) => ({ kind: TOQUE_PREVIO_KIND, ...mais }) as never;
    const p = progressoToques(
      [
        toque({ status: "concluida", dueDate: "2026-12-20", doneAt: "2026-12-21T13:00:00.000Z" }),
        toque({ status: "concluida", dueDate: "2026-12-21", doneAt: "2026-12-20T13:00:00.000Z" }),
        toque({ status: "aberta", dueDate: "2026-12-21" }),
      ],
      "2026-12-21",
    );
    expect(p).toEqual({ feitos: 1, abertos: 1 });
  });

  it("os números da ficha seguem o corte salvo nela", () => {
    const carta = (id: string, nota: number) =>
      ({ id, lote: "l1", contactId: id, critica: { nota, rubrica: {}, em: "2026-12-20T10:00:00Z" } }) as never;
    const letters = [carta("a", 7.4), carta("b", 8.6)];
    const rotulos = (corte?: number) =>
      numerosDaMira({ letters, contacts: [], ...(corte ? { corte } : {}) }).numeros.map(
        (n) => `${n.rotulo}: ${n.valor}`,
      );
    expect(rotulos()).toContain("Abaixo de 7: 0");
    expect(rotulos(8)).toContain("Abaixo de 8: 1");
  });
});

describe("redação de dado pessoal", () => {
  it("ref com UUID passa inteira; e-mail, link e telefone continuam virando marcador", () => {
    const ref = "[carta:ab12cd78-1234-4567-89ab-0123456789ab]";
    expect(redigirPii(ref)).toBe(ref);
    expect(redigirPii(`veja ${ref}, fale em pessoa@empresa-exemplo.example.com ou (11) 91234-5678`)).toBe(
      `veja ${ref}, fale em [contato] ou [telefone]`,
    );
  });

  it("semNomes tira nome com acento na ponta e não come palavra comum de ramo", () => {
    const c = (nome: string, sobrenome: string, empresa: string) => ({ nome, sobrenome, empresa });
    expect(semNomes("o José não abriria isto", c("José", "Silva", "Acme"))).not.toContain("José");
    expect(semNomes("a Ângela apagaria", c("Ângela", "", ""))).not.toContain("Ângela");
    expect(semNomes("parece anúncio de construtora", c("Ana", "", "Construtora Aurora"))).toBe(
      "parece anúncio de construtora",
    );
    expect(semNomes("a Aurora não abriria", c("Ana", "", "Construtora Aurora"))).not.toContain("Aurora");
  });
});

describe("pipeline e ambiente", () => {
  it("a data da reunião pode ser trocada sem sair do estágio (e data inválida é recusada)", () => {
    const deal = {
      id: "d1",
      contactId: "c1",
      stage: "reuniao_marcada",
      reuniaoEm: "2026-12-23T10:00:00-03:00",
      stageHistory: [{ stage: "reuniao_marcada", at: "2026-12-20T10:00:00Z" }],
    } as never as Parameters<typeof applyStageMove>[0];
    expect(applyStageMove(deal, { to: "reuniao_marcada", by: "x", reuniaoEm: "2026-12-29T15:00:00-03:00" })).toBe(true);
    expect(deal.reuniaoEm).toBe("2026-12-29T15:00:00-03:00");
    expect(deal.stageHistory).toHaveLength(1);
    expect(applyStageMove(deal, { to: "reuniao_marcada", by: "x", reuniaoEm: "2026-12-29T15:00:00-03:00" })).toBe(
      false,
    );
    expect(() => applyStageMove(deal, { to: "reuniao_marcada", by: "x", reuniaoEm: "amanhã cedo" })).toThrow(
      /inválida/,
    );
  });

  it("variável de ambiente inválida não derruba tela: valem as janelas e o teto padrão", () => {
    expect(janelasDoAmbienteOuPadrao("isto não é janela")).toEqual(janelasDoAmbienteOuPadrao(undefined));
    expect(tetoDoAmbienteOuPadrao("9999")).toBe(tetoDoAmbienteOuPadrao(undefined));
    expect(janelasDoAmbienteOuPadrao("08:00-10:00")).toEqual([{ startMin: 480, endMin: 600 }]);
  });
});
