// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  abrirPresente,
  aplicarEvento,
  CAMINHO_RE,
  caminhoDoTraco,
  comprimento,
  fichasDoQuadro,
  fioEntre,
  guardarSelo,
  inicioDaVista,
  lerEstado,
  lerPosicoes,
  lerSelos,
  limitarNoQuadro,
  linhasDoQuadro,
  MAPA,
  MAX_SELOS,
  moverFicha,
  pegadas,
  pontosDoMapa,
  posicaoPadrao,
  presenteDe,
  QUADRO,
  salvarNaColecao,
  simplificar,
  suavizar,
  TEMA_NEUTRO,
  temaSchema,
  TEMPORADA_VAZIA,
  TRACO,
  tracoValido,
  trilhaDoMapa,
  type CartaParaQuadro,
  type EstadoDaTemporada,
  type PontoDoTraco,
  type Tema,
} from "../../src/lib/outbound/temporada";

/** Fase 2 das temporadas (docs/TEMPORADAS.md): mapa, quadro, selo e paraquedas. Tema FICTÍCIO; nada pessoal. */

const TEMA: Tema = temaSchema.parse({
  ...TEMA_NEUTRO,
  figurinhas: [...TEMA_NEUTRO.figurinhas, { id: "extra", nome: "Extra", como: "Abrir um presente", arte: "estrela" }],
  marcos: [{ cartas: 4, titulo: "Quatro.", reacao: { efeito: "surge", arte: "estrela", falas: [] } }],
  doacao: {
    kgPorAvaliacao: 1,
    kgPorReescrita: 0.5,
    rotuloContador: "de ração",
    comoFunciona: "x",
    fraseFinal: "y",
    campoOng: { rotulo: "ONG", placeholder: "nome" },
  },
  selo: {
    titulo: "Sele",
    instrucao: "Desenhe.",
    selar: "Selar",
    selarSemDesenhar: "Selar sem desenhar",
    pular: "Pular",
    nomeDoAlbum: "Álbum de selos",
    arte: "estrela",
  },
  paraquedas: {
    rotulo: "Presente!",
    abrir: "Abrir",
    abertura: "Boa sorte, {nome}.",
    bilhetes: ["Bilhete A {n}.", "Bilhete B {n}."],
    fim: "Fim, {nome}.",
    figurinha: "extra",
    kg: "+{kg} já contam.",
  },
});

const ctx = (avaliadas: number, total = 8) => ({ avaliadas, total, nome: "Marina" });
const vazio = (): EstadoDaTemporada => lerEstado({});

describe("mapa: geometria determinística", () => {
  it("um ponto por carta, dentro do pergaminho, sempre iguais", () => {
    const p = pontosDoMapa(14);
    expect(p).toHaveLength(14);
    expect(pontosDoMapa(14)).toEqual(p);
    for (const { x, y } of p) {
      expect(x).toBeGreaterThanOrEqual(MAPA.margem - 1);
      expect(x).toBeLessThanOrEqual(MAPA.largura - MAPA.margem + 1);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(MAPA.altura);
    }
    expect(pontosDoMapa(0)).toEqual([]);
  });

  it("trilha passa por todos; pegadas alternam os pés até o alvo; a vista não passa da borda", () => {
    const p = pontosDoMapa(6);
    const d = trilhaDoMapa(p);
    expect(d.startsWith(`M${p[0]?.x} ${p[0]?.y}`)).toBe(true);
    expect(d.match(/Q/g)).toHaveLength(5);
    const passos = pegadas({ x: 0, y: 0 }, { x: 100, y: 0 }, 6);
    expect(passos).toHaveLength(6);
    expect(passos.map((x) => x.lado)).toEqual(["d", "e", "d", "e", "d", "e"]);
    expect(passos.every((x) => x.x > 0 && x.x < 100)).toBe(true);
    expect(inicioDaVista({ x: 50, y: 0 }, 600)).toBe(0);
    expect(inicioDaVista({ x: MAPA.largura, y: 0 }, 600)).toBe(MAPA.largura - 600);
    expect(inicioDaVista(undefined, 600)).toBe(0);
  });
});

