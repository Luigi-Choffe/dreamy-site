// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildCartaPrompt, montarLetter, parseArquivoDeCartas } from "../../src/lib/outbound/carta";
import type { Dossie } from "../../src/lib/outbound/dossie";
import {
  aplicarMensagensLinkedin,
  errosDoLinkedin,
  INSTRUCAO_LINKEDIN,
  lerArquivoDeLinkedin,
  LIMITE_LINKEDIN,
  lintLinkedin,
} from "../../src/lib/outbound/linkedin-carta";
import { revisar } from "../../src/lib/outbound/revisor";
import type { OutboundStore } from "../../src/lib/outbound/store";
import {
  candidatosToqueDeCarta,
  candidatosToquePrevio,
  gerarToquesPreviosNoStore,
  planejarToquesDeCarta,
  planejarToquesPrevios,
  registrarToque,
  TOQUE_CARTA_CUSTOM,
  TOQUE_PREVIO_CUSTOM,
  TOQUE_PREVIO_KIND,
  toquesAbertos,
} from "../../src/lib/outbound/toque-previo";
import type { Contact, CrmTask, Letter, Reply, SendRecord, Suppression } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
const MSG_OK =
  "Oi Marina, te mandei um e-mail hoje sobre a conferência dos três armazéns. Se fizer sentido, sigo a conversa por aqui também. Abraço, Luigi";

function contato(id: string, over: Partial<Contact> = {}): Contact {
  return {
    id,
    email: `${id}@exemplo-inventado.com.br`,
    nome: `Nome ${id}`,
    empresa: `Empresa ${id}`,
    linkedin: `https://www.linkedin.com/in/${id}`,
    custom: {},
    importBatchId: "b1",
    verification: "ok",
    status: "active",
    createdAt: "2026-09-10T12:00:00Z",
    ...over,
  };
}

function carta(id: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "reenvio-teste",
    contactId: `c-${id}`,
    estrategia: "S1",
    motivo: "motivo",
    fatosUsados: ["sobre"],
    toques: [{ id: "t1", offsetDays: 0, assunto: "assunto", corpo: "corpo" }],
    status: "enviada",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-08T12:00:00Z",
    aprovadaEm: "2026-12-10T12:00:00Z",
    aprovadaPor: "Luigi",
    linkedin: MSG_OK,
    ...over,
  };
}

function t1(letter: Letter, status: SendRecord["status"] = "sent", sentAt = "2026-12-11T12:10:00Z"): SendRecord {
  return {
    id: `m-${letter.id}`,
    enrollmentId: `carta:${letter.id}`,
    contactId: letter.contactId,
    campaignSlug: `cartas:${letter.lote}`,
    stepId: "t1",
    idempotencyKey: `carta/${letter.id}/t1`,
    scheduledAt: sentAt,
    ...(status === "pending" ? {} : { sentAt }),
    status,
    canal: "mailbox",
    letterId: letter.id,
  };
}

const OFFSET = "-03:00";

describe("lintLinkedin", () => {
  it("mensagem curta, com o gatilho do e-mail e sem link, passa limpa", () => {
    expect(lintLinkedin(MSG_OK)).toEqual([]);
    expect(MSG_OK.length).toBeLessThanOrEqual(LIMITE_LINKEDIN);
  });
  it("reprova acima de 200 caracteres, link, travessão, emoji e vazio", () => {
    expect(errosDoLinkedin(`${"x".repeat(194)} e-mail`)[0]).toMatch(/^linkedin-tamanho: 201 caracteres/);
    expect(
      errosDoLinkedin("Te mandei um e-mail, veja bedreamy.com.br").some((e) => e.startsWith("linkedin-link")),
    ).toBe(true);
    expect(errosDoLinkedin("Te mandei um e-mail — abraço").some((e) => e.startsWith("cara-de-ia"))).toBe(true);
    expect(errosDoLinkedin("Te mandei um e-mail 🚀").some((e) => e.startsWith("linkedin-emoji"))).toBe(true);
    expect(errosDoLinkedin("   ")).toEqual(["linkedin-vazio: mensagem vazia"]);
  });
  it("sem dizer que mandou e-mail é só aviso", () => {
    const issues = lintLinkedin("Oi Marina, queria conectar por aqui. Abraço");
    expect(issues.filter((i) => i.level === "error")).toEqual([]);
    expect(issues.map((i) => i.rule)).toEqual(["linkedin-gatilho"]);
  });
});

