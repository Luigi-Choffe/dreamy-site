// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  AprovacaoRecusada,
  aprovarLote,
  exigirConfirmacaoDoLuigi,
  type HistoricoDeCampanhas,
} from "../../src/lib/outbound/cartas-aprovacao";
import { mesclarLetters } from "../../src/lib/outbound/cartas-core";
import { aplicarRevisao } from "../../src/lib/outbound/revisor";
import {
  BASE_ANTIGA_DESCANSA_ATE,
  contatosEmDescanso,
  separarContatosEmDescanso,
} from "../../src/lib/outbound/descanso";
import type { Enrollment, Letter, SendRecord } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */

const AGORA = new Date("2026-12-09T15:00:00Z");
const SEM_HISTORICO: HistoricoDeCampanhas = { enrollments: [], sends: [] };

function carta(id: string, contactId: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "calibragem-teste",
    contactId,
    estrategia: "S1",
    motivo: "motivo inventado",
    fatosUsados: ["f1"],
    toques: [{ id: "t1", offsetDays: 0, assunto: "assunto inventado", corpo: "Corpo inventado da carta." }],
    status: "draft",
    model: "sessao",
    dossieHash: "h1",
    createdAt: "2026-12-08T12:00:00Z",
    ...over,
  };
}

function inscricao(contactId: string, campaignSlug = "molde-antigo-galpao"): Enrollment {
  return {
    id: `e-${contactId}`,
    contactId,
    campaignSlug,
    status: "stopped",
    nextStep: 1,
    createdAt: "2026-11-20T12:00:00Z",
  };
}

function envio(contactId: string, over: Partial<SendRecord> = {}): SendRecord {
  return {
    id: `s-${contactId}`,
    enrollmentId: `e-${contactId}`,
    contactId,
    campaignSlug: "molde-antigo-galpao",
    stepId: "s1",
    idempotencyKey: `molde-antigo-galpao/${contactId}/s1`,
    sentAt: "2026-11-21T12:00:00Z",
    status: "delivered",
    ...over,
  };
}

const NOTA = { veredito: "enviaria" as const, motivos: ["parece-eu"], em: "2026-12-08T13:00:00Z", por: "avaliador" };

describe("C4: a marca de simulada é permanente", () => {
  it("reimportar a calibragem SEM --simulada (mesmo texto, nota mantida) não apaga a marca e o lote não é aprovado", () => {
    const avaliada = carta("a", "c1", { simulada: true, avaliacao: NOTA, avaliacoes: { luigi: NOTA } });
    const reimportada = carta("nova", "c1"); // sem `simulada`, como sai de `importar` sem a flag
    const m = mesclarLetters([avaliada], [reimportada], "estrategia");
    expect(m.substituidas).toBe(1);
    expect(m.rows[0]?.id).toBe("a");
    expect(m.rows[0]?.avaliacao).toEqual(NOTA);
    expect(m.rows[0]?.simulada).toBe(true);
    expect(() => aprovarLote(m.rows, "calibragem-teste", "Fulano", AGORA, SEM_HISTORICO)).toThrow(/carta simulada/);
  });

  it("reimportar carta simulada SEM avaliação também não apaga a marca", () => {
    const simulada = carta("a", "c1", { simulada: true });
    const m = mesclarLetters([simulada], [carta("nova", "c1", { motivo: "outro motivo" })], "contato");
    expect(m.rows[0]?.simulada).toBe(true);
    expect(m.rows[0]?.motivo).toBe("outro motivo");
  });

  it("carta que não era simulada vira simulada se a reimportação marcar (a marca só sobe, nunca desce)", () => {
    const m = mesclarLetters([carta("a", "c1")], [carta("nova", "c1", { simulada: true })], "contato");
    expect(m.rows[0]?.simulada).toBe(true);
  });

  it("carta nova que entra num lote de calibragem herda a marca (outra estratégia, sem --simulada)", () => {
    const s1 = carta("a", "c1", { simulada: true });
    const s2 = carta("nova", "c1", { estrategia: "S2" });
    const deOutroLote = carta("x", "c2", { lote: "lote-de-envio" });
    const m = mesclarLetters([s1], [s2, deOutroLote], "estrategia");
    expect(m.novas).toBe(2);
    expect(m.rows.find((l) => l.id === "nova")?.simulada).toBe(true);
    expect(m.rows.find((l) => l.id === "x")?.simulada).toBeUndefined();
  });

  it("revisão não apaga a marca", () => {
    const revisada = aplicarRevisao(carta("a", "c1", { simulada: true }), {
      aprovado: true,
      notaFinal: 9,
      notas: { fato: 9, humanidade: 9, semelhanca: 9, lint: [] },
      motivos: [],
      semelhancaMax: 0,
      avisos: [],
      alertas: [],
    });
    expect(revisada.simulada).toBe(true);
  });
});

