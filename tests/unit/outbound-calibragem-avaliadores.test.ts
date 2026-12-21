// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  aplicarAvaliacoes,
  avaliacaoDe,
  avaliacoesDe,
  avaliadoresDe,
  comoAvaliador,
  compararAvaliadores,
  metasDoLote,
  ordemDeCalibragem,
  numerosDoLote,
  identidadesDe,
  relatorioDeComparacao,
  resumoPorLote,
  rotuloAvaliador,
  validarAvaliador,
} from "../../src/lib/outbound/calibragem";
import { mesclarLetters } from "../../src/lib/outbound/cartas-core";
import type { Letter, LetterAvaliacao } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou carta real. */

function nota(veredito: LetterAvaliacao["veredito"], motivos: string[] = [], extra: Partial<LetterAvaliacao> = {}) {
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
        corpo: "Fala Marina, tudo bem?\n\nVi que a Transportes Aurora centralizou o recebimento.\n\nPodemos falar?",
      },
    ],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-08T10:00:00.000Z",
    ...over,
  };
}

const CARIMBO = { por: "dev@local", em: "2026-12-09T10:00:00.000Z" };

describe("avaliador", () => {
  it("valida o nome: só letras minúsculas; vazio vale o Luigi", () => {
    expect(validarAvaliador(undefined)).toBe("luigi");
    expect(validarAvaliador("  ")).toBe("luigi");
    expect(validarAvaliador("alicia")).toBe("alicia");
    for (const ruim of ["Alicia", "alicia1", "a", "alicia silva", "alícia", "x".repeat(21), 42]) {
      expect(() => validarAvaliador(ruim), String(ruim)).toThrow(/letras minúsculas/);
    }
    expect(rotuloAvaliador("alicia")).toBe("Alicia");
  });

  it("migra na leitura: carta antiga só com `avaliacao` é a nota do Luigi", () => {
    const antiga = carta("a", { avaliacao: nota("enviaria") });
    expect(avaliacoesDe(antiga)).toEqual({ luigi: nota("enviaria") });
    expect(avaliacaoDe(antiga, "luigi")?.veredito).toBe("enviaria");
    expect(avaliacaoDe(antiga, "alicia")).toBeUndefined();
    expect(avaliadoresDe([antiga, carta("b", { avaliacoes: { alicia: nota("nao_enviaria") } })])).toEqual([
      "alicia",
      "luigi",
    ]);
  });

  it("aplicarAvaliacoes grava por avaliador sem sobrescrever o outro, e desfaz só a dele", () => {
    const base = [carta("a", { avaliacao: nota("enviaria", ["parece-eu"]) })];
    const comAlicia = aplicarAvaliacoes(
      base,
      [{ letterId: "a", avaliacao: { veredito: "nao_enviaria", motivos: ["longo-demais"] } }],
      { ...CARIMBO, avaliador: "alicia" },
    ).rows[0] as Letter;
    expect(comAlicia.avaliacao?.veredito).toBe("enviaria");
    expect(comAlicia.avaliacoes?.luigi?.veredito).toBe("enviaria");
    expect(comAlicia.avaliacoes?.alicia).toEqual({
      veredito: "nao_enviaria",
      motivos: ["longo-demais"],
      por: "dev@local",
      em: CARIMBO.em,
    });

    // O Luigi muda a nota dele: `avaliacao` (compatível) acompanha; a da Alicia fica.
    const luigiMudou = aplicarAvaliacoes(
      [comAlicia],
      [{ letterId: "a", avaliacao: { veredito: "nao_enviaria", motivos: [] } }],
      CARIMBO,
    ).rows[0] as Letter;
    expect(luigiMudou.avaliacao?.veredito).toBe("nao_enviaria");
    expect(luigiMudou.avaliacoes?.luigi?.veredito).toBe("nao_enviaria");
    expect(luigiMudou.avaliacoes?.alicia?.veredito).toBe("nao_enviaria");

    const semAlicia = aplicarAvaliacoes([luigiMudou], [{ letterId: "a", avaliacao: null }], {
      ...CARIMBO,
      avaliador: "alicia",
    }).rows[0] as Letter;
    expect(Object.keys(semAlicia.avaliacoes ?? {})).toEqual(["luigi"]);
    expect(semAlicia.avaliacao?.veredito).toBe("nao_enviaria");

    const semNinguem = aplicarAvaliacoes([semAlicia], [{ letterId: "a", avaliacao: null }], CARIMBO).rows[0] as Letter;
    expect("avaliacao" in semNinguem || "avaliacoes" in semNinguem).toBe(false);
  });

  it("progresso por avaliador: o resumo do lote conta só as notas de quem está avaliando", () => {
    const letters = [
      carta("a", { avaliacao: nota("enviaria") }),
      carta("b", { avaliacoes: { luigi: nota("nao_enviaria"), alicia: nota("enviaria") } }),
      carta("c"),
    ];
    expect(resumoPorLote(comoAvaliador(letters, "luigi"))[0]).toMatchObject({ avaliadas: 2, enviaria: 1 });
    expect(resumoPorLote(comoAvaliador(letters, "alicia"))[0]).toMatchObject({ avaliadas: 1, enviaria: 1 });
    expect(comoAvaliador(letters, "alicia")[0]?.avaliacao).toBeUndefined();
  });

  it("reimportar a mesma carta preserva as notas de todos os avaliadores", () => {
    const atual = carta("a", { avaliacoes: { alicia: nota("enviaria") } });
    const nova = carta("nova", { contactId: atual.contactId, atributos: { tom: "direto" } });
    const { rows, substituidas } = mesclarLetters([atual], [nova], "estrategia");
    expect(substituidas).toBe(1);
    expect(rows[0]).toMatchObject({ id: "a", atributos: { tom: "direto" }, avaliacoes: { alicia: nota("enviaria") } });
  });

  it("reimportar preserva também as escolhas rápidas (assunto e ideia) dos dois avaliadores", () => {
    const escolhas = {
      alicia: { assunto: 1 as const, ideia: 0, em: "2026-12-20T10:00:00Z", por: "avaliador@exemplo.com" },
      luigi: { assunto: 2 as const, em: "2026-12-20T11:00:00Z", por: "avaliador@exemplo.com" },
    };
    const assuntos = ["um", "dois", "três"];
    const atual = carta("a", {
      avaliacoes: { alicia: nota("enviaria") },
      escolhasRapidas: escolhas,
      assuntosAlternativos: assuntos,
    });
    const nova = carta("nova", { contactId: atual.contactId, assuntosAlternativos: assuntos });
    const mesma = mesclarLetters([atual], [nova], "estrategia");
    expect(mesma.substituidas).toBe(1);
    expect(mesma.rows[0]?.escolhasRapidas).toEqual(escolhas);
    // Carta SÓ com escolha rápida (ainda sem veredito) também conta como avaliada: não é trocada por cima.
    const soEscolha = carta("b", { escolhasRapidas: { alicia: escolhas.alicia }, assuntosAlternativos: assuntos });
    const comOutroTexto = carta("n", {
      contactId: soEscolha.contactId,
      assuntosAlternativos: assuntos,
      toques: [{ id: "t1", offsetDays: 0, assunto: "Outro assunto", corpo: "Outro texto." }],
    });
    const preservada = mesclarLetters([soEscolha], [comOutroTexto], "estrategia");
    expect(preservada.substituidas).toBe(0);
    expect(preservada.preservadas).toHaveLength(1);
    expect(preservada.rows[0]?.escolhasRapidas).toEqual({ alicia: escolhas.alicia });
    // A escolha guarda o índice na lista: se a lista de assuntos mudou, a carta antiga fica como está.
    const outraLista = carta("n2", { contactId: atual.contactId, assuntosAlternativos: ["x", "y", "z"] });
    const naoTroca = mesclarLetters([atual], [outraLista], "estrategia");
    expect(naoTroca.substituidas).toBe(0);
    expect(naoTroca.rows[0]?.assuntosAlternativos).toEqual(assuntos);
  });
});

