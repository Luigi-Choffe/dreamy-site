// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  aplicarEvento,
  atorEm,
  balancoDaMao,
  cameraEm,
  caminhosDaVila,
  cartaoDeTituloAte,
  ceuDaCena,
  cinemaDoEvento,
  cinemaVisto,
  dadosDoPalco,
  descansoDoMorador,
  distribuirVila,
  efeitosEm,
  espalharDecoracao,
  FOLGA_DA_VILA,
  ilhaDaVila,
  legendaEm,
  lerCinema,
  lerEstado,
  medidasDoModelo,
  medidasDoTotem,
  mola,
  passoDoMorador,
  periodoDaHora,
  poseGeral,
  progressoDaJanela,
  quique,
  resolverQuadro,
  ritmoDaTrilha,
  suavizarTempo,
  TEMA_NEUTRO,
  temaSchema,
  TEMPORADA_VAZIA,
  verCinema,
  type EstadoDaTemporada,
  type EstadoDoAtor,
  type ItemDaVila,
  type Pose,
  type Tema,
} from "../../src/lib/outbound/temporada";
import { avisosDo3d } from "../../src/lib/outbound/temporada/local";
import { luzesDoModelo, tamanhoDoHalo } from "../../src/lib/outbound/temporada/tres/modelo3d";

/** Modelos 3D, vila e cinema (cutscenes) das temporadas (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal. */

const CASAS = [
  { id: "azul", nome: "Casa Azul", lema: "Lema azul.", acento: "#2f4a6b", suave: "#e3ebf4" },
  { id: "verde", nome: "Casa Verde", lema: "Lema verde.", acento: "#1f7a4d", suave: "#e6f4ec" },
];

const MODELOS = {
  casa: {
    pecas: [
      { forma: "caixa", tamanho: [3, 2, 3], pos: [0, 1, 0], cor: "#f2e3c6" },
      { forma: "prisma", tamanho: [3.4, 1.4, 3.4], pos: [0, 2.7, 0], cor: "#b4503a" },
      { forma: "caixa", tamanho: [0.6, 0.6, 0.1], pos: [0, 1.2, 1.5], cor: "#9fd0e6", emissivo: "#ffcf6b" },
    ],
  },
  bicho: { pecas: [{ forma: "esfera", raio: 0.5, pos: [0, 0.5, 0], cor: "#e08a3c" }] },
  arvore: {
    pecas: [
      { forma: "cilindro", raio: 0.2, altura: 1.5, pos: [0, 0.75, 0], cor: "#7a5230" },
      { forma: "cone", raio: 1.2, altura: 2.5, pos: [0, 2.7, 0], cor: "#3f8f3a" },
    ],
  },
};

const MUNDO = {
  nome: "Vila",
  construcoes: [
    { id: "portao", nome: "Portão", arte: "estrela", quando: { abertura: true }, modelo: "casa" },
    { id: "casinha", nome: "Casinha", arte: "estrela", quando: { cartas: 2 }, modelo: "casa" },
    { id: "totem", nome: "Sem modelo", arte: "estrela", tamanho: 3, quando: { cartas: 3 } },
    { id: "da-azul", nome: "Só da azul", arte: "estrela", casa: "azul", quando: { cartas: 4 }, modelo: "casa" },
  ],
  moradores: [
    { id: "bicho", nome: "Bicho", arte: "coracao", modelo: "bicho" },
    { id: "voador", nome: "Voador", arte: "coracao", tipo: "voa" },
  ],
};

const cena = (extra: Record<string, unknown>) => ({
  id: "cena",
  quando: { cartas: 2 },
  camera: [
    { t: 0, pos: [0, 5, 20], olha: [0, 1, 0] },
    { t: 1, geral: true },
  ],
  ...extra,
});

const CINEMA = {
  cenas: [
    cena({ id: "da-casa", quando: { casa: true } }),
    cena({ id: "da-abertura", quando: { abertura: true } }),
    cena({
      id: "capitulo",
      quando: { cartas: 2 },
      elenco: [{ id: "extra", modelo: "bicho", pos: [1, 0, 1] }],
      camera: [
        { t: 0, alvo: "casinha", distancia: 10, altura: 4, angulo: 0 },
        { t: 1, alvo: "extra" },
      ],
      acoes: [{ quem: "casinha", de: 0.2, ate: 0.8, tipo: "construir" }],
      efeitos: [{ tipo: "fogos", de: 0.5, ate: 1, em: "casinha" }],
      legendas: [{ de: 0.1, ate: 0.5, texto: "Uma fala." }],
    }),
    cena({ id: "so-azul", quando: { cartas: 3 }, casa: "azul" }),
    cena({ id: "outra-do-capitulo", quando: { cartas: 2 } }),
    cena({ id: "do-fim", quando: { fim: true } }),
  ],
};

const BASE = { ...TEMA_NEUTRO, casas: CASAS, mundo: MUNDO, modelos: MODELOS, cinema: CINEMA };
const TEMA = temaSchema.parse(BASE);

const erros = (tema: unknown) => {
  const r = temaSchema.safeParse(tema);
  return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
};
const comCena = (extra: Record<string, unknown>) => ({ ...BASE, cinema: { cenas: [cena(extra)] } });
const vazio = (extra: Partial<EstadoDaTemporada> = {}): EstadoDaTemporada => ({ ...TEMPORADA_VAZIA, ...extra });
const ctx = (avaliadas: number, extra: Record<string, unknown> = {}) => ({
  avaliadas,
  total: 6,
  nome: "Fulana",
  fechadas: Math.max(0, avaliadas - 1),
  agora: new Date("2030-01-05T12:00:00Z"),
  ...extra,
});

