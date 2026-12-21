// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { fluxoInicial, passo, type Fluxo } from "../../src/app/interno/outbound/calibrar/fluxo";
import {
  anonimizar,
  aplicarAvaliacoes,
  diffDeVersao,
  estimar,
  faixaDeCredibilidade,
  identidadesDe,
  MIN_AVALIACOES_SINAL,
  ordemDeCalibragem,
  preferencias,
  relatorioDePreferencias,
  resumoPorLote,
  taxaSuavizada,
  validarAvaliacao,
  validarOperacoes,
} from "../../src/lib/outbound/calibragem";
import { errosDeAtributos, montarLetter, parseArquivoDeCartas } from "../../src/lib/outbound/carta";
import { juntarArquivosDeCartas, mesclarLetters } from "../../src/lib/outbound/cartas-core";
import { openStore } from "../../src/lib/outbound/store";
import {
  cartaEnviavel,
  LETTER_ATRIBUTOS,
  type Letter,
  type LetterAvaliacao,
  type LetterStatus,
} from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou carta real. */

const DIR_DA_ACTION = mkdtempSync(path.join(tmpdir(), "calibrar-action-"));

vi.mock("@/lib/outbound/auth", () => ({
  requireSession: async () => ({ email: "avaliador@teste.local" }),
}));
vi.mock("@/app/interno/outbound/data", () => ({
  demoDir: () => DIR_DA_ACTION,
}));

beforeAll(() => {
  // Cinto e suspensório: mesmo que um teste esqueça o `demo=1`, nada aqui chega a um banco de verdade.
  process.env.OUTBOUND_DATABASE_URL = "";
  process.env.OUTBOUND_STORE_DIR = DIR_DA_ACTION;
});

const ATRIBUTOS = {
  abertura: "recado",
  tamanho: "curto",
  oferta: "sistema",
  pedido: "dois-dias",
  tom: "direto",
  prova: "sem",
  apresentacao: "com",
};

function nota(
  veredito: LetterAvaliacao["veredito"],
  motivos: string[] = [],
  extra: Partial<LetterAvaliacao> = {},
): LetterAvaliacao {
  return { veredito, motivos, em: "2026-12-08T12:00:00.000Z", por: "avaliador@teste.local", ...extra };
}

function carta(id: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "calibragem-teste",
    contactId: `c-${id}`,
    estrategia: "recado",
    motivo: "Cuida de três armazéns.",
    fatosUsados: ["sobre"],
    toques: [
      {
        id: "t1",
        offsetDays: 0,
        assunto: "armazéns da Aurora",
        corpo:
          "Marina, prazer, Luigi.\n\nVi que a Transportes Aurora centralizou o recebimento. Isso costuma virar planilha.\n\nConsegue falar na terça?",
      },
    ],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-08T10:00:00.000Z",
    ...over,
  };
}

function itemDoArquivo(over: Record<string, unknown> = {}) {
  return {
    contactId: "c-1",
    estrategia: "recado",
    motivo: "Cuida de três armazéns.",
    fatosUsados: ["sobre"],
    toques: [{ id: "t1", offsetDays: 0, assunto: "armazéns", corpo: "Marina, consegue falar na terça?" }],
    ...over,
  };
}

describe("atributos na importação", () => {
  it("aceita atributos da taxonomia e leva para a carta, com a marca de simulada", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "calibragem-teste",
      cartas: [itemDoArquivo({ atributos: ATRIBUTOS })],
    });
    expect(arquivo.rejeitadas).toEqual([]);
    const importada = arquivo.cartas[0];
    expect(importada?.atributos).toEqual(ATRIBUTOS);
    const letter = montarLetter(importada!.conteudo, {
      lote: arquivo.lote,
      contactId: "c-1",
      dossieHash: "h",
      model: arquivo.model,
      atributos: importada!.atributos,
      simulada: true,
    });
    expect(letter.atributos).toEqual(ATRIBUTOS);
    expect(letter.simulada).toBe(true);
    expect(letter.status).toBe("draft");
  });

  it("carta sem atributos continua valendo, e sem --simulada o campo nem existe", () => {
    const arquivo = parseArquivoDeCartas({ lote: "piloto", cartas: [itemDoArquivo()] });
    expect(arquivo.cartas[0]?.atributos).toBeUndefined();
    const letter = montarLetter(arquivo.cartas[0]!.conteudo, {
      lote: "piloto",
      contactId: "c-1",
      dossieHash: "h",
      model: "sessao",
    });
    expect("simulada" in letter).toBe(false);
    expect("atributos" in letter).toBe(false);
  });

  it("valor fora da lista rejeita a carta com erro que diz o que usar", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "calibragem-teste",
      cartas: [itemDoArquivo({ atributos: { ...ATRIBUTOS, tom: "formal" } }), itemDoArquivo({ contactId: "c-2" })],
    });
    expect(arquivo.cartas.map((c) => c.contactId)).toEqual(["c-2"]);
    expect(arquivo.rejeitadas).toHaveLength(1);
    expect(arquivo.rejeitadas[0]?.erro).toContain('atributos.tom: valor "formal" fora da lista');
    expect(arquivo.rejeitadas[0]?.erro).toContain("direto, caloroso, tecnico");
  });

  it("atributo que não existe na taxonomia também rejeita", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "calibragem-teste",
      cartas: [itemDoArquivo({ atributos: { humor: "leve" } })],
    });
    expect(arquivo.rejeitadas[0]?.erro).toContain('atributo "humor" não existe');
    expect(errosDeAtributos({ abertura: "recado" })).toEqual([]);
    // Nome de método de objeto não passa por chave válida.
    expect(errosDeAtributos({ toString: "x" })).toHaveLength(1);
  });

  it("a taxonomia é a combinada com o Luigi", () => {
    expect(Object.keys(LETTER_ATRIBUTOS)).toEqual([
      "abertura",
      "tamanho",
      "oferta",
      "pedido",
      "tom",
      "prova",
      "apresentacao",
    ]);
    expect(LETTER_ATRIBUTOS.pedido).toEqual(["dois-dias", "pergunta-aberta", "posso-mandar", "interesse"]);
  });
});