describe("quadro: episódios e posições", () => {
  const cartas: CartaParaQuadro[] = [
    { id: "a", empresa: "Vintástico", assunto: "sobre o bazar", gatilho: "abriu loja nova", ideia: "clube do bazar" },
    { id: "b", empresa: "Padaria Sol", assunto: "fornada", gatilho: "contratando" },
  ];
  const textos = {
    episodio: "Episódio {n}: O caso {empresa}",
    pistas: { gatilho: "Gatilho", ideia: "Ideia", assunto: "Assunto" },
  };

  it("uma ficha por carta avaliada, na ordem dela, com o título do episódio e as pistas", () => {
    const f = fichasDoQuadro(cartas, ["b", "a", "fantasma"], {}, textos);
    expect(f.map((x) => x.titulo)).toEqual(["Episódio 1: O caso Padaria Sol", "Episódio 2: O caso Vintástico"]);
    expect(f[0]?.pistas.map((p) => p.tipo)).toEqual(["gatilho", "assunto"]);
    expect(f[1]?.pistas.map((p) => p.tipo)).toEqual(["gatilho", "ideia", "assunto"]);
    expect(f[0]?.pos).toEqual(posicaoPadrao(0, 2));
  });

  it("posição salva vale (e é limitada); mover nunca sai do quadro", () => {
    const f = fichasDoQuadro(cartas, ["a"], { a: { x: 5, y: -3 } }, textos);
    expect(f[0]?.pos).toEqual({ x: QUADRO.xMax, y: QUADRO.yMin });
    expect(moverFicha({ x: 0.5, y: 0.5 }, 1, 1)).toEqual({ x: QUADRO.xMax, y: QUADRO.yMax });
    expect(limitarNoQuadro({ x: 0.3333333, y: 0.1 })).toEqual({ x: 0.333, y: 0.1 });
    for (let i = 0; i < 30; i += 1) expect(limitarNoQuadro(posicaoPadrao(i, 30))).toEqual(posicaoPadrao(i, 30));
    // Grade sem sobrepor: mesma coluna, linhas seguidas ficam a mais de 0,15 do quadro.
    expect(posicaoPadrao(4, 16).y - posicaoPadrao(0, 16).y > 0.15).toBe(true);
    expect(linhasDoQuadro(16)).toBe(4);
    expect(linhasDoQuadro(0)).toBe(1);
  });

  it("fio com barriga entre dois alfinetes; posições lidas com defesa", () => {
    expect(fioEntre({ x: 0, y: 0 }, { x: 100, y: 0 })).toBe("M0 0 Q50 18 100 0");
    expect(
      lerPosicoes({ a: { x: 0.5, y: 0.5 }, "../x": { x: 0.1, y: 0.1 }, b: { x: "1", y: 0 }, c: { x: NaN, y: 0 } }),
    ).toEqual({ a: { x: 0.5, y: 0.5 } });
    expect(lerPosicoes([1, 2])).toEqual({});
  });
});

describe("selo: traço tolerante", () => {
  const linha = (n: number, passo: number): PontoDoTraco[] =>
    Array.from({ length: n }, (_, i) => ({ x: 20 + i * passo, y: 120 }));

  it("qualquer traço com comprimento e pontos mínimos vale; rabisco curto não", () => {
    expect(tracoValido(linha(20, 6))).toBe(true);
    expect(tracoValido(linha(4, 40))).toBe(false);
    expect(tracoValido(linha(20, 1))).toBe(false);
    expect(comprimento(linha(3, 10))).toBe(20);
  });

  it("simplifica pontos colados, corta no máximo e suaviza sem mexer nas pontas", () => {
    const denso = Array.from({ length: 1000 }, (_, i) => ({ x: (i * 0.3) % TRACO.lado, y: i % 2 }));
    const s = simplificar(denso);
    expect(s.length).toBeLessThanOrEqual(TRACO.maxPontos);
    const suave = suavizar([
      { x: 0, y: 0 },
      { x: 10, y: 30 },
      { x: 20, y: 0 },
    ]);
    expect(suave[0]).toEqual({ x: 0, y: 0 });
    expect(suave[1]).toEqual({ x: 10, y: 10 });
    expect(suave[2]).toEqual({ x: 20, y: 0 });
  });

  it("o caminho salvo é só M/L com números dentro da caixa", () => {
    const d = caminhoDoTraco([
      { x: -5, y: 10 },
      { x: 300, y: 20.123 },
    ]);
    expect(d).toBe(`M0 10 L${TRACO.lado} 20.1`);
    expect(CAMINHO_RE.test(d)).toBe(true);
    expect(CAMINHO_RE.test('M0 0 L1 1" onload="x')).toBe(false);
  });

  it("um selo por carta; selar de novo troca a página; leitura com defesa e limite", () => {
    const um = guardarSelo([], { letterId: "a", d: "M0 0 L10 10", em: "2026-12-11T10:00:00.000Z" });
    const dois = guardarSelo(um, { letterId: "a", d: "", em: "2026-12-11T11:00:00.000Z" });
    expect(dois).toEqual([{ letterId: "a", d: "", em: "2026-12-11T11:00:00.000Z" }]);
    expect(
      lerSelos([
        { letterId: "a", d: "M0 0 L1 1", em: "2026-12-11T10:00:00.000Z" },
        { letterId: "b", d: "<script>", em: "2026-12-11T10:00:00.000Z" },
        { letterId: "c", d: "", em: "ontem" },
      ]),
    ).toHaveLength(1);
    const muitos = Array.from({ length: MAX_SELOS + 5 }, (_, i) => ({
      letterId: `l${i}`,
      d: "",
      em: "2026-12-11T10:00:00.000Z",
    }));
    expect(lerSelos(muitos)).toHaveLength(MAX_SELOS);
  });
});