describe("regra 2: a base antiga descansa até junho de 2027", () => {
  it("a constante é a decisão do Luigi: 01/06/2027, meia-noite em Brasília", () => {
    expect(new Date(BASE_ANTIGA_DESCANSA_ATE).toISOString()).toBe("2027-06-01T03:00:00.000Z");
  });

  it("contato com enrollment do molde ou envio pelo Resend está em descanso; carta pela caixa não conta", () => {
    const h: HistoricoDeCampanhas = {
      enrollments: [inscricao("c-inscrito"), inscricao("c-so-carta", "cartas:lote-x")],
      sends: [
        envio("c-resend", { canal: "resend" }),
        envio("c-sem-canal"), // registro antigo: canal ausente = Resend
        envio("c-falhou", { status: "failed" }), // tentativa conta: a pessoa entrou no molde
        envio("c-caixa", { canal: "mailbox", campaignSlug: "cartas:lote-x", letterId: "L1" }),
        envio("c-caixa-slug-estranho", { canal: "mailbox", campaignSlug: "molde-antigo" }),
      ],
    };
    const descanso = contatosEmDescanso(h, AGORA);
    expect([...descanso.keys()].sort()).toEqual(
      ["c-caixa-slug-estranho", "c-falhou", "c-inscrito", "c-resend", "c-sem-canal"].sort(),
    );
    expect(descanso.get("c-inscrito")).toMatch(/base antiga.*01\/06\/2027/);
  });

  it("a partir de 01/06/2027 (Brasília) o descanso acaba", () => {
    const h: HistoricoDeCampanhas = { enrollments: [inscricao("c1")], sends: [] };
    expect(contatosEmDescanso(h, new Date("2027-06-01T02:59:59Z")).has("c1")).toBe(true);
    expect(contatosEmDescanso(h, new Date("2027-06-01T03:00:00Z")).size).toBe(0);
  });

  it("aprovarLote recusa lote com contato da base antiga: nada é aprovado", () => {
    const letters = [carta("L1", "c-novo", { lote: "lote-x" }), carta("L2", "c-antigo", { lote: "lote-x" })];
    const h: HistoricoDeCampanhas = { enrollments: [], sends: [envio("c-antigo")] };
    expect(() => aprovarLote(letters, "lote-x", "Fulano", AGORA, h)).toThrow(AprovacaoRecusada);
    expect(() => aprovarLote(letters, "lote-x", "Fulano", AGORA, h)).toThrow(/1 contato.*base antiga.*2027/);
    // Sem histórico antigo, o mesmo lote passa.
    expect(aprovarLote(letters, "lote-x", "Fulano", AGORA, SEM_HISTORICO).aprovadas).toHaveLength(2);
    // Depois do descanso, também.
    expect(aprovarLote(letters, "lote-x", "Fulano", new Date("2027-06-02T12:00:00Z"), h).aprovadas).toHaveLength(2);
  });

  it("separarContatosEmDescanso: carta liberada de contato em descanso vira pulada com motivo", () => {
    const letters = [carta("L1", "c-novo", { status: "aprovada" }), carta("L2", "c-antigo", { status: "aprovada" })];
    const r = separarContatosEmDescanso(letters, { enrollments: [inscricao("c-antigo")], sends: [] }, AGORA);
    expect(r.seguem.map((l) => l.id)).toEqual(["L1"]);
    expect(r.pulados).toEqual([
      { letterId: "L2", contactId: "c-antigo", motivo: expect.stringMatching(/base antiga/) as unknown as string },
    ]);
  });
});

describe("I1: aprovar --confirm só no terminal do Luigi, digitando o nome do lote", () => {
  it("sem terminal interativo recusa sem perguntar nada", async () => {
    let perguntou = false;
    const perguntar = async () => {
      perguntou = true;
      return "lote-x";
    };
    await expect(exigirConfirmacaoDoLuigi("lote-x", { tty: false, perguntar })).rejects.toThrow(
      /aprovar é do Luigi, rode no terminal/,
    );
    expect(perguntou).toBe(false);
  });

  it("no terminal, só passa quem digita o nome exato do lote", async () => {
    const com = (resposta: string) => ({ tty: true, perguntar: async () => resposta });
    await expect(exigirConfirmacaoDoLuigi("lote-x", com("lote-x"))).resolves.toBeUndefined();
    await expect(exigirConfirmacaoDoLuigi("lote-x", com("  lote-x \n"))).resolves.toBeUndefined();
    await expect(exigirConfirmacaoDoLuigi("lote-x", com("sim"))).rejects.toThrow(AprovacaoRecusada);
    await expect(exigirConfirmacaoDoLuigi("lote-x", com(""))).rejects.toThrow(/Nada foi aprovado/);
    await expect(exigirConfirmacaoDoLuigi("lote-x", com("LOTE-X"))).rejects.toThrow(AprovacaoRecusada);
  });
});
