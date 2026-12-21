// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  alimentarMoradores,
  aplicarEvento,
  BARRAS_INICIAIS,
  barrasDe,
  casaDoSeletor,
  construcoesDoTema,
  construcoesFeitas,
  fazerCarinho,
  fraseDoCarinho,
  gatilhoAtingido,
  humorDe,
  humorDoMundo,
  lerEstado,
  lerMundo,
  MARCADORES_DO_JORNAL,
  MEDIDAS_DO_MUNDO,
  montarJornal,
  moradoresPresentes,
  nomeDoMorador,
  passarCarta,
  proporcaoDoSvg,
  quemCome,
  quemTemFome,
  REGRAS_DAS_BARRAS,
  registrarConstrucoes,
  responderCharada,
  resumoDoMundo,
  TEMA_NEUTRO,
  temaSchema,
  TEMPORADA_VAZIA,
  terrenoDoMundo,
  valoresDaTemporada,
  type EstadoDaTemporada,
  type EventoDaAvaliacao,
  type Tema,
} from "../../src/lib/outbound/temporada";
import { artesUsadas, validarTemaLocal } from "../../src/lib/outbound/temporada/local";

/** Mundo e seletor de casa das temporadas (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal. */

const CASAS = [
  { id: "azul", nome: "Casa Azul", lema: "Lema azul.", acento: "#2f4a6b", suave: "#e3ebf4" },
  { id: "verde", nome: "Casa Verde", lema: "Lema verde.", acento: "#1f7a4d", suave: "#e6f4ec" },
  { id: "rosa", nome: "Casa Rosa", lema: "Lema rosa.", acento: "#a03f6b", suave: "#f6e3ec" },
];

const BASE = {
  ...TEMA_NEUTRO,
  casas: CASAS,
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
  charadas: {
    rotulo: "Charada",
    acertou: "Acertou.",
    errou: "Quase.",
    itens: [{ id: "cores", depoisDe: 2, pergunta: "Qual?", opcoes: ["Azul", "Verde"], certa: 1 }],
  },
};

const MUNDO = {
  nome: "Vila do Lote",
  vazio: "Ainda é só um terreno.",
  construcoes: [
    { id: "portao", nome: "Portão", arte: "pasta", tamanho: 1, quando: { abertura: true } },
    {
      id: "casinha",
      nome: "Casinha",
      arte: "envelope",
      quando: { cartas: 1 },
      fala: "{construcao} pronta, {nome}: a número {construcoes}.",
    },
    { id: "torre", nome: "Torre", arte: "lapis", tamanho: 4, camada: "fundo", quando: { cartas: 3 } },
    { id: "oficina", nome: "Oficina", arte: "lapis", quando: { evento: "reescreveu" } },
    {
      id: "biblioteca",
      nome: "Biblioteca",
      arte: "lupa",
      tamanho: 3,
      quando: { charada: "cores", resultado: "certa" },
    },
    { id: "praca", nome: "Praça", arte: "estrela", quando: { figurinha: "quatro" }, camada: "frente" },
    { id: "jardim-azul", nome: "Jardim azul", arte: "coracao", casa: "azul", quando: { cartas: 2 } },
    { id: "jardim-verde", nome: "Jardim verde", arte: "coracao", casa: "verde", quando: { cartas: 2 } },
    { id: "farol", nome: "Farol", arte: "estrela", tamanho: 4, quando: { fim: true } },
  ],
  moradores: [
    {
      id: "gato",
      nome: "{bicho1}",
      arte: "coracao",
      arteFeliz: "estrela",
      necessidades: true,
      bichinho: 0,
      falas: ["Miau."],
    },
    { id: "cao", nome: "{bicho2}", arte: "estrela", necessidades: true, bichinho: 1 },
    { id: "passaro", nome: "Pássaro", arte: "traco", tipo: "voa", quando: { cartas: 2 } },
    {
      id: "visita",
      nome: "Visita de {nome}",
      arte: "xicara",
      tipo: "parado",
      necessidades: true,
      quando: { cartas: 1 },
      ate: { cartas: 4 },
    },
  ],
  necessidades: {
    fome: "Fome",
    carinho: "Carinho",
    carinhoFeito: ["{morador} ronronou.", "{morador} quer mais."],
    comFome: "{morador} olha para o pote.",
  },
  marcador: true,
  festa: "{mundo} inteiro comemora: {construcoes} construções.",
};

const TEMA: Tema = temaSchema.parse({ ...BASE, mundo: MUNDO });

const DIA = new Date(2026, 11, 20, 10, 0, 0);
const ctx = (avaliadas: number, extra: Record<string, unknown> = {}) => ({
  avaliadas,
  total: 8,
  nome: "Marina",
  agora: DIA,
  ...extra,
});
const vazio = (extra: Partial<EstadoDaTemporada> = {}): EstadoDaTemporada => ({
  ...lerEstado(TEMPORADA_VAZIA),
  ...extra,
});
const base = (fechadas: number) => ({ fechadas, total: 8 });
const ids = (lista: ReadonlyArray<{ id: string }>) => lista.map((x) => x.id);