describe("paraquedas: presentes dos momentos fortes", () => {
  it("abertura e fim trazem os bilhetes do tema", () => {
    expect(presenteDe("abertura", vazio(), TEMA, { nome: "Marina" })).toMatchObject({
      tipo: "bilhete",
      texto: "Boa sorte, Marina.",
    });
    expect(presenteDe("fim", vazio(), TEMA, { nome: "Marina" })?.texto).toBe("Fim, Marina.");
  });

  it("reescrita rara: o kg é o da regra REAL da doação, nunca um bônus", () => {
    const p = presenteDe("rara", vazio(), TEMA);
    expect(p).toMatchObject({ tipo: "kg", texto: "+0,5 kg já contam." });
    const semDoacao = { ...TEMA, doacao: undefined };
    expect(presenteDe("rara", vazio(), semDoacao)?.tipo).not.toBe("kg");
  });

  it("marco: a figurinha extra uma vez só; depois, os bilhetes da lista EM ORDEM", () => {
    const p1 = presenteDe("marco", vazio(), TEMA);
    expect(p1?.tipo).toBe("figurinha");
    let e = abrirPresente(vazio(), p1 ?? { origem: "marco", tipo: "bilhete", texto: "" });
    expect(e.figurinhas.extra).toBe(1);
    expect(e.presentesAbertos).toBe(1);
    // A figurinha extra não gastou bilhete: o primeiro da lista é o 1.
    expect(e.bilhetesLidos).toBe(0);
    const lidos: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const p = presenteDe("marco", e, TEMA);
      expect(p).toMatchObject({ tipo: "bilhete", daLista: true });
      lidos.push(p!.texto);
      e = abrirPresente(e, p!);
    }
    // 1º, 2º e, acabada a lista, de volta ao 1º (o {n} segue contando).
    expect(lidos).toEqual(["Bilhete A 1.", "Bilhete B 2.", "Bilhete A 3."]);
    expect(e.bilhetesLidos).toBe(3);
    expect(e.presentesAbertos).toBe(4);
  });

  it("o presente de kg, a abertura e o fim com texto próprio não gastam bilhete da lista", () => {
    let e = vazio();
    for (const origem of ["abertura", "rara", "fim"] as const) {
      const p = presenteDe(origem, e, TEMA, { nome: "Marina" });
      expect(p?.daLista).toBeUndefined();
      e = abrirPresente(e, p!);
    }
    expect(e.presentesAbertos).toBe(3);
    expect(e.bilhetesLidos).toBe(0);
    // Reescrita depois disso (com a figurinha extra já colada): ainda o kg; marco: o PRIMEIRO bilhete.
    e = { ...e, figurinhas: { extra: 1 } };
    expect(presenteDe("rara", e, TEMA)?.tipo).toBe("kg");
    expect(presenteDe("marco", e, TEMA)?.texto).toBe("Bilhete A 1.");
    // Sem texto próprio, a abertura e o fim usam a lista (e aí gastam um).
    const semProprios = temaSchema.parse({
      ...TEMA,
      paraquedas: { ...TEMA.paraquedas, abertura: undefined, fim: undefined },
    });
    const abertura = presenteDe("abertura", vazio(), semProprios);
    expect(abertura).toMatchObject({ texto: "Bilhete A 1.", daLista: true });
    expect(presenteDe("fim", abrirPresente(vazio(), abertura!), semProprios)?.texto).toBe("Bilhete B 2.");
  });

  it("os bilhetes aceitam os marcadores da temporada (casa, bichos, charadas)", () => {
    const tema = temaSchema.parse({
      ...TEMA,
      paraquedas: {
        ...TEMA.paraquedas,
        abertura: "{nome} da {casa}.",
        bilhetes: ["Pista {n}: {charadasCertas} de {charadasTotal}, com {bichos}."],
        fim: "Fim: {charadasCertas} de {charadasTotal}.",
      },
    });
    const valores = { nome: "Marina", casa: "Casa Azul", bichos: "Mel e Paçoca", charadasCertas: 2, charadasTotal: 3 };
    const e = { ...vazio(), figurinhas: { extra: 1 } };
    expect(presenteDe("abertura", e, tema, valores)?.texto).toBe("Marina da Casa Azul.");
    expect(presenteDe("marco", e, tema, valores)?.texto).toBe("Pista 1: 2 de 3, com Mel e Paçoca.");
    expect(presenteDe("fim", e, tema, valores)?.texto).toBe("Fim: 2 de 3.");
  });

  it("tema sem paraquedas, ou momento desligado: nada desce", () => {
    expect(presenteDe("marco", vazio(), TEMA_NEUTRO)).toBeNull();
    const desligado = temaSchema.parse({
      ...TEMA,
      paraquedas: { ...TEMA.paraquedas, quando: { marco: false, rara: true, fim: true, abertura: true } },
    });
    expect(presenteDe("marco", vazio(), desligado)).toBeNull();
  });

  it("o motor marca os momentos fortes: abertura, marco, figurinha rara (só a primeira) e fim", () => {
    let e = vazio();
    expect(aplicarEvento(e, { tipo: "abriu" }, ctx(0), TEMA).presente).toBe("abertura");
    const r1 = aplicarEvento(e, { tipo: "reescreveu" }, ctx(1), TEMA);
    expect(r1.presente).toBe("rara");
    e = r1.estado;
    expect(aplicarEvento(e, { tipo: "reescreveu" }, ctx(2), TEMA).presente).toBeUndefined();
    expect(aplicarEvento(e, { tipo: "avancou" }, ctx(4), TEMA).presente).toBe("marco");
    expect(aplicarEvento(e, { tipo: "avancou" }, ctx(3), TEMA).presente).toBeUndefined();
    expect(aplicarEvento(e, { tipo: "avancou" }, ctx(8), TEMA).presente).toBe("fim");
    expect(aplicarEvento(e, { tipo: "enviaria" }, ctx(1), TEMA).presente).toBeUndefined();
  });
});

