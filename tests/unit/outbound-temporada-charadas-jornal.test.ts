// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  aplicarEvento,
  charadaDaVez,
  charadasEmOrdem,
  lerCharadas,
  lerEstado,
  marcadoresDesconhecidos,
  montarJornal,
  placarDasCharadas,
  placarDoJornal,
  preencherJornal,
  pularCharada,
  responderCharada,
  TEMA_NEUTRO,
  temaSchema,
  TEMPORADA_VAZIA,
  valoresDoJornal,
  vereditosDoLote,
  type DadosDoJornal,
  type EstadoDaTemporada,
  type Tema,
} from "../../src/lib/outbound/temporada";
import { artesUsadas, validarTemaLocal } from "../../src/lib/outbound/temporada/local";

/** Charadas e jornal das temporadas (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal. */

const CHARADAS = {
  rotulo: "Charada da vez",
  convite: "Uma pergunta rápida, {nome}.",
  acertou: "Acertou, {nome}.",
  errou: "Quase.",
  arte: "lupa",
  figurinha: "primeira-charada",
  figurinhaTodas: "todas-as-charadas",
  itens: [
    { id: "cores", depoisDe: 4, pergunta: "Qual é a cor?", opcoes: ["Azul", "Verde"], certa: 1 },
    {
      id: "numeros",
      depoisDe: 2,
      pergunta: "Quanto é?",
      opcoes: ["Um", "Dois", "Três"],
      certa: 0,
      comentario: "É um.",
    },
    { id: "letras", depoisDe: 4, pergunta: "Qual letra?", opcoes: ["A", "B", "C", "D"], certa: 3 },
  ],
};

const JORNAL = {
  rotuloBotao: "Abrir a primeira página",
  nome: "Gazeta do Lote",
  lema: "Tudo o que {nome} leu",
  edicao: "Edição única · {data}",
  manchete: "{nome} fecha o lote com {avaliadas} de {total} cartas",
  linhaFina: "Foram {enviaria} aprovadas, {naoEnviaria} barradas e {reescritas} reescritas.",
  materias: [
    { chapeu: "Doação", titulo: "{kg} a caminho de {ong}", texto: "Primeiro parágrafo.\n\nSegundo, com {bichos}." },
    { chapeu: "Álbum", titulo: "{figurinhas} figurinhas coladas", texto: "A {casa} comemora." },
  ],
  notas: ["Nota de {nome}.", "{casa}"],
  expediente: "Feito por {nome}.",
};

const TEMA: Tema = temaSchema.parse({
  ...TEMA_NEUTRO,
  figurinhas: [
    ...TEMA_NEUTRO.figurinhas,
    { id: "quatro", nome: "Quatro", como: "x", arte: "estrela" },
    { id: "primeira-charada", nome: "Primeira charada", como: "x", arte: "lupa" },
    { id: "todas-as-charadas", nome: "Gabaritou", como: "x", arte: "estrela", rara: true },
  ],
  marcos: [{ cartas: 4, titulo: "Quatro.", reacao: { efeito: "surge", figurinha: "quatro", falas: ["Marco!"] } }],
  charadas: CHARADAS,
  jornal: JORNAL,
});

const ctx = (avaliadas: number, total = 16) => ({ avaliadas, total, nome: "Marina" });
const vazio = (): EstadoDaTemporada => lerEstado(TEMPORADA_VAZIA);

describe("charadas: esquema do tema", () => {
  it("o bloco é opcional e o tema neutro não tem charadas nem jornal", () => {
    expect(TEMA_NEUTRO.charadas).toBeUndefined();
    expect(TEMA_NEUTRO.jornal).toBeUndefined();
    expect(TEMA.charadas?.itens).toHaveLength(3);
  });

  it("recusa `certa` fora do intervalo, opções de menos ou de mais e id repetido", () => {
    const com = (itens: unknown[]) => temaSchema.safeParse({ ...TEMA_NEUTRO, charadas: { ...CHARADAS, itens } });
    const base = CHARADAS.itens[0]!;
    const fora = com([{ ...base, certa: 2 }]);
    expect(fora.success).toBe(false);
    expect(fora.error?.issues[0]?.path.join(".")).toBe("charadas.itens.0.certa");
    expect(com([{ ...base, certa: -1 }]).success).toBe(false);
    expect(com([{ ...base, opcoes: ["Só uma"], certa: 0 }]).success).toBe(false);
    expect(com([{ ...base, opcoes: ["1", "2", "3", "4", "5"] }]).success).toBe(false);
    expect(com([base, { ...base, depoisDe: 9 }]).success).toBe(false);
    expect(com([{ ...base, depoisDe: 0 }]).success).toBe(false);
    expect(com([]).success).toBe(false);
    expect(com([base]).success).toBe(true);
  });
});