describe("esquema dos modelos 3D", () => {
  it("aceita as oito formas e preenche os padrões", () => {
    const formas = [
      { forma: "caixa", tamanho: [1, 1, 1], cor: "#ffffff" },
      { forma: "plano", tamanho: [2, 0, 2], cor: "#ffffff" },
      { forma: "prisma", tamanho: [2, 1, 2], cor: "#ffffff", parede: 0.5 },
      { forma: "cilindro", raio: 0.5, raioTopo: 0.3, altura: 1, lados: 6, cor: "#ffffff" },
      { forma: "cone", raio: 0.5, altura: 1, cor: "#ffffff" },
      { forma: "piramide", raio: 0.5, altura: 1, lados: 4, cor: "#ffffff" },
      { forma: "esfera", raio: 0.5, cor: "#ffffff" },
      { forma: "toro", raio: 0.5, tubo: 0.1, cor: "#ffffff", anima: { tipo: "girar" } },
    ];
    const tema = temaSchema.parse({ ...BASE, modelos: { ...MODELOS, tudo: { pecas: formas } } });
    const pecas = tema.modelos?.tudo?.pecas ?? [];
    expect(pecas).toHaveLength(8);
    expect(pecas[0]?.pos).toEqual([0, 0, 0]);
    expect(pecas[7]?.anima).toEqual({ tipo: "girar", eixo: "y", amplitude: 0.2, periodoMs: 2400 });
  });

  it("cada forma cobra as medidas dela, com o caminho da peça", () => {
    const semMedida = {
      ...BASE,
      modelos: { ...MODELOS, torto: { pecas: [{ forma: "cilindro", raio: 1, cor: "#ffffff" }] } },
    };
    expect(erros(semMedida).join("\n")).toMatch(/modelos\.torto\.pecas\.0.*"altura"/);
    const semTamanho = { ...BASE, modelos: { ...MODELOS, torto: { pecas: [{ forma: "caixa", cor: "#ffffff" }] } } };
    expect(erros(semTamanho).join("\n")).toMatch(/modelos\.torto\.pecas\.0.*"tamanho"/);
    const piramide = { forma: "piramide", raio: 1, altura: 1, lados: 20, cor: "#ffffff" };
    expect(erros({ ...BASE, modelos: { ...MODELOS, torto: { pecas: [piramide] } } }).length).toBeGreaterThan(0);
    expect(erros({ ...BASE, modelos: { ...MODELOS, vazio: { pecas: [] } } }).length).toBeGreaterThan(0);
  });

  it("modelo citado e não definido é erro, com o caminho de quem citou", () => {
    const construcoes = [{ ...MUNDO.construcoes[0], modelo: "fantasma" }, ...MUNDO.construcoes.slice(1)];
    expect(erros({ ...BASE, mundo: { ...MUNDO, construcoes } })).toContainEqual(
      'mundo.construcoes.0.modelo: modelo "fantasma" não existe em "modelos"',
    );
    const moradores = [{ ...MUNDO.moradores[0], modelo: "fantasma" }];
    expect(erros({ ...BASE, mundo: { ...MUNDO, moradores } }).join("\n")).toMatch(/mundo\.moradores\.0\.modelo/);
    const decoracao = [{ modelo: "fantasma", quantidade: 3, faixa: "fora" }];
    expect(erros({ ...BASE, mundo: { ...MUNDO, decoracao } }).join("\n")).toMatch(/mundo\.decoracao\.0\.modelo/);
    expect(erros(comCena({ elenco: [{ id: "x", modelo: "fantasma" }] })).join("\n")).toMatch(
      /cinema\.cenas\.0\.elenco\.0\.modelo/,
    );
  });

  it("a decoração tem padrões e limites", () => {
    const tema = temaSchema.parse({ ...BASE, mundo: { ...MUNDO, decoracao: [{ modelo: "arvore" }] } });
    expect(tema.mundo?.decoracao).toEqual([{ modelo: "arvore", quantidade: 1, faixa: "fora" }]);
    const demais = [{ modelo: "arvore", quantidade: 41 }];
    expect(erros({ ...BASE, mundo: { ...MUNDO, decoracao: demais } }).length).toBeGreaterThan(0);
  });
});

describe("esquema do cinema", () => {
  it("preenche os padrões de uma cena mínima e aceita os dois jeitos de gatilho", () => {
    const tema = temaSchema.parse(comCena({}));
    expect(tema.cinema?.cenas[0]).toMatchObject({
      duracaoMs: 9000,
      ceu: "agora",
      cenario: "mundo",
      mao: 0.2,
      elenco: [],
      acoes: [],
      efeitos: [],
      legendas: [],
    });
    expect(erros(comCena({ quando: { casa: true } }))).toEqual([]);
    expect(erros(comCena({ quando: { evento: "enviaria", vez: 2 } }))).toEqual([]);
    expect(erros(comCena({ trilha: "festa", mao: 1 }))).toEqual([]);
    expect(erros(comCena({ trilha: "barulho" })).length).toBeGreaterThan(0);
  });

  it("referência quebrada é erro com o caminho", () => {
    const camera = [
      { t: 0, alvo: "ninguem" },
      { t: 1, geral: true },
    ];
    expect(erros(comCena({ camera })).join("\n")).toMatch(/cinema\.cenas\.0\.camera\.0\.alvo.*"ninguem"/);
    const acoes = [{ quem: "ninguem", de: 0, ate: 1, tipo: "pular" }];
    expect(erros(comCena({ acoes })).join("\n")).toMatch(/cinema\.cenas\.0\.acoes\.0\.quem/);
    const efeitos = [{ tipo: "confete", de: 0, ate: 1, em: "ninguem" }];
    expect(erros(comCena({ efeitos })).join("\n")).toMatch(/cinema\.cenas\.0\.efeitos\.0\.em/);
    expect(erros(comCena({ casa: "roxa" })).join("\n")).toMatch(/cinema\.cenas\.0\.casa/);
    expect(erros(comCena({ quando: { charada: "sumida" } })).join("\n")).toMatch(/cinema\.cenas\.0\.quando\.charada/);
    expect(erros(comCena({ quando: { figurinha: "sumida" } })).join("\n")).toMatch(
      /cinema\.cenas\.0\.quando\.figurinha/,
    );
  });

  it("construir só vale para construção; efeito aceita um ponto; gatilho de casa pede casas", () => {
    const acoes = [{ quem: "bicho", de: 0, ate: 1, tipo: "construir" }];
    expect(erros(comCena({ acoes })).join("\n")).toMatch(/"construir" só vale para construção/);
    expect(erros(comCena({ efeitos: [{ tipo: "fogos", de: 0, ate: 1, em: [0, 4, 0] }] }))).toEqual([]);
    const semCasas = { ...TEMA_NEUTRO, modelos: MODELOS, cinema: { cenas: [cena({ quando: { casa: true } })] } };
    expect(erros(semCasas).join("\n")).toMatch(/cinema\.cenas\.0\.quando\.casa/);
  });

  it("recusa câmera fora de ordem, janela invertida, duração fora da faixa e ids repetidos", () => {
    const camera = [
      { t: 0.8, geral: true },
      { t: 0.2, geral: true },
    ];
    expect(erros(comCena({ camera })).length).toBeGreaterThan(0);
    expect(erros(comCena({ camera: [{ t: 0, geral: true }] })).length).toBeGreaterThan(0);
    expect(erros(comCena({ legendas: [{ de: 0.6, ate: 0.2, texto: "x" }] })).join("\n")).toMatch(/legendas\.0\.ate/);
    expect(erros(comCena({ duracaoMs: 2000 })).length).toBeGreaterThan(0);
    expect(erros(comCena({ duracaoMs: 30_000 })).length).toBeGreaterThan(0);
    expect(erros({ ...BASE, cinema: { cenas: [cena({}), cena({})] } }).length).toBeGreaterThan(0);
    // Quadro de câmera com campo a mais (mistura das formas) não passa.
    const misturado = [
      { t: 0, pos: [0, 1, 2], olha: [0, 0, 0], alvo: "casinha" },
      { t: 1, geral: true },
    ];
    expect(erros(comCena({ camera: misturado })).length).toBeGreaterThan(0);
  });
});

