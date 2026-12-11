// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ACEITA,
  aceita,
  demandaAbertaDaRef,
  demandaDaAtribuicao,
  fraseDaAtribuicao,
  itemDaRef,
  itensDaBandeja,
  nomeDaSessao,
  type ItemDaBandeja,
} from "../../src/lib/outbound/bandeja-core";
import { buildDemand } from "../../src/lib/outbound/demands-core";
import { filaDaCadeira } from "../../src/lib/outbound/ficha-core";
import { cadeiraDaDemanda, cargaPorCadeira } from "../../src/lib/outbound/team-bi";
import { seatStatus, TEAM } from "../../src/lib/outbound/team";
import type { Contact, Demand, InboxItem, Letter, Pesquisa } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */
const AGORA = new Date("2026-12-15T13:00:00Z");

function contato(id: string, over: Partial<Contact> = {}): Contact {
  return {
    id,
    email: `${id}@${id}-exemplo.com.br`,
    nome: `Ana${id} Silva`,
    empresa: `Empresa ${id}`,
    custom: {},
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-01T12:00:00Z",
    ...over,
  };
}

function carta(id: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "lote-a",
    contactId: "c1",
    estrategia: "S1",
    motivo: "motivo inventado",
    fatosUsados: [],
    toques: [{ id: "t1", offsetDays: 0, assunto: "assunto inventado", corpo: "corpo inventado." }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-10T12:00:00Z",
    ...over,
  };
}

function resposta(id: string, over: Partial<InboxItem> = {}): InboxItem {
  return {
    id,
    contactId: "c1",
    sendId: "s1",
    recebidaEm: "2026-12-14T12:00:00Z",
    assunto: "assunto",
    texto: "texto",
    messageId: `<${id}@exemplo>`,
    tipo: "resposta",
    revisar: false,
    registradaEm: "2026-12-14T12:00:00Z",
    ...over,
  };
}

function base(over: { demands?: Demand[] } = {}) {
  const contacts = [
    contato("c1", { dominio: "alfa-exemplo.com.br", empresa: "Alfa" }),
    contato("c2", { dominio: "beta-exemplo.com.br", empresa: "Beta" }),
    contato("c3", { dominio: "beta-exemplo.com.br", empresa: "Beta" }),
    contato("c4", { dominio: "gama-exemplo.com.br", empresa: "Gama" }),
  ];
  const pesquisas: Pesquisa[] = [
    {
      id: "p1",
      dominio: "gama-exemplo.com.br",
      empresa: "Gama",
      fatos: [
        {
          id: "site-1",
          fonte: "site",
          texto: "Fato inventado do site com palavras.",
          url: "https://x.example",
          coletadoEm: "2026-12-01",
        },
      ],
      atualizadoEm: "2026-12-01T12:00:00Z",
    },
  ];
  const letters = [
    carta("reprovada", { status: "reprovada", notaFinal: 5.5, contactId: "c2" }),
    carta("simulada", { status: "reprovada", simulada: true }),
    carta("draft-sem", { lote: "lote-b" }),
    carta("draft-com", {
      lote: "lote-c",
      critica: {
        nota: 8,
        rubrica: { gente: 8, especifico: 8, fato: 8, pedido: 8, apagaria: 8 },
        textoHash: "x",
        por: "critico",
        em: "2026-12-11T12:00:00Z",
      },
    }),
    carta("calib", { lote: "calibragem", simulada: true }),
  ];
  const inbox = [resposta("r1"), resposta("r2", { classificacao: "interested" }), resposta("r3", { tipo: "bounce" })];
  return { contacts, companies: [], pesquisas, letters, inbox, demands: over.demands ?? [] };
}

describe("itensDaBandeja", () => {
  it("lista o trabalho sem dono por tipo, só com dados reais e sem e-mail", () => {
    const b = itensDaBandeja(base());
    expect(b.empresa.map((i) => i.alvo)).toEqual(["Beta", "Alfa"]);
    expect(b.empresa[0]).toMatchObject({ ref: "empresa:beta-exemplo.com.br", detalhe: "2 contatos ativos" });
    expect(b.carta.map((i) => i.ref)).toEqual(["carta:reprovada"]);
    expect(b.carta[0]?.alvo).toBe("Anac2 (Beta)");
    expect(b.lote.map((i) => i.ref)).toEqual(["lote:lote-b"]);
    expect(b.resposta.map((i) => i.ref)).toEqual(["resposta:r1"]);
    expect(JSON.stringify(b)).not.toContain("@");
  });

  it("item com demanda aberta fica marcado na fila e vai para o fim; demanda fechada libera de novo", () => {
    const aberta = buildDemand({
      title: "Pesquisar: Beta",
      kind: "leads",
      createdBy: "operador@exemplo.com",
      cadeira: "garimpo",
      ref: "empresa:beta-exemplo.com.br",
    });
    const b = itensDaBandeja(base({ demands: [aberta] }));
    expect(b.empresa.map((i) => i.alvo)).toEqual(["Alfa", "Beta"]);
    expect(b.empresa[1]?.naFila).toEqual({ cadeira: "garimpo", demandId: aberta.id });

    const fechada = { ...aberta, status: "concluida" as const };
    expect(itensDaBandeja(base({ demands: [fechada] })).empresa[0]?.naFila).toBeUndefined();
    expect(demandaAbertaDaRef("empresa:beta-exemplo.com.br", [fechada])).toBeUndefined();
  });

  it("acha o item pela ref (o servidor confere dentro do lock)", () => {
    const b = itensDaBandeja(base());
    expect(itemDaRef(b, "resposta:r1")?.tipo).toBe("resposta");
    expect(itemDaRef(b, "resposta:r2")).toBeUndefined();
  });
});

