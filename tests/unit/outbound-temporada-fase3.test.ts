// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  aplicarEvento,
  canecaDe,
  canteiroDe,
  conquistaPronta,
  dataPorExtenso,
  diffPorPalavra,
  estrelasAte,
  exigenciasDaConquista,
  itensDoCloset,
  juntarNomes,
  lerBichos,
  lerCortes,
  lerEstado,
  limparNome,
  luzesDoMar,
  marAceso,
  nomesDosBichos,
  palavrasCortadas,
  TEMA_NEUTRO,
  temaSchema,
  totalCortado,
  visualDoMork,
  type EstadoDaTemporada,
  type Tema,
} from "../../src/lib/outbound/temporada";

/** Fase 3 das temporadas (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal. */

const TEMA: Tema = temaSchema.parse({
  ...TEMA_NEUTRO,
  figurinhas: [
    ...TEMA_NEUTRO.figurinhas,
    { id: "arquivo", nome: "Arquivo", como: "x", arte: "estrela" },
    { id: "pausa", nome: "Pausa", como: "x", arte: "estrela" },
    { id: "trio", nome: "Trio", como: "x", arte: "estrela", rara: true },
    { id: "chefe", nome: "Chefe", como: "x", arte: "estrela", rara: true },
    { id: "laco", nome: "Laço", como: "x", arte: "estrela" },
  ],
  eventos: {
    ...TEMA_NEUTRO.eventos,
    nao_enviaria: { efeito: "surge", figurinha: "arquivo", falas: ["Arquivado."] },
    alimentou: { efeito: "chuva", falas: ["Quem agradece é {bicho1}."] },
  },
  marcos: [{ cartas: 4, titulo: "Quatro.", reacao: { efeito: "surge", falas: ["Marco!"] } }],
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
  bastao: {
    titulo: "Balance",
    instrucao: "x",
    pronto: "Pronto",
    cor: "#7b3fe4",
    fraseFinal: "Fim.",
    estrelas: { total: 7, aCada: 2, nome: "Estrelas" },
  },
  closet: {
    rotuloBotao: "Closet",
    titulo: "Closet",
    interjeicao: "Uau!",
    itens: [
      { id: "laco", nome: "Laço", figurinha: "laco", arte: "estrela" },
      { id: "chibi", nome: "Chibi", figurinha: "versao", chibi: true },
    ],
  },
  caneca: {
    rotulo: "Caneca",
    aCada: 4,
    conquista: {
      titulo: "Três coisas",
      figurinha: "trio",
      exige: { figurinhas: ["arquivo", "pausa"], canecasCheias: 1 },
      itens: ["arquivo", "pausa", "caneca"],
    },
  },
  caneta: {
    rotulo: "Editora",
    contador: "palavras salvas",
    limiar: 10,
    selo: { titulo: "Chefe!", figurinha: "chefe" },
  },
});

const ctx = (avaliadas: number, total = 16) => ({ avaliadas, total, nome: "Marina" });
const vazio = (): EstadoDaTemporada => lerEstado({});

describe("estrelas e bastão de luz", () => {
  it("uma estrela a cada N cartas, até o total; nunca diminui", () => {
    expect(estrelasAte(0, { total: 7, aCada: 2 })).toBe(0);
    expect(estrelasAte(5, { total: 7, aCada: 2 })).toBe(2);
    expect(estrelasAte(40, { total: 7, aCada: 2 })).toBe(7);
    expect(estrelasAte(10, undefined)).toBe(0);
    const r = aplicarEvento(vazio(), { tipo: "avancou" }, ctx(4), TEMA);
    expect(r.estado.estrelas).toBe(2);
    expect(r.anuncio).toContain("Estrelas 2 de 7.");
    expect(r.bastao).toBe(true);
    const desfez = aplicarEvento(r.estado, { tipo: "avancou" }, ctx(1), TEMA);
    expect(desfez.estado.estrelas).toBe(2);
    expect(desfez.bastao).toBeUndefined();
  });

  it("o mar acende proporcional às balançadas; luzes determinísticas", () => {
    expect(marAceso(3, 6)).toBe(0.5);
    expect(marAceso(9, 6)).toBe(1);
    expect(luzesDoMar(20)).toEqual(luzesDoMar(20));
    expect(luzesDoMar(20).every((l) => l.x >= 0 && l.x <= 100 && l.y >= 0 && l.y <= 100)).toBe(true);
  });
});

describe("closet do MORK", () => {
  it("item só destrava com a figurinha; visual vestido só vale destravado", () => {
    expect(itensDoCloset(vazio(), TEMA).map((x) => x.livre)).toEqual([false, false]);
    const comLaco = { ...vazio(), figurinhas: { laco: 1 }, visual: "laco" };
    expect(visualDoMork(comLaco, TEMA)?.id).toBe("laco");
    expect(visualDoMork({ ...comLaco, visual: "chibi" }, TEMA)).toBeUndefined();
  });

  it("vestido de chibi: a reescrita ganha a interjeição do tema", () => {
    const e = { ...vazio(), figurinhas: { versao: 1 }, visual: "chibi" };
    const r = aplicarEvento(e, { tipo: "reescreveu" }, ctx(1), TEMA);
    expect(r.fala.startsWith("Uau! ")).toBe(true);
  });
});