describe("gatilhos: um lugar só para o roteiro e para o mundo", () => {
  const e = vazio({ aberturaVista: true, figurinhas: { quatro: 1 }, vezes: { reescreveu: 2 } });
  const b = { cartas: 3, total: 8 };

  it("cada forma olha só o estado e as cartas fechadas", () => {
    expect(gatilhoAtingido({ cartas: 3 }, e, b)).toBe(true);
    expect(gatilhoAtingido({ cartas: 4 }, e, b)).toBe(false);
    expect(gatilhoAtingido({ fim: true }, e, b)).toBe(false);
    expect(gatilhoAtingido({ fim: true }, e, { cartas: 8, total: 8 })).toBe(true);
    expect(gatilhoAtingido({ fim: true }, e, { cartas: 0, total: 0 })).toBe(false);
    expect(gatilhoAtingido({ evento: "reescreveu" }, e, b)).toBe(true);
    expect(gatilhoAtingido({ evento: "reescreveu", vez: 3 }, e, b)).toBe(false);
    expect(gatilhoAtingido({ evento: "assunto" }, e, b)).toBe(false);
    expect(gatilhoAtingido({ figurinha: "quatro" }, e, b)).toBe(true);
    expect(gatilhoAtingido({ figurinha: "outra" }, e, b)).toBe(false);
    expect(gatilhoAtingido({ abertura: true }, e, b)).toBe(true);
    expect(gatilhoAtingido({ abertura: true }, vazio(), b)).toBe(false);
  });

  it("charada: com o resultado pedido, ou com qualquer um", () => {
    const certa = responderCharada(vazio(), "cores", 1, TEMA)!.estado;
    const errada = responderCharada(vazio(), "cores", 0, TEMA)!.estado;
    expect(gatilhoAtingido({ charada: "cores" }, vazio(), b)).toBe(false);
    expect(gatilhoAtingido({ charada: "cores" }, errada, b)).toBe(true);
    expect(gatilhoAtingido({ charada: "cores", resultado: "certa" }, certa, b)).toBe(true);
    expect(gatilhoAtingido({ charada: "cores", resultado: "certa" }, errada, b)).toBe(false);
    expect(gatilhoAtingido({ charada: "cores", resultado: "errada" }, errada, b)).toBe(true);
  });
});

