// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fluxoInicial, passo } from "../../src/app/interno/outbound/calibrar/fluxo";
import {
  aplicarEvento,
  aposMudar,
  cinemaEsperando,
  dadosDoPalco,
  distribuirVila,
  enfeitesDoPalco,
  ilhaDoPalco,
  lerEstado,
  passoDoMorador,
  responderCharada,
  TEMA_NEUTRO,
  temaSchema,
  TEMPORADA_VAZIA,
  verCinema,
  type EstadoDaTemporada,
  type ItemDaVila,
} from "../../src/lib/outbound/temporada";
import {
  avisosDo3d,
  avisosDePrazo,
  carregarTemaDaTela,
  chavesIgnoradas,
  validarTemaLocal,
} from "../../src/lib/outbound/temporada/local";

/**
 * A fila de "uma coisa por vez" e o que não pode se perder: nota, marco,
 * cutscene e cena (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal.
 */

const CASAS = [
  { id: "azul", nome: "Casa Azul", lema: "Lema azul.", acento: "#2f4a6b", suave: "#e3ebf4" },
  { id: "verde", nome: "Casa Verde", lema: "Lema verde.", acento: "#1f7a4d", suave: "#e6f4ec" },
];
const camera = [
  { t: 0, pos: [0, 5, 20], olha: [0, 1, 0] },
  { t: 1, geral: true },
];
const cena = (id: string, quando: unknown) => ({ id, quando, camera });
const figurinha = (id: string) => ({ id, nome: id, arte: "estrela", como: "x" });
const BASE = {
  ...TEMA_NEUTRO,
  casas: CASAS,
  figurinhas: [...TEMA_NEUTRO.figurinhas, figurinha("do-marco"), figurinha("da-charada")],
  marcos: [{ cartas: 4, titulo: "Quatro", reacao: { efeito: "surge", falas: ["Quatro!"], figurinha: "do-marco" } }],
  charadas: {
    rotulo: "Charada",
    acertou: "Isso.",
    errou: "Quase.",
    figurinha: "da-charada",
    itens: [{ id: "q", depoisDe: 1, pergunta: "?", opcoes: ["a", "b"], certa: 0 }],
  },
  cinema: {
    cenas: [
      cena("da-casa", { casa: true }),
      cena("prologo", { abertura: true }),
      cena("cap4", { cartas: 4 }),
      cena("da-charada", { charada: "q" }),
      cena("da-figurinha", { figurinha: "da-charada" }),
      cena("do-fim", { fim: true }),
    ],
  },
};
const TEMA = temaSchema.parse(BASE);
const TOTAL = 6;
const AGORA = new Date("2030-01-05T12:00:00Z");
const ctx = (avaliadas: number, fechadas: number) => ({
  avaliadas,
  total: TOTAL,
  nome: "Fulana",
  fechadas,
  agora: AGORA,
});
const recarregar = (e: EstadoDaTemporada) => lerEstado(JSON.parse(JSON.stringify(e)));
const aberta = (): EstadoDaTemporada => ({ ...lerEstado(TEMPORADA_VAZIA), aberturaVista: true, casa: "azul" });

describe("avaliação: nada do que ela escreveu se perde", () => {
  it('"Rever esta carta" com veredito na tela fecha a carta antes: comentário e reescrita ficam na nota', () => {
    let f = fluxoInicial([{ id: "a" }, { id: "b" }, { id: "c" }]);
    const gravado: Record<string, unknown> = {};
    const faz = (acao: Parameters<typeof passo>[1]) => {
      const r = passo(f, acao);
      f = r.fluxo;
      for (const g of r.gravar) gravado[g.letterId] = g.avaliacao;
    };
    faz({ tipo: "veredito", veredito: "enviaria" });
    faz({ tipo: "proxima" });
    faz({ tipo: "veredito", veredito: "nao_enviaria" });
    faz({ tipo: "comentario", texto: "o gancho está frio" });
    faz({ tipo: "guardar" });
    faz({ tipo: "salvarVersao", versao: { assunto: "Novo assunto", corpo: "Minha versão." } });
    // O botão do mapa: reabre a carta "a" com a "b" ainda na tela, com veredito.
    faz({ tipo: "rever", id: "a" });
    expect(f.fila[0]).toBe("a");
    // A "b" foi FECHADA com tudo o que ela escreveu, e não voltou para a fila em branco.
    expect(f.feitas).toContain("b");
    expect(f.fila).not.toContain("b");
    expect(f.avaliacoes.b).toMatchObject({ veredito: "nao_enviaria", comentario: "o gancho está frio" });
    expect((gravado.b as { comentario?: string }).comentario).toBe("o gancho está frio");
    expect((gravado.b as { versaoLuigi?: { corpo: string } }).versaoLuigi?.corpo).toBe("Minha versão.");
    // Rever a carta que já está na tela não mexe em nada; sem veredito na tela, reabre como sempre.
    faz({ tipo: "proxima" });
    expect(f.fila[0]).toBe("c");
    const antes = f;
    faz({ tipo: "rever", id: "b" });
    expect(f.fila.slice(0, 2)).toEqual(["b", "c"]);
    expect(f.rascunho.comentario).toBe("o gancho está frio");
    expect(antes.avaliacoes.b).toEqual(f.avaliacoes.b);
  });
});