describe("persistência da fase 2 (só experiência)", () => {
  it("quadro, selos e presentes voltam do store com defesa; o vazio tem tudo zerado", () => {
    expect(TEMPORADA_VAZIA.quadro).toEqual({});
    expect(TEMPORADA_VAZIA.selos).toEqual([]);
    expect(TEMPORADA_VAZIA.presentesAbertos).toBe(0);
    const lido = lerEstado({
      quadro: { a: { x: 0.2, y: 0.3 }, b: "x" },
      selos: [{ letterId: "a", d: "M0 0 L5 5", em: "2026-12-11T10:00:00.000Z" }, { letterId: 3 }],
      presentesAbertos: 2.7,
    });
    expect(lido.quadro).toEqual({ a: { x: 0.2, y: 0.3 } });
    expect(lido.selos).toHaveLength(1);
    expect(lido.presentesAbertos).toBe(2);
    expect(lerEstado({ presentesAbertos: -4 }).presentesAbertos).toBe(0);
    const docs = salvarNaColecao([], "marina", lido, new Date("2026-12-11T12:00:00Z"));
    expect(docs[0]?.estado.quadro).toEqual({ a: { x: 0.2, y: 0.3 } });
    expect(JSON.stringify(docs)).not.toMatch(/veredito|assunto|ideia/);
  });
});