describe("mundo: esquema do tema", () => {
  const com = (mundo: Record<string, unknown>) => temaSchema.safeParse({ ...BASE, mundo: { ...MUNDO, ...mundo } });
  const construcao = (extra: Record<string, unknown>) => ({
    id: "a",
    nome: "A",
    arte: "pasta",
    quando: { cartas: 1 },
    ...extra,
  });
  const morador = (extra: Record<string, unknown>) => ({ id: "m", nome: "M", arte: "coracao", ...extra });

  it("o bloco é opcional; padrões de tamanho, camada, tipo e moradores", () => {
    expect(TEMA_NEUTRO.mundo).toBeUndefined();
    expect(TEMA_NEUTRO.abertura.seletor).toBeUndefined();
    const minimo = temaSchema.parse({ ...TEMA_NEUTRO, mundo: { nome: "Mundo", construcoes: [construcao({})] } }).mundo!;
    expect(minimo.construcoes[0]).toMatchObject({ tamanho: 2, camada: "meio" });
    expect(minimo.moradores).toEqual([]);
    expect(TEMA.mundo?.moradores[0]?.tipo).toBe("anda");
    expect(TEMA.mundo?.moradores[2]?.tipo).toBe("voa");
  });

  it("limites: 1 a 48 construções, até 10 moradores, tamanho de 1 a 4, ids sem repetir", () => {
    expect(com({ construcoes: [] }).success).toBe(false);
    expect(com({ construcoes: Array.from({ length: 49 }, (_, i) => construcao({ id: `c${i}` })) }).success).toBe(false);
    expect(com({ moradores: Array.from({ length: 11 }, (_, i) => morador({ id: `m${i}` })) }).success).toBe(false);
    expect(com({ construcoes: [construcao({ tamanho: 5 })] }).success).toBe(false);
    expect(com({ construcoes: [construcao({ tamanho: 0 })] }).success).toBe(false);
    expect(com({ construcoes: [construcao({ camada: "teto" })] }).success).toBe(false);
    expect(com({ construcoes: [construcao({}), construcao({})] }).success).toBe(false);
    expect(com({ moradores: [morador({}), morador({})] }).success).toBe(false);
    expect(com({ moradores: [morador({ tipo: "nada" })] }).success).toBe(false);
    expect(com({ ceu: { dia: "#fff", tarde: "#ffffff", noite: "#000000" } }).success).toBe(false);
  });

  it("`quando` com dois gatilhos, ou com gatilho que não é do mundo, é erro", () => {
    const erro = (quando: unknown) => com({ construcoes: [construcao({ quando })] });
    const dois = erro({ cartas: 1, fim: true });
    expect(dois.success).toBe(false);
    expect(dois.error?.issues[0]?.path.join(".")).toBe("mundo.construcoes.0.quando");
    expect(dois.error?.issues[0]?.message).toMatch(/exatamente um gatilho/);
    expect(erro({}).success).toBe(false);
    expect(erro({ seguidas: 3, veredito: "enviaria" }).success).toBe(false);
    expect(erro({ volta: true }).success).toBe(false);
    expect(erro({ abertura: false }).success).toBe(false);
    for (const quando of [
      { cartas: 2 },
      { evento: "alimentou", vez: 2 },
      { charada: "cores" },
      { figurinha: "quatro" },
      { abertura: true },
      { fim: true },
    ]) {
      expect(erro(quando).success).toBe(true);
    }
    expect(com({ moradores: [morador({ quando: { cartas: 1 }, ate: { cartas: 2, fim: true } })] }).success).toBe(false);
  });

  it("referência quebrada é erro: casa, charada, figurinha e bichinho", () => {
    const caminho = (r: ReturnType<typeof com>) => r.error?.issues.map((i) => i.path.join("."));
    const casa = com({ construcoes: [construcao({ casa: "roxa" })] });
    expect(casa.success).toBe(false);
    expect(caminho(casa)).toContain("mundo.construcoes.0.casa");
    expect(caminho(com({ construcoes: [construcao({ quando: { charada: "sumiu" } })] }))).toContain(
      "mundo.construcoes.0.quando.charada",
    );
    expect(caminho(com({ construcoes: [construcao({ quando: { figurinha: "sumiu" } })] }))).toContain(
      "mundo.construcoes.0.quando.figurinha",
    );
    expect(caminho(com({ moradores: [morador({ quando: { figurinha: "sumiu" } })] }))).toContain(
      "mundo.moradores.0.quando.figurinha",
    );
    expect(caminho(com({ moradores: [morador({ ate: { charada: "sumiu" } })] }))).toContain(
      "mundo.moradores.0.ate.charada",
    );
    expect(caminho(com({ moradores: [morador({ bichinho: 2 })] }))).toContain("mundo.moradores.0.bichinho");
    expect(com({ moradores: [morador({ bichinho: 1 })] }).success).toBe(true);
    // Sem o bloco de bichinhos, qualquer ligação é quebrada.
    expect(
      temaSchema.safeParse({
        ...TEMA_NEUTRO,
        mundo: { nome: "M", construcoes: [construcao({})], moradores: [morador({ bichinho: 0 })] },
      }).success,
    ).toBe(false);
  });
});

describe("mundo: construções derivadas do estado", () => {
  it("só as da casa dela; nada pronto antes de começar", () => {
    expect(ids(construcoesDoTema(vazio({ casa: "azul" }), TEMA))).not.toContain("jardim-verde");
    expect(ids(construcoesDoTema(vazio({ casa: "verde" }), TEMA))).toContain("jardim-verde");
    expect(construcoesDoTema(vazio(), TEMA)).toHaveLength(7);
    expect(construcoesFeitas(vazio(), base(0), TEMA)).toEqual([]);
    expect(construcoesFeitas(vazio(), base(5), TEMA_NEUTRO)).toEqual([]);
  });

  it("cada gatilho faz a construção dele ficar pronta", () => {
    const e = vazio({ aberturaVista: true, casa: "azul" });
    expect(ids(construcoesFeitas(e, base(0), TEMA))).toEqual(["portao"]);
    expect(ids(construcoesFeitas(e, base(1), TEMA))).toEqual(["portao", "casinha"]);
    expect(ids(construcoesFeitas(e, base(3), TEMA))).toEqual(["portao", "casinha", "torre", "jardim-azul"]);
    expect(ids(construcoesFeitas({ ...e, vezes: { reescreveu: 1 } }, base(0), TEMA))).toEqual(["portao", "oficina"]);
    expect(ids(construcoesFeitas({ ...e, figurinhas: { quatro: 1 } }, base(0), TEMA))).toEqual(["portao", "praca"]);
    const certa = responderCharada(e, "cores", 1, TEMA)!.estado;
    expect(ids(construcoesFeitas(certa, base(0), TEMA))).toEqual(["portao", "biblioteca"]);
    const errada = responderCharada(e, "cores", 0, TEMA)!.estado;
    expect(ids(construcoesFeitas(errada, base(0), TEMA))).toEqual(["portao"]);
    expect(ids(construcoesFeitas(e, base(8), TEMA))).toContain("farol");
  });

  it("o mundo nunca encolhe: vale a maior entre as cartas da tela e as do último Próxima, e o que já foi registrado", () => {
    // Ela desfez uma nota: a tela diz 0 fechadas, mas o último Próxima teve 3.
    const e = vazio({ aberturaVista: true, avancadas: 3 });
    expect(ids(construcoesFeitas(e, base(0), TEMA))).toEqual(["portao", "casinha", "torre"]);
    // Charada pulada e depois respondida errado: a biblioteca registrada continua lá.
    const registrada = vazio({ mundo: { feitas: ["biblioteca"], barras: {} } });
    expect(ids(construcoesFeitas(registrada, base(0), TEMA))).toEqual(["biblioteca"]);
  });

  it("a ordem é a de quando ficou pronta; o registro diz o que é novo, uma vez", () => {
    let e = vazio({ aberturaVista: true });
    const r1 = registrarConstrucoes(e, base(3), TEMA);
    expect(ids(r1.novas)).toEqual(["portao", "casinha", "torre"]);
    e = r1.estado;
    expect(e.mundo.feitas).toEqual(["portao", "casinha", "torre"]);
    expect(registrarConstrucoes(e, base(3), TEMA)).toEqual({ estado: e, novas: [] });
    // A oficina fica pronta DEPOIS da torre, embora venha antes no terreno: no registro ela é a mais nova.
    const r2 = registrarConstrucoes({ ...e, vezes: { reescreveu: 1 } }, base(3), TEMA);
    expect(ids(r2.novas)).toEqual(["oficina"]);
    expect(r2.estado.mundo.feitas).toEqual(["portao", "casinha", "torre", "oficina"]);
    expect(resumoDoMundo(r2.estado, base(3), TEMA)).toEqual({
      feitas: 4,
      total: 7,
      faltam: 3,
      maisNova: "Oficina",
      texto: "Vila do Lote: 4 de 7 construções; a mais nova: Oficina.",
    });
    expect(resumoDoMundo(vazio(), base(0), TEMA).texto).toBe("Vila do Lote: 0 de 7 construções.");
  });

  it("tema novo no meio do lote: o que o estado já garante aparece pronto antes de qualquer registro", () => {
    const antigo = lerEstado({ aberturaVista: true, casa: "verde", figurinhas: { quatro: 1 } });
    expect(antigo.mundo).toEqual({ feitas: [], barras: {} });
    expect(ids(construcoesFeitas(antigo, base(5), TEMA))).toEqual([
      "portao",
      "casinha",
      "torre",
      "praca",
      "jardim-verde",
    ]);
  });
});

