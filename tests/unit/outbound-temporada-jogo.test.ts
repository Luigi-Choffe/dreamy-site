// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  acoesDoAlvo,
  alvosDaVila,
  aplicarAcaoDoJogo,
  aplicarEvento,
  conferirTrofeus,
  dadosDoPalco,
  distribuirAderecos,
  enfeitesPosicionados,
  preencherSemSobra,
  salvarNaColecao,
  unirJogo,
  distribuirVila,
  explicacaoDoErro,
  frenteDoPosto,
  gatilhoAtingido,
  ID_DA_PADRAO,
  interacoesAlcancaveis,
  lerEstado,
  lerJogo,
  marcadorDoAlvo,
  pistasDoCaso,
  pistasNaVila,
  podeAcusar,
  progressoDaPlatina,
  situacaoDasMissoes,
  TEMA_NEUTRO,
  temaSchema,
  tentativasDoCaso,
  vale,
  type AcaoDoJogo,
  type EstadoDaTemporada,
  type Tema,
} from "../../src/lib/outbound/temporada";
import { avisosDoJogo } from "../../src/lib/outbound/temporada/local";

/** Jogo da vila: interações, caso, missões e troféus (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal. */

const caixa = (cor: string) => ({ pecas: [{ forma: "caixa", tamanho: [1, 1, 1], pos: [0, 0.5, 0], cor }] });
const MODELOS = {
  casa: { pecas: [{ forma: "caixa", tamanho: [3, 2, 3], pos: [0, 1, 0], cor: "#f2e3c6" }] },
  gente: caixa("#2f4a6b"),
  coisa: caixa("#a9743f"),
  flor: { pecas: [{ forma: "esfera", raio: 0.15, pos: [0, 0.3, 0], cor: "#f06292" }] },
  terreno: { pecas: [{ forma: "plano", tamanho: [8, 0, 6], pos: [0, 0.02, 0], cor: "#b39a72" }] },
};

const MUNDO = {
  nome: "Vila",
  necessidades: { fome: "Fome", carinho: "Carinho", carinhoFeito: [] },
  construcoes: [
    { id: "portao", nome: "Portão", arte: "estrela", quando: { abertura: true }, modelo: "casa" },
    { id: "banca", nome: "Banca", arte: "estrela", quando: { cartas: 2 }, modelo: "casa" },
    {
      id: "premio",
      nome: "Prêmio do veredito",
      arte: "estrela",
      quando: { evento: "enviaria", vez: 2 },
      modelo: "casa",
    },
  ],
  moradores: [{ id: "bicho", nome: "Bicho", arte: "coracao", necessidades: true }],
  decoracao: [{ modelo: "flor", quantidade: 6, faixa: "fora", nome: "Flor" }],
  personagens: [
    { id: "ana", nome: "Ana", papel: "jornaleira", modelo: "gente", posto: "banca" },
    { id: "beto", nome: "Beto", modelo: "gente", posto: "quiosque" },
    { id: "caio", nome: "Caio", modelo: "gente", quando: { caso: "aberto" } },
  ],
  aderecos: [
    { id: "quiosque", nome: "Quiosque", modelo: "coisa", faixa: "dentro" },
    { id: "terreno", nome: "Terreno", modelo: "terreno" },
    { id: "caixote", nome: "Caixote", modelo: "coisa", perto: "portao", quando: { pista: "bilhete" } },
  ],
  interacoes: {
    portao: [
      { id: "ler", rotulo: "Ler a placa", falas: ["Bem-vinda, {nome}.", "Aqui é {alvo}."] },
      { id: "bater", rotulo: "Bater", falas: ["Toc."], da: { figurinha: "achado" } },
    ],
    ana: [
      { id: "conversar", rotulo: "Conversar", falas: ["Oi."] },
      { id: "pedido", rotulo: "Ouvir o pedido", missao: "recado" },
      {
        id: "segredo",
        rotulo: "Perguntar",
        quando: { caso: "aberto" },
        falas: ["Eu vi tudo."],
        da: { pista: "bilhete" },
      },
    ],
    bicho: [
      { id: "carinho", rotulo: "Fazer carinho", carinho: true },
      { id: "racao", rotulo: "Servir", racao: true },
    ],
    "enfeite:flor": [{ id: "cheirar", rotulo: "Cheirar", falas: ["Hmm."] }],
    premio: [{ id: "ver", rotulo: "Ver", falas: ["Brilha."] }],
  },
};

const CASO = {
  titulo: "O caso",
  abertura: "Algo sumiu.",
  suspeitos: [
    { id: "ana", nome: "Ana", personagem: "ana" },
    { id: "beto", nome: "Beto", personagem: "beto" },
    { id: "caio", nome: "Caio" },
  ],
  pistas: [
    { id: "pegada", titulo: "Pegada", texto: "Um pé só.", onde: "terreno", aponta: ["beto"] },
    { id: "recibo", titulo: "Recibo", texto: "Das dez.", quando: { cartas: 1 }, onde: "ana", inocenta: ["ana"] },
    { id: "foto", titulo: "Foto", texto: "Direta.", quando: { cartas: 2 } },
    { id: "bilhete", titulo: "Bilhete", texto: "De mão.", quando: { cartas: 9 }, onde: "portao" },
  ],
  culpado: "beto",
  acusacao: {
    quando: { pistas: 2 },
    certo: { titulo: "Certo", texto: "Foi {suspeito}." },
    errado: { titulo: "Errado", texto: "{suspeito} não foi.", porSuspeito: { caio: "Caio estava viajando." } },
  },
};

const MISSOES = {
  itens: [
    {
      id: "recado",
      titulo: "Recado",
      de: "ana",
      pedido: ["Leva?"],
      objetivo: { visitar: ["portao"] },
      feita: ["Valeu."],
      premio: { figurinha: "achado" },
    },
    { id: "cartas", titulo: "Cartas", de: "beto", pedido: ["Fecha duas?"], objetivo: { cartas: 2 }, feita: ["Boa."] },
    {
      id: "flores",
      titulo: "Flores",
      de: "terreno",
      pedido: ["Ache três."],
      objetivo: { enfeites: "flor", quantos: 3 },
      feita: ["Uau."],
      premio: { pista: "bilhete" },
    },
    {
      id: "mimo",
      titulo: "Mimo",
      de: "quiosque",
      quando: { caso: "aberto" },
      pedido: ["Um carinho."],
      objetivo: { carinho: 2 },
      feita: ["Ele gostou."],
    },
  ],
};

const TROFEUS = {
  itens: [
    { id: "curiosa", titulo: "Curiosa", texto: "Viu uma.", quando: { interacoes: 1 } },
    { id: "caderno", titulo: "Caderno", texto: "Abriu.", quando: { caso: "aberto" } },
    { id: "dupla", titulo: "Dupla", texto: "Dois troféus.", secreto: true, quando: { trofeu: "caderno" } },
  ],
  platina: { titulo: "Platina", texto: "Tudo.", figurinha: "achado" },
};

const BASE = {
  ...TEMA_NEUTRO,
  figurinhas: [...TEMA_NEUTRO.figurinhas, { id: "achado", nome: "Achado", como: "x", arte: "estrela" }],
  modelos: MODELOS,
  mundo: MUNDO,
  caso: CASO,
  missoes: MISSOES,
  trofeus: TROFEUS,
};
const TEMA: Tema = temaSchema.parse(BASE);

const erros = (tema: unknown) => {
  const r = temaSchema.safeParse(tema);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};
const AGORA = new Date("2030-01-05T12:00:00Z");
const vazio = (extra: Partial<EstadoDaTemporada> = {}): EstadoDaTemporada => ({
  ...lerEstado({}),
  aberturaVista: true,
  ...extra,
});
const base = (fechadas: number, extra: { reescritas?: number } = {}) => ({ fechadas, total: 10, ...extra });
const jogar = (estado: EstadoDaTemporada, acao: AcaoDoJogo, fechadas = 0) =>
  aplicarAcaoDoJogo(estado, acao, base(fechadas), TEMA, AGORA);
const fazer = (estado: EstadoDaTemporada, acoes: AcaoDoJogo[], fechadas = 0) =>
  acoes.reduce((e, acao) => jogar(e, acao, fechadas).estado, estado);