describe("charadas: fila e ordem", () => {
  it("aparecem pela ordem do `depoisDe`; no empate, a ordem do tema", () => {
    expect(charadasEmOrdem(TEMA).map((c) => c.id)).toEqual(["numeros", "cores", "letras"]);
    expect(charadasEmOrdem(TEMA_NEUTRO)).toEqual([]);
  });

  it("entra na fila quando a contagem chega no `depoisDe`, uma por vez e só uma vez", () => {
    const e = vazio();
    expect(charadaDaVez(e, 1, TEMA)).toBeUndefined();
    expect(charadaDaVez(e, 2, TEMA)?.id).toBe("numeros");
    const respondeu = responderCharada(e, "numeros", 0, TEMA)!.estado;
    expect(charadaDaVez(respondeu, 2, TEMA)).toBeUndefined();
    expect(charadaDaVez(respondeu, 3, TEMA)).toBeUndefined();
    expect(charadaDaVez(respondeu, 4, TEMA)?.id).toBe("cores");
    const pulou = pularCharada(respondeu, "cores", TEMA);
    // Duas no mesmo ponto: a segunda vem na carta seguinte, nunca junto.
    expect(charadaDaVez(pulou, 4, TEMA)?.id).toBe("letras");
    expect(charadaDaVez(pularCharada(pulou, "letras", TEMA), 16, TEMA)).toBeUndefined();
  });

  it("a que ficou para trás vem no próximo avanço (página recarregada, tema novo no meio do lote)", () => {
    expect(charadaDaVez(vazio(), 9, TEMA)?.id).toBe("numeros");
  });

  it("o motor só traz a charada no `avancou`, e o marco do mesmo ponto vem junto (aparece antes)", () => {
    const e = vazio();
    expect(aplicarEvento(e, { tipo: "enviaria" }, ctx(2), TEMA).charada).toBeUndefined();
    expect(aplicarEvento(e, { tipo: "avancou" }, ctx(1), TEMA).charada).toBeUndefined();
    const dois = aplicarEvento(e, { tipo: "avancou" }, ctx(2), TEMA);
    expect(dois.charada).toBe("numeros");
    expect(dois.marco).toBeUndefined();
    const depois = responderCharada(dois.estado, "numeros", 1, TEMA)!.estado;
    const quatro = aplicarEvento(depois, { tipo: "avancou" }, ctx(4), TEMA);
    expect(quatro.marco?.cartas).toBe(4);
    expect(quatro.reacao).toBeDefined();
    expect(quatro.charada).toBe("cores");
    // O evento não marca a charada como vista: isso só acontece ao responder ou pular.
    expect(quatro.estado.charadas).toEqual({ numeros: { escolha: 1, certa: false } });
    expect(aplicarEvento(e, { tipo: "avancou" }, ctx(2), TEMA_NEUTRO).charada).toBeUndefined();
  });
});

