// @vitest-environment node
import { describe, expect, it } from "vitest";
import { identidadesDe } from "../../src/lib/outbound/calibragem";
import {
  aplicarEscolhasDePar,
  compararPares,
  frasesMarcaveis,
  ladosDoPar,
  leituraDePares,
  ordemDosPares,
  paresDoLote,
  progressoDosLotes,
  relatorioDePares,
  segmentosDoTexto,
  validarOperacoesDePar,
} from "../../src/lib/outbound/calibragem-pares";
import { parseArquivoDeCartas } from "../../src/lib/outbound/carta";
import { juntarArquivosDeCartas, mesclarLetters } from "../../src/lib/outbound/cartas-core";
import type { Letter } from "../../src/lib/outbound/types";
import {
  fluxoDeParesInicial,
  passoDePar,
  type FluxoDePares,
} from "../../src/app/interno/outbound/calibrar/fluxo-pares";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
const CORPO_1 =
  "Oi Ana, tudo bem?\n\nVi a notícia do CD novo da Aurora. A conferência costuma travar primeiro.\n\nTopa conversar na quinta?";
const CORPO_2 = "Ana, o CD novo da Aurora chamou minha atenção. Fiz algo parecido para um galpão.\n\nQuinta ou sexta?";

function carta(id: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "pares-teste",
    contactId: "c-ana",
    estrategia: "S1",
    motivo: "CD novo.",
    fatosUsados: ["noticia-1"],
    toques: [{ id: "t1", offsetDays: 0, assunto: "o CD novo", corpo: CORPO_1 }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-09T12:00:00Z",
    simulada: true,
    ...over,
  };
}

function par(n: number, contactId: string, atributos: [Record<string, string>, Record<string, string>]): Letter[] {
  return [
    carta(`l-${n}-x`, { contactId, par: `p${n}`, variante: "x", atributos: atributos[0] }),
    carta(`l-${n}-y`, {
      contactId,
      par: `p${n}`,
      variante: "y",
      atributos: atributos[1],
      toques: [{ id: "t1", offsetDays: 0, assunto: "galpão parecido", corpo: CORPO_2 }],
    }),
  ];
}

const T1 = { id: "t1" as const, offsetDays: 0, assunto: "o CD novo", corpo: CORPO_1 };
const CONTEUDO = { estrategia: "S1", motivo: "CD novo.", fatosUsados: ["noticia-1"], toques: [T1] };

describe("importar: arquivo com pares", () => {
  it("lê os pares, carimba par e variante e aceita cartas soltas no mesmo arquivo", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "pares-teste",
      cartas: [{ contactId: "c-bia", ...CONTEUDO }],
      pares: [
        {
          par: "p01",
          contactId: "c-ana",
          cartas: [
            { variante: "curta", ...CONTEUDO },
            { variante: "com-prova", ...CONTEUDO, atributos: { prova: "case-galpao" } },
          ],
        },
      ],
    });
    expect(arquivo.rejeitadas).toEqual([]);
    expect(arquivo.cartas.map((c) => [c.contactId, c.par, c.variante])).toEqual([
      ["c-bia", undefined, undefined],
      ["c-ana", "p01", "curta"],
      ["c-ana", "p01", "com-prova"],
    ]);
  });

  it("sem variante vira 1 e 2; par com uma carta, variante repetida ou carta inválida cai inteiro", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "pares-teste",
      pares: [
        { par: "p01", contactId: "c-ana", cartas: [CONTEUDO, CONTEUDO] },
        { par: "p02", contactId: "c-bia", cartas: [CONTEUDO] },
        {
          par: "p03",
          contactId: "c-caio",
          cartas: [
            { variante: "a", ...CONTEUDO },
            { variante: "a", ...CONTEUDO },
          ],
        },
        { par: "p04", contactId: "c-duda", cartas: [CONTEUDO, { ...CONTEUDO, toques: [] }] },
        { par: "tem espaço", contactId: "c-eva", cartas: [CONTEUDO, CONTEUDO] },
      ],
    });
    expect(arquivo.cartas.map((c) => c.variante)).toEqual(["1", "2"]);
    expect(arquivo.rejeitadas.map((r) => r.indice)).toEqual([1, 2, 3, 4]);
    expect(arquivo.rejeitadas[0]?.erro).toContain("exatamente 2");
    expect(arquivo.rejeitadas[1]?.erro).toContain("mesma variante");
    expect(arquivo.rejeitadas[2]?.erro).toContain('par "p04"');
  });

  it("arquivo sem cartas nem pares é erro claro", () => {
    expect(() => parseArquivoDeCartas({ lote: "x", pares: [] })).toThrow(/cartas.*pares/);
  });

  it("juntar arquivos: o mesmo par e variante em dois arquivos fica com o primeiro", () => {
    const um = parseArquivoDeCartas({
      lote: "l",
      pares: [{ par: "p01", contactId: "c-ana", cartas: [CONTEUDO, CONTEUDO] }],
    });
    const lote = juntarArquivosDeCartas([
      { origem: "a.json", arquivo: um },
      { origem: "b.json", arquivo: um },
    ]);
    expect(lote.cartas).toHaveLength(2);
    expect(lote.rejeitadas).toHaveLength(2);
    expect(lote.rejeitadas[0]?.erro).toContain("já veio em a.json");
  });
});