describe("medidas dos modelos", () => {
  it("a caixa que envolve as peças, com rotação e escala", () => {
    const casa = medidasDoModelo(TEMA.modelos?.casa);
    expect(casa.min[1]).toBeCloseTo(0);
    expect(casa.altura).toBeCloseTo(3.4);
    expect(casa.largura).toBeCloseTo(3.4);
    expect(casa.raio).toBeCloseTo(1.7);
    const girada = temaSchema.parse({
      ...BASE,
      modelos: {
        ...MODELOS,
        m: {
          escala: 2,
          pecas: [{ forma: "caixa", tamanho: [4, 1, 1], pos: [0, 0.5, 0], rot: [0, 90, 0], cor: "#ffffff" }],
        },
      },
    }).modelos?.m;
    const m = medidasDoModelo(girada);
    // Girada 90 graus em y, a largura vira profundidade; a escala dobra tudo.
    expect(m.largura).toBeCloseTo(2);
    expect(m.profundidade).toBeCloseTo(8);
    expect(m.altura).toBeCloseTo(2);
    expect(medidasDoModelo(undefined)).toMatchObject({ largura: 0, altura: 0, raio: 0 });
  });

  it("totem: a altura sai do tamanho e a largura, da proporção da arte (com limites)", () => {
    expect(medidasDoTotem(1, 1)).toEqual({ altura: 2, largura: 2 });
    expect(medidasDoTotem(4, 1).altura).toBeCloseTo(4.7);
    expect(medidasDoTotem(2, 5).largura).toBeCloseTo(2.9 * 1.6);
    expect(medidasDoTotem(2, 0.1).largura).toBeCloseTo(2.9 * 0.5);
  });
});