describe("mundo: o motor constrói junto da ação", () => {
  const rodar = (passos: Array<[EventoDaAvaliacao, number, Record<string, unknown>?]>, inicio = vazio()) => {
    let estado = inicio;
    const obras: string[][] = [];
    for (const [evento, avaliadas, extra] of passos) {
      const r = aplicarEvento(estado, evento, ctx(avaliadas, extra), TEMA);
      estado = r.estado;
      obras.push((r.construiu ?? []).map((c) => c.id));
    }
    return { estado, obras };
  };

  it("abertura, cartas no Próxima (não no veredito), evento, figurinha do marco e fim", () => {
    const { obras, estado } = rodar([
      [{ tipo: "abriu", casa: "azul" }, 0],
      [{ tipo: "enviaria" }, 1],
      [{ tipo: "avancou" }, 1],
      [{ tipo: "reescreveu" }, 2, { fechadas: 1 }],
      [{ tipo: "avancou" }, 2],
      [{ tipo: "avancou" }, 3],
      [{ tipo: "avancou" }, 4],
      [{ tipo: "avancou" }, 8],
    ]);
    expect(obras).toEqual([["portao"], [], ["casinha"], ["oficina"], ["jardim-azul"], ["torre"], ["praca"], ["farol"]]);
    expect(estado.mundo.feitas).toEqual(["portao", "casinha", "oficina", "jardim-azul", "torre", "praca", "farol"]);
    expect(estado.avancadas).toBe(8);
  });

  it("a fala da construção vem com os marcadores e o anúncio diz o nome", () => {
    const e = rodar([[{ tipo: "abriu" }, 0]]).estado;
    const r = aplicarEvento(e, { tipo: "avancou" }, ctx(1), TEMA);
    expect(r.construiu).toEqual([{ id: "casinha", nome: "Casinha", fala: "Casinha pronta, Marina: a número 2." }]);
    expect(r.anuncio).toContain("Nova construção no mundo: Casinha.");
    // Sem a fala no tema, só o nome.
    expect(aplicarEvento(vazio(), { tipo: "abriu" }, ctx(0), TEMA).construiu).toEqual([
      { id: "portao", nome: "Portão" },
    ]);
  });

  it("charada certa constrói ao fechar; tema sem mundo não registra nada", () => {
    const certa = responderCharada(vazio(), "cores", 1, TEMA)!.estado;
    expect(aplicarEvento(certa, { tipo: "charada", id: "cores" }, ctx(2), TEMA).construiu?.map((c) => c.id)).toEqual([
      "biblioteca",
    ]);
    const semMundo = temaSchema.parse(BASE);
    const r = aplicarEvento(vazio(), { tipo: "avancou" }, ctx(3), semMundo);
    expect(r.construiu).toBeUndefined();
    expect(r.estado.mundo).toEqual({ feitas: [], barras: {} });
    expect(r.estado.avancadas).toBe(0);
  });

  it("os marcadores {construcoes} e {mundo} valem na temporada inteira e no jornal", () => {
    const { estado } = rodar([
      [{ tipo: "abriu" }, 0],
      [{ tipo: "avancou" }, 3],
    ]);
    expect(valoresDaTemporada(estado, TEMA, { nome: "Marina", total: 8 })).toMatchObject({
      construcoes: 3,
      mundo: "Vila do Lote",
    });
    expect(valoresDaTemporada(vazio(), temaSchema.parse(BASE), { nome: "Marina", total: 8 })).toMatchObject({
      construcoes: 0,
      mundo: "",
    });
    expect(MARCADORES_DO_JORNAL).toEqual(expect.arrayContaining(["construcoes", "mundo"]));
    const jornal = temaSchema.parse({
      ...TEMA_NEUTRO,
      jornal: {
        rotuloBotao: "Abrir",
        nome: "Folha",
        edicao: "{data}",
        manchete: "{mundo} fecha o lote com {construcoes} construções",
        materias: [{ chapeu: "A", titulo: "B", texto: "C" }],
      },
    }).jornal!;
    const dados = {
      nome: "Marina",
      data: "hoje",
      total: 8,
      avaliadas: 8,
      enviaria: 5,
      naoEnviaria: 3,
      reescritas: 1,
      figurinhas: 4,
    };
    expect(montarJornal(jornal, { ...dados, construcoes: 7, mundo: "Vila do Lote" }).manchete).toBe(
      "Vila do Lote fecha o lote com 7 construções",
    );
    expect(montarJornal(jornal, dados).manchete).toBe("fecha o lote com 0 construções");
  });
});

