// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  aplicarEvento,
  cenaDaVez,
  cenaPropria,
  cenasVistas,
  contarAcao,
  diarioDoRoteiro,
  DURACAO,
  duracaoDaLeitura,
  duracaoDe,
  falaDaCena,
  gatilhoDe,
  lerCenas,
  lerEstado,
  lerSequencia,
  lerVezes,
  MARCADORES_DO_JORNAL,
  montarJornal,
  preencherSemSobra,
  pularCharada,
  responderCharada,
  restanteAoChegar,
  TEMA_NEUTRO,
  temaSchema,
  TEMPORADA_VAZIA,
  valoresDaTemporada,
  verCena,
  type EstadoDaTemporada,
  type EventoDaAvaliacao,
  type Tema,
} from "../../src/lib/outbound/temporada";
import { artesUsadas, validarTemaLocal } from "../../src/lib/outbound/temporada/local";

/** Roteiro das temporadas (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal. */

const BASE = {
  ...TEMA_NEUTRO,
  casas: [
    { id: "azul", nome: "Casa Azul", lema: "Lema azul.", acento: "#2f4a6b", suave: "#e3ebf4" },
    { id: "verde", nome: "Casa Verde", lema: "Lema verde.", acento: "#1f7a4d", suave: "#e6f4ec" },
  ],
  figurinhas: [...TEMA_NEUTRO.figurinhas, { id: "quatro", nome: "Quatro", como: "x", arte: "estrela" }],
  marcos: [{ cartas: 4, titulo: "Quatro.", reacao: { efeito: "surge", figurinha: "quatro", falas: ["Marco!"] } }],
  bichinhos: {
    artes: [{ arte: "coracao" }, { arte: "estrela" }],
    botao: "Servir",
    porcao: { singular: "porção", plural: "porções" },
    adotados: "Adotados.",
    rotuloAdotados: "adotados",
    nomes: {
      titulo: "Nomes",
      texto: "x",
      botao: "Batizar",
      depois: "Depois",
      padrao: ["o gatinho", "o cachorrinho"],
      rotulos: ["Gato", "Cão"],
      certificado: { titulo: "C", texto: "{bichos}", semOng: "a ONG", assinatura: "A", botao: "Imprimir" },
    },
  },
  doacao: {
    kgPorAvaliacao: 1,
    kgPorReescrita: 0.5,
    rotuloContador: "de ração",
    comoFunciona: "x",
    fraseFinal: "Vão {kg}.",
    campoOng: { rotulo: "ONG", placeholder: "nome" },
  },
  charadas: {
    rotulo: "Charada",
    acertou: "Acertou.",
    errou: "Quase.",
    itens: [
      { id: "cores", depoisDe: 2, pergunta: "Qual?", opcoes: ["Azul", "Verde"], certa: 1 },
      { id: "numeros", depoisDe: 6, pergunta: "Quanto?", opcoes: ["Um", "Dois"], certa: 0 },
    ],
  },
};

const comRoteiro = (cenas: unknown[], extra: Record<string, unknown> = {}) =>
  temaSchema.parse({ ...BASE, roteiro: { rotuloBotao: "Diário", titulo: "O diário do lote", cenas, ...extra } });

const DIA = new Date(2026, 11, 20, 10, 0, 0);
const ctx = (avaliadas: number, extra: Record<string, unknown> = {}) => ({
  avaliadas,
  total: 8,
  nome: "Marina",
  agora: DIA,
  ...extra,
});
const vazio = (): EstadoDaTemporada => lerEstado(TEMPORADA_VAZIA);

/** Aplica uma sequência de eventos e devolve o estado e as cenas que saíram, na ordem. */
function rodar(
  tema: Tema,
  passos: Array<[EventoDaAvaliacao, number]>,
  inicio: EstadoDaTemporada = vazio(),
): { estado: EstadoDaTemporada; cenas: Array<string | undefined> } {
  let estado = inicio;
  const cenas: Array<string | undefined> = [];
  for (const [evento, avaliadas] of passos) {
    const r = aplicarEvento(estado, evento, ctx(avaliadas), tema);
    estado = r.estado;
    cenas.push(r.cena?.id);
  }
  return { estado, cenas };
}