describe("distribuição da vila", () => {
  const itens = (n: number): ItemDaVila[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `c${i}`,
      camada: (["meio", "frente", "fundo"] as const)[i % 3] ?? "meio",
      raio: 0.8 + ((i * 7) % 5) * 0.4,
    }));

  it.each([1, 8, 21, 40])("com %i construções: determinística e sem lote em cima de lote", (n) => {
    const a = distribuirVila(itens(n), { raio: 12 });
    expect(distribuirVila(itens(n), { raio: 12 })).toEqual(a);
    expect(a.lotes.map((l) => l.id)).toEqual(itens(n).map((c) => c.id));
    for (let i = 0; i < a.lotes.length; i += 1) {
      for (let j = i + 1; j < a.lotes.length; j += 1) {
        const [p, q] = [a.lotes[i], a.lotes[j]];
        if (!p || !q) continue;
        const longe = Math.hypot(p.x - q.x, p.z - q.z);
        expect(longe, `${p.id} x ${q.id}`).toBeGreaterThanOrEqual(p.raio + q.raio + FOLGA_DA_VILA * 0.5);
      }
    }
    // Ninguém nasce em cima da praça, e o chão cabe todo mundo.
    for (const l of a.lotes) {
      expect(Math.hypot(l.x, l.z) - l.raio).toBeGreaterThanOrEqual(a.praca - 1e-6);
      expect(Math.hypot(l.x, l.z) + l.raio).toBeLessThanOrEqual(a.raio);
    }
  });

  it("frente mais perto do centro, fundo mais longe; a frente de cada uma olha para a praça", () => {
    const v = distribuirVila(itens(12), { raio: 12 });
    const longe = (camada: string) =>
      v.lotes.filter((_, i) => itens(12)[i]?.camada === camada).map((l) => Math.hypot(l.x, l.z));
    expect(Math.max(...longe("frente"))).toBeLessThanOrEqual(Math.min(...longe("fundo")));
    for (const l of v.lotes) {
      // Um passo na direção do giro chega mais perto do centro.
      const d = Math.hypot(l.x + Math.sin(l.giro) * 0.5, l.z + Math.cos(l.giro) * 0.5);
      expect(d).toBeLessThan(Math.hypot(l.x, l.z));
    }
  });

  it("uma construção só fica no fundo da praça, de frente para a câmera", () => {
    const [so] = distribuirVila(itens(1), { raio: 12 }).lotes;
    expect(so?.x).toBeCloseTo(0);
    expect(so?.z).toBeLessThan(0);
    expect(so?.giro).toBeCloseTo(0);
  });

  it("lote fixo do tema é respeitado e a rua não sobrepõe", () => {
    const fixa = distribuirVila([{ id: "a", camada: "meio", raio: 1, lote: [7, -3] }, ...itens(5)], { raio: 12 });
    expect(fixa.lotes[0]).toMatchObject({ id: "a", x: 7, z: -3, anel: -1 });
    const rua = distribuirVila(itens(14), { forma: "rua", raio: 12 });
    for (let i = 0; i < rua.lotes.length; i += 1) {
      for (let j = i + 1; j < rua.lotes.length; j += 1) {
        const [p, q] = [rua.lotes[i], rua.lotes[j]];
        if (p && q) expect(Math.hypot(p.x - q.x, p.z - q.z)).toBeGreaterThanOrEqual(p.raio + q.raio);
      }
    }
    // Os dois lados da rua olham um para o outro.
    expect(new Set(rua.lotes.map((l) => Math.sign(l.z))).size).toBe(2);
  });

  it("a ilha cabe a vila de agora e cresce com ela", () => {
    const v = distribuirVila(itens(21), { raio: 12 });
    const pequena = ilhaDaVila(v.lotes.slice(0, 1), v.praca);
    const grande = ilhaDaVila(v.lotes, v.praca);
    expect(grande.raio).toBeGreaterThan(pequena.raio);
    for (const l of v.lotes) {
      expect(Math.hypot(l.x - grande.x, l.z - grande.z) + l.raio).toBeLessThanOrEqual(grande.raio);
    }
    // A praça sempre cabe, mesmo sem construção nenhuma.
    const semNada = ilhaDaVila([], v.praca);
    expect(semNada).toMatchObject({ x: 0, z: 0 });
    expect(semNada.raio).toBeGreaterThan(v.praca);
  });

  it("os caminhos vão da beira da praça até a frente de cada construção", () => {
    const v = distribuirVila(itens(8), { raio: 12 });
    const caminhos = caminhosDaVila(v.lotes, v.praca);
    expect(caminhos.length).toBeGreaterThan(0);
    for (const c of caminhos) {
      expect(Math.hypot(c.de.x, c.de.z)).toBeCloseTo(v.praca);
      expect(Math.hypot(c.ate.x, c.ate.z)).toBeGreaterThan(v.praca);
    }
  });

  it("a decoração cai sempre no mesmo lugar, fora dos lotes, dos caminhos e da praça", () => {
    const v = distribuirVila(itens(10), { raio: 12 });
    const ilha = ilhaDaVila(v.lotes, v.praca);
    const caminhos = caminhosDaVila(v.lotes, v.praca);
    const pedido = [
      { modelo: "arvore", quantidade: 12, faixa: "fora" as const, raio: 1.2, altura: 4 },
      { modelo: "pedra", quantidade: 6, faixa: "borda" as const, raio: 0.4, altura: 0.5 },
      { modelo: "banco", quantidade: 3, faixa: "dentro" as const, raio: 0.6, altura: 1 },
    ];
    const args = { ilha, praca: v.praca, lotes: v.lotes, caminhos };
    const a = espalharDecoracao(pedido, args);
    expect(espalharDecoracao(pedido, args)).toEqual(a);
    expect(a.length).toBeGreaterThan(8);
    expect(a.length).toBeLessThanOrEqual(21);
    const raioDe = (modelo: string) => pedido.find((p) => p.modelo === modelo)?.raio ?? 0;
    for (const e of a) {
      expect(Math.hypot(e.x - ilha.x, e.z - ilha.z)).toBeLessThan(ilha.raio);
      for (const l of v.lotes) expect(Math.hypot(l.x - e.x, l.z - e.z)).toBeGreaterThan(l.raio + raioDe(e.modelo));
      if (e.modelo === "banco") expect(Math.hypot(e.x, e.z)).toBeLessThan(v.praca);
      else expect(Math.hypot(e.x, e.z)).toBeGreaterThan(v.praca);
      expect(e.escala).toBeGreaterThanOrEqual(0.85);
      expect(e.escala).toBeLessThanOrEqual(1.15);
    }
    // Árvore (alta) não nasce na frente, do lado da câmera geral.
    for (const e of a.filter((x) => x.modelo === "arvore")) {
      const dx = e.x - ilha.x;
      const dz = e.z - ilha.z;
      expect((dx * Math.sin(0.5) + dz * Math.cos(0.5)) / Math.hypot(dx, dz)).toBeLessThanOrEqual(0.34);
    }
  });
});

describe("palco: o que vai para a cena", () => {
  const artes = { estrela: { svg: '<svg viewBox="0 0 50 100"></svg>', estatica: '<svg viewBox="0 0 50 100"></svg>' } };

  it("resolve modelo ou totem, o que já foi feito e a casa", () => {
    const dados = dadosDoPalco({ tema: TEMA, artes, casa: "verde", feitas: new Set(["portao"]), presentes: "todos" });
    expect(dados.construcoes.map((c) => c.id)).toEqual(["portao", "casinha", "totem"]);
    expect(dados.construcoes.map((c) => c.feita)).toEqual([true, false, false]);
    expect(dados.construcoes[0]?.modelo?.pecas).toHaveLength(3);
    expect(dados.construcoes[2]?.modelo).toBeUndefined();
    // Totem: altura pelo tamanho 3, largura pela arte em pé (proporção 0,5).
    expect(dados.construcoes[2]?.altura).toBeCloseTo(3.8);
    expect(dados.construcoes[2]?.largura).toBeCloseTo(1.9);
    expect(
      dadosDoPalco({ tema: TEMA, artes, casa: "azul", feitas: "todas", presentes: "todos" }).construcoes,
    ).toHaveLength(4);
    // O morador com modelo leva o id dele (é por ele que a cena reconhece um dublê no elenco).
    expect(dados.moradores.map((m) => [m.id, m.tipo, m.modeloId])).toEqual([
      ["bicho", "anda", "bicho"],
      ["voador", "voa", undefined],
    ]);
  });

  it("o lote de cada construção não muda quando outra fica pronta", () => {
    const antes = dadosDoPalco({ tema: TEMA, artes, feitas: new Set(), presentes: "todos" });
    const depois = dadosDoPalco({ tema: TEMA, artes, feitas: "todas", presentes: "todos" });
    expect(depois.construcoes.map((c) => c.lote)).toEqual(antes.construcoes.map((c) => c.lote));
  });

  it("morador: quem anda fica na praça, vira para onde vai e para de vez em quando", () => {
    const praca = 5;
    const anda = { tipo: "anda" as const, indice: 0 };
    let paradas = 0;
    let anterior = passoDoMorador(anda, praca, 0);
    for (let ms = 100; ms <= 60_000; ms += 100) {
      const p = passoDoMorador(anda, praca, ms);
      expect(Math.hypot(p.x, p.z)).toBeLessThan(praca);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThan(0.2);
      expect(Math.abs(p.estica - 1)).toBeLessThan(0.1);
      // Sem tranco: um décimo de segundo nunca leva longe.
      expect(Math.hypot(p.x - anterior.x, p.z - anterior.z)).toBeLessThan(0.35);
      if (Math.hypot(p.x - anterior.x, p.z - anterior.z) < 0.004) paradas += 1;
      anterior = p;
    }
    expect(paradas).toBeGreaterThan(3);
    expect(passoDoMorador(anda, praca, 12_345)).toEqual(passoDoMorador(anda, praca, 12_345));
  });

  it("morador: quem voa fica no alto batendo asa; quem é parado fica no lugar de descanso", () => {
    const voa = passoDoMorador({ tipo: "voa", indice: 1 }, 5, 4000);
    expect(voa.y).toBeGreaterThan(1.8);
    expect(voa.alto).toBe(voa.y);
    const parado = { tipo: "parado" as const, indice: 2 };
    const lugar = descansoDoMorador(2, 5);
    expect(passoDoMorador(parado, 5, 0)).toMatchObject(lugar);
    expect(passoDoMorador(parado, 5, 9000)).toMatchObject(lugar);
    expect(Math.hypot(lugar.x, lugar.z)).toBeLessThan(5);
  });
});