describe("mundo: moradores", () => {
  it("chega com o `quando` e vai embora com o `ate`; sem `quando`, mora desde o começo", () => {
    const e = vazio();
    expect(ids(moradoresPresentes(e, base(0), TEMA))).toEqual(["gato", "cao"]);
    expect(ids(moradoresPresentes(e, base(1), TEMA))).toEqual(["gato", "cao", "visita"]);
    expect(ids(moradoresPresentes(e, base(2), TEMA))).toEqual(["gato", "cao", "passaro", "visita"]);
    expect(ids(moradoresPresentes(e, base(4), TEMA))).toEqual(["gato", "cao", "passaro"]);
    expect(moradoresPresentes(e, base(4), TEMA_NEUTRO)).toEqual([]);
  });

  it("o nome aceita o nome de batismo do bichinho e o nome dela", () => {
    const nomes = (estado: EstadoDaTemporada) => {
      const valores = valoresDaTemporada(estado, TEMA, { nome: "Marina", total: 8 });
      return TEMA.mundo!.moradores.map((m) => nomeDoMorador(m, valores));
    };
    expect(nomes(vazio())).toEqual(["o gatinho", "o cachorrinho", "Pássaro", "Visita de Marina"]);
    expect(nomes(vazio({ bichos: ["Mel", "Paçoca"] }))).toEqual(["Mel", "Paçoca", "Pássaro", "Visita de Marina"]);
    expect(nomeDoMorador({ nome: "{bicho3}" }, {})).toBe("");
  });
});