describe("roteiro: esquema do tema", () => {
  const cena = (extra: Record<string, unknown>) => ({ id: "a", quando: { cartas: 1 }, fala: "Fala.", ...extra });
  const com = (cenas: unknown[]) => temaSchema.safeParse({ ...BASE, roteiro: { titulo: "Diário", cenas } });

  it("o bloco é opcional, o tema neutro não tem roteiro e só `titulo` e `cenas` são obrigatórios", () => {
    expect(TEMA_NEUTRO.roteiro).toBeUndefined();
    expect(com([cena({})]).success).toBe(true);
    expect(temaSchema.safeParse({ ...BASE, roteiro: { cenas: [cena({})] } }).success).toBe(false);
    expect(com([]).success).toBe(false);
    expect(com(Array.from({ length: 49 }, (_, i) => cena({ id: `c${i}` }))).success).toBe(false);
  });

  it("aceita as seis formas de `quando`", () => {
    const formas = [
      { cartas: 3 },
      { evento: "reescreveu" },
      { evento: "alimentou", vez: 2 },
      { seguidas: 3, veredito: "nao_enviaria" },
      { charada: "cores" },
      { charada: "cores", resultado: "pulada" },
      { volta: true },
      { fim: true },
    ];
    const r = com(formas.map((quando, i) => cena({ id: `c${i}`, quando })));
    expect(r.success).toBe(true);
    expect(r.data?.roteiro?.cenas.map((c) => gatilhoDe(c.quando))).toEqual([
      "cartas",
      "evento",
      "evento",
      "seguidas",
      "charada",
      "charada",
      "volta",
      "fim",
    ]);
  });

  it("`quando` com dois gatilhos, sem gatilho ou com valor torto é erro", () => {
    const erro = (quando: unknown) => com([cena({ quando })]);
    const dois = erro({ cartas: 2, fim: true });
    expect(dois.success).toBe(false);
    expect(dois.error?.issues[0]?.path.join(".")).toBe("roteiro.cenas.0.quando");
    expect(dois.error?.issues[0]?.message).toMatch(/exatamente um gatilho/);
    expect(erro({ evento: "enviaria", cartas: 1 }).success).toBe(false);
    expect(erro({}).success).toBe(false);
    expect(erro({ cartas: 0 }).success).toBe(false);
    expect(erro({ evento: "avancou" }).success).toBe(false);
    expect(erro({ evento: "enviaria", vez: 0 }).success).toBe(false);
    expect(erro({ seguidas: 1, veredito: "enviaria" }).success).toBe(false);
    expect(erro({ seguidas: 3 }).success).toBe(false);
    expect(erro({ seguidas: 3, veredito: "talvez" }).success).toBe(false);
    expect(erro({ charada: "cores", resultado: "quase" }).success).toBe(false);
    expect(erro({ volta: false }).success).toBe(false);
    expect(erro({ fim: "sim" }).success).toBe(false);
  });

  it("`casa` e `charada` que não existem, ids repetidos e efeito desconhecido são erro", () => {
    const semCasa = com([cena({ casa: "roxa" })]);
    expect(semCasa.success).toBe(false);
    expect(semCasa.error?.issues[0]?.path.join(".")).toBe("roteiro.cenas.0.casa");
    expect(semCasa.error?.issues[0]?.message).toMatch(/casa "roxa" não existe/);
    expect(com([cena({ casa: "azul" })]).success).toBe(true);

    const semCharada = com([cena({ quando: { charada: "sumiu" } })]);
    expect(semCharada.success).toBe(false);
    expect(semCharada.error?.issues[0]?.path.join(".")).toBe("roteiro.cenas.0.quando.charada");
    // Tema sem o bloco de charadas: qualquer cena de charada é referência quebrada.
    expect(
      temaSchema.safeParse({
        ...BASE,
        charadas: undefined,
        roteiro: { titulo: "D", cenas: [cena({ quando: { charada: "cores" } })] },
      }).success,
    ).toBe(false);

    expect(com([cena({}), cena({ quando: { fim: true } })]).success).toBe(false);
    expect(com([cena({ efeito: "explode" })]).success).toBe(false);
    expect(com([cena({ efeito: "carimbo", arte: "pasta", capitulo: "Capítulo 1" })]).success).toBe(true);
    expect(com([cena({ fala: "x".repeat(241) })]).success).toBe(false);
  });
});

describe("roteiro: cenas de cartas", () => {
  const tema = comRoteiro([
    {
      id: "tres",
      quando: { cartas: 3 },
      capitulo: "Capítulo 1",
      fala: "Três cartas, {nome}. Já são {kg}.",
      arte: "lupa",
    },
    { id: "quatro", quando: { cartas: 4 }, fala: "Quatro de {total}." },
  ]);

  it("sai no Próxima em que a contagem chega, nunca no clique do veredito", () => {
    const noVeredito = aplicarEvento(vazio(), { tipo: "enviaria" }, ctx(3), tema);
    expect(noVeredito.cena).toBeUndefined();
    expect(aplicarEvento(noVeredito.estado, { tipo: "avancou" }, ctx(2), tema).cena).toBeUndefined();
    const r = aplicarEvento(noVeredito.estado, { tipo: "avancou" }, ctx(3, { reescritas: 1 }), tema);
    expect(r.cena).toMatchObject({
      id: "tres",
      capitulo: "Capítulo 1",
      fala: "Três cartas, Marina. Já são 3,5 kg.",
      propria: true,
      reacao: { efeito: "surge", arte: "lupa" },
    });
    // Sem marco, não há outra reação: a cena é a reação do Próxima.
    expect(r.reacao).toBeUndefined();
    expect(r.fala).toBe("");
    expect(r.cena?.anuncio).toBe("Capítulo 1: Três cartas, Marina. Já são 3,5 kg.");
    expect(r.estado.cenas.tres).toEqual({ em: DIA.toISOString(), fala: "Três cartas, Marina. Já são 3,5 kg." });
    expect(r.estado.avancadas).toBe(3);
  });

  it("no mesmo Próxima de um marco, o marco é a reação e a cena vem depois (própria)", () => {
    const antes = rodar(tema, [[{ tipo: "avancou" }, 3]]).estado;
    const r = aplicarEvento(antes, { tipo: "avancou" }, ctx(4), tema);
    expect(r.marco?.cartas).toBe(4);
    expect(r.reacao).toMatchObject({ efeito: "surge", figurinha: "quatro" });
    expect(r.fala).toBe("Marco!");
    expect(r.cena).toMatchObject({ id: "quatro", propria: true, fala: "Quatro de 8." });
    // O anúncio do marco não leva a cena: ela é anunciada quando chegar a vez dela.
    expect(r.anuncio).not.toContain("Quatro de 8.");
  });

  it("uma cena só aparece uma vez", () => {
    const { cenas } = rodar(tema, [
      [{ tipo: "avancou" }, 3],
      [{ tipo: "avancou" }, 3],
      [{ tipo: "avancou" }, 4],
      [{ tipo: "avancou" }, 5],
    ]);
    expect(cenas).toEqual(["tres", undefined, "quatro", undefined]);
  });

  it("a que perdeu a vez não se perde: sai na ação seguinte, uma por ação", () => {
    // Tema novo no meio do lote: no primeiro Próxima as duas já valem.
    const { cenas, estado } = rodar(tema, [
      [{ tipo: "avancou" }, 5],
      [{ tipo: "assunto" }, 5],
      [{ tipo: "enviaria" }, 6],
    ]);
    expect(cenas).toEqual(["tres", "quatro", undefined]);
    expect(Object.keys(estado.cenas)).toEqual(["tres", "quatro"]);
    // Fora do Próxima, a cena atrasada aparece como própria, depois da reação do evento.
    const depois = rodar(tema, [[{ tipo: "avancou" }, 5]]).estado;
    const r = aplicarEvento(depois, { tipo: "assunto" }, ctx(5), tema);
    expect(r.cena).toMatchObject({ id: "quatro", propria: true });
    expect(r.fala).toBe("Assunto escolhido.");
  });
});

