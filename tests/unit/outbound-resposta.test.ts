// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { planejarEnvioDeCartas } from "../../src/lib/outbound/cartas-envio";
import { MailChannelError, type MailChannel, type MailMessage } from "../../src/lib/outbound/mailbox";
import {
  aplicarClassificacao,
  bloqueioDaResposta,
  dataDeRetomada,
  filaDeRespostas,
  mensagemDaResposta,
  rascunhoDeResposta,
  reacaoARecusa,
  semEnderecos,
  sugerirClasse,
  validarCorpo,
  type EstadoDaTrava,
} from "../../src/lib/outbound/resposta-core";
import {
  classificarResposta,
  enviarResposta,
  marcarReuniao,
  marcarTratada,
  travaDoEnvLocal,
  type DepsDoEnvioDaResposta,
} from "../../src/lib/outbound/resposta";
import { openStore, type OutboundStore } from "../../src/lib/outbound/store";
import type { Contact, InboxItem, Letter, SendRecord } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */
const FUSO = "-03:00";
const REMETENTE = { nome: "Remetente Exemplo", endereco: "remetente@remetente-exemplo.com.br" };
/** Terça-feira 15/12/2026, 10:00 em São Paulo. */
const AGORA = new Date("2026-12-15T13:00:00Z");
const LINK = "https://agenda.exemplo.invalid/luigi";

function contato(over: Partial<Contact> = {}): Contact {
  return {
    id: "c1",
    email: "pessoa@empresa-exemplo.com.br",
    nome: "joana",
    empresa: "Empresa Exemplo",
    custom: {},
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-01T12:00:00Z",
    ...over,
  };
}

function envio(over: Partial<SendRecord> = {}): SendRecord {
  return {
    id: "s1",
    enrollmentId: "carta:L1",
    contactId: "c1",
    campaignSlug: "cartas:lote-teste",
    stepId: "t1",
    idempotencyKey: "carta/L1/t1",
    scheduledAt: "2026-12-10T12:00:00Z",
    sentAt: "2026-12-10T12:00:00Z",
    status: "sent",
    canal: "mailbox",
    letterId: "L1",
    messageId: "<t1@remetente-exemplo.com.br>",
    ...over,
  };
}

function resposta(over: Partial<InboxItem> = {}): InboxItem {
  return {
    id: "i1",
    contactId: "c1",
    letterId: "L1",
    sendId: "s1",
    recebidaEm: "2026-12-15T12:40:00Z",
    assunto: "Re: conferência no recebimento",
    texto: "Oi Luigi, faz sentido sim. Podemos conversar semana que vem?",
    messageId: "<lead-1@empresa-exemplo.com.br>",
    tipo: "resposta",
    revisar: false,
    registradaEm: "2026-12-15T12:40:05Z",
    ...over,
  };
}

const carta: Letter = {
  id: "L1",
  lote: "lote-teste",
  contactId: "c1",
  estrategia: "S3",
  motivo: "motivo inventado",
  fatosUsados: ["f1"],
  toques: [{ id: "t1", offsetDays: 0, assunto: "conferência no recebimento", corpo: "Texto inventado." }],
  status: "enviada",
  model: "sessao",
  dossieHash: "hash",
  createdAt: "2026-12-08T12:00:00Z",
};

function trava(over: Partial<EstadoDaTrava> = {}): EstadoDaTrava {
  return {
    sends: [envio()],
    contato: contato(),
    suprimidos: new Set(),
    inbox: [resposta({ classificacao: "interested" })],
    state: { armed: true },
    travaAtiva: true,
    agora: AGORA,
    ...over,
  };
}

/* ─── Sugestão ─────────────────────────────────────────────────────────────── */

