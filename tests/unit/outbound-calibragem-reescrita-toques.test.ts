// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  ensinadoNoLote,
  entradaDoRascunho,
  faixaDoToque,
  fluxoInicial,
  passo,
  type Fluxo,
} from "../../src/app/interno/outbound/calibrar/fluxo";
import { lerCorpoGuardado } from "../../src/app/interno/outbound/calibrar/memoria-local";
import {
  aplicarAvaliacoes,
  avaliacaoDe,
  avisosDaReescrita,
  cartaReescrita,
  comoAvaliador,
  compararAvaliadores,
  identidadesDe,
  LIMITE_CORPO_DO_TOQUE,
  preferencias,
  relatorioDeComparacao,
  relatorioDePreferencias,
  resumoPorLote,
  toquesReescritos,
  validarAvaliacao,
  validarVersoesDosToques,
} from "../../src/lib/outbound/calibragem";
import { dadosDaDoacao, kgDoados } from "../../src/lib/outbound/temporada";
import type { Letter, LetterAvaliacao, LetterToque } from "../../src/lib/outbound/types";

/**
 * "Eu escreveria assim" também do t2 ao t4 (Calibrador, carta única).
 * Dados INVENTADOS: nenhuma pessoa, empresa ou carta real.
 */

const T1: LetterToque = {
  id: "t1",
  offsetDays: 0,
  assunto: "armazéns da Aurora",
  corpo: "Fala Marina, tudo bem?\n\nVi que a Transportes Aurora centralizou o recebimento.\n\nPodemos falar?",
};
const T2: LetterToque = {
  id: "t2",
  offsetDays: 3,
  assunto: "Re: armazéns da Aurora",
  corpo: "Marina, volto nisso porque a Aurora cresceu. Faz sentido?",
};
const T3: LetterToque = {
  id: "t3",
  offsetDays: 4,
  assunto: "Re: armazéns da Aurora",
  corpo: "Marina, um exemplo concreto do que vimos em outro galpão. Posso mandar?",
};
const T4: LetterToque = {
  id: "t4",
  offsetDays: 5,
  assunto: "Re: armazéns da Aurora",
  corpo: "Marina, encerro por aqui. Se fizer sentido depois, é só responder.",
};

function carta(id: string, over: Partial<Letter> = {}): Letter {
  return {
    id,
    lote: "reescrita-toques",
    contactId: `c-${id}`,
    estrategia: "recado",
    motivo: "Cuida de três armazéns.",
    fatosUsados: [],
    toques: [T1, T2, T3, T4],
    status: "draft",
    model: "sessao",
    dossieHash: "h",
    createdAt: "2026-12-08T10:00:00.000Z",
    ...over,
  };
}

function nota(veredito: LetterAvaliacao["veredito"], extra: Partial<LetterAvaliacao> = {}): LetterAvaliacao {
  return { veredito, motivos: [], em: "2026-12-08T12:00:00.000Z", por: "avaliador@teste.local", ...extra };
}

const CARIMBO = { por: "dev@local", em: "2026-12-09T10:00:00.000Z" };

