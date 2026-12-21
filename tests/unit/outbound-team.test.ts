import { describe, expect, it } from "vitest";
import { seatFalas, seatStatus, TEAM, teamGraph } from "../../src/lib/outbound/team";
import type { AgentActivity, Demand } from "../../src/lib/outbound/types";

const NOW = new Date("2026-08-31T12:00:00Z");

function seat(slug: string) {
  const found = TEAM.find((s) => s.slug === slug);
  if (!found) throw new Error(`cadeira ${slug} não existe`);
  return found;
}

function demand(over: Partial<Demand>): Demand {
  return {
    id: "dm1",
    title: "Demanda de teste",
    kind: "copy",
    status: "pendente",
    priority: "normal",
    createdBy: "x@y.com",
    createdAt: "2026-08-30T12:00:00Z",
    ...over,
  };
}

function activity(over: Partial<AgentActivity>): AgentActivity {
  return {
    id: "a1",
    actor: "mork",
    kind: "crm",
    summary: "Pipeline sincronizado: 16 negócios.",
    at: "2026-08-31T10:00:00Z",
    ...over,
  };
}

describe("registro do time", () => {
  it("tem o MORK no topo e 5 cadeiras abaixo, todas ocupadas (MIRA contratada em 2026-12-09)", () => {
    expect(TEAM).toHaveLength(6);
    expect(TEAM[0]?.slug).toBe("mork");
    expect(TEAM.filter((s) => !s.hired)).toEqual([]);
    const mira = seat("mira");
    expect(mira.cargo).toBe("Leitora cética");
    expect(mira.kinds).toEqual([]);
  });
});

describe("seatStatus", () => {
  it("MORK mostra a última atividade recente dele; sem atividade, o posto padrão", () => {
    const recent = seatStatus(seat("mork"), { demands: [], activities: [activity({})], now: NOW });
    expect(recent.label).toContain("Pipeline sincronizado");
    expect(recent.live).toBe(true);

    const stale = seatStatus(seat("mork"), {
      demands: [],
      activities: [activity({ at: "2026-08-20T10:00:00Z" })],
      now: NOW,
    });
    // A frase fixa não cita horário de disparo: os agendadores podem estar desligados.
    expect(stale.label).toContain("coordenando a operação");
    expect(stale.label).not.toMatch(/\d{2}:\d{2}/);
  });

  it("agente com demanda em andamento do seu tipo aparece trabalhando nela", () => {
    const s = seatStatus(seat("verbo"), {
      demands: [
        demand({ status: "em_andamento", kind: "copy", title: "Campanha obras", claimedAt: "2026-08-31T09:00:00Z" }),
      ],
      activities: [],
      now: NOW,
    });
    expect(s.label).toBe("Estou na demanda: Campanha obras");
    expect(s.live).toBe(true);
  });

  it("sem trabalho ativo: mostra a entrega recente; sem entrega, disponível", () => {
    const delivered = seatStatus(seat("trato"), {
      demands: [
        demand({ status: "concluida", kind: "resposta", title: "Triagem da semana", doneAt: "2026-08-29T12:00:00Z" }),
      ],
      activities: [],
      now: NOW,
    });
    expect(delivered.label).toBe("Acabei de entregar: Triagem da semana");
    expect(delivered.live).toBe(false);

    const idle = seatStatus(seat("garimpo"), { demands: [], activities: [], now: NOW });
    expect(idle.label).toContain("disponível");
  });

  it("demanda de outro tipo não ocupa a cadeira errada", () => {
    const s = seatStatus(seat("verbo"), {
      demands: [demand({ status: "em_andamento", kind: "leads", title: "Lista nova" })],
      activities: [],
      now: NOW,
    });
    expect(s.label).not.toContain("Lista nova");
  });

  it("cadeira vaga fala em cadeira vazia e nunca acende", () => {
    const s = seatStatus({ ...seat("mira"), hired: false }, { demands: [], activities: [], now: NOW });
    expect(s.label).toContain("cadeira vazia");
    expect(s.live).toBe(false);
  });

  it("MIRA (sem fila própria) mostra o posto na etapa crítica, nunca 'abra uma demanda', e não acende com copy", () => {
    const s = seatStatus(seat("mira"), {
      demands: [
        demand({ status: "em_andamento", kind: "copy", title: "Lote obras", claimedAt: "2026-08-31T09:00:00Z" }),
      ],
      activities: [],
      now: NOW,
    });
    expect(s.label).toContain("etapa crítica");
    expect(s.label).not.toContain("demanda");
    expect(s.live).toBe(false);
  });
});
describe("seatFalas (balões do Aquário)", () => {
  it("fala o status real da cadeira + a vigília; ociosa só vigia; MIRA só vigia (posto fixo não vira fala)", () => {
    const falas = seatFalas({
      demands: [
        demand({ status: "em_andamento", kind: "leads", title: "Lista construção", claimedAt: "2026-08-31T09:00:00Z" }),
      ],
      activities: [],
      now: NOW,
    });
    expect(falas.garimpo[0]).toBe("Estou na demanda: Lista construção");
    expect(falas.garimpo[1]).toBe("De olho na qualidade da lista e no ICP.");
    expect(falas.verbo).toEqual(["De olho na copy das campanhas no ar."]);
    expect(falas.mira).toEqual(["De olho nas cartas antes do aprovo: nota com rubrica, nunca comparação."]);
  });

  it("trunca status longos sem estourar o balão", () => {
    const titulo = "Uma demanda com um título absurdamente comprido que jamais caberia num balão".repeat(2);
    const falas = seatFalas({
      demands: [demand({ status: "em_andamento", kind: "resposta", title: titulo, claimedAt: "2026-08-31T09:00:00Z" })],
      activities: [],
      now: NOW,
    });
    expect(falas.trato[0]!.length).toBeLessThanOrEqual(72);
    expect(falas.trato[0]!.endsWith("…")).toBe(true);
  });
});