describe("roteiro: cenas de evento entram no lugar da fala da reação", () => {
  const tema = comRoteiro([
    {
      id: "primeira-reescrita",
      quando: { evento: "reescreveu" },
      capitulo: "Bastidores",
      fala: "A primeira versão sua.",
    },
    {
      id: "terceiro-nao",
      quando: { evento: "nao_enviaria", vez: 3 },
      fala: "Terceira barrada ({n}).",
      arte: "lupa",
      efeito: "surge",
    },
    { id: "porcao", quando: { evento: "alimentou", vez: 2 }, fala: "Segunda porção para {bichos}." },
  ]);

  it("a fala da cena substitui a fala em rodízio; efeito e arte da reação continuam", () => {
    const r = aplicarEvento(vazio(), { tipo: "reescreveu" }, ctx(1), tema);
    expect(r.cena).toMatchObject({ id: "primeira-reescrita", propria: false, capitulo: "Bastidores" });
    expect(r.cena?.reacao).toBeUndefined();
    expect(r.fala).toBe("A primeira versão sua.");
    expect(r.reacao).toMatchObject({ efeito: "escrita", arte: "lapis" });
    expect(r.anuncio).toContain("Bastidores: A primeira versão sua.");
    // Na segunda reescrita a cena já foi vista: volta a fala em rodízio do tema.
    const de_novo = aplicarEvento(r.estado, { tipo: "reescreveu" }, ctx(2), tema);
    expect(de_novo.cena).toBeUndefined();
    expect(de_novo.fala).toBe("Sua versão foi salva. É o sinal que mais ensina.");
  });

  it("`vez`: só na N-ésima vez do evento; com `arte` e `efeito` próprios, a cena troca os da reação", () => {
    const passos: Array<[EventoDaAvaliacao, number]> = [
      [{ tipo: "nao_enviaria" }, 1],
      [{ tipo: "enviaria" }, 2],
      [{ tipo: "nao_enviaria" }, 3],
    ];
    const antes = rodar(tema, passos);
    expect(antes.cenas).toEqual([undefined, undefined, undefined]);
    expect(antes.estado.vezes).toEqual({ nao_enviaria: 2, enviaria: 1 });
    const r = aplicarEvento(antes.estado, { tipo: "nao_enviaria" }, ctx(4), tema);
    expect(r.cena?.id).toBe("terceiro-nao");
    expect(r.fala).toBe("Terceira barrada (3).");
    expect(r.reacao).toMatchObject({ efeito: "surge", arte: "lupa", texto: "NÃO ENVIARIA" });
  });

  it("evento sem reação no tema: a cena vira a própria reação; bolsa vazia não é evento", () => {
    // Bolsa vazia: nada foi servido, então não conta como `alimentou`.
    const semPorcao = aplicarEvento(vazio(), { tipo: "alimentou" }, ctx(0), tema);
    expect(semPorcao.estado.vezes).toEqual({});
    const { estado, cenas } = rodar(tema, [[{ tipo: "alimentou" }, 3]]);
    expect(cenas).toEqual([undefined]);
    const r = aplicarEvento(estado, { tipo: "alimentou" }, ctx(3), tema);
    expect(r.cena).toMatchObject({
      id: "porcao",
      propria: true,
      fala: "Segunda porção para o gatinho e o cachorrinho.",
      reacao: { efeito: "surge" },
    });
  });
});

