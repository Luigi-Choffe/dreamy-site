// @vitest-environment node
import { describe, expect, it } from "vitest";
import { moldeDasCartas, revisarCartas } from "../../src/lib/outbound/cartas-core";
import type { Dossie } from "../../src/lib/outbound/dossie";
import {
  formatosDaCarta,
  MIN_CARTAS_MOLDE,
  moldeDoLote,
  relatorioDeMolde,
  revisar,
  TETO_NOTA_REPROVADA,
} from "../../src/lib/outbound/revisor";
import type { Letter } from "../../src/lib/outbound/types";

/** Anti-molde (PRD-PROSPECT §15, plano 3). Dados INVENTADOS. */

const NOMES = ["Ana", "Bruno", "Carla", "Davi", "Elisa", "Fábio", "Gina", "Hugo", "Iara", "João", "Kátia", "Lucas"];

/** O molde da rodada 2: mesma abertura, mesma ponte, mesmo pedido. */
function corpoMolde(nome: string, i: number): string {
  return `Oi ${nome}, tudo bem?\n\nVi no seu LinkedIn que você cuida de ${i + 2} armazéns. Pensei num sistema que junta a conferência num lugar só.\n\nTopa 30 minutos na quinta?`;
}

/** Cartas variadas: cada uma abre, liga e pede de um jeito. */
const VARIADAS = [
  "Bruno, a expansão para o Nordeste chamou atenção aqui. Quem confere a carga hoje? Me conta.",
  "Carla, três turnos no mesmo CD é coisa séria. A troca de turno ainda passa por planilha? Responde com um sim ou não.",
  "Davi, a nota da empresa sobre o novo CD me fez lembrar de um galpão que atendi. Faz sentido uma conversa?",
  "Elisa, li a entrevista sobre o crescimento de vocês. Como o time acompanha o estoque hoje?",
  "Fábio, uma pergunta direta: o recebimento de vocês ainda depende de papel? Se sim, consegue falar na terça?",
  "Gina, vocês dobraram de equipe este ano. O que mais trava a operação agora?",
  "Hugo, a vaga de analista de estoque que vocês abriram diz muito. Quer trocar uma ideia sobre isso?",
  "Iara, empresa que cresce rápido costuma sentir o estoque primeiro. É o caso de vocês? Me diz.",
];

function dossie(contactId: string, primeiroNome: string, gancho = false): Dossie {
  return {
    contactId,
    primeiroNome,
    cargo: "Gerente de operações",
    empresa: `Empresa ${primeiroNome}`,
    fatos: [
      {
        id: "sobre",
        fonte: "custom.summary",
        texto: "Cuida da operação de armazéns e da conferência de carga há mais de dez anos.",
      },
      ...(gancho
        ? [
            {
              id: "noticia-1",
              fonte: "pesquisa.noticia",
              texto: "A empresa abriu um centro de distribuição novo em novembro.",
              data: "2026-11-10",
              recente: true,
              gancho: true as const,
            },
          ]
        : []),
    ],
    colegas: [],
    hash: `h-${contactId}`,
  };
}

function carta(i: number, corpo: string, fatosUsados = ["sobre"]): Letter {
  return {
    id: `l-${i}`,
    lote: "molde",
    contactId: `c-${i}`,
    estrategia: "S1",
    motivo: "Armazéns.",
    fatosUsados,
    toques: [{ id: "t1", offsetDays: 0, assunto: `assunto ${i}`, corpo }],
    status: "draft",
    model: "sessao",
    dossieHash: `h-c-${i}`,
    createdAt: "2026-12-09T12:00:00Z",
  };
}

describe("formatos da carta", () => {
  it("abertura troca o nome por [nome] e qualquer cumprimento por oi; acha ponte e pedido", () => {
    const f = formatosDaCarta(carta(0, corpoMolde("Ana", 0)), "Ana");
    expect(f.map((x) => x.formato)).toEqual([
      "abertura:oi [nome] tudo bem",
      "ponte:pensei",
      "ponte:vi-linkedin",
      "pedido:30-minutos+dia-da-semana",
    ]);
    // "vi que" sozinho é outra fórmula
    expect(
      formatosDaCarta(carta(2, "Carla, vi que vocês cresceram. Faz sentido?"), "Carla").map((x) => x.formato),
    ).toContain("ponte:vi-que");
    const fala = formatosDaCarta(carta(1, "Fala Bruno, tudo bem? Meia hora na sexta?"), "Bruno");
    expect(fala.map((x) => x.formato)).toEqual(["abertura:oi [nome] tudo bem", "pedido:30-minutos+dia-da-semana"]);
  });
});