describe("store: duas cartas do mesmo lead no mesmo lote", () => {
  it("par e carta solta com a mesma estratégia convivem; reimportar o par substitui no lugar", () => {
    const solta = carta("l-solta");
    const [x, y] = par(1, "c-ana", [{}, {}]) as [Letter, Letter];
    const m = mesclarLetters([solta], [x, y], "estrategia");
    expect(m.rows.map((l) => l.id)).toEqual(["l-solta", "l-1-x", "l-1-y"]);
    const de_novo = mesclarLetters(m.rows, [{ ...x, id: "novo-x", motivo: "outro" }], "estrategia");
    expect(de_novo.substituidas).toBe(1);
    expect(de_novo.rows.find((l) => l.par === "p1" && l.variante === "x")?.id).toBe("l-1-x");
  });

  it("a escolha do par é decisão humana: texto igual mantém, texto novo preserva a antiga", () => {
    const [x] = par(1, "c-ana", [{}, {}]) as [Letter, Letter];
    const escolhida: Letter = {
      ...x,
      escolhasPar: { alicia: { resultado: "venceu", contra: "l-1-y", lado: "A", em: "t", por: "dev@local" } },
    };
    const igual = mesclarLetters([escolhida], [{ ...x, id: "n" }], "estrategia");
    expect(igual.rows[0]?.escolhasPar?.alicia?.resultado).toBe("venceu");
    const mudou = mesclarLetters(
      [escolhida],
      [{ ...x, id: "n", toques: [{ ...T1, corpo: "Outro texto. Quinta?" }] }],
      "estrategia",
    );
    expect(mudou.preservadas).toHaveLength(1);
    expect(mudou.rows[0]).toEqual(escolhida);
  });
});

describe("pares do lote e sorteio dos lados", () => {
  const letters = [
    ...par(1, "c-ana", [{}, {}]),
    ...par(2, "c-bia", [{}, {}]),
    carta("l-solta", { contactId: "c-caio" }),
    carta("l-meio", { contactId: "c-duda", par: "p9" }),
  ];

  it("agrupa por lead e par; meio par e carta solta ficam de fora com contagem", () => {
    const p = paresDoLote(letters);
    expect(p.pares.map((x) => x.chave)).toEqual(["c-ana|p1", "c-bia|p2"]);
    expect(p.incompletos).toEqual([{ par: "p9", contactId: "c-duda", cartas: 1 }]);
    expect(p.soltas).toBe(1);
  });

  it("lados e ordem estáveis por avaliador, e variam entre avaliadores", () => {
    const muitos = Array.from({ length: 20 }, (_, i) => par(i, `c-${i}`, [{}, {}])).flat();
    const { pares } = paresDoLote(muitos);
    const ladoA = (nome: string) => pares.map((p) => ladosDoPar(p, nome).A.id);
    expect(ladoA("luigi")).toEqual(ladoA("luigi"));
    expect(ladoA("luigi")).not.toEqual(ladoA("alicia"));
    expect(ordemDosPares(pares, "alicia").map((p) => p.chave)).toEqual(
      ordemDosPares(pares, "alicia").map((p) => p.chave),
    );
    const { A, B } = ladosDoPar(pares[0]!, "alicia");
    expect(new Set([A.id, B.id])).toEqual(new Set(pares[0]!.cartas.map((c) => c.id)));
  });

  it("segmentos refazem o texto e cada frase tocável é uma frase marcável", () => {
    const segs = segmentosDoTexto(CORPO_1);
    expect(segs.map((s) => s.texto).join("")).toBe(CORPO_1);
    const marcaveis = new Set(frasesMarcaveis(carta("x")));
    for (const s of segs) if (s.frase) expect(marcaveis.has(s.frase), s.frase).toBe(true);
    expect(marcaveis.has("o CD novo")).toBe(true);
  });
});

