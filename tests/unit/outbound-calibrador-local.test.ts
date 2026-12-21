// @vitest-environment node
import { mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  arquivar,
  conferirPreparo,
  desligar,
  dirDoCalibradorLocal,
  fundirEnsinamentos,
  dossiesLocais,
  fundirCalibragem,
  fundirTemporadas,
  lerAtivo,
  ligar,
  manterNotas,
  montarLoteLocal,
  pastaDoCalibradorLocal,
} from "../../src/lib/outbound/calibrador-local";
import { aplicarAvaliacoes } from "../../src/lib/outbound/calibragem";
import { aplicarEscolhaRapida } from "../../src/lib/outbound/calibragem-escolhas";
import type { Dossie } from "../../src/lib/outbound/dossie";
import { lerEstado, type TemporadaDoc } from "../../src/lib/outbound/temporada";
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
    const avaliada: Letter = { ...primeira[0]!, avaliacoes: { marina: nota("enviaria", "2026-12-20T13:00:00Z") } };
    const segunda = manterNotas(montarLoteLocal(CARTAS, [DOSSIE], new Date("2026-12-21T09:00:00Z")).letters, [
      avaliada,
    ]);
    expect(segunda[0]!.id).toBe(avaliada.id);
    expect(segunda[0]!.avaliacoes?.marina?.veredito).toBe("enviaria");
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
      avaliacoes: { marina: nota("enviaria", "2026-12-20T13:00:00Z") },
      escolhasRapidas: { marina: { assunto: 1, por: "avaliador@exemplo.com", em: "2026-12-20T13:00:00Z" } },
    };
    const r = fundirCalibragem([doBanco], [comNota]);
    expect(r).toMatchObject({ fundidas: 1, acrescentadas: 0, semNota: 0 });
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]).toMatchObject({ id: "uuid-do-banco", status: "aprovada", notaFinal: 8.4 });
    expect(r.rows[0]!.avaliacoes?.marina?.veredito).toBe("enviaria");
    expect(r.rows[0]!.escolhasRapidas?.marina?.assunto).toBe(1);
  });

  it("nota local de uma pessoa não apaga a nota que outra pessoa deu no banco", () => {
    const noBanco: Letter = { ...doBanco, avaliacoes: { luigi: nota("nao_enviaria", "2026-12-12T10:00:00Z") } };
    const comNota: Letter = { ...local, avaliacoes: { marina: nota("enviaria", "2026-12-20T13:00:00Z") } };
    const r = fundirCalibragem([noBanco], [comNota]);
    expect(Object.keys(r.rows[0]!.avaliacoes ?? {}).sort()).toEqual(["luigi", "marina"]);
    expect(r.rows[0]!.avaliacoes?.luigi?.veredito).toBe("nao_enviaria");
  });

  it("carta local sem nota não muda nada; carta que o banco não tem entra simulada", () => {
    expect(fundirCalibragem([doBanco], [local])).toMatchObject({ fundidas: 0, acrescentadas: 0, semNota: 1 });
    const orfa: Letter = {
      ...local,
      contactId: "c-novo",
      avaliacoes: { marina: nota("enviaria", "2026-12-20T13:00:00Z") },
    };
    const r = fundirCalibragem([doBanco], [orfa]);
    expect(r).toMatchObject({ fundidas: 0, acrescentadas: 1 });
    expect(r.rows[1]).toMatchObject({ contactId: "c-novo", simulada: true });
  });

  it("temporada: o documento mais novo é a base, e o que só cresce (jogo e figurinhas) é unido", () => {
    const doc = (id: string, atualizadoEm: string, estado: object) =>
      ({ id, atualizadoEm, estado: lerEstado(estado) }) as TemporadaDoc;
    const noBanco = doc("marina", "2026-12-10T00:00:00Z", {
      ong: "do banco",
      figurinhas: { gato: 3 },
      jogo: { caso: { pistas: { pegada: "2026-12-09T10:00:00Z" } } },
    });
    const local = doc("marina", "2026-12-20T00:00:00Z", {
      ong: "da pasta",
      figurinhas: { gato: 1, lupa: 1 },
      jogo: { caso: { pistas: { recibo: "2026-12-19T10:00:00Z" } } },
    });
    const outra = doc("outra", "2026-12-10T00:00:00Z", { ong: "do banco" });
    for (const r of [fundirTemporadas([noBanco, outra], [local]), fundirTemporadas([local, outra], [noBanco])]) {
      const dela = r.find((d) => d.id === "marina")!;
      // A base é o documento mais novo (o da pasta)...
      expect(dela.atualizadoEm).toBe("2026-12-20T00:00:00Z");
      expect(dela.estado.ong).toBe("da pasta");
      // ...mas o progresso feito do outro lado não some.
      expect(dela.estado.figurinhas).toEqual({ gato: 3, lupa: 1 });
      expect(Object.keys(dela.estado.jogo.caso.pistas).sort()).toEqual(["pegada", "recibo"]);
      expect(r.find((d) => d.id === "outra")!.estado.ong).toBe("do banco");
    }
  });

  it("escolha de par feita no modo local sobe, apontando para a carta DO BANCO, e não some ao preparar de novo", () => {
    const carta = (over: Partial<Letter>): Letter => ({ ...local, ...over });
    const banco = [carta({ id: "db-a", par: "p1", variante: "A" }), carta({ id: "db-b", par: "p1", variante: "B" })];
    const escolha = (resultado: "venceu" | "perdeu", contra: string) => ({
      resultado,
      contra,
      lado: "A" as const,
      em: "2026-12-20T10:00:00Z",
      por: "avaliador@exemplo.com",
    });
    const locais = [
      carta({ id: "local:a", par: "p1", variante: "A", escolhasPar: { marina: escolha("venceu", "local:b") } }),
      carta({ id: "local:b", par: "p1", variante: "B", escolhasPar: { marina: escolha("perdeu", "local:a") } }),
    ];
    const s = fundirCalibragem(banco, locais);
    expect(s).toMatchObject({ fundidas: 2, acrescentadas: 0, semNota: 0, divergentes: [] });
    expect(s.rows.find((l) => l.id === "db-a")?.escolhasPar?.marina).toMatchObject({
      resultado: "venceu",
      contra: "db-b",
    });
    expect(s.rows.find((l) => l.id === "db-b")?.escolhasPar?.marina).toMatchObject({
      resultado: "perdeu",
      contra: "db-a",
    });
    const repreparadas = manterNotas(
      [carta({ id: "local:a", par: "p1", variante: "A" }), carta({ id: "local:b", par: "p1", variante: "B" })],
      locais,
    );
    expect(repreparadas.every((l) => l.escolhasPar?.marina)).toBe(true);
  });

  it("por avaliador e por carta vale o carimbo mais novo: nota local ANTIGA não passa por cima da do banco", () => {
    const noBanco: Letter = {
      ...doBanco,
      avaliacoes: { marina: nota("enviaria", "2026-12-21T10:00:00Z"), outra: nota("enviaria", "2026-12-01T10:00:00Z") },
      escolhasRapidas: { marina: { assunto: 2, por: "avaliador@exemplo.com", em: "2026-12-21T10:00:00Z" } },
    };
    const antiga: Letter = {
      ...local,
      avaliacoes: {
        marina: nota("nao_enviaria", "2026-12-10T10:00:00Z"),
        outra: nota("nao_enviaria", "2026-12-15T10:00:00Z"),
      },
      escolhasRapidas: { marina: { assunto: 0, por: "avaliador@exemplo.com", em: "2026-12-10T10:00:00Z" } },
    };
    const r = fundirCalibragem([noBanco], [antiga]).rows[0]!;
    expect(r.avaliacoes?.marina?.veredito).toBe("enviaria"); // a do banco é mais nova
    expect(r.escolhasRapidas?.marina?.assunto).toBe(2);
    expect(r.avaliacoes?.outra?.veredito).toBe("nao_enviaria"); // a da pasta é mais nova
  });

  it("nota desfeita no modo local desfaz a do banco na subida (lápide), sem tocar a nota de outra pessoa", () => {
    const noBanco: Letter = {
      ...doBanco,
      avaliacao: nota("enviaria", "2026-12-12T10:00:00Z"),
      avaliacoes: { luigi: nota("enviaria", "2026-12-12T10:00:00Z"), marina: nota("enviaria", "2026-12-12T11:00:00Z") },
    };
    // A pasta foi preparada com as notas do banco; o avaliador padrão desfez a dele lá.
    const desfeita = aplicarAvaliacoes([{ ...noBanco, id: local.id }], [{ letterId: local.id, avaliacao: null }], {
      por: "avaliador@exemplo.com",
      em: "2026-12-20T15:00:00Z",
      avaliador: "luigi",
    }).rows[0]!;
    expect(desfeita.avaliacoes?.luigi).toBeUndefined();
    expect(desfeita.notasDesfeitas?.luigi?.nota).toBe("2026-12-20T15:00:00Z");
    const r = fundirCalibragem([noBanco], [desfeita]);
    expect(r.fundidas).toBe(1);
    expect(r.rows[0]!.avaliacoes?.luigi).toBeUndefined();
    expect(r.rows[0]!.avaliacao).toBeUndefined(); // o campo antigo é a nota do avaliador padrão
    expect(r.rows[0]!.avaliacoes?.marina?.veredito).toBe("enviaria");
  });

  it("carta local só com a lápide (sem nota nenhuma) ainda sobe; nota do banco mais NOVA que a lápide fica", () => {
    const soLapide: Letter = { ...local, notasDesfeitas: { marina: { nota: "2026-12-20T15:00:00Z" } } };
    const velha: Letter = { ...doBanco, avaliacoes: { marina: nota("enviaria", "2026-12-12T11:00:00Z") } };
    const apagada = fundirCalibragem([velha], [soLapide]);
    expect(apagada).toMatchObject({ fundidas: 1, semNota: 0 });
    expect(apagada.rows[0]!.avaliacoes).toBeUndefined();
    expect(apagada.rows[0]!.notasDesfeitas?.marina?.nota).toBe("2026-12-20T15:00:00Z");
    const nova: Letter = { ...doBanco, avaliacoes: { marina: nota("nao_enviaria", "2026-12-21T09:00:00Z") } };
    const mantida = fundirCalibragem([nova], [soLapide]).rows[0]!;
    expect(mantida.avaliacoes?.marina?.veredito).toBe("nao_enviaria");
    expect(mantida.notasDesfeitas).toBeUndefined(); // lápide vencida não fica
  });

  it("dar a nota de novo tira a lápide; desfazer a escolha rápida também deixa a dela", () => {
    const base: Letter = { ...local, assuntosAlternativos: ["um", "dois", "três"] } as Letter;
    const ctx = { por: "avaliador@exemplo.com", avaliador: "marina" };
    const desfeita = aplicarAvaliacoes(
      [{ ...base, avaliacoes: { marina: nota("enviaria", "2026-12-20T13:00:00Z") } }],
      [{ letterId: base.id, avaliacao: null }],
      { ...ctx, em: "2026-12-20T14:00:00Z" },
    ).rows[0]!;
    const refeita = aplicarAvaliacoes(
      [desfeita],
      [{ letterId: base.id, avaliacao: { veredito: "enviaria", motivos: [] } }],
      { ...ctx, em: "2026-12-20T15:00:00Z" },
    ).rows[0]!;
    expect(refeita.notasDesfeitas).toBeUndefined();
    const escolhida = aplicarEscolhaRapida(
      [base],
      { letterId: base.id, campo: "assunto", valor: 1 },
      {
        ...ctx,
        em: "2026-12-20T13:00:00Z",
      },
    ).rows;
    const semEscolha = aplicarEscolhaRapida(
      escolhida,
      { letterId: base.id, campo: "assunto", valor: null },
      {
        ...ctx,
        em: "2026-12-20T16:00:00Z",
      },
    ).letter;
    expect(semEscolha.notasDesfeitas?.marina?.escolhas).toBe("2026-12-20T16:00:00Z");
    const noBanco: Letter = { ...doBanco, escolhasRapidas: escolhida[0]!.escolhasRapidas };
    expect(fundirCalibragem([noBanco], [semEscolha]).rows[0]!.escolhasRapidas).toBeUndefined();
  });

  it("texto diferente do banco: a nota não sobe (apontaria para outro texto) e a carta é apontada", () => {
    const outroTexto: Letter = {
      ...local,
      toques: local.toques.map((t) => ({ ...t, corpo: `${t.corpo}\n\nPS: outra versão.` })),
      avaliacoes: { marina: nota("enviaria", "2026-12-20T13:00:00Z") },
    };
    const r = fundirCalibragem([doBanco], [outroTexto]);
    expect(r).toMatchObject({ fundidas: 0, acrescentadas: 0, divergentes: [local.id] });
    expect(r.rows[0]!.avaliacoes).toBeUndefined();
  });

  it("ensinamentos dados no modo local sobem por união, sem apagar os do banco", () => {
    const e = (id: string, em: string, texto: string) =>
      ({ id, em, por: "marina", agente: "nix", tipo: "regra", texto, origem: { tipo: "livre" }, ativo: true }) as never;
    const r = fundirEnsinamentos(
      [e("1", "2026-12-01T00:00:00Z", "do banco"), e("2", "2026-12-01T00:00:00Z", "velho")],
      [e("2", "2026-12-05T00:00:00Z", "novo"), e("3", "2026-12-05T00:00:00Z", "da pasta")],
    );
    expect(r.map((x) => [x.id, x.texto])).toEqual([
      ["1", "do banco"],
      ["2", "novo"],
      ["3", "da pasta"],
    ]);
  });
});

