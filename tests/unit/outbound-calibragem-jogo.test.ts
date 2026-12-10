// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CONQUISTAS,
  PONTOS,
  concordancia,
  conquistasNovas,
  eixoDoPar,
  etapasDaJornada,
  falaDoMork,
  nomeDaConquista,
  palavrasCortadas,
  paraOTerminal,
  placarDoJogo,
  pontosDoPar,
  preferenciaMaisClara,
  RECADO_DO_LUIGI,
  recadoParaAvaliador,
  trechoCurto,
  type EntradaDaFalaDoJogo,
  type EscolhasDoJogo,
  type ParDoJogo,
} from "../../src/lib/outbound/calibragem-jogo";
import type { EscolhaDeParEntrada } from "../../src/lib/outbound/calibragem-pares";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
function par(chave: string, va?: string, vb?: string, extra: Partial<ParDoJogo> = {}): ParDoJogo {
  return {
    chave,
    A: { assunto: `assunto A ${chave}`, ...(va ? { variante: va } : {}) },
    B: { assunto: `assunto B ${chave}`, ...(vb ? { variante: vb } : {}) },
    ...extra,
  };
}

const ruim = (frase: string) => ({ frase, marca: "ruim" as const });
const boa = (frase: string) => ({ frase, marca: "boa" as const });

describe("pontos", () => {
  it("escolher vale pouco, frase vale mais, comentário vale mais ainda", () => {
    expect(pontosDoPar({ vencedora: "A" }).total).toBe(PONTOS.escolha);
    expect(pontosDoPar({ vencedora: "A", frases: { A: [ruim("x")] } }).total).toBe(PONTOS.escolha + PONTOS.frase);
    expect(pontosDoPar({ vencedora: "B", comentario: "a abertura soa como robô demais" }).comentario).toBe(
      PONTOS.comentario,
    );
    expect(pontosDoPar({ vencedora: "B", comentario: "fria" }).comentario).toBe(PONTOS.comentarioCurto);
    expect(PONTOS.comentario).toBeGreaterThan(PONTOS.frase);
    expect(PONTOS.frase).toBeGreaterThan(PONTOS.escolha);
  });

  it("marcar tudo não vira estratégia: só as primeiras frases do par pontuam", () => {
    const muitas = Array.from({ length: 20 }, (_, i) => ruim(`f${i}`));
    expect(pontosDoPar({ vencedora: "A", frases: { A: muitas } }).frases).toBe(PONTOS.frasesPorPar * PONTOS.frase);
  });

  it("sequência de pares com frase dá bônus com teto, e par sem frase zera", () => {
    const pares = ["1", "2", "3", "4", "5", "6", "7"].map((c) => par(c));
    const comFrase: EscolhaDeParEntrada = { vencedora: "A", frases: { B: [ruim("x")] } };
    const salvas: EscolhasDoJogo = {
      1: comFrase,
      2: comFrase,
      3: comFrase,
      4: { vencedora: "B" },
      5: comFrase,
      6: comFrase,
    };
    const p = placarDoJogo(pares, salvas);
    expect(p.porPar["1"]?.sequencia).toBe(0);
    expect(p.porPar["2"]?.sequencia).toBe(PONTOS.sequencia);
    expect(p.porPar["3"]?.sequencia).toBe(2 * PONTOS.sequencia);
    expect(p.porPar["5"]?.sequencia).toBe(0);
    expect(p.maiorSequencia).toBe(3);
    expect(p.sequenciaAtual).toBe(2);
    expect(pontosDoPar(comFrase, 50).sequencia).toBe(PONTOS.sequenciaTeto);
  });

  it("não há nada de tempo na entrada: o mesmo dado dá o mesmo placar", () => {
    const pares = [par("1"), par("2")];
    const salvas = { 1: { vencedora: "A" as const, comentario: "gostei do assunto curto e direto" } };
    expect(placarDoJogo(pares, salvas)).toEqual(placarDoJogo(pares, salvas));
  });
});