describe("regra de ouro: o jogo nunca depende do veredito", () => {
  const comVeredito = [
    { evento: "enviaria" },
    { evento: "nao_enviaria", vez: 2 },
    { seguidas: 3, veredito: "enviaria" },
  ];

  it.each(comVeredito)("recusa %j em interação, personagem, adereço, pista, acusação, missão e troféu", (quando) => {
    const casos: Array<[string, unknown]> = [
      [
        "mundo.interacoes.portao.0.quando",
        { ...BASE, mundo: { ...MUNDO, interacoes: { portao: [{ id: "x", rotulo: "X", falas: ["x"], quando }] } } },
      ],
      [
        "mundo.interacoes.portao.0.ate",
        { ...BASE, mundo: { ...MUNDO, interacoes: { portao: [{ id: "x", rotulo: "X", falas: ["x"], ate: quando }] } } },
      ],
      [
        "mundo.personagens.0.quando",
        { ...BASE, mundo: { ...MUNDO, personagens: [{ ...MUNDO.personagens[0], quando }] } },
      ],
      [
        "mundo.aderecos.0.quando",
        { ...BASE, mundo: { ...MUNDO, aderecos: [{ ...MUNDO.aderecos[0], quando }, ...MUNDO.aderecos.slice(1)] } },
      ],
      [
        "caso.pistas.0.quando",
        { ...BASE, caso: { ...CASO, pistas: [{ ...CASO.pistas[0], quando }, ...CASO.pistas.slice(1)] } },
      ],
      ["caso.acusacao.quando", { ...BASE, caso: { ...CASO, acusacao: { ...CASO.acusacao, quando } } }],
      [
        "missoes.itens.0.quando",
        { ...BASE, missoes: { itens: [{ ...MISSOES.itens[0], quando }, ...MISSOES.itens.slice(1)] } },
      ],
      [
        "trofeus.itens.0.quando",
        { ...BASE, trofeus: { ...TROFEUS, itens: [{ ...TROFEUS.itens[0], quando }, ...TROFEUS.itens.slice(1)] } },
      ],
    ];
    for (const [caminho, tema] of casos) {
      const achados = erros(tema).filter((e) => e.startsWith(caminho));
      expect(achados.join("\n"), caminho).toMatch(/não pode depender do veredito/);
    }
  });

  it("objetivo de missão não tem forma de veredito", () => {
    for (const objetivo of [
      { evento: "enviaria" },
      { enviaria: 3 },
      { seguidas: 2, veredito: "enviaria" },
      { cartas: 2, evento: "enviaria" },
    ]) {
      const tema = { ...BASE, missoes: { itens: [{ ...MISSOES.itens[0], objetivo }] } };
      expect(erros(tema).join("\n")).toMatch(/missoes\.itens\.0\.objetivo/);
    }
  });

  it("recusa a dependência por tabela: alvo e figurinha que só existem com veredito", () => {
    const pista = {
      ...BASE,
      caso: { ...CASO, pistas: [{ ...CASO.pistas[0], onde: "premio" }, ...CASO.pistas.slice(1)] },
    };
    expect(erros(pista).join("\n")).toMatch(/caso\.pistas\.0\.onde.*só existe com um gatilho de veredito/);
    const missao = { ...BASE, missoes: { itens: [{ ...MISSOES.itens[0], de: "premio" }, ...MISSOES.itens.slice(1)] } };
    expect(erros(missao).join("\n")).toMatch(/missoes\.itens\.0\.de.*veredito/);
    const visitar = {
      ...BASE,
      missoes: { itens: [{ ...MISSOES.itens[0], objetivo: { visitar: ["premio"] } }, ...MISSOES.itens.slice(1)] },
    };
    expect(erros(visitar).join("\n")).toMatch(/missoes\.itens\.0\.objetivo\.visitar\.0.*veredito/);
    const trofeu = {
      ...BASE,
      trofeus: { ...TROFEUS, itens: [{ ...TROFEUS.itens[0], quando: { viu: "premio" } }, ...TROFEUS.itens.slice(1)] },
    };
    expect(erros(trofeu).join("\n")).toMatch(/trofeus\.itens\.0\.quando\.viu.*veredito/);
    const comFigurinha = {
      ...BASE,
      eventos: { ...BASE.eventos, enviaria: { efeito: "surge", figurinha: "achado", falas: ["x"] } },
      trofeus: {
        ...TROFEUS,
        itens: [{ ...TROFEUS.itens[0], quando: { figurinha: "achado" } }, ...TROFEUS.itens.slice(1)],
      },
    };
    expect(erros(comFigurinha).join("\n")).toMatch(/trofeus\.itens\.0\.quando\.figurinha.*vem de um veredito/);
  });

  it("fora do jogo, o veredito continua valendo (construção do mundo, roteiro)", () => {
    expect(erros(BASE)).toEqual([]);
    expect(TEMA.mundo?.construcoes[2]?.quando).toEqual({ evento: "enviaria", vez: 2 });
  });

  it('"todas" nunca exige o que depende de veredito', () => {
    const alcancaveis = interacoesAlcancaveis(TEMA, undefined).map((i) => `${i.alvo}/${i.id}`);
    expect(alcancaveis).toContain("portao/ler");
    expect(alcancaveis).not.toContain("premio/ver");
    // Missão, carinho e ração não são "vistas": ficam fora da conta.
    expect(alcancaveis).not.toContain("ana/pedido");
    expect(alcancaveis).not.toContain("bicho/carinho");
    // Construções: a do veredito não entra em "construcoes: todas".
    const pronta = vazio({ mundo: { feitas: ["portao", "banca"], barras: {} } });
    expect(vale({ construcoes: "todas" }, pronta, base(2), TEMA)).toBe(true);
    expect(vale({ construcoes: "todas" }, vazio(), base(0), TEMA)).toBe(false);
  });
});

describe("esquema do jogo: referências", () => {
  it("recusa o que cita coisa que não existe, com o caminho", () => {
    expect(erros({ ...BASE, caso: { ...CASO, culpado: "ninguem" } }).join("\n")).toMatch(/caso\.culpado/);
    const onde = {
      ...BASE,
      caso: { ...CASO, pistas: [{ ...CASO.pistas[0], onde: "lugar-nenhum" }, ...CASO.pistas.slice(1)] },
    };
    expect(erros(onde).join("\n")).toMatch(/caso\.pistas\.0\.onde/);
    const posto = { ...BASE, mundo: { ...MUNDO, personagens: [{ ...MUNDO.personagens[0], posto: "sumido" }] } };
    expect(erros(posto).join("\n")).toMatch(/mundo\.personagens\.0\.posto/);
    const alvo = { ...BASE, mundo: { ...MUNDO, interacoes: { fantasma: [{ id: "x", rotulo: "X", falas: ["x"] }] } } };
    expect(erros(alvo).join("\n")).toMatch(/mundo\.interacoes\.fantasma/);
    const trofeu = {
      ...BASE,
      trofeus: { itens: [{ id: "t", titulo: "T", texto: "t", quando: { missao: "sumida" } }] },
    };
    expect(erros(trofeu).join("\n")).toMatch(/trofeus\.itens\.0\.quando\.missao/);
    const enfeites = {
      ...BASE,
      missoes: { itens: [{ ...MISSOES.itens[2], objetivo: { enfeites: "flor", quantos: 9 } }] },
    };
    expect(erros(enfeites).join("\n")).toMatch(/só há 6 enfeites "flor"/);
    const repetido = { ...BASE, mundo: { ...MUNDO, aderecos: [{ id: "ana", nome: "Outra", modelo: "coisa" }] } };
    expect(erros(repetido).join("\n")).toMatch(/id "ana" repetido na vila/);
    const semBarras = {
      ...BASE,
      mundo: { ...MUNDO, interacoes: { portao: [{ id: "c", rotulo: "C", carinho: true }] } },
    };
    expect(erros(semBarras).join("\n")).toMatch(/só valem para morador com "necessidades"/);
  });

  it("posto aceita construção ou adereço; interação sem fala precisa de missão, carinho ou ração", () => {
    expect(TEMA.mundo?.personagens?.map((p) => p.posto)).toEqual(["banca", "quiosque", undefined]);
    const muda = { ...BASE, mundo: { ...MUNDO, interacoes: { portao: [{ id: "x", rotulo: "X" }] } } };
    expect(erros(muda).join("\n")).toMatch(/precisa de falas/);
  });

  it("o cinema aceita personagem e adereço como alvo, quem e em, e os gatilhos do jogo", () => {
    const cena = {
      id: "fecho",
      quando: { caso: "resolvido" },
      cenario: "vazio",
      elenco: [{ id: "dubles", modelo: "gente" }],
      camera: [
        { t: 0, alvo: "ana" },
        { t: 1, alvo: "terreno" },
      ],
      acoes: [{ quem: "beto", de: 0, ate: 1, tipo: "pular" }],
      efeitos: [{ tipo: "confete", de: 0, ate: 1, em: "quiosque" }],
    };
    expect(erros({ ...BASE, cinema: { cenas: [cena] } })).toEqual([]);
    const errada = { ...cena, quando: { pista: "sumida" } };
    expect(erros({ ...BASE, cinema: { cenas: [errada] } }).join("\n")).toMatch(/cinema\.cenas\.0\.quando\.pista/);
  });

  it("o roteiro confere o que o gatilho do jogo cita", () => {
    const roteiro = (quando: unknown) => ({ titulo: "Diário", cenas: [{ id: "c", quando, fala: "Uma cena." }] });
    expect(erros({ ...BASE, roteiro: roteiro({ caso: "resolvido" }) })).toEqual([]);
    const sumida = erros({ ...BASE, roteiro: roteiro({ missao: "sumida" }) }).join("\n");
    expect(sumida).toMatch(/roteiro\.cenas\.0\.quando\.missao/);
    const semCaso = erros({ ...TEMA_NEUTRO, roteiro: roteiro({ pistas: 2 }) }).join("\n");
    expect(semCaso).toMatch(/roteiro\.cenas\.0\.quando: este gatilho precisa do bloco "caso"/);
  });
});

describe("gatilhos do jogo", () => {
  it("cada um olha só o que ela fez", () => {
    const e = fazer(vazio(), [
      { tipo: "viu", alvo: "portao", interacao: "bater" },
      { tipo: "pista", id: "pegada" },
      { tipo: "caderno" },
    ]);
    const b = { cartas: 0, total: 10 };
    expect(gatilhoAtingido({ viu: "portao" }, e, b)).toBe(true);
    expect(gatilhoAtingido({ viu: "portao", interacao: "ler" }, e, b)).toBe(false);
    expect(gatilhoAtingido({ viu: "ana" }, e, b)).toBe(false);
    expect(gatilhoAtingido({ pista: "pegada" }, e, b)).toBe(true);
    expect(gatilhoAtingido({ pistas: 1 }, e, b)).toBe(true);
    expect(gatilhoAtingido({ pistas: 2 }, e, b)).toBe(false);
    expect(gatilhoAtingido({ caso: "aberto" }, e, b)).toBe(true);
    expect(gatilhoAtingido({ caso: "resolvido" }, e, b)).toBe(false);
    expect(gatilhoAtingido({ interacoes: 1 }, e, b)).toBe(true);
    expect(gatilhoAtingido({ figurinhas: 1 }, { ...e, figurinhas: { achado: 1 } }, b)).toBe(true);
    // Sem as contas do tema, "todas" não vale (nunca dá troféu por engano).
    expect(gatilhoAtingido({ pistas: "todas" }, e, b)).toBe(false);
    expect(gatilhoAtingido({ platina: true }, e, b)).toBe(false);
    // Estado antigo, sem o jogo: nada vale e nada quebra.
    const { jogo: _fora, ...antigo } = e;
    expect(gatilhoAtingido({ pista: "pegada" }, antigo, b)).toBe(false);
  });
});