describe("juntarArquivosDeCartas", () => {
  const arquivo = (lote: string, itens: Array<Record<string, unknown>>) =>
    parseArquivoDeCartas({ lote, cartas: itens });

  it("junta vários arquivos do mesmo lote e guarda de onde veio cada carta", () => {
    const junto = juntarArquivosDeCartas([
      { origem: "a.json", arquivo: arquivo("calibragem-teste", [itemDoArquivo({ contactId: "c-1" })]) },
      {
        origem: "b.json",
        arquivo: arquivo("calibragem-teste", [
          itemDoArquivo({ contactId: "c-2" }),
          itemDoArquivo({ contactId: "c-3" }),
        ]),
      },
    ]);
    expect(junto.lote).toBe("calibragem-teste");
    expect(junto.cartas.map((c) => [c.origem, c.contactId])).toEqual([
      ["a.json", "c-1"],
      ["b.json", "c-2"],
      ["b.json", "c-3"],
    ]);
  });

  it("lotes diferentes não se misturam", () => {
    expect(() =>
      juntarArquivosDeCartas([
        { origem: "a.json", arquivo: arquivo("lote-a", [itemDoArquivo()]) },
        { origem: "b.json", arquivo: arquivo("lote-b", [itemDoArquivo()]) },
      ]),
    ).toThrow(/lotes diferentes.*a\.json é do lote "lote-a".*b\.json é do lote "lote-b"/);
  });

  it("mesmo lead e estratégia em dois arquivos: fica o primeiro, o segundo é rejeitado com a origem", () => {
    const junto = juntarArquivosDeCartas([
      { origem: "a.json", arquivo: arquivo("calibragem-teste", [itemDoArquivo()]) },
      {
        origem: "b.json",
        arquivo: arquivo("calibragem-teste", [itemDoArquivo(), itemDoArquivo({ estrategia: "hipotese" })]),
      },
    ]);
    expect(junto.cartas).toHaveLength(2);
    expect(junto.rejeitadas).toEqual([
      { origem: "b.json", indice: 0, contactId: "c-1", erro: "contactId e estratégia já vieram em a.json" },
    ]);
  });

  it("item malformado de um arquivo aparece nas rejeitadas com o nome do arquivo", () => {
    const junto = juntarArquivosDeCartas([
      {
        origem: "a.json",
        arquivo: arquivo("calibragem-teste", [itemDoArquivo(), { contactId: "c-9", atributos: { tom: "x" } }]),
      },
    ]);
    expect(junto.rejeitadas[0]?.origem).toBe("a.json");
    expect(junto.rejeitadas[0]?.contactId).toBe("c-9");
  });
});

describe("mesclarLetters com avaliação", () => {
  it("reimportar o mesmo texto mantém a nota do Luigi e atualiza atributos", () => {
    const avaliada = carta("a", { avaliacao: nota("enviaria", ["parece-eu"]) });
    const nova = carta("nova", { contactId: avaliada.contactId, atributos: ATRIBUTOS, simulada: true });
    const m = mesclarLetters([avaliada], [nova], "estrategia");
    expect(m.substituidas).toBe(1);
    expect(m.rows[0]?.id).toBe("a");
    expect(m.rows[0]?.avaliacao?.veredito).toBe("enviaria");
    expect(m.rows[0]?.atributos).toEqual(ATRIBUTOS);
    expect(m.rows[0]?.simulada).toBe(true);
  });

  it("texto novo não apaga a nota: a carta avaliada é mantida", () => {
    const avaliada = carta("a", { avaliacao: nota("nao_enviaria", ["generico"]) });
    const nova = carta("nova", {
      contactId: avaliada.contactId,
      toques: [{ id: "t1", offsetDays: 0, assunto: "outro assunto", corpo: "Outro corpo." }],
    });
    const m = mesclarLetters([avaliada], [nova], "estrategia");
    expect(m.preservadas).toHaveLength(1);
    expect(m.rows[0]?.toques[0]?.assunto).toBe("armazéns da Aurora");
    expect(m.rows[0]?.avaliacao?.motivos).toEqual(["generico"]);
  });
});

describe("cartaEnviavel", () => {
  it("carta simulada nunca é enviável, nem aprovada", () => {
    for (const status of ["draft", "reprovada", "aprovada", "enviada"] as LetterStatus[]) {
      expect(cartaEnviavel({ simulada: true, status })).toBe(false);
    }
  });

  it("só carta aprovada e não simulada sai", () => {
    expect(cartaEnviavel({ status: "aprovada" })).toBe(true);
    expect(cartaEnviavel({ simulada: false, status: "aprovada" })).toBe(true);
    expect(cartaEnviavel({ status: "draft" })).toBe(false);
    expect(cartaEnviavel({ status: "reprovada" })).toBe(false);
    expect(cartaEnviavel({ status: "enviada" })).toBe(false);
  });

  it('"enviaria" no Calibrador não libera envio: quem libera é o status', () => {
    const avaliada = carta("a", { avaliacao: nota("enviaria") });
    expect(cartaEnviavel(avaliada)).toBe(false);
    expect(cartaEnviavel({ ...avaliada, simulada: true, status: "aprovada" })).toBe(false);
  });
});

