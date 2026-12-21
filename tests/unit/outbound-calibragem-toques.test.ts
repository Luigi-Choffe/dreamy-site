// @vitest-environment node
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { entradaDoRascunho, fluxoInicial, passo } from "../../src/app/interno/outbound/calibrar/fluxo";
import {
  aplicarAvaliacoes,
  avaliacaoDe,
  comoAvaliador,
  leituraPorToque,
  preferencias,
  relatorioDePreferencias,
  validarAvaliacao,
  validarOperacoes,
} from "../../src/lib/outbound/calibragem";
import { openStore } from "../../src/lib/outbound/store";
import type { Letter, LetterAvaliacao, LetterToque } from "../../src/lib/outbound/types";

/**
 * Veredito rápido do t2 e do t3 no Calibrador (PRD-PROSPECT §14, melhoria 5).
 * Dados INVENTADOS: nenhuma pessoa, empresa ou carta real.
 */

const DIR_DA_ACTION = mkdtempSync(path.join(tmpdir(), "calibrar-toques-"));

vi.mock("@/lib/outbound/auth", () => ({
  requireSession: async () => ({ email: "avaliador@teste.local" }),
}));
vi.mock("@/app/interno/outbound/data", () => ({
  demoDir: () => DIR_DA_ACTION,
}));

beforeAll(() => {
  process.env.OUTBOUND_DATABASE_URL = "";
  process.env.OUTBOUND_STORE_DIR = DIR_DA_ACTION;
});

const T1: LetterToque = { id: "t1", offsetDays: 0, assunto: "armazéns", corpo: "Marina, consegue falar na terça?" };
const T2: LetterToque = { id: "t2", offsetDays: 4, assunto: "Re: armazéns", corpo: "Marina, volto rapidinho nisso." };
const T3: LetterToque = { id: "t3", offsetDays: 6, assunto: "Re: armazéns", corpo: "Marina, último recado daqui." };

function carta(id: string, toques: LetterToque[] = [T1, T2, T3], over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "calibragem-toques",
    contactId: `c-${id}`,
    estrategia: "recado",
    motivo: "Cuida de três armazéns.",
    fatosUsados: [],
    toques,
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-08T10:00:00.000Z",
    ...over,
  };
}

function nota(
  veredito: LetterAvaliacao["veredito"],
  toques?: LetterAvaliacao["toques"],
  extra: Partial<LetterAvaliacao> = {},
): LetterAvaliacao {
  return {
    veredito,
    motivos: [],
    ...(toques ? { toques } : {}),
    em: "2026-12-08T12:00:00.000Z",
    por: "avaliador@teste.local",
    ...extra,
  };
}

describe("validarAvaliacao com toques seguintes", () => {
  it("aceita t2 e t3 com veredito rápido e descarta valor vazio", () => {
    expect(validarAvaliacao({ veredito: "enviaria", motivos: [], toques: { t2: "nao_enviaria", t3: null } })).toEqual({
      veredito: "enviaria",
      motivos: [],
      toques: { t2: "nao_enviaria" },
    });
    expect(validarAvaliacao({ veredito: "enviaria", motivos: [], toques: {} })).toEqual({
      veredito: "enviaria",
      motivos: [],
    });
  });

  it("recusa t1 (que tem o veredito completo), toque desconhecido e veredito inválido, dizendo o que vale", () => {
    expect(() => validarAvaliacao({ veredito: "enviaria", motivos: [], toques: { t1: "enviaria" } })).toThrow(
      /t1.*Válidos: t2, t3, t4/,
    );
    expect(() => validarAvaliacao({ veredito: "enviaria", motivos: [], toques: { t5: "enviaria" } })).toThrow(/t5/);
    expect(validarAvaliacao({ veredito: "enviaria", motivos: [], toques: { t4: "nao_enviaria" } }).toques).toEqual({
      t4: "nao_enviaria",
    });
    expect(() => validarAvaliacao({ veredito: "enviaria", motivos: [], toques: { t2: "talvez" } })).toThrow(
      /Veredito do t2 inválido/,
    );
    expect(() => validarAvaliacao({ veredito: "enviaria", motivos: [], toques: ["t2"] })).toThrow(/fora do formato/);
  });

  it("passa pela lista de operações da tela", () => {
    const ops = validarOperacoes([{ letterId: "a", avaliacao: { veredito: "enviaria", toques: { t3: "enviaria" } } }]);
    expect(ops[0]?.avaliacao?.toques).toEqual({ t3: "enviaria" });
  });
});

