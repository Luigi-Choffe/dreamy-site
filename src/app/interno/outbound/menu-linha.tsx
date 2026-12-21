"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

/**
 * Menu de ações da linha: ações secundárias ou destrutivas moram atrás de um "⋯" discreto (ou de uma
 * pill rotulada, com `gatilho`).
 *
 * Usa a API popover do navegador: o painel sobe para a camada de cima da página. Antes era um
 * `details` com painel absoluto, e (1) as listas com `overflow-hidden` cortavam o menu, (2) o fundo que
 * fechava ao clicar fora ficava preso ao cartão (o `backdrop-filter` do vidro vira o bloco de referência
 * de tudo que é `fixed` dentro dele) e (3) Esc não fechava. No popover o navegador fecha com Esc e com
 * o clique fora, e devolve o foco ao botão.
 */
export function MenuLinha({
  rotulo = "Ações da linha",
  gatilho,
  children,
}: {
  rotulo?: string;
  /** Sem gatilho: o "⋯" discreto. Com gatilho: pill rotulada com chevron ("adiar ▾"). */
  gatilho?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const botao = useRef<HTMLButtonElement>(null);
  const painel = useRef<HTMLDivElement>(null);

  /**
   * O painel é `fixed` na camada de cima: encosta a borda direita na do botão, logo abaixo dele. Depois de
   * aberto (quando já tem altura), sobe para cima do botão se não couber embaixo.
   */
  const posicionar = (aberto = false) => {
    const b = botao.current;
    const p = painel.current;
    if (!b || !p) return;
    const r = b.getBoundingClientRect();
    p.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
    p.style.left = "auto";
    const naoCabeEmbaixo = aberto && r.bottom + 4 + p.offsetHeight > window.innerHeight - 8 && r.top > p.offsetHeight;
    if (naoCabeEmbaixo) {
      p.style.top = "auto";
      p.style.bottom = `${window.innerHeight - r.top + 4}px`;
    } else {
      p.style.bottom = "auto";
      p.style.top = `${r.bottom + 4}px`;
    }
  };

  // Rolar a página ou mudar o tamanho da janela tira o painel do lugar: fecha.
  useEffect(() => {
    const fechar = () => {
      const p = painel.current;
      if (p?.matches(":popover-open")) p.hidePopover();
    };
    window.addEventListener("scroll", fechar, true);
    window.addEventListener("resize", fechar);
    return () => {
      window.removeEventListener("scroll", fechar, true);
      window.removeEventListener("resize", fechar);
    };
  }, []);

  return (
    <span className="relative inline-block text-left" data-menu-linha>
      <button
        ref={botao}
        type="button"
        popoverTarget={id}
        aria-haspopup="menu"
        aria-label={gatilho ? undefined : rotulo}
        title={rotulo}
        onClick={() => posicionar()}
        className={
          gatilho
            ? "inline-flex cursor-pointer items-center gap-1 rounded-full border border-border-strong px-3 py-1 text-xs font-semibold whitespace-nowrap text-foreground transition-colors duration-(--duration-fast) hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
            : "inline-flex size-7 cursor-pointer items-center justify-center rounded-full text-foreground-subtle transition-colors duration-(--duration-fast) hover:bg-background-secondary hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
        }
      >
        {gatilho ?? (
          <svg viewBox="0 0 16 16" className="size-4" fill="currentColor" aria-hidden focusable="false">
            <circle cx="3" cy="8" r="1.4" />
            <circle cx="8" cy="8" r="1.4" />
            <circle cx="13" cy="8" r="1.4" />
          </svg>
        )}
        {gatilho ? (
          <svg
            viewBox="0 0 12 12"
            className="size-3"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            aria-hidden
            focusable="false"
          >
            <path d="M3 4.5 6 7.5 9 4.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </button>
      <div
        ref={painel}
        id={id}
        popover="auto"
        role="menu"
        aria-label={rotulo}
        data-menu-linha-painel
        onToggle={(e) => {
          if (e.newState === "open") posicionar(true);
        }}
        // Uma ação escolhida fecha o menu (o envio do form segue: o painel só deixa de aparecer).
        onSubmit={() => painel.current?.hidePopover()}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a[href]")) painel.current?.hidePopover();
        }}
        className="fixed inset-auto m-0 w-max max-w-[calc(100vw-1rem)] min-w-[13rem] rounded-xl border border-border bg-surface p-1.5 text-left text-foreground shadow-md"
      >
        {children}
      </div>
    </span>
  );
}