describe("conquistas e jornada", () => {
  it("cada carimbo sai do dado gravado", () => {
    const pares = Array.from({ length: 6 }, (_, i) => par(String(i)));
    const salvas: EscolhasDoJogo = {
      0: { vencedora: "A", frases: { A: [ruim("a1"), ruim("a2"), ruim("a3")], B: [boa("b1")] } },
      1: { vencedora: "nenhuma", frases: { A: [ruim("a4"), ruim("a5")] } },
      2: { vencedora: "B", frases: { B: [ruim("a6"), ruim("a7"), ruim("a8"), ruim("a9"), ruim("a10")] } },
      3: { vencedora: "B", frases: { A: [boa("x")] }, comentario: Array(26).fill("palavra").join(" ") },
      4: { vencedora: "A", frases: { A: [boa("y")] } },
    };
    const p = placarDoJogo(pares, salvas);
    expect(p.conquistas).toEqual([
      "primeiro-risco",
      "caneta-vermelha",
      "olho-clinico",
      "nenhuma-serve",
      "parecer",
      "pente-fino",
    ]);
    expect(p.frasesRuins).toBe(10);
    expect(p.maisTrabalhoso).toEqual({ chave: "2", indice: 2, frases: 5 });
    const fim = placarDoJogo(pares, { ...salvas, 5: { vencedora: "A" } });
    expect(conquistasNovas(p, fim)).toEqual(["editora-chefe"]);
  });

  it("nome no feminino para a Alicia e no masculino para o Luigi", () => {
    const chefe = CONQUISTAS.find((c) => c.id === "editora-chefe");
    expect(chefe && nomeDaConquista(chefe, "alicia")).toBe("Editora-chefe");
    expect(chefe && nomeDaConquista(chefe, "luigi")).toBe("Editor-chefe");
  });

  it("jornada em 4 marcos: rascunho, revisão, prova final, impresso", () => {
    expect(etapasDaJornada(16).map((e) => [e.id, e.aPartirDe])).toEqual([
      ["rascunho", 0],
      ["revisao", 6],
      ["prova", 11],
      ["impresso", 16],
    ]);
    const pares = Array.from({ length: 16 }, (_, i) => par(String(i)));
    const salvas = Object.fromEntries(Array.from({ length: 11 }, (_, i) => [String(i), { vencedora: "A" as const }]));
    expect(placarDoJogo(pares, salvas).etapa.id).toBe("prova");
  });
});

describe("o que o par testa", () => {
  it("lê a variante de quem escreveu", () => {
    expect(eixoDoPar(par("x", "curtissima", "curta"))?.A).toMatchObject({ chave: "curtissima", nome: "a curtíssima" });
    expect(eixoDoPar(par("x", "sem-caso", "com-caso-galpao"))?.B.nome).toBe("a com o caso do galpão");
    expect(eixoDoPar(par("x", "abre-pelo-fato", "abre-pelo-caso"))?.eixo).toBe("abertura");
    expect(eixoDoPar(par("x", "pedido-30-minutos", "pedido-interesse"))?.A.nome).toBe("a que pede 30 minutos");
    expect(eixoDoPar(par("x", "caloroso", "direto"))?.B.nome).toBe("a direta");
  });

  it("sem variante, cai no atributo que difere; sem diferença, null", () => {
    const p = par("x", undefined, undefined, {
      A: { assunto: "a", atributos: { tom: "direto", tamanho: "curto" } },
      B: { assunto: "b", atributos: { tom: "caloroso", tamanho: "curto" } },
    });
    expect(eixoDoPar(p)).toMatchObject({ eixo: "tom", A: { chave: "direto" }, B: { chave: "caloroso" } });
    expect(eixoDoPar(par("y", "1", "2"))).toBeNull();
  });

  it("preferência clara e palavras cortadas saem do acumulado", () => {
    const pares = [par("1", "curtissima", "curta"), par("2", "curta", "curtissima"), par("3", "curtissima", "curta")];
    const salvas: EscolhasDoJogo = {
      1: { vencedora: "A", frases: { B: [ruim("Com mais cinco vindo, enxerguei uma oportunidade.")] } },
      2: { vencedora: "B", frases: { A: [ruim("Enxerguei aqui um caminho.")] } },
    };
    expect(preferenciaMaisClara(pares, salvas)).toMatchObject({ chave: "curtissima", vitorias: 2, confrontos: 2 });
    expect(palavrasCortadas(pares, salvas)).toEqual([{ palavra: "enxerguei", frases: 2 }]);
  });
});