describe("aplicarAvaliacoes com toques seguintes", () => {
  const carimbo = { por: "avaliador@teste.local", em: "2026-12-08T12:00:00.000Z" };

  it("grava o veredito por toque dentro da nota do avaliador, sem tocar na nota de outro", () => {
    const letters = [carta("a", [T1, T2, T3], { avaliacoes: { alicia: nota("nao_enviaria", { t2: "enviaria" }) } })];
    const r = aplicarAvaliacoes(
      letters,
      [
        {
          letterId: "a",
          avaliacao: { veredito: "enviaria", motivos: [], toques: { t2: "nao_enviaria", t3: "enviaria" } },
        },
      ],
      carimbo,
    );
    const a = r.rows[0] as Letter;
    expect(avaliacaoDe(a, "luigi")?.toques).toEqual({ t2: "nao_enviaria", t3: "enviaria" });
    expect(a.avaliacao?.toques).toEqual({ t2: "nao_enviaria", t3: "enviaria" });
    expect(avaliacaoDe(a, "alicia")?.toques).toEqual({ t2: "enviaria" });
  });

  it("descarta veredito de toque que a carta não tem (lote reimportado com menos toques)", () => {
    const r = aplicarAvaliacoes(
      [carta("a", [T1, T2])],
      [
        {
          letterId: "a",
          avaliacao: { veredito: "enviaria", motivos: [], toques: { t2: "enviaria", t3: "nao_enviaria" } },
        },
      ],
      carimbo,
    );
    expect(r.rows[0]?.avaliacao?.toques).toEqual({ t2: "enviaria" });
    const so = aplicarAvaliacoes(
      [carta("b", [T1])],
      [{ letterId: "b", avaliacao: { veredito: "enviaria", motivos: [], toques: { t2: "enviaria" } } }],
      carimbo,
    );
    expect("toques" in (so.rows[0]?.avaliacao ?? {})).toBe(false);
  });
});

describe("aprender por toque", () => {
  const letters = [
    carta("a", [T1, T2, T3], { avaliacao: nota("enviaria", { t2: "enviaria", t3: "nao_enviaria" }) }),
    carta("b", [T1, T2, T3], { avaliacao: nota("enviaria", { t2: "enviaria" }) }),
    carta("c", [T1, T2], { avaliacao: nota("nao_enviaria", { t2: "nao_enviaria" }) }),
    carta("d", [T1, T2, T3]),
  ];

  it("conta cada toque pelo próprio veredito: t1 completo, t2 e t3 rápidos", () => {
    const porToque = leituraPorToque(letters);
    expect(porToque.map((t) => [t.toque, t.cartas, t.avaliadas, t.enviaria])).toEqual([
      ["t1", 4, 3, 2],
      ["t2", 4, 3, 2],
      ["t3", 3, 1, 0],
    ]);
    expect(porToque[2]?.estimativa.sinalFraco).toBe(true);
  });

  it("aponta a carta em que o t1 passou e um seguinte não, e o relatório da CLI traz a seção por toque", () => {
    const p = preferencias(letters);
    expect(p.sequenciaPiora).toBe(1);
    const texto = relatorioDePreferencias(p);
    expect(texto).toMatch(/Por toque da sequência/);
    expect(texto).toMatch(/T3\s+0 de 1/);
    expect(texto).toMatch(/Em 1 carta o t1 passou e um toque seguinte não/);
    expect(texto).not.toMatch(/—/);
  });

  it("o t4 (PRD-PROSPECT §16) entra na leitura por toque e no relatório como o t2 e o t3", () => {
    const T4: LetterToque = {
      id: "t4",
      offsetDays: 7,
      assunto: "Re: armazéns",
      corpo: "Marina, faz sentido retomar no próximo trimestre?",
    };
    const com4 = [
      carta("a", [T1, T2, T3, T4], { avaliacao: nota("enviaria", { t4: "enviaria" }) }),
      carta("b", [T1, T2, T3, T4], { avaliacao: nota("enviaria", { t4: "nao_enviaria" }) }),
      carta("c", [T1, T2, T3]),
    ];
    const porToque = leituraPorToque(com4);
    expect(porToque.map((t) => [t.toque, t.cartas, t.avaliadas, t.enviaria])).toContainEqual(["t4", 2, 2, 1]);
    const texto = relatorioDePreferencias(preferencias(com4));
    expect(texto).toMatch(/t2, t3, t4 com veredito rápido/);
    expect(texto).toMatch(/T4\s+1 de 2/);
  });

  it("lote só com t1 não ganha seção por toque", () => {
    const p = preferencias([carta("x", [T1], { avaliacao: nota("enviaria") })]);
    expect(p.porToque.map((t) => t.toque)).toEqual(["t1"]);
    expect(relatorioDePreferencias(p)).not.toMatch(/Por toque/);
  });

  it("por avaliador: cada um vê os próprios vereditos de toque", () => {
    const duas = [
      carta("a", [T1, T2], {
        avaliacoes: { luigi: nota("enviaria", { t2: "enviaria" }), alicia: nota("enviaria", { t2: "nao_enviaria" }) },
      }),
    ];
    expect(leituraPorToque(comoAvaliador(duas, "luigi"))[1]?.enviaria).toBe(1);
    expect(leituraPorToque(comoAvaliador(duas, "alicia"))[1]?.enviaria).toBe(0);
  });
});