describe("gravar a escolha do par", () => {
  const letters = par(1, "c-ana", [{}, {}]);
  const carimbo = { por: "dev@local", em: "2026-12-09T13:00:00Z", avaliador: "alicia" };

  it("valida a operação com mensagem clara", () => {
    expect(() => validarOperacoesDePar([])).toThrow("Nenhuma escolha");
    expect(() => validarOperacoesDePar([{ a: "x", b: "x", escolha: null }])).toThrow("a mesma");
    expect(() => validarOperacoesDePar([{ a: "x", b: "y", escolha: { vencedora: "C" } }])).toThrow('"A", "B"');
    expect(() =>
      validarOperacoesDePar([
        { a: "x", b: "y", escolha: { vencedora: "A", frases: { A: [{ frase: "x", marca: "meh" }] } } },
      ]),
    ).toThrow("ruim");
  });

  it("grava nas duas cartas, do ponto de vista de cada uma; frase que não está na carta não entra", () => {
    const ops = validarOperacoesDePar([
      {
        a: "l-1-y",
        b: "l-1-x",
        escolha: {
          vencedora: "B",
          frases: {
            A: [{ frase: "Quinta ou sexta?", marca: "boa" }],
            B: [
              { frase: "Topa conversar na quinta?", marca: "ruim" },
              { frase: "frase inventada", marca: "ruim" },
            ],
          },
          comentario: "A B é mais direta.",
        },
      },
    ]);
    const r = aplicarEscolhasDePar(letters, ops, carimbo);
    expect(r.gravados).toEqual(["l-1-y|l-1-x"]);
    const x = r.rows.find((l) => l.id === "l-1-x")?.escolhasPar?.alicia;
    const y = r.rows.find((l) => l.id === "l-1-y")?.escolhasPar?.alicia;
    expect(x).toMatchObject({ resultado: "venceu", lado: "B", contra: "l-1-y", comentario: "A B é mais direta." });
    expect(x?.frases).toEqual([{ frase: "Topa conversar na quinta?", marca: "ruim" }]);
    expect(y).toMatchObject({ resultado: "perdeu", lado: "A", frases: [{ frase: "Quinta ou sexta?", marca: "boa" }] });
    // status, texto e notas de carta a carta ficam como estavam
    expect(r.rows.map((l) => [l.status, l.avaliacao])).toEqual(letters.map((l) => [l.status, l.avaliacao]));
  });

  it("não mexe na escolha de outro avaliador, desfaz só a dele e recusa o que não é par", () => {
    const comLuigi = aplicarEscolhasDePar(letters, [{ a: "l-1-x", b: "l-1-y", escolha: { vencedora: "nenhuma" } }], {
      ...carimbo,
      avaliador: "luigi",
    }).rows;
    const comAlicia = aplicarEscolhasDePar(
      comLuigi,
      [{ a: "l-1-x", b: "l-1-y", escolha: { vencedora: "A" } }],
      carimbo,
    ).rows;
    expect(comAlicia[0]?.escolhasPar?.luigi?.resultado).toBe("nenhuma");
    expect(comAlicia[0]?.escolhasPar?.alicia?.resultado).toBe("venceu");
    const desfeito = aplicarEscolhasDePar(comAlicia, [{ a: "l-1-x", b: "l-1-y", escolha: null }], carimbo);
    expect(desfeito.desfeitos).toHaveLength(1);
    expect(Object.keys(desfeito.rows[0]?.escolhasPar ?? {})).toEqual(["luigi"]);

    const outro = carta("l-outro", { contactId: "c-bia", par: "p1" });
    const r = aplicarEscolhasDePar(
      [...letters, outro],
      [
        { a: "l-1-x", b: "l-outro", escolha: { vencedora: "A" } },
        { a: "l-1-x", b: "sumiu", escolha: { vencedora: "A" } },
      ],
      carimbo,
    );
    expect(r.recusados).toHaveLength(1);
    expect(r.naoEncontrados).toEqual(["l-1-x|sumiu"]);
    expect(r.gravados).toEqual([]);
  });

  it("progresso do lote de pares conta pares escolhidos pelo avaliador", () => {
    const todas = [...letters, ...par(2, "c-bia", [{}, {}])];
    const rows = aplicarEscolhasDePar(todas, [{ a: "l-1-x", b: "l-1-y", escolha: { vencedora: "A" } }], carimbo).rows;
    expect(progressoDosLotes(rows, "alicia")).toEqual([
      { lote: "pares-teste", total: 2, avaliadas: 1, porPares: true },
    ]);
    expect(progressoDosLotes(rows, "luigi")[0]?.avaliadas).toBe(0);
  });
});

