"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { preencher, type Presente } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { Arte } from "./efeitos";
import { FOCO, lugarSeguro, type LugarDaReacao } from "./comum";
import type { Temporada } from "./motor-cliente";
import s from "./temporada.module.css";

/**
 * Efeito `paraquedas` (docs/TEMPORADAS.md, fase 2): nos momentos fortes um
 * paraquedas prateado desce devagar com um presente e espera um toque. Mora na
 * margem livre (desktop) ou na faixa da barra (celular): nunca sobre a carta.
 * Só aparece quando não há reação na tela nem janela aberta (uma coisa por vez).
 * O presente é decidido ao abrir (temporada/paraquedas.ts); o kg é o que a
 * reescrita JÁ soma pela regra da doação.
 */

export function DesenhoDoParaquedas({ cor, tamanho = 110 }: { cor: string; tamanho?: number }) {
  const id = useId();
  return (
    <svg viewBox="0 0 120 150" width={tamanho} height={(tamanho * 150) / 120} aria-hidden focusable="false">
      <defs>
        <linearGradient id={`${id}-prata`} x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#d9dee6" />
          <stop offset="1" stopColor="#8d96a4" />
        </linearGradient>
      </defs>
      <path d="M8 58Q8 8 60 8T112 58Q99 50 86 58Q73 50 60 58Q47 50 34 58Q21 50 8 58z" fill={`url(#${id}-prata)`} />
      <path
        d="M34 58Q36 24 60 8M86 58Q84 24 60 8M60 8V58"
        stroke="#9aa3b0"
        strokeWidth="1.4"
        fill="none"
        opacity="0.8"
      />
      <path d="M8 58L52 112M34 58L55 112M86 58L65 112M112 58L68 112" stroke="#8d96a4" strokeWidth="1.1" />
      <rect x="44" y="110" width="32" height="28" rx="3" fill={cor} />
      <rect x="57" y="110" width="6" height="28" fill="#ffffff" opacity="0.85" />
      <rect x="44" y="120" width="32" height="5" fill="#ffffff" opacity="0.85" />
      <path d="M60 110q-9-10-13-3q4 5 13 3q9-10 13-3q-4 5-13 3" fill="#ffffff" />
    </svg>
  );
}