describe("linha do tempo: suavizações", () => {
  it("todas saem de 0 e chegam a 1, sem voltar atrás", () => {
    for (const tipo of ["entra", "sai", "ambos", "linear"] as const) {
      expect(suavizarTempo(tipo, 0)).toBeCloseTo(0);
      expect(suavizarTempo(tipo, 1)).toBeCloseTo(1);
      expect(suavizarTempo(tipo, -3)).toBe(0);
      expect(suavizarTempo(tipo, 7)).toBe(1);
      for (let u = 0.05; u <= 1; u += 0.05) {
        expect(suavizarTempo(tipo, u)).toBeGreaterThanOrEqual(suavizarTempo(tipo, u - 0.05));
      }
    }
    expect(suavizarTempo("entra", 0.5)).toBeLessThan(0.5);
    expect(suavizarTempo("sai", 0.5)).toBeGreaterThan(0.5);
    expect(suavizarTempo("ambos", 0.5)).toBeCloseTo(0.5);
    expect(suavizarTempo("linear", 0.3)).toBeCloseTo(0.3);
  });

  it("a janela, a mola e o quique", () => {
    expect(progressoDaJanela(0.2, 0.6, 0.1)).toBe(0);
    expect(progressoDaJanela(0.2, 0.6, 0.4)).toBeCloseTo(0.5);
    expect(progressoDaJanela(0.2, 0.6, 0.9)).toBe(1);
    // Janela de tamanho zero é um degrau.
    expect(progressoDaJanela(0.5, 0.5, 0.49)).toBe(0);
    expect(progressoDaJanela(0.5, 0.5, 0.5)).toBe(1);
    expect(mola(0)).toBeCloseTo(0);
    expect(mola(1)).toBeCloseTo(1);
    expect(Math.max(mola(0.6), mola(0.7), mola(0.8))).toBeGreaterThan(1);
    expect(quique(0)).toBeCloseTo(1);
    expect(quique(1)).toBeCloseTo(0);
    for (let u = 0; u <= 1; u += 0.05) expect(quique(u)).toBeGreaterThanOrEqual(-1e-9);
  });

  it("o céu da cena, o ritmo da trilha e o balanço da mão", () => {
    expect([5, 6, 15, 16, 18, 19, 23].map(periodoDaHora)).toEqual([
      "noite",
      "dia",
      "dia",
      "tarde",
      "tarde",
      "noite",
      "noite",
    ]);
    expect(ceuDaCena({ ceu: "agora" }, 20)).toBe("noite");
    expect(ceuDaCena({ ceu: "tarde" }, 3)).toBe("tarde");
    expect(ritmoDaTrilha(undefined)).toEqual({ particulas: 1, mao: 1 });
    expect(ritmoDaTrilha("calma").particulas).toBeLessThan(1);
    expect(ritmoDaTrilha("tensa").mao).toBeGreaterThan(ritmoDaTrilha("festa").mao);
    expect(balancoDaMao(3210, 0)).toEqual({ x: 0, y: 0 });
    for (let ms = 0; ms < 20_000; ms += 250) {
      const b = balancoDaMao(ms, 1);
      expect(Math.abs(b.x)).toBeLessThan(0.02);
      expect(Math.abs(b.y)).toBeLessThan(0.02);
    }
    expect(balancoDaMao(4000, 0.5)).toEqual(balancoDaMao(4000, 0.5));
  });
});

