// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  desligar,
  dirDoCalibradorLocal,
  dossiesLocais,
  fundirCalibragem,
  fundirTemporadas,
  lerAtivo,
  ligar,
  manterNotas,
  montarLoteLocal,
  pastaDoCalibradorLocal,
} from "../../src/lib/outbound/calibrador-local";
import type { Dossie } from "../../src/lib/outbound/dossie";
import type { TemporadaDoc } from "../../src/lib/outbound/temporada";
import type { Letter, LetterAvaliacao } from "../../src/lib/outbound/types";

/** Calibrador local: a rodada de avaliação em arquivos, sem banco. Dados INVENTADOS. */

const CORPO =
  "Oi Ana, tudo bem?\n\nVi que vocês abriram um centro de distribuição novo. Tive uma ideia para a conferência de carga.\n\nFaz sentido conversar?\n\nAbraço";
const CARTAS = {
  lote: "rodada-teste",
  cartas: [
    {
      contactId: "c-ana",
      estrategia: "S4",
      motivo: "CD novo.",
      fatosUsados: ["noticia-1"],
      toques: [{ id: "t1", offsetDays: 0, assunto: "o CD novo", corpo: CORPO }],
    },
    {
      contactId: "c-sem-dossie",
      estrategia: "S4",
      motivo: "Sem dossiê.",
      fatosUsados: [],
      toques: [{ id: "t1", offsetDays: 0, assunto: "uma ideia", corpo: CORPO }],
    },
  ],
};
const DOSSIE: Dossie = {
  contactId: "c-ana",
  primeiroNome: "Ana",
  cargo: "Diretora de Operações",
  empresa: "Empresa Exemplo",
  fatos: [{ id: "noticia-1", fonte: "pesquisa.noticia", texto: "Abriu um centro de distribuição novo." }],
  colegas: [],
  hash: "h-ana",
};
const AGORA = new Date("2026-12-20T12:00:00Z");

const nota = (veredito: LetterAvaliacao["veredito"], em: string): LetterAvaliacao =>
  ({ veredito, motivos: [], por: "avaliador@exemplo.com", em }) as LetterAvaliacao;

describe("montar o lote local", () => {
  it("usa a mesma leitura da importação: carta simulada, ficha mínima excluída e dossiê do disco", () => {
    const lote = montarLoteLocal(CARTAS, { dossies: [DOSSIE] }, AGORA);
    expect(lote.lote).toBe("rodada-teste");
    expect(lote.letters).toHaveLength(1);
    expect(lote.letters[0]).toMatchObject({
      id: "local:rodada-teste:c-ana",
      contactId: "c-ana",
      simulada: true,
      status: "draft",
      dossieHash: "h-ana",
      fatosUsados: ["noticia-1"],
    });
    expect(lote.contacts).toEqual([
      expect.objectContaining({ id: "c-ana", nome: "Ana", status: "excluded", verification: "unverified" }),
    ]);
    // Nunca um e-mail de verdade: domínio reservado.
    expect(lote.contacts[0]!.email).toMatch(/@calibrador-local\.invalid$/);
    expect(lote.rejeitadas.map((r) => r.contactId)).toEqual(["c-sem-dossie"]);
  });

  it("preparar de novo mantém os ids e as notas já dadas", () => {
    const primeira = montarLoteLocal(CARTAS, [DOSSIE], AGORA).letters;
    const avaliada: Letter = { ...primeira[0]!, avaliacoes: { alicia: nota("enviaria", "2026-12-20T13:00:00Z") } };
    const segunda = manterNotas(montarLoteLocal(CARTAS, [DOSSIE], new Date("2026-12-21T09:00:00Z")).letters, [
      avaliada,
    ]);
    expect(segunda[0]!.id).toBe(avaliada.id);
    expect(segunda[0]!.avaliacoes?.alicia?.veredito).toBe("enviaria");
  });
});

