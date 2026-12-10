// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  aplicarCriticas,
  criticaEmDia,
  hashDoTexto,
  lerArquivoDeCritica,
  notaDaRubrica,
} from "../../src/lib/outbound/critica";
import type { Letter } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
const AGORA = new Date("2026-12-09T12:00:00Z");

function carta(over: Partial<Letter> = {}): Letter {
  return {
    id: "aaaaaaaa-1111-4111-8111-111111111111",
    lote: "teste-lote",
    contactId: "c-1",
    estrategia: "S3",
    motivo: "centralizou o recebimento",
    fatosUsados: ["sobre"],
    toques: [
      { id: "t1", offsetDays: 0, assunto: "recebimento", corpo: "Oi, Ana. Vi que vocês centralizaram o recebimento." },
      { id: "t2", offsetDays: 3, assunto: "Re: recebimento", corpo: "Oi, Ana. Volto ao assunto do recebimento." },
    ],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-09T10:00:00Z",
    ...over,
  };
}

const BOA = { gente: 8, especifico: 8, fato: 9, pedido: 8, apagaria: 7, corrido: 8 };
const FRACA = { gente: 5, especifico: 4, fato: 9, pedido: 6, apagaria: 4, corrido: 5 };

describe("critica: rubrica de nota absoluta", () => {
  it("nota é a média da rubrica com uma casa", () => {
    expect(notaDaRubrica(BOA)).toBe(8);
    expect(notaDaRubrica(FRACA)).toBe(5.5);
  });

  it("corrido entra na média; crítica antiga, gravada sem ele, continua lida pela média dos itens que tem", () => {
    expect(notaDaRubrica({ ...BOA, corrido: 2 })).toBe(7);
    const { corrido: _sem, ...antiga } = FRACA;
    expect(notaDaRubrica(antiga)).toBe(5.6);
  });

  it("arquivo novo sem corrido é recusado com o item que falta", () => {
    const { corrido: _sem, ...semCorrido } = BOA;
    const lido = lerArquivoDeCritica({ lote: "teste-lote", notas: [{ letterId: "aaaaaaaa", rubrica: semCorrido }] });
    expect(lido.notas).toHaveLength(0);
    expect(lido.rejeitadas[0]?.erro).toMatch(/corrido/);
  });

  it("aceita reescrita do t4", () => {
    const lido = lerArquivoDeCritica({
      lote: "teste-lote",
      notas: [
        {
          letterId: "aaaaaaaa",
          rubrica: FRACA,
          reescrita: [{ id: "t4", assunto: "Re: x", corpo: "Retomo no trimestre?" }],
        },
      ],
    });
    expect(lido.notas[0]?.reescrita?.[0]?.id).toBe("t4");
  });

  it("lê o arquivo e cobra reescrita só abaixo de 7", () => {
    const lido = lerArquivoDeCritica({
      lote: "teste-lote",
      notas: [
        { letterId: "aaaaaaaa", rubrica: BOA },
        { letterId: "bbbbbbbb", rubrica: FRACA },
        { letterId: "cccccccc", rubrica: BOA, reescrita: [{ id: "t1", assunto: "x", corpo: "y" }] },
        {
          letterId: "dddddddd",
          rubrica: FRACA,
          reescrita: [{ id: "t1", assunto: "recebimento", corpo: "Oi, Ana. Uma pergunta curta sobre o recebimento." }],
        },
        { letterId: "eeeeeeee", rubrica: { ...BOA, fato: 11 } },
        {
          letterId: "ffffffff",
          rubrica: FRACA,
          reescrita: [{ id: "t1", assunto: "a", corpo: "texto com travessão — aqui" }],
        },
      ],
    });
    expect(lido.por).toBe("critico");
    expect(lido.notas.map((n) => n.letterId)).toEqual(["aaaaaaaa", "dddddddd"]);
    const erros = Object.fromEntries(lido.rejeitadas.map((r) => [r.letterId, r.erro]));
    expect(erros.bbbbbbbb).toMatch(/exige reescrita/);
    expect(erros.cccccccc).toMatch(/só reescreve abaixo/);
    expect(erros.eeeeeeee).toMatch(/0 a 10/);
    expect(erros.ffffffff).toMatch(/travessão/);
  });

  it("arquivo sem notas é erro de formato", () => {
    expect(() => lerArquivoDeCritica({ lote: "x", notas: [] })).toThrow(/nenhuma nota/);
  });

  it("grava a crítica sem mudar o status e acha a carta pelo começo do id", () => {
    const outra = carta({ id: "bbbbbbbb-2222-4222-8222-222222222222", contactId: "c-2", status: "aprovada" });
    const r = aplicarCriticas(
      [carta(), outra],
      {
        lote: "teste-lote",
        por: "critico",
        notas: [
          { indice: 0, letterId: "aaaaaaaa", rubrica: BOA, apagaria: "nada" },
          { indice: 1, letterId: "bbbbbbbb", rubrica: BOA },
          { indice: 2, letterId: "zzzzzzzz", rubrica: BOA },
        ],
      },
      AGORA,
    );
    expect(r.aplicadas).toHaveLength(1);
    const gravada = r.rows[0] as Letter;
    expect(gravada.status).toBe("draft");
    expect(gravada.critica).toMatchObject({ nota: 8, por: "critico", apagaria: "nada", em: AGORA.toISOString() });
    expect(criticaEmDia(gravada)).toBe(true);
    expect(r.rejeitadas.map((x) => x.erro)).toEqual([
      "carta já aprovada: crítica ignorada",
      "carta não existe no lote teste-lote",
    ]);
  });

  it("recusa reescrita de toque que a carta não tem", () => {
    const r = aplicarCriticas(
      [carta()],
      {
        lote: "teste-lote",
        por: "critico",
        notas: [
          { indice: 0, letterId: "aaaaaaaa", rubrica: FRACA, reescrita: [{ id: "t3", assunto: "a", corpo: "b" }] },
        ],
      },
      AGORA,
    );
    expect(r.aplicadas).toHaveLength(0);
    expect(r.rejeitadas[0]?.erro).toMatch(/não tem o toque t3/);
  });

  it("texto mudou, a crítica deixa de valer", () => {
    const criticada = aplicarCriticas(
      [carta()],
      { lote: "teste-lote", por: "critico", notas: [{ indice: 0, letterId: "aaaaaaaa", rubrica: BOA }] },
      AGORA,
    ).rows[0] as Letter;
    const editada: Letter = {
      ...criticada,
      toques: criticada.toques.map((t) => (t.id === "t1" ? { ...t, corpo: `${t.corpo} Faz sentido?` } : t)),
    };
    expect(hashDoTexto(editada)).not.toBe(hashDoTexto(criticada));
    expect(criticaEmDia(editada)).toBe(false);
  });
});
