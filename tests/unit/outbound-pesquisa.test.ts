// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { dossieDoContato, selecionarCandidatos } from "../../src/lib/outbound/cartas-core";
import { buildDossie, dossieFraco, ehFatoForte, resolverFato } from "../../src/lib/outbound/dossie";
import {
  aplicarMesclas,
  dominioDoContato,
  ganchoDaPesquisa,
  lerArquivoDePesquisa,
  mapaDePesquisa,
  mesclarPesquisa,
  noticiaRecente,
  normalizarDominio,
  problemaDoTexto,
  type PesquisaDeEntrada,
} from "../../src/lib/outbound/pesquisa";
import { ALERTA_SEM_GANCHO, humanidadeHeuristica, revisar, temGanchoComFonte } from "../../src/lib/outbound/revisor";
import { openFileStore } from "../../src/lib/outbound/store";
import type { Company, Contact, Letter, LetterToque, Pesquisa } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
const AGORA = new Date("2026-12-08T12:00:00Z");
const DOMINIO = "aurora-exemplo.com.br";

function contato(over: Partial<Contact> = {}): Contact {
  return {
    id: "c-marina",
    email: `marina.albuquerque@${DOMINIO}`,
    nome: "Marina",
    sobrenome: "Albuquerque",
    cargo: "Gerente de controladoria",
    empresa: "Transportes Aurora",
    custom: { segmento: "controladoria" },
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
  dominio: DOMINIO,
  industria: "logística",
  custom: {},
  importBatchId: "b1",
  createdAt: "2026-12-01T12:00:00Z",
};

function pesquisa(fatos: Pesquisa["fatos"]): Pesquisa {
  return { id: DOMINIO, dominio: DOMINIO, empresa: "Transportes Aurora", fatos, atualizadoEm: AGORA.toISOString() };
}

const SITE = {
  id: "site-1",
  fonte: "site" as const,
  texto: "A Transportes Aurora inaugurou um segundo armazém em Campinas para atender a indústria farmacêutica.",
  url: `https://www.${DOMINIO}/sobre`,
  coletadoEm: AGORA.toISOString(),
};
const NOTICIA = {
  id: "noticia-1",
  fonte: "noticia" as const,
  texto: "Segundo o jornal regional, a empresa contratou 40 pessoas para a operação de fim de ano.",
  url: "https://jornal-exemplo.com.br/economia/aurora-contrata",
  data: "2026-10-20",
  coletadoEm: AGORA.toISOString(),
};
const NOTICIA_VELHA = {
  ...NOTICIA,
  id: "noticia-2",
  texto: "Em matéria de 2024, a empresa anunciou a compra de vinte caminhões elétricos para entregas urbanas.",
  data: "2024-05",
};

describe("domínio", () => {
  it("normaliza URL e rejeita o que não é domínio", () => {
    expect(normalizarDominio("https://www.Aurora-Exemplo.com.br/sobre?x=1")).toBe(DOMINIO);
    expect(normalizarDominio("Transportes Aurora")).toBe("");
    expect(normalizarDominio(undefined)).toBe("");
  });

  it("usa cadastro, depois empresa, depois e-mail corporativo; e-mail pessoal não vale", () => {
    expect(dominioDoContato(contato({ dominio: "outro-exemplo.com" }), EMPRESA)).toBe("outro-exemplo.com");
    expect(dominioDoContato(contato({ email: "x@gmail.com" }), EMPRESA)).toBe(DOMINIO);
    expect(dominioDoContato(contato(), undefined)).toBe(DOMINIO);
    expect(dominioDoContato(contato({ email: "marina@gmail.com" }), undefined)).toBe("");
  });
});

describe("noticiaRecente", () => {
  it("12 meses é o limite; só mês conta pelo fim do mês; sem data nunca é recente", () => {
    expect(noticiaRecente("2026-10-20", AGORA)).toBe(true);
    expect(noticiaRecente("2025-12-09", AGORA)).toBe(true);
    expect(noticiaRecente("2025-12-07", AGORA)).toBe(false);
    expect(noticiaRecente("2025-12", AGORA)).toBe(true);
    expect(noticiaRecente("2024-05", AGORA)).toBe(false);
    expect(noticiaRecente(undefined, AGORA)).toBe(false);
    expect(noticiaRecente("ontem", AGORA)).toBe(false);
  });
});

describe("problemaDoTexto", () => {
  it("aceita 1 a 2 frases em português", () => {
    expect(problemaDoTexto(SITE.texto)).toBeUndefined();
    expect(problemaDoTexto("A empresa tem 30 anos de mercado. Atende a Aurora Ltda. em três estados.")).toBeUndefined();
  });

  it("rejeita e-mail, telefone, link, texto longo, curto, com 3 frases ou em inglês", () => {
    expect(problemaDoTexto("Fale com o comercial em vendas@aurora-exemplo.com.br sobre a nova unidade.")).toMatch(
      /e-mail/,
    );
    expect(problemaDoTexto("A central de atendimento da empresa responde no (11) 91234-5678 todos os dias.")).toMatch(
      /telefone/,
    );
    expect(problemaDoTexto("A empresa abriu filial, ver https://aurora-exemplo.com.br/filial agora.")).toMatch(/link/);
    expect(problemaDoTexto("Empresa de logística.")).toMatch(/palavras/);
    expect(problemaDoTexto("Abriu filial em Campinas. Contratou 40 pessoas. Comprou caminhões novos.")).toMatch(
      /3 frases/,
    );
    expect(
      problemaDoTexto("The company is a leader in logistics and has warehouses in the region of Campinas."),
    ).toMatch(/inglês/);
    expect(problemaDoTexto("a ".repeat(250))).toMatch(/caracteres/);
  });

  it("intervalo de anos e número grande não são telefone", () => {
    expect(problemaDoTexto("Entre 2019 2024 a empresa movimentou 1.200.000 toneladas de carga.")).toBeUndefined();
  });
});

describe("lerArquivoDePesquisa", () => {
  const arquivo = {
    pesquisas: [
      {
        dominio: `https://www.${DOMINIO}`,
        empresa: "Transportes Aurora",
        fatos: [
          { fonte: "site", texto: SITE.texto, url: SITE.url },
          { fonte: "noticia", texto: NOTICIA.texto, url: NOTICIA.url, data: NOTICIA.data },
          { fonte: "noticia", texto: NOTICIA.texto, url: NOTICIA.url },
          { fonte: "site", texto: SITE.texto, url: "https://jornal-exemplo.com.br/x" },
          { fonte: "linkedin-empresa", texto: SITE.texto, url: "https://www.linkedin.com/in/marina-000" },
          { fonte: "blog", texto: SITE.texto, url: SITE.url },
          { fonte: "site", texto: SITE.texto, url: "" },
          { fonte: "noticia", texto: NOTICIA.texto, url: NOTICIA.url, data: "2027-05-01" },
        ],
      },
      { dominio: "sem dominio", empresa: "X", fatos: [] },
      { dominio: "vazia-exemplo.com", empresa: "Vazia", fatos: [] },
    ],
  };

  it("aceita o fato bom e rejeita cada fato ruim com motivo acionável", () => {
    const lido = lerArquivoDePesquisa(arquivo, AGORA);
    expect(lido.pesquisas).toHaveLength(1);
    expect(lido.pesquisas[0]?.dominio).toBe(DOMINIO);
    expect(lido.pesquisas[0]?.fatos.map((f) => f.fonte)).toEqual(["site", "noticia"]);
    const erros = lido.rejeitados.map((r) => r.erro);
    expect(erros).toEqual([
      expect.stringMatching(/notícia sem data/),
      expect.stringMatching(/fora de aurora-exemplo/),
      expect.stringMatching(/linkedin.com\/company/),
      expect.stringMatching(/fonte "blog" inválida/),
      expect.stringMatching(/url ausente/),
      expect.stringMatching(/no futuro/),
      expect.stringMatching(/domínio "sem dominio" inválido/),
      expect.stringMatching(/sem fatos/),
    ]);
  });

  it("aceita a lista direto e lança em formato desconhecido", () => {
    expect(lerArquivoDePesquisa(arquivo.pesquisas, AGORA).pesquisas).toHaveLength(1);
    expect(() => lerArquivoDePesquisa({ empresas: [] }, AGORA)).toThrow(/Formato inválido/);
  });
});

describe("mesclarPesquisa", () => {
  const entrada: PesquisaDeEntrada = {
    dominio: DOMINIO,
    empresa: "Transportes Aurora",
    fatos: [
      { fonte: "site", texto: SITE.texto, url: SITE.url },
      { fonte: "noticia", texto: NOTICIA.texto, url: NOTICIA.url, data: NOTICIA.data },
    ],
  };

  it("numera por fonte, não duplica texto e preserva ids já guardados", () => {
    const primeira = mesclarPesquisa(undefined, entrada, AGORA);
    expect(primeira.pesquisa.fatos.map((f) => f.id)).toEqual(["site-1", "noticia-1"]);
    expect(primeira.pesquisa.id).toBe(DOMINIO);

    const depois = new Date("2026-12-09T12:00:00Z");
    const segunda = mesclarPesquisa(
      primeira.pesquisa,
      {
        ...entrada,
        fatos: [
          { ...entrada.fatos[0]!, texto: `${SITE.texto.toUpperCase()}` },
          { fonte: "site", texto: "A empresa atende clientes de varejo em quatro estados do Sudeste.", url: SITE.url },
        ],
      },
      depois,
    );
    expect(segunda.repetidos).toBe(1);
    expect(segunda.novos.map((f) => f.id)).toEqual(["site-2"]);
    expect(segunda.pesquisa.fatos.map((f) => f.id)).toEqual(["site-1", "noticia-1", "site-2"]);
    expect(segunda.pesquisa.fatos[0]?.coletadoEm).toBe(AGORA.toISOString());

    const trocada = mesclarPesquisa(segunda.pesquisa, { ...entrada, fatos: [entrada.fatos[1]!] }, depois, true);
    expect(trocada.pesquisa.fatos.map((f) => f.id)).toEqual(["noticia-1"]);
  });

  it("aplicarMesclas troca só as empresas tocadas", () => {
    const outra = { ...pesquisa([SITE]), id: "outra-exemplo.com", dominio: "outra-exemplo.com" };
    const nova = pesquisa([NOTICIA]);
    expect(aplicarMesclas([outra, pesquisa([SITE])], [nova])).toEqual([outra, nova]);
    expect(aplicarMesclas([outra], [nova])).toEqual([outra, nova]);
  });
});

describe("buildDossie com pesquisa", () => {
  it("acrescenta os fatos com id, fonte pesquisa.<fonte>, data e recência; sem link", () => {
    const d = buildDossie(contato(), EMPRESA, [], pesquisa([SITE, NOTICIA, NOTICIA_VELHA]), AGORA);
    const site = d.fatos.find((f) => f.id === "site-1");
    // Primeiro fato e nenhum marcado: é o gancho (convenção dos dados gravados antes do campo).
    expect(site).toEqual({ id: "site-1", fonte: "pesquisa.site", texto: SITE.texto, gancho: true });
    expect(d.fatos.find((f) => f.id === "noticia-1")).toMatchObject({
      fonte: "pesquisa.noticia",
      data: "2026-10-20",
      recente: true,
    });
    expect(d.fatos.find((f) => f.id === "noticia-2")).toMatchObject({ data: "2024-05", recente: false });
    expect(JSON.stringify(d)).not.toMatch(/https?:|jornal-exemplo/);
    expect(ehFatoForte(site!)).toBe(true);
  });

  it("aplica a mesma redação de PII (sobrenome do contato sai do texto)", () => {
    const comNome = { ...SITE, texto: "A diretora Marina Albuquerque assumiu a nova unidade de Campinas este ano." };
    const d = buildDossie(contato(), EMPRESA, [], pesquisa([comNome]), AGORA);
    const f = d.fatos.find((x) => x.id === "site-1");
    expect(f?.texto).toContain("Marina");
    expect(f?.texto).not.toContain("Albuquerque");
  });

  it("tira o lead da fila sem gancho e muda o hash", () => {
    const sem = buildDossie(contato(), EMPRESA, [], undefined, AGORA);
    const com = buildDossie(contato(), EMPRESA, [], pesquisa([SITE, NOTICIA]), AGORA);
    expect(dossieFraco(sem)).toBe(true);
    expect(dossieFraco(com)).toBe(false);
    expect(com.hash).not.toBe(sem.hash);
  });

  it("resolverFato acha o fato pela fonte ('noticia', 'pesquisa.site')", () => {
    const d = buildDossie(contato(), EMPRESA, [], pesquisa([SITE, NOTICIA]), AGORA);
    expect(resolverFato("noticia", d)).toEqual(["noticia-1"]);
    expect(resolverFato("pesquisa.site", d)).toEqual(["site-1"]);
  });

  it("dossieDoContato e selecionarCandidatos casam a pesquisa pelo domínio do e-mail", () => {
    const c = contato();
    const ps = [pesquisa([SITE, NOTICIA])];
    expect(dossieDoContato(c, [c], [], ps).fatos.map((f) => f.id)).toContain("noticia-1");
    const base = { contacts: [c], companies: [], enrollments: [], letters: [], lote: "l1" };
    expect(selecionarCandidatos(base).semGancho).toHaveLength(1);
    expect(selecionarCandidatos({ ...base, pesquisas: ps }).entram).toHaveLength(1);
  });
});

describe("revisor: notícia recente", () => {
  function toque(corpo: string): LetterToque {
    return { id: "t1", offsetDays: 0, assunto: "segundo armazém", corpo };
  }
  const corpo = (frase: string) =>
    `Fala Marina, tudo bem?\n\n${frase} Aí pensei que dá para o cliente acompanhar o estoque sozinho.\n\nPodemos falar uns 30 minutos sobre isso?`;

  it('"notícia recente" só com fato de notícia dos últimos 12 meses', () => {
    const d = buildDossie(contato(), EMPRESA, [], pesquisa([NOTICIA, NOTICIA_VELHA]), AGORA);
    const texto = corpo("Vi uma notícia recente sobre as contratações de vocês.");
    const comRecente = humanidadeHeuristica({ toques: [toque(texto)], fatosUsados: ["noticia-1"] }, d);
    expect(comRecente.problemas.join(" ")).not.toMatch(/recente|post ou notícia/);
    const comVelha = humanidadeHeuristica({ toques: [toque(texto)], fatosUsados: ["noticia-2"] }, d);
    expect(comVelha.problemas.join(" ")).toMatch(/chama de recente/);
    const semRecente = humanidadeHeuristica(
      { toques: [toque(corpo("Vi uma notícia sobre a compra de caminhões de vocês."))], fatosUsados: ["noticia-2"] },
      d,
    );
    expect(semRecente.problemas.join(" ")).not.toMatch(/recente|post ou notícia/);
  });
});

describe("mapaDePesquisa", () => {
  it("agrupa contatos ativos por domínio, conta quem não tem domínio e põe sem pesquisa primeiro", () => {
    const contacts = [
      contato(),
      contato({ id: "c-2", nome: "Otávio", email: `otavio@${DOMINIO}` }),
      contato({ id: "c-3", email: "beto@outra-exemplo.com", empresa: "Outra", custom: { segmento: "logística" } }),
      contato({ id: "c-4", email: "ana@gmail.com" }),
      contato({ id: "c-5", email: "x@inativa-exemplo.com", status: "suppressed" }),
    ];
    const mapa = mapaDePesquisa({
      contacts,
      companies: [EMPRESA],
      pesquisas: [{ ...pesquisa([SITE]), id: "outra-exemplo.com", dominio: "outra-exemplo.com" }],
      empresaDoContato: (c) => (c.email.endsWith(DOMINIO) ? EMPRESA : undefined),
    });
    expect(mapa.semDominio).toBe(1);
    expect(mapa.empresas.map((e) => [e.dominio, e.contatos, e.fatos])).toEqual([
      [DOMINIO, 2, 0],
      ["outra-exemplo.com", 1, 1],
    ]);
    const filtrado = mapaDePesquisa({
      contacts,
      companies: [EMPRESA],
      pesquisas: [],
      empresaDoContato: () => undefined,
      segmento: "logistica",
    });
    expect(filtrado.empresas.map((e) => e.dominio)).toEqual(["outra-exemplo.com"]);
  });
});

describe("store: coleção pesquisas", () => {
  it("lê vazia e grava/relê em arquivo", async () => {
    const store = openFileStore(mkdtempSync(path.join(tmpdir(), "pesquisas-")));
    expect(await store.pesquisas()).toEqual([]);
    const p = pesquisa([SITE]);
    await store.savePesquisas([p]);
    expect(await store.pesquisas()).toEqual([p]);
  });
});

describe("gancho da pesquisa e data de qualquer fonte", () => {
  const POST_DA_PAGINA = {
    id: "linkedin-empresa-1",
    fonte: "linkedin-empresa" as const,
    texto: "A página da empresa anunciou a abertura de vagas para a nova operação de cross docking.",
    url: "https://www.linkedin.com/company/aurora-exemplo/posts",
    data: "2026-11-05",
    coletadoEm: AGORA.toISOString(),
  };
  const VAGAS_DO_MES = {
    ...SITE,
    id: "site-2",
    texto: "O site lista vagas de conferente e de analista de estoque abertas em dezembro para Campinas.",
    data: "2026-12",
  };

  it("site e página do LinkedIn com data levam data e recência para o dossiê, mantendo a fonte", () => {
    const d = buildDossie(contato(), EMPRESA, [], pesquisa([SITE, POST_DA_PAGINA, VAGAS_DO_MES]), AGORA);
    expect(d.fatos.find((f) => f.id === "linkedin-empresa-1")).toMatchObject({
      fonte: "pesquisa.linkedin-empresa",
      data: "2026-11-05",
      recente: true,
    });
    expect(d.fatos.find((f) => f.id === "site-2")).toMatchObject({
      fonte: "pesquisa.site",
      data: "2026-12",
      recente: true,
    });
  });

  it("gancho marcado vale sobre o primeiro fato; sem marcado, vale o primeiro", () => {
    expect(ganchoDaPesquisa(pesquisa([SITE, NOTICIA]))?.id).toBe("site-1");
    expect(ganchoDaPesquisa(pesquisa([SITE, { ...NOTICIA, gancho: true }]))?.id).toBe("noticia-1");
    expect(ganchoDaPesquisa(undefined)).toBeUndefined();
    const d = buildDossie(contato(), EMPRESA, [], pesquisa([SITE, { ...NOTICIA, gancho: true }]), AGORA);
    expect(d.fatos.filter((f) => f.gancho).map((f) => f.id)).toEqual(["noticia-1"]);
  });

  it("gravar aceita gancho: true, recusa gancho que não é booleano e troca o gancho antigo", () => {
    const lido = lerArquivoDePesquisa(
      {
        pesquisas: [
          {
            dominio: DOMINIO,
            empresa: "Transportes Aurora",
            fatos: [
              { fonte: "site", texto: VAGAS_DO_MES.texto, url: VAGAS_DO_MES.url, data: "2026-12", gancho: true },
              { fonte: "site", texto: SITE.texto, url: SITE.url, gancho: "sim" },
            ],
          },
        ],
      },
      AGORA,
    );
    expect(lido.pesquisas[0]?.fatos).toEqual([
      { fonte: "site", texto: VAGAS_DO_MES.texto, url: VAGAS_DO_MES.url, data: "2026-12", gancho: true },
    ]);
    expect(lido.rejeitados[0]?.erro).toContain("gancho precisa ser true ou false");

    const antes = pesquisa([{ ...SITE, gancho: true }]);
    const depois = mesclarPesquisa(antes, lido.pesquisas[0]!, AGORA);
    expect(depois.pesquisa.fatos.map((f) => [f.id, f.gancho ?? false])).toEqual([
      ["site-1", false],
      ["site-2", true],
    ]);
    // Fato que já existia e volta marcado: a marca passa para ele.
    const remarcado = mesclarPesquisa(depois.pesquisa, {
      dominio: DOMINIO,
      empresa: "Transportes Aurora",
      fatos: [{ fonte: "site", texto: SITE.texto, url: SITE.url, gancho: true }],
    });
    expect(ganchoDaPesquisa(remarcado.pesquisa)?.id).toBe("site-1");
    expect(remarcado.pesquisa.fatos.filter((f) => f.gancho)).toHaveLength(1);
  });

  it("revisor: carta que usa o gancho não leva alerta; carta só com o 'Sobre' leva, apontando o gancho", () => {
    const d = buildDossie(
      contato({
        custom: {
          segmento: "controladoria",
          summary: "Lidera a controladoria de três unidades e fechou o orçamento do ano em outubro.",
        },
      }),
      EMPRESA,
      [],
      pesquisa([SITE, NOTICIA]),
      AGORA,
    );
    const toque: LetterToque = {
      id: "t1",
      offsetDays: 0,
      assunto: "o armazém de Campinas",
      corpo:
        "Oi Marina, tudo bem?\n\nVi no site que vocês abriram o segundo armazém em Campinas. Faz sentido conversar na quinta ou na sexta?\n\nAbraço",
    };
    const carta = (fatosUsados: string[]): Letter => ({
      id: "l1",
      lote: "x",
      contactId: "c-marina",
      estrategia: "S1",
      motivo: "Armazém novo.",
      fatosUsados,
      toques: [toque],
      status: "draft",
      model: "sessao",
      dossieHash: d.hash,
      createdAt: AGORA.toISOString(),
    });
    expect(temGanchoComFonte(carta(["site-1"]), d)).toBe(true);
    expect(temGanchoComFonte(carta(["noticia-1"]), d)).toBe(true);
    const semGancho = revisar(carta(["sobre"]), d, []);
    expect(temGanchoComFonte(carta(["sobre"]), d)).toBe(false);
    expect(semGancho.alertas[0]).toContain('não usa o gancho da pesquisa da empresa ("site-1")');
    expect(revisar(carta(["site-1"]), d, []).alertas).toEqual([]);
    expect(semGancho.alertas).not.toContain(ALERTA_SEM_GANCHO);
  });

  it('"vi o post de vocês" passa com fato da página da empresa no LinkedIn', () => {
    const d = buildDossie(contato(), EMPRESA, [], pesquisa([POST_DA_PAGINA, SITE]), AGORA);
    const h = humanidadeHeuristica(
      {
        fatosUsados: ["linkedin-empresa-1"],
        toques: [
          {
            id: "t1",
            offsetDays: 0,
            assunto: "as vagas novas",
            corpo:
              "Oi Marina, tudo bem? Vi um post de vocês sobre as vagas do cross docking. Consegue conversar na quinta?",
          },
        ],
      },
      d,
    );
    expect(h.problemas.filter((p) => p.includes("post"))).toEqual([]);
  });
});
