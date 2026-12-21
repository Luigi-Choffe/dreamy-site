// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  acessorioDoMork,
  aplicarEvento,
  DURACAO,
  duracaoDe,
  entrarNaFila,
  PRIORIDADE,
  prioridadeDe,
  restanteAoChegar,
  dadosDaDoacao,
  falaDaVez,
  formatarKg,
  horaDaPausa,
  kgDoados,
  lerEstado,
  porcoesNaBolsa,
  preencher,
  progressoDoAlbum,
  salvarNaColecao,
  sanearSvg,
  TEMA_NEUTRO,
  temaSchema,
  temporadaAtiva,
  TEMPORADA_VAZIA,
  type NaFila,
  type Tema,
} from "../../src/lib/outbound/temporada";
import { carregarTema, validarTemaLocal } from "../../src/lib/outbound/temporada/local";

/** Temporadas do Calibrador (docs/TEMPORADAS.md). Tema FICTÍCIO de teste; nada pessoal. */

const TEMA: Tema = temaSchema.parse({
  ...TEMA_NEUTRO,
  nome: "Temporada de teste",
  casas: [{ id: "azul", nome: "Casa Azul", lema: "Lema azul.", acento: "#2f4a6b", suave: "#e3ebf4" }],
  figurinhas: [
    ...TEMA_NEUTRO.figurinhas,
    { id: "quatro", nome: "Quatro", como: "Avaliar 4 cartas", arte: "estrela" },
    { id: "porcao", nome: "Porção", como: "Servir a primeira porção", arte: "coracao" },
  ],
  marcos: [
    {
      cartas: 4,
      titulo: "Quatro cartas, {nome}.",
      acessorio: "estrela",
      reacao: { efeito: "surge", arte: "estrela", figurinha: "quatro", falas: ["Pontos para a {casa}!"] },
    },
  ],
  pausa: {
    titulo: "Pausa",
    texto: "Respira.",
    aceitar: "Aceitar",
    recusar: "Seguir",
    reacao: { efeito: "surge", falas: [] },
  },
  bichinhos: {
    artes: [{ arte: "coracao" }],
    botao: "Servir",
    porcao: { singular: "porção", plural: "porções" },
    figurinhas: [{ servidas: 1, figurinha: "porcao" }],
    adotados: "Adotados.",
    rotuloAdotados: "adotados",
  },
  doacao: {
    kgPorAvaliacao: 1,
    kgPorReescrita: 0.5,
    rotuloContador: "de ração",
    comoFunciona: "{kgAvaliacao} por carta, {kgReescrita} por reescrita.",
    fraseFinal: "Vão {kg}.",
    campoOng: { rotulo: "ONG", placeholder: "nome" },
  },
});

const ctx = (avaliadas: number, total = 16) => ({ avaliadas, total, nome: "Marina" });

describe("quem tem temporada", () => {
  it("todo avaliador menos o Luigi, só no modo carta única", () => {
    expect(temporadaAtiva("luigi", false)).toBe(false);
    expect(temporadaAtiva("marina", false)).toBe(true);
    expect(temporadaAtiva("marina", true)).toBe(false);
  });
});