describe("taxa suavizada e faixa", () => {
  it("Laplace: uma nota não vira 100% nem 0%", () => {
    expect(taxaSuavizada(1, 1)).toBeCloseTo(2 / 3);
    expect(taxaSuavizada(0, 1)).toBeCloseTo(1 / 3);
    expect(taxaSuavizada(0, 0)).toBe(0.5);
    expect(taxaSuavizada(8, 10)).toBeCloseTo(0.75);
  });

  it("sem nota a faixa é quase tudo; com mais notas ela aperta e contém a taxa", () => {
    const vazio = faixaDeCredibilidade(0, 0);
    expect(vazio.min).toBeCloseTo(0.05, 2);
    expect(vazio.max).toBeCloseTo(0.95, 2);
    const poucas = estimar(2, 3);
    const muitas = estimar(20, 30);
    expect(muitas.max - muitas.min).toBeLessThan(poucas.max - poucas.min);
    for (const e of [poucas, muitas, estimar(0, 6), estimar(6, 6)]) {
      expect(e.min).toBeLessThan(e.taxa);
      expect(e.max).toBeGreaterThan(e.taxa);
      expect(e.min).toBeGreaterThanOrEqual(0);
      expect(e.max).toBeLessThanOrEqual(1);
    }
    // 1 de 1 com prior uniforme: Beta(2, 1), quantil 5% = raiz de 0,05.
    expect(faixaDeCredibilidade(1, 1).min).toBeCloseTo(Math.sqrt(0.05), 3);
  });

  it("menos de 5 notas é sinal fraco", () => {
    expect(estimar(4, 4).sinalFraco).toBe(true);
    expect(estimar(3, MIN_AVALIACOES_SINAL).sinalFraco).toBe(false);
  });
});

describe("ordemDeCalibragem", () => {
  it("é a mesma a cada chamada e não põe o mesmo lead em seguida quando dá para evitar", () => {
    const letters = ["a", "b", "c", "d", "e", "f"].flatMap((lead) =>
      [1, 2, 3].map((n) => carta(`${lead}${n}`, { contactId: `c-${lead}` })),
    );
    const ordem = ordemDeCalibragem(letters);
    expect(ordem.map((l) => l.id)).toEqual(ordemDeCalibragem([...letters].reverse()).map((l) => l.id));
    expect(ordem).toHaveLength(18);
    for (let i = 1; i < ordem.length; i += 1) expect(ordem[i]?.contactId).not.toBe(ordem[i - 1]?.contactId);
    expect(ordem.map((l) => l.id)).not.toEqual(letters.map((l) => l.id));
  });

  it("com um lead só devolve todas as cartas mesmo assim", () => {
    const letters = [1, 2, 3].map((n) => carta(`x${n}`, { contactId: "c-x" }));
    expect(ordemDeCalibragem(letters)).toHaveLength(3);
  });
});

describe("validarAvaliacao", () => {
  it("limpa e aceita a nota completa", () => {
    expect(
      validarAvaliacao({
        veredito: "nao_enviaria",
        motivos: ["parece-ia", "parece-ia", "generico"],
        comentario: "  frio demais  ",
        versaoLuigi: { assunto: " novo ", corpo: "linha 1\r\nlinha 2 " },
        por: "alguem",
      }),
    ).toEqual({
      veredito: "nao_enviaria",
      motivos: ["parece-ia", "generico"],
      comentario: "frio demais",
      versaoLuigi: { assunto: "novo", corpo: "linha 1\nlinha 2" },
    });
  });

  it("recusa veredito, motivo do outro lado e versão vazia, sempre dizendo o que fazer", () => {
    expect(() => validarAvaliacao({ veredito: "talvez", motivos: [] })).toThrow(/Veredito inválido/);
    expect(() => validarAvaliacao({ veredito: "enviaria", motivos: ["parece-ia"] })).toThrow(
      /Motivo "parece-ia" não vale para "enviaria"\. Válidos: parece-eu/,
    );
    expect(() =>
      validarAvaliacao({ veredito: "enviaria", motivos: [], versaoLuigi: { assunto: "", corpo: "x" } }),
    ).toThrow(/precisa de assunto e corpo/);
    expect(() => validarAvaliacao({ veredito: "enviaria", motivos: [], comentario: "x".repeat(2001) })).toThrow(
      /Comentário longo demais/,
    );
    expect(() => validarOperacoes([])).toThrow(/Nenhuma avaliação/);
    expect(() => validarOperacoes([{ avaliacao: null }])).toThrow(/sem o id da carta/);
  });
});

describe("aplicarAvaliacoes", () => {
  const carimbo = { por: "avaliador@teste.local", em: "2026-12-08T15:00:00.000Z" };

  it("grava só a avaliação, vale a última operação e acusa carta que sumiu", () => {
    const letters = [carta("a"), carta("b", { status: "reprovada", notaFinal: 4 })];
    const r = aplicarAvaliacoes(
      letters,
      [
        { letterId: "a", avaliacao: { veredito: "enviaria", motivos: [] } },
        { letterId: "a", avaliacao: { veredito: "nao_enviaria", motivos: ["generico"] } },
        { letterId: "sumiu", avaliacao: { veredito: "enviaria", motivos: [] } },
      ],
      carimbo,
    );
    expect(r.gravadas).toEqual(["a"]);
    expect(r.naoEncontradas).toEqual(["sumiu"]);
    expect(r.rows[0]?.avaliacao).toEqual({ veredito: "nao_enviaria", motivos: ["generico"], ...carimbo });
    expect(r.rows[0]?.status).toBe("draft");
    expect(r.rows[1]).toBe(letters[1]);
  });

  it("desfazer tira a avaliação e deixa o resto", () => {
    const r = aplicarAvaliacoes(
      [carta("a", { avaliacao: nota("enviaria"), atributos: ATRIBUTOS })],
      [{ letterId: "a", avaliacao: null }],
      carimbo,
    );
    expect(r.desfeitas).toEqual(["a"]);
    expect("avaliacao" in (r.rows[0] as Letter)).toBe(false);
    expect(r.rows[0]?.atributos).toEqual(ATRIBUTOS);
  });

  it('"minha versão" igual ao original não é gravada', () => {
    const original = carta("a");
    const t1 = original.toques[0]!;
    const r = aplicarAvaliacoes(
      [original],
      [
        {
          letterId: "a",
          avaliacao: { veredito: "nao_enviaria", motivos: [], versaoLuigi: { assunto: t1.assunto, corpo: t1.corpo } },
        },
      ],
      carimbo,
    );
    expect(r.rows[0]?.avaliacao?.versaoLuigi).toBeUndefined();
  });
});