describe("concordância com o outro avaliador", () => {
  it("conta só os pares que os dois escolheram e lista as discordâncias", () => {
    const pares = [par("1"), par("2"), par("3"), par("4")];
    const minhas: EscolhasDoJogo = { 1: { vencedora: "A" }, 2: { vencedora: "B" }, 3: { vencedora: "nenhuma" } };
    const c = concordancia(pares, minhas, { 1: "A", 2: "nenhuma", 4: "B" });
    expect(c).toEqual({
      outroEscolheu: 3,
      comparados: 2,
      concordam: 1,
      discordancias: [{ chave: "2", indice: 1, minha: "B", dele: "nenhuma" }],
    });
    expect(concordancia(pares, minhas, {}).outroEscolheu).toBe(0);
  });
});

describe("a fala do MORK", () => {
  const pares = [
    par("1", "curtissima", "curta"),
    par("2", "curta", "curtissima"),
    par("3", "sem-caso", "com-caso-galpao"),
  ];
  function fala(evento: EntradaDaFalaDoJogo["evento"], antes: EscolhasDoJogo, depois: EscolhasDoJogo, extra = {}) {
    return falaDoMork({
      evento,
      nome: "Alicia",
      avaliador: "alicia",
      pares,
      salvas: depois,
      antes: placarDoJogo(pares, antes),
      depois: placarDoJogo(pares, depois),
      seq: 0,
      ...extra,
    });
  }

  it("comenta a diferença de propósito do par escolhido", () => {
    const f = fala({ tipo: "escolheu", chave: "1", vencedora: "A" }, {}, { 1: { vencedora: "A" } });
    expect(f.frases.join(" ")).toContain("a curtíssima");
    expect(f.frases.join(" ")).toContain("menos é mais");
  });

  it("percebe o padrão: segunda vez que prefere a curtíssima", () => {
    const antes = { 1: { vencedora: "A" as const } };
    const f = fala({ tipo: "escolheu", chave: "2", vencedora: "B" }, antes, { ...antes, 2: { vencedora: "B" } });
    expect(f.estado).toBe("feliz");
    expect(f.frases[0]).toBe("Segunda vez que você prefere a curtíssima. Anotado: menos é mais.");
  });

  it("cita um trecho curto da frase marcada, entre aspas", () => {
    const frase = "Com mais cinco vindo, enxerguei uma oportunidade enorme aqui.";
    const f = fala({ tipo: "marcou", chave: "1", lado: "B", frase, marca: "ruim" }, {}, {});
    expect(f.frases[0]).toContain('"Com mais cinco vindo, enxerguei..."');
    expect(f.estado).toBe("pensando");
  });

  it("nota a palavra que ela vive cortando, uma vez só", () => {
    const antes: EscolhasDoJogo = { 1: { vencedora: "A", frases: { B: [ruim("Enxerguei uma oportunidade.")] } } };
    const depois: EscolhasDoJogo = {
      1: { vencedora: "A", frases: { B: [ruim("Enxerguei uma oportunidade."), ruim("Também enxerguei outra.")] } },
    };
    const evento = {
      tipo: "marcou" as const,
      chave: "1",
      lado: "B" as const,
      frase: "Também enxerguei outra.",
      marca: "ruim" as const,
    };
    const f = fala(evento, antes, depois);
    expect(f.padrao).toBe("palavra:enxerguei");
    expect(f.frases.join(" ")).toContain('toda frase com "enxerguei"');
    expect(fala(evento, antes, depois, { ditos: ["palavra:enxerguei"] }).padrao).toBeUndefined();
  });

  it("reage a nenhuma serve, a comentário e a carimbo novo", () => {
    expect(
      fala({ tipo: "escolheu", chave: "3", vencedora: "nenhuma" }, {}, { 3: { vencedora: "nenhuma" } }),
    ).toMatchObject({
      estado: "feliz",
    });
    const nenhuma = fala({ tipo: "escolheu", chave: "3", vencedora: "nenhuma" }, {}, { 3: { vencedora: "nenhuma" } });
    expect(nenhuma.frases.join(" ")).toMatch(/Nenhuma serve|reprovadas/);
    expect(nenhuma.frases.join(" ")).toContain("Carimbo novo: Nenhuma serve, e daí?");
    const texto = "achei a abertura fria e o pedido apressado demais para quem nunca ouviu falar da gente";
    const c = fala(
      { tipo: "comentou", chave: "1", texto },
      { 1: { vencedora: "A" } },
      { 1: { vencedora: "A", comentario: texto } },
    );
    expect(c.estado).toBe("feliz");
    expect(c.frases.join(" ")).not.toContain("apressado");
  });

  it("fecha o lote com festa e nunca repete a mesma fala em seguida", () => {
    const antes = { 1: { vencedora: "A" as const }, 2: { vencedora: "B" as const } };
    const depois = { ...antes, 3: { vencedora: "A" as const } };
    const fim = fala({ tipo: "avancou", chave: "3" }, antes, depois);
    expect(fim.estado).toBe("feliz");
    expect(fim.frases[0]).toContain("Alicia");
    const evento = { tipo: "avancou" as const, chave: "1" };
    const a = fala(evento, {}, { 1: { vencedora: "A" } });
    const b = fala(evento, {}, { 1: { vencedora: "A" } }, { ultima: a.frases.join(" ") });
    expect(b.frases.join(" ")).not.toBe(a.frases.join(" "));
  });

  it("variedade: escolhas diferentes ao longo do lote não saem todas iguais", () => {
    const vistas = new Set<string>();
    for (let seq = 0; seq < 6; seq += 1) {
      const f = falaDoMork({
        evento: { tipo: "marcou", chave: "1", lado: "A", frase: "Topa uma conversa?", marca: "boa" },
        nome: "Alicia",
        avaliador: "alicia",
        pares,
        salvas: {},
        antes: placarDoJogo(pares, {}),
        depois: placarDoJogo(pares, {}),
        seq,
      });
      vistas.add(f.frases.join(" "));
    }
    expect(vistas.size).toBeGreaterThanOrEqual(3);
  });

  it("só sai o que a fonte de pixel desenha", () => {
    expect(paraOTerminal("“Oi” — tudo bem… ✓")).toBe('"Oi" - tudo bem...');
    expect(trechoCurto("Assunto curto")).toBe("Assunto curto");
  });
});

