// @vitest-environment node
import { describe, expect, it } from "vitest";
import { regrasEfetivas, type AjustesDoTime } from "../../src/lib/outbound/ajustes-core";
import {
  aplicarEscolhaRapida,
  compararEscolhas,
  concordancia,
  concordanciaDaRodada,
  relatorioDaComparacaoDeEscolhas,
  relatorioDasEscolhas,
  resumoDasEscolhas,
  validarOperacaoDeEscolha,
} from "../../src/lib/outbound/calibragem-escolhas";
import {
  assuntosAlternativosSchema,
  ideiasSchema,
  montarLetter,
  parseArquivoDeCartas,
  parseCartaResposta,
} from "../../src/lib/outbound/carta";
import { hashDoTexto, lerArquivoDeCritica, notaDaRubrica } from "../../src/lib/outbound/critica";
import { pacoteDeCritica, pacotesDeRedacao } from "../../src/lib/outbound/lote-core";
import { REGRAS_CARTA, REGRAS_V3 } from "../../src/lib/outbound/regras-carta";
import {
  avisosDoGuiaV4,
  caseDiretoNoT1,
  comecaComMaiuscula,
  humanidadeHeuristica,
} from "../../src/lib/outbound/revisor";
import type { Dossie } from "../../src/lib/outbound/dossie";
import type { Letter, LetterIdeia } from "../../src/lib/outbound/types";

/** Guia v4 (GUIA-VOZ-V4.md, 2026-12-11), provisório até a calibragem final. Dados INVENTADOS. */

const IDEIAS: LetterIdeia[] = [
  {
    oQue: "um aplicativo em que cada cliente vê o estoque dele e pede a entrega pelo celular",
    paraQuem: "os clientes do centro de distribuição",
    porQueAgora: "o centro novo dobra os clientes atendidos",
    caramba: 8,
    escolhida: true,
  },
  {
    oQue: "um painel dos pedidos atrasados",
    paraQuem: "a expedição",
    porQueAgora: "mais volume",
    caramba: 5,
    escolhida: false,
  },
  {
    oQue: "um agente que responde onde está a entrega",
    paraQuem: "o atendimento",
    porQueAgora: "mais perguntas",
    caramba: 6,
    escolhida: false,
  },
];

const ASSUNTOS = ["Bate-papo com Luigi Choffe", "Uma ideia para os clientes da Exemplo", "O CD de Extrema"];

const CORPO_V4 =
  "Oi Marina, tudo bem?\n\nVi a notícia de que a Exemplo abriu o centro de distribuição de Extrema. Imagino o tamanho desse passo para vocês.\n\nTive uma ideia: um aplicativo da própria Exemplo em que cada cliente vê o estoque dele em tempo real e pede a entrega pelo celular. Com mais um CD, é comum o cliente querer acompanhar tudo de perto, e um aplicativo assim ainda pode virar uma fonte de receita, porque o cliente paga pelo acesso.\n\nSou o Luigi, cofundador da Dreamy, uma software house de São Paulo, e esse é o tipo de coisa que a gente constrói.\n\nSe fizer sentido para você, vamos marcar um bate-papo?";

const DOSSIE: Dossie = {
  contactId: "c-marina",
  primeiroNome: "Marina",
  cargo: "Diretora de operações",
  empresa: "Exemplo",
  colegas: [],
  hash: "h",
  fatos: [
    {
      id: "noticia-1",
      fonte: "pesquisa.noticia",
      texto: "A Exemplo abriu um centro de distribuição em Extrema neste ano.",
      recente: true,
    },
  ],
};

/** Humanidade com o dossiê que sustenta a notícia citada. */
const humanidade = (l: Letter) => humanidadeHeuristica(l, DOSSIE);