describe("caso: liberar, achar e acusar", () => {
  it("a pista libera com a carta fechada, e a que não tem lugar entra direto no caderno", () => {
    const nomes = (lista: ReturnType<typeof pistasDoCaso>, campo: "liberada" | "achada") =>
      lista.filter((p) => p[campo]).map((p) => p.pista.id);
    expect(nomes(pistasDoCaso(vazio(), base(0), TEMA), "liberada")).toEqual(["pegada"]);
    expect(nomes(pistasDoCaso(vazio(), base(1), TEMA), "liberada")).toEqual(["pegada", "recibo"]);
    const duas = pistasDoCaso(vazio(), base(2), TEMA);
    expect(nomes(duas, "liberada")).toEqual(["pegada", "recibo", "foto"]);
    // "foto" não tem `onde`: já está no caderno.
    expect(nomes(duas, "achada")).toEqual(["foto"]);
    expect(pistasNaVila(vazio(), base(2), TEMA).map((p) => p.id)).toEqual(["pegada", "recibo"]);
  });

  it("achar é uma vez; pista não liberada não se acha; tema trocado no meio libera tudo de uma vez", () => {
    const achou = jogar(vazio(), { tipo: "pista", id: "pegada" });
    expect(achou.pistas).toEqual(["pegada"]);
    expect(jogar(achou.estado, { tipo: "pista", id: "pegada" }).estado).toBe(achou.estado);
    expect(jogar(vazio(), { tipo: "pista", id: "recibo" }).estado.jogo.caso.pistas).toEqual({});
    expect(pistasNaVila(vazio({ avancadas: 9 }), base(0), TEMA).map((p) => p.id)).toEqual([
      "pegada",
      "recibo",
      "bilhete",
    ]);
  });

  it("a acusação só aparece depois do gatilho; errar carimba inocente e deixa tentar de novo", () => {
    expect(podeAcusar(vazio(), base(0), TEMA)).toBe(false);
    expect(jogar(vazio(), { tipo: "acusar", suspeito: "beto" }).acusacao).toBeUndefined();
    const pronta = fazer(vazio(), [{ tipo: "pista", id: "pegada" }], 2);
    expect(podeAcusar(pronta, base(2), TEMA)).toBe(true);
    const errou = jogar(pronta, { tipo: "acusar", suspeito: "ana" }, 2);
    expect(errou.acusacao).toEqual({ suspeito: "ana", certo: false });
    expect(errou.estado.jogo.caso.marcas.ana).toBe("inocente");
    expect(errou.estado.jogo.caso.resolvido).toBeUndefined();
    expect(explicacaoDoErro(errou.estado, base(2), TEMA, "ana")).toEqual({ titulo: "Errado", texto: "Ana não foi." });
    expect(explicacaoDoErro(errou.estado, base(2), TEMA, "caio")?.texto).toBe("Caio estava viajando.");
    // Com a pista que inocenta no caderno, o motor aponta para ela.
    const comRecibo = fazer(errou.estado, [{ tipo: "pista", id: "recibo" }], 2);
    expect(explicacaoDoErro(comRecibo, base(2), TEMA, "ana")?.pista).toBe("Recibo");
    // O carimbo de inocente é do motor: ela não tira nem troca.
    expect(jogar(errou.estado, { tipo: "marca", suspeito: "ana", marca: "suspeito" }, 2).estado).toBe(errou.estado);
    const acertou = jogar(errou.estado, { tipo: "acusar", suspeito: "beto" }, 2);
    expect(acertou.acusacao).toEqual({ suspeito: "beto", certo: true });
    expect(tentativasDoCaso(acertou.estado)).toBe(2);
    expect(vale({ caso: "resolvido" }, acertou.estado, base(2), TEMA)).toBe(true);
    expect(vale({ caso: "de-primeira" }, acertou.estado, base(2), TEMA)).toBe(false);
    // Resolvido, não acusa de novo.
    expect(podeAcusar(acertou.estado, base(2), TEMA)).toBe(false);
    const dePrimeira = jogar(pronta, { tipo: "acusar", suspeito: "beto" }, 2).estado;
    expect(vale({ caso: "de-primeira" }, dePrimeira, base(2), TEMA)).toBe(true);
  });

  it("marcas e barbantes são anotações dela: ligam e desligam", () => {
    let e = jogar(vazio(), { tipo: "marca", suspeito: "caio", marca: "descartado" }).estado;
    expect(e.jogo.caso.marcas).toEqual({ caio: "descartado" });
    e = jogar(e, { tipo: "marca", suspeito: "caio" }).estado;
    expect(e.jogo.caso.marcas).toEqual({});
    e = jogar(e, { tipo: "fio", pista: "pegada", suspeito: "beto" }).estado;
    expect(e.jogo.caso.fios).toEqual([["pegada", "beto"]]);
    e = jogar(e, { tipo: "fio", pista: "pegada", suspeito: "beto" }).estado;
    expect(e.jogo.caso.fios).toEqual([]);
    expect(jogar(e, { tipo: "fio", pista: "sumida", suspeito: "beto" }).estado).toBe(e);
    expect(jogar(e, { tipo: "marca", suspeito: "sumido", marca: "suspeito" }).estado).toBe(e);
  });
});

describe("interações", () => {
  const mundo = { feitas: new Set(["portao"]), presentes: new Set(["bicho"]) };

  it("o que existe na vila agora, e quem chega com um gatilho do jogo", () => {
    const refs = (e: EstadoDaTemporada) => alvosDaVila(e, base(0), TEMA, mundo).map((a) => a.ref);
    expect(refs(vazio())).toEqual(["portao", "ana", "beto", "bicho", "quiosque", "terreno", "enfeite:flor"]);
    const aberto = jogar(vazio(), { tipo: "caderno" }).estado;
    expect(refs(aberto)).toContain("caio");
    expect(alvosDaVila(vazio(), base(0), TEMA, mundo).find((a) => a.ref === "ana")?.papel).toBe("jornaleira");
    expect(alvosDaVila(vazio(), base(0), TEMA, mundo).find((a) => a.ref === "enfeite:flor")?.nome).toBe("Flor");
  });

  it("o menu de um alvo: pista primeiro, missão, o que é novo, o que já viu; quem não tem nada ganha a padrão", () => {
    const ids = (alvo: string, e: EstadoDaTemporada, fechadas = 0) =>
      acoesDoAlvo(alvo, e, base(fechadas), TEMA).map((a) => `${a.tipo}:${a.id}${a.vista ? "*" : ""}`);
    expect(ids("portao", vazio())).toEqual(["fala:ler", "fala:bater"]);
    const viu = jogar(vazio(), { tipo: "viu", alvo: "portao", interacao: "ler" }).estado;
    expect(ids("portao", viu)).toEqual(["fala:bater", "fala:ler*"]);
    // A pista esperando na Ana (carta 1) vem antes de tudo; a interação do caso aberto ainda não existe.
    expect(ids("ana", vazio(), 1)).toEqual(["pista:pista-recibo", "missao:pedido", "fala:conversar"]);
    expect(ids("quiosque", vazio())).toEqual([`fala:${ID_DA_PADRAO}`]);
    // Missão sem interação própria: o motor oferece em quem dá.
    expect(ids("beto", vazio())).toEqual(["missao:missao-cartas", `fala:${ID_DA_PADRAO}`]);
    // Morador só com carinho e ração também ganha a padrão (nada na vila fica sem fala).
    expect(acoesDoAlvo("bicho", vazio(), base(0), TEMA).map((a) => a.id)).toEqual([ID_DA_PADRAO, "carinho", "racao"]);
    expect(acoesDoAlvo("bicho", vazio(), base(0), TEMA, { comBarras: false })).toEqual([
      expect.objectContaining({ id: ID_DA_PADRAO }),
    ]);
  });

  it("o marcador sobre o alvo: lupa, missão pronta, missão nova, novidade", () => {
    const marcador = (alvo: string, e: EstadoDaTemporada, fechadas = 0) =>
      marcadorDoAlvo(acoesDoAlvo(alvo, e, base(fechadas), TEMA));
    expect(marcador("terreno", vazio())).toBe("pista");
    expect(marcador("ana", vazio())).toBe("missao");
    expect(marcador("portao", vazio())).toBe("novo");
    const tudoVisto = fazer(vazio(), [
      { tipo: "viu", alvo: "portao", interacao: "ler" },
      { tipo: "viu", alvo: "portao", interacao: "bater" },
    ]);
    expect(marcador("portao", tudoVisto)).toBeUndefined();
    const cumprida = fazer(vazio(), [
      { tipo: "aceitar", missao: "recado" },
      { tipo: "viu", alvo: "portao", interacao: "ler" },
    ]);
    expect(marcador("ana", cumprida)).toBe("entregar");
  });

  it("ver uma interação: uma vez, com o presente dela; o que não vale agora não conta", () => {
    const r = jogar(vazio(), { tipo: "viu", alvo: "portao", interacao: "bater" });
    expect(r.figurinhas).toEqual(["achado"]);
    expect(r.estado.jogo.vila.vistas).toEqual({ portao: ["bater"] });
    const deNovo = jogar(r.estado, { tipo: "viu", alvo: "portao", interacao: "bater" });
    expect(deNovo.figurinhas).toEqual([]);
    expect(deNovo.estado).toBe(r.estado);
    // Fora do período, interação de missão, alvo ou id que não existem: nada muda.
    for (const acao of [
      { tipo: "viu", alvo: "ana", interacao: "segredo" },
      { tipo: "viu", alvo: "ana", interacao: "pedido" },
      { tipo: "viu", alvo: "portao", interacao: "inventada" },
      { tipo: "viu", alvo: "fantasma", interacao: "ler" },
      { tipo: "viu", alvo: "portao", interacao: ID_DA_PADRAO },
    ] as AcaoDoJogo[]) {
      expect(jogar(vazio(), acao).estado.jogo.vila.vistas, JSON.stringify(acao)).toEqual({});
    }
    // A padrão vale para quem não tem interação própria; a pista da interação entra no caderno.
    expect(jogar(vazio(), { tipo: "viu", alvo: "quiosque", interacao: ID_DA_PADRAO }).estado.jogo.vila.vistas).toEqual({
      quiosque: [ID_DA_PADRAO],
    });
    const aberto = jogar(vazio(), { tipo: "caderno" }).estado;
    expect(jogar(aberto, { tipo: "viu", alvo: "ana", interacao: "segredo" }).pistas).toEqual(["bilhete"]);
  });
});