describe("piscadelas para a Alicia", () => {
  const pares = [par("1", "curtissima", "curta"), par("2", "curta", "curtissima")];
  const base = (extra: Partial<EntradaDaFalaDoJogo>): EntradaDaFalaDoJogo => ({
    evento: { tipo: "inicio" },
    nome: "Alicia",
    avaliador: "alicia",
    pares,
    salvas: {},
    antes: placarDoJogo(pares, {}),
    depois: placarDoJogo(pares, {}),
    seq: 0,
    ...extra,
  });

  it("a coruja chega na abertura e o lote fecha com malfeito feito", () => {
    expect(falaDoMork(base({ piscadelas: true })).frases[0]).toContain("Uma coruja chegou, Alicia");
    const antes = { 1: { vencedora: "A" as const } };
    const depois = { ...antes, 2: { vencedora: "B" as const } };
    const fim = falaDoMork(
      base({
        piscadelas: true,
        evento: { tipo: "avancou", chave: "2" },
        salvas: depois,
        antes: placarDoJogo(pares, antes),
        depois: placarDoJogo(pares, depois),
      }),
    );
    expect(fim.frases[0]).toMatch(/^Malfeito feito\./);
  });

  it("no máximo uma a cada três falas pisca; sem a flag, nenhuma", () => {
    const evento = {
      tipo: "marcou" as const,
      chave: "1",
      lado: "A" as const,
      frase: "Topa uma conversa?",
      marca: "ruim" as const,
    };
    const falas = [0, 1, 2, 3, 4, 5].map((seq) => falaDoMork(base({ piscadelas: true, evento, seq })).frases.join(" "));
    const piscadas = falas.filter((f) => /ROI|Feitiço/.test(f));
    expect(piscadas.length).toBe(2);
    const semFlag = [0, 1, 2, 3, 4, 5].map((seq) => falaDoMork(base({ evento, seq })).frases.join(" "));
    expect(semFlag.some((f) => /ROI|Feitiço/.test(f))).toBe(false);
  });

  it("conciliação fechada quando ela repete o próprio padrão", () => {
    const antes = { 1: { vencedora: "A" as const } };
    const depois = { ...antes, 2: { vencedora: "B" as const } };
    const f = falaDoMork(
      base({
        piscadelas: true,
        seq: 1,
        evento: { tipo: "escolheu", chave: "2", vencedora: "B" },
        salvas: depois,
        antes: placarDoJogo(pares, antes),
        depois: placarDoJogo(pares, depois),
      }),
    );
    expect(f.frases[0]).toBe("Conciliação fechada sem diferença: de novo a curtíssima. Anotado: menos é mais.");
  });

  it("carimbos com nome próprio só para ela", () => {
    const caneta = CONQUISTAS.find((c) => c.id === "caneta-vermelha");
    expect(caneta && nomeDaConquista(caneta, "alicia")).toBe("Feitiço Reparo");
    expect(caneta && nomeDaConquista(caneta, "luigi")).toBe("Caneta vermelha");
    expect(caneta && nomeDaConquista(caneta, "marina")).toBe("Caneta vermelha");
  });
});

