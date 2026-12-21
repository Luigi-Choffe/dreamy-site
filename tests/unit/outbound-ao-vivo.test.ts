import { describe, expect, it } from "vitest";
import {
  CURSOR_DO_COMECO,
  cursorDe,
  derivarEventos,
  eventosDepois,
  type EventoAoVivo,
  lerCursor,
  redigirLinha,
  type FonteAoVivo,
} from "../../src/lib/outbound/ao-vivo-core";
import {
  aplicarLayout,
  chaveDoLayout,
  colide,
  DISTANCIA_MINIMA_PX,
  faixaDaLargura,
  lerLayout,
  LIMITES_DO_PALCO,
  passoDaSeta,
  posicionar,
  serializarLayout,
  type LayoutDoPalco,
} from "../../src/lib/outbound/palco-core";

/** Ao vivo (etapa 6): eventos derivados do store, cursor, arrastar e layout salvo. Dados INVENTADOS. */

function fonte(parcial: Partial<FonteAoVivo> = {}): FonteAoVivo {
  return {
    letters: [],
    sends: [],
    inbox: [],
    demands: [],
    tasks: [],
    pesquisas: [],
    activities: [],
    ensinamentos: [],
    ...parcial,
  };
}

const carta = (id: string, lote: string, createdAt: string, extra: object = {}) => ({
  id,
  lote,
  createdAt,
  ...extra,
});