describe("bichinhos com nome", () => {
  it("nome limpo e curto, sem marcação nem chaves", () => {
    expect(limparNome("  <b>Mingau</b>  ")).toBe("bMingau/b");
    expect(limparNome("{nome}")).toBe("nome");
    expect(limparNome("a".repeat(50))).toHaveLength(20);
    expect(lerBichos(["Mingau", 3, "Paçoca", "x", "y"])).toEqual(["Mingau", "", "Paçoca"]);
  });

  it("nomes nas falas; sem nome, o jeito padrão do tema", () => {
    expect(nomesDosBichos({ bichos: [] }, TEMA)).toEqual({
      bichos: "o gatinho e o cachorrinho",
      bicho1: "o gatinho",
      bicho2: "o cachorrinho",
    });
    expect(nomesDosBichos({ bichos: ["Mingau", ""] }, TEMA).bichos).toBe("Mingau e o cachorrinho");
    const e = { ...vazio(), bichos: ["Mingau", "Paçoca"] };
    const r = aplicarEvento(e, { tipo: "alimentou" }, ctx(1), { ...TEMA, bichinhos: TEMA.bichinhos });
    expect(r.fala).toBe("Quem agradece é Mingau.");
    expect(juntarNomes(["A", "B", "C"])).toBe("A, B e C");
    expect(dataPorExtenso(new Date(2026, 11, 11))).toBe("11 de dezembro de 2026");
  });
});

describe("canteiro e caneca", () => {
  it("uma muda por carta avaliada; reescrita é dourada", () => {
    expect(
      canteiroDe([{ avaliada: true }, { avaliada: true, reescrita: true }, { avaliada: false, reescrita: true }]),
    ).toEqual(["muda", "dourada", "vazio"]);
  });

  it("a caneca enche a cada 4 cartas", () => {
    expect(canecaDe(0, 4)).toEqual({ cheias: 0, nivel: 0 });
    expect(canecaDe(6, 4)).toEqual({ cheias: 1, nivel: 0.5 });
  });

  it("a conquista exige as três coisas e vem uma vez, com a figurinha", () => {
    // O marco das 4 cartas já foi comemorado (quem chega à carta 5 passou por ele).
    const so2 = { ...vazio(), marcos: [4], figurinhas: { arquivo: 1, pausa: 1 } };
    expect(exigenciasDaConquista(so2, 3, TEMA)).toEqual([true, true, false]);
    expect(conquistaPronta(so2, 3, TEMA)).toBe(false);
    expect(conquistaPronta(so2, 4, TEMA)).toBe(true);
    const r = aplicarEvento(so2, { tipo: "avancou" }, ctx(5), TEMA);
    expect(r.novas.map((f) => f.id)).toContain("trio");
    expect(r.anuncio).toContain("Três coisas");
    expect(r.fala).toBe("Três coisas");
    expect(conquistaPronta(r.estado, 8, TEMA)).toBe(false);
    // A última exigência pode ser o caso arquivado: vem no mesmo clique.
    const r2 = aplicarEvento({ ...vazio(), figurinhas: { pausa: 1 } }, { tipo: "nao_enviaria" }, ctx(4), TEMA);
    expect(r2.novas.map((f) => f.id)).toEqual(["arquivo", "trio"]);
  });
});

describe("caneta vermelha: diff por palavra, só visual", () => {
  it("marca no original o que ela cortou (pontuação e caixa não contam)", () => {
    const d = diffPorPalavra("Oi Ana, tudo bem? Vi que a loja abriu.", "oi ana tudo bem? A loja abriu.");
    expect(d.filter((p) => p.removida).map((p) => p.texto)).toEqual(["Vi", "que"]);
    expect(d.map((p) => p.texto + p.espaco).join("")).toBe("Oi Ana, tudo bem? Vi que a loja abriu.");
    expect(palavrasCortadas("a b c", "a b c d")).toBe(0);
    expect(palavrasCortadas("a b c", "")).toBe(3);
  });

  it("texto enorme não trava (comparação por contagem)", () => {
    const grande = Array.from({ length: 2000 }, (_, i) => `p${i % 50}`).join(" ");
    expect(palavrasCortadas(grande, grande)).toBe(0);
  });

  it("palavras salvas por carta (a última versão vale) e o selo ao passar do limiar", () => {
    let e = vazio();
    let r = aplicarEvento(e, { tipo: "reescreveu", cortes: { letterId: "a", palavras: 6 } }, ctx(1), TEMA);
    e = r.estado;
    expect(totalCortado(e.cortes)).toBe(6);
    expect(r.novas.map((f) => f.id)).not.toContain("chefe");
    r = aplicarEvento(e, { tipo: "reescreveu", cortes: { letterId: "a", palavras: 4 } }, ctx(1), TEMA);
    expect(totalCortado(r.estado.cortes)).toBe(4);
    r = aplicarEvento(r.estado, { tipo: "reescreveu", cortes: { letterId: "b", palavras: 7 } }, ctx(2), TEMA);
    expect(r.novas.map((f) => f.id)).toContain("chefe");
    expect(r.anuncio).toContain("Chefe!");
    expect(lerCortes({ a: 3, "../x": 2, b: "4", c: 0, d: 9999 })).toEqual({ a: 3, d: 5000 });
  });
});

describe("persistência da fase 3", () => {
  it("estrelas, visual, nomes e cortes voltam do store com defesa", () => {
    const lido = lerEstado({ estrelas: 99, visual: "Laço!", bichos: ["<Mingau>"], cortes: { a: 2 } });
    expect(lido.estrelas).toBe(12);
    expect(lido.visual).toBeUndefined();
    expect(lido.bichos).toEqual(["Mingau"]);
    expect(lido.cortes).toEqual({ a: 2 });
    expect(lerEstado({ visual: "laco" }).visual).toBe("laco");
  });
});
