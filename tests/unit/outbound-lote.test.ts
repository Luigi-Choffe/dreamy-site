// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseArquivoDeCartas } from "../../src/lib/outbound/carta";
import { aplicarCriticas, lerArquivoDeCritica } from "../../src/lib/outbound/critica";
import {
  estadoDoLote,
  marcarReescritas,
  pacoteDeCritica,
  pacoteDePesquisa,
  pacotesDeRedacao,
  segmentoDoLead,
  validarNomeDoLote,
  type EntradaDoLote,
} from "../../src/lib/outbound/lote-core";
import type { Company, Contact, ImportBatch, Letter, Pesquisa } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
const LOTE = "teste-lote";

const SOBRE =
  "Lidero a controladoria de uma operação com três armazéns e centralizei o fechamento mensal, que antes dependia de planilhas soltas em cada filial.";
const DESCRICAO =
  "Operador logístico com armazéns no interior paulista, especializado em distribuição de bens de consumo para o varejo regional.";

function batch(over: Partial<ImportBatch> = {}): ImportBatch {
  return {
    id: "b-pessoas",
    file: "lote.csv",
    origin: "teste",
    importedAt: "2026-12-09T09:00:00Z",
    rows: 5,
    imported: 5,
    excluded: 0,
    duplicates: 0,
    invalid: 0,
    lote: LOTE,
    ...over,
  };
}

function contato(id: string, over: Partial<Contact> = {}): Contact {
  return {
    id,
    email: `${id}@aurora-exemplo.com.br`,
    nome: `Pessoa${id.toUpperCase()}`,
    cargo: "Gerente de controladoria",
    empresa: `Empresa ${id}`,
    dominio: `${id}-exemplo.com.br`,
    custom: { summary: SOBRE, segmento: "Logística" },
    importBatchId: "b-pessoas",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-09T09:00:00Z",
    ...over,
  };
}

function empresa(id: string): Company {
  return {
    id: `e-${id}`,
    nome: `Empresa ${id}`,
    dominio: `${id}-exemplo.com.br`,
    descricao: DESCRICAO,
    custom: {},
    importBatchId: "b-empresas",
    createdAt: "2026-12-09T09:00:00Z",
  };
}

function pesquisa(id: string): Pesquisa {
  const dominio = `${id}-exemplo.com.br`;
  return {
    id: dominio,
    dominio,
    empresa: `Empresa ${id}`,
    fatos: [
      {
        id: "site-1",
        fonte: "site",
        texto: "A empresa opera três armazéns no interior e atende o varejo regional.",
        url: `https://${dominio}/sobre`,
        coletadoEm: "2026-12-09T09:00:00Z",
      },
    ],
    atualizadoEm: "2026-12-09T09:00:00Z",
  };
}

function carta(contactId: string, over: Partial<Letter> = {}): Letter {
  return {
    id: `l-${contactId}-0000-0000`,
    lote: LOTE,
    contactId,
    estrategia: "S3",
    motivo: "fechamento centralizado",
    fatosUsados: ["sobre"],
    toques: [{ id: "t1", offsetDays: 0, assunto: "fechamento", corpo: "Oi. Vi o fechamento centralizado." }],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-09T10:00:00Z",
    notaFinal: 8,
    notas: { fato: 9, humanidade: 8, semelhanca: 9, lint: [] },
    ...over,
  };
}

function entrada(over: Partial<EntradaDoLote> = {}): EntradaDoLote {
  const ids = ["a", "b", "c", "d", "e"];
  return {
    lote: LOTE,
    imports: [batch(), batch({ id: "b-empresas", file: "[empresas] lote.csv" })],
    contacts: ids.map((id) => contato(id)),
    companies: ids.map(empresa),
    pesquisas: ids.map(pesquisa),
    letters: [],
    enrollments: [],
    replies: [],
    inbox: [],
    ...over,
  };
}

describe("lote-core: nome e segmento", () => {
  it("nome de lote só com minúsculas, números e hífen", () => {
    expect(validarNomeDoLote(" logistica-2026-12 ")).toBe("logistica-2026-12");
    expect(() => validarNomeDoLote("Lote Novo")).toThrow(/Nome de lote inválido/);
    expect(() => validarNomeDoLote("../x")).toThrow();
  });

  it("segmento vira chave de arquivo, com reserva para quem não tem", () => {
    expect(segmentoDoLead(contato("a"), undefined)).toBe("logistica");
    expect(segmentoDoLead(contato("a", { custom: {} }), undefined)).toBe("sem-segmento");
  });
});