describe("roteiro: uma cena por ação, na ordem do tema", () => {
  it("duas casam: vale a primeira do tema; a de evento espera a próxima vez do evento dela", () => {
    const tema = comRoteiro([
      { id: "primeiro-assunto", quando: { evento: "assunto" }, fala: "Primeiro assunto." },
      { id: "qualquer-assunto", quando: { evento: "assunto" }, fala: "Outro assunto." },
      { id: "primeira-ideia", quando: { evento: "ideia" }, fala: "Primeira ideia." },
    ]);
    const { cenas } = rodar(tema, [
      [{ tipo: "assunto" }, 0],
      [{ tipo: "ideia" }, 0],
      [{ tipo: "enviaria" }, 1],
      [{ tipo: "assunto" }, 1],
      [{ tipo: "assunto" }, 2],
    ]);
    expect(cenas).toEqual(["primeiro-assunto", "primeira-ideia", undefined, "qualquer-assunto", undefined]);
  });

  it("cena de cartas atrasada vem antes da de evento quando está antes no tema, e vice-versa", () => {
    const cartasAntes = comRoteiro([
      { id: "uma", quando: { cartas: 1 }, fala: "Uma." },
      { id: "duas", quando: { cartas: 2 }, fala: "Duas." },
      { id: "assunto", quando: { evento: "assunto" }, fala: "Assunto." },
    ]);
    expect(
      rodar(cartasAntes, [
        [{ tipo: "avancou" }, 2],
        [{ tipo: "assunto" }, 2],
        [{ tipo: "assunto" }, 2],
      ]).cenas,
    ).toEqual(["uma", "duas", "assunto"]);
    const eventoAntes = comRoteiro([
      { id: "assunto", quando: { evento: "assunto" }, fala: "Assunto." },
      { id: "uma", quando: { cartas: 1 }, fala: "Uma." },
      { id: "duas", quando: { cartas: 2 }, fala: "Duas." },
    ]);
    expect(
      rodar(eventoAntes, [
        [{ tipo: "avancou" }, 2],
        [{ tipo: "assunto" }, 2],
        [{ tipo: "ideia" }, 2],
      ]).cenas,
    ).toEqual(["uma", "assunto", "duas"]);
  });

  it("`casa`: a cena só vale para quem escolheu aquela casa", () => {
    const tema = comRoteiro([
      { id: "azul", quando: { cartas: 1 }, casa: "azul", fala: "Só para a {casa}." },
      { id: "verde", quando: { cartas: 1 }, casa: "verde", fala: "Só para a {casa}." },
      { id: "todas", quando: { cartas: 1 }, fala: "Para todas." },
    ]);
    const daVerde = rodar(
      tema,
      [
        [{ tipo: "avancou" }, 1],
        [{ tipo: "avancou" }, 2],
        [{ tipo: "avancou" }, 3],
      ],
      {
        ...vazio(),
        casa: "verde",
      },
    );
    expect(daVerde.cenas).toEqual(["verde", "todas", undefined]);
    expect(daVerde.estado.cenas.verde?.fala).toBe("Só para a Casa Verde.");
    expect(
      rodar(tema, [
        [{ tipo: "avancou" }, 1],
        [{ tipo: "avancou" }, 2],
      ]).cenas,
    ).toEqual(["todas", undefined]);
  });

  it("tema sem roteiro: nada é contado nem gravado a mais", () => {
    const sem = temaSchema.parse(BASE);
    const r = aplicarEvento(vazio(), { tipo: "enviaria" }, ctx(1), sem);
    expect(r.cena).toBeUndefined();
    expect(r.estado.vezes).toEqual({});
    expect(r.estado.sequencia).toBeUndefined();
    expect(aplicarEvento(vazio(), { tipo: "avancou" }, ctx(3), sem).estado.avancadas).toBe(0);
  });
});

describe("roteiro: vereditos seguidos", () => {
  const tema = comRoteiro([
    { id: "tres-sim", quando: { seguidas: 3, veredito: "enviaria" }, fala: "{n} seguidas que você enviaria." },
    { id: "dois-nao", quando: { seguidas: 2, veredito: "nao_enviaria" }, fala: "Duas barradas seguidas." },
  ]);
  const sim: EventoDaAvaliacao = { tipo: "enviaria" };
  const nao: EventoDaAvaliacao = { tipo: "nao_enviaria" };

  it("dispara na N-ésima carta seguida com o mesmo veredito, uma vez só", () => {
    const { cenas, estado } = rodar(tema, [
      [sim, 1],
      [sim, 2],
      [sim, 3],
      [sim, 4],
      [sim, 5],
    ]);
    expect(cenas).toEqual([undefined, undefined, "tres-sim", undefined, undefined]);
    expect(estado.cenas["tres-sim"]?.fala).toBe("3 seguidas que você enviaria.");
    expect(estado.sequencia).toMatchObject({ evento: "enviaria", n: 5 });
  });

  it("o veredito contrário quebra a sequência", () => {
    const { cenas, estado } = rodar(tema, [
      [sim, 1],
      [sim, 2],
      [nao, 3],
      [sim, 4],
      [sim, 5],
      [nao, 6],
      [nao, 7],
    ]);
    expect(cenas).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, "dois-nao"]);
    expect(estado.sequencia).toMatchObject({ evento: "nao_enviaria", n: 2 });
  });

  it("trocar o veredito da MESMA carta não soma uma carta: a conta volta para antes dela", () => {
    // Duas "enviaria"; na terceira carta ela marca "não" e troca para "enviaria": são três seguidas.
    const troca = rodar(tema, [
      [sim, 1],
      [sim, 2],
      [nao, 3],
      [{ tipo: "enviaria", troca: true }, 3],
    ]);
    expect(troca.cenas).toEqual([undefined, undefined, undefined, "tres-sim"]);
    expect(troca.estado.sequencia).toEqual({ evento: "enviaria", n: 3, antes: { evento: "enviaria", n: 2 } });
    // Ir e voltar na mesma carta não infla a contagem.
    const vaiEVolta = rodar(tema, [
      [sim, 1],
      [{ tipo: "nao_enviaria", troca: true }, 1],
      [{ tipo: "enviaria", troca: true }, 1],
      [{ tipo: "nao_enviaria", troca: true }, 1],
      [{ tipo: "enviaria", troca: true }, 1],
    ]);
    expect(vaiEVolta.cenas).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(vaiEVolta.estado.sequencia).toEqual({ evento: "enviaria", n: 1 });
  });

  it("perdeu a vez para outra cena: sai na próxima carta em que a sequência ainda vale", () => {
    const disputa = comRoteiro([
      { id: "segunda-vez", quando: { evento: "enviaria", vez: 2 }, fala: "Segunda." },
      { id: "dois-sim", quando: { seguidas: 2, veredito: "enviaria" }, fala: "Duas seguidas." },
    ]);
    expect(
      rodar(disputa, [
        [sim, 1],
        [sim, 2],
        [sim, 3],
      ]).cenas,
    ).toEqual([undefined, "segunda-vez", "dois-sim"]);
    // Se a sequência quebra antes, a cena fica para a próxima sequência.
    expect(
      rodar(disputa, [
        [sim, 1],
        [sim, 2],
        [nao, 3],
        [sim, 4],
        [sim, 5],
      ]).cenas,
    ).toEqual([undefined, "segunda-vez", undefined, undefined, "dois-sim"]);
  });
});

