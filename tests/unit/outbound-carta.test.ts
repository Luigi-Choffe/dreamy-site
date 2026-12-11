// @vitest-environment node
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildCartaPrompt,
  carregarGuiaDeVoz,
  CARTA_MODEL,
  CartaSemGanchoError,
  gerarCarta,
  GUIA_VOZ_PADRAO,
  montarLetter,
  parseArquivoDeCartas,
  parseCartaResposta,
  type OfertaCarta,
} from "../../src/lib/outbound/carta";
import {
  escreverComUmaReescrita,
  mesclarLetters,
  revisarCartas,
  selecionarCandidatos,
} from "../../src/lib/outbound/cartas-core";
import { revisar } from "../../src/lib/outbound/revisor";
import { buildDossie } from "../../src/lib/outbound/dossie";
import { setFetchResilienteParaTestes, type FetchResiliente } from "../../src/lib/outbound/http";
import type { Company, Contact, Enrollment, Letter } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
const EMAIL = "marina.albuquerque@aurora-exemplo.com.br";
const LINKEDIN = "https://www.linkedin.com/in/marina-albuquerque-000";

function contato(over: Partial<Contact> = {}): Contact {
  return {
    id: "c-marina",
    email: EMAIL,
    nome: "Marina",
    sobrenome: "Albuquerque",
    cargo: "Gerente de logística",
    empresa: "Transportes Aurora",
    industria: "logística",
    linkedin: LINKEDIN,
    custom: {
      headline: "Gerente de logística na Transportes Aurora",
      summary: `Marina Albuquerque lidera a operação de três armazéns e centralizou o recebimento. Fale comigo: ${EMAIL} ou +55 11 91234-5678.`,
      "summarize linkedin profile": "1. Leads logistics for a regional carrier with three warehouses in Brazil.",
      segmento: "operador-logistico",
    },
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-01T12:00:00Z",
    ...over,
  };
}

const EMPRESA: Company = {
  id: "e-aurora",
  nome: "Transportes Aurora",
  dominio: "aurora-exemplo.com.br",
  descricao: "Transportadora regional com armazéns próprios e operação de carga fracionada no interior de São Paulo.",
  industria: "logística",
  porte: "51-200 employees",
  custom: {},
  importBatchId: "b1",
  createdAt: "2026-12-01T12:00:00Z",
};

const OFERTA: OfertaCarta = {
  anchor: "sistema",
  titulo: "Sistemas Sob Medida",
  descricao: "Criamos sistemas específicos para eliminar gargalos e centralizar informações.",
};

const DOSSIE = buildDossie(contato(), EMPRESA, [contato({ id: "c-rogerio", nome: "Rogério", sobrenome: "Pacheco" })]);

const CORPO_T1 =
  "Oi Marina,\n\nli que você centralizou o recebimento dos três armazéns. A conferência hoje roda em sistema ou ainda depende de planilha passando de mão em mão? Quando a operação cresce desse jeito, a conferência costuma pedir mais gente, e um aplicativo simples pode deixar o recebimento mais tranquilo para a equipe inteira, mesmo nos dias de pico.\n\nSou o Luigi, cofundador da Dreamy, e pergunto porque é o tipo de processo que a gente costuma tirar do papel.\n\nConsegue quinta às 10h para eu te mostrar como?\n\nAbraço";

const CONTEUDO = {
  estrategia: "S1",
  motivo: "Centralizou o recebimento de três armazéns.",
  fatosUsados: ["sobre"],
  toques: [
    { id: "t1", offsetDays: 0, assunto: "Recebimento nos três armazéns", corpo: CORPO_T1 },
    {
      id: "t2",
      offsetDays: 4,
      assunto: "uma pergunta sobre a doca",
      corpo:
        "Marina, ficou uma dúvida desde o último e-mail: quando a carga chega fora do horário, quem confere a nota e onde ela fica registrada? Me diz e eu ajusto a conversa para isso.",
    },
  ],
};

/* ─── Stub da API em streaming (SSE) ──────────────────────────────────────── */