describe("ligar e desligar", () => {
  it("o modo só vale com a pasta ativa; desligar guarda um recibo e não apaga nada", async () => {
    const base = mkdtempSync(path.join(tmpdir(), "cal-local-"));
    expect(dirDoCalibradorLocal(base)).toBeNull();
    const dir = pastaDoCalibradorLocal(base);
    await ligar(dir, { lote: "rodada-teste", preparadoEm: AGORA.toISOString(), cartas: 1 }, [DOSSIE]);
    expect(dirDoCalibradorLocal(base)).toBe(dir);
    expect((await lerAtivo(dir))?.lote).toBe("rodada-teste");
    expect((await dossiesLocais(dir)).get("c-ana")?.empresa).toBe("Empresa Exemplo");

    const recibo = await desligar(dir, AGORA);
    expect(recibo).toMatch(/^subido-/);
    expect(dirDoCalibradorLocal(base)).toBeNull();
    expect((await dossiesLocais(dir)).size).toBe(1);
  });
});

describe("subir as notas para o banco", () => {
  const local = montarLoteLocal(CARTAS, [DOSSIE], AGORA).letters[0]!;
  const doBanco: Letter = { ...local, id: "uuid-do-banco", status: "aprovada", notaFinal: 8.4 };

  it("a carta é a mesma por lote e contato (os ids diferem); só a nota muda na carta do banco", () => {
    const comNota: Letter = {
      ...local,
      avaliacoes: { alicia: nota("enviaria", "2026-12-20T13:00:00Z") },
      escolhasRapidas: { alicia: { assunto: 1, por: "avaliador@exemplo.com", em: "2026-12-20T13:00:00Z" } },
    };
    const r = fundirCalibragem([doBanco], [comNota]);
    expect(r).toMatchObject({ fundidas: 1, acrescentadas: 0, semNota: 0 });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ id: "uuid-do-banco", status: "aprovada", notaFinal: 8.4 });
    expect(r.rows[0]!.avaliacoes?.alicia?.veredito).toBe("enviaria");
    expect(r.rows[0]!.escolhasRapidas?.alicia?.assunto).toBe(1);
  });

  it("nota local de uma pessoa não apaga a nota que outra pessoa deu no banco", () => {
    const noBanco: Letter = { ...doBanco, avaliacoes: { luigi: nota("nao_enviaria", "2026-12-12T10:00:00Z") } };
    const comNota: Letter = { ...local, avaliacoes: { alicia: nota("enviaria", "2026-12-20T13:00:00Z") } };
    const r = fundirCalibragem([noBanco], [comNota]);
    expect(Object.keys(r.rows[0]!.avaliacoes ?? {}).sort()).toEqual(["alicia", "luigi"]);
    expect(r.rows[0]!.avaliacoes?.luigi?.veredito).toBe("nao_enviaria");
  });

  it("carta local sem nota não muda nada; carta que o banco não tem entra simulada", () => {
    expect(fundirCalibragem([doBanco], [local])).toMatchObject({ fundidas: 0, acrescentadas: 0, semNota: 1 });
    const orfa: Letter = {
      ...local,
      contactId: "c-novo",
      avaliacoes: { alicia: nota("enviaria", "2026-12-20T13:00:00Z") },
    };
    const r = fundirCalibragem([doBanco], [orfa]);
    expect(r).toMatchObject({ fundidas: 0, acrescentadas: 1 });
    expect(r.rows[1]).toMatchObject({ contactId: "c-novo", simulada: true });
  });

  it("temporada: por avaliador vale o documento mais novo", () => {
    const doc = (id: string, atualizadoEm: string, marca: string) =>
      ({ id, atualizadoEm, estado: { marca } }) as unknown as TemporadaDoc;
    const r = fundirTemporadas(
      [doc("alicia", "2026-12-10T00:00:00Z", "banco"), doc("outra", "2026-12-10T00:00:00Z", "banco")],
      [doc("alicia", "2026-12-20T00:00:00Z", "local")],
    );
    const marca = (id: string) => (r.find((d) => d.id === id)!.estado as unknown as { marca: string }).marca;
    expect(marca("alicia")).toBe("local");
    expect(marca("outra")).toBe("banco");
  });
});