describe("sugerirClasse: sugere, nunca decide", () => {
  const sugere = (texto: string, over: Partial<InboxItem> = {}) => sugerirClasse(resposta({ texto, ...over }));

  it("interesse com o trecho do texto da pessoa (com acento) no motivo", () => {
    const s = sugere("Quanto custa? Me interessa.");
    expect(s.classe).toBe("interested");
    expect(s.segura).toBe(true);
    expect(s.motivo).toContain('"Me interessa"');
  });

  it("negação vem antes do interesse", () => {
    expect(sugere("Não tenho interesse, obrigado.").classe).toBe("negative");
    expect(sugere("Já usamos outro sistema para isso.").classe).toBe("negative");
  });

  it("indicação vem antes do interesse e aponta a dúvida", () => {
    const s = sugere("Fale com a Ana do financeiro, ela cuida disso. Pode ser interessante.");
    expect(s.classe).toBe("referral");
  });

  it("agora não", () => {
    expect(sugere("Agora não, me procure em março.").classe).toBe("not_now");
    expect(sugere("Gostei, mas só no ano que vem.").classe).toBe("not_now");
  });

  it("sinais misturados marcam segura: false", () => {
    const s = sugere("Agora não dá, mas tenho interesse para o próximo ano.");
    expect(s.classe).toBe("not_now");
    expect(s.segura).toBe(false);
    expect(s.motivo).toContain("interessado");
  });

  it("sem sinal: other; item a revisar nunca vira interesse", () => {
    expect(sugere("Recebi.").classe).toBe("other");
    const r = sugere("Tenho interesse, mas me tirem da lista depois", { revisar: true });
    expect(r.classe).toBe("negative");
    expect(r.segura).toBe(false);
  });

  it("o motivo cita o texto com acento original", () => {
    expect(sugere("Não é o momento agora.").motivo).toContain("Não é o momento");
  });
});

/* ─── Rascunho ─────────────────────────────────────────────────────────────── */

describe("rascunhoDeResposta: voz do Luigi, determinístico", () => {
  const base = { primeiroNome: "Joana", linkDaAgenda: LINK };

  it("três variações de interesse, todas com Fala, agenda e a alternativa de dois horários", () => {
    const variacoes = [
      ["Pode me mostrar uma demonstração?", "interesse-demonstracao"],
      ["Quanto custa?", "interesse-preco"],
      ["Faz sentido, vamos conversar", "interesse-conversa"],
    ] as const;
    for (const [texto, variacao] of variacoes) {
      const r = rascunhoDeResposta({ ...base, classe: "interested", texto });
      expect(r?.variacao).toBe(variacao);
      expect(r?.corpo.startsWith("Fala Joana, tudo bem?")).toBe(true);
      expect(r?.corpo).toContain(LINK);
      expect(r?.corpo).toContain("dois horários");
      expect(r?.corpo).not.toContain("—");
    }
  });

  it("sem link de agenda, pede dois horários", () => {
    const r = rascunhoDeResposta({ classe: "interested", texto: "topo", primeiroNome: "Joana", linkDaAgenda: null });
    expect(r?.corpo).not.toContain("http");
    expect(r?.corpo).toContain("dois horários");
  });

  it("indicação e agora não; negativa não tem rascunho", () => {
    expect(rascunhoDeResposta({ ...base, classe: "referral", texto: "" })?.corpo).toContain("indicação");
    const n = rascunhoDeResposta({ ...base, classe: "not_now", texto: "", retomarEm: "2027-03-01" });
    expect(n?.corpo).toContain("em março");
    expect(rascunhoDeResposta({ ...base, classe: "negative", texto: "" })).toBeNull();
  });

  it("validarCorpo recusa vazio e travessão", () => {
    expect(() => validarCorpo("  ")).toThrow(/vazia/);
    expect(() => validarCorpo("Oi — tudo bem")).toThrow(/travessão/);
  });

  it("semEnderecos tira e-mail do texto mostrado", () => {
    expect(semEnderecos("me escreve em outra@exemplo.com.br")).toBe("me escreve em [e-mail]");
  });
});