function sse(eventos: unknown[]): string {
  return eventos.map((e) => `event: ${(e as { type: string }).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
}

function streamDaCarta(texto: string, stopReason = "end_turn", extraDelta: Record<string, unknown> = {}): string {
  const meio = Math.floor(texto.length / 2);
  return sse([
    { type: "message_start", message: { id: "msg_teste", model: CARTA_MODEL } },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "resumo do raciocínio" } },
    { type: "content_block_stop", index: 0 },
    { type: "ping" },
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: texto.slice(0, meio) } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: texto.slice(meio) } },
    { type: "content_block_stop", index: 1 },
    { type: "message_delta", delta: { stop_reason: stopReason, ...extraDelta }, usage: { output_tokens: 300 } },
    { type: "message_stop" },
  ]);
}

interface Chamada {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  raw: string;
}

function stubFetch(resposta: () => Response): { chamadas: Chamada[] } {
  const chamadas: Chamada[] = [];
  const fn = vi.fn(async (input: unknown, init?: { headers?: Record<string, string>; body?: unknown }) => {
    const raw = String(init?.body ?? "");
    chamadas.push({
      url: String(input),
      headers: init?.headers ?? {},
      body: JSON.parse(raw) as Record<string, unknown>,
      raw,
    });
    return resposta();
  });
  setFetchResilienteParaTestes(fn as unknown as FetchResiliente);
  return { chamadas };
}

function respostaSse(corpo: string): Response {
  return new Response(corpo, { status: 200, headers: { "content-type": "text/event-stream" } });
}

afterEach(() => {
  setFetchResilienteParaTestes(null);
  vi.unstubAllEnvs();
});

/* ─── Prompt ──────────────────────────────────────────────────────────────── */

describe("buildCartaPrompt", () => {
  it("carrega as regras da carta, o guia de voz e a oferta", () => {
    const { system, user } = buildCartaPrompt(DOSSIE, OFERTA, "GUIA DE TESTE: escreve curto.");
    expect(system).toContain("GUIA DE TESTE: escreve curto.");
    expect(system).toContain("Sistemas Sob Medida: Criamos sistemas específicos");
    for (const regra of [
      "Primeira pessoa do singular",
      "pessoa ocupada escrevendo para outra pessoa ocupada",
      "UM motivo real",
      "Uma ideia por e-mail",
      "convite fácil de responder",
      "Até 4 toques, cada um com um papel",
      "t4: despedida curta, sem pressão",
      "quem escreve em uma frase que nasce da ideia",
      "t1 de 80 a 120 (passar de 130 reprova)",
      // Guia v4 (2026-12-11).
      "invente três ideias candidatas",
      'Use a estratégia "S4"',
      "NUNCA cite um caso de forma direta",
      "sem jargão",
      "começa com letra maiúscula",
      '"assuntosAlternativos": três assuntos de estilos diferentes, nesta ordem: pessoal, curioso, gatilho',
      '"ideias": as três ideias candidatas',
      '"numa tela só"',
      "dias úteis",
      "Texto puro",
      "Nunca use travessão",
      "Sem frases-carimbo",
      "Só afirme sobre a pessoa ou a empresa o que está nos fatos do dossiê",
      ".outbound/casos/casos.md podem ser citados sem nomear o cliente",
      '"estamos desenhando"',
      "proibido cliente, métrica, número ou resultado",
      '"semGancho" verdadeiro',
      "Este formato vale sobre qualquer outro que o guia de voz descreva",
    ]) {
      expect(system).toContain(regra);
    }
    expect(system).not.toMatch(/no máximo 90 palavras|80 palavras|única prova/);
    expect(system).toContain('"fatosUsados"');
    expect(user).toContain("<dossie>");
    expect(user).toContain('"id": "sobre"');
    expect(user).toContain('"fonte": "custom.summary"');
    expect(user).toContain('"primeiroNome": "Marina"');
  });

  it("o prompt nunca leva e-mail, telefone, URL de LinkedIn nem sobrenome do contato ou dos colegas", () => {
    const { system, user } = buildCartaPrompt(DOSSIE, [OFERTA], GUIA_VOZ_PADRAO);
    const tudo = `${system}\n${user}`;
    expect(tudo).not.toContain("@");
    expect(tudo).not.toContain("91234");
    expect(tudo).not.toMatch(/https?:|linkedin\.com/i);
    expect(tudo).not.toMatch(/Albuquerque|Pacheco/);
    expect(tudo).not.toContain("c-marina");
    expect(user).toContain('"colegas": [\n    "Rogério"\n  ]');
  });

  it("o próprio prompt não usa travessão", () => {
    const { system, user } = buildCartaPrompt(DOSSIE, OFERTA, GUIA_VOZ_PADRAO);
    expect(`${system}${user}`).not.toMatch(/[—–]/);
  });

  it("a parte fixa é idêntica entre leads do mesmo lote (cache de prompt); só o dossiê muda", () => {
    const outro = buildDossie(
      contato({ id: "c-otavio", nome: "Otávio", sobrenome: "Moura", cargo: "Controller" }),
      undefined,
      [],
    );
    const a = buildCartaPrompt(DOSSIE, OFERTA, GUIA_VOZ_PADRAO);
    const b = buildCartaPrompt(outro, OFERTA, GUIA_VOZ_PADRAO);
    expect(a.system).toBe(b.system);
    expect(a.user).not.toBe(b.user);
    expect(a.system).not.toContain("Marina");
  });

  it("com várias ofertas pede para escolher uma; colegas e correções entram só na parte variável", () => {
    const outra: OfertaCarta = {
      anchor: "agente-ia",
      titulo: "Agentes de IA",
      descricao: "Criamos agentes conectados aos sistemas da empresa.",
    };
    const { system, user } = buildCartaPrompt(DOSSIE, [OFERTA, outra], GUIA_VOZ_PADRAO, {
      evitar: { motivos: ["Abriu o terceiro armazém."], aberturas: ["li que voce abriu o terceiro armazem"] },
      correcoes: ["semelhança: abertura repetida em relação à carta do contato c-rogerio"],
    });
    expect(system).toContain("Escolha UMA destas ofertas");
    expect(system).toContain("Agentes de IA: Criamos agentes");
    expect(user).toContain("Motivos já usados:\n- Abriu o terceiro armazém.");
    expect(user).toContain("Aberturas já usadas:\n- li que voce abriu o terceiro armazem");
    expect(user).toContain("foi reprovada na revisão");
    expect(user).toContain("abertura repetida");
  });
});

describe("carregarGuiaDeVoz", () => {
  it("sem o arquivo usa o padrão embutido; com o arquivo, usa o arquivo", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "guia-voz-"));
    expect(await carregarGuiaDeVoz(dir)).toEqual({ texto: GUIA_VOZ_PADRAO, origem: "padrao" });
    mkdirSync(path.join(dir, "src", "content", "outbound"), { recursive: true });
    writeFileSync(
      path.join(dir, "src", "content", "outbound", "GUIA-VOZ-V2.md"),
      "# Guia v2\n\nEscreve curto.\n",
      "utf8",
    );
    expect(await carregarGuiaDeVoz(dir)).toEqual({
      texto: "# Guia v2\n\nEscreve curto.",
      origem: "arquivo",
      arquivo: path.join("src", "content", "outbound", "GUIA-VOZ-V2.md"),
    });
    // O v3 (PRD-PROSPECT §16) passa na frente do v2 assim que existe.
    writeFileSync(path.join(dir, "src", "content", "outbound", "GUIA-VOZ-V3.md"), "# Guia v3\n", "utf8");
    expect(await carregarGuiaDeVoz(dir)).toEqual({
      texto: "# Guia v3",
      origem: "arquivo",
      arquivo: "src/content/outbound/GUIA-VOZ-V3.md",
    });
  });
});

/* ─── Parsing ─────────────────────────────────────────────────────────────── */

describe("parseCartaResposta", () => {
  it("JSON no formato certo vira conteúdo de carta", () => {
    const c = parseCartaResposta(JSON.stringify(CONTEUDO));
    expect(c.toques.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(c.fatosUsados).toEqual(["sobre"]);
  });

  it("semGancho verdadeiro vira CartaSemGanchoError com o motivo da IA, não uma carta vazia", () => {
    const resposta = JSON.stringify({
      semGancho: true,
      estrategia: "",
      motivo: "O dossiê só traz cargo e setor.",
      fatosUsados: [],
      toques: [],
    });
    expect(() => parseCartaResposta(resposta)).toThrow(CartaSemGanchoError);
    expect(() => parseCartaResposta(resposta)).toThrow(/O dossiê só traz cargo e setor/);
    expect(parseCartaResposta(JSON.stringify({ semGancho: false, ...CONTEUDO })).estrategia).toBe("S1");
  });

  it("JSON inválido é erro, não carta", () => {
    expect(() => parseCartaResposta("Claro! Segue a carta:\n{ estrategia: S1")).toThrow(/não é JSON válido/);
    expect(() => parseCartaResposta("")).toThrow(/não é JSON válido/);
  });

  it("formato errado é erro: campo faltando, toque fora de ordem, t1 fora do dia 0, quatro toques", () => {
    expect(() => parseCartaResposta(JSON.stringify({ ...CONTEUDO, motivo: " " }))).toThrow(
      /fora do formato da carta \(motivo/,
    );
    const invertidos = { ...CONTEUDO, toques: [CONTEUDO.toques[1], CONTEUDO.toques[0]] };
    expect(() => parseCartaResposta(JSON.stringify(invertidos))).toThrow(/esperado "t1" nesta posição/);
    const atrasado = { ...CONTEUDO, toques: [{ ...CONTEUDO.toques[0], offsetDays: 2 }] };
    expect(() => parseCartaResposta(JSON.stringify(atrasado))).toThrow(/o t1 sai no dia 0/);
    const t = CONTEUDO.toques[0];
    const quatro = { ...CONTEUDO, toques: [t, { ...t, id: "t2" }, { ...t, id: "t3" }, { ...t, id: "t3" }] };
    expect(() => parseCartaResposta(JSON.stringify(quatro))).toThrow(/fora do formato/);
    expect(() => parseCartaResposta(JSON.stringify({ ...CONTEUDO, toques: [] }))).toThrow(/fora do formato/);
  });
});

describe("parseArquivoDeCartas", () => {
  const item = { contactId: "c-marina", ...CONTEUDO };

  it("lê o formato combinado e ignora notas e notaFinal do arquivo", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "piloto-2026-12-08",
      cartas: [{ ...item, notas: { fato: 10, humanidade: 10, semelhanca: 10, lint: [] }, notaFinal: 10 }],
    });
    expect(arquivo.lote).toBe("piloto-2026-12-08");
    expect(arquivo.model).toBe("sessao");
    expect(arquivo.rejeitadas).toEqual([]);
    expect(arquivo.cartas).toHaveLength(1);
    expect(arquivo.cartas[0]?.contactId).toBe("c-marina");
    expect(arquivo.cartas[0]?.conteudo).not.toHaveProperty("notas");
    expect(arquivo.cartas[0]?.conteudo).not.toHaveProperty("notaFinal");
    expect(arquivo.cartas[0]?.conteudo).not.toHaveProperty("contactId");
  });

  it("item malformado ou repetido vai para rejeitadas sem derrubar os outros", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "piloto",
      model: "claude-fable-5-2",
      cartas: [item, { ...item, contactId: "c-otavio", toques: [] }, item, "lixo", { ...item, estrategia: "S2" }],
    });
    expect(arquivo.model).toBe("claude-fable-5-2");
    // o mesmo lead pode vir em várias estratégias (piloto); lead E estratégia repetidos, não
    expect(arquivo.cartas.map((c) => [c.contactId, c.conteudo.estrategia])).toEqual([
      ["c-marina", "S1"],
      ["c-marina", "S2"],
    ]);
    expect(arquivo.rejeitadas.map((r) => [r.indice, r.contactId])).toEqual([
      [1, "c-otavio"],
      [2, "c-marina"],
      [3, undefined],
    ]);
    expect(arquivo.rejeitadas[1]?.erro).toMatch(/repetido/);
  });

  it("arquivo sem lote ou sem cartas é erro com o formato esperado", () => {
    expect(() => parseArquivoDeCartas({ cartas: [item] })).toThrow(/Arquivo de cartas fora do formato/);
    expect(() => parseArquivoDeCartas({ lote: "piloto", cartas: [] })).toThrow(/"cartas"/);
    expect(() => parseArquivoDeCartas([item])).toThrow(/Arquivo de cartas fora do formato/);
  });
});

/* ─── gerarCarta ──────────────────────────────────────────────────────────── */

describe("gerarCarta", () => {
  const OPTS = { lote: "piloto-teste", oferta: OFERTA, now: new Date("2026-12-08T12:00:00Z") };

  it("sem OUTBOUND_ANTHROPIC_API_KEY: erro claro e nenhuma chamada, mesmo com chave da OpenAI presente", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "");
    vi.stubEnv("OUTBOUND_OPENAI_API_KEY", "sk-openai-teste");
    const { chamadas } = stubFetch(() => respostaSse(streamDaCarta(JSON.stringify(CONTEUDO))));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/defina OUTBOUND_ANTHROPIC_API_KEY/);
    expect(chamadas).toHaveLength(0);
  });

  it("dossiê fraco não gera carta nem chama a API", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    const { chamadas } = stubFetch(() => respostaSse(streamDaCarta(JSON.stringify(CONTEUDO))));
    const fraco = buildDossie(contato({ custom: { headline: "Gerente de logística" } }), undefined, []);
    await expect(gerarCarta(fraco, OPTS)).rejects.toThrow(/sem gancho/);
    expect(chamadas).toHaveLength(0);
  });

  it("monta a carta em draft a partir do stream e chama a API com os parâmetros do Fable 5.2", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    const { chamadas } = stubFetch(() => respostaSse(streamDaCarta(JSON.stringify(CONTEUDO))));
    const letter = await gerarCarta(DOSSIE, OPTS);

    expect(letter).toMatchObject({
      lote: "piloto-teste",
      contactId: "c-marina",
      estrategia: "S1",
      fatosUsados: ["sobre"],
      status: "draft",
      model: "claude-fable-5-2",
      dossieHash: DOSSIE.hash,
      createdAt: "2026-12-08T12:00:00.000Z",
    });
    expect(letter.toques.map((t) => t.id)).toEqual(["t1", "t2"]);
    expect(letter.toques[0]?.corpo).toBe(CORPO_T1);
    expect(letter.notas).toBeUndefined();
    expect(letter.id).toMatch(/^[0-9a-f-]{36}$/);

    expect(chamadas).toHaveLength(1);
    const { url, headers, body, raw } = chamadas[0] as Chamada;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    expect(headers["x-api-key"]).toBe("sk-ant-teste");
    expect(headers["anthropic-version"]).toBe("2026-10-21");
    expect(headers["anthropic-beta"]).toBeUndefined();
    expect(body.model).toBe("claude-fable-5-2");
    expect(body.stream).toBe(true);
    expect(body.thinking).toEqual({ type: "adaptive", display: "summarized" });
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("fallbacks");
    const outputConfig = body.output_config as {
      effort: string;
      format: { type: string; schema: { additionalProperties: boolean; required: string[] } };
    };
    expect(outputConfig.effort).toBe("high");
    expect(outputConfig.format.type).toBe("json_schema");
    expect(outputConfig.format.schema.additionalProperties).toBe(false);
    expect(outputConfig.format.schema.required).toEqual([
      "semGancho",
      "estrategia",
      "motivo",
      "fatosUsados",
      "toques",
      "linkedin",
      "ideias",
      "assuntosAlternativos",
    ]);
    expect((body.system as Array<{ cache_control?: unknown }>)[0]?.cache_control).toEqual({ type: "ephemeral" });
    expect((body.messages as Array<{ role: string }>).map((m) => m.role)).toEqual(["user"]);
    // o corpo inteiro da requisição sai sem PII
    expect(raw).not.toContain("@");
    expect(raw).not.toContain("91234");
    expect(raw).not.toMatch(/Albuquerque|Pacheco|linkedin\.com/);
  });

  it("fallback só entra quando pedido, e o modelo que escreveu fica gravado", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    const stream = sse([
      { type: "message_start", message: { model: CARTA_MODEL } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: '{"estrategia":"parcial' } },
      {
        type: "content_block_start",
        index: 1,
        content_block: { type: "fallback", from: { model: CARTA_MODEL }, to: { model: "claude-opus-4-8" } },
      },
      { type: "content_block_start", index: 2, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 2, delta: { type: "text_delta", text: JSON.stringify(CONTEUDO) } },
      { type: "message_delta", delta: { stop_reason: "end_turn" } },
      { type: "message_stop" },
    ]);
    const { chamadas } = stubFetch(() => respostaSse(stream));
    const letter = await gerarCarta(DOSSIE, { ...OPTS, fallback: true });
    expect(letter.model).toBe("claude-opus-4-8");
    expect(letter.estrategia).toBe("S1");
    expect(chamadas[0]?.headers["anthropic-beta"]).toBe("server-side-fallback-2026-07-01");
    expect(chamadas[0]?.body.fallbacks).toBe("default");
  });

  it("fatosUsados citados pelo campo de origem são gravados como ids do dossiê", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    const resposta = { semGancho: false, ...CONTEUDO, fatosUsados: ["summary", "empresa.descricao", "case do galpão"] };
    stubFetch(() => respostaSse(streamDaCarta(JSON.stringify(resposta))));
    const letter = await gerarCarta(DOSSIE, OPTS);
    expect(letter.fatosUsados).toEqual(["sobre", "empresa-descricao", "case do galpão"]);
  });

  it("quando a IA responde sem gancho, não há carta e o erro é o de sem gancho", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    const resposta = {
      semGancho: true,
      estrategia: "",
      motivo: "Nada liga o perfil a uma oferta.",
      fatosUsados: [],
      toques: [],
    };
    stubFetch(() => respostaSse(streamDaCarta(JSON.stringify(resposta))));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toBeInstanceOf(CartaSemGanchoError);
  });

  it("resposta que não é JSON válido é erro, não carta", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    stubFetch(() => respostaSse(streamDaCarta("Aqui vai a carta: Oi Marina...")));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/não é JSON válido/);
  });

  it("recusa, corte por limite de tokens e stream interrompido são erro", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    stubFetch(() =>
      respostaSse(streamDaCarta("", "refusal", { stop_details: { type: "refusal", category: "cyber" } })),
    );
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/recusou escrever esta carta \(categoria: cyber\)/);

    stubFetch(() => respostaSse(streamDaCarta(JSON.stringify(CONTEUDO).slice(0, 80), "max_tokens")));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/cortada no limite de tokens/);

    const semFim = sse([
      { type: "message_start", message: { model: CARTA_MODEL } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: '{"estrategia":"S1"' } },
    ]);
    stubFetch(() => respostaSse(semFim));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/interrompida no meio/);
  });

  it("erros da API viram mensagem acionável em pt-BR", async () => {
    vi.stubEnv("OUTBOUND_ANTHROPIC_API_KEY", "sk-ant-teste");
    const erro = (status: number, type: string) =>
      new Response(JSON.stringify({ type: "error", error: { type, message: "detalhe" } }), { status });

    stubFetch(() => erro(401, "authentication_error"));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/Chave da Anthropic inválida/);
    stubFetch(() => erro(404, "not_found_error"));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/não tem acesso ao modelo claude-fable-5-2/);
    stubFetch(() => erro(429, "rate_limit_error"));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/Limite de uso/);
    stubFetch(() => erro(529, "overloaded_error"));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/instável/);
    stubFetch(() => erro(400, "invalid_request_error"));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/HTTP 400: detalhe/);

    stubFetch(() => respostaSse(sse([{ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }])));
    await expect(gerarCarta(DOSSIE, OPTS)).rejects.toThrow(/instável/);
  });
});

/* ─── Núcleo da CLI ───────────────────────────────────────────────────────── */

function letter(over: Partial<Letter> = {}): Letter {
  return montarLetter(parseCartaResposta(JSON.stringify(CONTEUDO)), {
    lote: "piloto-teste",
    contactId: "c-marina",
    dossieHash: DOSSIE.hash,
    model: "sessao",
    now: new Date("2026-12-08T12:00:00Z"),
    id: "l-marina",
    ...over,
  });
}

describe("selecionarCandidatos", () => {
  const rogerio = contato({
    id: "c-rogerio",
    nome: "Rogério",
    sobrenome: "Pacheco",
    email: "rogerio@aurora-exemplo.com.br",
  });
  const semPerfil = contato({
    id: "c-vago",
    nome: "Vago",
    custom: { headline: "Analista" },
    email: "vago@aurora-exemplo.com.br",
  });
  const excluido = contato({ id: "c-fora", nome: "Fora", status: "excluded", email: "fora@aurora-exemplo.com.br" });
  const inscrito = contato({ id: "c-inscrito", nome: "Inscrito", email: "inscrito@aurora-exemplo.com.br" });
  const outroSegmento = contato({
    id: "c-obra",
    nome: "Obra",
    empresa: "Construtora Mirante",
    industria: "construção",
    email: "obra@mirante-exemplo.com.br",
    custom: { ...contato().custom, segmento: "construtora-obras" },
  });
  const contacts = [contato(), rogerio, semPerfil, excluido, inscrito, outroSegmento];
  const enrollments: Enrollment[] = [
    {
      id: "en1",
      contactId: "c-inscrito",
      campaignSlug: "x",
      status: "finished",
      nextStep: 4,
      createdAt: "2026-09-01T12:00:00Z",
    },
  ];
  const base = { contacts, companies: [EMPRESA], enrollments, letters: [] as Letter[], lote: "piloto-teste" };

  it("entram ativos nunca inscritos com gancho; sem gancho vai para a fila própria", () => {
    const s = selecionarCandidatos(base);
    expect(s.entram.map((c) => c.contact.id)).toEqual(["c-marina", "c-rogerio", "c-obra"]);
    expect(s.semGancho.map((c) => c.contact.id)).toEqual(["c-vago"]);
    expect(s.entram[0]?.dossie.colegas).toEqual(["Rogério", "Vago", "Inscrito"]);
    expect(s.entram[0]?.dossie.fatos.some((f) => f.id === "empresa-descricao")).toBe(true);
  });

  it("--segmento e --limite recortam a lista", () => {
    expect(selecionarCandidatos({ ...base, segmento: "Construtora Obras" }).entram.map((c) => c.contact.id)).toEqual([
      "c-obra",
    ]);
    expect(selecionarCandidatos({ ...base, segmento: "logistica" }).entram.map((c) => c.contact.id)).toEqual([
      "c-marina",
      "c-rogerio",
    ]);
    const limitado = selecionarCandidatos({ ...base, limite: 1 });
    expect(limitado.entram.map((c) => c.contact.id)).toEqual(["c-marina"]);
    expect(limitado.alemDoLimite).toBe(2);
  });

  it("quem já tem carta no lote, ou carta aprovada em outro, não entra de novo", () => {
    const letters = [letter(), letter({ id: "l-r", contactId: "c-rogerio", lote: "outro-lote" })];
    letters[1] = { ...(letters[1] as Letter), status: "aprovada" };
    const s = selecionarCandidatos({ ...base, letters });
    expect(s.entram.map((c) => c.contact.id)).toEqual(["c-obra"]);
    expect(s.jaComCarta).toBe(2);
  });
});

describe("mesclarLetters e revisarCartas", () => {
  it("uma carta por lead por lote: reimportar substitui no lugar e mantém o id", () => {
    const antiga = letter();
    const nova = { ...letter({ id: "l-nova" }), motivo: "Outro motivo." };
    const m = mesclarLetters([antiga], [nova, letter({ id: "l-x", contactId: "c-rogerio" })]);
    expect(m.rows.map((l) => [l.id, l.contactId])).toEqual([
      ["l-marina", "c-marina"],
      ["l-x", "c-rogerio"],
    ]);
    expect(m.rows[0]?.motivo).toBe("Outro motivo.");
    expect([m.novas, m.substituidas, m.preservadas.length]).toEqual([1, 1, 0]);
  });

  it("na importação a chave inclui a estratégia: versões do mesmo lead convivem no lote", () => {
    const s1 = letter();
    const s2 = { ...letter({ id: "l-s2" }), estrategia: "S2" };
    const s2Nova = { ...letter({ id: "l-s2-nova" }), estrategia: "S2", motivo: "Outro motivo." };
    const m = mesclarLetters([s1], [s2, s2Nova], "estrategia");
    expect(m.rows.map((l) => [l.id, l.estrategia, l.motivo])).toEqual([
      ["l-marina", "S1", "Centralizou o recebimento de três armazéns."],
      ["l-s2", "S2", "Outro motivo."],
    ]);
    expect([m.novas, m.substituidas]).toEqual([1, 1]);
    // na geração (chave "contato") a carta nova substitui a do lead, qualquer que seja a estratégia
    expect(mesclarLetters([s1], [s2]).rows.map((l) => [l.id, l.estrategia])).toEqual([["l-marina", "S2"]]);
  });

  it("caso real pelo núcleo da CLI: a mesma abertura entre colegas reprova as duas; entre empresas diferentes, não", () => {
    const abertura = "li que você centralizou o recebimento dos três armazéns e isso me chamou a atenção.";
    const cartaDe = (id: string, contactId: string, nome: string, resto: string): Letter => ({
      ...letter({ id, contactId }),
      toques: [
        {
          id: "t1",
          offsetDays: 0,
          assunto: "recebimento nos três armazéns",
          corpo: `Oi ${nome},\n\n${abertura}\n\n${resto}\n\nAbraço`,
        },
      ],
    });
    const marina = cartaDe(
      "l-m",
      "c-marina",
      "Marina",
      "A conferência ainda depende de planilha passando de mão em mão? Consegue quinta às 10h para eu te mostrar o que faço?",
    );
    const rogerio = cartaDe(
      "l-r",
      "c-rogerio",
      "Rogério",
      "Queria entender quem responde quando um cliente pede posição de carga. Me diz um horário na terça e eu te ligo.",
    );
    const lote = [marina, rogerio];
    const colega = contato({ id: "c-rogerio", nome: "Rogério", sobrenome: "Pacheco" });

    const mesmaEmpresa = new Map([
      ["c-marina", DOSSIE],
      ["c-rogerio", buildDossie(colega, EMPRESA, [])],
    ]);
    const r1 = revisarCartas(lote, lote, mesmaEmpresa);
    expect(r1.map((x) => x.letter.status)).toEqual(["reprovada", "reprovada"]);
    expect(r1[0]?.revisao?.motivos).toEqual(["semelhança: abertura repetida em relação à carta do contato c-rogerio"]);
    expect(r1[1]?.revisao?.motivos).toEqual(["semelhança: abertura repetida em relação à carta do contato c-marina"]);

    const outraEmpresa = new Map([
      ["c-marina", DOSSIE],
      ["c-rogerio", buildDossie({ ...colega, empresa: "Construtora Mirante" }, undefined, [])],
    ]);
    const r2 = revisarCartas(lote, lote, outraEmpresa);
    expect(r2.map((x) => x.letter.status)).toEqual(["draft", "draft"]);
  });

  it("carta aprovada ou enviada não é sobrescrita", () => {
    const aprovada: Letter = { ...letter(), status: "aprovada" };
    const m = mesclarLetters([aprovada], [{ ...letter({ id: "l-nova" }), motivo: "Outro motivo." }]);
    expect(m.rows).toEqual([aprovada]);
    expect(m.preservadas).toHaveLength(1);
  });

  it("revisa o lote dos dois lados, não mexe em aprovada e reprova carta de contato que sumiu da base", () => {
    const marina = letter();
    const copia = letter({ id: "l-rogerio", contactId: "c-rogerio" });
    const aprovada: Letter = { ...letter({ id: "l-ok", contactId: "c-ok" }), status: "aprovada" };
    const orfa = letter({ id: "l-orfa", contactId: "c-sumiu" });
    const dossieRogerio = buildDossie(contato({ id: "c-rogerio", nome: "Rogério", sobrenome: "Pacheco" }), EMPRESA, []);
    const dossies = new Map([
      ["c-marina", DOSSIE],
      ["c-rogerio", dossieRogerio],
    ]);
    const lote = [marina, copia, aprovada, orfa];
    const r = revisarCartas(lote, lote, dossies);
    expect(r.map((x) => x.letter.status)).toEqual(["reprovada", "reprovada", "aprovada", "reprovada"]);
    expect(r[0]?.revisao?.motivos.some((m) => m.startsWith("semelhança:"))).toBe(true);
    expect(r[2]?.revisao).toBeUndefined();
    expect(r[3]?.semDossie).toBe(true);
    expect(r[3]?.letter.notaFinal).toBe(0);

    const sozinha = revisarCartas([marina], [marina], dossies);
    expect(sozinha[0]?.letter.status).toBe("draft");
    // Sem gancho com fonte e data a nota desce (PRD-PROSPECT §15), mas a carta passa.
    expect(sozinha[0]?.letter.notaFinal).toBeGreaterThanOrEqual(8);
  });
});

describe("escreverComUmaReescrita (PRD §6.4)", () => {
  const boa = letter();
  const ruim: Letter = { ...letter({ id: "l-ruim" }), fatosUsados: ["premio-2025"] };
  const avaliar = (l: Letter) => revisar(l, DOSSIE, []);

  it("carta aprovada de primeira não é reescrita", async () => {
    const escrever = vi.fn(async () => boa);
    const r = await escreverComUmaReescrita(escrever, avaliar);
    expect(escrever).toHaveBeenCalledTimes(1);
    expect([r.letter.id, r.revisao.aprovado, r.reescrita]).toEqual(["l-marina", true, false]);
  });

  it("reprovada é reescrita uma vez, levando os motivos do revisor", async () => {
    const escrever = vi.fn(async (correcoes?: string[]) => (correcoes ? boa : ruim));
    const r = await escreverComUmaReescrita(escrever, avaliar);
    expect(escrever).toHaveBeenCalledTimes(2);
    expect(escrever.mock.calls[1]?.[0]).toEqual([
      'fato: fato "premio-2025" não existe no dossiê',
      "fato: a carta não cita nenhum fato do dossiê",
    ]);
    expect([r.letter.id, r.revisao.aprovado, r.reescrita]).toEqual(["l-marina", true, true]);
  });

  it("reprovou de novo: para na segunda e devolve a carta reprovada para o Luigi ver", async () => {
    const escrever = vi.fn(async () => ruim);
    const r = await escreverComUmaReescrita(escrever, avaliar);
    expect(escrever).toHaveBeenCalledTimes(2);
    expect(r.revisao.aprovado).toBe(false);
    expect(r.reescrita).toBe(true);
  });
});

describe("sequência de 4 toques (PRD-PROSPECT §16)", () => {
  const t = (id: string, offsetDays: number) => ({ id, offsetDays, assunto: "a", corpo: `corpo do ${id}` });

  it("aceita t1 a t4 em ordem com a cadência padrão, e a carta antiga de 3 toques continua válida", () => {
    const quatro = parseCartaResposta(
      JSON.stringify({ ...CONTEUDO, toques: [t("t1", 0), t("t2", 3), t("t3", 5), t("t4", 7)] }),
    );
    expect(quatro.toques.map((x) => [x.id, x.offsetDays])).toEqual([
      ["t1", 0],
      ["t2", 3],
      ["t3", 5],
      ["t4", 7],
    ]);
    const tres = parseCartaResposta(JSON.stringify({ ...CONTEUDO, toques: [t("t1", 0), t("t2", 4), t("t3", 7)] }));
    expect(tres.toques).toHaveLength(3);
  });

  it("recusa 5 toques e t4 fora de ordem", () => {
    expect(() =>
      parseCartaResposta(
        JSON.stringify({ ...CONTEUDO, toques: [t("t1", 0), t("t2", 3), t("t3", 5), t("t4", 7), t("t4", 7)] }),
      ),
    ).toThrow(/no máximo 4 toques/);
    expect(() => parseCartaResposta(JSON.stringify({ ...CONTEUDO, toques: [t("t1", 0), t("t4", 3)] }))).toThrow(
      /esperado "t2"/,
    );
  });
});
