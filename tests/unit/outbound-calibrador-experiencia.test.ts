// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RASCUNHO_VAZIO,
  ensinadoNoLote,
  fluxoInicial,
  passo,
  pendenciasDaCarta,
  voltarCampo,
} from "../../src/app/interno/outbound/calibrar/fluxo";
import { chaveDoLote, lerVersaoGuardada, memoriaLocal } from "../../src/app/interno/outbound/calibrar/memoria-local";

/**
 * A experiência de quem avalia no Calibrador carta única: o aviso suave antes de
 * seguir, as contagens da tela final e a memória do navegador. Nada disto muda
 * o que é gravado: só o que a tela mostra.
 */

const comAssuntos = { temAssuntos: true, assuntoEscolhido: false };

describe("pendenciasDaCarta", () => {
  it("sem veredito, só pede o assunto (o porquê vem depois do veredito)", () => {
    expect(pendenciasDaCarta(RASCUNHO_VAZIO, comAssuntos)).toEqual(["assunto"]);
  });

  it("carta sem os três assuntos não pede assunto", () => {
    expect(pendenciasDaCarta(RASCUNHO_VAZIO, { temAssuntos: false, assuntoEscolhido: false })).toEqual([]);
  });

  it("'não enviaria' sem motivo, comentário nem reescrita pede o porquê", () => {
    const r = { ...RASCUNHO_VAZIO, veredito: "nao_enviaria" as const };
    expect(pendenciasDaCarta(r, { temAssuntos: true, assuntoEscolhido: true })).toEqual(["porque"]);
    expect(pendenciasDaCarta(r, comAssuntos)).toEqual(["assunto", "porque"]);
  });

  it("um motivo, um comentário ou uma reescrita bastam como porquê", () => {
    const base = { ...RASCUNHO_VAZIO, veredito: "nao_enviaria" as const };
    const ok = { temAssuntos: true, assuntoEscolhido: true };
    expect(pendenciasDaCarta({ ...base, motivos: ["generico"] }, ok)).toEqual([]);
    expect(pendenciasDaCarta({ ...base, comentario: "abertura fraca" }, ok)).toEqual([]);
    expect(pendenciasDaCarta({ ...base, comentario: "   " }, ok)).toEqual(["porque"]);
    expect(pendenciasDaCarta({ ...base, versao: { assunto: "a", corpo: "b" } }, ok)).toEqual([]);
  });

  it("'enviaria' sem motivo não é pendência (o sim já diz o bastante)", () => {
    const r = { ...RASCUNHO_VAZIO, veredito: "enviaria" as const };
    expect(pendenciasDaCarta(r, { temAssuntos: true, assuntoEscolhido: true })).toEqual([]);
  });
});

describe("ensinadoNoLote", () => {
  const cartas = [
    { id: "a", assuntosAlternativos: [1, 2, 3], ideias: [1, 2, 3] },
    { id: "b", assuntosAlternativos: [1, 2, 3], ideias: [1] },
    { id: "c" },
  ];

  it("conta vereditos, motivos, comentários, reescritas, toques e escolhas", () => {
    let f = fluxoInicial(cartas);
    f = passo(f, { tipo: "veredito", veredito: "nao_enviaria" }).fluxo;
    f = passo(f, { tipo: "motivo", id: "generico" }).fluxo;
    f = passo(f, { tipo: "comentario", texto: "abertura solene" }).fluxo;
    f = passo(f, { tipo: "vereditoToque", toque: "t2", veredito: "enviaria" }).fluxo;
    f = passo(f, { tipo: "proxima" }).fluxo;
    f = passo(f, { tipo: "salvarVersao", versao: { assunto: "x", corpo: "y" } }).fluxo;
    // Reescrever não dá veredito por ela: é ela que escolhe.
    f = passo(f, { tipo: "veredito", veredito: "nao_enviaria" }).fluxo;
    f = passo(f, { tipo: "proxima" }).fluxo;
    const e = ensinadoNoLote(cartas, f.avaliacoes, { a: { assunto: 1 }, b: { assunto: "nenhum", ideia: 0 } });
    expect(e).toEqual({
      avaliadas: 2,
      total: 3,
      enviaria: 0,
      naoEnviaria: 2,
      comMotivo: 1,
      comentarios: 1,
      reescritas: 1,
      reescritasPorToque: { t2: 0, t3: 0, t4: 0 },
      cartasReescritas: 1,
      comToques: 1,
      assuntos: 2,
      comAssuntos: 2,
      ideias: 1,
      comIdeias: 2,
    });
  });

  it("lote vazio de notas: tudo zero, sem quebrar", () => {
    const e = ensinadoNoLote(cartas, {}, {});
    expect(e.avaliadas).toBe(0);
    expect(e.comAssuntos).toBe(2);
  });
});