describe("dataDeRetomada", () => {
  it("mês citado (o próximo a acontecer), em dia útil", () => {
    expect(dataDeRetomada("me procure em março", AGORA, FUSO)).toBe("2027-03-01");
    // 01/02/2027 é segunda-feira.
    expect(dataDeRetomada("só no ano que vem", AGORA, FUSO)).toBe("2027-02-01");
  });
  it("mês que vem e o padrão de 60 dias", () => {
    // 01/01/2027 é feriado: vai para o dia útil seguinte.
    expect(dataDeRetomada("mês que vem", AGORA, FUSO)).toBe("2027-01-04");
    expect(dataDeRetomada("agora não", AGORA, FUSO)).toBe("2027-02-15");
  });
});

/* ─── Fila ─────────────────────────────────────────────────────────────────── */

describe("filaDeRespostas", () => {
  it("interessado no topo; encerradas fora", () => {
    const fila = filaDeRespostas(
      [
        resposta({ id: "a", texto: "Recebi.", recebidaEm: "2026-12-15T10:00:00Z" }),
        resposta({ id: "b", texto: "Quanto custa?", recebidaEm: "2026-12-15T12:00:00Z" }),
        resposta({ id: "c", classificacao: "negative" }),
        resposta({ id: "d", tipo: "descadastro" }),
      ],
      [],
      AGORA,
    );
    expect(fila.map((f) => f.item.id)).toEqual(["b", "a"]);
    expect(fila[0]?.quente).toBe(true);
    expect(fila[0]?.minutosDesdeAChegada).toBe(60);
  });

  it("depois de enviada, interessado espera a reunião; reunião marcada encerra", () => {
    const item = resposta({ classificacao: "interested", tratamento: { como: "enviada", em: "x", por: "luigi" } });
    expect(filaDeRespostas([item], [], AGORA)[0]?.estado).toBe("aguardando-reuniao");
    const deal = {
      id: "d1",
      contactId: "c1",
      stage: "reuniao_marcada" as const,
      stageHistory: [],
      stageChangedAt: "x",
      stageChangedBy: "x",
      createdAt: "x",
    };
    expect(filaDeRespostas([item], [deal], AGORA)).toHaveLength(0);
  });
});

/* ─── Classificação ────────────────────────────────────────────────────────── */

describe("aplicarClassificacao", () => {
  const colecoes = () => ({
    inbox: [resposta()],
    replies: [],
    deals: [],
    tasks: [],
    contacts: [contato()],
    sends: [envio()],
  });

  it("interessado: Reply ligado ao item, negócio em respondeu e tarefa de follow-up", () => {
    const r = aplicarClassificacao(colecoes(), {
      inboxId: "i1",
      classe: "interested",
      por: "luigi",
      agora: AGORA,
      utcOffset: FUSO,
    });
    expect(r.reply).toMatchObject({ inboxId: "i1", classification: "interested", campaignSlug: "cartas:lote-teste" });
    expect(r.deals[0]?.stage).toBe("respondeu");
    expect(r.tarefas.map((t) => t.titulo)).toEqual(["Responder e propor reunião"]);
    expect(r.item.classificadaPor).toBe("luigi");

    // Reclassificar atualiza o MESMO Reply.
    const de_novo = aplicarClassificacao(
      { ...colecoes(), inbox: r.inbox, replies: r.replies, deals: r.deals, tasks: r.tasks },
      { inboxId: "i1", classe: "not_now", por: "tay", agora: AGORA, utcOffset: FUSO },
    );
    expect(de_novo.replies).toHaveLength(1);
    expect(de_novo.replies[0]?.classification).toBe("not_now");
    expect(de_novo.item.retomarEm).toBeDefined();
  });

  it("not_now cria a tarefa de retomada no dia combinado; ooo não mexe no negócio", () => {
    const base = colecoes();
    base.inbox = [resposta({ texto: "Agora não, me procure em março." })];
    const r = aplicarClassificacao(base, {
      inboxId: "i1",
      classe: "not_now",
      por: "luigi",
      agora: AGORA,
      utcOffset: FUSO,
    });
    expect(r.tarefas[0]?.dueDate).toBe("2027-03-01");
    const o = aplicarClassificacao(colecoes(), {
      inboxId: "i1",
      classe: "ooo",
      por: "luigi",
      agora: AGORA,
      utcOffset: FUSO,
    });
    expect(o.deals).toHaveLength(0);
  });

  it("recusa descadastro e classe inválida", () => {
    const base = colecoes();
    base.inbox = [resposta({ tipo: "descadastro" })];
    expect(() =>
      aplicarClassificacao(base, { inboxId: "i1", classe: "interested", por: "x", agora: AGORA, utcOffset: FUSO }),
    ).toThrow(/descadastro/);
  });
});

