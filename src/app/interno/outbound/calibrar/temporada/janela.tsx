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

export function JanelaDaTemporada({
  rotuloId,
  aoFechar,
  children,
  className,
  fundo = "rgb(20 16 28 / 0.6)",
  focoInicial,
}: {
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
    >
      <div ref={caixa} className={cn("w-full min-w-0", className)}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