describe("campo linkedin na carta", () => {
  const TOQUES = [{ id: "t1", offsetDays: 0, assunto: "assunto", corpo: "corpo" }];

  it("a importação aceita linkedin opcional e montarLetter grava (vazio não vira campo)", () => {
    const arquivo = parseArquivoDeCartas({
      lote: "x",
      cartas: [
        { contactId: "a", estrategia: "S1", motivo: "m", fatosUsados: [], toques: TOQUES, linkedin: `  ${MSG_OK}  ` },
        { contactId: "b", estrategia: "S1", motivo: "m", fatosUsados: [], toques: TOQUES },
        { contactId: "c", estrategia: "S1", motivo: "m", fatosUsados: [], toques: TOQUES, linkedin: "" },
      ],
    });
    expect(arquivo.rejeitadas).toEqual([]);
    const [a, b, c] = arquivo.cartas.map((x) =>
      montarLetter(x.conteudo, { lote: "x", contactId: x.contactId, dossieHash: "h", model: "sessao" }),
    );
    expect(a?.linkedin).toBe(MSG_OK);
    expect(b).not.toHaveProperty("linkedin");
    expect(c).not.toHaveProperty("linkedin");
  });

  it("o prompt da API pede a mensagem do LinkedIn", () => {
    const dossie: Dossie = {
      contactId: "c",
      primeiroNome: "Marina",
      cargo: "Gerente",
      empresa: "Aurora",
      fatos: [],
      colegas: [],
      hash: "h",
    };
    const p = buildCartaPrompt(dossie, { anchor: "sistema", titulo: "Sistemas", descricao: "d" }, "guia");
    expect(p.system).toContain(`"linkedin": ${INSTRUCAO_LINKEDIN}`);
    expect(INSTRUCAO_LINKEDIN).toContain("até 200 caracteres, mesma voz e mesmo gatilho do t1");
  });

  it("o revisor reprova mensagem acima de 200 e não avisa quando ela está boa", () => {
    const dossie: Dossie = {
      contactId: "c-a",
      primeiroNome: "Nome",
      cargo: "Gerente",
      empresa: "Empresa",
      fatos: [{ id: "sobre", fonte: "custom.summary", texto: "fato" }],
      colegas: [],
      hash: "h",
    };
    const boa = revisar(carta("a", { status: "draft" }), dossie, []);
    expect(boa.notas.lint.some((l) => l.startsWith("linkedin"))).toBe(false);
    const longa = revisar(carta("a", { status: "draft", linkedin: `${MSG_OK} ${"a".repeat(80)}` }), dossie, []);
    expect(longa.aprovado).toBe(false);
    expect(longa.motivos.some((m) => m.startsWith("linkedin: linkedin-tamanho"))).toBe(true);
  });
});

describe("CLI cartas linkedin (core)", () => {
  const letters = [
    carta("L1"),
    carta("L2", { status: "aprovada", linkedin: undefined }),
    carta("L3", { contactId: "c-dupla" }),
    carta("L4", { contactId: "c-dupla", estrategia: "S2" }),
    carta("L5", { simulada: true }),
    carta("L6", { lote: "outro" }),
  ];

  it("lê o arquivo; item malformado e contato repetido vão para rejeitadas", () => {
    const a = lerArquivoDeLinkedin({
      mensagens: [
        { contactId: "c-L1", linkedin: "  Oi,   te mandei um e-mail.  " },
        { contactId: "c-L1", linkedin: "outra" },
        { linkedin: "sem contato" },
      ],
    });
    expect(a.mensagens).toEqual([{ indice: 0, contactId: "c-L1", linkedin: "Oi, te mandei um e-mail." }]);
    expect(a.rejeitadas.map((r) => r.indice)).toEqual([1, 2]);
    expect(() => lerArquivoDeLinkedin({ cartas: [] })).toThrow(/mensagens/);
  });

  it("grava só o campo, inclusive em carta aprovada e enviada, sem mexer em status nem aprovação", () => {
    const nova = "Oi, te mandei um e-mail sobre o recebimento. Abraço";
    const r = aplicarMensagensLinkedin(letters, "reenvio-teste", [
      { indice: 0, contactId: "c-L1", linkedin: nova },
      { indice: 1, contactId: "c-L2", linkedin: MSG_OK },
    ]);
    expect(r.rejeitadas).toEqual([]);
    expect(r.aplicadas.map((a) => a.letter.id)).toEqual(["L1", "L2"]);
    expect(r.aplicadas[0]?.anterior).toBe(MSG_OK);
    const l1 = r.rows.find((l) => l.id === "L1");
    expect(l1).toEqual({ ...carta("L1"), linkedin: nova });
    expect(r.rows.find((l) => l.id === "L2")).toMatchObject({ status: "aprovada", aprovadaPor: "Luigi" });
    // a coleção original não foi mutada
    expect(letters[0]?.linkedin).toBe(MSG_OK);
  });

  it("rejeita acima de 200, contato sem carta no lote, carta ambígua sem letterId e carta simulada", () => {
    const r = aplicarMensagensLinkedin(letters, "reenvio-teste", [
      { indice: 0, contactId: "c-L1", linkedin: "a".repeat(201) },
      { indice: 1, contactId: "c-L6", linkedin: MSG_OK },
      { indice: 2, contactId: "c-dupla", linkedin: MSG_OK },
      { indice: 3, contactId: "c-L5", linkedin: MSG_OK },
    ]);
    expect(r.aplicadas).toEqual([]);
    expect(r.rejeitadas.map((x) => x.erro)).toEqual([
      expect.stringMatching(/^linkedin-tamanho/),
      expect.stringMatching(/sem carta/),
      expect.stringMatching(/informe "letterId"/),
      expect.stringMatching(/simulada/),
    ]);
  });

  it("letterId (inteiro ou curto) desempata o contato com duas cartas", () => {
    const r = aplicarMensagensLinkedin(letters, "reenvio-teste", [
      { indice: 0, contactId: "c-dupla", linkedin: MSG_OK, letterId: "L4" },
    ]);
    expect(r.aplicadas.map((a) => a.letter.id)).toEqual(["L4"]);
  });
});