describe("charadas: responder, pular e placar", () => {
  it("guarda a escolha, diz se acertou e dá a figurinha do primeiro acerto uma vez", () => {
    const errou = responderCharada(vazio(), "numeros", 2, TEMA)!;
    expect(errou.certa).toBe(false);
    expect(errou.novas).toEqual([]);
    expect(errou.estado.charadas.numeros).toEqual({ escolha: 2, certa: false });
    const acertou = responderCharada(errou.estado, "cores", 1, TEMA)!;
    expect(acertou.certa).toBe(true);
    expect(acertou.novas.map((f) => f.id)).toEqual(["primeira-charada"]);
    const outra = responderCharada(acertou.estado, "letras", 3, TEMA)!;
    expect(outra.certa).toBe(true);
    // Segundo acerto: a figurinha do primeiro não volta; errou uma, então nada de "todas".
    expect(outra.novas).toEqual([]);
    expect(outra.estado.figurinhas).toEqual({ "primeira-charada": 1 });
    expect(placarDasCharadas(outra.estado, TEMA)).toMatchObject({ certas: 2, respondidas: 3, total: 3, faltam: [] });
  });

  it("todas certas: a figurinha de todas chega junto com a última resposta", () => {
    let e = vazio();
    e = responderCharada(e, "numeros", 0, TEMA)!.estado;
    e = responderCharada(e, "cores", 1, TEMA)!.estado;
    const fim = responderCharada(e, "letras", 3, TEMA)!;
    expect(fim.novas.map((f) => f.id)).toEqual(["todas-as-charadas"]);
    expect(fim.estado.figurinhas).toEqual({ "primeira-charada": 1, "todas-as-charadas": 1 });
  });

  it("resposta não muda depois de dada; escolha ou id estranhos não fazem nada", () => {
    const e = responderCharada(vazio(), "numeros", 1, TEMA)!.estado;
    expect(responderCharada(e, "numeros", 0, TEMA)).toBeNull();
    expect(responderCharada(e, "nao-existe", 0, TEMA)).toBeNull();
    expect(responderCharada(e, "cores", 2, TEMA)).toBeNull();
    expect(responderCharada(e, "cores", -1, TEMA)).toBeNull();
    expect(responderCharada(e, "cores", 0.5, TEMA)).toBeNull();
    expect(responderCharada(e, "cores", 0, TEMA_NEUTRO)).toBeNull();
  });

  it("pular conta como vista, não dá figurinha e ainda pode ser respondida na tela final", () => {
    const e = vazio();
    const pulou = pularCharada(e, "numeros", TEMA);
    expect(pulou.charadas.numeros).toEqual({ escolha: null, certa: false });
    expect(pulou.figurinhas).toEqual({});
    expect(pularCharada(pulou, "numeros", TEMA)).toBe(pulou);
    expect(pularCharada(e, "nao-existe", TEMA)).toBe(e);
    const placar = placarDasCharadas(pulou, TEMA);
    expect(placar).toMatchObject({ certas: 0, respondidas: 0, total: 3 });
    expect(placar.faltam.map((c) => c.id)).toEqual(["numeros", "cores", "letras"]);
    const depois = responderCharada(pulou, "numeros", 0, TEMA)!;
    expect(depois.certa).toBe(true);
    expect(depois.novas.map((f) => f.id)).toEqual(["primeira-charada"]);
    // Pular depois de responder não apaga a resposta.
    expect(pularCharada(depois.estado, "numeros", TEMA)).toBe(depois.estado);
  });

  it("nada disso toca em dado de calibragem: só `charadas` e `figurinhas` mudam", () => {
    const antes = vazio();
    const depois = responderCharada(antes, "cores", 1, TEMA)!.estado;
    const { charadas: c1, figurinhas: f1, ...restoAntes } = antes;
    const { charadas: c2, figurinhas: f2, ...restoDepois } = depois;
    expect(restoDepois).toEqual(restoAntes);
    expect([c1, f1]).toEqual([{}, {}]);
    expect(Object.keys(c2)).toEqual(["cores"]);
    expect(Object.keys(f2)).toEqual(["primeira-charada"]);
  });
});

describe("charadas: estado tolerante", () => {
  it("estado antigo sem o campo continua válido", () => {
    const antigo = lerEstado({ aberturaVista: true, figurinhas: { enviou: 2 }, marcos: [4] });
    expect(antigo.charadas).toEqual({});
    expect(antigo.figurinhas).toEqual({ enviou: 2 });
    expect(TEMPORADA_VAZIA.charadas).toEqual({});
  });

  it("lê com defesa: id fora do formato cai, escolha estranha vira pulou, acerto só com escolha", () => {
    expect(
      lerCharadas({
        cores: { escolha: 1, certa: true },
        numeros: { escolha: null, certa: true },
        letras: { escolha: 7, certa: true },
        meia: { escolha: 1.5, certa: false },
        "Com Espaço": { escolha: 0, certa: true },
        solta: "x",
        lista: [1],
        errada: { escolha: 0, certa: "sim" },
      }),
    ).toEqual({
      cores: { escolha: 1, certa: true },
      numeros: { escolha: null, certa: false },
      letras: { escolha: null, certa: false },
      meia: { escolha: null, certa: false },
      errada: { escolha: 0, certa: false },
    });
    expect(lerCharadas(null)).toEqual({});
    expect(lerCharadas([{ escolha: 0, certa: true }])).toEqual({});
    expect(lerEstado({ charadas: "x" }).charadas).toEqual({});
    const ida = lerEstado({ charadas: { cores: { escolha: 1, certa: true } } });
    expect(lerEstado(JSON.parse(JSON.stringify(ida))).charadas).toEqual({ cores: { escolha: 1, certa: true } });
  });
});

const DADOS: DadosDoJornal = {
  nome: "Marina",
  casa: "Casa Azul",
  data: "20 de dezembro de 2026",
  total: 16,
  avaliadas: 16,
  enviaria: 10,
  naoEnviaria: 6,
  reescritas: 3,
  kg: "17,5 kg",
  figurinhas: 7,
  bichos: "Mel e Paçoca",
  ong: "ONG de exemplo",
};