describe("missões", () => {
  const fase = (e: EstadoDaTemporada, id: string, fechadas = 0, extra: { reescritas?: number } = {}) => {
    const s = situacaoDasMissoes(e, base(fechadas, extra), TEMA).find((x) => x.missao.id === id);
    return s ? `${s.fase} ${s.feito}/${s.total}` : "";
  };

  it("fechada até o gatilho, disponível, aceita, cumprida, entregue", () => {
    expect(fase(vazio(), "mimo")).toBe("fechada 0/0");
    expect(fase(vazio(), "recado")).toBe("disponivel 0/0");
    // Não se entrega nem se aceita duas vezes; não se entrega o que não foi cumprido.
    expect(jogar(vazio(), { tipo: "entregar", missao: "recado" }).estado).toEqual(vazio());
    const aceita = jogar(vazio(), { tipo: "aceitar", missao: "recado" }).estado;
    expect(fase(aceita, "recado")).toBe("aceita 0/1");
    expect(jogar(aceita, { tipo: "aceitar", missao: "recado" }).estado).toBe(aceita);
    expect(jogar(aceita, { tipo: "entregar", missao: "recado" }).estado).toBe(aceita);
    const visitou = jogar(aceita, { tipo: "viu", alvo: "portao", interacao: "ler" }).estado;
    expect(fase(visitou, "recado")).toBe("cumprida 1/1");
    const entrega = jogar(visitou, { tipo: "entregar", missao: "recado" });
    expect(entrega.entregue).toBe("recado");
    expect(entrega.figurinhas).toEqual(["achado"]);
    expect(fase(entrega.estado, "recado")).toBe("entregue 1/1");
    expect(vale({ missao: "recado" }, entrega.estado, base(0), TEMA)).toBe(true);
    expect(vale({ missoes: 1 }, entrega.estado, base(0), TEMA)).toBe(true);
    expect(vale({ missoes: "todas" }, entrega.estado, base(0), TEMA)).toBe(false);
  });

  it("visitar só conta DEPOIS de aceitar", () => {
    const antes = jogar(vazio(), { tipo: "viu", alvo: "portao", interacao: "ler" }).estado;
    const aceita = jogar(antes, { tipo: "aceitar", missao: "recado" }).estado;
    expect(fase(aceita, "recado")).toBe("aceita 0/1");
    // Rever a mesma interação (já vista) depois de aceitar conta a visita.
    expect(fase(jogar(aceita, { tipo: "viu", alvo: "portao", interacao: "ler" }).estado, "recado")).toBe(
      "cumprida 1/1",
    );
  });

  it("cartas e reescritas contam a partir do aceite", () => {
    const aceita = aplicarAcaoDoJogo(vazio(), { tipo: "aceitar", missao: "cartas" }, base(3), TEMA, AGORA).estado;
    expect(aceita.jogo.missoes.cartas?.base.cartas).toBe(3);
    expect(fase(aceita, "cartas", 3)).toBe("aceita 0/2");
    expect(fase(aceita, "cartas", 4)).toBe("aceita 1/2");
    expect(fase(aceita, "cartas", 9)).toBe("cumprida 2/2");
    const tema = temaSchema.parse({
      ...BASE,
      missoes: { itens: [...MISSOES.itens, { ...MISSOES.itens[1], id: "reescrever", objetivo: { reescritas: 2 } }] },
    });
    const comBase = aplicarAcaoDoJogo(
      vazio(),
      { tipo: "aceitar", missao: "reescrever" },
      base(0, { reescritas: 1 }),
      tema,
      AGORA,
    ).estado;
    const feito = (reescritas: number) =>
      situacaoDasMissoes(comBase, base(0, { reescritas }), tema).find((x) => x.missao.id === "reescrever")?.feito;
    expect([feito(1), feito(2), feito(3)]).toEqual([0, 1, 2]);
  });

  it("enfeites: só os DIFERENTES clicados depois de aceitar; o prêmio pode ser uma pista", () => {
    const antes = jogar(vazio(), { tipo: "enfeite", modelo: "flor", indice: 0 }).estado;
    let e = jogar(antes, { tipo: "aceitar", missao: "flores" }).estado;
    e = fazer(e, [
      { tipo: "enfeite", modelo: "flor", indice: 0 },
      { tipo: "enfeite", modelo: "flor", indice: 0 },
      { tipo: "enfeite", modelo: "flor", indice: 4 },
    ]);
    expect(fase(e, "flores")).toBe("aceita 2/3");
    // Ver a interação clicando num enfeite também conta aquele enfeite.
    e = jogar(e, { tipo: "viu", alvo: "enfeite:flor", interacao: "cheirar", enfeite: 2 }).estado;
    expect(fase(e, "flores")).toBe("cumprida 3/3");
    expect(e.jogo.vila.enfeites.flor).toEqual([0, 4, 2]);
    const entrega = jogar(e, { tipo: "entregar", missao: "flores" });
    expect(entrega.pistas).toEqual(["bilhete"]);
    expect(jogar(vazio(), { tipo: "enfeite", modelo: "inventado", indice: 0 }).estado.jogo.vila.enfeites).toEqual({});
  });

  it("carinho e ração entram pelo motor (o evento de sempre) e contam para a missão", () => {
    const ctx = { avaliadas: 3, total: 10, nome: "Fulana", fechadas: 2, agora: AGORA };
    let e = aplicarEvento(vazio(), { tipo: "jogo", acao: { tipo: "caderno" } }, ctx, TEMA).estado;
    e = aplicarEvento(e, { tipo: "jogo", acao: { tipo: "aceitar", missao: "mimo" } }, ctx, TEMA).estado;
    e = aplicarEvento(e, { tipo: "carinho", morador: "bicho" }, ctx, TEMA).estado;
    expect(e.jogo.vila.carinhos).toBe(1);
    // Carinho em quem não existe não conta.
    expect(aplicarEvento(e, { tipo: "carinho", morador: "ninguem" }, ctx, TEMA).estado.jogo.vila.carinhos).toBe(1);
    e = aplicarEvento(e, { tipo: "carinho", morador: "bicho" }, ctx, TEMA).estado;
    expect(situacaoDasMissoes(e, base(2), TEMA).find((s) => s.missao.id === "mimo")?.fase).toBe("cumprida");
    expect(vale({ carinhos: 2 }, e, base(2), TEMA)).toBe(true);
  });
});

describe("troféus e platina", () => {
  it("ganha quem tem a condição; um pode depender do outro; todos juntos dão a platina", () => {
    expect(conferirTrofeus(vazio(), base(0), TEMA, AGORA).novos).toEqual([]);
    const viu = jogar(vazio(), { tipo: "viu", alvo: "portao", interacao: "ler" }).estado;
    const um = conferirTrofeus(viu, base(0), TEMA, AGORA);
    expect(um.novos.map((t) => t.id)).toEqual(["curiosa"]);
    expect(um.platina).toBe(false);
    expect(progressoDaPlatina(um.estado, TEMA)).toMatchObject({ ganhos: 1, total: 3, platina: false });
    // Não ganha de novo.
    expect(conferirTrofeus(um.estado, base(0), TEMA, AGORA).novos).toEqual([]);
    const aberto = jogar(um.estado, { tipo: "caderno" }).estado;
    const fim = conferirTrofeus(aberto, base(0), TEMA, AGORA);
    // "dupla" depende de "caderno": sai na mesma conferência.
    expect(fim.novos.map((t) => t.id)).toEqual(["caderno", "dupla"]);
    expect(fim.platina).toBe(true);
    expect(progressoDaPlatina(fim.estado, TEMA)).toMatchObject({ ganhos: 3, fracao: 1, platina: true });
    expect(vale({ platina: true }, fim.estado, base(0), TEMA)).toBe(true);
    expect(conferirTrofeus(fim.estado, base(0), TEMA, AGORA)).toMatchObject({ novos: [], platina: false });
  });

  it("pelo motor: o troféu e a figurinha da platina saem na ação que os completa", () => {
    const ctx = { avaliadas: 1, total: 10, nome: "Fulana", fechadas: 0, agora: AGORA };
    const um = aplicarEvento(
      vazio(),
      { tipo: "jogo", acao: { tipo: "viu", alvo: "portao", interacao: "ler" } },
      ctx,
      TEMA,
    );
    expect(um.jogo).toMatchObject({ trofeus: ["curiosa"], platina: false });
    const dois = aplicarEvento(um.estado, { tipo: "jogo", acao: { tipo: "caderno" } }, ctx, TEMA);
    expect(dois.jogo).toMatchObject({ trofeus: ["caderno", "dupla"], platina: true });
    expect(dois.novas.map((f) => f.id)).toEqual(["achado"]);
    expect(dois.anuncio).toMatch(/Troféu: Caderno\..*Platina\./);
  });
});