describe("marco: a carta que fechou sem avisar não perde o dela", () => {
  it("o marco que ficou para trás sai no próximo Próxima, com a figurinha, uma vez", () => {
    let e = aberta();
    for (let n = 1; n <= 3; n += 1) {
      e = aplicarEvento(e, { tipo: "enviaria" }, ctx(n, n - 1), TEMA).estado;
      e = aplicarEvento(e, { tipo: "avancou" }, ctx(n, n - 1), TEMA).estado;
    }
    // A carta 4 fechou e a temporada não soube (gravação perdida): o estado segue em 3.
    e = aplicarEvento(e, { tipo: "enviaria" }, ctx(5, 4), TEMA).estado;
    const r = aplicarEvento(e, { tipo: "avancou" }, ctx(5, 4), TEMA);
    expect(r.marco?.cartas).toBe(4);
    expect(r.estado.figurinhas["do-marco"]).toBe(1);
    expect(aplicarEvento(r.estado, { tipo: "avancou" }, ctx(6, 5), TEMA).marco).toBeUndefined();
  });
});

describe("cinema: a fila mora no documento", () => {
  it("a disparada fica na fila do documento e volta depois de recarregar; vista, sai da fila", () => {
    const r = aplicarEvento(lerEstado(TEMPORADA_VAZIA), { tipo: "abriu", casa: "azul" }, ctx(0, 0), TEMA);
    expect(r.cinema).toEqual(["da-casa", "prologo"]);
    expect(r.estado.cinemaNaFila).toEqual(["da-casa", "prologo"]);
    // A tela tocou a de casa; o prólogo esperava a apresentação. Recarregou.
    const depois = recarregar(verCinema(r.estado, "da-casa", AGORA));
    expect(depois.cinemaNaFila).toEqual(["prologo"]);
    expect(cinemaEsperando(depois, TEMA)).toEqual(["prologo"]);
    const visto = verCinema(depois, "prologo", AGORA);
    expect(visto.cinemaNaFila).toEqual([]);
    expect(cinemaEsperando(visto, TEMA)).toEqual([]);
    // O que o tema não tem mais (ou que já foi visto) não volta para a fila.
    expect(cinemaEsperando({ ...depois, cinemaNaFila: ["sumiu", "prologo"] }, TEMA)).toEqual(["prologo"]);
    expect(lerEstado({ cinemaNaFila: ["a", "a", 7, "Id Ruim"], cinema: {} }).cinemaNaFila).toEqual(["a"]);
    expect(lerEstado({}).cinemaNaFila).toEqual([]);
  });

  it("mudança fora de evento (a resposta da charada) dispara a cutscene da charada e a da figurinha", () => {
    const antes = aberta();
    const respondida = responderCharada(antes, "q", 0, TEMA);
    expect(respondida?.certa).toBe(true);
    const r = aposMudar(antes, respondida?.estado ?? antes, { total: TOTAL, fechadas: 1, agora: AGORA }, TEMA);
    expect(r.cinema).toEqual(["da-charada", "da-figurinha"]);
    expect(r.estado.cinemaNaFila).toEqual(["da-charada", "da-figurinha"]);
    // Uma vez: a mesma mudança de novo não tem borda.
    expect(aposMudar(r.estado, r.estado, { total: TOTAL, fechadas: 1, agora: AGORA }, TEMA).cinema).toEqual([]);
    // Mudança que não destrava nada (o som, um batismo) não enfileira nada.
    expect(aposMudar(antes, { ...antes, som: true }, { total: TOTAL, fechadas: 1 }, TEMA).cinema).toEqual([]);
  });
});