describe("diffDeVersao", () => {
  it("separa o que foi cortado, trocado e acrescentado", () => {
    const d = diffDeVersao(
      {
        assunto: "armazéns da Aurora",
        corpo:
          "Marina, prazer, Luigi.\n\nVi que vocês centralizaram o recebimento. Isso costuma virar planilha paralela.\n\nEu construo software sob medida para isso. Consegue falar na terça ou na quinta?",
      },
      {
        assunto: "recebimento centralizado",
        corpo:
          "Marina, prazer, Luigi.\n\nVi que vocês centralizaram o recebimento.\n\nConsegue falar na terça ou na quinta de manhã?\n\nSe preferir, mando um vídeo curto.",
      },
    );
    expect(d.assuntoMudou).toBe(true);
    expect(d.assunto).toEqual({ de: "armazéns da Aurora", para: "recebimento centralizado" });
    expect(d.cortou).toEqual(["Isso costuma virar planilha paralela.", "Eu construo software sob medida para isso."]);
    expect(d.trocou).toEqual([
      { de: "Consegue falar na terça ou na quinta?", para: "Consegue falar na terça ou na quinta de manhã?" },
    ]);
    expect(d.acrescentou).toEqual(["Se preferir, mando um vídeo curto."]);
    expect(d.palavrasDepois).toBeLessThan(d.palavrasAntes);
  });

  it("texto igual não acusa nada", () => {
    const t = { assunto: "a", corpo: "Uma frase. Outra frase." };
    const d = diffDeVersao(t, t);
    expect([d.assuntoMudou, d.cortou, d.trocou, d.acrescentou]).toEqual([false, [], [], []]);
  });
});

describe("anonimizar", () => {
  const identidade = identidadesDe([
    { id: "c-1", nome: "Marina", sobrenome: "Albuquerque de Souza", empresa: "Transportes Aurora Ltda." },
  ]).get("c-1")!;

  it("troca nome, sobrenome e empresa por marcadores, sem ligar para caixa ou acento", () => {
    const texto =
      "MARINA, vi que a Transportes Aurora cresceu. Marina Albuquerque, a transportes aurora ltda. tem três armazéns.";
    const limpo = anonimizar(texto, identidade);
    expect(limpo).toBe("[NOME], vi que a [EMPRESA] cresceu. [NOME], a [EMPRESA] tem três armazéns.");
  });

  it("não mexe em pedaço de palavra nem em partícula do nome", () => {
    expect(anonimizar("A marinada de sábado", identidade)).toBe("A marinada de sábado");
    expect(identidade.nomes).toEqual(["Marina", "Albuquerque", "Souza"]);
  });

  it("some com e-mail, link e telefone", () => {
    const limpo = anonimizar(
      "Fale em fulana@exemplo.test, veja https://exemplo.test/perfil ou ligue +55 11 91234-5678.",
      identidade,
    );
    expect(limpo).toBe("Fale em [CONTATO], veja [CONTATO] ou ligue [CONTATO].");
  });

  it("sigla curta do nome da empresa some quando aparece em maiúsculas; a sigla societária não conta", () => {
    const sigla = identidadesDe([{ id: "c-2", nome: "Paulo", empresa: "ABC Logística S.A." }]).get("c-2")!;
    expect(anonimizar("Paulo, a ABC cresceu e a SA do grupo também. O abc da operação.", sigla)).toBe(
      "[NOME], a [EMPRESA] cresceu e a SA do grupo também. O abc da operação.",
    );
  });

  it("sobrenome que também é palavra comum só some com inicial maiúscula", () => {
    const comum = identidadesDe([{ id: "c-3", nome: "Marcos", sobrenome: "Dias", empresa: "Aurora" }]).get("c-3")!;
    expect(anonimizar("Marcos Dias, volto em dois dias. marcos responde rápido.", comum)).toBe(
      "[NOME], volto em dois dias. marcos responde rápido.",
    );
  });

  it("empresa de outro lead só some com inicial maiúscula", () => {
    const limpo = anonimizar("Na Vale isso vale a pena.", identidade, ["Vale S.A."]);
    expect(limpo).toBe("Na [EMPRESA] isso vale a pena.");
  });
});