describe("mundo: necessidades (sem castigo)", () => {
  it("todo mundo começa bem; a fome desce por carta e o carinho, bem devagar", () => {
    const e = vazio();
    expect(barrasDe(e, "gato")).toEqual(BARRAS_INICIAIS);
    const depois = passarCarta(e, base(1), TEMA);
    expect(barrasDe(depois, "gato")).toEqual({ fome: 85, carinho: 73 });
    expect(barrasDe(depois, "visita")).toEqual({ fome: 85, carinho: 73 });
    // Quem voa não tem barras; quem ainda não chegou não gasta.
    expect(depois.mundo.barras.passaro).toBeUndefined();
    expect(passarCarta(e, base(0), TEMA).mundo.barras.visita).toBeUndefined();
    let longe = e;
    for (let i = 0; i < 40; i += 1) longe = passarCarta(longe, base(1), TEMA);
    expect(barrasDe(longe, "gato")).toEqual({ fome: 0, carinho: 0 });
  });

  it("a porção alimenta os moradores ligados a um bichinho; sem ninguém ligado, todos", () => {
    const comFome = {
      ...vazio(),
      mundo: { feitas: [], barras: { gato: { fome: 10, carinho: 50 }, visita: { fome: 10, carinho: 50 } } },
    };
    const depois = alimentarMoradores(comFome, base(1), TEMA);
    expect(barrasDe(depois, "gato").fome).toBe(10 + REGRAS_DAS_BARRAS.porcao);
    expect(barrasDe(depois, "cao").fome).toBe(100);
    expect(barrasDe(depois, "visita").fome).toBe(10);
    const semLigacao = temaSchema.parse({
      ...BASE,
      mundo: { ...MUNDO, moradores: MUNDO.moradores.map(({ bichinho: _fora, ...m }) => m) },
    });
    expect(ids(quemCome(moradoresPresentes(vazio(), base(1), semLigacao), semLigacao))).toEqual([
      "gato",
      "cao",
      "visita",
    ]);
    expect(barrasDe(alimentarMoradores(comFome, base(1), semLigacao), "visita").fome).toBe(50);
  });

  it("carinho sobe a barra de quem tem barras, até 100; os outros não mudam", () => {
    let e = fazerCarinho(vazio(), "gato", TEMA);
    const baixo = { ...vazio(), mundo: { feitas: [], barras: { gato: { fome: 50, carinho: 20 } } } };
    expect(barrasDe(fazerCarinho(baixo, "gato", TEMA), "gato")).toEqual({ fome: 50, carinho: 50 });
    expect(barrasDe(e, "gato")).toEqual({ fome: 90, carinho: 100 });
    e = fazerCarinho(e, "gato", TEMA);
    expect(barrasDe(e, "gato").carinho).toBe(100);
    const igual = vazio();
    expect(fazerCarinho(igual, "passaro", TEMA)).toBe(igual);
    expect(fazerCarinho(igual, "nao-existe", TEMA)).toBe(igual);
    const semBloco = temaSchema.parse({ ...BASE, mundo: { ...MUNDO, necessidades: undefined } });
    expect(fazerCarinho(igual, "gato", semBloco)).toBe(igual);
    expect(fraseDoCarinho(TEMA, "Mel", 0)).toBe("Mel ronronou.");
    expect(fraseDoCarinho(TEMA, "Mel", 1)).toBe("Mel quer mais.");
    expect(fraseDoCarinho(TEMA, "Mel", 2)).toBe("Mel ronronou.");
    expect(fraseDoCarinho(semBloco, "Mel", 0)).toBe("");
  });

  it("no motor: o Próxima gasta, servir alimenta e o carinho sobe", () => {
    let e = aplicarEvento(vazio(), { tipo: "avancou" }, ctx(1), TEMA).estado;
    expect(barrasDe(e, "gato")).toEqual({ fome: 85, carinho: 73 });
    // O mesmo Próxima de novo (rever uma carta) não gasta outra vez.
    expect(barrasDe(aplicarEvento(e, { tipo: "avancou" }, ctx(1), TEMA).estado, "gato").fome).toBe(85);
    e = aplicarEvento(e, { tipo: "alimentou" }, ctx(1, { fechadas: 1 }), TEMA).estado;
    expect(barrasDe(e, "gato").fome).toBe(100);
    expect(e.servidas).toBe(1);
    // Bolsa vazia: nada foi servido, ninguém come.
    const vaziaDeNovo = aplicarEvento(e, { tipo: "alimentou" }, ctx(1, { fechadas: 1 }), TEMA).estado;
    expect(vaziaDeNovo.servidas).toBe(1);
    e = aplicarEvento(e, { tipo: "carinho", morador: "cao" }, ctx(1, { fechadas: 1 }), TEMA).estado;
    expect(barrasDe(e, "cao").carinho).toBe(100);
    // Carinho não é evento da avaliação: não entra nas vezes nem traz reação.
    const r = aplicarEvento(e, { tipo: "carinho", morador: "cao" }, ctx(1, { fechadas: 1 }), TEMA);
    expect(r.reacao).toBeUndefined();
    expect(r.estado.vezes).toEqual({ alimentou: 1 });
  });

  it("o humor dá a cor do losango; fome baixa só rende a frase discreta", () => {
    expect(humorDe(undefined)).toBe("alto");
    expect(humorDe({ fome: 80, carinho: 60 })).toBe("alto");
    expect(humorDe({ fome: 40, carinho: 50 })).toBe("medio");
    expect(humorDe({ fome: 10, carinho: 30 })).toBe("baixo");
    const e = {
      ...vazio(),
      mundo: { feitas: [], barras: { gato: { fome: 10, carinho: 10 }, cao: { fome: 30, carinho: 30 } } },
    };
    const presentes = moradoresPresentes(e, base(0), TEMA);
    expect(humorDoMundo(e, presentes, TEMA)).toBe("baixo");
    expect(humorDoMundo(vazio(), presentes, TEMA)).toBe("alto");
    expect(humorDoMundo(e, [], TEMA)).toBe("alto");
    expect(ids(quemTemFome(e, presentes, TEMA))).toEqual(["gato"]);
    expect(quemTemFome(vazio(), presentes, TEMA)).toEqual([]);
  });
});