describe("roteiro: cenas de charada", () => {
  const tema = comRoteiro([
    {
      id: "acertou",
      quando: { charada: "cores", resultado: "certa" },
      fala: "Acertou: {charadasCertas} de {charadasTotal}.",
    },
    { id: "errou", quando: { charada: "cores", resultado: "errada" }, fala: "Errou." },
    { id: "pulou", quando: { charada: "cores", resultado: "pulada" }, fala: "Pulou." },
    { id: "qualquer", quando: { charada: "numeros" }, fala: "Fechou a segunda." },
  ]);
  const fechou = (id: string): EventoDaAvaliacao => ({ tipo: "charada", id });

  it("logo depois de fechar aquela charada, com aquele resultado", () => {
    const certa = responderCharada(vazio(), "cores", 1, tema)!.estado;
    const r = aplicarEvento(certa, fechou("cores"), ctx(2), tema);
    expect(r.cena).toMatchObject({ id: "acertou", propria: true, fala: "Acertou: 1 de 2." });
    const errada = responderCharada(vazio(), "cores", 0, tema)!.estado;
    expect(aplicarEvento(errada, fechou("cores"), ctx(2), tema).cena?.id).toBe("errou");
    const pulada = pularCharada(vazio(), "cores", tema);
    expect(aplicarEvento(pulada, fechou("cores"), ctx(2), tema).cena?.id).toBe("pulou");
    // Sem `resultado`, vale qualquer um.
    for (const e of [responderCharada(vazio(), "numeros", 0, tema)!.estado, pularCharada(vazio(), "numeros", tema)]) {
      expect(aplicarEvento(e, fechou("numeros"), ctx(6), tema).cena?.id).toBe("qualquer");
    }
  });

  it("antes de a charada fechar não há cena; pulada e depois respondida ganha a cena do resultado novo", () => {
    expect(aplicarEvento(vazio(), fechou("cores"), ctx(2), tema).cena).toBeUndefined();
    expect(aplicarEvento(vazio(), { tipo: "avancou" }, ctx(2), tema).cena).toBeUndefined();
    const pulada = aplicarEvento(pularCharada(vazio(), "cores", tema), fechou("cores"), ctx(2), tema);
    expect(pulada.cena?.id).toBe("pulou");
    const respondida = responderCharada(pulada.estado, "cores", 1, tema)!.estado;
    expect(aplicarEvento(respondida, fechou("cores"), ctx(8), tema).cena?.id).toBe("acertou");
  });
});

describe("roteiro: a volta", () => {
  const tema = comRoteiro([
    { id: "volta-a", quando: { volta: true }, fala: "De volta, {nome}. Você parou na carta {n} de {total}." },
    { id: "volta-b", quando: { volta: true }, fala: "Outra vez por aqui." },
  ]);
  const voltou: EventoDaAvaliacao = { tipo: "voltou" };
  const em = (dia: number, hora = 10) => new Date(2026, 11, dia, hora, 0, 0);

  it("só com o lote começado e não terminado", () => {
    expect(aplicarEvento(vazio(), voltou, ctx(0), tema).cena).toBeUndefined();
    expect(aplicarEvento(vazio(), voltou, ctx(8), tema).cena).toBeUndefined();
    const r = aplicarEvento(vazio(), voltou, ctx(3), tema);
    expect(r.cena).toMatchObject({
      id: "volta-a",
      propria: true,
      fala: "De volta, Marina. Você parou na carta 4 de 8.",
    });
    // Com a posição que a tela informa (carta aberta com nota): é ela que vale.
    expect(aplicarEvento(vazio(), voltou, ctx(3, { posicao: 3 }), tema).cena?.fala).toContain("carta 3 de 8");
    // Evento que não traz cena não mexe no estado (a tela nem grava).
    const e = vazio();
    expect(aplicarEvento(e, voltou, ctx(0), tema).estado).toBe(e);
  });

  it("no máximo uma vez por dia, alternando entre as cenas de volta", () => {
    const d20 = aplicarEvento(vazio(), voltou, ctx(3, { agora: em(20) }), tema);
    expect(d20.cena?.id).toBe("volta-a");
    // Recarregar no mesmo dia: nada (nem a outra cena de volta).
    expect(aplicarEvento(d20.estado, voltou, ctx(3, { agora: em(20, 23) }), tema).cena).toBeUndefined();
    const d21 = aplicarEvento(d20.estado, voltou, ctx(4, { agora: em(21) }), tema);
    expect(d21.cena?.id).toBe("volta-b");
    // Todas vistas: repete a que foi vista há mais tempo.
    const d22 = aplicarEvento(d21.estado, voltou, ctx(5, { agora: em(22) }), tema);
    expect(d22.cena?.id).toBe("volta-a");
    expect(d22.estado.cenas["volta-a"]).toEqual({
      em: em(20).toISOString(),
      ultima: em(22).toISOString(),
      fala: "De volta, Marina. Você parou na carta 6 de 8.",
    });
    const d23 = aplicarEvento(d22.estado, voltou, ctx(5, { agora: em(23) }), tema);
    expect(d23.cena?.id).toBe("volta-b");
    expect(aplicarEvento(d23.estado, voltou, ctx(5, { agora: em(23, 12) }), tema).cena).toBeUndefined();
  });

  it("a cena de volta só sai na volta, nunca em outra ação", () => {
    expect(
      rodar(tema, [
        [{ tipo: "enviaria" }, 1],
        [{ tipo: "avancou" }, 1],
        [{ tipo: "assunto" }, 1],
      ]).cenas,
    ).toEqual([undefined, undefined, undefined]);
  });
});