describe("ordem das cartas por avaliador", () => {
  it("cada avaliador tem a sua ordem, sempre a mesma entre aberturas, com as mesmas cartas", () => {
    const letters = Array.from({ length: 16 }, (_, i) => carta(`o${i}`, { contactId: `c-${i}` }));
    const deUm = ordemDeCalibragem(letters, "luigi").map((l) => l.id);
    const deOutro = ordemDeCalibragem(letters, "alicia").map((l) => l.id);
    expect(deUm).toEqual(ordemDeCalibragem([...letters].reverse(), "luigi").map((l) => l.id));
    expect(deUm).not.toEqual(deOutro);
    expect([...deUm].sort()).toEqual([...deOutro].sort());
  });

  it("comentário sem identidade conta uma vez só no aviso do relatório", () => {
    const letters = [
      carta("s1", {
        contactId: "c-sumiu",
        avaliacoes: { luigi: nota("enviaria"), alicia: nota("nao_enviaria", [], { comentario: "Frio demais." }) },
      }),
    ];
    expect(compararAvaliadores(letters, ["luigi", "alicia"], { identidades: new Map() }).omitidosSemIdentidade).toBe(1);
  });
});

describe("compararAvaliadores", () => {
  const identidades = identidadesDe([{ id: "c-a", nome: "Marina", empresa: "Transportes Aurora" }]);

  it("conta onde concordam e discordam, só nas cartas que os dois avaliaram", () => {
    const letters = [
      carta("a", {
        atributos: { tom: "direto" },
        avaliacoes: {
          luigi: nota("enviaria", ["parece-eu"]),
          alicia: nota("nao_enviaria", ["parece-ia"], { comentario: "A Marina vai achar frio." }),
        },
      }),
      carta("b", { avaliacoes: { luigi: nota("nao_enviaria"), alicia: nota("nao_enviaria") } }),
      carta("c", { avaliacoes: { luigi: nota("enviaria"), alicia: nota("enviaria") } }),
      carta("d", { avaliacao: nota("enviaria") }),
    ];
    const c = compararAvaliadores(letters, ["luigi", "alicia"], { identidades });
    expect(c).toMatchObject({
      comparadas: 3,
      concordam: 2,
      ambosEnviariam: 1,
      ambosNaoEnviariam: 1,
      soUmEnviaria: { luigi: 1, alicia: 0 },
      soDeUm: { luigi: 1, alicia: 0 },
    });
    expect(c.discordancias).toHaveLength(1);
    const d = c.discordancias[0]!;
    expect(d.assunto).toBe("armazéns da [EMPRESA]");
    expect(d.notas.alicia).toEqual({
      veredito: "nao_enviaria",
      motivos: ["parece-ia"],
      comentario: "A [NOME] vai achar frio.",
      temVersao: false,
      toquesReescritos: [],
    });

    const texto = relatorioDeComparacao(c);
    expect(texto).toContain("Luigi e Alicia no lote calibragem-teste: 3 de 4 cartas do lote avaliadas pelos dois.");
    // As metas do dono (10 e 12 em 16) na proporção do lote: em 4 cartas, 3 e 3.
    expect(c).toMatchObject({ totalDoLote: 4, metas: { ambosEnviariam: 3, concordam: 3 } });
    expect(metasDoLote(16)).toEqual({ ambosEnviariam: 10, concordam: 12 });
    expect(texto).toContain(
      "Metas do lote de 4: os dois enviariam 3 ou mais (hoje 1, faltam 2); concordam em 3 ou mais (hoje 2, falta 1). Ainda falta 1 carta para os dois avaliarem.",
    );
    // A carta aparece pelo número na fila de cada um e pelo FIM do id (o começo é igual no modo local).
    expect(d.letterId).toBe(letters[0]!.id.slice(-6));
    expect(d.numeros.luigi).toBe(numerosDoLote(letters, "luigi").get(letters[0]!.id));
    expect(texto).toMatch(/carta \d de Luigi, \d de Alicia \(id \.\.\./);
    expect(texto).toContain("Concordam em 2 de 3");
    expect(texto).toContain("1 só Luigi enviaria, 0 só Alicia enviaria");
    expect(texto).not.toMatch(/Marina|Aurora/);
  });

  it("separa atributos só com nota suficiente dos dois e traz as reescritas de cada um", () => {
    const letters = Array.from({ length: 6 }, (_, i) =>
      carta(`x${i}`, {
        atributos: { tom: "tecnico" },
        avaliacoes: {
          luigi: nota("nao_enviaria"),
          alicia: nota(
            "enviaria",
            [],
            i === 0 ? { versaoLuigi: { assunto: "recebimento", corpo: "Oi Marina, tudo bem? Podemos falar?" } } : {},
          ),
        },
      }),
    );
    const c = compararAvaliadores(letters, ["luigi", "alicia"], {
      identidades: identidadesDe(
        letters.map((l) => ({ id: l.contactId, nome: "Marina", empresa: "Transportes Aurora" })),
      ),
    });
    expect(c.atributosQueSeparam).toHaveLength(1);
    expect(c.atributosQueSeparam[0]).toMatchObject({ atributo: "tom", valor: "tecnico" });
    expect(c.versoes.alicia).toHaveLength(1);
    expect(c.versoes.alicia?.[0]?.versao.corpo).toBe("Oi [NOME], tudo bem? Podemos falar?");
    expect(c.versoes.luigi).toEqual([]);
    expect(relatorioDeComparacao(c)).toContain("Reescritas de Alicia");
  });

  it("sem cartas em comum, diz como avaliar; avaliadores iguais é erro", () => {
    const c = compararAvaliadores([carta("a", { avaliacao: nota("enviaria") })], ["luigi", "alicia"]);
    expect(c.comparadas).toBe(0);
    expect(relatorioDeComparacao(c)).toContain("/interno/outbound/calibrar?avaliador=<nome>");
    expect(() => compararAvaliadores([], ["alicia", "alicia"])).toThrow(/dois avaliadores diferentes/);
  });
});
