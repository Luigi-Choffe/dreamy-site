import { describe, expect, it } from "vitest";
import { META_DO_PILOTO } from "../../src/lib/outbound/meta-central";
import {
  coberturaDePesquisa,
  filaDeCartas,
  funil,
  leadsAptosSemCarta,
  lerEscopo,
  lerPeriodo,
  placarDaCarta,
  proximasAcoes,
  rodadasDeCalibragem,
  segundaDaSemana,
  tendencia,
  totaisDoEscopo,
  veredito,
  type CartaParaQualidade,
  type EntradaDasAcoes,
  type PlacarData,
} from "../../src/lib/outbound/placar-core";
import type { Deal, InboxItem, Reply, SendRecord } from "../../src/lib/outbound/types";

/** Placar da Central (PRD-PROSPECT §4, §9, §13). Dados INVENTADOS. */

const FUSO = "-03:00";
const AGORA = new Date("2026-12-09T15:00:00-03:00");
const DIA = 86_400_000;
const diasAtras = (n: number, hora = 10) => new Date(AGORA.getTime() - n * DIA + (hora - 15) * 3_600_000).toISOString();

let seq = 0;
function envio(contactId: string, quando: string, opts: Partial<SendRecord> = {}): SendRecord {
  seq += 1;
  return {
    id: `s${seq}`,
    enrollmentId: `e-${contactId}`,
    contactId,
    campaignSlug: "molde",
    stepId: "e1",
    idempotencyKey: `k${seq}`,
    status: "delivered",
    sentAt: quando,
    ...opts,
  };
}
const carta = (contactId: string, quando: string, opts: Partial<SendRecord> = {}) =>
  envio(contactId, quando, {
    canal: "mailbox",
    letterId: `l-${contactId}`,
    campaignSlug: "cartas:lote",
    status: "sent",
    ...opts,
  });

function resposta(
  contactId: string,
  quando: string,
  classificacao?: InboxItem["classificacao"],
): PlacarData["inbox"][number] {
  return { contactId, tipo: "resposta", recebidaEm: quando, ...(classificacao ? { classificacao } : {}) };
}
function reply(
  contactId: string,
  quando: string,
  classification: Reply["classification"],
): PlacarData["replies"][number] {
  return { contactId, classification, receivedAt: quando };
}
function reuniao(contactId: string, quando: string): Pick<Deal, "contactId" | "stageHistory"> {
  return { contactId, stageHistory: [{ stage: "reuniao_marcada", at: quando, by: "luigi" }] };
}

function dados(p: Partial<PlacarData>): PlacarData {
  return { sends: [], replies: [], inbox: [], deals: [], ...p };
}

/** 1.444 e-mails do molde, 2 respostas, 1 interessado, 0 reuniões: a linha de base real. */
function moldeAntigo(): SendRecord[] {
  const s: SendRecord[] = [];
  for (let i = 0; i < 1444; i += 1) s.push(envio(`m${i % 700}`, diasAtras(60 + (i % 30))));
  return s;
}