describe("derivarEventos", () => {
  it("agrupa cartas importadas por lote e minuto, com a contagem no id", () => {
    const eventos = derivarEventos(
      fonte({
        letters: [
          carta("a1", "lote-x", "2026-12-11T10:00:01Z"),
          carta("a2", "lote-x", "2026-12-11T10:00:40Z"),
          carta("b1", "lote-y", "2026-12-11T11:00:00Z"),
        ],
      }),
    );
    const importadas = eventos.filter((e) => e.tipo === "carta_importada");
    expect(importadas).toHaveLength(2);
    expect(importadas[0]).toMatchObject({
      agente: "verbo",
      para: "mork",
      texto: "2 cartas importadas no lote lote-x",
      em: "2026-12-11T10:00:40.000Z",
    });
    expect(importadas[0]!.id).toMatch(/:2$/);
    expect(importadas[1]!.texto).toBe("1 carta importada no lote lote-y");
  });

  it("deriva enviada (para Ações), crítica com média, aprovada e pesquisa", () => {
    const eventos = derivarEventos(
      fonte({
        letters: [
          carta("c1", "lote-z", "2026-12-01T10:00:00Z", {
            aprovadaEm: "2026-12-02T10:00:00Z",
            critica: { nota: 8, em: "2026-12-03T10:00:00Z" },
          }),
          carta("c2", "lote-z", "2026-12-01T10:00:00Z", { critica: { nota: 6, em: "2026-12-03T10:00:20Z" } }),
        ] as FonteAoVivo["letters"],
        sends: [
          { id: "s1", letterId: "c1", sentAt: "2026-12-04T10:00:00Z", status: "sent" },
          { id: "s2", letterId: "c2", sentAt: "2026-12-04T10:00:00Z", status: "pending" },
          { id: "s3", sentAt: "2026-12-04T10:00:00Z", status: "sent" },
        ],
        pesquisas: [{ id: "p1", empresa: "Fulwood Engenharia", atualizadoEm: "2026-12-05T10:00:00Z" }],
      }),
    );
    expect(eventos.find((e) => e.tipo === "carta_enviada")).toMatchObject({
      para: "acoes",
      texto: "1 carta enviada do lote lote-z",
    });
    expect(eventos.find((e) => e.tipo === "critica")?.texto).toBe(
      "MIRA deu nota a 2 cartas do lote lote-z (média 7,0)",
    );
    expect(eventos.find((e) => e.tipo === "carta_aprovada")?.agente).toBe("mork");
    expect(eventos.find((e) => e.tipo === "pesquisa")).toMatchObject({
      agente: "garimpo",
      texto: "THAO pesquisou Fulwood Engenharia",
    });
  });

  it("resposta nova só para resposta e descadastro; classificada com o rótulo", () => {
    const eventos = derivarEventos(
      fonte({
        inbox: [
          { id: "i1", tipo: "resposta", registradaEm: "2026-12-06T10:00:00Z" },
          { id: "i2", tipo: "bounce", registradaEm: "2026-12-06T11:00:00Z" },
          {
            id: "i3",
            tipo: "resposta",
            registradaEm: "2026-12-06T12:00:00Z",
            classificacao: "interested",
            classificadaEm: "2026-12-06T13:00:00Z",
          },
        ],
      }),
    );
    expect(eventos.filter((e) => e.tipo === "resposta_nova")).toHaveLength(2);
    expect(eventos.find((e) => e.tipo === "resposta_nova")?.href).toBe("/interno/outbound/central#respostas");
    expect(eventos.find((e) => e.tipo === "resposta_classificada")?.texto).toBe(
      "TAY classificou uma resposta: interessado",
    );
  });

  it("demanda criada vai do MORK para a cadeira; concluída é da cadeira; sem PII no título", () => {
    const eventos = derivarEventos(
      fonte({
        demands: [
          {
            id: "d1",
            title: "Pesquisar a empresa de ana@exemplo.com.br",
            kind: "leads",
            status: "concluida",
            createdAt: "2026-12-07T10:00:00Z",
            doneAt: "2026-12-07T12:00:00Z",
            createdBy: "operador@exemplo.com",
          },
        ],
      }),
    );
    const criada = eventos.find((e) => e.tipo === "demanda_criada")!;
    expect(criada).toMatchObject({ agente: "mork", para: "garimpo" });
    expect(criada.texto).toContain("[contato]");
    expect(JSON.stringify(eventos)).not.toContain("@");
    expect(eventos.find((e) => e.tipo === "demanda_concluida")?.agente).toBe("garimpo");
  });

  it("toque no LinkedIn, pausa e retomada, ajuste e ensinamento", () => {
    const eventos = derivarEventos(
      fonte({
        tasks: [
          { id: "t1", kind: "toque-previo", status: "concluida", doneAt: "2026-12-08T10:00:00Z" },
          { id: "t2", kind: "toque-previo", status: "aberta" },
        ],
        activities: [
          { id: "a1", summary: "Envio de cartas pausado pelo console (luigi).", at: "2026-12-08T11:00:00Z" },
          { id: "a2", summary: "Envio de cartas retomado pela CLI.", at: "2026-12-08T12:00:00Z" },
          { id: "a3", summary: "Briefing do dia gerado.", at: "2026-12-08T13:00:00Z" },
        ],
        ajustes: {
          historico: [
            { em: "2026-12-08T14:00:00Z", por: "x", agente: "mira", campo: "corte" },
            { em: "2026-12-08T14:00:00Z", por: "x", agente: "mira", campo: "pesos" },
          ],
        },
        ensinamentos: [{ id: "e1", em: "2026-12-08T15:00:00Z", por: "alicia", agente: "verbo", tipo: "regra" }],
      }),
    );
    expect(eventos.map((e) => e.tipo)).toEqual(["linkedin", "pausa", "retomada", "ajuste", "ensinamento"]);
    expect(eventos.find((e) => e.tipo === "ajuste")?.texto).toBe("2 ajustes salvos no MIRA");
    expect(eventos.find((e) => e.tipo === "ensinamento")?.texto).toBe("Alicia ensinou ao NIX (regra)");
  });

  it("ignora datas inválidas e redige e-mail, link e telefone", () => {
    expect(derivarEventos(fonte({ letters: [carta("x", "l", "não é data")] }))).toEqual([]);
    expect(redigirLinha("fale com a@b.com em https://x.com ou +55 11 91234-5678")).toBe(
      "fale com [contato] em [link] ou [telefone]",
    );
    expect(redigirLinha("a".repeat(100), 10)).toHaveLength(10);
  });
});