describe("aceitação por agente", () => {
  it("cada tipo vai ao especialista e ao MORK; os outros recusam", () => {
    expect(ACEITA.empresa).toEqual(["garimpo", "mork"]);
    expect(aceita("carta", "verbo")).toBe(true);
    expect(aceita("lote", "mira")).toBe(true);
    expect(aceita("resposta", "trato")).toBe(true);
    for (const tipo of ["empresa", "carta", "lote", "resposta"] as const) expect(aceita(tipo, "mork")).toBe(true);
    expect(aceita("empresa", "verbo")).toBe(false);
    expect(aceita("carta", "forja")).toBe(false);
    expect(aceita("lote", "trato")).toBe(false);
  });
});

describe("demandaDaAtribuicao", () => {
  const empresa: ItemDaBandeja = { ref: "empresa:beta-exemplo.com.br", tipo: "empresa", alvo: "Beta" };

  it("monta título claro, kind coerente, cadeira e referência", () => {
    expect(demandaDaAtribuicao(empresa, "garimpo")).toMatchObject({
      title: "Pesquisar: Beta",
      kind: "leads",
      cadeira: "garimpo",
      ref: "empresa:beta-exemplo.com.br",
      priority: "normal",
    });
    const lote = demandaDaAtribuicao({ ref: "lote:lote-b", tipo: "lote", alvo: "lote-b" }, "mira", "alta");
    expect(lote).toMatchObject({ title: "Dar nota ao lote: lote-b", cadeira: "mira", priority: "alta" });
    const carta = demandaDaAtribuicao({ ref: "carta:x", tipo: "carta", alvo: "Ana (Beta)", contactId: "c2" }, "verbo");
    expect(carta).toMatchObject({ title: "Reescrever carta: Ana (Beta)", kind: "copy", contactId: "c2" });
  });

  it("para o MORK vira demanda geral de distribuição", () => {
    expect(demandaDaAtribuicao(empresa, "mork").title).toBe("Distribuir: pesquisar: Beta");
  });

  it("recusa agente que não aceita o tipo", () => {
    expect(() => demandaDaAtribuicao(empresa, "verbo")).toThrow(/não aceita/);
  });

  it("a demanda criada cai na fila da cadeira escolhida, não na do kind", () => {
    const pedido = demandaDaAtribuicao({ ref: "lote:lote-b", tipo: "lote", alvo: "lote-b" }, "mira");
    const demand = buildDemand({ ...pedido, createdBy: "operador@exemplo.com", now: AGORA });
    expect(demand.ref).toBe("lote:lote-b");
    expect(cadeiraDaDemanda(demand)).toBe("mira");
    expect(filaDaCadeira("mira", [demand], AGORA).map((d) => d.id)).toEqual([demand.id]);
    expect(filaDaCadeira("verbo", [demand], AGORA)).toEqual([]);
    expect(cargaPorCadeira([demand], AGORA).find((c) => c.slug === "mira")?.pendentes).toBe(1);

    const mira = TEAM.find((s) => s.slug === "mira")!;
    const andando = { ...demand, status: "em_andamento" as const, claimedAt: AGORA.toISOString() };
    expect(seatStatus(mira, { demands: [andando], activities: [], now: AGORA })).toMatchObject({
      label: "Estou na demanda: Dar nota ao lote: lote-b",
      live: true,
    });
  });
});

describe("diário", () => {
  it("frase curta de quem atribuiu a quem, sem e-mail", () => {
    expect(nomeDaSessao("luigi.choffe@exemplo.com")).toBe("Luigi");
    expect(fraseDaAtribuicao("Luigi", "THAO", { tipo: "empresa", alvo: "Beta" }, "normal")).toBe(
      "Luigi atribuiu ao THAO: pesquisar Beta",
    );
    expect(fraseDaAtribuicao("Luigi", "MIRA", { tipo: "lote", alvo: "lote-b" }, "alta")).toBe(
      "Luigi atribuiu à MIRA: dar nota ao lote lote-b (prioridade alta)",
    );
  });
});