/* ─── Mensagem ─────────────────────────────────────────────────────────────── */

describe("mensagemDaResposta: mesma conversa", () => {
  it("In-Reply-To na mensagem do lead, References com o nosso toque e a dele, assunto sem Re dobrado", () => {
    const msg = mensagemDaResposta({
      item: resposta(),
      contato: contato(),
      sends: [
        envio(),
        envio({ id: "s2", stepId: "t2", messageId: "<t2@remetente-exemplo.com.br>", sentAt: "2026-12-12T12:00:00Z" }),
      ],
      letters: [carta],
      corpo: "Fala Joana, tudo bem?",
      messageId: "<nova@remetente-exemplo.com.br>",
    });
    expect(msg.subject).toBe("Re: conferência no recebimento");
    expect(msg.inReplyTo).toBe("<lead-1@empresa-exemplo.com.br>");
    expect(msg.references).toEqual([
      "<t1@remetente-exemplo.com.br>",
      "<t2@remetente-exemplo.com.br>",
      "<lead-1@empresa-exemplo.com.br>",
    ]);
  });

  it("o Message-ID do lead vai nos cabeçalhos COMO VEIO (maiúsculas), e RES: do Outlook não vira Re: RES:", () => {
    const msg = mensagemDaResposta({
      item: resposta({
        messageId: "<bn8pr01mb0004@empresa-exemplo.com.br>",
        messageIdOriginal: "<BN8PR01MB0004@Empresa-Exemplo.com.br>",
        assunto: "RES: conferência no recebimento",
      }),
      contato: contato(),
      sends: [envio()],
      letters: [carta],
      corpo: "Fala Joana, tudo bem?",
      messageId: "<nova@remetente-exemplo.com.br>",
    });
    expect(msg.inReplyTo).toBe("<BN8PR01MB0004@Empresa-Exemplo.com.br>");
    expect(msg.references).toEqual(["<t1@remetente-exemplo.com.br>", "<BN8PR01MB0004@Empresa-Exemplo.com.br>"]);
    expect(msg.subject).toBe("Re: conferência no recebimento");
  });

  it("chave de reserva do vigia (sem Message-ID) não vai em cabeçalho", () => {
    const msg = mensagemDaResposta({
      item: resposta({ messageId: "<sem-id-abc@caixa.local>" }),
      contato: contato(),
      sends: [envio()],
      letters: [carta],
      corpo: "Oi",
      messageId: "<nova@remetente-exemplo.com.br>",
    });
    expect(msg.inReplyTo).toBe("<t1@remetente-exemplo.com.br>");
    expect(msg.references).toEqual(["<t1@remetente-exemplo.com.br>"]);
  });
});

/* ─── Travas ───────────────────────────────────────────────────────────────── */