describe("linha do tempo: câmera", () => {
  const geral: Pose = { pos: [10, 8, 20], olha: [0, 1, 0] };
  const alvos = (id: string) =>
    id === "casa"
      ? { pos: [4, 0, -6] as [number, number, number], altura: 3 }
      : id === "virada"
        ? { pos: [0, 0, 0] as [number, number, number], altura: 2, giro: 90 }
        : undefined;

  it("o quadro fixo, o relativo e o geral", () => {
    expect(resolverQuadro({ t: 0, pos: [1, 2, 3], olha: [4, 5, 6] }, alvos, geral)).toEqual({
      pos: [1, 2, 3],
      olha: [4, 5, 6],
    });
    expect(resolverQuadro({ t: 0, geral: true }, alvos, geral)).toBe(geral);
    // Ângulo 0: de frente (+z), na altura pedida, olhando o meio do alvo.
    const frente = resolverQuadro({ t: 0, alvo: "casa", distancia: 10, altura: 4, angulo: 0 }, alvos, geral);
    expect(frente.pos[0]).toBeCloseTo(4);
    expect(frente.pos[1]).toBeCloseTo(4);
    expect(frente.pos[2]).toBeCloseTo(4);
    expect(frente.olha).toEqual([4, 1.5, -6]);
    // 90 graus: pelo lado +x.
    const lado = resolverQuadro({ t: 0, alvo: "casa", distancia: 10, altura: 0, angulo: 90 }, alvos, geral);
    expect(lado.pos[0]).toBeCloseTo(14);
    expect(lado.pos[2]).toBeCloseTo(-6);
    // O ângulo conta a partir da FRENTE do alvo: virado 90 graus, a frente dele é +x.
    const virada = resolverQuadro({ t: 0, alvo: "virada", distancia: 5, altura: 0, angulo: 0 }, alvos, geral);
    expect(virada.pos[0]).toBeCloseTo(5);
    expect(virada.pos[2]).toBeCloseTo(0);
  });

  it("alvo que ainda não existe cai para a vista geral; sem medidas, valem os padrões", () => {
    expect(resolverQuadro({ t: 0, alvo: "sumido" }, alvos, geral)).toBe(geral);
    const padrao = resolverQuadro({ t: 0, alvo: "casa" }, alvos, geral);
    expect(Math.hypot(padrao.pos[0] - 4, padrao.pos[2] + 6)).toBeCloseTo(9);
    expect(padrao.pos[1]).toBeCloseTo(4);
  });

  it("passa por todos os quadros-chave, parada nas pontas e sem tranco no meio", () => {
    const quadros = [
      { t: 0, pose: { pos: [0, 5, 20], olha: [0, 1, 0] } as Pose },
      { t: 0.4, pose: { pos: [10, 4, 10], olha: [2, 1, 0] } as Pose },
      { t: 1, pose: { pos: [12, 8, -4], olha: [0, 2, -3] } as Pose },
    ];
    for (const q of quadros) {
      const em = cameraEm(quadros, q.t);
      q.pose.pos.forEach((v, i) => expect(em.pos[i]).toBeCloseTo(v));
      q.pose.olha.forEach((v, i) => expect(em.olha[i]).toBeCloseTo(v));
    }
    expect(cameraEm(quadros, -1)).toBe(quadros[0]?.pose);
    expect(cameraEm(quadros, 2)).toBe(quadros[2]?.pose);
    // Sai e chega parada: perto das pontas, quase não anda.
    const passo = (a: number, b: number) => {
      const [p, q] = [cameraEm(quadros, a), cameraEm(quadros, b)];
      return Math.hypot(p.pos[0] - q.pos[0], p.pos[1] - q.pos[1], p.pos[2] - q.pos[2]);
    };
    expect(passo(0, 0.01)).toBeLessThan(passo(0.2, 0.21) * 0.3);
    expect(passo(0.99, 1)).toBeLessThan(passo(0.7, 0.71) * 0.3);
    // Contínua: um centésimo do filme nunca dá um salto (nem ao cruzar o quadro do meio).
    for (let t = 0; t < 1; t += 0.01) expect(passo(t, t + 0.01)).toBeLessThan(1.2);
    // No quadro do meio a velocidade não zera (a curva atravessa, não para).
    expect(passo(0.395, 0.405)).toBeGreaterThan(0.1);
  });

  it("a vista geral enquadra de cima e de três quartos, mais longe quanto maior a vila", () => {
    const pequena = poseGeral(6, 3);
    const grande = poseGeral(20, 3);
    expect(pequena.pos[1]).toBeGreaterThan(pequena.olha[1]);
    expect(pequena.pos[0]).toBeGreaterThan(0);
    expect(pequena.pos[2]).toBeGreaterThan(0);
    expect(Math.hypot(...grande.pos)).toBeGreaterThan(Math.hypot(...pequena.pos) * 2);
  });
});

describe("linha do tempo: atores, efeitos e legendas", () => {
  const base: EstadoDoAtor = { pos: [1, 0, 2], rot: [0, 30, 0], escala: 1, visivel: true };
  const acao = (a: Record<string, unknown>) =>
    temaSchema.parse(comCena({ acoes: [{ quem: "casinha", de: 0.2, ate: 0.6, ...a }] })).cinema?.cenas[0]?.acoes ?? [];
  const DUR = 9000;

  it("sem ação, é o estado de base; mover chega ao destino no fim da janela", () => {
    expect(atorEm(base, [], 0.5, DUR)).toEqual(base);
    const mover = acao({ tipo: "mover", para: [5, 0, -2], suave: "linear" });
    expect(atorEm(base, mover, 0.1, DUR).pos).toEqual([1, 0, 2]);
    const meio = atorEm(base, mover, 0.4, DUR).pos;
    [3, 0, 0].forEach((v, i) => expect(meio[i]).toBeCloseTo(v));
    expect(atorEm(base, mover, 0.6, DUR).pos).toEqual([5, 0, -2]);
    expect(atorEm(base, mover, 1, DUR).pos).toEqual([5, 0, -2]);
    // O estado de base não é alterado.
    expect(base.pos).toEqual([1, 0, 2]);
  });

  it("girar e escalar pela fração da janela", () => {
    const girar = acao({ tipo: "girar", valor: 180, suave: "linear" });
    expect(atorEm(base, girar, 0.4, DUR).rot[1]).toBeCloseTo(120);
    expect(atorEm(base, girar, 0.9, DUR).rot[1]).toBeCloseTo(210);
    const escalar = acao({ tipo: "escalar", valor: 3, suave: "linear" });
    expect(atorEm(base, escalar, 0.4, DUR).escala).toBeCloseTo(2);
    expect(atorEm(base, escalar, 1, DUR).escala).toBeCloseTo(3);
  });

  it("surgir: escondido antes, cresce com mola e fica; sumir: some e não volta", () => {
    const surgir = acao({ tipo: "surgir" });
    expect(atorEm(base, surgir, 0.1, DUR).visivel).toBe(false);
    expect(atorEm(base, surgir, 0.25, DUR)).toMatchObject({ visivel: true });
    expect(atorEm(base, surgir, 0.25, DUR).escala).toBeLessThan(1);
    expect(atorEm(base, surgir, 0.9, DUR).escala).toBeCloseTo(1);
    const sumir = acao({ tipo: "sumir" });
    expect(atorEm(base, sumir, 0.1, DUR).visivel).toBe(true);
    expect(atorEm(base, sumir, 0.7, DUR).visivel).toBe(false);
  });

  it("pular sobe e volta; cair vem do alto e assenta; flutuar volta ao lugar", () => {
    const pular = acao({ tipo: "pular", valor: 2 });
    expect(atorEm(base, pular, 0.4, DUR).pos[1]).toBeCloseTo(2);
    expect(atorEm(base, pular, 0.6, DUR).pos[1]).toBeCloseTo(0);
    const cair = acao({ tipo: "cair", valor: 6 });
    expect(atorEm(base, cair, 0.1, DUR).visivel).toBe(false);
    expect(atorEm(base, cair, 0.2, DUR).pos[1]).toBeCloseTo(6);
    expect(atorEm(base, cair, 0.6, DUR).pos[1]).toBeCloseTo(0);
    const flutuar = acao({ tipo: "flutuar", valor: 0.5 });
    expect(Math.abs(atorEm(base, flutuar, 0.3, DUR).pos[1])).toBeGreaterThan(0);
    expect(atorEm(base, flutuar, 0.6, DUR).pos[1]).toBeCloseTo(0);
  });

  it("construir: escondida antes, a obra anda de 0 a 1 e depois a construção fica pronta", () => {
    const construir = acao({ tipo: "construir" });
    expect(atorEm(base, construir, 0.1, DUR)).toMatchObject({ visivel: false });
    expect(atorEm(base, construir, 0.2, DUR)).toMatchObject({ visivel: true, obra: 0 });
    expect(atorEm(base, construir, 0.4, DUR).obra).toBeCloseTo(0.5);
    const pronta = atorEm(base, construir, 0.6, DUR);
    expect(pronta.visivel).toBe(true);
    expect(pronta.obra).toBeUndefined();
  });

  it("efeitos no ar, a legenda da vez e o cartão de título", () => {
    const c = TEMA.cinema?.cenas.find((x) => x.id === "capitulo");
    if (!c) throw new Error("sem a cena de teste");
    expect(efeitosEm(c.efeitos, 0.3)).toEqual([]);
    expect(efeitosEm(c.efeitos, 0.75)).toEqual([{ indice: 0, progresso: 0.5 }]);
    expect(legendaEm(c.legendas, 0.05)).toBe(-1);
    expect(legendaEm(c.legendas, 0.3)).toBe(0);
    expect(legendaEm(c.legendas, 0.7)).toBe(-1);
    expect(cartaoDeTituloAte(9000)).toBeCloseTo(2600 / 9000);
    expect(cartaoDeTituloAte(3000)).toBeCloseTo(0.3);
  });
});