describe("toque no LinkedIn por carta", () => {
  const L = carta("A");
  const contatoA = contato("c-A", { custom: { [TOQUE_PREVIO_CUSTOM]: "enviado 2026-10-20" } });

  function cands(
    over: {
      contacts?: Contact[];
      sends?: SendRecord[];
      letters?: Letter[];
      replies?: Reply[];
      suppressions?: Suppression[];
    } = {},
  ) {
    return candidatosToqueDeCarta({
      contacts: over.contacts ?? [contatoA],
      sends: over.sends ?? [t1(L)],
      letters: over.letters ?? [L],
      replies: over.replies ?? [],
      suppressions: over.suppressions ?? [],
      utcOffset: OFFSET,
    });
  }

  it("t1 enviado de carta com mensagem gera UMA tarefa com letterId, vencendo no dia do envio, mesmo com convite antigo", () => {
    const c = cands();
    expect(c.map((x) => `${x.letter.id}@${x.t1Em}`)).toEqual(["A@2026-12-11"]);
    const { novas, adotadas } = planejarToquesDeCarta({
      candidatos: c,
      tasks: [],
      now: new Date("2026-12-11T15:00:00Z"),
    });
    expect(adotadas).toEqual([]);
    expect(novas).toHaveLength(1);
    expect(novas[0]).toMatchObject({
      kind: TOQUE_PREVIO_KIND,
      contactId: "c-A",
      letterId: "A",
      dueDate: "2026-12-11",
      status: "aberta",
      origin: "regra",
    });
    expect(novas[0]?.titulo).toBe("Mensagem no LinkedIn: Nome c-A · Empresa c-A");
  });

  it("é idempotente por letterId (aberta ou concluída bloqueia; cancelada não)", () => {
    const { novas } = planejarToquesDeCarta({ candidatos: cands(), tasks: [] });
    expect(planejarToquesDeCarta({ candidatos: cands(), tasks: novas }).novas).toEqual([]);
    const feita = novas.map((t) => ({ ...t, status: "concluida" as const }));
    expect(planejarToquesDeCarta({ candidatos: cands(), tasks: feita }).novas).toEqual([]);
    const cancelada = novas.map((t) => ({ ...t, status: "cancelada" as const }));
    expect(planejarToquesDeCarta({ candidatos: cands(), tasks: cancelada }).novas).toHaveLength(1);
  });

  it("não cria para suprimido (status ou lista), inativo, quem respondeu, sem perfil, pending ou carta sem mensagem", () => {
    expect(cands({ contacts: [{ ...contatoA, status: "suppressed" }] })).toEqual([]);
    expect(cands({ contacts: [{ ...contatoA, status: "excluded" }] })).toEqual([]);
    expect(
      cands({
        suppressions: [{ email: contatoA.email.toUpperCase(), reason: "unsubscribe", createdAt: "x" } as Suppression],
      }),
    ).toEqual([]);
    expect(
      cands({
        replies: [
          {
            id: "r",
            contactId: "c-A",
            campaignSlug: "x",
            classification: "not_now",
            receivedAt: "x",
            recordedAt: "x",
          },
        ],
      }),
    ).toEqual([]);
    expect(cands({ contacts: [{ ...contatoA, linkedin: undefined }] })).toEqual([]);
    expect(cands({ sends: [t1(L, "pending")] })).toEqual([]);
    expect(cands({ sends: [t1(L, "failed")] })).toEqual([]);
    expect(cands({ letters: [{ ...L, linkedin: undefined }] })).toEqual([]);
  });

  it("a regra antiga (por contato) continua para carta sem mensagem e sai da frente da carta com mensagem", () => {
    const semMsg = carta("B", { linkedin: undefined });
    const contatoB = contato("c-B");
    const sends = [t1(L), t1(semMsg)];
    const antigos = candidatosToquePrevio({
      contacts: [contato("c-A"), contatoB],
      sends,
      hojeKey: "2026-12-11",
      letters: [L, semMsg],
    });
    expect(antigos.map((c) => c.contact.id)).toEqual(["c-B"]);
  });

  it("tarefa genérica aberta do mesmo t1 é adotada pela carta; concluída no mesmo dia bloqueia", () => {
    const contatoNovo = contato("c-A");
    const generica = planejarToquesPrevios({
      candidatos: candidatosToquePrevio({ contacts: [contatoNovo], sends: [t1(L)], hojeKey: "2026-12-11" }),
      tasks: [],
      hojeKey: "2026-12-11",
      now: new Date("2026-12-11T13:00:00Z"),
    });
    expect(generica).toHaveLength(1);
    const candidatos = cands({ contacts: [contatoNovo] });
    const plano = planejarToquesDeCarta({ candidatos, tasks: generica });
    expect(plano.novas).toEqual([]);
    expect(plano.adotadas).toHaveLength(1);
    expect(generica[0]?.letterId).toBe("A");

    const concluida: CrmTask[] = [{ ...(generica[0] as CrmTask), letterId: undefined, status: "concluida" }];
    const p2 = planejarToquesDeCarta({ candidatos, tasks: concluida });
    expect(p2).toEqual({ novas: [], adotadas: [] });

    // convite de campanha antiga (criado antes do t1) não bloqueia
    const antiga: CrmTask[] = [{ ...(generica[0] as CrmTask), letterId: undefined, createdAt: "2026-10-20T12:00:00Z" }];
    expect(planejarToquesDeCarta({ candidatos, tasks: antiga }).novas).toHaveLength(1);
  });

  it("o Hoje mostra a mensagem da carta; registrar carimba toque_carta sem apagar o convite antigo", () => {
    const { novas } = planejarToquesDeCarta({ candidatos: cands(), tasks: [] });
    const contacts = [structuredClone(contatoA)];
    const fila = toquesAbertos(novas, contacts, [], [L]);
    expect(fila).toHaveLength(1);
    expect(fila[0]?.mensagem).toBe(MSG_OK);
    expect(fila[0]?.campaignSlug).toBe("carta reenvio-teste");
    expect(toquesAbertos(novas, contacts, [])[0]?.mensagem).toBeUndefined();

    registrarToque(contacts[0] as Contact, novas[0] as CrmTask, "enviado", "2026-12-11", new Date());
    expect(contacts[0]?.custom[TOQUE_CARTA_CUSTOM]).toBe("enviado 2026-12-11");
    expect(contacts[0]?.custom[TOQUE_PREVIO_CUSTOM]).toBe("enviado 2026-10-20");
  });

  it("gerarToquesPreviosNoStore cria a tarefa da carta uma vez só e grava", async () => {
    let tasks: CrmTask[] = [];
    let saves = 0;
    const store = {
      contacts: async () => [contatoA],
      sends: async () => [t1(L)],
      tasks: async () => structuredClone(tasks),
      letters: async () => [L],
      replies: async () => [],
      suppressions: async () => [],
      saveTasks: async (rows: CrmTask[]) => {
        saves += 1;
        tasks = rows;
      },
    } as unknown as OutboundStore;
    const now = new Date("2026-12-11T16:00:00Z");
    expect(await gerarToquesPreviosNoStore(store, now)).toMatchObject({ criados: 1, deCarta: 1, abertos: 1 });
    expect(tasks[0]?.letterId).toBe("A");
    expect(await gerarToquesPreviosNoStore(store, now)).toMatchObject({ criados: 0, deCarta: 0, abertos: 1 });
    expect(saves).toBe(1);
  });
});
