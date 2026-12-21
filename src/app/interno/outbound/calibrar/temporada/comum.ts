"use client";

import { useSyncExternalStore } from "react";

/** O que as peças da temporada dividem: foco visível, movimento reduzido, quem está digitando e a zona segura. */

export const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/** O alvo está dentro de uma cutscene (a camada mais alta da tela)? Quem prende o foco por baixo cede a ela. */
export function naCutscene(alvo: EventTarget | null): boolean {
  return alvo instanceof Element && alvo.closest("[data-cinema]") !== null;
}

export function useMovimentoReduzido(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
}

function campoDeTexto(el: Element | null): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !["button", "checkbox", "radio", "range", "submit"].includes(el.type);
  return el instanceof HTMLElement && el.isContentEditable;
}

/**
 * Ela está escrevendo? Uma janela que abre sozinha (cutscene, charada, selo)
 * espera por isso: nunca rouba o foco no meio de uma frase nem engole um
 * clique. Conta como "escrevendo":
 * - o foco num campo de texto;
 * - os 400 ms depois de sair dele (no mousedown em "Salvar" ou "Próxima" o
 *   campo perde o foco ANTES do click: abrir ali punha a janela debaixo do
 *   dedo dela e o clique caía na janela);
 * - um botão do mouse apertado (o clique ainda não terminou);
 * - o mouse se mexendo ou uma tecla apertada há menos de `CALMA_MS`: ela está indo clicar em alguma
 *   coisa. Sem isto a janela podia abrir a caminho do botão (a charada aparecia uns segundos depois de
 *   "Próxima", com a carta nova já na tela) e o clique do veredito caía na janela. A janela só abre com
 *   a mão parada, e os atalhos de teclado já não agem com janela aberta.
 */
const FOLGA_DEPOIS_DO_CAMPO_MS = 400;
export const CALMA_MS = 900;
const digitacao = {
  emCampo: false,
  saiuEm: -Infinity,
  apertado: false,
  relogio: 0,
  mexeuEm: -Infinity,
  relogioDaCalma: 0,
};
const ouvintesDaDigitacao = new Set<() => void>();
const avisarDigitacao = () => {
  for (const cb of ouvintesDaDigitacao) cb();
};
function lerFoco() {
  const agora = campoDeTexto(document.activeElement);
  if (digitacao.emCampo && !agora) {
    digitacao.saiuEm = performance.now();
    window.clearTimeout(digitacao.relogio);
    digitacao.relogio = window.setTimeout(avisarDigitacao, FOLGA_DEPOIS_DO_CAMPO_MS + 20);
  }
  digitacao.emCampo = agora;
  avisarDigitacao();
}
const apertou = () => {
  digitacao.apertado = true;
  mexeu();
  avisarDigitacao();
};
const soltou = () => {
  digitacao.apertado = false;
  // O click vem logo depois do pointerup: quem espera só abre no instante seguinte.
  window.setTimeout(avisarDigitacao, 0);
};
/** Mouse ou teclado em uso: quem espera é avisado de novo quando a mão parar. */
const mexeu = () => {
  digitacao.mexeuEm = performance.now();
  window.clearTimeout(digitacao.relogioDaCalma);
  digitacao.relogioDaCalma = window.setTimeout(avisarDigitacao, CALMA_MS + 20);
};
function assinarDigitacao(cb: () => void) {
  if (ouvintesDaDigitacao.size === 0) {
    digitacao.emCampo = campoDeTexto(document.activeElement);
    document.addEventListener("pointermove", mexeu, true);
    document.addEventListener("keydown", mexeu, true);
    document.addEventListener("wheel", mexeu, { capture: true, passive: true });
    document.addEventListener("focusin", lerFoco);
    // Ao sair de um campo o foco passa um instante pelo <body>: só conta depois de assentar.
    document.addEventListener("focusout", adiarFoco);
    document.addEventListener("pointerdown", apertou, true);
    document.addEventListener("pointerup", soltou, true);
    document.addEventListener("pointercancel", soltou, true);
  }
  ouvintesDaDigitacao.add(cb);
  return () => {
    ouvintesDaDigitacao.delete(cb);
    if (ouvintesDaDigitacao.size > 0) return;
    document.removeEventListener("focusin", lerFoco);
    document.removeEventListener("focusout", adiarFoco);
    document.removeEventListener("pointerdown", apertou, true);
    document.removeEventListener("pointerup", soltou, true);
    document.removeEventListener("pointercancel", soltou, true);
    document.removeEventListener("pointermove", mexeu, true);
    document.removeEventListener("keydown", mexeu, true);
    document.removeEventListener("wheel", mexeu, true);
    window.clearTimeout(digitacao.relogio);
    window.clearTimeout(digitacao.relogioDaCalma);
    digitacao.apertado = false;
  };
}
function adiarFoco() {
  window.setTimeout(lerFoco, 0);
}
export function useDigitando(): boolean {
  return useSyncExternalStore(
    assinarDigitacao,
    () =>
      digitacao.emCampo ||
      digitacao.apertado ||
      performance.now() - digitacao.saiuEm < FOLGA_DEPOIS_DO_CAMPO_MS ||
      performance.now() - digitacao.mexeuEm < CALMA_MS,
    () => false,
  );
}

/**
 * Onde o cartão da reação aparece: NUNCA sobre o corpo da carta.
 * - "lateral": na margem livre à direita da coluna da carta (desktop), na
 *   altura do botão tocado;
 * - "base": logo acima da barra de botões (celular e telas estreitas).
 */
export interface LugarDaReacao {
  modo: "lateral" | "base";
  left: number;
  largura: number;
  /** Lateral: topo do cartão. */
  top?: number;
  /** Base: distância do pé da janela até o pé do cartão. */
  bottom?: number;
  /** Lateral com o mundo na tela: cartão deitado e baixo, preso por baixo logo acima do mundo. */
  compacto?: boolean;
}

const LARGURA_LATERAL = 300;

/** A zona segura, lida NA HORA do clique (antes de a tela trocar de fase). */
export function lugarSeguro(ancora: Element | null): LugarDaReacao {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const coluna = document.querySelector("[data-calibrador-main]") ?? document.querySelector("main");
  const c = coluna?.getBoundingClientRect();
  if (c && vw - c.right >= LARGURA_LATERAL + 40) {
    const a = ancora?.getBoundingClientRect();
    const centro = a ? a.top + a.height / 2 : vh / 2;
    // Com o mundo no pé da coluna de apoio, a reação pousa logo acima dele, deitada e baixa: não
    // cobre o mundo (a construção nasce ali na mesma hora) nem o painel da carta que ela está lendo.
    const mundo = document.querySelector('[data-faixa-do-mundo="lateral"]')?.getBoundingClientRect();
    if (mundo && mundo.height > 0) {
      return {
        modo: "lateral",
        left: mundo.left,
        largura: mundo.width,
        bottom: Math.max(16, vh - mundo.top + 10),
        compacto: true,
      };
    }
    const top = Math.min(Math.max(centro - 120, 16), vh - 280);
    return { modo: "lateral", left: c.right + 28, largura: LARGURA_LATERAL, top };
  }
  // Estreito: a faixa mora dentro da barra fixa (data-faixa-temporada), acima dos botões.
  return { modo: "base", left: 0, largura: vw };
}