describe("preferencias", () => {
  /** 6 cartas "curto" com 5 aprovadas, 6 "medio" com 0 aprovadas, e 1 de "tecnico" (sinal fraco). */
  function loteComAtributos(): Letter[] {
    const letters: Letter[] = [];
    for (let i = 0; i < 6; i += 1) {
      letters.push(
        carta(`curto-${i}`, {
          atributos: { ...ATRIBUTOS, tamanho: "curto", tom: i < 1 ? "tecnico" : "direto" },
          avaliacao: i < 5 ? nota("enviaria", ["parece-eu", "curto-na-medida"]) : nota("nao_enviaria", ["generico"]),
        }),
      );
      letters.push(
        carta(`medio-${i}`, {
          atributos: { ...ATRIBUTOS, tamanho: "medio", tom: "caloroso" },
          status: i === 0 ? "reprovada" : "draft",
          avaliacao: nota("nao_enviaria", i < 4 ? ["longo-demais"] : ["longo-demais", "parece-ia"]),
        }),
      );
    }
    letters.push(carta("sem-nota", { atributos: { ...ATRIBUTOS, tamanho: "medio" } }));
    return letters;
  }

  it("conta aprovadas e avaliadas por valor, suaviza e marca sinal fraco", () => {
    const p = preferencias(loteComAtributos());
    expect([p.total, p.avaliadas, p.enviaria, p.naoEnviaria]).toEqual([13, 12, 5, 7]);
    expect(p.lote).toBe("calibragem-teste");
    expect(p.geral.taxa).toBeCloseTo(6 / 14);

    const tamanho = p.atributos.find((a) => a.atributo === "tamanho")!;
    expect(tamanho.valores.map((v) => [v.valor, v.aprovadas, v.avaliadas, v.cartas])).toEqual([
      ["curto", 5, 6, 6],
      ["medio", 0, 6, 7],
    ]);
    expect(tamanho.valores[0]?.taxa).toBeCloseTo(6 / 8);
    expect(tamanho.valores[1]?.taxa).toBeCloseTo(1 / 8);
    expect(tamanho.valores.every((v) => !v.sinalFraco)).toBe(true);
    expect(tamanho.leitura).toBe("preferencia");
    expect([tamanho.melhor, tamanho.pior]).toEqual(["curto", "medio"]);
    expect(tamanho.frase).toBe('Prefere "curto" (75%) a "médio" (13%): as faixas não se tocam.');

    const tom = p.atributos.find((a) => a.atributo === "tom")!;
    const tecnico = tom.valores.find((v) => v.valor === "tecnico")!;
    expect([tecnico.avaliadas, tecnico.sinalFraco]).toEqual([1, true]);
    // "tecnico" tem 1 de 1, mas é sinal fraco: não entra na disputa de melhor e pior.
    expect([tom.melhor, tom.pior]).toEqual(["direto", "caloroso"]);
  });

  it("atributo em que todo mundo tem o mesmo valor não tem o que comparar", () => {
    const oferta = preferencias(loteComAtributos()).atributos.find((a) => a.atributo === "oferta")!;
    expect(oferta.leitura).toBe("poucas-notas");
    expect(oferta.frase).toContain("Poucas notas para comparar");
  });

  it("ranqueia os motivos de cada lado", () => {
    const p = preferencias(loteComAtributos());
    expect(p.motivos.nao_enviaria.slice(0, 3).map((m) => [m.id, m.vezes])).toEqual([
      ["longo-demais", 6],
      ["parece-ia", 2],
      ["generico", 1],
    ]);
    expect(p.motivos.nao_enviaria[0]?.parte).toBeCloseTo(6 / 7);
    expect(p.motivos.enviaria[0]).toMatchObject({ id: "parece-eu", rotulo: "Parece eu", vezes: 5, parte: 1 });
    expect(p.motivos.enviaria.at(-1)?.vezes).toBe(0);
  });

  it("compara a nota do Luigi com o revisor", () => {
    const p = preferencias(loteComAtributos());
    // 5 enviaria em draft + 1 não enviaria em reprovada concordam; 6 não enviaria em draft discordam.
    expect(p.revisor).toEqual({
      comparadas: 12,
      concordam: 6,
      luigiEnviariaRevisorReprovou: 0,
      luigiNaoEnviariaRevisorAprovou: 6,
    });
  });

  it("sem identidade nenhum texto de carta entra (falha fechada)", () => {
    const p = preferencias(loteComAtributos());
    expect(p.pares).toEqual([]);
    expect(p.versoes).toEqual([]);
    expect(p.omitidosSemIdentidade).toBeGreaterThan(0);
  });

  it("monta pares anonimizados: mesmo lead primeiro, depois quem difere em menos atributos", () => {
    const letters = loteComAtributos();
    // Mesmo lead com uma aprovada e uma reprovada.
    letters.push(
      carta("par-sim", {
        contactId: "c-par",
        atributos: ATRIBUTOS,
        avaliacao: nota("enviaria", ["boa-abertura"], { comentario: "A Marina ia gostar." }),
      }),
      carta("par-nao", {
        contactId: "c-par",
        atributos: { ...ATRIBUTOS, abertura: "prova", tom: "tecnico" },
        avaliacao: nota("nao_enviaria", ["tom-errado"]),
      }),
    );
    const contatos = letters.map((l) => ({
      id: l.contactId,
      nome: "Marina",
      sobrenome: "Albuquerque",
      empresa: "Transportes Aurora",
    }));
    const p = preferencias(letters, { identidades: identidadesDe(contatos), maxPares: 3 });
    expect(p.pares).toHaveLength(3);
    expect(p.pares[0]?.criterio).toBe("mesmo-lead");
    expect(p.pares[0]?.difere).toEqual(["abertura", "tom"]);
    expect(p.pares[0]?.aprovada.comentario).toBe("A [NOME] ia gostar.");
    expect(p.pares[1]?.criterio).toBe("atributos-proximos");
    const tudo = JSON.stringify(p);
    expect(tudo).toContain("[NOME]");
    expect(tudo).toContain("[EMPRESA]");
    expect(tudo).not.toMatch(/Marina|Albuquerque|Aurora/);
    expect(p.comentarios).toEqual([{ veredito: "enviaria", texto: "A [NOME] ia gostar." }]);
  });

  it("resume as versões do Luigi com o que ele cortou, trocou e acrescentou", () => {
    const original = carta("v");
    const letters = [
      {
        ...original,
        avaliacao: nota("nao_enviaria", ["longo-demais"], {
          versaoLuigi: { assunto: "recebimento", corpo: "Marina, prazer, Luigi.\n\nConsegue falar na terça de manhã?" },
        }),
      },
    ];
    const p = preferencias(letters, {
      identidades: identidadesDe([{ id: original.contactId, nome: "Marina", empresa: "Transportes Aurora" }]),
    });
    expect(p.versoesResumo).toMatchObject({ total: 1, assuntosTrocados: 1, frasesCortadas: 2, frasesTrocadas: 1 });
    expect(p.versoes[0]?.cortou).toEqual([
      "Vi que a [EMPRESA] centralizou o recebimento.",
      "Isso costuma virar planilha.",
    ]);
    expect(p.versoes[0]?.trocou).toEqual([
      { de: "Consegue falar na terça?", para: "Consegue falar na terça de manhã?" },
    ]);
    expect(p.versoes[0]?.versao.corpo.startsWith("[NOME], prazer")).toBe(true);
    expect(p.versoesResumo.palavrasDepois).toBeLessThan(p.versoesResumo.palavrasAntes);
  });

  it("lote sem atributos (o piloto) ainda lê estratégia e motivos", () => {
    const letters = [
      carta("s1", { estrategia: "S1", avaliacao: nota("enviaria", ["especifico"]) }),
      carta("s2", { estrategia: "S2", avaliacao: nota("nao_enviaria", ["parece-ia"]) }),
      carta("s3", { estrategia: "S3" }),
    ];
    const p = preferencias(letters);
    expect(p.atributos).toEqual([]);
    expect(p.semAtributos).toBe(2);
    expect(p.estrategia?.valores.map((v) => v.valor).sort()).toEqual(["S1", "S2", "S3"]);
    expect(p.estrategia?.leitura).toBe("poucas-notas");
  });

  it("o relatório da CLI traz taxa, faixa e sinal fraco, e nenhum texto de carta", () => {
    const letters = loteComAtributos();
    const contatos = letters.map((l) => ({ id: l.contactId, nome: "Marina", empresa: "Transportes Aurora" }));
    const texto = relatorioDePreferencias(preferencias(letters, { identidades: identidadesDe(contatos) }));
    expect(texto).toContain("12 de 13 cartas avaliadas (5 enviaria, 7 não enviaria)");
    expect(texto).toContain('Tamanho: Prefere "curto" (75%) a "médio" (13%)');
    expect(texto).toMatch(/técnico\s+1 de 1\s+67%\s+faixa \d+% a \d+%\s+sinal fraco/);
    expect(texto).toContain("Longo demais");
    expect(texto).not.toMatch(/Marina|Aurora|—|–/);
    expect(relatorioDePreferencias(preferencias([carta("x")]))).toContain("Nenhuma nota ainda");
  });

  it("resumoPorLote conta status, avaliadas e simuladas por lote", () => {
    const letters = [
      carta("a", { simulada: true, avaliacao: nota("enviaria") }),
      carta("b", { simulada: true, status: "reprovada", avaliacao: nota("nao_enviaria") }),
      carta("c", { simulada: true }),
      carta("d", { lote: "outro", status: "aprovada", createdAt: "2026-12-09T10:00:00.000Z" }),
    ];
    const [recente, antigo] = resumoPorLote(letters);
    expect(recente).toMatchObject({ lote: "outro", total: 1, aprovada: 1, avaliadas: 0, simuladas: 0 });
    expect(antigo).toMatchObject({
      lote: "calibragem-teste",
      total: 3,
      draft: 2,
      reprovada: 1,
      avaliadas: 2,
      enviaria: 1,
      simuladas: 3,
    });
  });
});