describe("tema local: sem tema não é tema inválido", () => {
  const pastaCom = (tema: unknown, artes: Record<string, string> = {}) => {
    const base = mkdtempSync(path.join(tmpdir(), "temporada-fila-"));
    const pasta = path.join(base, ".outbound", "temporadas", "marina");
    mkdirSync(path.join(pasta, "arte"), { recursive: true });
    writeFileSync(path.join(pasta, "tema.json"), typeof tema === "string" ? tema : JSON.stringify(tema));
    for (const [nome, svg] of Object.entries(artes)) writeFileSync(path.join(pasta, "arte", `${nome}.svg`), svg);
    return base;
  };
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>';

  it("sem pasta: vale o neutro, sem erro; com tema quebrado: a tela é avisada e não monta a temporada", async () => {
    const semTema = await carregarTemaDaTela("marina", mkdtempSync(path.join(tmpdir(), "temporada-vazia-")));
    expect(semTema.invalido).toBeUndefined();
    expect(semTema.carregado.origem).toBe("neutro");
    // O arquivo no meio de uma gravação (JSON cortado).
    const cortado = await carregarTemaDaTela("marina", pastaCom('{"versao": 1, "nome": "Rodada'));
    expect(cortado.invalido?.erros.join(" ")).toMatch(/não é JSON válido/);
    const errado = await carregarTemaDaTela("marina", pastaCom({ ...BASE, casas: "nenhuma" }));
    expect(errado.invalido?.erros.length).toBeGreaterThan(0);
    const bom = await carregarTemaDaTela("marina", pastaCom(BASE));
    expect(bom.invalido).toBeUndefined();
    expect(bom.carregado.origem).toBe("local");
  });

  it("SVG ruim que o tema não usa vira aviso; o que o tema usa derruba; o teto da pasta nunca corta arte usada", async () => {
    const solto = await validarTemaLocal("marina", pastaCom(BASE, { rabisco: "isto não é svg" }));
    expect(solto.ok).toBe(true);
    expect(solto.avisos.join("\n")).toMatch(/arte\/rabisco\.svg: SVG recusado.*o tema não usa esta arte/);
    const usado = { ...BASE, figurinhas: [...BASE.figurinhas, { id: "nova", nome: "Nova", arte: "zebra", como: "x" }] };
    const ruim = await validarTemaLocal("marina", pastaCom(usado, { zebra: "isto não é svg" }));
    expect(ruim.ok).toBe(false);
    expect(ruim.erros.join("\n")).toMatch(/arte\/zebra\.svg: SVG recusado/);
    // 90 arquivos antes de "zebra" na ordem: a usada entra mesmo assim.
    const muitas = Object.fromEntries(Array.from({ length: 90 }, (_, i) => [`a${String(i).padStart(2, "0")}`, SVG]));
    const cheia = await validarTemaLocal("marina", pastaCom(usado, { ...muitas, zebra: SVG }));
    expect(cheia.ok).toBe(true);
    expect(cheia.carregado.artes.zebra).toBeDefined();
    expect(cheia.avisos.join("\n")).toMatch(/arte\/: 91 arquivos, o teto é 80/);
  });

  it("avisa de chave que o motor não conhece e de quem vai embora antes de chegar", async () => {
    expect(
      chavesIgnoradas({ a: 1, b: { c: 1, quanto: 2 }, l: [{ x: 1, y: 2 }] }, { a: 1, b: { c: 1 }, l: [{ x: 1 }] }),
    ).toEqual(["b.quanto", "l.0.y"]);
    const tema = {
      ...BASE,
      apelido: "rodada",
      modelos: { boneco: { pecas: [{ forma: "caixa", tamanho: [1, 1, 1], pos: [0, 0.5, 0], cor: "#2f4a6b" }] } },
      mundo: {
        nome: "Vila",
        construcoes: [{ id: "portao", nome: "Portão", arte: "estrela", quando: { abertura: true } }],
        moradores: [{ id: "bicho", nome: "Bicho", arte: "coracao", quanto: { cartas: 3 } }],
        personagens: [
          { id: "ana", nome: "Ana", modelo: "boneco", quando: { cartas: 5 }, ate: { cartas: 3 } },
          { id: "bia", nome: "Bia", modelo: "boneco", quando: { cartas: 2 }, ate: { cartas: 6 } },
        ],
      },
    };
    const v = await validarTemaLocal("marina", pastaCom(tema));
    expect(v.erros).toEqual([]);
    const avisos = v.avisos.join("\n");
    expect(avisos).toMatch(/chaves que o motor não conhece \(foram ignoradas\): apelido, mundo\.moradores\.0\.quanto/);
    expect(avisos).toMatch(/personagem "ana": o `ate` \(carta 3\) acontece antes do `quando` \(carta 5\)/);
    expect(avisosDePrazo(v.carregado.tema)).toHaveLength(1);
  });
});