describe("o jogo no motor: nada de nota", () => {
  const ctx = (avaliadas: number, fechadas = avaliadas - 1) => ({
    avaliadas,
    total: 10,
    nome: "Fulana",
    fechadas,
    agora: AGORA,
  });

  it("fechar a carta libera a pista (aviso para fora da janela); dar nota não libera nada", () => {
    const comNota = aplicarEvento(vazio(), { tipo: "enviaria" }, ctx(1, 0), TEMA);
    expect(comNota.jogo).toBeUndefined();
    const proxima = aplicarEvento(comNota.estado, { tipo: "avancou" }, ctx(1, 0), TEMA);
    expect(proxima.jogo?.naVila).toEqual(["recibo"]);
    // A segunda carta libera a pista sem lugar: ela entra direto no caderno (não é "na vila").
    const segunda = aplicarEvento(proxima.estado, { tipo: "avancou" }, ctx(2, 1), TEMA);
    expect(segunda.jogo?.naVila ?? []).toEqual([]);
    expect(vale({ pista: "foto" }, segunda.estado, { fechadas: 2, total: 10 }, TEMA)).toBe(true);
  });

  it("o mesmo jogo com vereditos opostos dá o mesmo resultado", () => {
    const partida = (veredito: "enviaria" | "nao_enviaria") => {
      let e = vazio();
      for (let n = 1; n <= 3; n += 1) {
        e = aplicarEvento(e, { tipo: veredito }, ctx(n), TEMA).estado;
        e = aplicarEvento(e, { tipo: "avancou" }, ctx(n), TEMA).estado;
      }
      for (const acao of [
        { tipo: "pista", id: "pegada" },
        { tipo: "pista", id: "recibo" },
        { tipo: "caderno" },
        { tipo: "acusar", suspeito: "beto" },
      ] as AcaoDoJogo[]) {
        e = aplicarEvento(e, { tipo: "jogo", acao }, ctx(3, 3), TEMA).estado;
      }
      return e.jogo;
    };
    const sim = partida("enviaria");
    expect(partida("nao_enviaria")).toEqual(sim);
    expect(sim.caso.resolvido).toBeDefined();
    expect(Object.keys(sim.trofeus).sort()).toEqual(["caderno", "dupla"]);
  });

  it("uma ação do jogo só mexe no jogo e nas figurinhas", () => {
    const antes = vazio({ avancadas: 2, vezes: { enviaria: 2 }, marcos: [2] });
    const r = aplicarEvento(
      antes,
      { tipo: "jogo", acao: { tipo: "viu", alvo: "portao", interacao: "bater" } },
      ctx(3, 2),
      TEMA,
    );
    const { jogo: _a, figurinhas: _b, mundo: _c, ...resto } = r.estado;
    const { jogo: _d, figurinhas: _e, mundo: _f, ...restoAntes } = antes;
    expect(resto).toEqual(restoAntes);
    expect(r.estado.figurinhas).toEqual({ achado: 1 });
    expect(r.reacao).toBeUndefined();
    expect(r.fala).toBe("");
  });

  it("cinema e roteiro respondem aos gatilhos do jogo, uma vez", () => {
    const tema = temaSchema.parse({
      ...BASE,
      cinema: {
        cenas: [
          {
            id: "fecho",
            quando: { caso: "resolvido" },
            camera: [
              { t: 0, geral: true },
              { t: 1, geral: true },
            ],
          },
        ],
      },
      roteiro: { titulo: "Diário", cenas: [{ id: "achou", quando: { pista: "pegada" }, fala: "Uma pista, {nome}." }] },
    });
    let r = aplicarEvento(vazio(), { tipo: "jogo", acao: { tipo: "pista", id: "pegada" } }, ctx(3, 2), tema);
    expect(r.cena).toMatchObject({ id: "achou", fala: "Uma pista, Fulana.", propria: true });
    expect(r.cinema).toBeUndefined();
    r = aplicarEvento(r.estado, { tipo: "jogo", acao: { tipo: "acusar", suspeito: "beto" } }, ctx(3, 2), tema);
    expect(r.cinema).toEqual(["fecho"]);
    expect(r.cena).toBeUndefined();
    r = aplicarEvento(
      r.estado,
      { tipo: "jogo", acao: { tipo: "marca", suspeito: "ana", marca: "suspeito" } },
      ctx(3, 2),
      tema,
    );
    expect(r.cinema).toBeUndefined();
  });
});

describe("os quatro gatilhos do jogo disparam cutscene e cena de verdade", () => {
  const geral = [
    { t: 0, geral: true },
    { t: 1, geral: true },
  ];
  const tema = temaSchema.parse({
    ...BASE,
    cinema: {
      cenas: [
        { id: "c-pista", quando: { pista: "pegada" }, camera: geral },
        { id: "c-caso", quando: { caso: "resolvido" }, camera: geral },
        { id: "c-missao", quando: { missao: "recado" }, camera: geral },
        { id: "c-platina", quando: { platina: true }, camera: geral },
      ],
    },
    roteiro: {
      titulo: "Diário",
      cenas: [
        { id: "r-pista", quando: { pista: "pegada" }, fala: "Pista." },
        { id: "r-caso", quando: { caso: "resolvido" }, fala: "Caso." },
        { id: "r-missao", quando: { missao: "recado" }, fala: "Missão." },
        { id: "r-platina", quando: { platina: true }, fala: "Platina." },
      ],
    },
  });
  const c = { avaliadas: 3, total: 10, nome: "Fulana", fechadas: 2, agora: AGORA };

  it("{pista}, {caso: resolvido}, {missao} e {platina}: cada um na ação que o completa, uma vez", () => {
    const cinema: string[] = [];
    const cenas: string[] = [];
    let e = vazio();
    const faz = (acao: AcaoDoJogo) => {
      const r = aplicarEvento(e, { tipo: "jogo", acao }, c, tema);
      e = r.estado;
      cinema.push(...(r.cinema ?? []));
      if (r.cena) cenas.push(r.cena.id);
      return r;
    };
    faz({ tipo: "pista", id: "pegada" });
    expect(cinema).toEqual(["c-pista"]);
    expect(cenas).toEqual(["r-pista"]);
    faz({ tipo: "pista", id: "recibo" });
    faz({ tipo: "acusar", suspeito: "beto" });
    expect(cinema).toEqual(["c-pista", "c-caso"]);
    expect(cenas).toEqual(["r-pista", "r-caso"]);
    faz({ tipo: "aceitar", missao: "recado" });
    faz({ tipo: "viu", alvo: "portao", interacao: "ler" });
    faz({ tipo: "entregar", missao: "recado" });
    expect(cinema).toContain("c-missao");
    expect(cenas).toContain("r-missao");
    // O caderno aberto dá os troféus que faltavam: a platina sai e dispara a dela.
    faz({ tipo: "caderno" });
    expect(e.jogo.platina).toBeTruthy();
    expect(cinema).toEqual(["c-pista", "c-caso", "c-missao", "c-platina"]);
    // A cena do roteiro sai uma por ação: a da platina vem na ação seguinte, sem se perder.
    faz({ tipo: "marca", suspeito: "ana", marca: "suspeito" });
    expect(cenas).toEqual(["r-pista", "r-caso", "r-missao", "r-platina"]);
    // E todas ficaram na fila do documento até serem vistas.
    expect(e.cinemaNaFila).toEqual(["c-pista", "c-caso", "c-missao", "c-platina"]);
    faz({ tipo: "marca", suspeito: "ana" });
    expect(cinema).toHaveLength(4);
    expect(cenas).toHaveLength(4);
  });
});