describe("cinema: quando uma cena toca", () => {
  const base = (cartas: number) => ({ cartas, total: 6 });
  const estado = (extra: Partial<EstadoDaTemporada> = {}) => ({ ...vazio({ aberturaVista: true }), ...extra });

  it("só toca quando o gatilho PASSA a valer, na ordem do tema", () => {
    const antes = estado();
    expect(cinemaDoEvento(antes, antes, base(1), base(1), TEMA)).toEqual([]);
    expect(cinemaDoEvento(antes, antes, base(1), base(2), TEMA).map((c) => c.id)).toEqual([
      "capitulo",
      "outra-do-capitulo",
    ]);
    // Já valia antes (tema novo no meio do lote): não toca sozinha.
    expect(cinemaDoEvento(antes, antes, base(2), base(2), TEMA)).toEqual([]);
    expect(cinemaDoEvento(antes, antes, base(5), base(6), TEMA).map((c) => c.id)).toEqual(["do-fim"]);
  });

  it("respeita a casa e o que ela já viu", () => {
    const azul = estado({ casa: "azul" });
    const verde = estado({ casa: "verde" });
    expect(cinemaDoEvento(azul, azul, base(2), base(3), TEMA).map((c) => c.id)).toEqual(["so-azul"]);
    expect(cinemaDoEvento(verde, verde, base(2), base(3), TEMA)).toEqual([]);
    const jaViu = verCinema(estado(), "capitulo", new Date("2030-01-01T10:00:00Z"));
    expect(cinemaDoEvento(estado(), jaViu, base(1), base(2), TEMA).map((c) => c.id)).toEqual(["outra-do-capitulo"]);
  });

  it("a abertura dispara a cena de casa e a de abertura no mesmo evento", () => {
    const r = aplicarEvento(vazio(), { tipo: "abriu", casa: "azul" }, ctx(0), TEMA);
    expect(r.cinema).toEqual(["da-casa", "da-abertura"]);
    // Sem casa escolhida, só a de abertura.
    expect(aplicarEvento(vazio(), { tipo: "abriu" }, ctx(0), TEMA).cinema).toEqual(["da-abertura"]);
  });

  it("o Próxima que fecha a carta do gatilho dispara; o seguinte, não", () => {
    let e = aplicarEvento(vazio(), { tipo: "abriu", casa: "verde" }, ctx(0), TEMA).estado;
    const uma = aplicarEvento(e, { tipo: "avancou" }, ctx(1, { fechadas: 0 }), TEMA);
    expect(uma.cinema).toBeUndefined();
    e = uma.estado;
    const duas = aplicarEvento(e, { tipo: "avancou" }, ctx(2, { fechadas: 1 }), TEMA);
    expect(duas.cinema).toEqual(["capitulo", "outra-do-capitulo"]);
    e = duas.estado;
    // O motor não marca como vista (é a tela, ao abrir); mesmo assim não repete: o gatilho já valia.
    expect(e.cinema).toEqual({});
    const tres = aplicarEvento(e, { tipo: "avancou" }, ctx(3, { fechadas: 2 }), TEMA);
    expect(tres.cinema).toBeUndefined();
    // Dar nota não fecha carta: nada dispara.
    expect(aplicarEvento(e, { tipo: "enviaria" }, ctx(4, { fechadas: 3 }), TEMA).cinema).toBeUndefined();
  });

  it("tema sem cinema não devolve nada", () => {
    const { cinema: _fora, ...sem } = BASE;
    const tema: Tema = temaSchema.parse(sem);
    expect(aplicarEvento(vazio(), { tipo: "abriu", casa: "azul" }, ctx(0), tema).cinema).toBeUndefined();
  });

  it("ver marca uma vez; o diário lista na ordem em que ela viu", () => {
    const a = verCinema(estado(), "do-fim", new Date("2030-01-01T10:00:00Z"));
    const b = verCinema(a, "capitulo", new Date("2030-01-01T11:00:00Z"));
    expect(verCinema(b, "capitulo", new Date("2031-01-01T00:00:00Z"))).toBe(b);
    expect(b.cinema.capitulo?.em).toBe("2030-01-01T11:00:00.000Z");
    expect(cinemaVisto(b, TEMA).map((v) => v.cena.id)).toEqual(["do-fim", "capitulo"]);
    // Cena que saiu do tema não aparece.
    expect(cinemaVisto(verCinema(b, "sumida", new Date()), TEMA)).toHaveLength(2);
    expect(cinemaVisto(estado(), TEMA)).toEqual([]);
  });

  it("a leitura do documento é tolerante", () => {
    expect(lerCinema(undefined)).toEqual({});
    expect(lerCinema("x")).toEqual({});
    expect(lerCinema([1, 2])).toEqual({});
    expect(
      lerCinema({
        boa: { em: "2030-01-01T10:00:00.000Z" },
        "Id Ruim": { em: "2030-01-01T10:00:00.000Z" },
        semData: {},
        torta: { em: "ontem" },
        nula: null,
      }),
    ).toEqual({ boa: { em: "2030-01-01T10:00:00.000Z" } });
    expect(lerEstado({ cinema: { boa: { em: "2030-01-01T10:00:00.000Z" } } }).cinema).toEqual({
      boa: { em: "2030-01-01T10:00:00.000Z" },
    });
    expect(lerEstado({}).cinema).toEqual({});
    expect(lerEstado({ cinema: 7 }).cinema).toEqual({});
  });
});