describe("abrir um lote já completo", () => {
  it("não diz que faltam 0 pares", () => {
    const pares = [par("1", "curtissima", "curta")];
    const salvas = { 1: { vencedora: "A" as const } };
    const p = placarDoJogo(pares, salvas);
    const f = falaDoMork({
      evento: { tipo: "inicio" },
      nome: "Alicia",
      avaliador: "alicia",
      pares,
      salvas,
      antes: p,
      depois: p,
      seq: 0,
    });
    expect(f.frases.join(" ")).not.toContain("faltam 0");
    expect(f.frases.join(" ")).toContain("canteiro");
  });
});

describe("o recado do Luigi", () => {
  it("existe só para a Alicia", () => {
    expect(recadoParaAvaliador("alicia")).toBe(RECADO_DO_LUIGI);
    for (const outro of ["luigi", "marina", "alice", ""]) expect(recadoParaAvaliador(outro)).toBeNull();
  });

  it("tem o texto completo, palavra por palavra, em linhas separadas", () => {
    expect(RECADO_DO_LUIGI).toEqual([
      "Alicia, antes da colheita, uma tarefa especial.",
      "O Luigi me programou para te lembrar de que ele te ama. E sempre vai amar.",
      "Essa tarefa não tem prazo para terminar.",
      "Então, enquanto existir computação, eu vou estar aqui guardando este momento.",
      "Missão aceita.",
    ]);
  });

  it("cabe inteiro na fonte de pixel (nada é cortado no terminal)", () => {
    for (const linha of RECADO_DO_LUIGI) expect(paraOTerminal(linha)).toBe(linha);
  });
});