function carta(over: Partial<Letter> = {}): Letter {
  return {
    id: "l-v4-0001",
    lote: "calibragem-04",
    contactId: "c-marina",
    estrategia: "S4",
    motivo: "O CD novo e a ideia do aplicativo.",
    fatosUsados: ["noticia-1"],
    toques: [{ id: "t1", offsetDays: 0, assunto: ASSUNTOS[1] as string, corpo: CORPO_V4 }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-11T12:00:00Z",
    ideias: IDEIAS,
    assuntosAlternativos: [...ASSUNTOS],
    ...over,
  };
}

describe("REGRAS da carta no guia v4", () => {
  it("apontam para o GUIA-VOZ-V4.md, aceitam S4 e o nome antigo continua valendo", () => {
    expect(REGRAS_CARTA.guiaDeVoz).toBe("src/content/outbound/GUIA-VOZ-V4.md");
    expect(REGRAS_CARTA.estrategias).toContain("S4");
    expect(REGRAS_V3).toBe(REGRAS_CARTA);
    expect(REGRAS_CARTA.palavras).toMatchObject({
      t1: { min: 80, aviso: 120, max: 130 },
      t2: { max: 60 },
      t3: { max: 100 },
      t4: { min: 12, max: 45 },
    });
  });

  it('"tive uma ideia" e "me veio uma ideia" saem da lista de anúncio; "numa tela só" fica', () => {
    expect(REGRAS_CARTA.frasesDeAnuncio).not.toContain("tive uma ideia");
    expect(REGRAS_CARTA.frasesDeAnuncio).not.toContain("me veio uma ideia");
    expect(REGRAS_CARTA.frasesDeAnuncio).not.toContain("me veio à cabeça");
    for (const f of ["numa tela só", "tela única", "receita nova para a marca"]) {
      expect(REGRAS_CARTA.frasesDeAnuncio).toContain(f);
    }
  });

  it("t1 do guia v4 passa limpo: estrutura nova, sem case direto, assunto com maiúscula", () => {
    const r = humanidade(carta());
    expect(r.problemas).toEqual([]);
    expect(r.avisos).toEqual([]);
    expect(r.nota).toBe(10);
  });
});

describe("campos novos: ideias e assuntosAlternativos", () => {
  it("ideias: de 1 a 3 e exatamente uma escolhida", () => {
    expect(ideiasSchema.safeParse(IDEIAS).success).toBe(true);
    expect(ideiasSchema.safeParse([IDEIAS[0]]).success).toBe(true);
    expect(ideiasSchema.safeParse([]).success).toBe(false);
    expect(ideiasSchema.safeParse([...IDEIAS, IDEIAS[1]]).success).toBe(false);
    expect(ideiasSchema.safeParse(IDEIAS.map((i) => ({ ...i, escolhida: false }))).success).toBe(false);
    expect(ideiasSchema.safeParse(IDEIAS.map((i) => ({ ...i, escolhida: true }))).success).toBe(false);
    expect(ideiasSchema.safeParse([{ ...IDEIAS[0], caramba: 11 }]).success).toBe(false);
  });

  it("assuntosAlternativos: exatamente 3 textos", () => {
    expect(assuntosAlternativosSchema.safeParse(ASSUNTOS).success).toBe(true);
    expect(assuntosAlternativosSchema.safeParse(ASSUNTOS.slice(0, 2)).success).toBe(false);
    expect(assuntosAlternativosSchema.safeParse([...ASSUNTOS, "Outro"]).success).toBe(false);
  });

  it("o importador aceita os campos (opcionais), recusa formato errado e a carta guarda", () => {
    const base = {
      contactId: "c-marina",
      estrategia: "S4",
      motivo: "m",
      fatosUsados: ["noticia-1"],
      toques: [{ id: "t1", offsetDays: 0, assunto: "Assunto", corpo: CORPO_V4 }],
    };
    const lido = parseArquivoDeCartas({
      lote: "calibragem-04",
      cartas: [
        { ...base, ideias: IDEIAS, assuntosAlternativos: ASSUNTOS },
        { ...base, contactId: "c-2" },
        { ...base, contactId: "c-3", ideias: IDEIAS.map((i) => ({ ...i, escolhida: false })) },
      ],
    });
    expect(lido.cartas).toHaveLength(2);
    expect(lido.rejeitadas[0]?.erro).toMatch(/exatamente uma ideia/);
    const letter = montarLetter(lido.cartas[0]!.conteudo, {
      lote: "calibragem-04",
      contactId: "c-marina",
      dossieHash: "h",
      model: "sessao",
    });
    expect(letter.ideias).toEqual(IDEIAS);
    expect(letter.assuntosAlternativos).toEqual(ASSUNTOS);
    const semCampos = montarLetter(lido.cartas[1]!.conteudo, {
      lote: "calibragem-04",
      contactId: "c-2",
      dossieHash: "h",
      model: "sessao",
    });
    expect(semCampos).not.toHaveProperty("ideias");
    expect(semCampos).not.toHaveProperty("assuntosAlternativos");
  });

  it("não entram no hash do texto (crítica e aprovação)", () => {
    expect(hashDoTexto(carta())).toBe(hashDoTexto(carta({ ideias: undefined, assuntosAlternativos: undefined })));
  });

  it("a resposta da API com listas vazias equivale a sem os campos", () => {
    const conteudo = parseCartaResposta(
      JSON.stringify({
        semGancho: false,
        estrategia: "S4",
        motivo: "m",
        fatosUsados: ["sobre"],
        toques: [{ id: "t1", offsetDays: 0, assunto: "Assunto", corpo: "Oi" }],
        linkedin: "x",
        ideias: [],
        assuntosAlternativos: [],
      }),
    );
    expect(conteudo.ideias).toBeUndefined();
    expect(conteudo.assuntosAlternativos).toBeUndefined();
  });
});

describe("revisor do guia v4", () => {
  it("assunto começa com maiúscula; minúscula no t1 ou na alternativa avisa", () => {
    expect(comecaComMaiuscula("Uma ideia")).toBe(true);
    expect(comecaComMaiuscula('"Ótima" fase')).toBe(true);
    expect(comecaComMaiuscula("12 lojas novas")).toBe(true);
    expect(comecaComMaiuscula("uma ideia")).toBe(false);
    const r = avisosDoGuiaV4(
      carta({
        toques: [{ id: "t1", offsetDays: 0, assunto: "o cd de extrema", corpo: CORPO_V4 }],
        assuntosAlternativos: ["Bate-papo", "uma ideia", "O CD"],
      }),
    );
    expect(r.some((a) => a.startsWith("t1: assunto começa com minúscula"))).toBe(true);
    expect(r.some((a) => a.startsWith("assunto alternativo 2 começa com minúscula"))).toBe(true);
  });

  it.each([
    "Para um operador de galpão, construímos um sistema de conferência.",
    "Para uma rede de clínicas, estamos desenhando um aplicativo.",
    "Fiz para um cliente parecido um sistema de conferência.",
    "Construí para uma transportadora um portal de rastreio.",
  ])('case direto no t1 tira nota leve e aparece no achado: "%s"', (frase) => {
    const corpo = CORPO_V4.replace("Se fizer sentido", `${frase} Se fizer sentido`);
    expect(caseDiretoNoT1(corpo)).toBeDefined();
    const r = humanidade(carta({ toques: [{ id: "t1", offsetDays: 0, assunto: "Uma ideia", corpo }] }));
    expect(r.nota).toBe(10 - REGRAS_CARTA.peso.caseDireto);
    expect(r.problemas[0]).toContain("case direto no t1 (o Luigi pediu o caso só no t3, de forma humana)");
    expect(r.avisos.some((a) => a.includes("case direto no t1"))).toBe(true);
  });

  it("prova humana do guia não é case direto; caso no t3 também não é cobrado", () => {
    const humana = CORPO_V4.replace(
      "Se fizer sentido",
      "Já fizemos algo parecido para um cliente com uma oportunidade bem próxima. Se fizer sentido",
    );
    expect(caseDiretoNoT1(humana)).toBeUndefined();
    const t3 = humanidadeHeuristica(
      carta({
        toques: [
          { id: "t1", offsetDays: 0, assunto: "Uma ideia", corpo: CORPO_V4 },
          {
            id: "t3",
            offsetDays: 5,
            assunto: "Re: Uma ideia",
            corpo:
              "Marina, um cliente nosso de trade marketing passou por algo parecido quando abriu a segunda operação. Para um cliente assim, construímos um portal simples, e o time parou de responder a mesma pergunta o dia inteiro. Faz sentido conversar?",
          },
        ],
      }),
    );
    expect(t3.problemas.join(" ")).not.toMatch(/case direto/);
  });

  it.each([
    ["debênture", "a emissão de debêntures"],
    ["FP&A", "o time de FP&A"],
    ["M&A", "a área de M&A"],
    ["pricing", "o pricing de cada locação"],
    ["property management", "o property management"],
    ["white label", "um app white label"],
    ["microsserviço", "os microsserviços"],
  ])("jargão do guia v4 avisa: %s", (termo, trecho) => {
    const corpo = CORPO_V4.replace("Se fizer sentido", `Penso também em ${trecho}. Se fizer sentido`);
    const r = humanidade(carta({ toques: [{ id: "t1", offsetDays: 0, assunto: "Uma ideia", corpo }] }));
    expect(r.problemas).toEqual([]);
    expect(r.avisos).toContain(`t1: termo técnico "${termo}"`);
  });

  it("carta S4 sem ideias, sem escolhida ou com caramba abaixo de 7 avisa; outras estratégias não são cobradas", () => {
    expect(avisosDoGuiaV4(carta({ ideias: undefined }))).toEqual([
      'ideia: carta S4 sem as ideias candidatas (campo "ideias")',
    ]);
    expect(avisosDoGuiaV4(carta({ ideias: IDEIAS.map((i) => ({ ...i, escolhida: false })) }))).toEqual([
      "ideia: nenhuma das ideias está marcada como escolhida",
    ]);
    const fraca = IDEIAS.map((i, k) => ({ ...i, caramba: k === 0 ? 6 : i.caramba }));
    expect(avisosDoGuiaV4(carta({ ideias: fraca }))[0]).toMatch(/fator "caramba" 6 \(mínimo 7\)/);
    expect(avisosDoGuiaV4(carta())).toEqual([]);
    expect(avisosDoGuiaV4(carta({ estrategia: "S1", ideias: undefined }))).toEqual([]);
  });

  it("ajuste salvo no v3 continua lido: aviso abaixo do mínimo novo vira o padrão", () => {
    const r = regrasEfetivas({ valores: { verbo: { t1Max: 125, t1Aviso: 70 } } } as AjustesDoTime);
    expect(r.palavras.t1).toEqual({ min: 80, aviso: 120, max: 125 });
    const ok = regrasEfetivas({ valores: { verbo: { t1Aviso: 100 } } } as AjustesDoTime);
    expect(ok.palavras.t1).toEqual({ min: 80, aviso: 100, max: 130 });
  });
});

describe("MIRA: item ideia na rubrica", () => {
  const BASE = { gente: 8, especifico: 8, fato: 9, pedido: 8, apagaria: 7, corrido: 8 };

  it("o item entra com peso ajustável; crítica antiga sem ele continua lida", () => {
    expect(notaDaRubrica(BASE)).toBe(8);
    expect(notaDaRubrica({ ...BASE, ideia: 4 })).toBe(7.4);
    expect(notaDaRubrica({ ...BASE, ideia: 4 }, { ideia: 2 })).toBe(7);
    const pesos = regrasEfetivas({ valores: { mira: { pesos: { ideia: 1.5 } } } } as AjustesDoTime).pesosRubrica;
    expect(pesos.ideia).toBe(1.5);
  });

  it("arquivo da MIRA com e sem o item ideia: os dois valem", () => {
    const lido = lerArquivoDeCritica({
      lote: "calibragem-04",
      notas: [
        { letterId: "l-v4-0001", rubrica: { ...BASE, ideia: 9 } },
        { letterId: "l-v4-0002", rubrica: BASE },
        { letterId: "l-v4-0003", rubrica: { ...BASE, ideia: 12 } },
      ],
    });
    expect(lido.notas.map((n) => n.rubrica.ideia)).toEqual([9, undefined]);
    expect(lido.notas[1]?.rubrica).not.toHaveProperty("ideia");
    expect(lido.rejeitadas).toHaveLength(1);
  });

  it("as filas de redação e de crítica falam do v4 (ideias, S4, case direto, item ideia)", () => {
    const estado = {
      lote: "calibragem-04",
      meta: { reescritas: {} },
      leads: [],
    } as unknown as Parameters<typeof pacoteDeCritica>[0];
    const entrada = { contacts: [], companies: [], pesquisas: [] } as unknown as Parameters<typeof pacoteDeCritica>[1];
    const critica = pacoteDeCritica(estado, entrada);
    expect(critica.instrucoes.join("\n")).toMatch(/"corrido", "ideia"/);
    expect(critica.instrucoes.join("\n")).toContain("caramba, que legal");
    expect(critica.rubrica).toHaveProperty("ideia");
    // Sem leads para redigir, nenhum pacote: o texto das instruções é checado em outbound-lote.test.ts.
    expect(pacotesDeRedacao(estado, entrada)).toEqual([]);
  });
});

describe("escolhas rápidas do Calibrador (assunto e ideia)", () => {
  const ctx = (avaliador: string) => ({ avaliador, por: `${avaliador}@exemplo.com`, em: "2026-12-11T13:00:00Z" });

  it("valida a operação vinda da tela", () => {
    expect(validarOperacaoDeEscolha({ letterId: "l1", campo: "assunto", valor: "nenhum" }).valor).toBe("nenhum");
    expect(validarOperacaoDeEscolha({ letterId: "l1", campo: "ideia", valor: null }).valor).toBeNull();
    expect(() => validarOperacaoDeEscolha({ letterId: "l1", campo: "assunto", valor: 3 })).toThrow(/1, 2, 3/);
    expect(() => validarOperacaoDeEscolha({ letterId: "l1", campo: "tom", valor: 1 })).toThrow(/desconhecida/);
    expect(() => validarOperacaoDeEscolha({ letterId: "", campo: "ideia", valor: 1 })).toThrow(/sem carta/);
  });

  it("grava por avaliador, desfaz com null e recusa índice que a carta não tem", () => {
    const um = aplicarEscolhaRapida([carta()], { letterId: "l-v4-0001", campo: "assunto", valor: 2 }, ctx("alicia"));
    const dois = aplicarEscolhaRapida(um.rows, { letterId: "l-v4-0001", campo: "ideia", valor: 1 }, ctx("luigi"));
    expect(dois.letter.escolhasRapidas).toMatchObject({ alicia: { assunto: 2 }, luigi: { ideia: 1 } });
    expect(dois.letter.status).toBe("draft");
    const desfeito = aplicarEscolhaRapida(
      dois.rows,
      { letterId: "l-v4-0001", campo: "assunto", valor: null },
      ctx("alicia"),
    );
    expect(desfeito.letter.escolhasRapidas).not.toHaveProperty("alicia");
    expect(() =>
      aplicarEscolhaRapida(
        [carta({ ideias: undefined })],
        { letterId: "l-v4-0001", campo: "ideia", valor: 0 },
        ctx("luigi"),
      ),
    ).toThrow(/não tem essa ideia/);
    expect(() =>
      aplicarEscolhaRapida([carta()], { letterId: "sumiu", campo: "ideia", valor: 0 }, ctx("luigi")),
    ).toThrow(/não existe mais/);
  });

  it("aprender conta por estilo (pessoal, curioso, gatilho, na ordem do array) e a ideia igual à do NIX", () => {
    const letters = [
      carta({ id: "a", escolhasRapidas: { luigi: { assunto: 0, ideia: 0, em: "", por: "" } } }),
      carta({ id: "b", escolhasRapidas: { luigi: { assunto: 1, ideia: 2, em: "", por: "" } } }),
      carta({ id: "c", escolhasRapidas: { luigi: { assunto: 1, em: "", por: "" } } }),
      carta({ id: "d", escolhasRapidas: { luigi: { assunto: "nenhum", em: "", por: "" } } }),
      carta({ id: "e" }),
    ];
    const r = resumoDasEscolhas(letters, "luigi");
    expect(r.assuntos).toEqual({ total: 4, porEstilo: { pessoal: 1, curioso: 2, gatilho: 0, nenhum: 1 } });
    expect(r.ideias).toEqual({ total: 2, igualAoNix: 1, outra: 1 });
    const texto = relatorioDasEscolhas(r);
    expect(texto).toContain("pessoal 1, curioso 2, gatilho 0, nenhum 1");
    expect(texto).toContain("a mesma do NIX em 1 (50%)");
    expect(relatorioDasEscolhas(resumoDasEscolhas(letters, "alicia"))).toBe("");
  });

  it("--comparar: mesma escolha de assunto e de ideia entre os dois", () => {
    const letters = [
      carta({
        id: "a",
        escolhasRapidas: {
          luigi: { assunto: 1, ideia: 0, em: "", por: "" },
          alicia: { assunto: 1, ideia: 2, em: "", por: "" },
        },
      }),
      carta({
        id: "b",
        escolhasRapidas: {
          luigi: { assunto: 0, em: "", por: "" },
          alicia: { assunto: 2, em: "", por: "" },
        },
      }),
      carta({ id: "c", escolhasRapidas: { luigi: { assunto: 2, em: "", por: "" } } }),
    ];
    const c = compararEscolhas(letters, ["luigi", "alicia"]);
    expect(c.assuntos).toEqual({ comparadas: 2, concordam: 1 });
    expect(c.ideias).toEqual({ comparadas: 1, concordam: 0 });
    expect(c.estilos.luigi).toEqual({ pessoal: 1, curioso: 1, gatilho: 0, nenhum: 0 });
    expect(c.estilos.alicia).toEqual({ pessoal: 0, curioso: 1, gatilho: 1, nenhum: 0 });
    const texto = relatorioDaComparacaoDeEscolhas(c, (n) => n.toUpperCase());
    expect(texto).toContain("Mesmo assunto em 1 de 2 cartas (50%)");
    expect(texto).toContain("LUIGI: pessoal 1, curioso 1");
  });

  it("tela final: concordância de veredito e de assunto só onde os dois responderam", () => {
    expect(
      concordancia([
        [1, 1],
        [1, 2],
        [undefined, 1],
      ]),
    ).toEqual({ comparadas: 2, concordam: 1 });
    const r = concordanciaDaRodada([
      { id: "a", meu: { veredito: "enviaria", assunto: 1 }, outro: { veredito: "enviaria", assunto: 1 } },
      { id: "b", meu: { veredito: "nao_enviaria", assunto: 0 }, outro: { veredito: "enviaria" } },
      { id: "c", meu: { veredito: "enviaria" } },
    ]);
    expect(r.vereditos).toEqual({ comparadas: 2, concordam: 1 });
    expect(r.assuntos).toEqual({ comparadas: 1, concordam: 1 });
  });
});