describe("mundo: terreno e artes", () => {
  it("um lote por construção, da esquerda para a direita, na ordem do tema, sem sobrepor", () => {
    const doTema = construcoesDoTema(vazio({ casa: "azul" }), TEMA);
    const { lotes, comprimento } = terrenoDoMundo(doTema, { torre: 0.5, portao: 2 });
    expect(ids(lotes)).toEqual(ids(doTema));
    for (let i = 1; i < lotes.length; i += 1) {
      const antes = lotes[i - 1]!;
      expect(lotes[i]!.x).toBeCloseTo(antes.x + antes.largura + MEDIDAS_DO_MUNDO.vao, 6);
    }
    expect(lotes[0]).toEqual({ id: "portao", x: MEDIDAS_DO_MUNDO.margem, largura: 2, altura: 1 });
    // "fundo" fica um pouco menor; a largura segue a proporção da arte.
    const torre = lotes.find((l) => l.id === "torre")!;
    expect(torre.altura).toBeCloseTo(4 * MEDIDAS_DO_MUNDO.escalaDoFundo, 6);
    expect(torre.largura).toBeCloseTo(torre.altura * 0.5, 6);
    const ultimo = lotes.at(-1)!;
    expect(comprimento).toBeCloseTo(ultimo.x + ultimo.largura + MEDIDAS_DO_MUNDO.margem, 6);
    expect(terrenoDoMundo([])).toEqual({ lotes: [], comprimento: MEDIDAS_DO_MUNDO.margem * 2 - MEDIDAS_DO_MUNDO.vao });
  });

  it("a proporção da arte vem do viewBox (ou de width e height); sem nada, quadrada", () => {
    expect(proporcaoDoSvg('<svg viewBox="0 0 200 100"><path d="M0 0"/></svg>')).toBe(2);
    expect(proporcaoDoSvg('<svg xmlns="x" viewBox="0,0,60,120">')).toBe(0.5);
    expect(proporcaoDoSvg('<svg width="30" height="60">')).toBe(0.5);
    expect(proporcaoDoSvg("<svg>")).toBe(1);
    expect(proporcaoDoSvg(undefined)).toBe(1);
    expect(proporcaoDoSvg('<svg viewBox="0 0 1000 10">')).toBe(4);
    expect(proporcaoDoSvg('<svg viewBox="0 0 0 10">')).toBe(1);
  });
});

describe("mundo: estado tolerante", () => {
  it("estado antigo sem o campo continua válido; o que vem torto cai", () => {
    expect(lerEstado({ aberturaVista: true }).mundo).toEqual({ feitas: [], barras: {} });
    expect(TEMPORADA_VAZIA.mundo).toEqual({ feitas: [], barras: {} });
    expect(lerMundo("x")).toEqual({ feitas: [], barras: {} });
    expect(
      lerMundo({
        feitas: ["casinha", "casinha", "Com Espaço", 3, "torre"],
        barras: {
          gato: { fome: 250, carinho: -4 },
          cao: { fome: "x" },
          "Com Espaço": { fome: 1, carinho: 1 },
          lista: [1],
        },
        recolhida: "sim",
        veredito: "enviaria",
      }),
    ).toEqual({
      feitas: ["casinha", "torre"],
      barras: { gato: { fome: 100, carinho: 0 }, cao: { fome: 90, carinho: 75 } },
    });
    expect(lerMundo({ recolhida: true }).recolhida).toBe(true);
  });

  it("vai e volta do store igual, sem dado de calibragem", () => {
    let e = aplicarEvento(vazio(), { tipo: "abriu", casa: "azul" }, ctx(0), TEMA).estado;
    e = aplicarEvento(e, { tipo: "avancou" }, ctx(2), TEMA).estado;
    e = aplicarEvento(e, { tipo: "carinho", morador: "gato" }, ctx(2, { fechadas: 2 }), TEMA).estado;
    const volta = lerEstado(JSON.parse(JSON.stringify(e)));
    expect(volta).toEqual(e);
    expect(volta.mundo.feitas).toEqual(["portao", "casinha", "jardim-azul"]);
    expect(JSON.stringify(volta.mundo)).not.toMatch(/"veredito"|"motivos"|"comentario"|"assunto"|"corpo"/);
  });
});