describe("totaisDoEscopo e a comparação com o molde", () => {
  it("separa carta única de molde e conta por 100 enviados", () => {
    const d = dados({
      sends: [...moldeAntigo(), carta("c1", diasAtras(10)), carta("c2", diasAtras(10)), carta("c1", diasAtras(5))],
      replies: [
        reply("m1", diasAtras(50), "interested"),
        reply("m2", diasAtras(50), "negative"),
        reply("m3", diasAtras(50), "ooo"),
      ],
      inbox: [resposta("c1", diasAtras(4), "interested")],
      deals: [reuniao("c1", diasAtras(2))],
    });
    const molde = totaisDoEscopo(d, "molde");
    expect(molde).toMatchObject({ enviados: 1444, respostas: 2, interessados: 1, reunioes: 0 });
    expect(molde.respostasPor100).toBeCloseTo(0.1385, 3);
    const cartas = totaisDoEscopo(d, "cartas");
    expect(cartas).toMatchObject({ enviados: 3, leads: 2, respostas: 1, interessados: 1, reunioes: 1 });
    expect(cartas.reunioesPor100).toBeCloseTo(33.33, 1);
    expect(totaisDoEscopo(d, "tudo")).toMatchObject({ enviados: 1447, respostas: 3, reunioes: 1 });
  });

  it("não conta envio agendado, falho ou cancelado, e taxa sem envio é null", () => {
    const d = dados({
      sends: [
        carta("c1", diasAtras(1), { status: "pending" }),
        carta("c2", diasAtras(1), { status: "failed" }),
        envio("m1", diasAtras(1), { status: "scheduled" }),
        envio("m2", diasAtras(1), { status: "canceled" }),
      ],
    });
    expect(totaisDoEscopo(d, "cartas")).toMatchObject({ enviados: 0, leads: 0, respostasPor100: null });
    expect(totaisDoEscopo(d, "molde").enviados).toBe(0);
  });

  it("resposta antes do primeiro envio fica de fora; depois da carta vai para a carta", () => {
    const d = dados({
      sends: [envio("x", diasAtras(40)), carta("x", diasAtras(10))],
      replies: [reply("x", diasAtras(50), "interested"), reply("x", diasAtras(30), "negative")],
      inbox: [resposta("x", diasAtras(5))],
    });
    expect(totaisDoEscopo(d, "molde")).toMatchObject({ respostas: 1, interessados: 0 });
    expect(totaisDoEscopo(d, "cartas")).toMatchObject({ respostas: 1, interessados: 0 });
  });

  it("conta cada pessoa uma vez, mesmo com várias respostas", () => {
    const d = dados({
      sends: [carta("c1", diasAtras(10))],
      inbox: [resposta("c1", diasAtras(9)), resposta("c1", diasAtras(8), "interested")],
      replies: [reply("c1", diasAtras(8), "interested")],
    });
    expect(totaisDoEscopo(d, "cartas")).toMatchObject({ respostas: 1, interessados: 1 });
  });
});

describe("placarDaCarta: ritmo esperado", () => {
  it("lead conta inteiro depois de 21 dias e pela metade aos 10,5", () => {
    const d = dados({ sends: [carta("a", diasAtras(30, 15)), carta("b", diasAtras(10.5, 15))] });
    const p = placarDaCarta(d, AGORA);
    expect(p.leadsMaduros).toBeCloseTo(1.5, 5);
    expect(p.interessados.esperado).toBeCloseTo((META_DO_PILOTO.interessados / META_DO_PILOTO.leads) * 1.5, 6);
    expect(p.leads).toEqual({ atual: 2, meta: 200, esperado: 2 });
  });

  it("calcula o bounce só das cartas", () => {
    const d = dados({
      sends: [
        carta("a", diasAtras(3), { status: "bounced" }),
        carta("b", diasAtras(3)),
        envio("m", diasAtras(90), { status: "bounced" }),
      ],
    });
    const p = placarDaCarta(d, AGORA);
    expect(p.enviados).toBe(2);
    expect(p.bounceRate).toBe(0.5);
  });
});