describe("memória do navegador", () => {
  it("separa demo e real, avaliador e lote", () => {
    expect(chaveDoLote(true, "calibragem-04", "alicia")).not.toBe(chaveDoLote(false, "calibragem-04", "alicia"));
    expect(chaveDoLote(false, "calibragem-04", "alicia")).not.toBe(chaveDoLote(false, "calibragem-04", "luigi"));
    expect(chaveDoLote(false, "a", "alicia")).not.toBe(chaveDoLote(false, "b", "alicia"));
  });

  it("lê o rascunho só no formato certo", () => {
    expect(lerVersaoGuardada(JSON.stringify({ assunto: "Oi", corpo: "texto" }))).toEqual({
      assunto: "Oi",
      corpo: "texto",
    });
    expect(lerVersaoGuardada(null)).toBeNull();
    expect(lerVersaoGuardada("{quebrado")).toBeNull();
    expect(lerVersaoGuardada(JSON.stringify({ assunto: 1, corpo: "x" }))).toBeNull();
    expect(lerVersaoGuardada(JSON.stringify("texto solto"))).toBeNull();
  });

  it("a versão salva sem veredito fica guardada por carta até ser removida, separada do rascunho em andamento", () => {
    // O ambiente destes testes não tem navegador: um localStorage de mentira basta para a memória.
    const guardado = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => guardado.get(k) ?? null,
        setItem: (k: string, v: string) => void guardado.set(k, v),
        removeItem: (k: string) => void guardado.delete(k),
      },
    });
    const lote = chaveDoLote(true, "calibragem-04", "marina");
    const versao = { assunto: "Novo", corpo: "Texto dela." };
    expect(memoriaLocal.versaoPronta(lote, "carta-1")).toBeNull();
    memoriaLocal.guardarVersaoPronta(lote, "carta-1", versao);
    // Recarregar a página (a memória é a mesma): a versão continua lá, e só para aquela carta.
    expect(memoriaLocal.versaoPronta(lote, "carta-1")).toEqual(versao);
    expect(memoriaLocal.versaoPronta(lote, "carta-2")).toBeNull();
    expect(memoriaLocal.versaoPronta(chaveDoLote(true, "calibragem-04", "outra"), "carta-1")).toBeNull();
    // O rascunho em andamento do editor é outra gaveta: limpar um não apaga o outro.
    memoriaLocal.guardarReescrita(lote, "carta-1", null);
    expect(memoriaLocal.versaoPronta(lote, "carta-1")).toEqual(versao);
    memoriaLocal.guardarVersaoPronta(lote, "carta-1", null);
    expect(memoriaLocal.versaoPronta(lote, "carta-1")).toBeNull();
  });

  it("recuperada, a versão volta para o rascunho sem veredito e nada vai para o store até ela escolher", () => {
    const versao = { assunto: "Novo", corpo: "Texto dela." };
    const r = passo(fluxoInicial([{ id: "a" }, { id: "b" }]), { tipo: "salvarVersao", versao });
    expect(r.fluxo.rascunho).toMatchObject({ veredito: null, versao });
    expect(r.gravar).toEqual([]);
    const escolheu = passo(r.fluxo, { tipo: "veredito", veredito: "nao_enviaria" });
    expect(escolheu.gravar).toEqual([
      { letterId: "a", avaliacao: { veredito: "nao_enviaria", motivos: [], versaoLuigi: versao } },
    ]);
  });
});

afterEach(() => vi.unstubAllGlobals());

describe("escolha rápida: a falha de um campo não leva o outro junto", () => {
  it("falhou o assunto: a ideia marcada nesse meio-tempo continua na tela", () => {
    type Escolha = { assunto?: 0 | 1 | 2 | "nenhum"; ideia?: number };
    const volta = (agora: Escolha, antes: Escolha, campo: keyof Escolha) => voltarCampo(agora, antes, campo);
    expect(volta({ assunto: 2, ideia: 1 }, { assunto: 0 }, "assunto")).toEqual({ assunto: 0, ideia: 1 });
    expect(volta({ assunto: 2, ideia: 1 }, {}, "assunto")).toEqual({ ideia: 1 });
    expect(volta({ ideia: 1 }, { ideia: 0 }, "ideia")).toEqual({ ideia: 0 });
  });
});