describe("fluxo da tela por pares", () => {
  const inicial = (): FluxoDePares =>
    fluxoDeParesInicial([
      { chave: "k1", a: "a1", b: "b1" },
      { chave: "k2", a: "a2", b: "b2", escolha: { vencedora: "A" } },
      { chave: "k3", a: "a3", b: "b3" },
    ]);

  it("abre no primeiro par sem escolha; tocar frase sem escolha não grava", () => {
    const f = inicial();
    expect(f.atual).toBe(0);
    const p = passoDePar(f, { tipo: "marcar", lado: "A", frase: "Oi." });
    expect(p.gravar).toEqual([]);
    expect(p.fluxo.rascunho.frases.A).toEqual({ "Oi.": "ruim" });
  });

  it("frase gira ruim, boa, limpa; escolher grava com as frases; a mesma escolha de novo desfaz", () => {
    let f = inicial();
    f = passoDePar(f, { tipo: "marcar", lado: "B", frase: "X." }).fluxo;
    f = passoDePar(f, { tipo: "marcar", lado: "B", frase: "X." }).fluxo;
    expect(f.rascunho.frases.B).toEqual({ "X.": "boa" });
    const escolha = passoDePar(f, { tipo: "escolher", vencedora: "B" });
    expect(escolha.gravar).toEqual([
      { a: "a1", b: "b1", escolha: { vencedora: "B", frases: { B: [{ frase: "X.", marca: "boa" }] } } },
    ]);
    // Com frase marcada, a mesma escolha de novo desfaz SÓ a vencedora na tela: o que está no banco (as
    // frases) fica, e nada vai `null`.
    const desfaz = passoDePar(escolha.fluxo, { tipo: "escolher", vencedora: "B" });
    expect(desfaz.gravar).toEqual([]);
    expect(desfaz.fluxo.rascunho.vencedora).toBeNull();
    expect(desfaz.fluxo.salvas.k1).toMatchObject({ vencedora: "B" });
    // Sem nada escrito, aí sim o par volta a ficar sem escolha no banco.
    const limpa = passoDePar(inicial(), { tipo: "escolher", vencedora: "A" });
    const semNada = passoDePar(limpa.fluxo, { tipo: "escolher", vencedora: "A" });
    expect(semNada.gravar).toEqual([{ a: "a1", b: "b1", escolha: null }]);
    expect(semNada.fluxo.salvas.k1).toBeUndefined();
    f = passoDePar(escolha.fluxo, { tipo: "marcar", lado: "B", frase: "X." }).fluxo;
    expect(f.rascunho.frases.B).toEqual({});
  });

  it("próximo pula o que já foi escolhido, volta com 'anterior' e abre o resumo no fim", () => {
    let f = inicial();
    expect(passoDePar(f, { tipo: "proximo" }).fluxo).toBe(f); // sem escolha não anda
    f = passoDePar(f, { tipo: "escolher", vencedora: "nenhuma" }).fluxo;
    const p = passoDePar(f, { tipo: "proximo" });
    expect(p.fluxo.atual).toBe(2);
    expect(p.gravar[0]?.escolha?.vencedora).toBe("nenhuma");
    const volta = passoDePar(p.fluxo, { tipo: "anterior" });
    expect(volta.fluxo.atual).toBe(1);
    expect(volta.fluxo.rascunho.vencedora).toBe("A");
    let fim = passoDePar(p.fluxo, { tipo: "escolher", vencedora: "A" }).fluxo;
    fim = passoDePar(fim, { tipo: "proximo" }).fluxo;
    expect(fim.resumo).toBe(true);
  });
});