describe("veredito", () => {
  const meta = { ...META_DO_PILOTO, leads: 100, interessados: 2, reunioes: 1, diasDeMaturacao: 21 };
  /** n leads com carta há `dias` dias; os primeiros `int` interessados e `reu` com reunião. */
  function cenario(n: number, dias: number, int = 0, reu = 0, bounces = 0): PlacarData {
    const sends: SendRecord[] = [];
    const inbox: PlacarData["inbox"][number][] = [];
    const deals: Array<Pick<Deal, "contactId" | "stageHistory">> = [];
    for (let i = 0; i < n; i += 1) {
      sends.push(carta(`c${i}`, diasAtras(dias), i < bounces ? { status: "bounced" } : {}));
      if (i < int) inbox.push(resposta(`c${i}`, diasAtras(dias - 1), "interested"));
      if (i < reu) deals.push(reuniao(`c${i}`, diasAtras(dias - 2)));
    }
    return dados({ sends, inbox, deals });
  }

  it("sem carta enviada: sem placar, com a linha de base do molde na frase", () => {
    const v = veredito(placarDaCarta(dados({}), AGORA, meta), { molde: { enviados: 1444, respostas: 2, reunioes: 0 } });
    expect(v.estado).toBe("sem-placar");
    expect(v.porque).toContain("1.444 e-mails enviados, 2 respostas e 0 reuniões");
  });

  it("breaker manda em tudo", () => {
    expect(veredito(placarDaCarta(cenario(50, 30, 5, 2), AGORA, meta), { breaker: true }).estado).toBe("ruim");
  });

  it("bounce acima do teto com amostra mínima é vermelho; com amostra pequena não decide", () => {
    expect(veredito(placarDaCarta(cenario(40, 30, 3, 1, 2), AGORA, meta)).titulo).toBe("Bounce alto");
    expect(veredito(placarDaCarta(cenario(10, 30, 3, 1, 2), AGORA, meta)).estado).toBe("bom");
  });

  it("reunião no ritmo é verde e o porquê traz os números", () => {
    const v = veredito(placarDaCarta(cenario(100, 30, 0, 1), AGORA, meta));
    expect(v.estado).toBe("bom");
    expect(v.porque).toContain("1 reunião marcada contra 1 esperada");
  });

  it("interessados no ritmo também é verde", () => {
    expect(veredito(placarDaCarta(cenario(100, 30, 2), AGORA, meta)).estado).toBe("bom");
  });

  it("pouco volume maduro e nenhum interessado: cedo para julgar", () => {
    const v = veredito(placarDaCarta(cenario(20, 30), AGORA, meta));
    expect(v.estado).toBe("cedo");
    expect(v.porque).toContain("20 leads alcançados");
  });

  it("metade do ritmo ou mais é amarelo; menos é vermelho", () => {
    // 200 leads maduros com meta de 2 em 100: esperados 4
    expect(veredito(placarDaCarta(cenario(200, 30, 2), AGORA, meta)).estado).toBe("atencao");
    expect(veredito(placarDaCarta(cenario(200, 30, 1), AGORA, meta)).estado).toBe("ruim");
    expect(veredito(placarDaCarta(cenario(200, 30, 0), AGORA, meta)).titulo).toBe("Fora do ritmo");
  });
});

describe("funil por coorte", () => {
  const d = dados({
    sends: [
      carta("novo1", diasAtras(2)),
      carta("novo2", diasAtras(3), { status: "bounced" }),
      carta("velho", diasAtras(20)),
      carta("velho", diasAtras(2)),
      envio("molde", diasAtras(2)),
    ],
    inbox: [resposta("novo1", diasAtras(1), "interested"), resposta("velho", diasAtras(1))],
    deals: [reuniao("novo1", diasAtras(0.5))],
  });

  it("7 dias pega só quem recebeu o primeiro e-mail no período", () => {
    const f = funil(d, "cartas", "7d", AGORA, FUSO);
    expect(f.etapas.map((e) => e.n)).toEqual([2, 1, 1, 1, 1]);
    expect(f.etapas[1]?.daAnterior).toBe(0.5);
    expect(f.etapas[0]?.daAnterior).toBeNull();
    expect(f.emails).toBe(2);
    expect(f.desde).toBe("2026-12-03");
  });

  it("tudo pega a coorte inteira; escopo tudo junta molde", () => {
    expect(funil(d, "cartas", "tudo", AGORA, FUSO).etapas[0]?.n).toBe(3);
    expect(funil(d, "tudo", "30d", AGORA, FUSO).etapas[0]?.n).toBe(4);
  });
});

