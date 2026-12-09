import { describe, expect, it } from "vitest";
import {
  AMOSTRA_MINIMA_ENVIOS,
  respostasDasCartas,
  type RespostasDasCartasData,
} from "../../src/lib/outbound/central-core";
import type { InboxItem, Reply, SendRecord } from "../../src/lib/outbound/types";

/** Respostas das cartas por 1.000 envios (PRD-PROSPECT §14, melhoria 5). Dados INVENTADOS. */

type Carta = RespostasDasCartasData["letters"][number];

function carta(id: string, lote: string, estrategia: string): Carta {
  return { id, lote, estrategia, contactId: `c-${id}` };
}

function envio(letterId: string, toque: string, status: SendRecord["status"], sentAt?: string): SendRecord {
  return {
    id: `s-${letterId}-${toque}`,
    enrollmentId: `carta:${letterId}`,
    contactId: `c-${letterId}`,
    campaignSlug: "cartas:lote",
    stepId: toque,
    idempotencyKey: `carta/${letterId}/${toque}`,
    status,
    ...(sentAt ? { sentAt } : {}),
    canal: "mailbox",
    letterId,
  };
}

function resposta(contactId: string, recebidaEm: string, over: Partial<InboxItem> = {}): InboxItem {
  return {
    id: `i-${contactId}-${recebidaEm}`,
    contactId,
    sendId: "s",
    recebidaEm,
    assunto: "Re: oi",
    texto: "pode ser",
    messageId: `<${contactId}@ex>`,
    tipo: "resposta",
    revisar: false,
    registradaEm: recebidaEm,
    ...over,
  };
}

const letters: Carta[] = [
  carta("a", "lote-1", "S1"),
  carta("b", "lote-1", "S2"),
  carta("c", "lote-2", "S1"),
  carta("d", "lote-2", "S1"),
  // Nunca saiu: não entra em nada.
  carta("e", "lote-2", "S2"),
];

const sends: SendRecord[] = [
  envio("a", "t1", "sent", "2026-12-09T12:00:00Z"),
  envio("a", "t2", "sent", "2026-12-13T12:00:00Z"),
  envio("b", "t1", "sent", "2026-12-09T12:05:00Z"),
  envio("c", "t1", "sent", "2026-12-10T12:00:00Z"),
  envio("d", "t1", "sent", "2026-12-10T12:10:00Z"),
  envio("d", "t2", "failed"),
  envio("e", "t1", "pending"),
  // Envio antigo do Resend, sem carta: fora da conta.
  { ...envio("x", "e1", "delivered", "2026-10-01T12:00:00Z"), canal: undefined, letterId: undefined },
];

describe("respostasDasCartas", () => {
  it("conta envios que saíram e uma resposta de gente por carta, por lote e por estratégia", () => {
    const r = respostasDasCartas({
      letters,
      sends,
      inbox: [
        resposta("c-a", "2026-12-14T10:00:00Z", { letterId: "a" }),
        // Segunda mensagem da mesma pessoa: a carta continua com uma resposta.
        resposta("c-a", "2026-12-15T10:00:00Z", { letterId: "a" }),
        // Descadastro, ausência e bounce não são resposta de gente.
        resposta("c-b", "2026-12-10T10:00:00Z", { letterId: "b", tipo: "descadastro" }),
        resposta("c-c", "2026-12-11T10:00:00Z", { letterId: "c", tipo: "ausencia" }),
      ],
      replies: [],
      contacts: [],
    });
    expect([r.envios, r.cartasEnviadas, r.respostas]).toEqual([5, 4, 1]);
    expect(r.geral.porMil).toBeCloseTo(200);
    expect(r.geral.amostraPequena).toBe(true);
    expect(r.porLote.map((g) => [g.grupo, g.envios, g.respostas])).toEqual([
      ["lote-1", 3, 1],
      ["lote-2", 2, 0],
    ]);
    expect(r.porEstrategia.map((g) => [g.grupo, g.cartas, g.envios, g.respostas])).toEqual([
      ["S1", 3, 4, 1],
      ["S2", 1, 1, 0],
    ]);
  });

  it("resposta sem letterId (conversa nova) vale pelo contato só depois do primeiro envio; reply à mão só de lote de carta e sem ooo", () => {
    const r = respostasDasCartas({
      letters,
      sends,
      inbox: [
        // Antes do t1 da carta c: era de outra conversa, não conta.
        resposta("c-c", "2026-12-01T10:00:00Z"),
        resposta("c-d", "2026-12-11T10:00:00Z"),
      ],
      replies: [
        {
          contactId: "c-b",
          campaignSlug: "cartas:lote-1",
          classification: "interested",
          receivedAt: "2026-12-10T09:00:00Z",
        },
        { contactId: "c-c", campaignSlug: "cartas:lote-2", classification: "ooo", receivedAt: "2026-12-11T09:00:00Z" },
        {
          contactId: "c-a",
          campaignSlug: "logistica",
          classification: "interested",
          receivedAt: "2026-12-12T09:00:00Z",
        },
      ] satisfies Array<Pick<Reply, "contactId" | "campaignSlug" | "classification" | "receivedAt">>,
      contacts: [],
    });
    expect(r.respostas).toBe(2);
    expect(r.porLote.find((g) => g.grupo === "lote-1")?.respostas).toBe(1);
    expect(r.porLote.find((g) => g.grupo === "lote-2")?.respostas).toBe(1);
  });

  it("com e sem convite no LinkedIn: convite depois da resposta conta como sem", () => {
    const r = respostasDasCartas({
      letters,
      sends,
      inbox: [
        resposta("c-a", "2026-12-14T10:00:00Z", { letterId: "a" }),
        resposta("c-b", "2026-12-10T10:00:00Z", { letterId: "b" }),
      ],
      replies: [],
      contacts: [
        { id: "c-a", custom: { toque_previo: "enviado 2026-12-09" } },
        // Convidou depois de a pessoa responder: não ajudou a resposta.
        { id: "c-b", custom: { toque_previo: "enviado 2026-12-12" } },
        { id: "c-c", custom: { toque_previo: "sem-perfil 2026-12-10" } },
        { id: "c-d", custom: { toque_previo: "enviado 2026-12-10" } },
      ],
    });
    expect(r.porConvite.map((g) => [g.grupo, g.cartas, g.envios, g.respostas])).toEqual([
      ["com convite", 2, 3, 1],
      ["sem convite", 2, 2, 1],
    ]);
  });

  it("amostra pequena abaixo do mínimo e sem envio não há taxa", () => {
    const muitos: SendRecord[] = Array.from({ length: AMOSTRA_MINIMA_ENVIOS }, (_, i) =>
      envio(`m${i}`, "t1", "sent", "2026-12-09T12:00:00Z"),
    );
    const cartas = muitos.map((s) => carta(s.letterId as string, "grande", "S9"));
    const r = respostasDasCartas({ letters: cartas, sends: muitos, inbox: [], replies: [], contacts: [] });
    expect(r.geral).toMatchObject({ envios: AMOSTRA_MINIMA_ENVIOS, porMil: 0, amostraPequena: false });

    const vazio = respostasDasCartas({ letters, sends: [], inbox: [], replies: [], contacts: [] });
    expect(vazio.geral).toMatchObject({ envios: 0, porMil: null, amostraPequena: true });
    expect(vazio.porLote).toEqual([]);
  });
});