describe("aprender: leitura dos pares", () => {
  const contatos = [
    { id: "c-ana", nome: "Ana", sobrenome: "Lima", empresa: "Transportes Aurora" },
    { id: "c-bia", nome: "Bia", empresa: "Aurora Cargas" },
    { id: "c-caio", nome: "Caio", empresa: "Aurora Log" },
  ];
  const opts = { identidades: identidadesDe(contatos) };
  const carimbo = (avaliador: string) => ({ por: "dev@local", em: "t", avaliador });
  const base = [
    ...par(1, "c-ana", [{ prova: "sem" }, { prova: "case-galpao" }]),
    ...par(2, "c-bia", [{ prova: "sem" }, { prova: "case-galpao" }]),
    ...par(3, "c-caio", [
      { prova: "sem", tamanho: "curto" },
      { prova: "case-galpao", tamanho: "medio" },
    ]),
  ];

  it("conta vitórias por atributo e anonimiza as frases marcadas", () => {
    // A carta y (com prova) vence os três pares; no par 1, a frase com o nome dela é ruim.
    const rows = aplicarEscolhasDePar(
      base,
      [1, 2, 3].map((n) => ({
        a: `l-${n}-x`,
        b: `l-${n}-y`,
        escolha: {
          vencedora: "B" as const,
          ...(n === 1 ? { frases: { A: [{ frase: "Oi Ana, tudo bem?", marca: "ruim" as const }] } } : {}),
          ...(n === 2 ? { comentario: "A da Aurora é genérica" } : {}),
        },
      })),
      carimbo("luigi"),
    ).rows;
    const l = leituraDePares(rows, "luigi", opts);
    expect([l.pares, l.escolhidos, l.venceuB, l.nenhuma]).toEqual([3, 3, 3, 0]);
    const prova = l.atributos.find((a) => a.atributo === "prova");
    expect(prova?.confrontos).toBe(3);
    expect(prova?.isolados).toBe(2);
    expect(prova?.valores.map((v) => [v.valor, v.vitorias, v.derrotas])).toEqual([
      ["case-galpao", 3, 0],
      ["sem", 0, 3],
    ]);
    expect(prova?.frase).toContain("case do galpão");
    expect(l.frasesRuins).toEqual([
      { frase: "Oi [NOME], tudo bem?", marca: "ruim", resultado: "perdeu", atributos: { prova: "sem" } },
    ]);
    expect(l.comentarios).toEqual(["A da [EMPRESA] é genérica"]);
    expect(relatorioDePares(l)).not.toContain("Ana");

    // Sem identidade: texto fica de fora (falha fechada).
    const cega = leituraDePares(rows, "luigi");
    expect(cega.frasesRuins).toEqual([]);
    expect(cega.omitidosSemIdentidade).toBe(2);
  });

  it("compara dois avaliadores nos mesmos pares", () => {
    let rows = aplicarEscolhasDePar(
      base,
      [1, 2, 3].map((n) => ({ a: `l-${n}-x`, b: `l-${n}-y`, escolha: { vencedora: "B" as const } })),
      carimbo("luigi"),
    ).rows;
    rows = aplicarEscolhasDePar(
      rows,
      [
        { a: `l-1-y`, b: `l-1-x`, escolha: { vencedora: "A" as const } },
        { a: `l-2-x`, b: `l-2-y`, escolha: { vencedora: "nenhuma" as const } },
      ],
      carimbo("alicia"),
    ).rows;
    const c = compararPares(rows, ["luigi", "alicia"], opts);
    expect(c.comparados).toBe(2);
    expect(c.concordam).toBe(1);
    expect(c.discordancias).toEqual([
      { par: "p2", assuntos: ["o CD novo", "galpão parecido"], escolhas: { luigi: "2", alicia: "nenhuma" } },
    ]);
    expect(() => compararPares(rows, ["alicia", "alicia"])).toThrow("diferentes");
  });
});