describe("tendência", () => {
  it("7 dias é por dia; 30 dias é por semana começando na segunda", () => {
    const d = dados({ sends: [carta("a", diasAtras(1)), carta("b", diasAtras(1)), carta("c", diasAtras(12))] });
    const t7 = tendencia(d, "cartas", "7d", AGORA, FUSO);
    expect(t7.granularidade).toBe("dia");
    expect(t7.pontos).toHaveLength(7);
    expect(t7.pontos.at(-2)).toMatchObject({ inicio: "2026-12-08", enviados: 2 });
    const t30 = tendencia(d, "cartas", "30d", AGORA, FUSO);
    expect(t30.granularidade).toBe("semana");
    // O primeiro ponto começa no primeiro dia do período (30 dias atrás), e não na segunda anterior a ele.
    expect(t30.pontos[0]?.inicio).toBe("2026-11-10");
    expect(t30.pontos.reduce((n, p) => n + p.enviados, 0)).toBe(3);
  });

  it("tudo começa na semana do primeiro envio e respeita o teto de semanas", () => {
    const d = dados({ sends: [envio("m", diasAtras(400))] });
    const t = tendencia(d, "molde", "tudo", AGORA, FUSO);
    expect(t.pontos.length).toBeLessThanOrEqual(26);
    expect(tendencia(dados({}), "cartas", "tudo", AGORA, FUSO).pontos).toHaveLength(1);
  });

  it("segunda da semana", () => {
    expect(segundaDaSemana("2026-12-09")).toBe("2026-12-07");
    expect(segundaDaSemana("2026-12-07")).toBe("2026-12-07");
    expect(segundaDaSemana("2026-12-13")).toBe("2026-12-07");
  });
});

describe("qualidade antes do envio", () => {
  const nota = (veredito: "enviaria" | "nao_enviaria") => ({ veredito, motivos: [], em: "2026-12-08", por: "x" });
  function cal(lote: string, i: number, extra: Partial<CartaParaQualidade> = {}): CartaParaQualidade {
    return {
      lote,
      status: "draft",
      simulada: true,
      createdAt: `2026-12-0${lote.endsWith("1") ? 1 : 2}T00:00:${String(i % 60).padStart(2, "0")}Z`,
      ...extra,
    };
  }

  it("rodadas por avaliador: 11 de 50 da rodada 1, rodada 2 esperando", () => {
    const r1 = Array.from({ length: 50 }, (_, i) =>
      cal("calibragem-01", i, { avaliacao: nota(i < 11 ? "enviaria" : "nao_enviaria") }),
    );
    const r2 = Array.from({ length: 50 }, (_, i) =>
      cal("calibragem-02", i, i < 5 ? { avaliacoes: { alicia: nota("enviaria") } } : {}),
    );
    const real = [{ lote: "lote-a", status: "draft" as const, createdAt: "2026-12-05" }];
    const rodadas = rodadasDeCalibragem([...r2, ...r1, ...real]);
    expect(rodadas.map((r) => r.lote)).toEqual(["calibragem-01", "calibragem-02"]);
    expect(rodadas[0]).toMatchObject({ total: 50, esperando: false, faltam: 0 });
    expect(rodadas[0]?.avaliadores).toEqual([
      { avaliador: "luigi", rotulo: "Luigi", avaliadas: 50, enviaria: 11, taxa: 0.22 },
    ]);
    expect(rodadas[1]).toMatchObject({ esperando: true, faltam: 45 });
  });

  it("fila de cartas reais por status, com lote esperando aprovação", () => {
    const f = filaDeCartas([
      { lote: "a", status: "draft" },
      { lote: "a", status: "draft" },
      { lote: "b", status: "draft" },
      { lote: "b", status: "enviada" },
      { lote: "b", status: "reprovada" },
      { lote: "cal", status: "draft", simulada: true },
    ]);
    expect(f.porStatus).toEqual({ draft: 3, aprovada: 0, reprovada: 1, enviada: 1 });
    expect(f.total).toBe(5);
    expect(f.simuladas).toBe(1);
    expect(f.lotesEsperandoAprovacao).toEqual([
      { lote: "a", draft: 2 },
      { lote: "b", draft: 1 },
    ]);
  });

  it("cobertura de pesquisa conta notícia recente à parte", () => {
    const c = coberturaDePesquisa(
      {
        empresas: [
          { dominio: "a.com", fatos: 2 },
          { dominio: "b.com", fatos: 1 },
          { dominio: "c.com", fatos: 0 },
        ],
        semDominio: 4,
      },
      [
        {
          dominio: "a.com",
          fatos: [{ id: "noticia-1", fonte: "noticia", texto: "x", url: "https://a", data: "2026-11", coletadoEm: "" }],
        },
        {
          dominio: "b.com",
          fatos: [{ id: "noticia-1", fonte: "noticia", texto: "x", url: "https://b", data: "2023-01", coletadoEm: "" }],
        },
      ] as never,
      AGORA,
    );
    expect(c).toEqual({ empresas: 3, comPesquisa: 2, comNoticiaRecente: 1, semPesquisa: 1, semDominio: 4 });
  });

  it("cobertura: fato datado recente de site ou da página no LinkedIn também conta como recente", () => {
    const c = coberturaDePesquisa(
      {
        empresas: [
          { dominio: "a.com", fatos: 1 },
          { dominio: "b.com", fatos: 1 },
        ],
        semDominio: 0,
      },
      [
        {
          dominio: "a.com",
          fatos: [{ id: "site-1", fonte: "site", texto: "x", url: "https://a.com", data: "2026-12", coletadoEm: "" }],
        },
        {
          dominio: "b.com",
          fatos: [{ id: "site-1", fonte: "site", texto: "x", url: "https://b.com", coletadoEm: "" }],
        },
      ] as never,
      AGORA,
    );
    expect(c.comNoticiaRecente).toBe(1);
  });

  it("leads aptos: ativos, sem envio e sem carta real", () => {
    const n = leadsAptosSemCarta(
      [
        { id: "a", status: "active" },
        { id: "b", status: "active" },
        { id: "c", status: "active" },
        { id: "d", status: "excluded" },
      ],
      [{ contactId: "a" }],
      [
        { contactId: "b", simulada: false },
        { contactId: "c", simulada: true },
      ],
    );
    expect(n).toBe(1);
    const inscrito = leadsAptosSemCarta([{ id: "c", status: "active" }], [], [], [{ contactId: "c" }]);
    expect(inscrito).toBe(0);
  });
});