describe("estado do jogo: leitura com defesa", () => {
  it("o que é estranho cai; listas têm teto; estado antigo vira jogo vazio", () => {
    expect(lerEstado({}).jogo).toEqual(lerJogo(undefined));
    expect(lerJogo("x")).toEqual(lerJogo(undefined));
    const lido = lerJogo({
      vila: {
        vistas: { portao: ["ler", "ler", 7, "Id Ruim"], "Alvo Ruim": ["x"], "enfeite:flor": ["cheirar"] },
        enfeites: { flor: [0, 0, -1, 2.5, 3] },
        carinhos: -4,
        racoes: 1e9,
      },
      caso: {
        aberto: "ontem",
        pistas: { pegada: "2030-01-01T10:00:00.000Z", torta: "x" },
        marcas: { ana: "suspeito", beto: "culpado" },
        fios: [["pegada", "beto"], ["pegada", "beto"], ["só-um"], "x"],
        acusacoes: ["ana", "ana", 3],
        resolvido: "2030-01-02T10:00:00.000Z",
      },
      missoes: {
        recado: { aceita: "2030-01-01T10:00:00.000Z", base: { cartas: 2.9 }, visitou: ["portao", 4] },
        torta: { base: {} },
      },
      trofeus: { curiosa: "2030-01-01T10:00:00.000Z", torto: 5 },
      platina: "amanhã",
    });
    expect(lido.vila).toEqual({
      vistas: { portao: ["ler"], "enfeite:flor": ["cheirar"] },
      enfeites: { flor: [0, 3] },
      carinhos: 0,
      racoes: 9999,
    });
    expect(lido.caso).toEqual({
      pistas: { pegada: "2030-01-01T10:00:00.000Z" },
      marcas: { ana: "suspeito" },
      fios: [["pegada", "beto"]],
      acusacoes: ["ana"],
      resolvido: "2030-01-02T10:00:00.000Z",
    });
    expect(lido.missoes).toEqual({
      recado: {
        aceita: "2030-01-01T10:00:00.000Z",
        base: { cartas: 2, reescritas: 0, carinhos: 0, racoes: 0 },
        visitou: ["portao"],
        enfeites: [],
      },
    });
    expect(lido.trofeus).toEqual({ curiosa: "2030-01-01T10:00:00.000Z" });
    expect(lido.platina).toBeUndefined();
    const muitas = lerJogo({ vila: { enfeites: { flor: Array.from({ length: 900 }, (_, i) => i) } } });
    expect(muitas.vila.enfeites.flor).toHaveLength(200);
  });

  it("tema trocado no meio: o que o documento cita e o tema não tem é ignorado", () => {
    const e = vazio({
      jogo: lerJogo({
        vila: { vistas: { sumido: ["x"] } },
        caso: { pistas: { sumida: "2030-01-01T10:00:00.000Z" }, marcas: { sumido: "suspeito" } },
        missoes: { sumida: { aceita: "2030-01-01T10:00:00.000Z" } },
        trofeus: { sumido: "2030-01-01T10:00:00.000Z" },
      }),
    });
    expect(pistasDoCaso(e, base(0), TEMA).filter((p) => p.achada)).toEqual([]);
    expect(situacaoDasMissoes(e, base(0), TEMA).every((s) => s.fase === "disponivel" || s.fase === "fechada")).toBe(
      true,
    );
    expect(progressoDaPlatina(e, TEMA).ganhos).toBe(0);
    expect(alvosDaVila(e, base(0), TEMA, { feitas: new Set(), presentes: new Set() }).length).toBeGreaterThan(0);
  });
});

describe("lugar de gente e de coisas", () => {
  const vila = distribuirVila(
    Array.from({ length: 12 }, (_, i) => ({ id: `c${i}`, camada: "meio" as const, raio: 1.8 })),
    { raio: 12 },
  );
  const itens = [
    { id: "terreno", raio: 4.2, altura: 0.8, faixa: "fora" as const },
    { id: "quiosque", raio: 0.9, altura: 2, faixa: "dentro" as const },
    { id: "guarita", raio: 0.6, altura: 2.2, perto: "c0", faixa: "fora" as const },
    { id: "fixo", raio: 0.5, altura: 1, em: [3, 30] as const, faixa: "fora" as const },
    { id: "beira", raio: 0.7, altura: 1, faixa: "borda" as const },
  ];
  const postos = distribuirAderecos(itens, { praca: vila.praca, lotes: vila.lotes });
  const de = (id: string) => postos.find((p) => p.id === id);

  it("cada adereço tem um lugar só dele, sempre o mesmo, sem cair em lote nem em outro adereço", () => {
    expect(distribuirAderecos(itens, { praca: vila.praca, lotes: vila.lotes })).toEqual(postos);
    expect(postos.map((p) => p.id)).toEqual(itens.map((i) => i.id));
    for (const a of postos) {
      for (const l of vila.lotes) {
        if (a.id === "guarita" && l.id === "c0") continue;
        expect(Math.hypot(a.x - l.x, a.z - l.z), `${a.id} x ${l.id}`).toBeGreaterThanOrEqual(a.raio + l.raio);
      }
      for (const b of postos) {
        if (a !== b)
          expect(Math.hypot(a.x - b.x, a.z - b.z), `${a.id} x ${b.id}`).toBeGreaterThanOrEqual(a.raio + b.raio);
      }
    }
  });

  it("coisa grande acha lugar; a da praça fica dentro; `perto` cola na construção; `em` é fixo; `borda` vai além das casas", () => {
    const longe = (p: { x: number; z: number } | undefined) => Math.hypot(p?.x ?? 0, p?.z ?? 0);
    expect(longe(de("terreno")) - 4.2).toBeGreaterThan(vila.praca);
    expect(longe(de("quiosque"))).toBeLessThan(vila.praca);
    const c0 = vila.lotes[0];
    const guarita = de("guarita");
    expect(Math.hypot((guarita?.x ?? 0) - (c0?.x ?? 0), (guarita?.z ?? 0) - (c0?.z ?? 0))).toBeLessThan(
      1.8 + 0.6 + 0.5,
    );
    expect(de("fixo")).toMatchObject({ x: 3, z: 30 });
    const ultima = Math.max(...vila.lotes.map((l) => Math.hypot(l.x, l.z) + l.raio));
    expect(longe(de("beira"))).toBeGreaterThan(ultima);
    // Fora da praça, olha para ela: um passo na direção do giro chega mais perto do centro.
    const t = de("terreno");
    if (t) expect(Math.hypot(t.x + Math.sin(t.giro), t.z + Math.cos(t.giro))).toBeLessThan(longe(t));
  });

  it("o personagem fica na frente do posto, e dois no mesmo posto não se empilham", () => {
    const posto = { x: 0, z: -8, giro: 0, raio: 2 };
    const [a, b] = [frenteDoPosto(posto, 0), frenteDoPosto(posto, 1)];
    expect(a.z).toBeGreaterThan(posto.z + 2);
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(1.2);
    expect(a.giro).toBe(0);
  });

  it("o palco leva todos os personagens e adereços, com quem está presente e o objeto das pistas", () => {
    const dados = dadosDoPalco({
      tema: TEMA,
      artes: {},
      feitas: new Set(["portao"]),
      presentes: "todos",
      personagens: new Set(["ana"]),
      aderecos: new Set(["terreno"]),
      pistas: [{ id: "pegada", modelo: "coisa", onde: "terreno" }],
    });
    expect(dados.personagens.map((p) => [p.id, p.presente, p.posto])).toEqual([
      ["ana", true, "banca"],
      ["beto", false, "quiosque"],
      ["caio", false, undefined],
    ]);
    expect(dados.aderecos.map((a) => [a.id, a.presente, a.aliasDe])).toEqual([
      ["quiosque", false, undefined],
      ["terreno", true, undefined],
      ["caixote", false, undefined],
      ["pista-pegada", true, "terreno"],
    ]);
    // O terreno é grande (8 de largura) e tem o lugar dele.
    expect(dados.aderecos[1]?.lote.raio).toBeCloseTo(4);
  });
});

describe("validador: avisos do jogo", () => {
  it("resume o que não tem interação própria e o que pode nunca acontecer", () => {
    const avisos = avisosDoJogo(TEMA, 10).join("\n");
    expect(avisos).toMatch(/sem interação própria.*banca/);
    expect(avisos).toMatch(/sem interação própria.*beto/);
    expect(avisosDoJogo(TEMA, 4).join("\n")).toMatch(/pista "bilhete" libera na carta 9, mas o lote tem 4/);
    expect(avisosDoJogo(temaSchema.parse({ ...TEMA_NEUTRO }), 10)).toEqual([]);
  });

  it("duas pistas no mesmo lugar não são aviso: cada botão diz qual é, e os objetos não se empilham", () => {
    const tema = temaSchema.parse({
      ...BASE,
      modelos: { ...MODELOS, luva: caixa("#555555") },
      caso: {
        ...CASO,
        pistas: [
          { ...CASO.pistas[0], modelo: "luva" },
          { id: "outra", titulo: "Outra coisa caída no chão do terreno", texto: "x", onde: "terreno", modelo: "luva" },
          ...CASO.pistas.slice(1),
        ],
      },
    });
    expect(avisosDoJogo(tema, 10).join("\n")).not.toMatch(/mesmo lugar/);
    const acoes = acoesDoAlvo("terreno", vazio(), base(0), tema).filter((a) => a.tipo === "pista");
    expect(acoes.map((a) => a.rotulo)).toEqual(["Pegada", "Outra coisa caída no chão d…"]);
    expect(acoes.every((a) => a.rotulo.length <= 28)).toBe(true);
    // Com uma só esperando, volta o verbo do caso.
    const depois = aplicarAcaoDoJogo(vazio(), { tipo: "pista", id: "pegada" }, base(0), tema, AGORA).estado;
    expect(acoesDoAlvo("terreno", depois, base(0), tema).find((a) => a.tipo === "pista")?.rotulo).toBe("Investigar");
    const palco = dadosDoPalco({
      tema,
      artes: {},
      feitas: "todas",
      presentes: "todos",
      pistas: [
        { id: "pegada", modelo: "luva", onde: "terreno" },
        { id: "outra", modelo: "luva", onde: "terreno" },
      ],
    });
    const [um, dois] = palco.aderecos.filter((a) => a.aliasDe === "terreno");
    expect(
      Math.hypot((um?.lote.x ?? 0) - (dois?.lote.x ?? 0), (um?.lote.z ?? 0) - (dois?.lote.z ?? 0)),
    ).toBeGreaterThan(0.8);
  });

  it("avisa de missão que pode travar, de troféu por figurinhas e de enfeite que a vila não põe", () => {
    const tema = temaSchema.parse({
      ...BASE,
      mundo: {
        ...MUNDO,
        personagens: [...MUNDO.personagens, { id: "dino", nome: "Dino", modelo: "gente", ate: { cartas: 5 } }],
      },
      missoes: {
        itens: [
          ...MISSOES.itens,
          { id: "escrever", titulo: "Escrever", de: "ana", pedido: ["x"], objetivo: { reescritas: 2 }, feita: ["x"] },
          { id: "some", titulo: "Some", de: "dino", pedido: ["x"], objetivo: { visitar: ["dino"] }, feita: ["x"] },
          {
            id: "muitas",
            titulo: "Muitas",
            de: "ana",
            quando: { cartas: 8 },
            pedido: ["x"],
            objetivo: { cartas: 5 },
            feita: ["x"],
          },
          { id: "comer", titulo: "Comer", de: "ana", pedido: ["x"], objetivo: { racao: 12 }, feita: ["x"] },
        ],
      },
      trofeus: {
        ...TROFEUS,
        itens: [...TROFEUS.itens, { id: "album", titulo: "Álbum", texto: "x", quando: { figurinhas: 2 } }],
      },
    });
    const avisos = avisosDoJogo(tema, 10).join("\n");
    expect(avisos).toMatch(/missão "escrever" pode travar: pede 2 reescritas DEPOIS do aceite/);
    expect(avisos).toMatch(/missão "some" pode travar: quem dá e recebe \("dino"\) vai embora/);
    expect(avisos).toMatch(/missão "some" pode travar: manda visitar quem vai embora/);
    expect(avisos).toMatch(/missão "muitas": pede 5 cartas depois do aceite, mas abre na carta 8 de 10/);
    expect(avisos).toMatch(/missão "comer" pode travar: pede 12 porções/);
    expect(avisos).toMatch(/troféu "album" usa \{figurinhas: 2\}: a conta inclui figurinha que vem de veredito/);
    // O tema de sempre não tem nada disso.
    expect(avisosDoJogo(TEMA, 10).join("\n")).not.toMatch(/pode travar|figurinhas/);
  });

  it("confere a missão de enfeites com o que a vila INTEIRA realmente põe", () => {
    // Uma flor do tamanho de uma casa, na beira de uma praça já tomada: não cabe nenhuma.
    const tema = temaSchema.parse({
      ...BASE,
      modelos: {
        ...MODELOS,
        flor: { pecas: [{ forma: "caixa", tamanho: [40, 1, 40], pos: [0, 0.5, 0], cor: "#f06292" }] },
      },
      mundo: { ...MUNDO, decoracao: [{ modelo: "flor", quantidade: 6, faixa: "dentro", nome: "Flor" }] },
    });
    expect(enfeitesPosicionados(tema, {}).flor).toBe(0);
    const avisos = avisosDoJogo(tema, 10).join("\n");
    expect(avisos).toMatch(/enfeite "flor": a vila não consegue pôr nenhum dos 6/);
    expect(avisos).toMatch(
      /missão "flores" pode travar: pede 3 enfeites "flor" diferentes, mas a vila inteira só põe 0/,
    );
    // No tema de sempre as seis flores cabem.
    expect(enfeitesPosicionados(TEMA, {}).flor).toBe(6);
    expect(avisosDoJogo(TEMA, 10).join("\n")).not.toMatch(/enfeite "flor"/);
  });
});