describe("cursor e eventosDepois", () => {
  const eventos = derivarEventos(
    fonte({
      letters: [
        carta("a", "l1", "2026-12-11T10:00:00Z"),
        carta("b", "l2", "2026-12-11T10:05:00Z"),
        carta("c", "l3", "2026-12-11T10:10:00Z"),
      ],
    }),
  );

  it("sem cursor: nada novo, cursor no último e os recentes", () => {
    const r = eventosDepois(eventos, null);
    expect(r.eventos).toEqual([]);
    expect(r.recentes).toHaveLength(3);
    expect(r.cursor).toBe(cursorDe(eventos[2]!));
  });

  it("com cursor: só o que veio depois, em ordem", () => {
    const r = eventosDepois(eventos, cursorDe(eventos[0]!));
    expect(r.eventos.map((e) => e.texto)).toEqual(["1 carta importada no lote l2", "1 carta importada no lote l3"]);
    expect(r.recentes).toBeUndefined();
  });

  it("rajada maior que o limite: os mais recentes, cursor no fim", () => {
    const r = eventosDepois(eventos, cursorDe(eventos[0]!), 1);
    expect(r.eventos).toHaveLength(1);
    expect(r.eventos[0]!.texto).toContain("l3");
    expect(r.cursor).toBe(cursorDe(eventos[2]!));
  });

  it("mesmo instante: o id desempata", () => {
    const iguais = derivarEventos(
      fonte({
        letters: [carta("a", "la", "2026-12-11T10:00:00Z"), carta("b", "lb", "2026-12-11T10:00:00Z")],
      }),
    );
    const r = eventosDepois(iguais, cursorDe(iguais[0]!));
    expect(r.eventos).toHaveLength(1);
    expect(r.eventos[0]!.texto).toContain("lb");
  });

  it("cursor inválido vira primeira leitura; cursor à frente devolve o atual sem eventos", () => {
    expect(lerCursor("lixo")).toBeNull();
    expect(lerCursor("2026-12-11T10:00:00Z|ok:1")).toEqual({ em: "2026-12-11T10:00:00Z", id: "ok:1" });
    expect(eventosDepois(eventos, "lixo").recentes).toHaveLength(3);
    const futuro = eventosDepois(eventos, "2027-01-01T00:00:00Z|x");
    expect(futuro.eventos).toEqual([]);
    expect(futuro.cursor).toBe(cursorDe(eventos[2]!));
  });
});

describe("arrastar no palco", () => {
  const dims = { w: 360, h: 720 };
  const layout: LayoutDoPalco = { mork: { x: 50, y: 11 }, verbo: { x: 22, y: 35 }, garimpo: { x: 78, y: 35 } };

  it("limita dentro da lente", () => {
    const p = posicionar("garimpo", { x: 140, y: -20 }, layout, dims);
    expect(p.x).toBe(LIMITES_DO_PALCO.xMax);
    expect(p.y).toBeGreaterThanOrEqual(LIMITES_DO_PALCO.yMin);
  });

  it("solto em cima de outro corpo, desliza até a distância mínima", () => {
    const p = posicionar("garimpo", { x: 23, y: 36 }, layout, dims);
    expect(colide("garimpo", p, layout, dims)).toBe(false);
    const dist = Math.hypot(((p.x - 22) / 100) * dims.w, ((p.y - 35) / 100) * dims.h);
    expect(dist).toBeGreaterThanOrEqual(DISTANCIA_MINIMA_PX - 1);
  });

  it("canto sem espaço: fica onde estava", () => {
    const apertado = { w: 60, h: 60 };
    const p = posicionar("garimpo", { x: 50, y: 50 }, layout, apertado);
    expect(p).toEqual(layout.garimpo);
  });

  it("setas movem 2% (Shift, 5%) e outras teclas não", () => {
    expect(passoDaSeta({ x: 50, y: 50 }, "ArrowLeft")).toEqual({ x: 48, y: 50 });
    expect(passoDaSeta({ x: 50, y: 50 }, "ArrowDown", true)).toEqual({ x: 50, y: 55 });
    expect(passoDaSeta({ x: 50, y: 50 }, "a")).toBeNull();
  });
});

