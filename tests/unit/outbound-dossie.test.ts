// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildDossie,
  dossieFraco,
  ehLixo,
  fatosFortes,
  normalizarFatosUsados,
  redigirTexto,
  resolverFato,
} from "../../src/lib/outbound/dossie";
import type { Company, Contact } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
const EMAIL = "marina.albuquerque@aurora-exemplo.com.br";
const TELEFONE = "+55 11 91234-5678";
const LINKEDIN = "https://www.linkedin.com/in/marina-albuquerque-000";

function contato(over: Partial<Contact> = {}): Contact {
  return {
    id: "c-marina",
    email: EMAIL,
    nome: "Marina",
    sobrenome: "Costa Albuquerque",
    cargo: "Gerente de logística",
    empresa: "Transportes Aurora",
    industria: "logística",
    linkedin: LINKEDIN,
    custom: {
      "full name": "Marina Costa Albuquerque",
      headline: "Gerente de logística na Transportes Aurora",
      summary:
        "Marina Costa Albuquerque lidera a operação de três armazéns no interior paulista.<br> Nos últimos anos centralizou o recebimento e cortou o retrabalho de conferência. Contato: " +
        `${EMAIL} ou ${TELEFONE}. Perfil: ${LINKEDIN}`,
      "summarize linkedin profile":
        "1. Leads logistics for a regional carrier with three warehouses.\n2. Focused on receiving and inventory accuracy since 2019.",
      "enrich person": "Marina Costa Albuquerque",
      "company table data": "Transportes Aurora",
      city: "Campinas",
      "state or province": "São Paulo",
      connections: "500",
      "jobs count": "4",
      abertura: "vocês tratam prazo apertado como regra do jogo.",
      gancho: "Aposto que parte do seu dia vai em responder saldo por mensagem.",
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
  local: "Campinas, São Paulo, Brazil",
  custom: {
    segmento: "operador-logistico",
    segmento_motivo: "Opera armazenagem própria e transporte fracionado para indústrias da região.",
  },
  importBatchId: "b1",
  createdAt: "2026-12-01T12:00:00Z",
};

function fato(dossie: ReturnType<typeof buildDossie>, id: string) {
  return dossie.fatos.find((f) => f.id === id);
}

describe("buildDossie: fatos com fonte", () => {
  it("junta pessoa e empresa, e cada fato diz de qual campo veio", () => {
    const d = buildDossie(contato(), EMPRESA, []);
    expect(d.contactId).toBe("c-marina");
    expect(d.primeiroNome).toBe("Marina");
    expect(d.cargo).toBe("Gerente de logística");
    expect(d.empresa).toBe("Transportes Aurora");
    expect(fato(d, "headline")?.fonte).toBe("custom.headline");
    expect(fato(d, "sobre")?.fonte).toBe("custom.summary");
    expect(fato(d, "perfil-1")?.texto).toBe("Leads logistics for a regional carrier with three warehouses.");
    expect(fato(d, "perfil-2")?.fonte).toBe("custom.summarize linkedin profile");
    expect(fato(d, "local")).toEqual({
      id: "local",
      fonte: "custom.city, custom.state or province",
      texto: "Baseado em Campinas, São Paulo",
    });
    expect(fato(d, "empresa-descricao")?.fonte).toBe("company.descricao");
    expect(fato(d, "empresa-porte")?.texto).toBe("Porte: 51-200 funcionários");
    expect(fato(d, "empresa-local")?.texto).toBe("Local da empresa: Campinas, São Paulo, Brazil");
    expect(fato(d, "empresa-segmento")).toEqual({
      id: "empresa-segmento",
      fonte: "company.custom.segmento",
      texto: "Segmento: operador-logistico",
    });
    expect(fato(d, "empresa-contexto")?.fonte).toBe("company.custom.segmento_motivo");
    expect(new Set(d.fatos.map((f) => f.id)).size).toBe(d.fatos.length);
  });

  it("sem empresa casada, usa o que o contato traz e não inventa fato de empresa", () => {
    const d = buildDossie(contato(), undefined, []);
    expect(d.empresa).toBe("Transportes Aurora");
    expect(fato(d, "empresa-setor")).toEqual({
      id: "empresa-setor",
      fonte: "contact.industria",
      texto: "Setor: logística",
    });
    expect(fato(d, "empresa-descricao")).toBeUndefined();
    expect(fato(d, "empresa-porte")).toBeUndefined();
  });

  it("copy de campanha antiga e números soltos não viram fato", () => {
    const d = buildDossie(contato(), EMPRESA, []);
    const tudo = JSON.stringify(d);
    expect(tudo).not.toContain("prazo apertado");
    expect(tudo).not.toContain("Aposto que");
    expect(d.fatos.some((f) => f.fonte.includes("connections") || f.fonte.includes("jobs count"))).toBe(false);
  });

  it("colegas saem só com o primeiro nome, sem repetir e sem o próprio contato", () => {
    const colegas = [
      contato({ id: "c2", nome: "Rogério", sobrenome: "Pacheco Lins", email: "rogerio.lins@aurora-exemplo.com.br" }),
      contato({ id: "c3", nome: "Helena Maria", sobrenome: "Duarte", email: "helena@aurora-exemplo.com.br" }),
      contato({ id: "c4", nome: "Rogério", sobrenome: "Outro" }),
      contato(),
    ];
    const d = buildDossie(contato(), EMPRESA, colegas);
    expect(d.colegas).toEqual(["Rogério", "Helena"]);
    expect(JSON.stringify(d)).not.toMatch(/Pacheco|Lins|Duarte|rogerio\.lins/);
  });

  it("hash é estável para o mesmo dado e muda quando o dado muda", () => {
    const a = buildDossie(contato(), EMPRESA, []);
    const b = buildDossie(contato(), EMPRESA, []);
    const c = buildDossie(contato({ cargo: "Diretora de operações" }), EMPRESA, []);
    expect(a.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(a.hash).toBe(b.hash);
    expect(c.hash).not.toBe(a.hash);
  });
});

describe("buildDossie: redação obrigatória", () => {
  it("nenhum fato sai com e-mail, telefone, URL de LinkedIn ou sobrenome", () => {
    const d = buildDossie(contato(), EMPRESA, []);
    // tudo que sai do dossiê, menos o nome do campo de origem (que cita "linkedin profile")
    const tudo = JSON.stringify({ ...d, fatos: d.fatos.map((f) => [f.id, f.texto]) });
    expect(tudo).not.toContain("@");
    expect(tudo).not.toContain("91234");
    expect(tudo).not.toMatch(/linkedin|https?:|www\./i);
    expect(tudo).not.toMatch(/Albuquerque|Costa/);
    // o conteúdo útil do "Sobre" continua lá
    expect(fato(d, "sobre")?.texto).toContain("Marina lidera a operação de três armazéns");
    expect(fato(d, "sobre")?.texto).toContain("centralizou o recebimento");
    expect(fato(d, "sobre")?.texto).not.toContain("<br>");
  });

  it("sobrenome em minúscula sai quando está colado ao nome, mas palavra comum igual ao sobrenome fica", () => {
    const c = contato();
    expect(redigirTexto("marina costa albuquerque cuida da operação", c)).toBe("marina cuida da operação");
    expect(redigirTexto("Experiência em rotas na costa leste do estado", c)).toBe(
      "Experiência em rotas na costa leste do estado",
    );
    expect(redigirTexto("Sra. Albuquerque coordena a expedição", c)).toBe("Sra. coordena a expedição");
  });

  it("partícula do sobrenome não fica pendurada", () => {
    const c = contato({ nome: "Otávio", sobrenome: "Vieira de Moura", custom: {} });
    expect(redigirTexto("Otávio Vieira de moura, controller há dez anos", c)).toBe("Otávio, controller há dez anos");
  });

  it("nome completo no campo nome também é redigido", () => {
    const c = contato({
      nome: "Otávio Vieira Moura",
      sobrenome: undefined,
      custom: { headline: "Otávio Vieira Moura | Controller" },
    });
    const d = buildDossie(c, undefined, []);
    expect(d.primeiroNome).toBe("Otávio");
    expect(fato(d, "headline")?.texto).toBe("Otávio | Controller");
  });

  it("telefone em vários formatos sai; intervalo de anos e número de norma ficam", () => {
    const c = contato();
    expect(redigirTexto("Fale comigo: (11) 4002-8922 ou 11 91234 5678.", c)).not.toMatch(/\d{4}/);
    expect(redigirTexto("Na empresa de 2015-2020, depois 2021 2024.", c)).toBe(
      "Na empresa de 2015-2020, depois 2021 2024.",
    );
    expect(redigirTexto("Auditora ISO 9001 14001 45001 50001", c)).toBe("Auditora ISO 9001 14001 45001 50001");
  });

  it("URL de qualquer tipo sai, com ou sem protocolo", () => {
    const c = contato();
    expect(redigirTexto("Portfólio em www.exemplo.com.br/marina e linkedin.com/in/marina-000", c)).toBe(
      "Portfólio em e",
    );
  });
});

describe("buildDossie: lixo e JSON do Clay", () => {
  it("marcadores de ausência não viram fato", () => {
    for (const lixo of ["N/A", "null", "Response", "--", "  ", "undefined", "Not found."])
      expect(ehLixo(lixo)).toBe(true);
    expect(ehLixo("Gerente de logística")).toBe(false);
    const d = buildDossie(
      contato({
        custom: { headline: "N/A", summary: "null", "summarize linkedin profile": "Response", city: "--" },
        industria: undefined,
      }),
      undefined,
      [],
    );
    // sobra só o cadastro (cargo e empresa), que nunca é fato forte
    expect(d.fatos.map((f) => f.id)).toEqual(["cargo", "empresa"]);
    expect(fatosFortes(d)).toEqual([]);
    expect(dossieFraco(d)).toBe(true);
  });

  it("enrich person que é só o nome não vira fato (e o sobrenome não vaza por ele)", () => {
    const d = buildDossie(contato(), EMPRESA, []);
    expect(d.fatos.some((f) => f.id.startsWith("pessoa-"))).toBe(false);
  });

  it("enrich person em JSON: só campos textuais úteis, nunca o JSON cru nem nome, e-mail ou URL", () => {
    const enrich = JSON.stringify({
      name: "Marina Costa Albuquerque",
      first_name: "Marina",
      last_name: "Albuquerque",
      url: LINKEDIN,
      work_email: EMAIL,
      headline: "Logística enxuta para operações regionais",
      experience: [{ title: "Gerente de logística", company: "Transportes Aurora", started: "2019" }],
      skills: ["WMS", "Roteirização"],
      follower_count: 812,
    });
    const d = buildDossie(contato({ custom: { "enrich person": enrich } }), undefined, []);
    const pessoa = d.fatos.filter((f) => f.id.startsWith("pessoa-"));
    // "Cargo: Gerente de logística" do JSON repete o fato de cadastro e não entra duas vezes
    expect(pessoa.map((f) => f.texto)).toEqual([
      "Headline: Logística enxuta para operações regionais",
      "Competências: WMS, Roteirização",
    ]);
    expect(pessoa.every((f) => f.fonte === "custom.enrich person")).toBe(true);
    const tudo = JSON.stringify(d.fatos);
    expect(tudo).not.toMatch(/Albuquerque|@|linkedin|follower|\{\\"/);
  });

  it("JSON quebrado é lixo, não fato", () => {
    const d = buildDossie(
      contato({ custom: { "enrich person": '{"headline": "Gerente de logística com dez anos de casa' } }),
      undefined,
      [],
    );
    expect(d.fatos.some((f) => f.id.startsWith("pessoa-"))).toBe(false);
  });

  it("company table data em JSON rende fatos da empresa; em texto, outra grafia do nome não rende", () => {
    const json = JSON.stringify({
      name: "Transportes Aurora",
      website: "https://aurora-exemplo.com.br",
      description: "Transporte fracionado e armazenagem para a indústria regional",
      industry: "Logistics",
      founded: 1998,
    });
    const comJson = buildDossie(contato({ custom: { "company table data": json } }), undefined, []);
    expect(comJson.fatos.filter((f) => f.id.startsWith("empresa-dados-")).map((f) => f.texto)).toEqual([
      "Descrição: Transporte fracionado e armazenagem para a indústria regional",
      "Setor: Logistics",
      "Fundada em: 1998",
    ]);
    const comNome = buildDossie(
      contato({ custom: { "company table data": "Transportes Aurora - Soluções Logísticas" } }),
      undefined,
      [],
    );
    expect(comNome.fatos.some((f) => f.id.startsWith("empresa-dados-"))).toBe(false);
  });

  it("resumo do perfil no formato solto do Clay vira um fato por item", () => {
    const solto =
      '{"1":"Coordinates inbound logistics for a regional carrier."}, {"2":"Response"}, {"3":"Holds an MBA in supply chain."}';
    const d = buildDossie(contato({ custom: { "summarize linkedin profile": solto } }), undefined, []);
    expect(d.fatos.filter((f) => f.id.startsWith("perfil-"))).toEqual([
      {
        id: "perfil-1",
        fonte: "custom.summarize linkedin profile",
        texto: "Coordinates inbound logistics for a regional carrier.",
      },
      { id: "perfil-2", fonte: "custom.summarize linkedin profile", texto: "Holds an MBA in supply chain." },
    ]);
  });

  it("headline embrulhada em chaves perde o embrulho", () => {
    const d = buildDossie(
      contato({ custom: { headline: "{Diretora de controladoria na Transportes Aurora}" } }),
      undefined,
      [],
    );
    expect(fato(d, "headline")?.texto).toBe("Diretora de controladoria na Transportes Aurora");
  });
});

describe("dossieFraco: fila sem gancho", () => {
  it("lead com perfil preenchido tem gancho", () => {
    const d = buildDossie(contato(), EMPRESA, []);
    expect(fatosFortes(d).length).toBeGreaterThanOrEqual(2);
    expect(dossieFraco(d)).toBe(false);
  });

  it("só crachá (headline curta, cidade, setor) é fraco", () => {
    const d = buildDossie(
      contato({ custom: { headline: "Gerente de logística", city: "Campinas", "state or province": "São Paulo" } }),
      undefined,
      [],
    );
    expect(d.fatos.length).toBeGreaterThanOrEqual(3);
    expect(fatosFortes(d)).toEqual([]);
    expect(dossieFraco(d)).toBe(true);
  });

  it("separador de headline não conta como palavra e item do perfil cortado na origem é descartado", () => {
    const d = buildDossie(
      contato({
        custom: {
          headline: "Coordenador de Logística - Logística e Transporte - Frota",
          "summarize linkedin profile":
            "1. Over 14 years of experience in fleet management and logistics leadership roles.\n2. Expertise i...",
        },
      }),
      undefined,
      [],
    );
    expect(d.fatos.filter((f) => f.id.startsWith("perfil-")).map((f) => f.id)).toEqual(["perfil-1"]);
    expect(fatosFortes(d).map((f) => f.id)).toEqual(["perfil-1"]);
    expect(dossieFraco(d)).toBe(true);
  });

  it("um fato forte só não basta, e fato de cadastro longo não conta como forte", () => {
    const d = buildDossie(
      contato({
        custom: { summary: "Responsável por reduzir o tempo de doca e reorganizar o recebimento da unidade." },
      }),
      {
        ...EMPRESA,
        descricao: undefined,
        custom: {},
        local: "Distrito Industrial de Campinas, São Paulo, Brazil, América do Sul",
      },
      [],
    );
    expect(fatosFortes(d).map((f) => f.id)).toEqual(["sobre"]);
    expect(dossieFraco(d)).toBe(true);
  });
});

describe("referências a fatos", () => {
  const d = buildDossie(contato(), EMPRESA, []);

  it("cargo e empresa são fatos de cadastro: citáveis, nunca fortes", () => {
    expect(fato(d, "cargo")).toEqual({ id: "cargo", fonte: "contact.cargo", texto: "Cargo: Gerente de logística" });
    expect(fato(d, "empresa")).toEqual({
      id: "empresa",
      fonte: "contact.empresa",
      texto: "Empresa: Transportes Aurora",
    });
    expect(fatosFortes(d).some((f) => f.id === "cargo" || f.id === "empresa")).toBe(false);
  });

  it("resolve o id do fato e também o campo de origem, como carta escrita em sessão cita", () => {
    expect(resolverFato("sobre", d)).toEqual(["sobre"]);
    expect(resolverFato("summary", d)).toEqual(["sobre"]);
    expect(resolverFato("custom.summary", d)).toEqual(["sobre"]);
    expect(resolverFato("cargo", d)).toEqual(["cargo"]);
    expect(resolverFato("empresa.descricao", d)).toEqual(["empresa-descricao"]);
    expect(resolverFato("empresa.custom.segmento_motivo", d)).toEqual(["empresa-contexto"]);
    expect(resolverFato("summarize linkedin profile", d)).toEqual(["perfil-1", "perfil-2"]);
    expect(resolverFato("city", d)).toEqual(["local"]);
  });

  it("referência que não aponta para fato nenhum não resolve", () => {
    expect(resolverFato("premio-2025", d)).toEqual([]);
    expect(resolverFato("case do galpão (GUIA-COPY.md)", d)).toEqual([]);
    expect(resolverFato("empresa.custom.notas_enriquecimento", d)).toEqual([]);
    expect(resolverFato("  ", d)).toEqual([]);
  });

  it("normalizarFatosUsados troca campo por id, não repete e mantém o que não casa para o revisor acusar", () => {
    expect(normalizarFatosUsados(["summary", "sobre", "cargo", "empresa.descricao", "premio-2025"], d)).toEqual([
      "sobre",
      "cargo",
      "empresa-descricao",
      "premio-2025",
    ]);
  });
});

describe("vida pessoal e item quebrado ficam fora do dossiê", () => {
  it("corta o trecho com família e mantém o profissional", async () => {
    const { semVidaPessoal } = await import("@/lib/outbound/dossie");
    expect(semVidaPessoal("Controller | Pai do Pedro e da Ana | FP&A")).toBe("Controller | FP&A");
    expect(semVidaPessoal("Gestor de frota há 14 anos. Casado e pai de dois. Foco em custo.")).toBe(
      "Gestor de frota há 14 anos. | Foco em custo.",
    );
    expect(semVidaPessoal("Diretor financeiro com foco em consolidação")).toBe(
      "Diretor financeiro com foco em consolidação",
    );
  });
  it("reconhece resumo cortado e resto de JSON", async () => {
    const { itemTruncadoOuQuebrado } = await import("@/lib/outbound/dossie");
    expect(itemTruncadoOuQuebrado('{"1":"Over 14 years","2":"Expertise in c')).toBe(true);
    expect(itemTruncadoOuQuebrado("Expertise in contr...")).toBe(true);
    expect(itemTruncadoOuQuebrado("Over 14 years of experience in fleet management")).toBe(false);
  });
});

describe("colunas da planilha nova do Clay (CLAY-PLANILHA §6)", () => {
  const base = {
    id: "c-alias",
    nome: "Marina",
    sobrenome: "Exemplo",
    cargo: "Controller",
    email: "marina@example.com",
    empresa: "Acme Distribuidora",
    status: "active",
    verification: "ok",
    importBatchId: "b1",
    createdAt: "2026-12-01T00:00:00Z",
  };
  it("lê o Sobre pela coluna About, o estado pela coluna State e o início no cargo", async () => {
    const { buildDossie } = await import("@/lib/outbound/dossie");
    const d = buildDossie(
      {
        ...base,
        custom: {
          about: "Lidero a controladoria de um grupo de distribuição com três centros e fechamento mensal consolidado.",
          state: "São Paulo",
          city: "Campinas",
          "current job start date": "março de 2023",
        },
      } as never,
      undefined,
      [],
    );
    const porId = new Map(d.fatos.map((f) => [f.id, f]));
    expect(porId.get("sobre")?.fonte).toBe("custom.about");
    expect(porId.get("local")?.texto).toContain("São Paulo");
    expect(porId.get("inicio-cargo")?.texto).toBe("No cargo atual desde março de 2023");
  });
  it("post e notícia do Clay entram com fonte reconhecível", async () => {
    const { buildDossie } = await import("@/lib/outbound/dossie");
    const d = buildDossie(
      {
        ...base,
        custom: {
          "person recent post":
            "Escrevi sobre como reduzimos o tempo de fechamento do mês de dez para seis dias úteis.",
          "company news": "A Acme Distribuidora inaugurou um novo centro de distribuição em Campinas em outubro.",
        },
      } as never,
      undefined,
      [],
    );
    const fontes = d.fatos.map((f) => f.fonte).join(" ");
    expect(fontes).toMatch(/custom\.post:person recent post/);
    expect(fontes).toMatch(/custom\.noticia:company news/);
  });
});