describe("formato e validação (zod)", () => {
  it("aceita corpo por toque, limpa espaços e quebras do Windows", () => {
    const v = validarAvaliacao({
      veredito: "nao_enviaria",
      motivos: [],
      versoesDosToques: { t2: { corpo: "  Marina, curto.\r\nSó isso.  " }, t4: null },
    });
    expect(v.versoesDosToques).toEqual({ t2: { corpo: "Marina, curto.\nSó isso." } });
  });

  it("nota antiga sem reescrita de toque segue lendo igual (campo ausente, não vazio)", () => {
    const v = validarAvaliacao({ veredito: "enviaria", motivos: [], versaoLuigi: { assunto: "a", corpo: "b" } });
    expect(v).not.toHaveProperty("versoesDosToques");
    expect(v.versaoLuigi).toEqual({ assunto: "a", corpo: "b" });
    expect(validarAvaliacao({ veredito: "enviaria", motivos: [], versoesDosToques: {} })).not.toHaveProperty(
      "versoesDosToques",
    );
  });

  it("recusa com erro acionável em pt-BR: toque desconhecido, assunto, vazio, longo demais", () => {
    expect(() => validarVersoesDosToques({ t1: { corpo: "x" } })).toThrow(/"t1" não leva reescrita.*t2, t3, t4/);
    expect(() => validarVersoesDosToques({ t3: { corpo: "x", assunto: "Re: y" } })).toThrow(/T3.*só o corpo/);
    expect(() => validarVersoesDosToques({ t2: { corpo: "   " } })).toThrow(/T2.*vazio/);
    expect(() => validarVersoesDosToques({ t4: { corpo: "x".repeat(LIMITE_CORPO_DO_TOQUE + 1) } })).toThrow(
      /T4.*passou de 3000 caracteres/,
    );
    expect(() => validarVersoesDosToques({ t2: { corpo: 42 } })).toThrow(/T2.*texto/);
    expect(() => validarVersoesDosToques("t2")).toThrow(/fora do formato/);
  });

  it("travessão é aviso, não erro", () => {
    const v = validarVersoesDosToques({ t3: { corpo: "Marina — um exemplo." } });
    expect(v.t3?.corpo).toBe("Marina — um exemplo.");
    expect(avisosDaReescrita("Marina — um exemplo.")).toHaveLength(1);
    expect(avisosDaReescrita("Marina, um exemplo.")).toEqual([]);
  });

  it("aplicarAvaliacoes grava por avaliador, descarta versão igual ao original e toque que a carta não tem", () => {
    const semT4 = carta("b", { toques: [T1, T2, T3] });
    const { rows } = aplicarAvaliacoes(
      [carta("a"), semT4],
      [
        {
          letterId: "a",
          avaliacao: {
            veredito: "nao_enviaria",
            motivos: [],
            versoesDosToques: { t2: { corpo: T2.corpo }, t3: { corpo: "Marina, posso mandar um exemplo?" } },
          },
        },
        {
          letterId: "b",
          avaliacao: { veredito: "enviaria", motivos: [], versoesDosToques: { t4: { corpo: "Encerro aqui." } } },
        },
      ],
      { ...CARIMBO, avaliador: "alicia" },
    );
    const a = avaliacaoDe(rows[0] as Letter, "alicia");
    expect(a?.versoesDosToques).toEqual({ t3: { corpo: "Marina, posso mandar um exemplo?" } });
    expect(avaliacaoDe(rows[1] as Letter, "alicia")).not.toHaveProperty("versoesDosToques");
    // A do Luigi não é tocada.
    expect(avaliacaoDe(rows[0] as Letter, "luigi")).toBeUndefined();
  });

  it("toquesReescritos e cartaReescrita: uma carta reescrita em qualquer toque conta uma vez", () => {
    expect(
      toquesReescritos(nota("enviaria", { versoesDosToques: { t4: { corpo: "x" }, t2: { corpo: "y" } } })),
    ).toEqual(["t2", "t4"]);
    expect(cartaReescrita(nota("enviaria"))).toBe(false);
    expect(cartaReescrita(nota("enviaria", { versoesDosToques: { t3: { corpo: "x" } } }))).toBe(true);
    const lote = resumoPorLote([
      carta("a", { avaliacao: nota("nao_enviaria", { versoesDosToques: { t2: { corpo: "x" }, t3: { corpo: "y" } } }) }),
      carta("b", { avaliacao: nota("nao_enviaria", { versaoLuigi: { assunto: "a", corpo: "b" } }) }),
      carta("c", { avaliacao: nota("enviaria") }),
    ]);
    expect(lote[0]?.versoes).toBe(2);
  });
});