describe("preparar de novo e arquivar", () => {
  it("para quando o arquivo do lote mudou o texto de uma carta com nota, ou a tirou do lote", () => {
    const base = montarLoteLocal(CARTAS, [DOSSIE], AGORA).letters;
    const comNota = base.map((l) => ({ ...l, avaliacoes: { marina: nota("enviaria", "2026-12-20T13:00:00Z") } }));
    // O mesmo arquivo: nada a apontar.
    expect(conferirPreparo(base, comNota, "rodada-teste")).toEqual({ mudaram: [], sumiriam: [] });
    const outro = {
      ...CARTAS,
      cartas: [{ ...CARTAS.cartas[0]!, toques: [{ id: "t1", offsetDays: 0, assunto: "outro assunto", corpo: CORPO }] }],
    };
    const mudadas = montarLoteLocal(outro, [DOSSIE], AGORA).letters;
    expect(conferirPreparo(mudadas, comNota, "rodada-teste")).toEqual({ mudaram: [comNota[0]!.id], sumiriam: [] });
    expect(conferirPreparo([], comNota, "rodada-teste")).toEqual({ mudaram: [], sumiriam: [comNota[0]!.id] });
    // Carta sem nota pode mudar à vontade, e cartas de outro lote não entram na conta.
    expect(conferirPreparo(mudadas, base, "rodada-teste")).toEqual({ mudaram: [], sumiriam: [] });
    expect(conferirPreparo([], comNota, "outro-lote")).toEqual({ mudaram: [], sumiriam: [] });
  });

  it("duas cartas do mesmo lead com estratégias diferentes não dividem o id (nem a nota)", () => {
    const duas = {
      ...CARTAS,
      cartas: [CARTAS.cartas[0]!, { ...CARTAS.cartas[0]!, estrategia: "S7 outra ideia" }],
    };
    const ids = montarLoteLocal(duas, [DOSSIE], AGORA).letters.map((l) => l.id);
    expect(new Set(ids).size).toBe(2);
    // Lote sem colisão: o id continua o de sempre (a rodada já preparada não muda de id).
    expect(montarLoteLocal(CARTAS, [DOSSIE], AGORA).letters[0]!.id).toBe("local:rodada-teste:c-ana");
  });

  it("ligar une os dossiês por contato; arquivar move a rodada para uma subpasta datada e não apaga nada", async () => {
    const dir = pastaDoCalibradorLocal(mkdtempSync(path.join(tmpdir(), "calibrador-arquivo-")));
    await ligar(dir, { lote: "a", preparadoEm: AGORA.toISOString(), cartas: 1 }, [DOSSIE]);
    await ligar(dir, { lote: "b", preparadoEm: AGORA.toISOString(), cartas: 1 }, [{ ...DOSSIE, contactId: "c-bia" }]);
    expect([...(await dossiesLocais(dir)).keys()].sort()).toEqual(["c-ana", "c-bia"]);
    writeFileSync(path.join(dir, "letters.json"), "[]");
    await desligar(dir, AGORA);
    const destino = await arquivar(dir, AGORA);
    expect(destino.startsWith(path.join(dir, "arquivo"))).toBe(true);
    expect(readdirSync(dir)).toEqual(["arquivo"]);
    expect(readdirSync(destino).sort()).toEqual(
      ["dossies.json", "letters.json", readdirSync(destino).find((f) => f.startsWith("subido-"))!].sort(),
    );
    expect(dirDoCalibradorLocal(path.dirname(dir))).toBeNull();
  });
});
