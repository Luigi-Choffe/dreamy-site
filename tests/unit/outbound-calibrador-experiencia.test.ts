// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  RASCUNHO_VAZIO,
  ensinadoNoLote,
  fluxoInicial,
  passo,
  pendenciasDaCarta,
} from "../../src/app/interno/outbound/calibrar/fluxo";
import { chaveDoLote, lerVersaoGuardada } from "../../src/app/interno/outbound/calibrar/memoria-local";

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
});