describe("layout salvo por pessoa e largura", () => {
  const padrao: LayoutDoPalco = { mork: { x: 50, y: 11 }, verbo: { x: 22, y: 35 } };

  it("faixas de largura e chave por pessoa (sem e-mail)", () => {
    expect(faixaDaLargura(390)).toBe("celular");
    expect(faixaDaLargura(800)).toBe("tablet");
    expect(faixaDaLargura(1440)).toBe("desktop");
    expect(faixaDaLargura(1920)).toBe("largo");
    expect(chaveDoLayout("a1b2c3", "celular")).toBe("aquario:palco:v1:a1b2c3:celular");
    expect(chaveDoLayout("ana@x.com", "desktop")).toBe("aquario:palco:v1:anon:desktop");
    expect(chaveDoLayout("a1b2c3", "celular")).not.toBe(chaveDoLayout("a1b2c3", "desktop"));
  });

  it("salva só a diferença do padrão; restaurar = nada a salvar", () => {
    expect(serializarLayout(padrao, padrao)).toBeNull();
    const texto = serializarLayout({ ...padrao, verbo: { x: 30, y: 40 } }, padrao);
    expect(JSON.parse(texto!)).toEqual({ verbo: { x: 30, y: 40 } });
    expect(aplicarLayout(padrao, lerLayout(texto, ["mork", "verbo"]))).toEqual({
      mork: { x: 50, y: 11 },
      verbo: { x: 30, y: 40 },
    });
  });

  it("lê com defesa: lixo, slug desconhecido e fora dos limites", () => {
    expect(lerLayout("{", ["verbo"])).toBeNull();
    expect(lerLayout("[]", ["verbo"])).toBeNull();
    expect(lerLayout(JSON.stringify({ intruso: { x: 1, y: 1 } }), ["verbo"])).toBeNull();
    expect(lerLayout(JSON.stringify({ verbo: { x: "1", y: 2 } }), ["verbo"])).toBeNull();
    expect(lerLayout(JSON.stringify({ verbo: { x: -50, y: 500 } }), ["verbo"])).toEqual({
      verbo: { x: LIMITES_DO_PALCO.xMin, y: LIMITES_DO_PALCO.yMax },
    });
  });
});

describe("cursor do ao vivo: o que fazia o palco parar de receber eventos", () => {
  const evento = (id: string, em: string) =>
    ({ id, em, tipo: "carta_importada", agente: "verbo", texto: "x" }) as EventoAoVivo;

  it("id com espaço e acento (nome de lote) não invalida o cursor", () => {
    const antigo = evento("carta_importada:lote de março:1", "2026-12-20T10:00:00.000Z");
    const novo = evento("carta_importada:lote de março:2", "2026-12-20T10:05:00.000Z");
    const primeira = eventosDepois([antigo], null);
    expect(lerCursor(primeira.cursor)).toEqual({ em: antigo.em, id: "carta_importada:lote de março:1" });
    const segunda = eventosDepois([antigo, novo], primeira.cursor);
    expect(segunda.eventos.map((e) => e.id)).toEqual(["carta_importada:lote de março:2"]);
  });

  it("store sem evento nenhum: o primeiro evento da vida é encenado na leitura seguinte", () => {
    const vazio = eventosDepois([], null);
    expect(vazio.cursor).toBe(CURSOR_DO_COMECO);
    const primeiro = evento("resposta_nova:a:1", "2026-12-21T09:00:00.000Z");
    expect(eventosDepois([primeiro], vazio.cursor).eventos.map((e) => e.id)).toEqual(["resposta_nova:a:1"]);
  });
});