describe("bloqueioDaResposta: as mesmas travas das cartas", () => {
  const item = resposta({ classificacao: "interested" });
  it("passa com tudo em ordem", () => {
    expect(bloqueioDaResposta(item, trava())).toBeUndefined();
  });
  it.each([
    ["desarmada", { state: { armed: false } }, /desarmada/],
    ["breaker", { state: { armed: true, breakerTrippedAt: "2026-12-14T10:00:00Z" } }, /breaker/],
    ["caixa parada", { state: { armed: true, caixaPausadaAte: "2026-12-16T03:00:00.000Z" } }, /parada/],
    ["trava desligada", { travaAtiva: false }, /OUTBOUND_CARTAS_ATIVO/],
    ["qualquer pending", { sends: [envio(), envio({ id: "x", status: "pending", contactId: "outro" })] }, /pending/],
    [
      "descadastro na caixa",
      { inbox: [resposta({ classificacao: "interested" }), resposta({ id: "i9", tipo: "descadastro" })] },
      /descadastro/,
    ],
    ["supressão", { suprimidos: new Set(["pessoa@empresa-exemplo.com.br"]) }, /supressão/],
    ["contato suprimido", { contato: contato({ status: "suppressed" }) }, /supressão/],
  ] as const)("%s bloqueia", (_nome, over, erro) => {
    expect(bloqueioDaResposta(item, trava(over as Partial<EstadoDaTrava>))).toMatch(erro);
  });
  it("sem classe ou negativa não sai", () => {
    expect(bloqueioDaResposta(resposta(), trava())).toMatch(/classe/);
    expect(bloqueioDaResposta(resposta({ classificacao: "negative" }), trava())).toMatch(/nada a enviar/);
  });
});

describe("reacaoARecusa", () => {
  const erro = (codigo: string) => new MailChannelError("rejeitado", codigo, "recusado");
  it("5.1.x suprime; 5.4.5 e 4.x param até o começo do dia seguinte", () => {
    expect(reacaoARecusa(erro("SMTP 550 5.1.1"), AGORA, FUSO)).toEqual({ tipo: "suprimir" });
    const limite = reacaoARecusa(erro("SMTP 550 5.4.5"), AGORA, FUSO);
    expect(limite).toMatchObject({ tipo: "pausar", ate: "2026-12-16T03:00:00.000Z" });
    expect(reacaoARecusa(erro("SMTP 421 4.7.0"), AGORA, FUSO).tipo).toBe("pausar");
    expect(reacaoARecusa(erro("SMTP 552 5.3.4"), AGORA, FUSO).tipo).toBe("nada");
    expect(reacaoARecusa(new MailChannelError("incerto", "ETIMEDOUT", "x"), AGORA, FUSO).tipo).toBe("nada");
  });
});

describe("travaDoEnvLocal relê o arquivo", () => {
  it("lê o valor atual do .env.local", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "trava-"));
    const arq = path.join(dir, ".env.local");
    writeFileSync(arq, "OUTBOUND_CARTAS_ATIVO=1\n");
    expect(travaDoEnvLocal(arq)).toBe(true);
    writeFileSync(arq, "OUTBOUND_CARTAS_ATIVO=0\n");
    expect(travaDoEnvLocal(arq)).toBe(false);
    writeFileSync(arq, "OUTRA=1\n");
    expect(travaDoEnvLocal(arq)).toBe(false);
  });
});

/* ─── Ponta a ponta com store temporário e canal falso ─────────────────────── */

class CanalFalso implements MailChannel {
  enviadas: MailMessage[] = [];
  constructor(private readonly erro?: MailChannelError) {}
  async send(msg: MailMessage) {
    if (this.erro) throw this.erro;
    this.enviadas.push(msg);
    return { messageId: msg.messageId };
  }
  async verify() {}
}

async function storeComResposta(over: Partial<InboxItem> = {}): Promise<OutboundStore> {
  const store = openStore(mkdtempSync(path.join(tmpdir(), "resposta-")));
  await store.saveContacts([contato()]);
  await store.saveSends([envio()]);
  await store.saveLetters([carta]);
  await store.saveInbox([resposta(over)]);
  await store.saveState({ armed: true });
  // O vigia leu a caixa agora (C3): sem isto nada sai pela caixa.
  await store.saveCaixaEstado([{ id: "caixa", ultimaLeituraEm: AGORA.toISOString() }]);
  return store;
}