describe("motor: eventos viram reações declaradas", () => {
  it("cada ação da avaliação dá a reação, a fala e a figurinha do tema (uma vez no álbum)", () => {
    const um = aplicarEvento(TEMPORADA_VAZIA, { tipo: "enviaria" }, ctx(1), TEMA);
    expect(um.reacao?.efeito).toBe("voo");
    expect(um.fala).toBe("Anotado: essa você enviaria.");
    expect(um.novas.map((f) => f.id)).toEqual(["enviou"]);
    expect(um.anuncio).toBe("Figurinha nova: Enviaria.");
    const dois = aplicarEvento(um.estado, { tipo: "enviaria" }, ctx(2), TEMA);
    expect(dois.novas).toEqual([]);
    expect(dois.estado.figurinhas.enviou).toBe(2);
    expect(dois.fala).toBe("Mais uma aprovada por você.");
    const reescrita = aplicarEvento(TEMPORADA_VAZIA, { tipo: "reescreveu" }, ctx(1), TEMA);
    expect(reescrita.anuncio).toBe("Figurinha rara: Sua versão.");
  });

  it("marco a cada N cartas: uma vez só, com marcadores preenchidos e acessório do MORK", () => {
    const comCasa = aplicarEvento(TEMPORADA_VAZIA, { tipo: "abriu", casa: "azul" }, ctx(0), TEMA).estado;
    expect(comCasa).toMatchObject({ aberturaVista: true, casa: "azul" });
    const m = aplicarEvento(comCasa, { tipo: "avancou" }, ctx(4), TEMA);
    expect(m.marco?.cartas).toBe(4);
    expect(m.fala).toBe("Pontos para a Casa Azul!");
    expect(m.anuncio).toContain("Quatro cartas, Marina.");
    expect(acessorioDoMork(m.estado, TEMA)).toBe("estrela");
    expect(aplicarEvento(m.estado, { tipo: "avancou" }, ctx(4), TEMA).marco).toBeUndefined();
    expect(aplicarEvento(comCasa, { tipo: "avancou" }, ctx(3), TEMA).reacao).toBeUndefined();
  });

  it("pausa na metade, uma vez; sem pausa no tema, nunca", () => {
    expect(horaDaPausa(TEMPORADA_VAZIA, ctx(7), TEMA)).toBe(false);
    const r = aplicarEvento(TEMPORADA_VAZIA, { tipo: "avancou" }, ctx(8), TEMA);
    expect(r.oferecerPausa).toBe(true);
    const aceita = aplicarEvento(r.estado, { tipo: "pausa", aceitou: true }, ctx(8), TEMA);
    expect(aceita.estado.pausaOferecida).toBe(true);
    expect(horaDaPausa(aceita.estado, ctx(9), TEMA)).toBe(false);
    expect(horaDaPausa(TEMPORADA_VAZIA, ctx(8), TEMA_NEUTRO)).toBe(false);
  });

  it("bolsa de porções: uma por carta avaliada; servir sem porção não faz nada", () => {
    expect(porcoesNaBolsa(TEMPORADA_VAZIA, 3)).toBe(3);
    const vazia = aplicarEvento(TEMPORADA_VAZIA, { tipo: "alimentou" }, ctx(0), TEMA);
    expect(vazia.estado.servidas).toBe(0);
    expect(vazia.fala).toMatch(/bolsa está vazia/);
    const serve = aplicarEvento(TEMPORADA_VAZIA, { tipo: "alimentou" }, ctx(2), TEMA);
    expect(serve.estado.servidas).toBe(1);
    expect(serve.novas.map((f) => f.id)).toEqual(["porcao"]);
    expect(porcoesNaBolsa(serve.estado, 2)).toBe(1);
    // Sem bichinhos no tema, servir não existe.
    expect(aplicarEvento(TEMPORADA_VAZIA, { tipo: "alimentou" }, ctx(2), TEMA_NEUTRO).estado.servidas).toBe(0);
  });

  it("álbum, ONG e som", () => {
    expect(progressoDoAlbum({ figurinhas: { enviou: 1, quatro: 2 } }, TEMA)).toEqual({ tem: 2, total: 8 });
    const ong = aplicarEvento(TEMPORADA_VAZIA, { tipo: "ong", nome: "  ONG   de   Teste " }, ctx(0), TEMA);
    expect(ong.estado.ong).toBe("ONG de Teste");
    expect(aplicarEvento(ong.estado, { tipo: "ong", nome: "" }, ctx(0), TEMA).estado).not.toHaveProperty("ong");
    expect(aplicarEvento(TEMPORADA_VAZIA, { tipo: "som", ligado: true }, ctx(0), TEMA).estado.som).toBe(true);
  });

  it("falas em rodízio e marcadores", () => {
    expect(falaDaVez(["a {nome}", "b"], 3, { nome: "X" })).toBe("a X");
    expect(falaDaVez([], 1, {})).toBe("");
    expect(preencher("{nome} e {sem}", { nome: "Y" })).toBe("Y e {sem}");
  });
});

describe("doação: dos dados reais da calibragem, nunca de clique", () => {
  it("conta as notas gravadas e a carta da tela; reescrita só em carta com nota", () => {
    const avaliacoes = { a: { versaoLuigi: { assunto: "x", corpo: "y" } }, b: {}, c: undefined };
    expect(dadosDaDoacao(avaliacoes)).toEqual({ avaliadas: 2, reescritas: 1 });
    expect(dadosDaDoacao(avaliacoes, { id: "d", veredito: "enviaria", versao: { corpo: "z" } })).toEqual({
      avaliadas: 3,
      reescritas: 2,
    });
    expect(dadosDaDoacao(avaliacoes, { id: "e" })).toEqual({ avaliadas: 2, reescritas: 1 });
    // Desfazer a versão da carta já avaliada tira a reescrita dela.
    expect(dadosDaDoacao(avaliacoes, { id: "a", veredito: "nao_enviaria" })).toEqual({ avaliadas: 2, reescritas: 0 });
  });

  it("1 kg por carta e 0,5 kg por reescrita; tema sem doação, zero", () => {
    expect(kgDoados({ avaliadas: 16, reescritas: 3 }, TEMA)).toBe(17.5);
    expect(formatarKg(17.5)).toBe("17,5 kg");
    expect(kgDoados({ avaliadas: 16, reescritas: 3 }, TEMA_NEUTRO)).toBe(0);
  });
});