describe("fluxo do Calibrador", () => {
  const cartas = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const andar = (f: Fluxo, ...acoes: Parameters<typeof passo>[1][]) =>
    acoes.reduce(
      (acc, acao) => {
        const r = passo(acc.fluxo, acao);
        return { fluxo: r.fluxo, gravar: [...acc.gravar, ...r.gravar] };
      },
      { fluxo: f, gravar: [] as ReturnType<typeof passo>["gravar"] },
    );

  it("começa pelas cartas sem nota e abre o resumo quando não sobra nenhuma", () => {
    const f = fluxoInicial([{ id: "a", avaliacao: { veredito: "enviaria", motivos: [] } }, { id: "b" }]);
    expect(f.fila).toEqual(["b"]);
    expect(f.resumo).toBe(false);
    expect(fluxoInicial([{ id: "a", avaliacao: { veredito: "enviaria", motivos: [] } }]).resumo).toBe(true);
  });

  it("veredito grava na hora; trocar de lado zera os motivos; próxima avança", () => {
    const r = andar(
      fluxoInicial(cartas),
      { tipo: "veredito", veredito: "nao_enviaria" },
      { tipo: "motivo", id: "generico" },
      { tipo: "veredito", veredito: "enviaria" },
      { tipo: "motivo", id: "parece-eu" },
      { tipo: "motivo", id: "generico" }, // do outro lado: ignorado
      { tipo: "comentario", texto: " bom " },
      { tipo: "proxima" },
    );
    expect(r.fluxo.fila).toEqual(["b", "c"]);
    expect(r.fluxo.feitas).toEqual(["a"]);
    expect(r.fluxo.avaliacoes.a).toEqual({ veredito: "enviaria", motivos: ["parece-eu"], comentario: "bom" });
    expect(r.gravar.map((g) => g.avaliacao?.veredito)).toEqual([
      "nao_enviaria",
      "nao_enviaria",
      "enviaria",
      "enviaria",
      "enviaria",
    ]);
    expect(r.gravar.at(-1)).toEqual({ letterId: "a", avaliacao: r.fluxo.avaliacoes.a });
    expect(r.fluxo.rascunho.veredito).toBeNull();
  });

  it("próxima sem veredito não faz nada", () => {
    const f = fluxoInicial(cartas);
    expect(passo(f, { tipo: "proxima" }).fluxo).toBe(f);
  });

  it("pular manda a carta para o fim, e só vale antes do veredito", () => {
    const f = fluxoInicial(cartas);
    expect(passo(f, { tipo: "pular" }).fluxo.fila).toEqual(["b", "c", "a"]);
    const decidida = passo(f, { tipo: "veredito", veredito: "enviaria" }).fluxo;
    expect(passo(decidida, { tipo: "pular" }).fluxo).toBe(decidida);
  });

  it("desfazer sem veredito na tela VOLTA para a carta anterior, com a nota no lugar (nada sai do store)", () => {
    const avaliada = andar(
      fluxoInicial(cartas),
      { tipo: "veredito", veredito: "nao_enviaria" },
      { tipo: "comentario", texto: "frio" },
      { tipo: "proxima" },
    ).fluxo;
    const r = passo(avaliada, { tipo: "desfazer" });
    expect(r.gravar).toEqual([]);
    expect(r.fluxo.fila).toEqual(["a", "b", "c"]);
    expect(r.fluxo.feitas).toEqual([]);
    expect(r.fluxo.avaliacoes.a).toMatchObject({ veredito: "nao_enviaria", comentario: "frio" });
    expect(r.fluxo.rascunho).toEqual({
      veredito: "nao_enviaria",
      motivos: [],
      comentario: "frio",
      versao: null,
      toques: {},
      versoesDosToques: {},
    });
    // Desfazer de novo tira o veredito, mas a nota com o comentário FICA no store (antes ia `null`).
    const dois = passo(r.fluxo, { tipo: "desfazer" });
    expect(dois.gravar).toEqual([
      { letterId: "a", avaliacao: { veredito: "nao_enviaria", motivos: [], comentario: "frio" } },
    ]);
    expect(dois.fluxo.rascunho).toMatchObject({ veredito: null, comentario: "frio" });
    expect(dois.fluxo.avaliacoes.a).toMatchObject({ comentario: "frio" });
    // Com o texto dela na tela e sem veredito, pular e voltar esperam: sair jogaria o texto fora.
    expect(passo(dois.fluxo, { tipo: "pular" }).fluxo).toBe(dois.fluxo);
    expect(passo(dois.fluxo, { tipo: "desfazer" }).fluxo).toBe(dois.fluxo);
    // Escolher o veredito de novo regrava a nota inteira.
    const refeita = passo(dois.fluxo, { tipo: "veredito", veredito: "enviaria" });
    expect(refeita.gravar[0]?.avaliacao).toEqual({ veredito: "enviaria", motivos: [], comentario: "frio" });
  });

  it("desfazer com veredito na tela limpa só esse veredito", () => {
    const decidida = passo(fluxoInicial(cartas), { tipo: "veredito", veredito: "enviaria" }).fluxo;
    const r = passo(decidida, { tipo: "desfazer" });
    expect(r.gravar).toEqual([{ letterId: "a", avaliacao: null }]);
    expect(r.fluxo.fila).toEqual(["a", "b", "c"]);
    expect(r.fluxo.rascunho.veredito).toBeNull();
    expect(passo(fluxoInicial(cartas), { tipo: "desfazer" }).gravar).toEqual([]);
  });

  it('"eu escreveria assim" sem veredito NÃO infere o veredito: a versão espera a escolha dela', () => {
    const versao = { assunto: "novo", corpo: "Texto dele." };
    const r = andar(fluxoInicial(cartas), { tipo: "abrirEditor" }, { tipo: "salvarVersao", versao });
    expect(r.fluxo.editando).toBe(false);
    expect(r.fluxo.rascunho).toMatchObject({ veredito: null, versao });
    // Sem veredito não há nota para gravar: nada vai para o store (e a tela não diz "salva").
    expect(r.gravar).toEqual([]);
    // Enquanto isso, a carta não pode ser pulada (a versão iria embora).
    expect(passo(r.fluxo, { tipo: "pular" }).fluxo).toBe(r.fluxo);
    const escolheu = passo(r.fluxo, { tipo: "veredito", veredito: "enviaria" });
    expect(escolheu.gravar[0]?.avaliacao).toEqual({ veredito: "enviaria", motivos: [], versaoLuigi: versao });
  });

  it("com o editor aberto, veredito, próxima e desfazer esperam", () => {
    const editando = passo(fluxoInicial(cartas), { tipo: "abrirEditor" }).fluxo;
    for (const acao of [
      { tipo: "veredito", veredito: "enviaria" },
      { tipo: "proxima" },
      { tipo: "desfazer" },
      { tipo: "pular" },
    ] as const) {
      expect(passo(editando, acao).fluxo).toBe(editando);
    }
  });

  it("última carta abre o resumo; rever reabre com a nota no lugar e sem regravar", () => {
    const fim = andar(
      fluxoInicial([{ id: "a" }]),
      { tipo: "veredito", veredito: "enviaria" },
      { tipo: "proxima" },
    ).fluxo;
    expect(fim.resumo).toBe(true);
    expect(passo(fim, { tipo: "resumo", aberto: false }).fluxo).toBe(fim);
    const r = passo(fim, { tipo: "rever", id: "a" });
    expect(r.gravar).toEqual([]);
    expect(r.fluxo.resumo).toBe(false);
    expect(r.fluxo.fila).toEqual(["a"]);
    expect(r.fluxo.rascunho.veredito).toBe("enviaria");
    expect(r.fluxo.avaliacoes.a?.veredito).toBe("enviaria");
  });

  it("abrir o resumo com veredito na tela fecha a carta antes", () => {
    const decidida = passo(fluxoInicial(cartas), { tipo: "veredito", veredito: "enviaria" }).fluxo;
    const r = passo(decidida, { tipo: "resumo", aberto: true });
    expect(r.fluxo.resumo).toBe(true);
    expect(r.fluxo.fila).toEqual(["b", "c"]);
    expect(r.fluxo.avaliacoes.a?.veredito).toBe("enviaria");
    expect(r.gravar).toHaveLength(1);
  });
});