describe("roteiro: o fim", () => {
  it("quando todas as cartas têm nota, no último Próxima, junto do presente do fim", () => {
    const tema = comRoteiro(
      [{ id: "fim", quando: { fim: true }, fala: "Fim: {n} de {total}, {figurinhas} figurinhas." }],
      {
        rotuloBotao: undefined,
      },
    );
    expect(aplicarEvento(vazio(), { tipo: "avancou" }, ctx(7), tema).cena).toBeUndefined();
    expect(aplicarEvento(vazio(), { tipo: "enviaria" }, ctx(8), tema).cena).toBeUndefined();
    // Quem chega ao fim já passou pelo marco das 4 cartas.
    const r = aplicarEvento({ ...vazio(), marcos: [4] }, { tipo: "avancou" }, ctx(8), tema);
    expect(r.cena).toMatchObject({ id: "fim", propria: true, fala: "Fim: 8 de 8, 0 figurinhas." });
    expect(aplicarEvento(r.estado, { tipo: "avancou" }, ctx(8), tema).cena).toBeUndefined();
  });

  it("se perdeu a vez para a cena de cartas do mesmo Próxima, sai na ação seguinte", () => {
    const tema = comRoteiro([
      { id: "oito", quando: { cartas: 8 }, fala: "Oito." },
      { id: "fim", quando: { fim: true }, fala: "Fim." },
    ]);
    expect(
      rodar(tema, [
        [{ tipo: "avancou" }, 8],
        [{ tipo: "ong", nome: "ONG de exemplo" }, 8],
      ]).cenas,
    ).toEqual(["oito", "fim"]);
  });
});

describe("roteiro: marcadores", () => {
  it("a fala aceita os marcadores da temporada; sem valor some, nunca a chave crua", () => {
    const tema = comRoteiro([{ id: "a", quando: { cartas: 1 }, fala: "x" }]);
    const estado: EstadoDaTemporada = {
      ...vazio(),
      casa: "azul",
      figurinhas: { enviou: 3, assunto: 1 },
      bichos: ["Mel", ""],
      charadas: { cores: { escolha: 1, certa: true }, numeros: { escolha: 1, certa: false } },
      cenas: { a: { em: DIA.toISOString() } },
    };
    const valores = valoresDaTemporada(estado, tema, { nome: "Marina", total: 8, kg: "3,5 kg" });
    expect(valores).toMatchObject({
      nome: "Marina",
      total: 8,
      casa: "Casa Azul",
      kg: "3,5 kg",
      bichos: "Mel e o cachorrinho",
      bicho1: "Mel",
      charadasCertas: 1,
      charadasTotal: 2,
      figurinhas: 2,
      cenas: 1,
    });
    const fala =
      "{nome} da {casa}: carta {n} de {total}, {kg}, {bichos}, {charadasCertas}/{charadasTotal}, {figurinhas}.";
    expect(falaDaCena({ fala }, { ...valores, n: 4 })).toBe(
      "Marina da Casa Azul: carta 4 de 8, 3,5 kg, Mel e o cachorrinho, 1/2, 2.",
    );
    // Tema mínimo (sem casa, doação, bichinhos nem charadas): número vira 0 e o resto some.
    const minimo = temaSchema.parse({
      ...TEMA_NEUTRO,
      roteiro: { titulo: "D", cenas: [{ id: "a", quando: { cartas: 1 }, fala }] },
    });
    const r = aplicarEvento(
      vazio(),
      { tipo: "avancou" },
      { avaliadas: 1, total: 8, nome: "Marina", agora: DIA },
      minimo,
    );
    expect(r.cena?.fala).toBe("Marina da: carta 1 de 8, 0/0, 0.");
    expect(r.cena?.fala).not.toMatch(/[{}]/);
    expect(preencherSemSobra("Oi {x} , {nome} ({y}).", { nome: "Marina" })).toBe("Oi, Marina.");
    expect(preencherSemSobra("Sem marcador:  dois  espaços.", {})).toBe("Sem marcador:  dois  espaços.");
  });

  it("o jornal aceita {charadasCertas}, {charadasTotal} e {cenas}; sem charadas ou roteiro, zero", () => {
    expect(MARCADORES_DO_JORNAL).toEqual(expect.arrayContaining(["charadasCertas", "charadasTotal", "cenas"]));
    const jornal = temaSchema.parse({
      ...TEMA_NEUTRO,
      jornal: {
        rotuloBotao: "Abrir",
        nome: "Folha",
        edicao: "{data}",
        manchete: "{charadasCertas} de {charadasTotal} charadas e {cenas} cenas",
        materias: [{ chapeu: "A", titulo: "B", texto: "C" }],
      },
    }).jornal!;
    const dados = {
      nome: "Marina",
      data: "20 de dezembro de 2026",
      total: 8,
      avaliadas: 8,
      enviaria: 5,
      naoEnviaria: 3,
      reescritas: 1,
      figurinhas: 4,
    };
    expect(montarJornal(jornal, { ...dados, charadasCertas: 3, charadasTotal: 4, cenas: 12 }).manchete).toBe(
      "3 de 4 charadas e 12 cenas",
    );
    expect(montarJornal(jornal, dados).manchete).toBe("0 de 0 charadas e 0 cenas");
  });
});