describe("próxima ação", () => {
  const base: EntradaDasAcoes = {
    interessadosEsperando: 0,
    outrasRespostasEsperando: 0,
    breaker: false,
    vigiaAtrasado: false,
    vigiaNuncaLeu: false,
    ultimoCicloFalhou: false,
    lotesEsperandoAprovacao: [],
    calibragemEsperando: [],
    empresasSemPesquisa: 0,
    leadsAptos: 40,
    operador: "Luigi",
  };

  it("interessado esperando vem antes de tudo", () => {
    const a = proximasAcoes({
      ...base,
      interessadosEsperando: 2,
      vigiaAtrasado: true,
      lotesEsperandoAprovacao: [{ lote: "l1", draft: 30 }],
    });
    expect(a.map((x) => x.id)).toEqual(["interessados", "vigia", "aprovar-l1"]);
    expect(a[0]?.titulo).toBe("Responder 2 interessados");
    expect(a[2]?.comando).toContain("--lote l1");
  });

  it("base vazia pede planilha; com base, pede pesquisa", () => {
    expect(proximasAcoes({ ...base, leadsAptos: 0, empresasSemPesquisa: 9 }).map((x) => x.id)).toEqual(["planilha"]);
    const [poucos] = proximasAcoes({ ...base, leadsAptos: 3 });
    expect(poucos?.detalhe).toContain("Só 3 leads novos");
    expect(proximasAcoes({ ...base, leadsAptos: 40, empresasSemPesquisa: 9 }).map((x) => x.id)).toEqual(["pesquisa"]);
  });

  it("calibragem esperando aponta para o Calibrador do lote", () => {
    const [a] = proximasAcoes({ ...base, calibragemEsperando: [{ lote: "calibragem-02", faltam: 50, total: 50 }] });
    expect(a?.href).toBe("/interno/outbound/calibrar?lote=calibragem-02");
  });

  it("sem pendência devolve lista vazia (a tela diz que está em dia)", () => {
    expect(proximasAcoes(base)).toEqual([]);
  });
});

