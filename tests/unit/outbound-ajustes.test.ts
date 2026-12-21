// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  aplicarAjuste,
  janelasComAjustes,
  casoDaReferencia,
  fraseDoAjuste,
  lembretesDeClassificacao,
  REGRAS_PADRAO,
  regrasEfetivas,
  tetoEfetivo,
  valoresValidos,
  valorAtual,
  type AjustesDoTime,
} from "../../src/lib/outbound/ajustes-core";
import { previaDoAjuste, type EntradaDaPrevia } from "../../src/lib/outbound/ajustes-previa";
import { buildCartaPrompt } from "../../src/lib/outbound/carta";
import {
  gatilhosDaSemana,
  janelasDoDia,
  planejarEnvioDeCartas,
  ritmoDoEnvio,
  type EntradaDoPlano,
} from "../../src/lib/outbound/cartas-envio";
import { lerArquivoDeCritica, notaDaRubrica } from "../../src/lib/outbound/critica";
import type { Dossie } from "../../src/lib/outbound/dossie";
import { noticiaRecente } from "../../src/lib/outbound/pesquisa";
import { REGRAS_CARTA, resumoDosLimites } from "../../src/lib/outbound/regras-carta";
import { checarFatos, humanidadeHeuristica } from "../../src/lib/outbound/revisor";
import type { Contact, InboxItem, Letter, OutboundState } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */
const AGORA = new Date("2026-12-15T13:00:00Z"); // terça, 10:00 em São Paulo
const UTC = "-03:00";

function ajustar(valores: AjustesDoTime["valores"]): AjustesDoTime {
  return { versao: 1, valores, historico: [] };
}

function palavras(n: number): string {
  const base = "a gente costuma tirar esse processo do papel construindo o sistema em volta da operação de vocês".split(
    " ",
  );
  return Array.from({ length: n }, (_, i) => base[i % base.length]).join(" ");
}