describe("molde do lote", () => {
  const nomes = new Map(NOMES.map((n, i) => [`c-${i}`, n]));
  /** 12 cartas: 4 no molde (33%, acima do teto) e 8 variadas. */
  const lote = [
    ...[0, 9, 10, 11].map((i) => carta(i, corpoMolde(NOMES[i] as string, i))),
    ...VARIADAS.map((corpo, k) => carta(k + 1, corpo)),
  ];
  const dossies = new Map(lote.map((l) => [l.contactId, dossie(l.contactId, nomes.get(l.contactId) as string)]));

  it("formato acima de 30% estoura; o lote pequeno não é medido", () => {
    const m = moldeDoLote(lote, (id) => nomes.get(id));
    const estourados = m.formatos.filter((f) => f.estoura).map((f) => f.formato);
    expect(estourados).toEqual([
      "abertura:oi [nome] tudo bem",
      "pedido:30-minutos+dia-da-semana",
      "ponte:pensei",
      "ponte:vi-linkedin",
    ]);
    expect(m.porCarta.get("l-0")).toHaveLength(4);
    expect(m.porCarta.get("l-1")).toBeUndefined();
    expect(relatorioDeMolde(m)).toContain('✖ abertura "oi [nome] tudo bem": 4 de 12 (33%)');

    const pequeno = moldeDoLote(lote.slice(0, MIN_CARTAS_MOLDE - 1), (id) => nomes.get(id));
    expect(pequeno.pequeno).toBe(true);
    expect(pequeno.formatos.some((f) => f.estoura)).toBe(false);
  });

  it("teto configurável: com 40% o mesmo lote passa, mas o formato comum ainda tira nota", () => {
    const m = moldeDoLote(lote, (id) => nomes.get(id), { teto: 0.4 });
    expect(m.formatos.some((f) => f.estoura)).toBe(false);
    const r = revisar(lote[0] as Letter, dossies.get("c-0") as Dossie, lote, { molde: m });
    expect(r.motivos.filter((x) => x.startsWith("molde:"))).toEqual([]);
    expect(r.alertas.some((a) => a.startsWith("t1 alerta molde: abertura"))).toBe(true);
  });

  it("revisarCartas reprova quem estoura com motivo claro e deixa as variadas passarem", () => {
    const r = revisarCartas(lote, lote, dossies);
    const status = new Map(r.map((x) => [x.letter.id, x.letter.status]));
    for (const id of ["l-0", "l-9", "l-10", "l-11"]) expect(status.get(id), id).toBe("reprovada");
    const molde = r.find((x) => x.letter.id === "l-0")?.revisao;
    expect(molde?.motivos).toContain(
      'molde: abertura "oi [nome] tudo bem" em 4 de 12 cartas do lote (33%, teto 30%); varie o começo',
    );
    expect(molde?.notaFinal).toBeLessThanOrEqual(TETO_NOTA_REPROVADA);
    for (const x of r.filter((y) => !["l-0", "l-9", "l-10", "l-11"].includes(y.letter.id))) {
      expect(
        x.revisao?.motivos.filter((m) => m.startsWith("molde:")),
        x.letter.id,
      ).toEqual([]);
    }
    expect(moldeDasCartas(lote, dossies).total).toBe(12);
  });

  it("a nota separa: gancho com fonte e sem aviso tira 10; sem gancho, menos", () => {
    const corpo = "Ana, o centro de distribuição novo de vocês me fez pensar na conferência. Quem cuida disso hoje?";
    const com = revisar(carta(0, corpo, ["noticia-1"]), dossie("c-0", "Ana", true), []);
    const sem = revisar(carta(0, corpo, ["sobre"]), dossie("c-0", "Ana", true), []);
    expect(com.aprovado && sem.aprovado).toBe(true);
    expect(com.notaFinal - sem.notaFinal).toBeGreaterThanOrEqual(1.5);
    expect(sem.alertas[0]).toContain("gancho");
  });
});
