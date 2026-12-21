import { afterEach, describe, expect, it } from "vitest";
import {
  atalhoPodeAgir,
  haPendenciaNaAba,
  marcarPendencia,
} from "../../src/app/interno/outbound/calibrar/teclado-e-saida";
import { SEM_RESPOSTA_DO_SERVIDOR, semDerrubar } from "../../src/app/interno/outbound/acao-segura";

/** Atalhos da tela de avaliação e aviso de fechar a aba: o que protege a nota da avaliadora. */

afterEach(() => {
  document.body.innerHTML = "";
});

function montar(html: string): (seletor: string) => Element {
  document.body.innerHTML = html;
  return (seletor) => document.querySelector(seletor) as Element;
}

describe("atalhos da carta", () => {
  it("valem no corpo da página e no grupo do veredito principal", () => {
    const el = montar(`<main><p id="solto">texto</p>
      <div role="group" data-veredito-principal><button id="v">Enviaria</button></div></main>`);
    for (const tecla of ["k", "j", "ArrowRight", "ArrowLeft", "Enter", "1"]) {
      expect(atalhoPodeAgir(document.body, tecla), tecla).toBe(true);
      expect(atalhoPodeAgir(el("#solto"), tecla), tecla).toBe(true);
      expect(atalhoPodeAgir(el("#v"), tecla), tecla).toBe(true);
    }
  });

  it("com o foco em OUTRO grupo de botões ou num bloco que abre e fecha, seta e letra não dão veredito (o Enter passa)", () => {
    const el = montar(`
      <div role="group" aria-label="Qual assunto"><button id="assunto">um assunto</button></div>
      <div role="radiogroup"><button id="radio">opção</button></div>
      <details open><summary id="resumo">As ideias</summary><button id="ideia">Prefiro esta</button></details>`);
    for (const id of ["#assunto", "#radio", "#resumo", "#ideia"]) {
      for (const tecla of ["k", "j", "ArrowRight", "ArrowLeft", "1", "p"]) {
        expect(atalhoPodeAgir(el(id), tecla), `${id} ${tecla}`).toBe(false);
      }
      expect(atalhoPodeAgir(el(id), "Enter"), `${id} Enter`).toBe(true);
    }
  });

  it("num campo de digitação nenhuma tecla é atalho: comentário, reescrita, seletor e texto editável", () => {
    const el = montar(`<textarea id="comentario"></textarea><input id="assunto" /><select id="lote"></select>
      <div id="editavel" contenteditable="true">texto</div>`);
    for (const id of ["#comentario", "#assunto", "#lote", "#editavel"]) {
      for (const tecla of ["k", "j", "Enter", "ArrowRight", "1"]) expect(atalhoPodeAgir(el(id), tecla), id).toBe(false);
    }
  });

  it("com uma janela aberta (vila, charada, selo, mapa) a tecla não chega à carta escondida atrás", () => {
    const el = montar(`<button id="fora">carta</button>
      <div role="dialog" aria-modal="true"><button id="dentro">fechar</button></div>`);
    for (const tecla of ["k", "j", "Enter", "ArrowRight"]) {
      expect(atalhoPodeAgir(el("#dentro"), tecla), "dentro").toBe(false);
      // foco que ficou fora da janela modal: também não age
      expect(atalhoPodeAgir(el("#fora"), tecla), "fora").toBe(false);
      expect(atalhoPodeAgir(document.body, tecla), "corpo").toBe(false);
    }
    // janela que não é modal (um balão dentro da página): só bloqueia o que nasce dentro dela
    const outro = montar(`<button id="fora">carta</button><div role="dialog"><button id="dentro">x</button></div>`);
    expect(atalhoPodeAgir(outro("#dentro"), "k")).toBe(false);
    expect(atalhoPodeAgir(outro("#fora"), "k")).toBe(true);
  });
});

describe("aviso de fechar a aba", () => {
  const fechar = () => {
    const e = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(e);
    return e.defaultPrevented;
  };

  it("pergunta enquanto há nota na fila OU texto recém-digitado; sem pendência, deixa sair", () => {
    const fila = {};
    const texto = {};
    marcarPendencia(fila, false);
    expect(fechar()).toBe(false);
    marcarPendencia(texto, true); // comentário digitado há menos de um segundo
    expect(haPendenciaNaAba()).toBe(true);
    expect(fechar()).toBe(true);
    marcarPendencia(fila, true); // o texto entrou na fila de gravação
    marcarPendencia(texto, false);
    expect(fechar()).toBe(true);
    marcarPendencia(fila, false); // gravou
    expect(haPendenciaNaAba()).toBe(false);
    expect(fechar()).toBe(false);
  });

  it("a pendência não depende de componente montado: outra marca (outro lote) segura o aviso", () => {
    const doLoteAnterior = {};
    const doLoteNovo = {};
    marcarPendencia(doLoteAnterior, true);
    marcarPendencia(doLoteNovo, true);
    marcarPendencia(doLoteNovo, false);
    expect(fechar()).toBe(true);
    marcarPendencia(doLoteAnterior, false);
    expect(fechar()).toBe(false);
  });
});

describe("Server Action rejeitada não derruba a página", () => {
  it("o que a action devolve passa direto; a rejeição vira o mesmo { error } que a tela mostra", async () => {
    expect(await semDerrubar(async () => ({ ok: "feito" }) as { ok?: string; error?: string })).toEqual({
      ok: "feito",
    });
    expect(await semDerrubar(async () => ({ error: "validação" }))).toEqual({ error: "validação" });
    const r = await semDerrubar<{ error?: string }>(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(r).toEqual({ error: SEM_RESPOSTA_DO_SERVIDOR });
  });

  it("redirecionamento do Next é controle de fluxo e segue", async () => {
    const redirecionar = Object.assign(new Error("NEXT_REDIRECT"), { digest: "NEXT_REDIRECT;replace;/interno/login" });
    await expect(
      semDerrubar<{ error?: string }>(async () => {
        throw redirecionar;
      }),
    ).rejects.toBe(redirecionar);
  });
});