describe("gravação: duas abas e o que só cresce", () => {
  it("a gravação mais velha não apaga pistas, missões, troféus, vistas nem figurinhas", () => {
    // Aba A: achou a pista, aceitou a missão, ganhou troféu e figurinha.
    let a = fazer(
      vazio(),
      [
        { tipo: "pista", id: "pegada" },
        { tipo: "viu", alvo: "portao", interacao: "ler" },
        { tipo: "aceitar", missao: "recado" },
        { tipo: "pista", id: "recibo" },
        { tipo: "acusar", suspeito: "caio" },
      ],
      1,
    );
    a = { ...conferirTrofeus(a, base(1), TEMA, AGORA).estado, figurinhas: { achado: 2 } };
    // Aba B (velha, aberta antes): só marcou um suspeito e viu outra interação.
    const b = fazer(vazio({ figurinhas: { achado: 1 } }), [
      { tipo: "marca", suspeito: "ana", marca: "suspeito" },
      { tipo: "viu", alvo: "portao", interacao: "bater" },
    ]);
    const docs = salvarNaColecao(salvarNaColecao([], "fulana", a, AGORA), "fulana", b, AGORA);
    const salvo = docs.find((d) => d.id === "fulana")?.estado;
    expect(Object.keys(salvo?.jogo.caso.pistas ?? {}).sort()).toEqual(["pegada", "recibo"]);
    expect(salvo?.jogo.missoes.recado?.aceita).toBeTruthy();
    expect(Object.keys(salvo?.jogo.trofeus ?? {})).toContain("curiosa");
    expect([...(salvo?.jogo.vila.vistas.portao ?? [])].sort()).toEqual(["bater", "ler"]);
    expect(salvo?.figurinhas.achado).toBe(2);
    // As anotações dela são de quem grava por último; o carimbo de inocente volta pela acusação.
    expect(salvo?.jogo.caso.marcas).toEqual({ ana: "suspeito", caio: "inocente" });
    expect(salvo?.jogo.caso.acusacoes).toEqual(["caio"]);
    // Outro avaliador não é tocado.
    expect(salvarNaColecao(docs, "outra", vazio(), AGORA).find((d) => d.id === "fulana")?.estado).toEqual(salvo);
  });

  it("cutscene vista, cena, charada, marco, selo e construção de uma aba não somem quando a aba velha grava", () => {
    const a = vazio({
      casa: "azul",
      cinema: { prologo: { em: "2030-01-05T10:00:00.000Z" } },
      cinemaNaFila: ["cap4"],
      cenas: { c1: { em: "2030-01-05T10:00:00.000Z", fala: "Uma." } },
      charadas: { q: { escolha: 0, certa: true } },
      marcos: [4],
      selos: [{ letterId: "l1", d: "", em: "2030-01-05T10:00:00.000Z" }],
      mundo: { feitas: ["portao", "banca"], barras: {} },
      servidas: 3,
      avancadas: 5,
      estrelas: 2,
      vezes: { enviaria: 4 },
    } as Partial<EstadoDaTemporada>);
    // A aba velha, aberta antes de tudo isso, grava uma preferência.
    const b = vazio({
      som: true,
      cinema: { cap4: { em: "2030-01-05T11:00:00.000Z" } },
      vezes: { enviaria: 1, ideia: 2 },
    });
    const salvo = salvarNaColecao(salvarNaColecao([], "fulana", a, AGORA), "fulana", b, AGORA)[0]!.estado;
    expect(Object.keys(salvo.cinema).sort()).toEqual(["cap4", "prologo"]);
    expect(salvo.cinemaNaFila).toEqual([]); // a que a outra aba viu sai da fila
    expect(Object.keys(salvo.cenas)).toEqual(["c1"]);
    expect(salvo.charadas.q).toMatchObject({ certa: true });
    expect(salvo.marcos).toEqual([4]);
    expect(salvo.selos.map((x) => x.letterId)).toEqual(["l1"]);
    expect(salvo.mundo.feitas).toEqual(["portao", "banca"]);
    expect(salvo).toMatchObject({ casa: "azul", servidas: 3, avancadas: 5, estrelas: 2, aberturaVista: true });
    expect(salvo.vezes).toEqual({ enviaria: 4, ideia: 2 });
    // O que é escolha dela é de quem grava por último.
    expect(salvo.som).toBe(true);
  });

  it("a mesma missão nas duas abas: vale o aceite mais antigo e a entrega", () => {
    const cedo = { aceita: "2030-01-01T10:00:00.000Z", base: { cartas: 1, reescritas: 0, carinhos: 0, racoes: 0 } };
    const tarde = { aceita: "2030-01-02T10:00:00.000Z", base: { cartas: 4, reescritas: 0, carinhos: 0, racoes: 0 } };
    const jogoCom = (missao: object) => lerJogo({ missoes: { recado: missao } });
    const unido = unirJogo(
      jogoCom({ ...tarde, visitou: ["portao"], enfeites: [1], entregue: "2030-01-03T10:00:00.000Z" }),
      jogoCom({ ...cedo, visitou: [], enfeites: [2] }),
    );
    expect(unido.missoes.recado).toEqual({
      ...cedo,
      visitou: ["portao"],
      enfeites: [1, 2],
      entregue: "2030-01-03T10:00:00.000Z",
    });
    // Caso resolvido numa aba continua resolvido; a platina também.
    const resolvido = lerJogo({ caso: { resolvido: "2030-01-03T10:00:00.000Z" }, platina: "2030-01-04T10:00:00.000Z" });
    expect(unirJogo(resolvido, lerJogo({}))).toMatchObject({
      caso: { resolvido: resolvido.caso.resolvido },
      platina: resolvido.platina,
    });
  });
});