describe("gravarAvaliacoesAction (store de arquivo temporário)", () => {
  const dados = (operacoes: unknown, demo = true) => {
    const fd = new FormData();
    fd.set("operacoes", typeof operacoes === "string" ? operacoes : JSON.stringify(operacoes));
    if (demo) fd.set("demo", "1");
    return fd;
  };

  it("grava a nota com quem e quando, sem tocar no resto, e desfaz", async () => {
    const { gravarAvaliacoesAction } = await import("../../src/app/interno/outbound/calibrar/actions");
    const store = openStore(DIR_DA_ACTION);
    const antes = [
      carta("a", { simulada: true, atributos: ATRIBUTOS }),
      carta("b", { simulada: true, status: "reprovada", notaFinal: 4.2 }),
    ];
    await store.saveLetters(antes);

    const r1 = await gravarAvaliacoesAction(
      dados([
        { letterId: "a", avaliacao: { veredito: "enviaria", motivos: ["parece-eu"], comentario: "bom" } },
        {
          letterId: "b",
          avaliacao: {
            veredito: "nao_enviaria",
            motivos: ["longo-demais"],
            versaoLuigi: { assunto: "mais curto", corpo: "Marina, consegue falar na terça?" },
          },
        },
        { letterId: "nao-existe", avaliacao: { veredito: "enviaria", motivos: [] } },
      ]),
    );
    expect(r1).toEqual({ ok: true, gravadas: 2, desfeitas: 0, naoEncontradas: ["nao-existe"] });

    const depois = await store.letters();
    expect(depois).toHaveLength(2);
    const [a, b] = depois as [Letter, Letter];
    expect(a.avaliacao).toMatchObject({
      veredito: "enviaria",
      motivos: ["parece-eu"],
      comentario: "bom",
      por: "avaliador@teste.local",
    });
    expect(Number.isNaN(Date.parse(a.avaliacao!.em))).toBe(false);
    expect(b.avaliacao?.versaoLuigi).toEqual({ assunto: "mais curto", corpo: "Marina, consegue falar na terça?" });
    // Nada além da avaliação muda: status, nota do revisor, atributos e a marca de simulada ficam.
    expect({ ...a, avaliacao: undefined, avaliacoes: undefined }).toEqual({ ...antes[0], avaliacao: undefined });
    // Sem avaliador no formulário, a nota é do Luigi: vai para `avaliacao` e para `avaliacoes.luigi`.
    expect(a.avaliacoes?.luigi).toEqual(a.avaliacao);
    expect([b.status, b.notaFinal, b.simulada]).toEqual(["reprovada", 4.2, true]);
    expect(depois.every((l) => !cartaEnviavel(l))).toBe(true);

    const r2 = await gravarAvaliacoesAction(dados([{ letterId: "a", avaliacao: null }]));
    expect(r2).toMatchObject({ ok: true, gravadas: 0, desfeitas: 1 });
    const final = await store.letters();
    expect("avaliacao" in (final[0] as Letter)).toBe(false);
    expect("avaliacoes" in (final[0] as Letter)).toBe(false);
    expect(final[1]?.avaliacao?.veredito).toBe("nao_enviaria");
  });

  it("com avaliador=alicia grava só a nota dela e não toca na do Luigi", async () => {
    const { gravarAvaliacoesAction } = await import("../../src/app/interno/outbound/calibrar/actions");
    const store = openStore(DIR_DA_ACTION);
    // Carta antiga: só o campo `avaliacao` (do Luigi), sem `avaliacoes`.
    await store.saveLetters([carta("a", { avaliacao: nota("nao_enviaria", ["generico"]) })]);
    const fd = dados([{ letterId: "a", avaliacao: { veredito: "enviaria", motivos: ["parece-eu"] } }]);
    fd.set("avaliador", "alicia");
    expect(await gravarAvaliacoesAction(fd)).toMatchObject({ ok: true, gravadas: 1 });
    const [a] = (await store.letters()) as [Letter];
    expect(a.avaliacao?.veredito).toBe("nao_enviaria");
    expect(a.avaliacoes?.luigi?.veredito).toBe("nao_enviaria");
    expect(a.avaliacoes?.alicia).toMatchObject({ veredito: "enviaria", motivos: ["parece-eu"] });

    const invalido = dados([{ letterId: "a", avaliacao: null }]);
    invalido.set("avaliador", "Alicia Silva");
    const r = await gravarAvaliacoesAction(invalido);
    expect(r).toMatchObject({ ok: false, retentavel: false });
    expect(r.error).toContain("letras minúsculas");
    expect((await store.letters())[0]?.avaliacoes?.alicia?.veredito).toBe("enviaria");
  });

  it("pedido errado volta com erro claro, sem repetir, e não grava nada", async () => {
    const { gravarAvaliacoesAction } = await import("../../src/app/interno/outbound/calibrar/actions");
    const store = openStore(DIR_DA_ACTION);
    await store.saveLetters([carta("a")]);

    const motivoErrado = await gravarAvaliacoesAction(
      dados([{ letterId: "a", avaliacao: { veredito: "enviaria", motivos: ["parece-ia"] } }]),
    );
    expect(motivoErrado).toMatchObject({ ok: false, retentavel: false });
    expect(motivoErrado.error).toContain('Motivo "parece-ia" não vale para "enviaria"');

    const lixo = await gravarAvaliacoesAction(dados("{nao é json"));
    expect(lixo).toMatchObject({ ok: false, retentavel: false });
    expect(lixo.error).toContain("fora do formato");

    const semCampo = await gravarAvaliacoesAction(new FormData());
    expect(semCampo.error).toContain("Campo obrigatório ausente: operacoes");

    expect((await store.letters())[0]?.avaliacao).toBeUndefined();
  });
});