describe("persistência por avaliador (só experiência)", () => {
  it("lê com defesa e guarda um documento por avaliador, sem dado de calibragem", () => {
    const lido = lerEstado({
      aberturaVista: true,
      casa: "Azul!",
      figurinhas: { enviou: 2, "<script>": 3, quatro: -1 },
      marcos: [4, 4, "8", 9999],
      servidas: 1e9,
      veredito: "enviaria",
      ong: 42,
    });
    expect(lido).toEqual({
      versao: 1,
      aberturaVista: true,
      figurinhas: { enviou: 2 },
      marcos: [4],
      servidas: 999,
      pausaOferecida: false,
      som: false,
      quadro: {},
      selos: [],
      presentesAbertos: 0,
      estrelas: 0,
      bichos: [],
      cortes: {},
      charadas: {},
      cenas: {},
      vezes: {},
      avancadas: 0,
      bilhetesLidos: 0,
      mundo: { feitas: [], barras: {} },
      cinema: {},
      cinemaNaFila: [],
      jogo: {
        vila: { vistas: {}, enfeites: {}, carinhos: 0, racoes: 0 },
        caso: { pistas: {}, marcas: {}, fios: [], acusacoes: [] },
        missoes: {},
        trofeus: {},
      },
    });
    const docs = salvarNaColecao([], "marina", lido, new Date("2026-12-11T12:00:00Z"));
    const outra = salvarNaColecao(docs, "ana", TEMPORADA_VAZIA, new Date("2026-12-11T12:00:00Z"));
    const de_novo = salvarNaColecao(outra, "marina", TEMPORADA_VAZIA, new Date("2026-12-11T13:00:00Z"));
    expect(de_novo.map((d) => d.id).sort()).toEqual(["ana", "marina"]);
    expect(Object.keys(de_novo[0]!.estado)).not.toContain("veredito");
  });
});

describe("SVG do tema local é saneado", () => {
  it("tira script, eventos, estilo, link externo e elementos fora da lista", () => {
    const sujo = `<?xml version="1.0"?><!DOCTYPE svg><svg viewBox="0 0 10 10" onload="alert(1)" style="x"><script>alert(1)</script>
      <a href="https://mal.example"><circle r="2"/></a><foreignObject><div>oi</div></foreignObject>
      <path d="M0 0h10" fill="url(https://mal.example/x)" stroke="url(#g)"/><use href="https://x"/>
      <image href="data:image/png;base64,AAA"/><text x="1">CASO &lt;1&gt;</text></svg>`;
    const r = sanearSvg(sujo);
    expect(r).not.toBeNull();
    const svg = r!.svg;
    for (const proibido of [
      "script",
      "onload",
      "style",
      "mal.example",
      "foreignObject",
      "<a",
      "<use",
      "<image",
      "data:",
    ]) {
      expect(svg).not.toContain(proibido);
    }
    expect(svg).toContain('stroke="url(#g)"');
    expect(svg).toContain('viewBox="0 0 10 10"');
    expect(svg).toContain("CASO &lt;1&gt;");
  });

  it("animação interna fica; a versão estática (movimento reduzido) sai sem ela", () => {
    const r = sanearSvg(
      '<svg viewBox="0 0 4 4"><g><circle r="1"/><animate attributeName="opacity" values="1;0" dur="1s"/></g><animate attributeName="href" values="#a"/></svg>',
    )!;
    expect(r.svg).toContain("<animate");
    expect(r.svg).not.toContain('attributeName="href"');
    expect(r.estatica).not.toContain("animate");
    expect(r.estatica).toContain("<circle");
  });

  it("recusa o que não é um SVG fechado", () => {
    expect(sanearSvg("<div>oi</div>")).toBeNull();
    expect(sanearSvg("<svg><g></svg>")).toBeNull();
    expect(sanearSvg("<svg>texto solto</svg>")).toBeNull();
    expect(sanearSvg("x".repeat(70_000))).toBeNull();
  });
});