describe("fluxo do Calibrador", () => {
  const cartas = [{ id: "a" }, { id: "b" }];
  const comVeredito = (): Fluxo => passo(fluxoInicial(cartas), { tipo: "veredito", veredito: "enviaria" }).fluxo;

  it("o editor de um toque só abre depois do veredito do t1", () => {
    const f = fluxoInicial(cartas);
    expect(passo(f, { tipo: "abrirEditor", toque: "t3" }).fluxo).toBe(f);
    const aberto = passo(comVeredito(), { tipo: "abrirEditor", toque: "t3" }).fluxo;
    expect(aberto.editando).toBe(true);
    expect(aberto.editandoToque).toBe("t3");
    // Atalhos e vereditos não agem com o editor aberto.
    expect(passo(aberto, { tipo: "vereditoToque", toque: "t2", veredito: "enviaria" }).fluxo).toBe(aberto);
    const fechado = passo(aberto, { tipo: "fecharEditor" }).fluxo;
    expect(fechado.editando).toBe(false);
    expect(fechado.editandoToque).toBeUndefined();
  });

  it("salvar a versão de um toque grava na hora e NÃO marca veredito nenhum por ela", () => {
    const aberto = passo(comVeredito(), { tipo: "abrirEditor", toque: "t3" }).fluxo;
    const r = passo(aberto, { tipo: "salvarVersaoDoToque", toque: "t3", corpo: "  Marina, posso mandar?  " });
    expect(r.fluxo.editando).toBe(false);
    expect(r.fluxo.rascunho.versoesDosToques).toEqual({ t3: { corpo: "Marina, posso mandar?" } });
    expect(r.fluxo.rascunho.toques).toEqual({});
    expect(r.gravar).toEqual([
      {
        letterId: "a",
        avaliacao: {
          veredito: "enviaria",
          motivos: [],
          versoesDosToques: { t3: { corpo: "Marina, posso mandar?" } },
        },
      },
    ]);
    // Veredito do toque já dado não muda.
    const comVereditoDoToque = passo(comVeredito(), { tipo: "vereditoToque", toque: "t2", veredito: "enviaria" }).fluxo;
    const r2 = passo(comVereditoDoToque, { tipo: "salvarVersaoDoToque", toque: "t2", corpo: "x" });
    expect(r2.fluxo.rascunho.toques.t2).toBe("enviaria");
    // Corpo vazio não salva.
    expect(passo(comVeredito(), { tipo: "salvarVersaoDoToque", toque: "t2", corpo: "  " }).gravar).toEqual([]);
  });

  it("remover volta ao original; desfazer e rever trazem a versão de volta", () => {
    let f = passo(comVeredito(), { tipo: "salvarVersaoDoToque", toque: "t4", corpo: "Encerro aqui." }).fluxo;
    const removido = passo(f, { tipo: "removerVersaoDoToque", toque: "t4" });
    expect(removido.fluxo.rascunho.versoesDosToques).toEqual({});
    expect(removido.gravar[0]?.avaliacao).not.toHaveProperty("versoesDosToques");

    f = passo(f, { tipo: "proxima" }).fluxo;
    expect(f.avaliacoes.a?.versoesDosToques).toEqual({ t4: { corpo: "Encerro aqui." } });
    // Desfazer volta para a carta com a nota inteira; desfazer de novo tira só o veredito (a reescrita fica).
    const voltou = passo(f, { tipo: "desfazer" });
    expect(voltou.gravar).toEqual([]);
    expect(voltou.fluxo.rascunho.versoesDosToques).toEqual({ t4: { corpo: "Encerro aqui." } });
    const desfeito = passo(voltou.fluxo, { tipo: "desfazer" });
    expect(desfeito.fluxo.rascunho.versoesDosToques).toEqual({ t4: { corpo: "Encerro aqui." } });
    expect(desfeito.fluxo.rascunho.veredito).toBeNull();
    expect(desfeito.gravar[0]?.avaliacao?.versoesDosToques).toEqual({ t4: { corpo: "Encerro aqui." } });

    const revisto = passo(f, { tipo: "rever", id: "a" }).fluxo;
    expect(revisto.rascunho.versoesDosToques).toEqual({ t4: { corpo: "Encerro aqui." } });
    expect(entradaDoRascunho(revisto.rascunho)?.versoesDosToques).toEqual({ t4: { corpo: "Encerro aqui." } });
  });

  it("a tela final conta reescritas por toque e cartas reescritas uma vez", () => {
    let f = comVeredito();
    f = passo(f, { tipo: "salvarVersao", versao: { assunto: "x", corpo: "y" } }).fluxo;
    f = passo(f, { tipo: "salvarVersaoDoToque", toque: "t2", corpo: "a" }).fluxo;
    f = passo(f, { tipo: "salvarVersaoDoToque", toque: "t3", corpo: "b" }).fluxo;
    f = passo(f, { tipo: "proxima" }).fluxo;
    f = passo(f, { tipo: "veredito", veredito: "nao_enviaria" }).fluxo;
    f = passo(f, { tipo: "salvarVersaoDoToque", toque: "t3", corpo: "c" }).fluxo;
    f = passo(f, { tipo: "proxima" }).fluxo;
    const e = ensinadoNoLote(cartas, f.avaliacoes, {});
    expect(e.reescritas).toBe(1);
    expect(e.reescritasPorToque).toEqual({ t2: 1, t3: 2, t4: 0 });
    expect(e.cartasReescritas).toBe(2);
  });

  it("faixa de palavras de cada toque vem das regras da carta (guia v4)", () => {
    expect(faixaDoToque("t2")).toEqual({ max: 60 });
    expect(faixaDoToque("t3")).toEqual({ max: 100 });
    expect(faixaDoToque("t4")).toEqual({ min: 12, max: 45 });
  });

  it("rascunho do toque no navegador: só o corpo, tolerante a lixo", () => {
    expect(lerCorpoGuardado(JSON.stringify({ corpo: "oi" }))).toBe("oi");
    expect(lerCorpoGuardado("{quebrado")).toBeNull();
    expect(lerCorpoGuardado(JSON.stringify({ assunto: "x" }))).toBeNull();
    expect(lerCorpoGuardado(null)).toBeNull();
  });
});