describe("roteiro: diário (só o que ela já viu)", () => {
  const tema = comRoteiro([
    { id: "c1", quando: { cartas: 1 }, capitulo: "Capítulo 1", fala: "Começo, {nome}.", arte: "lupa" },
    { id: "solta", quando: { evento: "assunto" }, fala: "Sem capítulo próprio." },
    { id: "c2", quando: { cartas: 2 }, capitulo: "Capítulo 2", fala: "Meio: {kg}." },
    { id: "c1b", quando: { evento: "ideia" }, capitulo: "Capítulo 1", fala: "Ainda do primeiro." },
    { id: "segredo", quando: { fim: true }, capitulo: "Epílogo", fala: "O segredo do fim." },
  ]);

  it("vazio antes da primeira cena; cena não vista não aparece", () => {
    expect(diarioDoRoteiro(vazio(), tema)).toEqual([]);
    expect(cenasVistas(vazio(), tema)).toBe(0);
    const { estado } = rodar(tema, [[{ tipo: "avancou" }, 1]]);
    const diario = diarioDoRoteiro(estado, tema);
    expect(diario).toEqual([
      { capitulo: "Capítulo 1", cenas: [{ id: "c1", fala: "Começo, Marina.", arte: "lupa", em: DIA.toISOString() }] },
    ]);
    expect(JSON.stringify(diario)).not.toContain("segredo");
  });

  it("na ordem em que ela viu, por capítulo; cena sem capítulo entra no grupo da anterior", () => {
    let estado = vazio();
    const passos: Array<[EventoDaAvaliacao, number, number]> = [
      [{ tipo: "avancou" }, 1, 10],
      [{ tipo: "assunto" }, 1, 11],
      [{ tipo: "avancou" }, 2, 12],
      [{ tipo: "ideia" }, 2, 13],
    ];
    for (const [evento, avaliadas, hora] of passos) {
      estado = aplicarEvento(estado, evento, ctx(avaliadas, { agora: new Date(2026, 11, 20, hora) }), tema).estado;
    }
    const diario = diarioDoRoteiro(estado, tema);
    expect(diario.map((g) => [g.capitulo, g.cenas.map((c) => c.id)])).toEqual([
      ["Capítulo 1", ["c1", "solta", "c1b"]],
      ["Capítulo 2", ["c2"]],
    ]);
    // A fala é a que apareceu, com os números daquela hora (não os de agora).
    expect(diario[1]?.cenas[0]?.fala).toBe("Meio: 2 kg.");
    expect(cenasVistas(estado, tema)).toBe(4);
  });

  it("cena salva sem a fala (estado antigo) é remontada com os valores de agora", () => {
    const estado = { ...vazio(), cenas: { c2: { em: DIA.toISOString() }, c1: { em: DIA.toISOString() } } };
    const diario = diarioDoRoteiro(estado, tema, { nome: "Marina", kg: "9 kg" });
    expect(diario.map((g) => g.cenas.map((c) => c.fala))).toEqual([["Começo, Marina."], ["Meio: 9 kg."]]);
  });
});

describe("roteiro: estado tolerante", () => {
  it("estado antigo sem os campos continua válido", () => {
    const antigo = lerEstado({ aberturaVista: true, figurinhas: { enviou: 2 }, presentesAbertos: 3 });
    expect(antigo).toMatchObject({ cenas: {}, vezes: {}, avancadas: 0, bilhetesLidos: 0, presentesAbertos: 3 });
    expect(antigo.sequencia).toBeUndefined();
    expect(TEMPORADA_VAZIA).toMatchObject({ cenas: {}, vezes: {}, avancadas: 0, bilhetesLidos: 0 });
  });

  it("lê com defesa: id e data tortos caem, fala é limitada, contagens são cortadas", () => {
    expect(
      lerCenas({
        boa: { em: "2026-12-20T13:00:00.000Z", fala: "  Uma   fala.  ", ultima: "2026-12-21T13:00:00.000Z" },
        "sem-fala": { em: "2026-12-20T13:00:00.000Z", fala: 42, ultima: "ontem" },
        "sem-data": { fala: "x" },
        "data-torta": { em: "não é data" },
        "Com Espaço": { em: "2026-12-20T13:00:00.000Z" },
        lista: ["2026-12-20T13:00:00.000Z"],
        longa: { em: "2026-12-20T13:00:00.000Z", fala: "x".repeat(900) },
      }),
    ).toEqual({
      boa: { em: "2026-12-20T13:00:00.000Z", ultima: "2026-12-21T13:00:00.000Z", fala: "Uma fala." },
      "sem-fala": { em: "2026-12-20T13:00:00.000Z" },
      longa: { em: "2026-12-20T13:00:00.000Z", fala: "x".repeat(400) },
    });
    expect(lerCenas("x")).toEqual({});
    expect(lerVezes({ enviaria: 3, assunto: 0, ideia: -2, reescreveu: 1.5, veredito: 9, alimentou: 99999 })).toEqual({
      enviaria: 3,
      alimentou: 9999,
    });
    expect(lerSequencia({ evento: "enviaria", n: 3, antes: { evento: "nao_enviaria", n: 1 }, carta: "x" })).toEqual({
      evento: "enviaria",
      n: 3,
      antes: { evento: "nao_enviaria", n: 1 },
    });
    expect(lerSequencia({ evento: "talvez", n: 3 })).toBeUndefined();
    expect(lerSequencia({ evento: "enviaria", n: 0 })).toBeUndefined();
    expect(lerSequencia({ evento: "enviaria", n: 2, antes: "x" })).toEqual({ evento: "enviaria", n: 2 });
    const lido = lerEstado({ cenas: [], vezes: "x", sequencia: 3, avancadas: 9999, bilhetesLidos: -1 });
    expect(lido).toMatchObject({ cenas: {}, vezes: {}, avancadas: 500, bilhetesLidos: 0 });
    expect(lido.sequencia).toBeUndefined();
  });

  it("o que o roteiro guarda sobrevive à ida e volta do store, sem dado de calibragem", () => {
    const tema = comRoteiro([
      { id: "c1", quando: { cartas: 1 }, fala: "Uma." },
      { id: "dois", quando: { seguidas: 2, veredito: "enviaria" }, fala: "Duas." },
    ]);
    const { estado } = rodar(tema, [
      [{ tipo: "enviaria" }, 1],
      [{ tipo: "avancou" }, 1],
      [{ tipo: "enviaria" }, 2],
    ]);
    const volta = lerEstado(JSON.parse(JSON.stringify(estado)));
    expect(volta).toEqual(estado);
    expect(Object.keys(volta.cenas)).toEqual(["c1", "dois"]);
    expect(JSON.stringify(volta)).not.toMatch(/"veredito"|"motivos"|"comentario"|"assunto"|"corpo"/);
  });

  it("as peças puras: contar, escolher e ver", () => {
    const tema = comRoteiro([{ id: "c2", quando: { cartas: 2 }, fala: "Duas." }]);
    const e0 = vazio();
    expect(contarAcao(e0, { tipo: "outra" }, 3)).toBe(e0);
    expect(contarAcao(e0, { tipo: "avancou" }, 0)).toBe(e0);
    const e1 = contarAcao(e0, { tipo: "avancou" }, 2);
    expect(e1.avancadas).toBe(2);
    // Desfazer uma nota não faz as cartas avançadas voltarem.
    expect(contarAcao(e1, { tipo: "avancou" }, 1)).toBe(e1);
    const momento = { avaliadas: 2, total: 8, agora: DIA };
    const cena = cenaDaVez(e1, { tipo: "avancou" }, momento, tema);
    expect(cena?.id).toBe("c2");
    expect(cenaPropria(cena!)).toBe(true);
    expect(cenaPropria({ quando: { evento: "assunto" } })).toBe(false);
    expect(cenaPropria({ quando: { seguidas: 2, veredito: "enviaria" } })).toBe(false);
    const visto = verCena(e1, cena!, "Duas.", DIA);
    expect(cenaDaVez(visto, { tipo: "avancou" }, momento, tema)).toBeUndefined();
    expect(cenaDaVez(e1, { tipo: "avancou" }, momento, TEMA_NEUTRO)).toBeUndefined();
  });
});

