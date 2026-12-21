"use client";

import { useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils/cn";

/**
 * A janela das peças interativas da temporada (mapa, quadro, selo): modal de
 * verdade, por cima de tudo e NUNCA disputando espaço com a carta. Prende o
 * foco, fecha no Esc, devolve o foco a quem abriu e segura as teclas para os
 * atalhos do Calibrador (setas e letras) não dispararem por baixo.
 */

const nadaParaOuvir = () => () => {};
const FOCAVEIS =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** O Tab dá a volta dentro da caixa: do último focável para o primeiro, e o contrário com Shift. */
export function prenderTab(e: { shiftKey: boolean; preventDefault: () => void }, caixa: HTMLElement) {
  const focaveis = [...caixa.querySelectorAll<HTMLElement>(FOCAVEIS)].filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
  if (focaveis.length === 0) return;
  const primeiro = focaveis[0] as HTMLElement;
  const ultimo = focaveis[focaveis.length - 1] as HTMLElement;
  if (e.shiftKey && document.activeElement === primeiro) {
    e.preventDefault();
    ultimo.focus();
  } else if (!e.shiftKey && (document.activeElement === ultimo || !caixa.contains(document.activeElement))) {
    e.preventDefault();
    primeiro.focus();
  }
}

/* ─── Quais janelas estão abertas (para quem abre sozinho saber esperar) ──── */

type TipoDeJanela = "vila" | "sozinha" | "outra";
const abertas: Record<TipoDeJanela, number> = { vila: 0, sozinha: 0, outra: 0 };
const ouvintes = new Set<() => void>();
const assinar = (cb: () => void) => {
  ouvintes.add(cb);
  return () => {
    ouvintes.delete(cb);
  };
};
const registrar = (tipo: TipoDeJanela, delta: 1 | -1) => {
  abertas[tipo] = Math.max(0, abertas[tipo] + delta);
  for (const cb of ouvintes) cb();
};

/**
 * As janelas que ELA abriu e estão na tela: `outras` (mapa, diário, quadro...) e
 * a da vila. As que abrem sozinhas (charada, selo) não contam: são elas que
 * perguntam.
 */
export function useJanelasAbertas(): { outras: number; vila: boolean } {
  const outras = useSyncExternalStore(
    assinar,
    () => abertas.outra,
    () => 0,
  );
  const vila = useSyncExternalStore(
    assinar,
    () => abertas.vila > 0,
    () => false,
  );
  return { outras, vila };
}

export function JanelaDaTemporada({
  rotuloId,
  aoFechar,
  children,
  className,
  fundo = "rgb(20 16 28 / 0.6)",
  focoInicial,
  tipo = "outra",
}: {
  /**
   * "vila": a janela da vila (uma cutscene do jogo toca por cima dela). "sozinha": abre sem ela pedir
   * (charada, selo) e por isso não segura as outras. Padrão: uma janela que ela abriu.
   */
  tipo?: "vila" | "sozinha" | "outra";
  /** Id do título (aria-labelledby). */
  rotuloId: string;
  aoFechar: () => void;
  children: ReactNode;
  className?: string;
  fundo?: string;
  /** Quem recebe o foco ao abrir (padrão: o primeiro focável). */
  focoInicial?: React.RefObject<HTMLElement | null>;
}) {
  const montado = useSyncExternalStore(
    nadaParaOuvir,
    () => true,
    () => false,
  );
  const caixa = useRef<HTMLDivElement>(null);
  const fecharRef = useRef(aoFechar);
  useEffect(() => {
    fecharRef.current = aoFechar;
  }, [aoFechar]);

  // O que está ATRÁS da janela fica inerte (sem foco, sem clique, fora do leitor de tela): com o foco no
  // <body>, o Tab alcançava a carta escondida. As janelas vivem direto no <body> (portal); todo o resto do
  // <body> é o fundo. Outras janelas, cutscenes e avisos ao vivo ficam de fora.
  useEffect(() => {
    if (!montado) return;
    const fundo = [...document.body.children].filter(
      (el): el is HTMLElement =>
        el instanceof HTMLElement &&
        !el.matches('[role="dialog"], [data-cinema], [aria-live], script, style, link, next-route-announcer') &&
        !el.hasAttribute("inert"),
    );
    for (const el of fundo) el.setAttribute("inert", "");
    return () => {
      for (const el of fundo) el.removeAttribute("inert");
    };
  }, [montado]);

  useEffect(() => {
    if (!montado) return;
    registrar(tipo, 1);
    return () => registrar(tipo, -1);
    // O tipo de uma janela não muda enquanto ela está aberta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [montado]);

  useEffect(() => {
    if (!montado) return;
    const antes = document.activeElement as HTMLElement | null;
    const alvo = focoInicial?.current ?? caixa.current?.querySelector<HTMLElement>(FOCAVEIS);
    alvo?.focus({ preventScroll: true });
    const rolagem = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = rolagem;
      if (antes && document.contains(antes)) antes.focus({ preventScroll: true });
    };
    // Só na montagem: o foco inicial é de quem abriu.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [montado]);

  if (!montado) return null;
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={rotuloId}
      className="fixed inset-0 z-[60] grid grid-cols-[minmax(0,1fr)] place-items-center overflow-y-auto px-3 py-6 sm:px-6"
      style={{ background: fundo }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) fecharRef.current();
      }}
      onKeyDown={(e) => {
        // As teclas ficam aqui dentro: nada de veredito por baixo da janela.
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          fecharRef.current();
          return;
        }
        if (e.key === "Tab" && caixa.current) prenderTab(e, caixa.current);
      }}
      onBlur={() => {
        // O que tinha o foco saiu da tela (um balão que fechou, um botão que sumiu): o foco cairia no
        // <body>, onde o Esc não fecha a janela e o Tab alcança o que está atrás. Ele fica na janela.
        window.setTimeout(() => {
          const el = caixa.current;
          if (!el || !document.contains(el)) return;
          if (document.activeElement && document.activeElement !== document.body) return;
          // Com uma cutscene (ou outra janela) por cima, o foco é dela.
          const janelas = document.querySelectorAll('[role="dialog"][aria-modal="true"]');
          if (janelas[janelas.length - 1]?.contains(el)) el.focus({ preventScroll: true });
        }, 0);
      }}
    >
      <div ref={caixa} tabIndex={-1} className={cn("w-full min-w-0 outline-none", className)}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