describe("teamGraph (rede do Aquário)", () => {
  it("tem 6 nós na constelação e 9 sinapses (5 comando, 0 vaga, 4 colaboração)", () => {
    const graph = teamGraph({ demands: [], activities: [], now: NOW });
    expect(graph.nodes).toHaveLength(6);
    expect(graph.nodes[0]?.slug).toBe("mork");
    const kinds = graph.links.map((l) => l.kind);
    expect(kinds.filter((k) => k === "comando")).toHaveLength(5);
    expect(kinds.filter((k) => k === "vaga")).toHaveLength(0);
    expect(kinds.filter((k) => k === "colaboracao")).toHaveLength(4);
    expect(graph.links.some((l) => l.kind === "colaboracao" && l.from === "verbo" && l.to === "mira")).toBe(true);
    expect(graph.links.every((l) => !l.active)).toBe(true);
  });

  it("demanda em andamento acende o nó e a sinapse de comando do agente certo", () => {
    const graph = teamGraph({
      demands: [demand({ status: "em_andamento", kind: "copy", claimedAt: "2026-08-31T09:00:00Z" })],
      activities: [],
      now: NOW,
    });
    expect(graph.nodes.find((n) => n.slug === "verbo")?.live).toBe(true);
    expect(graph.links.find((l) => l.to === "verbo" && l.kind === "comando")?.active).toBe(true);
    expect(graph.links.find((l) => l.to === "garimpo" && l.kind === "comando")?.active).toBe(false);
  });

  it("dois agentes tocando a MESMA campanha acendem a sinapse de colaboração", () => {
    const shared = [
      demand({
        id: "dm-copy",
        status: "em_andamento",
        kind: "copy",
        campaignSlug: "obras",
        claimedAt: "2026-08-31T09:00:00Z",
      }),
      demand({
        id: "dm-leads",
        status: "concluida",
        kind: "leads",
        campaignSlug: "obras",
        doneAt: "2026-08-30T09:00:00Z",
      }),
    ];
    const on = teamGraph({ demands: shared, activities: [], now: NOW });
    expect(on.links.find((l) => l.kind === "colaboracao" && l.from === "verbo" && l.to === "garimpo")?.active).toBe(
      true,
    );

    const separate = teamGraph({
      demands: [
        demand({
          id: "dm-copy",
          status: "em_andamento",
          kind: "copy",
          campaignSlug: "obras",
          claimedAt: "2026-08-31T09:00:00Z",
        }),
        demand({
          id: "dm-leads",
          status: "concluida",
          kind: "leads",
          campaignSlug: "OUTRA",
          doneAt: "2026-08-30T09:00:00Z",
        }),
      ],
      activities: [],
      now: NOW,
    });
    expect(
      separate.links.find((l) => l.kind === "colaboracao" && l.from === "verbo" && l.to === "garimpo")?.active,
    ).toBe(false);
  });

  it("a MIRA entra no comando do MORK e nunca acende sem sinal real (não tem fila própria)", () => {
    const graph = teamGraph({
      demands: [
        demand({ status: "em_andamento", kind: "copy", campaignSlug: "obras", claimedAt: "2026-08-31T09:00:00Z" }),
      ],
      activities: [],
      now: NOW,
    });
    const comando = graph.links.find((l) => l.to === "mira");
    expect(comando?.kind).toBe("comando");
    expect(comando?.active).toBe(false);
    expect(graph.nodes.find((n) => n.slug === "mira")).toMatchObject({ hired: true, live: false });
    expect(graph.links.find((l) => l.from === "verbo" && l.to === "mira")?.active).toBe(false);
  });

  it("grade com respiro: corpos a 100 px ou mais na lente de 22rem e o pé do palco livre para a legenda", () => {
    const { nodes } = teamGraph({ demands: [], activities: [], now: NOW });
    // Palco da lente "coluna" (352 x ~470 px); a legenda das conversas ocupa os ~52 px de baixo.
    const W = 352;
    const H = 470;
    for (const a of nodes) {
      expect(a.y).toBeLessThanOrEqual(80);
      for (const b of nodes) {
        if (a.slug >= b.slug) continue;
        const d = Math.hypot(((a.x - b.x) / 100) * W, ((a.y - b.y) / 100) * H);
        expect(d, `${a.slug} x ${b.slug}`).toBeGreaterThanOrEqual(100);
      }
    }
    // Simetria: as duas fileiras laterais espelhadas em torno do centro.
    const pos = Object.fromEntries(nodes.map((n) => [n.slug, n]));
    expect(pos.verbo!.y).toBe(pos.garimpo!.y);
    expect(pos.trato!.y).toBe(pos.forja!.y);
    expect(pos.verbo!.x + pos.garimpo!.x).toBe(100);
  });
});