describe("parâmetros da URL", () => {
  it("valor desconhecido cai no padrão", () => {
    expect(lerEscopo("molde")).toBe("molde");
    expect(lerEscopo("x")).toBe("cartas");
    expect(lerPeriodo("7d")).toBe("7d");
    expect(lerPeriodo(undefined)).toBe("30d");
  });
});

describe("números que mentiam (revisão do console)", () => {
  const dados = (d: Partial<PlacarData>): PlacarData =>
    ({ sends: [], replies: [], inbox: [], deals: [], ...d }) as PlacarData;
  const resposta = (contactId: string, quando: string, mais: Partial<InboxItem> = {}): InboxItem =>
    ({ id: `i-${contactId}`, contactId, sendId: "s", tipo: "resposta", recebidaEm: quando, ...mais }) as InboxItem;

  it("a resposta que o time manda ao lead pela Central não é e-mail nem lead do molde", () => {
    const daCarta = carta("c1", diasAtras(3));
    const aoLead = envio("c1", diasAtras(1), { canal: "mailbox", stepId: "resposta", status: "sent" });
    const d = dados({ sends: [daCarta, aoLead], inbox: [resposta("c1", diasAtras(2))] });
    expect(totaisDoEscopo(d, "molde")).toMatchObject({ enviados: 0, leads: 0 });
    expect(totaisDoEscopo(d, "cartas")).toMatchObject({ enviados: 1, leads: 1 });
    expect(tendencia(d, "molde", "7d", AGORA, FUSO).pontos.reduce((n, p) => n + p.enviados, 0)).toBe(0);
  });

  it('"fora do escritório" na caixa não conta como resposta de gente', () => {
    const d = dados({
      sends: [carta("c1", diasAtras(3)), carta("c2", diasAtras(3))],
      inbox: [resposta("c1", diasAtras(2), { classificacao: "ooo" }), resposta("c2", diasAtras(2))],
    });
    expect(totaisDoEscopo(d, "cartas").respostas).toBe(1);
  });

  it("molde: vale o horário agendado do e-mail, e a resposta rápida não some", () => {
    const e1 = envio("c9", "2026-12-03T12:05:10.000Z", { scheduledAt: "2026-12-02T16:00:00-03:00" });
    const rapida = {
      id: "r",
      contactId: "c9",
      campaignSlug: "molde",
      classification: "interested",
      receivedAt: "2026-12-02T23:00:00.000Z",
    } as Reply;
    expect(totaisDoEscopo(dados({ sends: [e1], replies: [rapida] }), "molde").respostas).toBe(1);
  });

  it("nenhuma etapa do funil passa de 100% da anterior, mesmo com bounce num toque seguinte de quem respondeu", () => {
    const d = dados({
      sends: [
        carta("c1", diasAtras(6)),
        carta("c1", diasAtras(3), { stepId: "t2", status: "bounced" }),
        carta("c2", diasAtras(6)),
      ],
      inbox: [resposta("c1", diasAtras(5)), resposta("c2", diasAtras(5))],
    });
    const f = funil(d, "cartas", "tudo", AGORA, FUSO);
    for (const e of f.etapas) if (e.daAnterior !== null) expect(e.daAnterior, e.id).toBeLessThanOrEqual(1);
    expect(f.etapas.find((e) => e.id === "entregues")?.n).toBe(2);
  });

  it("tendência de 30 dias não soma o que aconteceu antes dos 30 dias", () => {
    // 09/12 menos 29 dias = 10/11 (terça). O envio de 09/11 (segunda da mesma semana) fica de fora.
    const d = dados({ sends: [carta("a", "2026-11-09T15:00:00.000Z"), carta("b", "2026-11-11T15:00:00.000Z")] });
    const t = tendencia(d, "cartas", "30d", AGORA, FUSO);
    expect(t.pontos.reduce((n, p) => n + p.enviados, 0)).toBe(1);
  });
});