describe("fluxo do Calibrador: veredito rápido por toque", () => {
  it("só depois do veredito do t1; marca, troca e desmarca, gravando a nota inteira", () => {
    let f = fluxoInicial([{ id: "a" }, { id: "b" }]);
    expect(passo(f, { tipo: "vereditoToque", toque: "t2", veredito: "enviaria" }).fluxo).toBe(f);

    f = passo(f, { tipo: "veredito", veredito: "enviaria" }).fluxo;
    const p1 = passo(f, { tipo: "vereditoToque", toque: "t2", veredito: "nao_enviaria" });
    expect(p1.gravar).toEqual([
      { letterId: "a", avaliacao: { veredito: "enviaria", motivos: [], toques: { t2: "nao_enviaria" } } },
    ]);
    const p2 = passo(p1.fluxo, { tipo: "vereditoToque", toque: "t2", veredito: "nao_enviaria" });
    expect(p2.fluxo.rascunho.toques).toEqual({});
    expect(p2.gravar[0]?.avaliacao).toEqual({ veredito: "enviaria", motivos: [] });
  });

  it("trocar o veredito do t1 mantém os dos toques; Próxima leva tudo e o rever devolve", () => {
    let f = fluxoInicial([{ id: "a" }, { id: "b" }]);
    f = passo(f, { tipo: "veredito", veredito: "enviaria" }).fluxo;
    f = passo(f, { tipo: "vereditoToque", toque: "t3", veredito: "enviaria" }).fluxo;
    f = passo(f, { tipo: "veredito", veredito: "nao_enviaria" }).fluxo;
    expect(entradaDoRascunho(f.rascunho)).toEqual({
      veredito: "nao_enviaria",
      motivos: [],
      toques: { t3: "enviaria" },
    });
    const prox = passo(f, { tipo: "proxima" });
    expect(prox.gravar[0]?.avaliacao?.toques).toEqual({ t3: "enviaria" });
    expect(prox.fluxo.rascunho.toques).toEqual({});
    const rever = passo(prox.fluxo, { tipo: "rever", id: "a" });
    expect(rever.fluxo.rascunho.toques).toEqual({ t3: "enviaria" });
  });

  it("desfazer (voltar) a última carta traz a nota inteira de volta, toques incluídos, sem apagar nada", () => {
    let f = fluxoInicial([{ id: "a" }, { id: "b" }]);
    f = passo(f, { tipo: "veredito", veredito: "enviaria" }).fluxo;
    f = passo(f, { tipo: "vereditoToque", toque: "t2", veredito: "enviaria" }).fluxo;
    f = passo(f, { tipo: "proxima" }).fluxo;
    const desfeito = passo(f, { tipo: "desfazer" });
    expect(desfeito.gravar).toEqual([]);
    expect(desfeito.fluxo.rascunho).toMatchObject({ veredito: "enviaria", toques: { t2: "enviaria" } });
    // Nota só com vereditos (nada escrito): desfazer de novo aí sim tira a nota do store.
    expect(passo(desfeito.fluxo, { tipo: "desfazer" }).gravar).toEqual([{ letterId: "a", avaliacao: null }]);
  });

  it("o t4 também leva veredito rápido no fluxo", () => {
    let f = fluxoInicial([{ id: "a" }]);
    f = passo(f, { tipo: "veredito", veredito: "enviaria" }).fluxo;
    const p = passo(f, { tipo: "vereditoToque", toque: "t4", veredito: "nao_enviaria" });
    expect(p.gravar[0]?.avaliacao?.toques).toEqual({ t4: "nao_enviaria" });
  });

  it("a carta já avaliada abre com os toques no lugar", () => {
    const f = fluxoInicial([{ id: "a", avaliacao: { veredito: "enviaria", motivos: [], toques: { t2: "enviaria" } } }]);
    expect(f.avaliacoes.a?.toques).toEqual({ t2: "enviaria" });
  });
});

describe("gravarAvaliacoesAction com toques (store de arquivo temporário)", () => {
  it("grava e relê o veredito por toque", async () => {
    const { gravarAvaliacoesAction } = await import("../../src/app/interno/outbound/calibrar/actions");
    const store = openStore(DIR_DA_ACTION);
    await store.saveLetters([carta("a", [T1, T2, T3], { simulada: true })]);
    const fd = new FormData();
    fd.set(
      "operacoes",
      JSON.stringify([
        {
          letterId: "a",
          avaliacao: { veredito: "enviaria", motivos: [], toques: { t2: "enviaria", t3: "nao_enviaria" } },
        },
      ]),
    );
    fd.set("demo", "1");
    expect(await gravarAvaliacoesAction(fd)).toMatchObject({ ok: true, gravadas: 1 });
    const [a] = await store.letters();
    expect(a?.avaliacoes?.luigi?.toques).toEqual({ t2: "enviaria", t3: "nao_enviaria" });
    expect(a?.status).toBe("draft");

    const ruim = new FormData();
    ruim.set(
      "operacoes",
      JSON.stringify([{ letterId: "a", avaliacao: { veredito: "enviaria", toques: { t9: "x" } } }]),
    );
    ruim.set("demo", "1");
    expect(await gravarAvaliacoesAction(ruim)).toMatchObject({ ok: false, retentavel: false });
  });
});
