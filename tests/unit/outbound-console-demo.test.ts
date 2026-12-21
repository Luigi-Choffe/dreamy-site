// @vitest-environment node
import { describe, expect, it } from "vitest";
import { campanhasDaTela, hrefDaCampanha, rotuloDoSlug } from "../../src/app/interno/outbound/data";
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