describe("jornal: montagem dos textos", () => {
  it("preenche todos os marcadores com os números reais do lote", () => {
    const j = montarJornal(TEMA.jornal!, DADOS);
    expect(j.nome).toBe("Gazeta do Lote");
    expect(j.lema).toBe("Tudo o que Marina leu");
    expect(j.edicao).toBe("Edição única · 20 de dezembro de 2026");
    expect(j.manchete).toBe("Marina fecha o lote com 16 de 16 cartas");
    expect(j.linhaFina).toBe("Foram 10 aprovadas, 6 barradas e 3 reescritas.");
    expect(j.materias).toEqual([
      {
        chapeu: "Doação",
        titulo: "17,5 kg a caminho de ONG de exemplo",
        paragrafos: ["Primeiro parágrafo.", "Segundo, com Mel e Paçoca."],
      },
      { chapeu: "Álbum", titulo: "7 figurinhas coladas", paragrafos: ["A Casa Azul comemora."] },
    ]);
    expect(j.notas).toEqual(["Nota de Marina.", "Casa Azul"]);
    expect(j.expediente).toBe("Feito por Marina.");
    expect(j.rotuloBotao).toBe("Abrir a primeira página");
    expect(j.botaoImprimir).toBe("Imprimir ou salvar em PDF");
    expect(j.rotuloNotas).toBe("Notas");
  });

  it("marcador sem valor vira vazio ou um padrão sensato, nunca a chave crua", () => {
    const semNada: DadosDoJornal = {
      nome: "Marina",
      data: "",
      total: 16,
      avaliadas: 0,
      enviaria: 0,
      naoEnviaria: 0,
      reescritas: 0,
      figurinhas: 0,
    };
    const j = montarJornal(TEMA.jornal!, semNada);
    const tudo = JSON.stringify(j);
    expect(tudo).not.toMatch(/[{}]\w*\}|\{\w+/);
    expect(j.materias[0]?.titulo).toBe("0 kg a caminho de a ONG escolhida");
    expect(j.materias[0]?.paragrafos[1]).toBe("Segundo, com os bichinhos.");
    // A casa sumiu: o espaço em volta é arrumado e a nota que ficou vazia cai.
    expect(j.materias[1]?.paragrafos).toEqual(["A comemora."]);
    expect(j.notas).toEqual(["Nota de Marina."]);
    expect(j.edicao).toBe("Edição única");
    expect(preencherJornal("Oi {desconhecido} , {nome} ({casa}).", valoresDoJornal(semNada))).toBe("Oi, Marina.");
    expect(preencherJornal("Sem marcador:  dois  espaços.", {})).toBe("Sem marcador:  dois  espaços.");
    expect(preencherJornal("{}", {})).toBe("");
  });

  it("texto de pessoa nunca vira marcador, e número estranho vira zero", () => {
    const v = valoresDoJornal({
      ...DADOS,
      nome: "{kg}",
      ong: "ONG {nome}",
      avaliadas: Number.NaN,
      total: -3,
      enviaria: 2.9,
    });
    expect(v.nome).toBe("kg");
    expect(v.ong).toBe("ONG nome");
    expect(v.avaliadas).toBe("0");
    expect(v.total).toBe("0");
    expect(v.enviaria).toBe("2");
    // O valor que abre a frase ganha maiúscula; o que importa aqui é que um marcador dentro do valor não é trocado de novo.
    expect(preencherJornal("{nome} e {ong}", v)).toBe("Kg e ONG nome");
  });

  it("opcionais do tema: rótulos, faixa de números e campos que podem faltar", () => {
    const minimo = temaSchema.parse({
      ...TEMA_NEUTRO,
      jornal: {
        rotuloBotao: "Abrir",
        nome: "Folha",
        edicao: "{data}",
        manchete: "Fim",
        materias: [{ chapeu: "A", titulo: "B", texto: "C" }],
        rotuloNotas: "Curtas",
        botaoImprimir: "Imprimir",
        placar: false,
      },
    }).jornal!;
    const j = montarJornal(minimo, DADOS);
    expect(j.lema).toBeUndefined();
    expect(j.linhaFina).toBeUndefined();
    expect(j.expediente).toBeUndefined();
    expect(j.notas).toEqual([]);
    expect(j.placar).toEqual([]);
    expect(j.rotuloNotas).toBe("Curtas");
    expect(j.botaoImprimir).toBe("Imprimir");
    expect(montarJornal(TEMA.jornal!, DADOS).placar).toEqual(placarDoJornal(DADOS));
  });

  it("a faixa de números fala só de fatos do lote, no singular e no plural", () => {
    expect(placarDoJornal(DADOS)).toEqual([
      "16 de 16 cartas",
      "10 enviaria",
      "6 não enviaria",
      "3 reescritas",
      "17,5 kg de doação",
      "7 figurinhas",
    ]);
    const { kg: _kg, ...semDoacao } = DADOS;
    expect(placarDoJornal({ ...semDoacao, total: 1, avaliadas: 1, reescritas: 1, figurinhas: 1 })).toEqual([
      "1 de 1 carta",
      "10 enviaria",
      "6 não enviaria",
      "1 reescrita",
      "1 figurinha",
    ]);
  });

  it("recusa jornal sem matéria, com matérias demais ou texto acima do limite", () => {
    const com = (extra: Record<string, unknown>) =>
      temaSchema.safeParse({ ...TEMA_NEUTRO, jornal: { ...JORNAL, ...extra } });
    expect(com({}).success).toBe(true);
    expect(com({ materias: [] }).success).toBe(false);
    expect(com({ materias: Array.from({ length: 7 }, () => JORNAL.materias[0]) }).success).toBe(false);
    expect(com({ manchete: "x".repeat(141) }).success).toBe(false);
    expect(com({ notas: Array.from({ length: 9 }, () => "nota") }).success).toBe(false);
    expect(com({ nome: undefined }).success).toBe(false);
  });

  it("os vereditos viram só duas contagens", () => {
    expect(
      vereditosDoLote({
        a: { veredito: "enviaria" },
        b: { veredito: "nao_enviaria" },
        c: { veredito: "enviaria" },
        d: null,
        e: undefined,
        f: { veredito: "outro" },
      }),
    ).toEqual({ enviaria: 2, naoEnviaria: 1 });
    expect(vereditosDoLote({})).toEqual({ enviaria: 0, naoEnviaria: 0 });
  });

  it("aponta marcador que o jornal não conhece", () => {
    expect(marcadoresDesconhecidos(TEMA.jornal!)).toEqual([]);
    expect(
      marcadoresDesconhecidos({ ...TEMA.jornal!, manchete: "{nome} e {n}", notas: ["{kgAvaliacao}", "{casa}"] }),
    ).toEqual(["kgAvaliacao", "n"]);
  });
});