describe("temporada: a doação de 0,5 kg por reescrita conta por CARTA", () => {
  const TEMA = { doacao: { kgPorAvaliacao: 1, kgPorReescrita: 0.5, ong: "" } } as unknown as Parameters<
    typeof kgDoados
  >[1];

  it("carta com t1 e dois toques reescritos vale uma reescrita; só toque também vale", () => {
    const avaliacoes = {
      a: { versaoLuigi: { assunto: "x", corpo: "y" }, versoesDosToques: { t2: { corpo: "a" }, t3: { corpo: "b" } } },
      b: { versoesDosToques: { t4: { corpo: "c" } } },
      c: {},
    };
    const dados = dadosDaDoacao(avaliacoes);
    expect(dados).toEqual({ avaliadas: 3, reescritas: 2 });
    expect(kgDoados(dados, TEMA)).toBe(4);
  });

  it("a carta da tela: toque reescrito conta; tirar a última versão tira a reescrita", () => {
    const avaliacoes = { a: { versoesDosToques: { t2: { corpo: "a" } } } };
    expect(
      dadosDaDoacao(avaliacoes, { id: "b", veredito: "enviaria", versoesDosToques: { t3: { corpo: "x" } } }),
    ).toEqual({ avaliadas: 2, reescritas: 2 });
    expect(dadosDaDoacao(avaliacoes, { id: "a", veredito: "enviaria", versoesDosToques: {} })).toEqual({
      avaliadas: 1,
      reescritas: 0,
    });
    // Sem veredito na carta da tela, nada dela conta.
    expect(dadosDaDoacao({}, { id: "b", versoesDosToques: { t3: { corpo: "x" } } })).toEqual({
      avaliadas: 0,
      reescritas: 0,
    });
  });
});