function carta(over: Partial<Letter> = {}): Letter {
  return {
    id: "L1",
    lote: "lote-a",
    contactId: "c1",
    estrategia: "S1",
    motivo: "motivo inventado",
    fatosUsados: ["sobre"],
    toques: [{ id: "t1", offsetDays: 0, assunto: "Recebimento", corpo: `${palavras(125)}. Faz sentido?` }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-10T12:00:00Z",
    ...over,
  };
}

const DOSSIE: Dossie = {
  contactId: "c1",
  primeiroNome: "Marina",
  cargo: "Gerente",
  empresa: "Aurora Exemplo",
  fatos: [
    {
      id: "sobre",
      fonte: "custom.summary",
      texto: "Lidera a operação de três armazéns e centralizou o recebimento da carga.",
    },
    {
      id: "empresa",
      fonte: "company.descricao",
      texto: "Transportadora regional com armazéns próprios no interior paulista.",
    },
  ],
  colegas: [],
  hash: "h",
};

describe("regrasEfetivas", () => {
  it("sem ajuste gravado é idêntico ao padrão de REGRAS_CARTA", () => {
    const r = regrasEfetivas(undefined);
    expect(r).toEqual(regrasEfetivas({ valores: {} }));
    expect(r.palavras).toEqual(REGRAS_CARTA.palavras);
    expect(r.corteCritica).toBe(7);
    expect(Object.values(r.pesosRubrica).every((p) => p === 1)).toBe(true);
    expect(r.mesesNoticia).toBe(12);
    expect(r.envio).toEqual({ dias: [1, 2, 3, 4, 5] });
    expect(r.tom).toBeUndefined();
    expect(r.ajustado).toBe(false);
    expect(r).toEqual({ ...REGRAS_PADRAO, palavras: r.palavras });
  });

  it("aplica os ajustes válidos e ignora os fora do limite", () => {
    const r = regrasEfetivas(
      ajustar({ verbo: { t1Max: 110, t1Aviso: 130 }, mira: { corte: 8 }, garimpo: { mesesNoticia: 6 } }),
    );
    expect(r.palavras.t1).toEqual({ min: 80, aviso: 110, max: 110 });
    expect(r.corteCritica).toBe(8);
    expect(r.mesesNoticia).toBe(6);
    expect(r.ajustado).toBe(true);
    const fora = valoresValidos({ verbo: { t1Max: 400, tom: "gritado" }, mork: { teto: 2, dias: [] } });
    expect(fora).toEqual({});
    expect(regrasEfetivas({ valores: { verbo: { t1Max: 400 } } } as AjustesDoTime).palavras.t1.max).toBe(130);
    // Guia v4: aviso salvo no v3 abaixo do mínimo novo (80) não quebra nada: vale o padrão.
    const doV3 = regrasEfetivas({ valores: { verbo: { t1Aviso: 70, t1Max: 120 } } } as AjustesDoTime);
    expect(doV3.palavras.t1).toEqual({ min: 80, aviso: 120, max: 120 });
  });

  it("teto efetivo é o menor entre .env.local e console", () => {
    expect(tetoEfetivo(20, REGRAS_PADRAO)).toBe(20);
    expect(tetoEfetivo(20, regrasEfetivas(ajustar({ mork: { teto: 12 } })))).toBe(12);
    expect(tetoEfetivo(10, regrasEfetivas(ajustar({ mork: { teto: 40 } })))).toBe(10);
  });
});

describe("histórico e desfazer", () => {
  it("grava com antes e depois, recusa valor fora do limite e restaura o padrão", () => {
    const um = aplicarAjuste(undefined, { agente: "verbo", campo: "t1Max", valor: 110, por: "a@x", agora: AGORA });
    expect(um.versao).toBe(1);
    expect(um.historico[0]).toMatchObject({ agente: "verbo", campo: "t1Max", depois: 110, por: "a@x" });
    expect(um.historico[0]).not.toHaveProperty("antes");
    const dois = aplicarAjuste(um, { agente: "verbo", campo: "t1Max", valor: 100, por: "a@x", agora: AGORA });
    expect(dois.historico[1]).toMatchObject({ antes: 110, depois: 100 });
    // Voltar a este valor = aplicar o "antes" da entrada.
    const volta = aplicarAjuste(dois, { agente: "verbo", campo: "t1Max", valor: 110, por: "a@x", agora: AGORA });
    expect(valorAtual(volta, "verbo", "t1Max")).toBe(110);
    const padrao = aplicarAjuste(volta, {
      agente: "verbo",
      campo: "t1Max",
      valor: undefined,
      por: "a@x",
      agora: AGORA,
    });
    expect(valorAtual(padrao, "verbo", "t1Max")).toBeUndefined();
    expect(padrao.valores).toEqual({});
    expect(padrao.historico.at(-1)).toMatchObject({ antes: 110 });
    expect(padrao.historico.at(-1)).not.toHaveProperty("depois");
    // Mesmo valor: nada muda, nem a versão.
    expect(aplicarAjuste(um, { agente: "verbo", campo: "t1Max", valor: 110, por: "b", agora: AGORA })).toBe(um);
    expect(() => aplicarAjuste(um, { agente: "mira", campo: "corte", valor: 12, por: "a", agora: AGORA })).toThrow(
      /limite/,
    );
    expect(() => aplicarAjuste(um, { agente: "mork", campo: "ligar", valor: true, por: "a", agora: AGORA })).toThrow(
      /desconhecido/,
    );
  });

  it("frase do diário com o padrão quando não havia valor", () => {
    expect(fraseDoAjuste("Luigi", "NIX", "verbo", "t1Max", undefined, 110, 120)).toBe(
      "Luigi ajustou NIX: teto do t1 120 → 110",
    );
    expect(fraseDoAjuste("Luigi", "MIRA", "mira", "corte", 8, undefined, 7)).toBe(
      "Luigi ajustou MIRA: nota de corte 8 → 7 (padrão)",
    );
  });
});

describe("revisor com as regras efetivas", () => {
  it("default idêntico; teto menor transforma aviso em reprovação", () => {
    const c = carta();
    const padrao = humanidadeHeuristica(c, DOSSIE);
    expect(humanidadeHeuristica(c, DOSSIE, REGRAS_PADRAO)).toEqual(padrao);
    expect(padrao.avisos.some((a) => a.includes("ideal até 120"))).toBe(true);
    const curto = humanidadeHeuristica(c, DOSSIE, regrasEfetivas(ajustar({ verbo: { t1Max: 110, t1Aviso: 90 } })));
    expect(curto.problemas.some((p) => p.includes("máx. 110"))).toBe(true);
  });

  it("caso desligado citado e forma de pedido desligada reprovam", () => {
    const comCaso = carta({ fatosUsados: ["sobre", "caso: galpão"], atributos: { pedido: "dois-dias" } });
    const padrao = checarFatos(comCaso, DOSSIE);
    expect(padrao.problemas.join(" ")).not.toMatch(/desligad/);
    const regras = regrasEfetivas(ajustar({ verbo: { casosDesligados: ["galpão"], pedidos: ["interesse"] } }));
    const r = checarFatos(comCaso, DOSSIE, { regras });
    expect(r.ok).toBe(false);
    expect(r.problemas.length).toBe(padrao.problemas.length + 2);
    expect(r.problemas.join(" ")).toMatch(/caso "galpão", desligado/);
    expect(r.problemas.join(" ")).toMatch(/pedido "dois-dias"/);
    expect(casoDaReferencia("caso: calculadora-fretes")).toBe("calculadora-fretes");
    expect(casoDaReferencia("case do galpão")).toBe("galpão");
  });
});

describe("prompt, fila e crítica com as regras efetivas", () => {
  const oferta = { anchor: "sistema" as const, titulo: "Sistemas", descricao: "Sistema sob medida." };

  it("prompt padrão idêntico; com ajustes, limites e linhas novas", () => {
    const base = buildCartaPrompt(DOSSIE, oferta, "guia");
    expect(buildCartaPrompt(DOSSIE, oferta, "guia", { regras: REGRAS_PADRAO })).toEqual(base);
    const ajustado = buildCartaPrompt(DOSSIE, oferta, "guia", {
      regras: regrasEfetivas(ajustar({ verbo: { t1Max: 110, tom: "direto", casosDesligados: ["portal-compras"] } })),
    });
    expect(ajustado.system).toContain("passar de 110 reprova");
    expect(ajustado.system).toContain("Tom preferido: direto");
    expect(ajustado.system).toContain("Não cite estes casos (desligados nos ajustes): portal-compras");
    expect(resumoDosLimites()).toBe(resumoDosLimites(REGRAS_CARTA.palavras));
  });

  it("crítica: pesos mudam a média e o corte muda quem precisa de reescrita", () => {
    const rubrica = { gente: 9, especifico: 9, fato: 9, pedido: 5, apagaria: 6, corrido: 8 };
    expect(notaDaRubrica(rubrica)).toBe(7.7);
    expect(notaDaRubrica(rubrica, REGRAS_PADRAO.pesosRubrica)).toBe(7.7);
    expect(notaDaRubrica(rubrica, { pedido: 2, apagaria: 2 })).toBe(7.1);
    const arquivo = { lote: "x", notas: [{ letterId: "L1-carta-teste", rubrica }] };
    expect(lerArquivoDeCritica(arquivo).notas).toHaveLength(1);
    const comCorte8 = lerArquivoDeCritica(arquivo, regrasEfetivas(ajustar({ mira: { corte: 8 } })));
    expect(comCorte8.notas).toHaveLength(0);
    expect(comCorte8.rejeitadas[0]?.erro).toMatch(/abaixo de 8 exige reescrita/);
  });

  it("notícia recente segue os meses do THAO", () => {
    expect(noticiaRecente("2026-03", AGORA)).toBe(true);
    expect(noticiaRecente("2026-03", AGORA, 6)).toBe(false);
  });
});

describe("plano das cartas com os ajustes do MORK", () => {
  function entrada(state: OutboundState, over: Partial<EntradaDoPlano> = {}): EntradaDoPlano {
    const contato: Contact = {
      id: "c1",
      email: "c1@c1-exemplo.com.br",
      nome: "Pessoa",
      empresa: "Empresa c1",
      custom: {},
      importBatchId: "b1",
      verification: "ok",
      status: "active",
      createdAt: "2026-12-01T12:00:00Z",
    };
    return {
      letters: [carta({ status: "aprovada" })],
      contacts: [contato],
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
      ...over,
    };
  }

  it("sem ajuste, o mesmo plano; com ajuste, teto, janelas e dias do console", () => {
    const livre = planejarEnvioDeCartas(entrada({ armed: true }));
    expect(livre.bloqueio).toBeUndefined();
    expect(livre.itens).toHaveLength(1);
    expect(ritmoDoEnvio({ state: { armed: true }, tetoConfigurado: 20 })).toEqual({
      teto: 20,
      janelas: expect.any(Array),
      dias: [1, 2, 3, 4, 5],
    });

    const semTerca = planejarEnvioDeCartas(
      entrada({ armed: true, ajustes: ajustar({ mork: { dias: [1, 3, 4, 5] } }) }),
    );
    expect(semTerca.itens).toEqual([]);
    expect(semTerca.bloqueio).toMatch(/dia sem envio de cartas/);

    const r = ritmoDoEnvio({
      state: {
        armed: true,
        ajustes: ajustar({ mork: { teto: 8, manha: { ligada: false, inicio: 540, fim: 690 } } }),
      },
      tetoConfigurado: 20,
    });
    expect(r.teto).toBe(8);
    expect(r.janelas).toEqual([{ startMin: 14 * 60, endMin: 16 * 60 + 30 }]);
    const soTarde = planejarEnvioDeCartas(
      entrada({ armed: true, ajustes: ajustar({ mork: { manha: { ligada: false, inicio: 540, fim: 690 } } }) }),
    );
    expect(soTarde.itens).toEqual([]);
    expect(soTarde.teto.teto).toBeLessThanOrEqual(20);
  });

  it("gravar UMA janela no console não troca a outra: ela continua vindo do ambiente", () => {
    const doAmbiente = [
      { startMin: 8 * 60, endMin: 10 * 60 },
      { startMin: 15 * 60, endMin: 17 * 60 },
    ];
    const soManha = regrasEfetivas(ajustar({ mork: { manha: { ligada: true, inicio: 540, fim: 660 } } }));
    expect(janelasComAjustes(doAmbiente, soManha.envio)).toEqual([
      { startMin: 540, endMin: 660 },
      { startMin: 15 * 60, endMin: 17 * 60 }, // a tarde do ambiente, e não 14:00 a 16:30 fixos
    ]);
    const manhaDesligada = regrasEfetivas(ajustar({ mork: { manha: { ligada: false, inicio: 540, fim: 660 } } }));
    expect(janelasComAjustes(doAmbiente, manhaDesligada.envio)).toEqual([{ startMin: 15 * 60, endMin: 17 * 60 }]);
    const asDuasDesligadas = regrasEfetivas(
      ajustar({
        mork: { manha: { ligada: false, inicio: 540, fim: 660 }, tarde: { ligada: false, inicio: 840, fim: 960 } },
      }),
    );
    expect(janelasComAjustes(doAmbiente, asDuasDesligadas.envio)).toEqual(doAmbiente);
    expect(janelasComAjustes(doAmbiente, regrasEfetivas(null).envio)).toEqual(doAmbiente);
  });

  it("sexta só de manhã, mesmo com a manhã desligada no console: nada sai à tarde", () => {
    const regras = regrasEfetivas(ajustar({ mork: { manha: { ligada: false, inicio: 540, fim: 690 } } }));
    const janelas = janelasComAjustes(
      [
        { startMin: 9 * 60, endMin: 11 * 60 + 30 },
        { startMin: 14 * 60, endMin: 16 * 60 + 30 },
      ],
      regras.envio,
    );
    expect(janelas).toEqual([{ startMin: 14 * 60, endMin: 16 * 60 + 30 }]);
    expect(janelasDoDia("2026-12-18", janelas)).toEqual([]); // sexta
    expect(janelasDoDia("2026-12-17", janelas)).toEqual(janelas); // quinta
    expect(gatilhosDaSemana(janelas, () => 0.5).filter((g) => g.weekday === 5)).toEqual([]);
  });

  it("o console não aceita manhã que passa de 12:00 nem tarde que começa antes", () => {
    const v = valoresValidos({
      mork: { manha: { ligada: true, inicio: 600, fim: 780 }, tarde: { ligada: true, inicio: 660, fim: 900 } },
    });
    expect(v.mork?.manha).toBeUndefined();
    expect(v.mork?.tarde).toBeUndefined();
    expect(valoresValidos({ mork: { manha: { ligada: true, inicio: 540, fim: 720 } } }).mork?.manha?.fim).toBe(720);
    expect(valoresValidos({ mork: { tarde: { ligada: true, inicio: 720, fim: 900 } } }).mork?.tarde?.inicio).toBe(720);
  });
});

describe("lembrete da TAY", () => {
  const inbox: InboxItem[] = [
    {
      id: "i1",
      contactId: "c1",
      sendId: "s1",
      recebidaEm: "2026-12-14T09:00:00Z",
      assunto: "a",
      texto: "t",
      messageId: "<i1@x>",
      tipo: "resposta",
      revisar: false,
      registradaEm: "2026-12-14T09:00:00Z",
    },
  ];
  const contacts = [{ id: "c1", nome: "Ana Silva", empresa: "Beta" } as Contact];

  it("só com lembrete ligado, só depois do prazo, uma vez por resposta", () => {
    const base = { inbox, tasks: [], contacts, agora: AGORA, hojeKey: "2026-12-15", novoId: () => "t1" };
    expect(lembretesDeClassificacao({ ...base, regras: REGRAS_PADRAO })).toEqual([]);
    const ligado = regrasEfetivas(ajustar({ trato: { lembrete: true, prazoHoras: 24 } }));
    const criadas = lembretesDeClassificacao({ ...base, regras: ligado });
    expect(criadas).toHaveLength(1);
    expect(criadas[0]).toMatchObject({ ref: "classificar:i1", dueDate: "2026-12-15", origin: "regra" });
    expect(criadas[0]?.titulo).toBe("Classificar a resposta de Ana (Beta): passou de 24 h");
    expect(lembretesDeClassificacao({ ...base, tasks: criadas, regras: ligado })).toEqual([]);
    const prazoLongo = regrasEfetivas(ajustar({ trato: { lembrete: true, prazoHoras: 48 } }));
    expect(lembretesDeClassificacao({ ...base, regras: prazoLongo })).toEqual([]);
  });
});

describe("prévias", () => {
  function previa(over: Partial<EntradaDaPrevia> = {}): EntradaDaPrevia {
    return {
      letters: [],
      contacts: [],
      companies: [],
      pesquisas: [],
      inbox: [],
      sends: [],
      state: { armed: true },
      now: AGORA,
      utcOffset: UTC,
      tetoDoEnv: 20,
      janelasDoEnv: [
        { startMin: 540, endMin: 690 },
        { startMin: 840, endMin: 990 },
      ],
      ...over,
    };
  }

  it("NIX: conta quem passa a reprovar pelo tamanho e deixa claro que aprovada não muda", () => {
    const letters = [
      carta({ id: "a", toques: [{ id: "t1", offsetDays: 0, assunto: "x", corpo: palavras(115) }] }),
      carta({ id: "b", toques: [{ id: "t1", offsetDays: 0, assunto: "x", corpo: palavras(90) }] }),
      carta({ id: "c", status: "aprovada", toques: [{ id: "t1", offsetDays: 0, assunto: "x", corpo: palavras(118) }] }),
    ];
    const texto = previaDoAjuste(previa({ letters }), { agente: "verbo", campo: "t1Max", valor: 110 });
    expect(texto).toContain("1 carta da fila reprova");
    expect(texto).toContain("1 carta aprovada ou enviada não muda");
  });

  it("MIRA: com corte 8, conta as que iriam para reescrita", () => {
    const critica = (n: number) => ({
      nota: n,
      rubrica: { gente: n, especifico: n, fato: n, pedido: n, apagaria: n, corrido: n },
      textoHash: "x",
      por: "critico",
      em: "2026-12-14T12:00:00Z",
    });
    const letters = [carta({ id: "a", critica: critica(7.5) }), carta({ id: "b", critica: critica(6) })];
    const texto = previaDoAjuste(previa({ letters }), { agente: "mira", campo: "corte", valor: 8 });
    expect(texto).toContain("2 cartas do lote lote-a iriam para reescrita (agora: 1)");
  });

  it("MORK: mostra hoje e semana; tirar a terça zera o hoje", () => {
    const texto = previaDoAjuste(previa(), { agente: "mork", campo: "dias", valor: [1, 3, 4, 5] });
    expect(texto).toMatch(/^Hoje sairiam até 0; na semana até \d+ \(sem esta mudança: \d+ e \d+\)/);
  });

  it("valor fora do limite não vira prévia", () => {
    expect(() => previaDoAjuste(previa(), { agente: "garimpo", campo: "mesesNoticia", valor: 60 })).toThrow(/limite/);
  });
});