describe("seletor de casa: a contagem dos votos", () => {
  const seletor = (extra: Record<string, unknown> = {}) => ({
    arte: "estrela",
    convite: "Vamos ver onde você fica.",
    perguntas: [
      {
        pergunta: "Um?",
        opcoes: [
          { texto: "A", casa: "azul" },
          { texto: "B", casa: "verde" },
        ],
      },
      {
        pergunta: "Dois?",
        opcoes: [
          { texto: "A", casa: "rosa" },
          { texto: "B", casa: "verde" },
        ],
      },
    ],
    pensando: ["Hum..."],
    veredito: "É a {casa}!",
    aceitar: "Aceito",
    outra: "Escolher outra",
    pular: "Pular",
    ...extra,
  });

  it("a mais votada ganha", () => {
    expect(casaDoSeletor(["verde", "verde", "azul"], {}, CASAS)).toBe("verde");
    expect(casaDoSeletor(["rosa", "azul", "rosa"], { desempate: "azul" }, CASAS)).toBe("rosa");
  });

  it("empate: o `desempate`, se estiver entre as empatadas; senão, a primeira empatada na ordem do tema", () => {
    expect(casaDoSeletor(["verde", "rosa"], { desempate: "rosa" }, CASAS)).toBe("rosa");
    expect(casaDoSeletor(["verde", "rosa"], {}, CASAS)).toBe("verde");
    expect(casaDoSeletor(["verde", "rosa"], { desempate: "azul" }, CASAS)).toBe("verde");
    expect(casaDoSeletor(["azul", "verde", "rosa"], {}, CASAS)).toBe("azul");
  });

  it("sem voto (ou com voto que não é casa do tema), vale o desempate ou a primeira casa", () => {
    expect(casaDoSeletor([], {}, CASAS)).toBe("azul");
    expect(casaDoSeletor([], { desempate: "rosa" }, CASAS)).toBe("rosa");
    expect(casaDoSeletor(["roxa", "roxa", "verde"], {}, CASAS)).toBe("verde");
    expect(casaDoSeletor(["azul"], {}, [])).toBeUndefined();
  });

  it("esquema: precisa de casas; opção e desempate apontam para casa que existe; limites", () => {
    const com = (s: Record<string, unknown>, casas: unknown = CASAS) =>
      temaSchema.safeParse({ ...TEMA_NEUTRO, casas, abertura: { ...TEMA_NEUTRO.abertura, seletor: s } });
    expect(com(seletor()).success).toBe(true);
    const semCasas = com(seletor(), []);
    expect(semCasas.success).toBe(false);
    expect(semCasas.error?.issues[0]?.path.join(".")).toBe("abertura.seletor");
    const opcao = com(
      seletor({
        perguntas: [
          {
            pergunta: "Um?",
            opcoes: [
              { texto: "A", casa: "azul" },
              { texto: "B", casa: "roxa" },
            ],
          },
        ],
      }),
    );
    expect(opcao.success).toBe(false);
    expect(opcao.error?.issues[0]?.path.join(".")).toBe("abertura.seletor.perguntas.0.opcoes.1.casa");
    const desempate = com(seletor({ desempate: "roxa" }));
    expect(desempate.error?.issues[0]?.path.join(".")).toBe("abertura.seletor.desempate");
    expect(com(seletor({ perguntas: [] })).success).toBe(false);
    expect(com(seletor({ perguntas: Array.from({ length: 5 }, () => seletor().perguntas[0]) })).success).toBe(false);
    expect(com(seletor({ perguntas: [{ pergunta: "Um?", opcoes: [{ texto: "A", casa: "azul" }] }] })).success).toBe(
      false,
    );
    expect(com(seletor({ pensando: [] })).success).toBe(false);
    expect(com(seletor({ pular: undefined })).success).toBe(false);
  });
});

describe("validador do tema local: mundo e seletor", () => {
  const pastaCom = (tema: unknown) => {
    const raiz = mkdtempSync(path.join(tmpdir(), "temporada-mundo-"));
    const pasta = path.join(raiz, ".outbound", "temporadas", "marina");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(path.join(pasta, "tema.json"), JSON.stringify(tema));
    return raiz;
  };

  it("carrega; as artes de construções, moradores e do seletor entram nas usadas, e a que falta vira aviso", async () => {
    const tema = {
      ...BASE,
      abertura: {
        ...BASE.abertura,
        seletor: {
          arte: "chapeu-que-nao-existe",
          convite: "Vamos.",
          perguntas: [
            {
              pergunta: "Um?",
              opcoes: [
                { texto: "A", casa: "azul" },
                { texto: "B", casa: "verde" },
              ],
            },
          ],
          pensando: ["Hum..."],
          veredito: "É a {casa}!",
          aceitar: "Aceito",
          outra: "Outra",
          pular: "Pular",
        },
      },
      mundo: MUNDO,
    };
    const v = await validarTemaLocal("marina", pastaCom(tema));
    expect(v.erros).toEqual([]);
    expect(v.ok).toBe(true);
    expect(artesUsadas(v.carregado.tema)).toEqual(
      expect.arrayContaining(["envelope", "traco", "xicara", "chapeu-que-nao-existe"]),
    );
    expect(v.avisos.join("\n")).toMatch(/arte "chapeu-que-nao-existe"/);
  });

  it("referência quebrada recusa o tema, com o caminho do erro", async () => {
    const v = await validarTemaLocal(
      "marina",
      pastaCom({
        ...BASE,
        mundo: {
          ...MUNDO,
          construcoes: [{ id: "a", nome: "A", arte: "pasta", quando: { figurinha: "sumiu" }, casa: "roxa" }],
        },
      }),
    );
    expect(v.ok).toBe(false);
    expect(v.carregado.origem).toBe("neutro");
    expect(v.erros.join("\n")).toMatch(/mundo\.construcoes\.0\.casa: casa "roxa" não existe/);
    expect(v.erros.join("\n")).toMatch(/mundo\.construcoes\.0\.quando\.figurinha: figurinha "sumiu" não existe/);
  });
});