describe("aprender: reescritas por toque em seção própria, anonimizadas", () => {
  const identidades = identidadesDe([
    { id: "c-a", nome: "Marina Souza", empresa: "Transportes Aurora" },
    { id: "c-b", nome: "Marina Souza", empresa: "Transportes Aurora" },
  ]);
  const letters = [
    carta("a", {
      avaliacoes: {
        luigi: nota("nao_enviaria", {
          versaoLuigi: { assunto: "Aurora", corpo: "Marina, oi." },
          toques: { t3: "nao_enviaria" },
          versoesDosToques: { t3: { corpo: "Marina, mando o exemplo da Aurora?" } },
        }),
        alicia: nota("enviaria", { versoesDosToques: { t2: { corpo: "Marina, voltei." } } }),
      },
    }),
    carta("b", {
      contactId: "c-fora",
      avaliacoes: { luigi: nota("enviaria", { versoesDosToques: { t4: { corpo: "Encerro, Marina." } } }) },
    }),
  ];

  it("preferencias: contagem por toque, palavras antes e depois, textos só anonimizados", () => {
    const p = preferencias(comoAvaliador(letters, "luigi"), { identidades });
    expect(p.versoesDosToquesResumo.total).toBe(2);
    expect(p.versoesDosToquesResumo.cartas).toBe(2);
    expect(p.versoesDosToquesResumo.porToque.t3).toEqual({ reescritas: 1, palavrasAntes: 12, palavrasDepois: 6 });
    expect(p.versoesDosToquesResumo.porToque.t4.reescritas).toBe(1);
    expect(p.versoesDosToquesResumo.porToque.t2.reescritas).toBe(0);
    // A carta "b" não tem identidade: conta, mas o texto fica de fora.
    expect(p.versoesDosToques).toHaveLength(1);
    const v = p.versoesDosToques[0]!;
    expect(v.toque).toBe("t3");
    expect(v.veredito).toBe("nao_enviaria");
    expect(v.vereditoDoT1).toBe("nao_enviaria");
    expect(v.versao.corpo).toBe("[NOME], mando o exemplo da [EMPRESA]?");
    expect(JSON.stringify(p.versoesDosToques)).not.toMatch(/Marina|Aurora/);
    // O t1 segue no lugar de sempre.
    expect(p.versoesResumo.total).toBe(1);

    const texto = relatorioDePreferencias(p);
    expect(texto).toContain('"Eu escreveria assim" nos toques seguintes: 2 reescritas em 2 cartas');
    expect(texto).toContain("T3  1 reescrita   palavras: 12 no original, 6 na versão");
    expect(texto).not.toMatch(/Marina|Aurora/);
  });

  it("sem reescrita de toque, o relatório não ganha a seção", () => {
    const p = preferencias(comoAvaliador([carta("c", { avaliacao: nota("enviaria") })], "luigi"), { identidades });
    expect(p.versoesDosToquesResumo.total).toBe(0);
    expect(relatorioDePreferencias(p)).not.toContain("toques seguintes:");
  });

  it("comparar: cada avaliador com as reescritas de toque dele, texto anonimizado", () => {
    const c = compararAvaliadores(letters, ["luigi", "alicia"], { identidades });
    expect(c.versoesDosToquesResumo.luigi?.total).toBe(2);
    expect(c.versoesDosToquesResumo.alicia?.porToque.t2.reescritas).toBe(1);
    expect(c.versoesDosToques.alicia?.[0]?.versao.corpo).toBe("[NOME], voltei.");
    expect(c.discordancias[0]?.notas.luigi?.toquesReescritos).toEqual(["t3"]);
    expect(c.discordancias[0]?.notas.alicia?.toquesReescritos).toEqual(["t2"]);
    const texto = relatorioDeComparacao(c);
    expect(texto).toContain('"Eu escreveria assim" nos toques seguintes de Alicia: 1 reescrita em 1 carta');
    expect(texto).toContain("T2 de Alicia (2 palavras):");
    expect(texto).toContain("reescreveu t3");
    expect(texto).not.toMatch(/Marina|Aurora/);
  });
});