describe("lote-core: etapa de cada lead e próximo passo", () => {
  it("lote inexistente pede lote novo", () => {
    const e = estadoDoLote(entrada({ lote: "outro" }));
    expect(e.proximo.etapa).toBe("vazio");
    expect(e.proximo.comandos[0]).toContain("outbound:lote novo");
  });

  it("importado sem verificação: próximo passo é verify --gratis do batch do lote", () => {
    const e = estadoDoLote(
      entrada({ contacts: entrada().contacts.map((c) => ({ ...c, verification: "unverified" as const })) }),
    );
    expect(e.contagem.verificar).toBe(5);
    expect(e.batchesDePessoas.map((b) => b.id)).toEqual(["b-pessoas"]);
    expect(e.proximo.etapa).toBe("verificar");
    expect(e.proximo.comandos).toContain("pnpm outbound:verify --gratis --batch b-pessoas --confirm");
  });

  it("verificado sem pesquisa vai para pesquisar; encerrar a pesquisa destrava", () => {
    const semPesquisa = entrada({ pesquisas: [] });
    expect(estadoDoLote(semPesquisa).contagem.pesquisar).toBe(5);
    const pacote = pacoteDePesquisa(estadoDoLote(semPesquisa), semPesquisa);
    expect(pacote.pesquisas).toHaveLength(5);
    expect(JSON.stringify(pacote)).not.toContain("@");

    const encerrada = entrada({
      pesquisas: [],
      imports: [batch({ loteMeta: { pesquisaEncerradaEm: "2026-12-09T11:00:00Z" } })],
    });
    expect(estadoDoLote(encerrada).contagem.redigir).toBe(5);
  });

  it("dossiê fraco cai em sem gancho; risco e fora não andam", () => {
    const base = entrada();
    const contacts = base.contacts.map((c, i) =>
      i === 0
        ? { ...c, custom: { segmento: "Logística" }, dominio: undefined, empresa: "Sem Dados" }
        : i === 1
          ? { ...c, verification: "risky" as const }
          : i === 2
            ? { ...c, status: "excluded" as const, excludedReason: "cargo-fora-icp" }
            : c,
    );
    const imports = [batch({ loteMeta: { pesquisaEncerradaEm: "2026-12-09T11:00:00Z" } })];
    const e = estadoDoLote({ ...base, contacts, imports });
    expect(e.contagem["sem-gancho"]).toBe(1);
    expect(e.contagem.risco).toBe(1);
    expect(e.contagem.fora).toBe(1);
    expect(e.contagem.redigir).toBe(2);
    expect(e.pendenciasDoLuigi[0]).toMatch(/duvidoso/);
  });

  it("um pacote de redação por segmento, sem e-mail, que volta pelo importar", () => {
    const base = entrada({
      contacts: entrada().contacts.map((c, i) => (i < 2 ? { ...c, custom: { ...c.custom, segmento: "Varejo" } } : c)),
    });
    const pacotes = pacotesDeRedacao(estadoDoLote(base), base);
    expect(pacotes.map((p) => [p.segmento, p.leads.length])).toEqual([
      ["logistica", 3],
      ["varejo", 2],
    ]);
    const texto = JSON.stringify(pacotes);
    expect(texto).not.toContain("@");
    expect(texto).not.toContain("https://");
    const instrucoes = pacotes[0]?.instrucoes.join("\n") ?? "";
    expect(instrucoes).toContain("src/content/outbound/GUIA-VOZ-V4.md");
    expect(instrucoes).toContain("Papel do t4");
    expect(instrucoes).toContain(".outbound/casos/casos.md");
    expect(instrucoes).toContain("estamos desenhando");
    expect(instrucoes).not.toMatch(/80 palavras|GUIA-VOZ-V2|única prova/);
    const preenchido = {
      ...pacotes[0],
      cartas: (pacotes[0]?.leads ?? []).map((l) => ({
        contactId: l.contactId,
        estrategia: "S3",
        motivo: "fechamento centralizado",
        fatosUsados: ["sobre"],
        toques: [{ id: "t1", offsetDays: 0, assunto: "fechamento", corpo: "Oi. Pergunta curta." }],
      })),
    };
    const lido = parseArquivoDeCartas(JSON.parse(JSON.stringify(preenchido)));
    expect(lido.lote).toBe(LOTE);
    expect(lido.cartas).toHaveLength(3);
    expect(lido.rejeitadas).toHaveLength(0);
  });

  it("revisada vai ao crítico; criticada fica aguardando aprovação do Luigi", () => {
    const base = entrada({ letters: ["a", "b", "c", "d", "e"].map((id) => carta(id)) });
    const e1 = estadoDoLote(base);
    expect(e1.contagem.criticar).toBe(5);
    expect(e1.proximo.etapa).toBe("criticar");

    const pacote = pacoteDeCritica(e1, base);
    expect(pacote.cartas).toHaveLength(5);
    expect(JSON.stringify(pacote)).not.toContain("@");
    expect(Object.keys(pacote.rubrica)).toContain("corrido");
    expect(pacote.instrucoes.join("\n")).toMatch(/"corrido"/);
    const notas = lerArquivoDeCritica({
      ...pacote,
      notas: pacote.cartas.map((c) => ({
        letterId: c.letterId,
        rubrica: { gente: 8, especifico: 7, fato: 9, pedido: 8, apagaria: 7, corrido: 8 },
      })),
    });
    const { rows } = aplicarCriticas(base.letters, notas, new Date("2026-12-09T12:00:00Z"));
    const e2 = estadoDoLote({ ...base, letters: rows });
    expect(e2.contagem.aprovar).toBe(5);
    expect(e2.proximo.etapa).toBe("aprovar");
    expect(e2.proximo.titulo).toBe("aguardando aprovação do Luigi");
    expect(e2.critica).toEqual({ criticadas: 5, media: 7.8, abaixoDoCorte: 0 });
  });

  it("o lote anda junto: lead atrasado segura o próximo passo", () => {
    const letters = ["a", "b", "c", "d"].map((id) => carta(id));
    const e = estadoDoLote(entrada({ letters }));
    expect(e.contagem.redigir).toBe(1);
    expect(e.proximo.etapa).toBe("redigir");
  });

  it("reprovada volta ao redator uma vez; reprovada de novo vai para o Luigi", () => {
    const reprovada = carta("a", {
      status: "reprovada",
      notas: { fato: 2, humanidade: 5, semelhanca: 9, lint: ["fato x"] },
    });
    const base = entrada({ letters: [reprovada] });
    const e1 = estadoDoLote(base);
    expect(e1.contagem.reescrever).toBe(1);
    const pacotes = pacotesDeRedacao(e1, base);
    const item = pacotes.flatMap((p) => p.leads).find((l) => l.contactId === "a");
    expect(item?.reescrever).toMatchObject({ estrategia: "S3", motivos: ["fato x"] });

    const marcas = marcarReescritas(e1);
    expect(marcas).toEqual({ a: reprovada.createdAt });
    const comMarca = { imports: [batch({ loteMeta: { reescritas: marcas } })] };
    // ainda a mesma carta: segue na fila de reescrita
    expect(estadoDoLote({ ...base, ...comMarca }).contagem.reescrever).toBe(1);
    // carta nova, reprovada de novo: para o Luigi
    const nova = { ...reprovada, createdAt: "2026-12-09T15:00:00Z" };
    const e2 = estadoDoLote({ ...base, ...comMarca, letters: [nova] });
    expect(e2.contagem["reprovada-2x"]).toBe(1);
    expect(e2.pendenciasDoLuigi.join(" ")).toMatch(/duas vezes/);
  });

  it("aprovada espera envio, enviada e respondeu fecham a esteira", () => {
    const letters = [
      carta("a", { status: "aprovada" }),
      carta("b", { status: "enviada" }),
      carta("c", { status: "enviada" }),
      carta("d", { status: "aprovada" }),
      carta("e", { status: "aprovada" }),
    ];
    const e = estadoDoLote(
      entrada({
        letters,
        replies: [
          {
            id: "r1",
            contactId: "c",
            campaignSlug: `cartas:${LOTE}`,
            classification: "interested",
            receivedAt: "2026-12-10T10:00:00Z",
            recordedAt: "2026-12-10T10:00:00Z",
          },
        ],
      }),
    );
    expect(e.contagem).toMatchObject({ enviar: 3, enviada: 1, respondeu: 1 });
    expect(e.proximo.etapa).toBe("enviar");
  });

  it("quem já está numa campanha do molde fica fora", () => {
    const e = estadoDoLote(
      entrada({
        enrollments: [
          {
            id: "en1",
            contactId: "a",
            campaignSlug: "x",
            status: "active",
            currentStep: 0,
            enrolledAt: "2026-12-01T00:00:00Z",
          } as unknown as EntradaDoLote["enrollments"][number],
        ],
      }),
    );
    expect(e.leads.find((l) => l.contactId === "a")?.etapa).toBe("fora");
  });
});