function deps(
  store: OutboundStore,
  canal: MailChannel,
  over: Partial<DepsDoEnvioDaResposta> = {},
): DepsDoEnvioDaResposta {
  let n = 0;
  return {
    store,
    exclusivo: (fn) => fn(),
    agora: () => AGORA,
    utcOffset: FUSO,
    canal,
    remetente: REMETENTE,
    travaAtiva: () => true,
    novoId: () => `r${++n}`,
    ...over,
  };
}

describe("enviarResposta (canal falso)", () => {
  it("classifica, envia na mesma conversa, registra o SendRecord e conclui a tarefa", async () => {
    const store = await storeComResposta();
    const canal = new CanalFalso();
    const r = await enviarResposta(deps(store, canal), {
      inboxId: "i1",
      por: "luigi",
      classe: "interested",
      corpo: "Fala Joana, tudo bem?\n\nVamos marcar?",
    });
    expect(r.status).toBe("sent");
    expect(canal.enviadas).toHaveLength(1);
    expect(canal.enviadas[0]?.inReplyTo).toBe("<lead-1@empresa-exemplo.com.br>");
    const registro = (await store.sends()).find((s) => s.id === "r1");
    expect(registro).toMatchObject({
      canal: "mailbox",
      stepId: "resposta",
      status: "sent",
      idempotencyKey: "resposta/i1",
    });
    const item = (await store.inbox())[0];
    expect(item?.tratamento).toMatchObject({ como: "enviada", sendId: "r1" });
    expect(item?.rascunho?.corpo).toContain("Vamos marcar?");
    expect((await store.replies())[0]?.classification).toBe("interested");
    expect((await store.tasks()).every((t) => t.status === "concluida")).toBe(true);
    // Segundo clique não envia de novo.
    await expect(enviarResposta(deps(store, canal), { inboxId: "i1", por: "luigi" })).rejects.toThrow(/já foi/);
    expect(canal.enviadas).toHaveLength(1);
  });

  it("trava desligada: nada é gravado e o canal não é chamado", async () => {
    const store = await storeComResposta({
      classificacao: "interested",
      rascunho: { corpo: "Oi", criadoEm: "x", por: "tay" },
    });
    const canal = new CanalFalso();
    await expect(
      enviarResposta(deps(store, canal, { travaAtiva: () => false }), { inboxId: "i1", por: "luigi" }),
    ).rejects.toThrow(/OUTBOUND_CARTAS_ATIVO/);
    expect(canal.enviadas).toHaveLength(0);
    expect(await store.sends()).toHaveLength(1);
  });

  it.each([
    [
      "vigia parado há 50 minutos",
      new Date(AGORA.getTime() - 50 * 60_000).toISOString(),
      /não lê a caixa há 50 minutos/,
    ],
    // O vigia leu agora, mas o último envio pela caixa foi há 1 minuto: falta a folga de 2 minutos.
    ["vigia sem ler depois do último envio", "recente", /ainda não leu a caixa 2 minutos depois do último envio/],
  ])("C3: %s: a resposta não sai, nada é gravado", async (_nome, leitura, erro) => {
    const store = await storeComResposta({
      classificacao: "interested",
      rascunho: { corpo: "Oi", criadoEm: "x", por: "tay" },
    });
    if (leitura === "recente") {
      const sends = await store.sends();
      await store.saveSends(sends.map((s) => ({ ...s, sentAt: new Date(AGORA.getTime() - 60_000).toISOString() })));
    } else {
      await store.saveCaixaEstado([{ id: "caixa", ultimaLeituraEm: leitura }]);
    }
    const canal = new CanalFalso();
    await expect(enviarResposta(deps(store, canal), { inboxId: "i1", por: "luigi" })).rejects.toThrow(erro);
    expect(canal.enviadas).toHaveLength(0);
    expect(await store.sends()).toHaveLength(1);
  });

  it("desarmada no meio (relida dentro do lock): recusa", async () => {
    const store = await storeComResposta({
      classificacao: "interested",
      rascunho: { corpo: "Oi", criadoEm: "x", por: "tay" },
    });
    await store.saveState({ armed: false });
    await expect(enviarResposta(deps(store, new CanalFalso()), { inboxId: "i1", por: "luigi" })).rejects.toThrow(
      /desarmada/,
    );
  });

  it("recusa 5.1.1: failed e contato suprimido como hard_bounce", async () => {
    const store = await storeComResposta({
      classificacao: "interested",
      rascunho: { corpo: "Oi", criadoEm: "x", por: "tay" },
    });
    const r = await enviarResposta(
      deps(store, new CanalFalso(new MailChannelError("rejeitado", "SMTP 550 5.1.1", "recusado"))),
      {
        inboxId: "i1",
        por: "luigi",
      },
    );
    expect(r.status).toBe("failed");
    expect((await store.suppressions()).map((s) => s.reason)).toEqual(["hard_bounce"]);
    expect((await store.contacts())[0]?.status).toBe("suppressed");
    expect((await store.inbox())[0]?.tratamento).toBeUndefined();
  });

  it("recusa 4.x: a caixa para até amanhã e as cartas também não saem", async () => {
    const store = await storeComResposta({
      classificacao: "interested",
      rascunho: { corpo: "Oi", criadoEm: "x", por: "tay" },
    });
    const r = await enviarResposta(
      deps(store, new CanalFalso(new MailChannelError("rejeitado", "SMTP 421 4.7.0", "por enquanto"))),
      {
        inboxId: "i1",
        por: "luigi",
      },
    );
    expect(r.status).toBe("failed");
    const state = await store.state();
    expect(state.caixaPausadaAte).toBe("2026-12-16T03:00:00.000Z");
    const plano = planejarEnvioDeCartas({
      letters: [],
      contacts: [],
      sends: await store.sends(),
      suppressions: [],
      replies: [],
      inbox: [],
      enrollments: [],
      state,
      now: AGORA,
      utcOffset: FUSO,
      window: { startMin: 540, endMin: 1050 },
      tetoConfigurado: 20,
      max: 1,
    });
    expect(plano.bloqueio).toMatch(/caixa parada/);
  });

  it("conexão caiu no meio: pending fica e bloqueia o próximo envio", async () => {
    const store = await storeComResposta({
      classificacao: "interested",
      rascunho: { corpo: "Oi", criadoEm: "x", por: "tay" },
    });
    const r = await enviarResposta(deps(store, new CanalFalso(new MailChannelError("incerto", "ECONNRESET", "caiu"))), {
      inboxId: "i1",
      por: "luigi",
    });
    expect(r.status).toBe("pending");
    expect((await store.sends()).find((s) => s.id === "r1")?.status).toBe("pending");
    await expect(enviarResposta(deps(store, new CanalFalso()), { inboxId: "i1", por: "luigi" })).rejects.toThrow(
      /pending/,
    );
  });
});

describe("classificar, Gmail e reunião (store temporário)", () => {
  it("fluxo completo sem envio", async () => {
    const store = await storeComResposta();
    const d = deps(store, new CanalFalso());
    await classificarResposta(d, { inboxId: "i1", classe: "interested", por: "tay" });
    await marcarTratada(d, { inboxId: "i1", como: "gmail", por: "luigi" });
    expect((await store.inbox())[0]?.tratamento?.como).toBe("gmail");
    await marcarReuniao(d, { inboxId: "i1", reuniaoEm: "2026-12-17T10:00:00-03:00", por: "luigi" });
    const deal = (await store.deals())[0];
    expect(deal?.stage).toBe("reuniao_marcada");
    expect(deal?.reuniaoEm).toBe("2026-12-17T10:00:00-03:00");
    expect(filaDeRespostas(await store.inbox(), await store.deals(), AGORA)).toHaveLength(0);
    const atividades = await store.agentActivities();
    expect(atividades.length).toBe(3);
    expect(JSON.stringify(atividades)).not.toContain("@");
  });
});
