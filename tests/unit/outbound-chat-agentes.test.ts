// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildAgentChatPrompt,
  contextoDoAgente,
  lerRespostaDoAgente,
  PERSONAS,
  propostaSchema,
  redigirPii,
  respostaDeDemo,
  type DadosDoChat,
} from "../../src/lib/outbound/chat-agentes";
import type { Contact, Demand, InboxItem, Letter, Pesquisa } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */
const AGORA = new Date("2026-12-15T13:00:00Z");

function contato(id: string, over: Partial<Contact> = {}): Contact {
  return {
    id,
    email: `${id}.secreto@${id}-exemplo.com.br`,
    nome: `Ana${id} Silva`,
    empresa: `Empresa ${id}`,
    dominio: `${id}-exemplo.com.br`,
    custom: {},
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-01T12:00:00Z",
    ...over,
  };
}

function carta(id: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "lote-a",
    contactId: "c1",
    estrategia: "S1",
    motivo: "motivo inventado",
    fatosUsados: [],
    toques: [{ id: "t1", offsetDays: 0, assunto: "assunto", corpo: "corpo inventado" }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-10T12:00:00Z",
    ...over,
  };
}

function dados(over: Partial<DadosDoChat> = {}): DadosDoChat {
  const critica = (nota: number, apagaria?: string) => ({
    nota,
    rubrica: { gente: nota, especifico: nota, fato: nota, pedido: nota, apagaria: nota, corrido: nota },
    ...(apagaria ? { apagaria } : {}),
    reescrita:
      nota < 7
        ? [
            {
              id: "t1" as const,
              assunto: "novo",
              corpo: "Reescrita inventada, escreva para c1.secreto@c1-exemplo.com.br",
            },
          ]
        : undefined,
    textoHash: "x",
    por: "critico",
    em: "2026-12-14T12:00:00Z",
  });
  const inbox: InboxItem[] = [
    {
      id: "i1",
      contactId: "c2",
      sendId: "s1",
      recebidaEm: "2026-12-13T12:00:00Z",
      assunto: "re",
      texto:
        "Tenho interesse, me liga no (11) 98765-4321 ou escreve para c2.secreto@c2-exemplo.com.br, site https://c2-exemplo.com.br",
      messageId: "<i1@x>",
      tipo: "resposta",
      revisar: false,
      registradaEm: "2026-12-13T12:00:00Z",
    },
  ];
  const pesquisas: Pesquisa[] = [
    {
      id: "p1",
      dominio: "c1-exemplo.com.br",
      empresa: "Empresa c1",
      fatos: [
        {
          id: "noticia-1",
          fonte: "noticia",
          texto: "A empresa abriu um galpão novo em Campinas.",
          url: "https://noticia.example",
          data: "2026-11",
          coletadoEm: "2026-12-01",
          gancho: true,
        },
      ],
      atualizadoEm: "2026-12-01T12:00:00Z",
    },
  ];
  const demands: Demand[] = [
    {
      id: "d1",
      title: "Melhorar o painel",
      kind: "operacao",
      status: "pendente",
      priority: "alta",
      createdBy: "op@exemplo.com",
      createdAt: "2026-12-12T12:00:00Z",
    },
  ];
  return {
    contacts: [contato("c1"), contato("c2"), contato("c3")],
    companies: [],
    pesquisas,
    letters: [
      carta("carta-baixa", { critica: critica(5.5, "abertura genérica, a Anac1 vai apagar") }),
      carta("carta-boa", { contactId: "c3", critica: critica(8.5) }),
      carta("carta-reprovada", { status: "reprovada", notaFinal: 4, contactId: "c3" }),
    ],
    inbox,
    replies: [],
    tasks: [],
    demands,
    activities: [],
    sends: [],
    suppressions: [],
    enrollments: [],
    deals: [],
    state: { armed: false },
    now: AGORA,
    utcOffset: "-03:00",
    window: { startMin: 540, endMin: 1050 },
    tetoDoEnv: 20,
    janelasDoEnv: [
      { startMin: 540, endMin: 690 },
      { startMin: 840, endMin: 990 },
    ],
    ...over,
  };
}

describe("redação de PII", () => {
  it("tira e-mail, telefone e link", () => {
    expect(redigirPii("fale com ana@x.com.br, (11) 98765-4321, https://x.com/a e www.y.com")).toBe(
      "fale com [contato] [telefone], [link] e [link]",
    );
  });
});