describe("tema local fora do git, com o neutro de rede de segurança", () => {
  const base = () => mkdtempSync(path.join(tmpdir(), "temporada-"));

  it("sem pasta: tema neutro, nada quebra", async () => {
    const c = await carregarTema("marina", base());
    expect(c.origem).toBe("neutro");
    expect(c.tema.nome).toBe(TEMA_NEUTRO.nome);
    expect(c.artes.envelope).toBeDefined();
  });

  it("tema válido: lido, com a arte local por cima da neutra e saneada", async () => {
    const dir = base();
    const pasta = path.join(dir, ".outbound", "temporadas", "marina");
    mkdirSync(path.join(pasta, "arte"), { recursive: true });
    writeFileSync(path.join(pasta, "tema.json"), JSON.stringify(TEMA));
    writeFileSync(
      path.join(pasta, "arte", "estrela.svg"),
      '<svg viewBox="0 0 2 2" onclick="x()"><rect width="2" height="2"/></svg>',
    );
    const v = await validarTemaLocal("marina", dir);
    expect(v.ok).toBe(true);
    expect(v.carregado.origem).toBe("local");
    expect(v.carregado.tema.nome).toBe("Temporada de teste");
    expect(v.carregado.artes.estrela?.svg).toBe(
      '<svg viewBox="0 0 2 2"><rect width="2" height="2"></rect></svg>'.replace("></rect>", "/>"),
    );
  });

  it("tema inválido ou com figurinha inexistente: erro explicado e o neutro na tela", async () => {
    const dir = base();
    const pasta = path.join(dir, ".outbound", "temporadas", "marina");
    mkdirSync(pasta, { recursive: true });
    writeFileSync(
      path.join(pasta, "tema.json"),
      JSON.stringify({ ...TEMA, paleta: { acento: "roxo", suave: "#fff" } }),
    );
    const v = await validarTemaLocal("marina", dir);
    expect(v.ok).toBe(false);
    expect(v.erros.join(" ")).toMatch(/paleta\.acento/);
    expect(v.carregado.origem).toBe("neutro");

    writeFileSync(
      path.join(pasta, "tema.json"),
      JSON.stringify({
        ...TEMA,
        eventos: { ...TEMA.eventos, ideia: { efeito: "surge", falas: [], figurinha: "nao-existe" } },
      }),
    );
    const v2 = await validarTemaLocal("marina", dir);
    expect(v2.erros.join(" ")).toMatch(/figurinha "nao-existe"/);
  });

  it("nome de avaliador fora do formato nunca vira caminho", async () => {
    const v = await validarTemaLocal("../etc", base());
    expect(v.ok).toBe(false);
    expect(v.carregado.origem).toBe("neutro");
  });

  it("o tema neutro valida no próprio schema e não traz nada pessoal (sem casas, bichinhos, doação nem temporada 1)", () => {
    expect(temaSchema.safeParse(TEMA_NEUTRO).success).toBe(true);
    for (const campo of ["casas", "bichinhos", "doacao", "pausa", "temporada1"] as const) {
      expect(TEMA_NEUTRO[campo]).toBeUndefined();
    }
  });
});

describe("fila de reações: uma por vez, por prioridade", () => {
  it("marco > figurinha rara > reação da ação > só fala", () => {
    const rara = [{ rara: true }];
    expect(prioridadeDe({ marco: {}, novas: [], reacao: {} })).toBe(PRIORIDADE.marco);
    expect(prioridadeDe({ novas: rara, reacao: {} })).toBe(PRIORIDADE.rara);
    expect(prioridadeDe({ novas: [], reacao: {} })).toBe(PRIORIDADE.acao);
    expect(prioridadeDe({ novas: [] })).toBe(PRIORIDADE.fala);
  });

  it("a fila ordena por prioridade e, no empate, por chegada", () => {
    let fila: NaFila[] = entrarNaFila<NaFila>([], { chave: 1, prioridade: PRIORIDADE.acao });
    fila = entrarNaFila(fila, { chave: 2, prioridade: PRIORIDADE.fala });
    fila = entrarNaFila(fila, { chave: 3, prioridade: PRIORIDADE.marco });
    fila = entrarNaFila(fila, { chave: 4, prioridade: PRIORIDADE.acao });
    expect(fila.map((i) => i.chave)).toEqual([3, 1, 4, 2]);
  });

  it("marco no mesmo clique: a ação encurta para 0,6 s e o marco entra depois; o resto espera", () => {
    const acao = { prioridade: PRIORIDADE.acao };
    expect(restanteAoChegar(acao, 1000, 1200, { prioridade: PRIORIDADE.marco })).toBe(DURACAO.minimo - 200);
    expect(restanteAoChegar(acao, 1000, 2000, { prioridade: PRIORIDADE.marco })).toBe(0);
    expect(restanteAoChegar(acao, 1000, 1200, { prioridade: PRIORIDADE.acao })).toBeNull();
    expect(duracaoDe({ prioridade: PRIORIDADE.marco })).toBe(DURACAO.marco);
    expect(duracaoDe({ prioridade: PRIORIDADE.acao })).toBe(DURACAO.acao);
  });
});