describe("validador: o que não aparece na cena", () => {
  it("avisa de modelo sem tamanho e de elenco que começa invisível e nunca entra", () => {
    const tema = temaSchema.parse({
      ...BASE,
      modelos: {
        vazio: { pecas: [{ forma: "caixa", tamanho: [0, 0, 0], pos: [0, 0, 0], cor: "#888888" }] },
        boneco: { pecas: [{ forma: "caixa", tamanho: [1, 1, 1], pos: [0, 0.5, 0], cor: "#2f4a6b" }] },
      },
      cinema: {
        cenas: [
          {
            ...cena("com-elenco", { cartas: 2 }),
            elenco: [
              { id: "preso", modelo: "boneco", visivel: false },
              { id: "entra", modelo: "boneco", visivel: false },
              { id: "sempre", modelo: "vazio" },
            ],
            acoes: [{ quem: "entra", de: 0.1, ate: 0.4, tipo: "surgir" }],
          },
        ],
      },
    });
    const avisos = avisosDo3d(tema).join("\n");
    expect(avisos).toMatch(/modelo "vazio": sem tamanho/);
    expect(avisos).toMatch(/cutscene "com-elenco": elenco que começa invisível e não tem ação de entrada.*: preso\./);
    expect(avisos).not.toMatch(/não tem ação de entrada.*entra/);
  });
});

describe("vila: enfeites e quem anda", () => {
  const caixa = (l: number) => ({ pecas: [{ forma: "caixa", tamanho: [l, 1, l], pos: [0, 0.5, 0], cor: "#888888" }] });
  const tema = temaSchema.parse({
    ...TEMA_NEUTRO,
    modelos: { casa: caixa(3), arvore: caixa(0.8), pedra: caixa(0.5), banco: caixa(0.7) },
    mundo: {
      nome: "Vila",
      construcoes: Array.from({ length: 12 }, (_, i) => ({
        id: `c${i}`,
        nome: `Casa ${i}`,
        arte: "estrela",
        quando: i === 0 ? { abertura: true } : { cartas: i },
        modelo: "casa",
      })),
      moradores: [],
      decoracao: [
        { modelo: "arvore", quantidade: 6, faixa: "fora" },
        { modelo: "arvore", quantidade: 3, faixa: "borda" },
        { modelo: "pedra", quantidade: 4, faixa: "borda" },
        { modelo: "banco", quantidade: 3, faixa: "dentro" },
      ],
    },
  });
  const enfeitesCom = (prontas: number) => {
    const dados = dadosDoPalco({
      tema,
      artes: {},
      feitas: new Set(Array.from({ length: prontas }, (_, i) => `c${i}`)),
      presentes: "todos",
    });
    return enfeitesDoPalco(dados, ilhaDoPalco(dados));
  };

  it("cada enfeite tem um lugar e um número que não mudam quando a vila cresce; só aparecem mais", () => {
    const inteira = enfeitesCom(12);
    const chave = (e: { modelo: string; qual: number }) => `${e.modelo}#${e.qual}`;
    const lugar = new Map(inteira.map((e) => [chave(e), `${e.x.toFixed(3)},${e.z.toFixed(3)}`]));
    // Sem número repetido dentro do mesmo modelo, mesmo com dois pedidos de árvore.
    expect(new Set(inteira.map(chave)).size).toBe(inteira.length);
    for (const prontas of [1, 3, 6, 9, 12]) {
      const agora = enfeitesCom(prontas);
      expect(new Set(agora.map(chave)).size).toBe(agora.length);
      for (const e of agora) expect(`${e.x.toFixed(3)},${e.z.toFixed(3)}`).toBe(lugar.get(chave(e)));
    }
    // Com uma construção só, a ilha é pequena e mostra menos; com todas, mostra tudo.
    expect(enfeitesCom(1).length).toBeLessThan(inteira.length);
    expect(enfeitesCom(12)).toEqual(inteira);
  });

  it("na rua, quem anda fica na faixa livre; na praça, aquém da beira onde ficam os bancos", () => {
    const itens: ItemDaVila[] = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, camada: "meio", raio: 1.6 }));
    const rua = distribuirVila(itens, { forma: "rua" });
    const praca = distribuirVila(itens);
    let dentro = 0;
    let maisLonge = 0;
    for (let i = 0; i < 4; i += 1) {
      for (let ms = 0; ms < 600_000; ms += 500) {
        const p = passoDoMorador({ tipo: "anda", indice: i }, rua.praca, ms, "rua");
        if (rua.lotes.some((l) => Math.max(Math.abs(p.x - l.x), Math.abs(p.z - l.z)) < l.raio)) dentro += 1;
        const q = passoDoMorador({ tipo: "anda", indice: i }, praca.praca, ms);
        maisLonge = Math.max(maisLonge, Math.hypot(q.x, q.z));
      }
    }
    expect(dentro).toBe(0);
    // Os enfeites de "dentro" nascem a partir de 0,83 do raio da praça (menos meio raio do enfeite).
    expect(maisLonge).toBeLessThan(praca.praca * 0.76);
  });
});