describe("validador: avisos do 3D", () => {
  it("tema sem modelos nem cinema não tem aviso", () => {
    expect(avisosDo3d(temaSchema.parse({ ...TEMA_NEUTRO, casas: CASAS }))).toEqual([]);
  });

  it("avisa de modelo sem uso, de quem vira totem e de cenas no mesmo gatilho", () => {
    const avisos = avisosDo3d(TEMA).join("\n");
    expect(avisos).toMatch(/modelo definido e não usado: arvore/);
    expect(avisos).toMatch(/construção sem modelo \(aparece no 3D como totem com a arte 2D\): totem/);
    expect(avisos).toMatch(/morador sem modelo .*: voador/);
    expect(avisos).toMatch(/"capitulo" e "outra-do-capitulo" têm o mesmo gatilho/);
    // A árvore passa a ser usada pela decoração: o aviso some.
    const comDecoracao = temaSchema.parse({
      ...BASE,
      mundo: { ...MUNDO, decoracao: [{ modelo: "arvore", quantidade: 4 }] },
    });
    expect(avisosDo3d(comDecoracao).join("\n")).not.toMatch(/não usado/);
  });

  it("avisa de modelo fora do chão e de construir fora do gatilho da construção", () => {
    const flutua = { pecas: [{ forma: "caixa", tamanho: [1, 1, 1], pos: [0, 1.5, 0], cor: "#ffffff" }] };
    const tema = temaSchema.parse({
      ...BASE,
      modelos: { ...MODELOS, flutua },
      cinema: {
        cenas: [
          cena({
            id: "fora-de-hora",
            quando: { cartas: 5 },
            elenco: [{ id: "f", modelo: "flutua" }],
            acoes: [{ quem: "casinha", de: 0.1, ate: 0.9, tipo: "construir" }],
            legendas: [
              { de: 0.1, ate: 0.6, texto: "Uma." },
              { de: 0.4, ate: 0.9, texto: "Outra, por cima." },
            ],
          }),
        ],
      },
    });
    const avisos = avisosDo3d(tema).join("\n");
    expect(avisos).toMatch(/modelo "flutua": a base está em y = 1\.00/);
    expect(avisos).toMatch(/cinema "fora-de-hora": "construir" em "casinha", mas o gatilho dela é outro/);
    expect(avisos).toMatch(/cinema "fora-de-hora": legendas com janelas sobrepostas/);
  });

  it("cinema sem modelos ou sem mundo é aviso, não erro", () => {
    const soCinema = temaSchema.parse({ ...TEMA_NEUTRO, cinema: { cenas: [cena({ quando: { cartas: 1 } })] } });
    const avisos = avisosDo3d(soCinema).join("\n");
    expect(avisos).toMatch(/cinema sem "modelos"/);
    expect(avisos).toMatch(/cinema sem "mundo"/);
  });
});

describe("peças que acendem: o halo acompanha o tamanho da peça", () => {
  const modelo = (pecas: unknown[]) => temaSchema.parse({ ...BASE, modelos: { ...MODELOS, m: { pecas } } }).modelos?.m;

  it("olho pequeno, brilho pequeno; janela, halo de janela; facho fino conta pela espessura", () => {
    const luzes = luzesDoModelo(
      modelo([
        { forma: "esfera", raio: 0.04, pos: [0, 1, 0], cor: "#ffffff", emissivo: "#d7ff7a" },
        { forma: "caixa", tamanho: [0.6, 0.6, 0.1], pos: [0, 1, 1], cor: "#ffffff", emissivo: "#ffcf6b" },
        { forma: "caixa", tamanho: [3.4, 0.16, 0.3], pos: [0, 6, 0], cor: "#ffffff", emissivo: "#ffe9a8" },
        { forma: "cilindro", raio: 0.6, altura: 0.9, pos: [0, 6, 0], cor: "#ffffff", emissivo: "#ffd25e" },
        { forma: "caixa", tamanho: [1, 1, 1], pos: [0, 0.5, 0], cor: "#ffffff" },
      ]) ?? { pecas: [] },
    );
    // Da maior para a menor, só as que acendem.
    expect(luzes.map((l) => Number(l.tamanho.toFixed(2)))).toEqual([1.2, 0.6, 0.3, 0.08]);
    const halos = luzes.map((l) => tamanhoDoHalo(l));
    expect(halos[3]).toBeLessThan(0.3);
    expect(halos[1]).toBeCloseTo(1.8);
    expect(halos[2]).toBeLessThan(1);
    // Peça enorme não vira um clarão do tamanho da cena.
    expect(tamanhoDoHalo({ tamanho: 2.4 })).toBeLessThan(5.5);
  });

  it("a escala do modelo entra na conta", () => {
    const [luz] = luzesDoModelo({
      escala: 2,
      pecas: modelo([{ forma: "esfera", raio: 0.1, pos: [0, 1, 0], cor: "#ffffff", emissivo: "#ffffff" }])?.pecas ?? [],
    });
    expect(luz?.tamanho).toBeCloseTo(0.4);
    expect(luz?.pos.y).toBeCloseTo(2);
  });
});