describe("contexto por agente", () => {
  const d = dados();
  const semPii = (texto: string) => {
    expect(texto).not.toMatch(/@/);
    expect(texto).not.toMatch(/https?:\/\//);
    expect(texto).not.toMatch(/98765/);
    expect(texto).not.toContain("Silva");
  };

  it("MIRA: notas do último lote criticado, com apagaria, reescrita e corte efetivo", () => {
    const c = contextoDoAgente("mira", d);
    semPii(c);
    expect(c).toContain("[carta:carta-baixa]");
    expect(c).toContain("nota 5,5");
    expect(c).toContain("apagaria");
    expect(c).toContain("reescrita sugerida");
    expect(c).toContain("Nota de corte: 7");
    expect(c.indexOf("carta-baixa")).toBeLessThan(c.indexOf("carta-boa"));
  });

  it("NIX: cartas do lote com status e nota, reprovadas primeiro, e as regras efetivas", () => {
    const c = contextoDoAgente("verbo", d);
    semPii(c);
    expect(c).toContain("[carta:carta-reprovada]");
    expect(c).toContain("passar de 130 reprova");
    expect(c).toContain("cartas reprovadas (ref para propor demanda): [carta:carta-reprovada]");
  });

  it("THAO: empresas com gancho recente e as sem pesquisa com ref", () => {
    const c = contextoDoAgente("garimpo", d);
    semPii(c);
    expect(c).toContain('gancho "A empresa abriu um galpão novo em Campinas."');
    expect(c).toContain("notícia recente");
    expect(c).toContain("[empresa:c2-exemplo.com.br]");
  });

  it("TAY: respostas sem classificação com o texto redigido e o prazo", () => {
    const c = contextoDoAgente("trato", d);
    semPii(c);
    expect(c).toContain("[resposta:i1]");
    expect(c).toContain("[telefone]");
    expect(c).toContain("PRAZO ESTOURADO");
  });

  it("ZED e MORK", () => {
    const zed = contextoDoAgente("forja", d);
    expect(zed).toContain("[pendente, alta] Melhorar o painel");
    const mork = contextoDoAgente("mork", d);
    semPii(mork);
    expect(mork).toContain("Cartas hoje: 0 de");
    expect(mork).toContain("Envio de cartas: sem pausa.");
  });
});

describe("prompt e resposta", () => {
  it("o prompt fala em primeira pessoa com a persona e redige a pergunta", () => {
    const p = buildAgentChatPrompt("mira", "contexto", [{ papel: "agente", texto: "oi" }], "e a ana@x.com?");
    expect(p).toContain(PERSONAS.mira.papel);
    expect(p).toContain("MIRA: oi");
    expect(p).not.toContain("ana@x.com");
    expect(p).toContain('"demanda"');
  });

  it("proposta válida passa; cadeira inválida, título vazio ou ref estranha caem", () => {
    const ok = lerRespostaDoAgente(
      'Claro. {"resposta":"A carta da Anac1 tirou 5,5 — abertura fraca.","demanda":{"titulo":"Reescrever carta: Anac1","cadeira":"verbo","prioridade":"alta","ref":"carta:carta-baixa"}}',
    );
    expect(ok.resposta).toBe("A carta da Anac1 tirou 5,5, abertura fraca.");
    expect(ok.demanda).toEqual({
      titulo: "Reescrever carta: Anac1",
      cadeira: "verbo",
      prioridade: "alta",
      ref: "carta:carta-baixa",
    });

    expect(
      lerRespostaDoAgente('{"resposta":"x","demanda":{"titulo":"Fazer algo","cadeira":"ceo"}}').demanda,
    ).toBeUndefined();
    expect(lerRespostaDoAgente('{"resposta":"x","demanda":{"titulo":"","cadeira":"verbo"}}').demanda).toBeUndefined();
    const refRuim = lerRespostaDoAgente(
      '{"resposta":"x","demanda":{"titulo":"Pesquisar algo","cadeira":"garimpo","ref":"rm -rf /"}}',
    );
    expect(refRuim.demanda).toEqual({ titulo: "Pesquisar algo", cadeira: "garimpo", prioridade: "normal" });
    expect(lerRespostaDoAgente("texto solto sem json, ana@x.com")).toEqual({
      resposta: "texto solto sem json, [contato]",
    });
    expect(propostaSchema.safeParse({ titulo: "ok ok", cadeira: "mira" }).success).toBe(true);
  });

  it("demo: a MIRA aponta a pior carta e propõe a reescrita para o NIX, com ref", () => {
    const r = respostaDeDemo("mira", dados());
    expect(r.resposta).toContain("Anac1 (Empresa c1)");
    expect(r.resposta).toContain("Resposta de demonstração");
    expect(r.demanda).toEqual({
      titulo: "Reescrever carta: Anac1 (Empresa c1)",
      cadeira: "verbo",
      prioridade: "alta",
      ref: "carta:carta-baixa",
    });
    expect(r.resposta).toContain("abaixo do corte");
  });

  it("demo: com a pior carta ACIMA do corte, a MIRA não diz que ela está abaixo", () => {
    const d = dados();
    const todasBoas = {
      ...d,
      letters: d.letters.map((l) =>
        l.critica ? { ...l, critica: { ...l.critica, nota: Math.max(l.critica.nota, 8.5) } } : l,
      ),
    };
    const r = respostaDeDemo("mira", todasBoas);
    expect(r.resposta).not.toContain("abaixo do corte");
    expect(r.resposta).toContain("a mais baixa do lote");
  });
});