describe("validador do tema local: charadas e jornal", () => {
  const pastaCom = (tema: unknown) => {
    const base = mkdtempSync(path.join(tmpdir(), "temporada-charadas-"));
    const pasta = path.join(base, ".outbound", "temporadas", "marina");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(path.join(pasta, "tema.json"), JSON.stringify(tema));
    return base;
  };

  it("tema com charadas e jornal carrega; a arte da charada entra nas artes usadas", async () => {
    const v = await validarTemaLocal("marina", pastaCom(TEMA));
    expect(v.erros).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.carregado.origem).toBe("local");
    expect(artesUsadas(TEMA)).toContain("lupa");
  });

  it("figurinha citada e não definida é erro; arte que falta, depoisDe repetido e marcador estranho são avisos", async () => {
    const semFigurinha = await validarTemaLocal(
      "marina",
      pastaCom({ ...TEMA, charadas: { ...CHARADAS, figurinha: "nao-existe", figurinhaTodas: "tambem-nao" } }),
    );
    expect(semFigurinha.ok).toBe(false);
    expect(semFigurinha.erros.join("\n")).toMatch(/"nao-existe" citada/);
    expect(semFigurinha.erros.join("\n")).toMatch(/"tambem-nao" citada/);
    expect(semFigurinha.carregado.origem).toBe("neutro");

    const comAvisos = await validarTemaLocal(
      "marina",
      pastaCom({
        ...TEMA,
        charadas: { ...CHARADAS, arte: "arte-que-nao-existe" },
        jornal: { ...JORNAL, manchete: "{nome} e {n}" },
      }),
    );
    expect(comAvisos.ok).toBe(true);
    const avisos = comAvisos.avisos.join("\n");
    expect(avisos).toMatch(/arte "arte-que-nao-existe"/);
    expect(avisos).toMatch(/"cores" e "letras" têm o mesmo depoisDe \(4\)/);
    expect(avisos).toMatch(/marcador \{n\} desconhecido/);
  });

  it("`certa` fora do intervalo: o tema é recusado com o caminho do erro", async () => {
    const v = await validarTemaLocal(
      "marina",
      pastaCom({ ...TEMA, charadas: { ...CHARADAS, itens: [{ ...CHARADAS.itens[0], certa: 5 }] } }),
    );
    expect(v.ok).toBe(false);
    expect(v.erros.join("\n")).toMatch(/charadas\.itens\.0\.certa: fora do intervalo/);
    expect(v.carregado.origem).toBe("neutro");
  });
});