describe("roteiro: a cena na fila das reações", () => {
  it("fica o tempo de ler a fala (com teto) e cede a vez a qualquer reação que chegar", () => {
    expect(duracaoDaLeitura("Curta.")).toBe(DURACAO.acao);
    expect(duracaoDaLeitura("x".repeat(100))).toBe(1800 + 45 * 100);
    expect(duracaoDaLeitura("x".repeat(240))).toBe(DURACAO.leitura);
    expect(duracaoDe({ prioridade: 2, ms: 6300 })).toBe(6300);
    expect(duracaoDe({ prioridade: 2 })).toBe(DURACAO.acao);
    // Reação comum espera a atual de mesma prioridade; a cena sai (depois do mínimo) para a que chegou.
    expect(restanteAoChegar({ prioridade: 2 }, 0, 3000, { prioridade: 1 })).toBeNull();
    expect(restanteAoChegar({ prioridade: 2, cede: true }, 0, 3000, { prioridade: 1 })).toBe(0);
    expect(restanteAoChegar({ prioridade: 2, cede: true }, 0, 200, { prioridade: 1 })).toBe(DURACAO.minimo - 200);
  });
});

describe("validador do tema local: roteiro", () => {
  const pastaCom = (tema: unknown) => {
    const base = mkdtempSync(path.join(tmpdir(), "temporada-roteiro-"));
    const pasta = path.join(base, ".outbound", "temporadas", "marina");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(path.join(pasta, "tema.json"), JSON.stringify(tema));
    return base;
  };
  const roteiro = (cenas: unknown[]) => ({ ...BASE, roteiro: { titulo: "Diário", cenas } });

  it("tema com roteiro carrega; a arte da cena entra nas artes usadas e a que falta vira aviso", async () => {
    const tema = roteiro([
      { id: "a", quando: { cartas: 1 }, fala: "Uma.", arte: "lupa" },
      { id: "b", quando: { fim: true }, fala: "Fim.", arte: "arte-que-nao-existe" },
    ]);
    const v = await validarTemaLocal("marina", pastaCom(tema));
    expect(v.erros).toEqual([]);
    expect(v.ok).toBe(true);
    expect(artesUsadas(v.carregado.tema)).toEqual(expect.arrayContaining(["lupa", "arte-que-nao-existe"]));
    expect(v.avisos.join("\n")).toMatch(/arte "arte-que-nao-existe"/);
  });

  it("referência quebrada e id repetido recusam o tema, com o caminho do erro", async () => {
    const quebrado = await validarTemaLocal(
      "marina",
      pastaCom(
        roteiro([
          { id: "a", quando: { charada: "sumiu" }, fala: "x" },
          { id: "b", quando: { cartas: 1 }, casa: "roxa", fala: "x" },
        ]),
      ),
    );
    expect(quebrado.ok).toBe(false);
    expect(quebrado.carregado.origem).toBe("neutro");
    const erros = quebrado.erros.join("\n");
    expect(erros).toMatch(/roteiro\.cenas\.0\.quando\.charada: charada "sumiu" não existe/);
    expect(erros).toMatch(/roteiro\.cenas\.1\.casa: casa "roxa" não existe/);

    const repetido = await validarTemaLocal(
      "marina",
      pastaCom(
        roteiro([
          { id: "a", quando: { cartas: 1 }, fala: "x" },
          { id: "a", quando: { fim: true }, fala: "y" },
        ]),
      ),
    );
    expect(repetido.ok).toBe(false);
    expect(repetido.erros.join("\n")).toMatch(/roteiro\.cenas: ids repetidos/);

    const dois = await validarTemaLocal(
      "marina",
      pastaCom(roteiro([{ id: "a", quando: { cartas: 1, fim: true }, fala: "x" }])),
    );
    expect(dois.ok).toBe(false);
    expect(dois.erros.join("\n")).toMatch(/roteiro\.cenas\.0\.quando: quando: exatamente um gatilho/);
  });
});
