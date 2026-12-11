// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  COMANDO_RETOMAR,
  motivoDaPausa,
  pausaDasCartas,
  pausarCartas,
  planejarEnvioDeCartas,
  retomarCartas,
  type EntradaDoPlano,
} from "../../src/lib/outbound/cartas-envio";
import {
  cadeiraDaAtividade,
  entregasDaCadeira,
  filaDaCadeira,
  numerosDaMira,
  numerosDaTay,
  numerosDoMork,
  numerosDoNix,
  numerosDoThao,
  numerosDoZed,
  proximaJanela,
  semNomes,
  tracoMaisComum,
  ultimoLoteCriticado,
  ultimoLoteReal,
} from "../../src/lib/outbound/ficha-core";
import type {
  AgentActivity,
  Company,
  Contact,
  CrmTask,
  Demand,
  InboxItem,
  Letter,
  OutboundState,
  Pesquisa,
} from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */
const UTC = "-03:00";
/** Terça-feira 15/12/2026, 10:00 em São Paulo. */
const AGORA = new Date("2026-12-15T13:00:00Z");

function contato(id: string, over: Partial<Contact> = {}): Contact {
  return {
    id,
    email: `${id}@${id}-exemplo.com.br`,
    nome: `Pessoa${id}`,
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
    toques: [{ id: "t1", offsetDays: 0, assunto: "assunto inventado", corpo: "corpo inventado da carta de teste." }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-10T12:00:00Z",
    ...over,
  };
}

function critica(nota: number, apagaria?: string, em = "2026-12-14T12:00:00Z"): Letter["critica"] {
  return {
    nota,
    rubrica: { gente: nota, especifico: nota, fato: nota, pedido: nota, apagaria: nota },
    ...(apagaria ? { apagaria } : {}),
    textoHash: "x",
    por: "critico",
    em,
  };
}

function demanda(over: Partial<Demand>): Demand {
  return {
    id: "d1",
    title: "Demanda inventada",
    kind: "copy",
    status: "pendente",
    priority: "normal",
    createdBy: "operador@exemplo.com",
    createdAt: "2026-12-12T12:00:00Z",
    ...over,
  };
}

function atividade(over: Partial<AgentActivity>): AgentActivity {
  return {
    id: "a1",
    actor: "mork",
    kind: "observacao",
    summary: "registro inventado",
    at: "2026-12-14T12:00:00Z",
    ...over,
  };
}

/* ─── Trava de pausa das cartas ───────────────────────────────────────────── */

function entrada(state: OutboundState): EntradaDoPlano {
  const c = contato("c1");
  return {
    letters: [carta("L1", { status: "aprovada" })],
    contacts: [c],
    sends: [],
    suppressions: [],
    replies: [],
    enrollments: [],
    state,
    now: AGORA,
    utcOffset: UTC,
    window: { startMin: 9 * 60, endMin: 17 * 60 + 30 },
    tetoConfigurado: 20,
    max: 6,
  };
}

describe("trava de pausa do envio de cartas", () => {
  it("pausar grava quem, quando e o motivo; é idempotente e mantém a primeira pausa", () => {
    const pausado = pausarCartas(
      { armed: true },
      { por: "operador@exemplo.com", motivo: " revisar lote ", agora: AGORA },
    );
    expect(pausaDasCartas(pausado)).toEqual({
      em: AGORA.toISOString(),
      por: "operador@exemplo.com",
      motivo: "revisar lote",
    });
    const deNovo = pausarCartas(pausado, { por: "outro@exemplo.com", motivo: "x", agora: new Date() });
    expect(deNovo.cartasPausadas?.por).toBe("operador@exemplo.com");
    expect(pausarCartas({ armed: true }, { por: "o", motivo: "  ", agora: AGORA }).cartasPausadas?.motivo).toBe(
      "pausa pelo console",
    );
  });

  it("retomar solta a trava sem mexer no resto do estado", () => {
    const pausado = pausarCartas({ armed: true, firstSendAt: "2026-12-01" }, { por: "o", motivo: "m", agora: AGORA });
    const solto = retomarCartas(pausado);
    expect(pausaDasCartas(solto)).toBeUndefined();
    expect(solto).toEqual({ armed: true, firstSendAt: "2026-12-01" });
    expect(retomarCartas(solto)).toBe(solto);
  });

  it("com a trava puxada o plano não libera nada e o motivo diz como retomar", () => {
    const livre = planejarEnvioDeCartas(entrada({ armed: true }));
    expect(livre.bloqueio).toBeUndefined();
    expect(livre.itens).toHaveLength(1);

    const state = pausarCartas({ armed: true }, { por: "operador@exemplo.com", motivo: "conferir", agora: AGORA });
    const plano = planejarEnvioDeCartas(entrada(state));
    expect(plano.itens).toEqual([]);
    expect(plano.bloqueio).toContain("envio de cartas pausado");
    expect(plano.bloqueio).toContain(COMANDO_RETOMAR);
    expect(motivoDaPausa(state)).toBe(plano.bloqueio);
  });
});

/* ─── Fila ────────────────────────────────────────────────────────────────── */

describe("filaDaCadeira", () => {
  it("só demandas abertas da especialidade; alta primeiro, depois em andamento, depois a mais antiga", () => {
    const demands = [
      demanda({ id: "velha", createdAt: "2026-12-01T12:00:00Z" }),
      demanda({ id: "andamento", status: "em_andamento", createdAt: "2026-12-14T12:00:00Z" }),
      demanda({ id: "alta", priority: "alta", createdAt: "2026-12-15T12:00:00Z" }),
      demanda({ id: "feita", status: "concluida" }),
      demanda({ id: "leads", kind: "leads" }),
    ];
    const fila = filaDaCadeira("verbo", demands, AGORA);
    expect(fila.map((f) => f.id)).toEqual(["alta", "andamento", "velha"]);
    expect(fila.find((f) => f.id === "velha")?.idadeDias).toBe(14);
    expect(filaDaCadeira("garimpo", demands, AGORA).map((f) => f.id)).toEqual(["leads"]);
    expect(filaDaCadeira("mira", demands, AGORA)).toEqual([]);
  });
});

/* ─── NIX ─────────────────────────────────────────────────────────────────── */

describe("numerosDoNix", () => {
  it("conta só cartas reais por status e tira a média do revisor do último lote real", () => {
    const letters = [
      carta("a", { lote: "velho", status: "enviada", notaFinal: 5, createdAt: "2026-11-01T12:00:00Z" }),
      carta("b", { lote: "novo", status: "draft", notaFinal: 8 }),
      carta("c", { lote: "novo", status: "reprovada", notaFinal: 6 }),
      carta("d", { lote: "calibra", status: "draft", simulada: true, createdAt: "2026-12-14T12:00:00Z" }),
    ];
    expect(ultimoLoteReal(letters)).toBe("novo");
    const nix = numerosDoNix(letters);
    expect(nix.lote).toBe("novo");
    expect(nix.reprovadas).toBe(1);
    expect(nix.numeros[0]).toMatchObject({ rotulo: "Cartas escritas", valor: "3" });
    expect(nix.numeros[0]?.detalhe).toContain("1 em rascunho");
    expect(nix.numeros[1]?.valor).toBe("7,0");
  });

  it("sem carta real, nada inventado", () => {
    const nix = numerosDoNix([carta("x", { simulada: true })]);
    expect(nix.lote).toBeUndefined();
    expect(nix.numeros[1]?.valor).toBe("sem nota");
  });
});

/* ─── THAO ────────────────────────────────────────────────────────────────── */

describe("numerosDoThao", () => {
  it("separa empresas de contatos ativos com e sem pesquisa e conta notícia recente", () => {
    const contacts = [
      contato("c1", { dominio: "alfa-exemplo.com.br", empresa: "Alfa" }),
      contato("c2", { dominio: "beta-exemplo.com.br", empresa: "Beta" }),
      contato("c3", { dominio: "gama-exemplo.com.br", empresa: "Gama" }),
      contato("c4", { dominio: "delta-exemplo.com.br", empresa: "Delta", status: "suppressed" }),
    ];
    const companies: Company[] = [];
    const pesquisas: Pesquisa[] = [
      {
        id: "p1",
        dominio: "alfa-exemplo.com.br",
        empresa: "Alfa",
        fatos: [
          {
            id: "noticia-1",
            fonte: "noticia",
            texto: "Fato inventado com cinco palavras.",
            url: "https://x.example",
            data: "2026-10",
            coletadoEm: "2026-12-13",
          },
        ],
        atualizadoEm: "2026-12-13T12:00:00Z",
      },
      {
        id: "p2",
        dominio: "beta-exemplo.com.br",
        empresa: "Beta",
        fatos: [
          {
            id: "site-1",
            fonte: "site",
            texto: "Fato inventado do site com palavras.",
            url: "https://y.example",
            coletadoEm: "2026-12-01",
          },
        ],
        atualizadoEm: "2026-12-01T12:00:00Z",
      },
    ];
    const thao = numerosDoThao({ contacts, companies, pesquisas, now: AGORA });
    const valor = (r: string) => thao.numeros.find((n) => n.rotulo === r)?.valor;
    expect(valor("Empresas pesquisadas")).toBe("2");
    expect(valor("Sem pesquisa")).toBe("1");
    expect(valor("Com notícia recente")).toBe("1");
    expect(valor("Última pesquisa")).toBe("há 2 dias");
    expect(thao.semPesquisa).toEqual([{ empresa: "Gama", contatos: 1 }]);
  });
});

/* ─── TAY ─────────────────────────────────────────────────────────────────── */

function item(id: string, over: Partial<InboxItem>): InboxItem {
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

describe("numerosDaTay", () => {
  it("conta sem classificação, respostas da semana, tempo médio até classificar e toques de hoje", () => {
    const inbox = [
      item("i1", {}),
      item("i2", { classificacao: "interested", classificadaEm: "2026-12-14T14:00:00Z" }),
      item("i3", {
        recebidaEm: "2026-11-01T12:00:00Z",
        classificacao: "not_now",
        classificadaEm: "2026-11-01T16:00:00Z",
      }),
      item("i4", { tipo: "bounce" }),
    ];
    const tarefa = (id: string, dueDate: string) =>
      ({ id, kind: "toque-previo", titulo: "toque", dueDate, status: "aberta", createdAt: "x" }) as unknown as CrmTask;
    const tasks: CrmTask[] = [tarefa("t1", "2026-12-15"), tarefa("t2", "2026-12-16")];
    const numeros = numerosDaTay({ inbox, replies: [], tasks, now: AGORA, utcOffset: UTC });
    const valor = (r: string) => numeros.find((n) => n.rotulo === r)?.valor;
    expect(valor("Sem classificação")).toBe("1");
    expect(valor("Respostas da semana")).toBe("2");
    expect(valor("Tempo até classificar")).toBe("3 h");
    const lento = numerosDaTay({
      inbox: [item("x", { classificacao: "interested", classificadaEm: "2026-12-17T12:00:00Z" })],
      replies: [],
      tasks: [],
      now: AGORA,
      utcOffset: UTC,
    });
    expect(lento.find((n) => n.rotulo === "Tempo até classificar")?.valor).toBe("3,0 dias");
    expect(valor("Toques do LinkedIn")).toBe("1");
  });
});

/* ─── MIRA ────────────────────────────────────────────────────────────────── */

describe("numerosDaMira", () => {
  it("lê o último lote criticado: média, abaixo de 7 e o traço que mais se repete, sem nome do lead", () => {
    const contacts = [contato("c1", { nome: "Fulana", sobrenome: "Souza", empresa: "Acme Exemplo" })];
    const letters = [
      carta("v", { lote: "velho", critica: critica(9, "nada", "2026-12-01T12:00:00Z") }),
      carta("a", { critica: critica(6, "abertura genérica, parece mala direta") }),
      carta("b", { critica: critica(8, "Abertura genérica parece mala direta!") }),
      carta("c", { critica: critica(5.5, "a Fulana da Acme não entende o pedido") }),
    ];
    expect(ultimoLoteCriticado(letters)).toBe("lote-a");
    const mira = numerosDaMira({ letters, contacts });
    expect(mira.numeros[0]?.valor).toBe("6,5");
    expect(mira.numeros[1]?.valor).toBe("2");
    expect(mira.numeros[2]?.valor).toBe("abertura genérica, parece mala direta");
    expect(mira.notas.map((n) => n.nota)).toEqual([5.5, 6, 8]);
    expect(mira.notas[0]?.apagaria).not.toMatch(/Fulana|Acme/);
  });

  it("sem repetição, o traço é o da pior nota; sem nenhum, nada", () => {
    expect(
      tracoMaisComum([
        { nota: 8, apagaria: "a" },
        { nota: 4, apagaria: "b" },
      ]),
    ).toBe("b");
    expect(tracoMaisComum([{ nota: 8 }])).toBeUndefined();
    expect(semNomes("A Fulana Souza pediria", { nome: "Fulana", sobrenome: "Souza" })).toBe("A … pediria");
  });
});

/* ─── ZED e MORK ──────────────────────────────────────────────────────────── */

describe("numerosDoZed e numerosDoMork", () => {
  it("ZED conta demandas de plataforma abertas e concluídas na semana", () => {
    const numeros = numerosDoZed(
      [
        demanda({ id: "1", kind: "operacao" }),
        demanda({ id: "2", kind: "outra", status: "concluida", doneAt: "2026-12-14T12:00:00Z" }),
        demanda({ id: "3", kind: "operacao", status: "concluida", doneAt: "2026-11-01T12:00:00Z" }),
        demanda({ id: "4", kind: "copy" }),
      ],
      AGORA,
    );
    expect(numeros.map((n) => n.valor)).toEqual(["1", "1"]);
  });

  it("MORK mostra envios/teto, janela e a pausa no lugar de ligado", () => {
    const ligado = numerosDoMork({ usadosHoje: 3, teto: 20, janela: "agora, até 11:30", ativo: true, armada: true });
    expect(ligado.map((n) => n.valor)).toEqual(["3 de 20", "agora, até 11:30", "ligado", "armada"]);
    const pausado = numerosDoMork({
      usadosHoje: 0,
      teto: 20,
      janela: "x",
      ativo: true,
      armada: true,
      pausa: { em: "2026-12-15T12:00:00Z", por: "operador@exemplo.com", motivo: "m" },
    });
    expect(pausado[2]).toMatchObject({ valor: "pausado", vivo: false });
  });

  it("próxima janela: dentro, antes e depois de todas", () => {
    const janelas = [
      { startMin: 9 * 60, endMin: 11 * 60 + 30 },
      { startMin: 14 * 60, endMin: 16 * 60 + 30 },
    ];
    expect(proximaJanela(janelas, AGORA, UTC)).toBe("agora, até 11:30");
    expect(proximaJanela(janelas, new Date("2026-12-15T15:00:00Z"), UTC)).toBe("hoje às 14:00");
    expect(proximaJanela(janelas, new Date("2026-12-15T21:00:00Z"), UTC)).toBe("próximo dia útil às 09:00");
    // Sexta à tarde: a janela da tarde não vale hoje; a próxima é no próximo dia útil.
    const sextaSoManha = [janelas[0]!];
    expect(proximaJanela(sextaSoManha, new Date("2026-12-18T17:30:00Z"), UTC, janelas)).toBe(
      "próximo dia útil às 09:00",
    );
  });
});

/* ─── Últimas entregas ────────────────────────────────────────────────────── */

describe("entregasDaCadeira", () => {
  it("atribui pelo vínculo da demanda, da resposta ou pelas pistas do texto; o resto é do MORK", () => {
    const demands = [demanda({ id: "dl", kind: "leads" })];
    expect(cadeiraDaAtividade(atividade({ refs: { demandId: "dl" }, summary: "carta" }), demands)).toBe("garimpo");
    expect(cadeiraDaAtividade(atividade({ refs: { replyId: "r" } }), demands)).toBe("trato");
    expect(cadeiraDaAtividade(atividade({ summary: "Nota do leitor cético gravada" }), demands)).toBe("mira");
    expect(cadeiraDaAtividade(atividade({ summary: "Lote importado com 30 cartas" }), demands)).toBe("verbo");
    expect(cadeiraDaAtividade(atividade({ summary: "Briefing do dia gerado" }), demands)).toBe("mork");
  });

  it("devolve as mais recentes da cadeira com o link de onde o trabalho está", () => {
    const acts = [
      atividade({ id: "1", summary: "Briefing do dia", at: "2026-12-10T12:00:00Z" }),
      atividade({ id: "2", summary: "Sugestão do MORK", at: "2026-12-14T12:00:00Z", refs: { campaignSlug: "obras" } }),
      atividade({ id: "3", summary: "Carta reescrita", at: "2026-12-15T12:00:00Z" }),
    ];
    const mork = entregasDaCadeira("mork", acts, []);
    expect(mork.map((e) => e.id)).toEqual(["2", "1"]);
    expect(mork[0]?.href).toBe("/interno/outbound/obras");
    expect(mork[1]?.href).toBe("/interno/outbound/mork");
    expect(entregasDaCadeira("verbo", acts, [])[0]?.href).toBe("/interno/outbound/calibrar");
  });
});
