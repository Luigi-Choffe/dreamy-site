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
 * Ela está escrevendo (o foco está num campo de texto)? Uma janela que abre
 * sozinha espera por isso: nunca rouba o foco no meio de uma frase.
 */
export function useDigitando(): boolean {
  return useSyncExternalStore(
    (cb) => {
      // Ao sair de um campo o foco passa um instante pelo <body>: só conta depois de assentar.
      const depois = () => window.setTimeout(cb, 0);
      document.addEventListener("focusin", cb);
      document.addEventListener("focusout", depois);
      return () => {
        document.removeEventListener("focusin", cb);
        document.removeEventListener("focusout", depois);
      };
    },
    () => campoDeTexto(document.activeElement),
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