export function useLugar(): LugarDaReacao | null {
  const [lugar, setLugar] = useState<LugarDaReacao | null>(null);
  useEffect(() => {
    const medir = () => setLugar(lugarSeguro(null));
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, []);
  return lugar;
}

export function ParaquedasNaTela({ temporada, reduzido }: { temporada: Temporada; reduzido: boolean }) {
  const textos = temporada.carregado.tema.paraquedas;
  const lugar = useLugar();
  const [aberto, setAberto] = useState<Presente | null>(null);
  const [desceu, setDesceu] = useState(reduzido);
  const fecharRef = useRef<HTMLButtonElement>(null);
  const origem = temporada.presentes[0];

  useEffect(() => {
    if (reduzido) return;
    const t = window.setTimeout(() => setDesceu(true), 2600);
    return () => window.clearTimeout(t);
  }, [reduzido]);

  useEffect(() => {
    if (aberto) fecharRef.current?.focus({ preventScroll: true });
  }, [aberto]);

  if (!textos || (!origem && !aberto) || !lugar) return null;
  const { cores, carregado } = temporada;
  const lateral = lugar.modo === "lateral";

  const abrir = () => {
    const p = temporada.abrirPresente();
    if (p) setAberto(p);
    else temporada.dispensarPresente();
  };
  const guardar = () => {
    setAberto(null);
    temporada.dispensarPresente();
  };

  const conteudo = aberto ? (
    <div
      className={cn(
        "flex gap-3 rounded-2xl border bg-white shadow-lg",
        lateral ? "flex-col items-center px-4 py-4 text-center" : "items-center px-3 py-2.5",
        !reduzido && s.presenteAbre,
      )}
      style={{ borderColor: `${cores.acento}44` }}
    >
      {aberto.figurinha ? (
        <Arte nome={aberto.figurinha.arte} artes={carregado.artes} tamanho={lateral ? 72 : 44} reduzido={reduzido} />
      ) : (
        <span
          aria-hidden
          className={cn(
            "grid shrink-0 place-items-center rounded-full font-display font-bold",
            lateral ? "size-16 text-xl" : "size-10 text-sm",
          )}
          style={{ background: cores.suave, color: cores.acento }}
        >
          {aberto.tipo === "kg" ? (
            "kg"
          ) : (
            <svg viewBox="0 0 24 24" className="size-1/2" focusable="false">
              <rect x="3" y="6" width="18" height="13" rx="2" fill="none" stroke="currentColor" strokeWidth="2" />
              <path d="M3.5 7l8.5 6.5L20.5 7" fill="none" stroke="currentColor" strokeWidth="2" />
            </svg>
          )}
        </span>
      )}
      <div className={cn("min-w-0", lateral ? "" : "flex-1")}>
        <p className={cn("leading-snug font-semibold text-foreground", lateral ? "text-[0.82rem]" : "text-[0.74rem]")}>
          {aberto.texto}
        </p>
        <button
          ref={fecharRef}
          type="button"
          onClick={guardar}
          className={cn(
            "mt-2 inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-semibold text-white",
            FOCO,
          )}
          style={{ background: cores.acento }}
        >
          {aberto.figurinha ? "Colar no álbum" : "Guardar"}
        </button>
      </div>
    </div>
  ) : (
    <div className={cn("flex", lateral ? "flex-col items-center gap-2" : "items-center gap-3 px-3 py-2")}>
      <span className={cn(!reduzido && (desceu ? s.paraquedasBalanca : s.paraquedasDesce), "shrink-0")} aria-hidden>
        <DesenhoDoParaquedas cor={cores.acento} tamanho={lateral ? 112 : 40} />
      </span>
      <p
        className={cn(
          "leading-snug font-semibold text-foreground",
          lateral ? "text-center text-[0.78rem]" : "min-w-0 flex-1 text-[0.72rem]",
        )}
      >
        {preencher(textos.rotulo, { nome: temporada.nome })}
      </p>
      <button
        type="button"
        onClick={abrir}
        className={cn(
          "inline-flex min-h-10 shrink-0 items-center rounded-full border-2 bg-white px-4 text-xs font-bold",
          FOCO,
        )}
        style={{ borderColor: cores.acento, color: cores.acento }}
      >
        {textos.abrir}
      </button>
    </div>
  );

  // Desktop: um encaixe no topo da coluna lateral (no fluxo: empurra, não cobre).
  const encaixe = lateral ? document.querySelector("[data-paraquedas-lateral]") : null;
  if (encaixe) {
    return createPortal(
      <div
        data-paraquedas=""
        className={aberto ? undefined : "overflow-hidden rounded-2xl border px-4 py-4 shadow-sm"}
        style={
          aberto
            ? undefined
            : { borderColor: `${cores.acento}44`, background: `linear-gradient(180deg, ${cores.suave}, #ffffff)` }
        }
      >
        {conteudo}
      </div>,
      encaixe,
    );
  }
  // Estreito: primeiro o encaixe no fluxo da página (depois da tarefa); a faixa da barra fixa só se não houver.
  const fluxo = lateral ? null : document.querySelector("[data-paraquedas-fluxo]");
  if (fluxo) {
    return createPortal(
      <div
        data-paraquedas=""
        className={aberto ? undefined : "overflow-hidden rounded-2xl border"}
        style={
          aberto
            ? undefined
            : { borderColor: `${cores.acento}44`, background: `linear-gradient(180deg, ${cores.suave}, #ffffff)` }
        }
      >
        {conteudo}
      </div>,
      fluxo,
    );
  }
  const faixa = lateral ? null : document.querySelector("[data-faixa-temporada]");
  if (!faixa) {
    // Sem encaixe nem barra (a tela final): um cartão fixo no canto de baixo, com margem.
    return createPortal(
      <div
        data-paraquedas=""
        className={cn(
          "fixed bottom-4 z-40 rounded-2xl border bg-white shadow-lg",
          lateral ? "right-6 w-[300px] px-4 py-4" : "inset-x-3",
        )}
        style={{ borderColor: `${cores.acento}44` }}
      >
        {conteudo}
      </div>,
      document.body,
    );
  }
  return createPortal(
    <div data-paraquedas="" className={cn("border-b", s.faixaParaquedas)} style={{ borderColor: `${cores.acento}22` }}>
      {conteudo}
    </div>,
    faixa,
  );
}