describe("missões que não travam", () => {
  it("cartas: o pedido nunca passa do que faltava no lote ao aceitar; com zero, nasce cumprida", () => {
    // Faltam 1 de 10: a missão de 2 cartas vira de 1.
    let e = jogar(vazio(), { tipo: "aceitar", missao: "cartas" }, 9).estado;
    expect(situacaoDasMissoes(e, base(9), TEMA).find((s) => s.missao.id === "cartas")).toMatchObject({
      fase: "aceita",
      feito: 0,
      total: 1,
    });
    expect(situacaoDasMissoes(e, base(10), TEMA).find((s) => s.missao.id === "cartas")?.fase).toBe("cumprida");
    // Aceita com o lote fechado: não falta nenhuma, nasce cumprida e dá para entregar.
    e = jogar(vazio(), { tipo: "aceitar", missao: "cartas" }, 10).estado;
    expect(situacaoDasMissoes(e, base(10), TEMA).find((s) => s.missao.id === "cartas")).toMatchObject({
      fase: "cumprida",
      total: 0,
    });
    expect(jogar(e, { tipo: "entregar", missao: "cartas" }, 10).entregue).toBe("cartas");
    // Com folga, o pedido é o do tema.
    e = jogar(vazio(), { tipo: "aceitar", missao: "cartas" }, 3).estado;
    expect(situacaoDasMissoes(e, base(4), TEMA).find((s) => s.missao.id === "cartas")).toMatchObject({
      feito: 1,
      total: 2,
    });
  });

  it("ração: valem as porções da temporada inteira, antes ou depois do aceite, com ou sem jogo", () => {
    const tema = temaSchema.parse({
      ...BASE,
      missoes: {
        itens: [
          ...MISSOES.itens,
          { id: "comer", titulo: "Comer", de: "ana", pedido: ["x"], objetivo: { racao: 2 }, feita: ["x"] },
        ],
      },
    });
    // Duas porções servidas ANTES de aceitar: a missão já nasce cumprida.
    const e = aplicarAcaoDoJogo(
      vazio({ servidas: 2 }),
      { tipo: "aceitar", missao: "comer" },
      base(3),
      tema,
      AGORA,
    ).estado;
    expect(situacaoDasMissoes(e, base(3), tema).find((s) => s.missao.id === "comer")?.fase).toBe("cumprida");
    expect(vale({ racoes: 2 }, vazio({ servidas: 2 }), base(3), tema)).toBe(true);
    expect(vale({ racoes: 3 }, vazio({ servidas: 2 }), base(3), tema)).toBe(false);
    // O gatilho não precisa do bloco do jogo no documento.
    expect(gatilhoAtingido({ racoes: 1 }, { vezes: {}, charadas: {}, servidas: 1 }, { cartas: 0, total: 10 })).toBe(
      true,
    );
  });

  it("visitar: conta qualquer interação concluída com o alvo depois do aceite", () => {
    const tema = temaSchema.parse({
      ...BASE,
      missoes: {
        itens: [
          ...MISSOES.itens,
          {
            id: "ronda",
            titulo: "Ronda",
            de: "portao",
            pedido: ["Passa em todo mundo."],
            objetivo: { visitar: ["terreno", "ana", "bicho", "quiosque"] },
            feita: ["x"],
          },
        ],
      },
    });
    const ctx = { avaliadas: 3, total: 10, nome: "Fulana", fechadas: 2, agora: AGORA };
    const com = (e: EstadoDaTemporada, acao: AcaoDoJogo) => aplicarEvento(e, { tipo: "jogo", acao }, ctx, tema).estado;
    let e = com(vazio(), { tipo: "aceitar", missao: "ronda" });
    // Achar a pista no terreno conta como estar no terreno.
    e = com(e, { tipo: "pista", id: "pegada" });
    expect(e.jogo.missoes.ronda?.visitou).toEqual(["terreno"]);
    // Ouvir o pedido da Ana (outra missão) conta como visita à Ana.
    e = com(e, { tipo: "aceitar", missao: "recado" });
    expect(e.jogo.missoes.ronda?.visitou).toEqual(["terreno", "ana"]);
    // O carinho no bicho conta como visita a ele.
    e = aplicarEvento(e, { tipo: "carinho", morador: "bicho" }, ctx, tema).estado;
    expect(e.jogo.missoes.ronda?.visitou).toEqual(["terreno", "ana", "bicho"]);
    // Aceitar (depois de abrir o caderno) a missão do quiosque conta para o quiosque.
    e = com(com(e, { tipo: "caderno" }), { tipo: "aceitar", missao: "mimo" });
    expect(situacaoDasMissoes(e, base(2), tema).find((s) => s.missao.id === "ronda")?.fase).toBe("cumprida");
    // A própria missão não conta quem a deu ao aceitar.
    expect(e.jogo.missoes.ronda?.visitou).not.toContain("portao");
  });
});

describe('"todas" só exige o que é certo de alcançar', () => {
  it("fica de fora: alvo que some, alvo e interação que dependem de reescrita ou do resultado de uma charada", () => {
    const tema = temaSchema.parse({
      ...BASE,
      charadas: {
        rotulo: "Charada",
        acertou: "Isso.",
        errou: "Quase.",
        itens: [{ id: "q", depoisDe: 1, pergunta: "?", opcoes: ["a", "b"], certa: 0 }],
      },
      mundo: {
        ...MUNDO,
        construcoes: [
          ...MUNDO.construcoes,
          { id: "oficina", nome: "Oficina", arte: "estrela", quando: { evento: "reescreveu" }, modelo: "casa" },
          {
            id: "premiada",
            nome: "Premiada",
            arte: "estrela",
            quando: { charada: "q", resultado: "certa" },
            modelo: "casa",
          },
          { id: "depois", nome: "Depois", arte: "estrela", quando: { charada: "q" }, modelo: "casa" },
        ],
        personagens: [...MUNDO.personagens, { id: "dino", nome: "Dino", modelo: "gente", ate: { cartas: 5 } }],
        interacoes: {
          ...MUNDO.interacoes,
          oficina: [{ id: "ver", rotulo: "Ver", falas: ["x"] }],
          premiada: [{ id: "ver", rotulo: "Ver", falas: ["x"] }],
          depois: [{ id: "ver", rotulo: "Ver", falas: ["x"] }],
          dino: [{ id: "oi", rotulo: "Oi", falas: ["x"] }],
          terreno: [
            { id: "andar", rotulo: "Andar", falas: ["x"] },
            { id: "raro", rotulo: "Raro", quando: { evento: "reescreveu" }, falas: ["x"] },
          ],
        },
      },
    });
    const conta = interacoesAlcancaveis(tema, undefined).map((i) => `${i.alvo}/${i.id}`);
    expect(conta).toContain("depois/ver");
    expect(conta).toContain("terreno/andar");
    for (const fora of ["oficina/ver", "premiada/ver", "dino/oi", "terreno/raro", "premio/ver"]) {
      expect(conta).not.toContain(fora);
    }
    // Construções: as incertas não entram em "todas".
    const tudo = vazio({ mundo: { feitas: ["portao", "banca", "depois"], barras: {} } });
    expect(vale({ construcoes: "todas" }, tudo, base(10), tema)).toBe(true);
  });
});

describe("textos e chamado do caso", () => {
  it("o esquema aceita quem conta a pista, os textos do caderno e o chamado da acusação", () => {
    const tema = temaSchema.parse({
      ...BASE,
      caso: {
        ...CASO,
        anotar: "Colar no mural",
        contagem: "{n} de {total} no mural",
        pistas: [{ ...CASO.pistas[0], fala: "Eu vi.", quem: "Vizinha" }, ...CASO.pistas.slice(1)],
        acusacao: { ...CASO.acusacao, chamado: "Hora de apontar" },
      },
    });
    expect(tema.caso?.pistas[0]?.quem).toBe("Vizinha");
    expect(tema.caso?.acusacao.chamado).toBe("Hora de apontar");
  });

  it("o motor avisa quando a acusação libera, uma vez, por carta fechada ou por ação do jogo", () => {
    const ctx = (avaliadas: number, fechadas: number) => ({
      avaliadas,
      total: 10,
      nome: "Fulana",
      fechadas,
      agora: AGORA,
    });
    // Uma pista achada na vila; a segunda entra direto no caderno ao fechar a carta 2: libera no "Próxima".
    let e = aplicarEvento(vazio(), { tipo: "jogo", acao: { tipo: "pista", id: "pegada" } }, ctx(0, 0), TEMA).estado;
    const um = aplicarEvento(e, { tipo: "avancou" }, ctx(1, 0), TEMA);
    expect(um.jogo?.acusacaoLiberada).toBeUndefined();
    const dois = aplicarEvento(um.estado, { tipo: "avancou" }, ctx(2, 1), TEMA);
    expect(dois.jogo?.acusacaoLiberada).toBe(true);
    expect(dois.anuncio).toMatch(/A acusação está liberada\./);
    expect(aplicarEvento(dois.estado, { tipo: "avancou" }, ctx(3, 2), TEMA).jogo?.acusacaoLiberada).toBeUndefined();
    // Dentro da vila: a pista que faltava libera a acusação na própria ação.
    e = aplicarEvento(vazio(), { tipo: "jogo", acao: { tipo: "pista", id: "pegada" } }, ctx(1, 1), TEMA).estado;
    const r = aplicarEvento(e, { tipo: "jogo", acao: { tipo: "pista", id: "recibo" } }, ctx(1, 1), TEMA);
    expect(r.jogo?.acusacaoLiberada).toBe(true);
    expect(podeAcusar(r.estado, base(1), TEMA)).toBe(true);
  });

  it("marcador que abre a frase ganha maiúscula; no meio dela, e sozinho, fica como veio", () => {
    const v = { bicho1: "o gatinho", nome: "Fulana" };
    expect(preencherSemSobra("{bicho1} se enroscou em você.", v)).toBe("O gatinho se enroscou em você.");
    expect(preencherSemSobra("Olha só. {bicho1} acordou! {bicho1} quer colo.", v)).toBe(
      "Olha só. O gatinho acordou! O gatinho quer colo.",
    );
    expect(preencherSemSobra("Você fez carinho em {bicho1}.", v)).toBe("Você fez carinho em o gatinho.");
    expect(preencherSemSobra("{bicho1}", v)).toBe("o gatinho");
    expect(preencherSemSobra("{nome}, {bicho1} chegou.", v)).toBe("Fulana, o gatinho chegou.");
  });
});

describe("palco: todo mundo do tema, com quem está presente", () => {
  it("moradores e construções vêm todos (a cena os guarda), marcados com quem já está lá", () => {
    const palco = dadosDoPalco({ tema: TEMA, artes: {}, feitas: new Set(["portao"]), presentes: new Set<string>() });
    expect(palco.construcoes.map((c) => [c.id, c.feita])).toEqual([
      ["portao", true],
      ["banca", false],
      ["premio", false],
    ]);
    expect(palco.moradores.map((m) => [m.id, m.presente])).toEqual([["bicho", false]]);
    expect(dadosDoPalco({ tema: TEMA, artes: {}, feitas: "todas", presentes: "todos" }).moradores[0]?.presente).toBe(
      true,
    );
  });
});
