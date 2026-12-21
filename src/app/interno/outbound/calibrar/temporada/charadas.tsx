"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  charadasEmOrdem,
  pularCharada,
  preencher,
  responderCharada,
  type FigurinhaDoTema,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { FOCO, useMovimentoReduzido } from "./comum";
import { Arte } from "./efeitos";
import { JanelaDaTemporada } from "./janela";
import type { Temporada } from "./motor-cliente";
import s from "./temporada.module.css";

/**
 * CHARADA (docs/TEMPORADAS.md): uma pergunta de múltipla escolha que aparece
 * em pontos do lote, numa janela. É decoração: não lê nem grava nada da
 * calibragem e nunca bloqueia (pular está sempre visível; Esc fecha como
 * pular). A correção e as figurinhas vêm de temporada/charadas.ts; os textos,
 * do tema `charadas`.
 *
 * A janela abre sozinha, no meio do ritmo dela (seta, número, Enter). Por
 * isso o foco começa no TÍTULO, não numa opção, e não há atalho de letra: uma
 * tecla que sobrou do Calibrador não escolhe nem responde nada por engano.
 * Pelo teclado: Tab entra nas opções, as setas escolhem, Enter responde.
 */

const LETRAS = ["A", "B", "C", "D"] as const;

function Marca({ certa }: { certa: boolean }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-hidden focusable="false">
      {certa ? (
        <path d="M3 8.5l3.2 3.2L13 4.8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      ) : (
        <path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
      )}
    </svg>
  );
}

export function CharadaNaTela({
  temporada,
  id,
  aoFechar,
}: {
  temporada: Temporada;
  /** A charada da vez (id de `charadas.itens`). */
  id: string;
  aoFechar: () => void;
}) {
  const tituloId = useId();
  const grupo = useId();
  const reduzido = useMovimentoReduzido();
  const { carregado, cores, nome } = temporada;
  const cfg = carregado.tema.charadas;
  const ordem = charadasEmOrdem(carregado.tema);
  const item = ordem.find((c) => c.id === id);
  const [escolha, setEscolha] = useState<number | null>(null);
  const [resultado, setResultado] = useState<{ certa: boolean; escolha: number; novas: FigurinhaDoTema[] } | null>(
    null,
  );
  const continuarRef = useRef<HTMLButtonElement>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);

  // Respondeu: o foco vai para o botão que fecha (as opções ficam travadas).
  useEffect(() => {
    if (resultado) continuarRef.current?.focus({ preventScroll: true });
  }, [resultado]);

  if (!cfg || !item) return null;
  const valores = { nome, casa: cores.nomeDaCasa ?? "" };
  const posicao = ordem.indexOf(item) + 1;

  const responder = () => {
    if (escolha === null || resultado) return;
    const r = responderCharada(temporada.estado, item.id, escolha, carregado.tema);
    if (!r) {
      aoFechar();
      return;
    }
    temporada.mudar((e) => responderCharada(e, item.id, escolha, carregado.tema)?.estado ?? e);
    setResultado({ certa: r.certa, escolha, novas: r.novas });
  };
  /** Fechar sem responder é pular: a charada conta como vista e não volta sozinha. */
  const fechar = () => {
    if (!resultado) temporada.mudar((e) => pularCharada(e, item.id, carregado.tema));
    aoFechar();
    // Roteiro: a charada fechou (certa, errada ou pulada); é a vez da cena ligada a ela, se houver.
    temporada.reagir({ tipo: "charada", id: item.id }, null);
  };

  return (
    <JanelaDaTemporada
      rotuloId={tituloId}
      aoFechar={fechar}
      className="max-w-[31rem]"
      focoInicial={tituloRef}
      tipo="sozinha"
    >
      <div
        data-charada={item.id}
        className={cn("overflow-hidden rounded-2xl border bg-white shadow-2xl", !reduzido && s.entra)}
        style={{ borderColor: `${cores.acento}44` }}
      >
        <div
          className="flex items-center gap-3 px-5 pt-4 pb-3 sm:px-6"
          style={{ background: `linear-gradient(180deg, ${cores.suave}, #ffffff)` }}
        >
          {cfg.arte ? <Arte nome={cfg.arte} artes={carregado.artes} tamanho={56} reduzido={reduzido} /> : null}
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-3">
              <h2
                id={tituloId}
                ref={tituloRef}
                tabIndex={-1}
                className="text-[0.7rem] font-bold tracking-[0.2em] uppercase outline-none"
                style={{ color: cores.acento }}
              >
                {preencher(cfg.rotulo, valores)}
              </h2>
              {ordem.length > 1 ? (
                <p className="shrink-0 text-[0.7rem] font-semibold text-foreground-subtle tabular-nums">
                  <span className="sr-only">Charada </span>
                  {posicao} de {ordem.length}
                </p>
              ) : null}
            </div>
            {cfg.convite ? (
              <p className="mt-0.5 text-small leading-snug text-foreground-muted">{preencher(cfg.convite, valores)}</p>
            ) : null}
          </div>
        </div>

        <form
          className="px-5 pt-1 pb-5 sm:px-6"
          onSubmit={(e) => {
            e.preventDefault();
            responder();
          }}
        >
          <fieldset disabled={Boolean(resultado)} className="min-w-0">
            <legend className="font-display text-h4 leading-snug font-bold text-foreground">
              {preencher(item.pergunta, valores)}
            </legend>
            <div className="mt-3 grid gap-2">
              {item.opcoes.map((opcao, i) => {
                const marcada = (resultado ? resultado.escolha : escolha) === i;
                const aCerta = Boolean(resultado) && i === item.certa;
                const aErrada = Boolean(resultado) && marcada && !aCerta;
                return (
                  <label
                    key={`${i}-${opcao}`}
                    className={cn(
                      "flex min-h-12 items-center gap-3 rounded-xl border-2 px-3 py-2 text-small leading-snug",
                      "has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-offset-2 has-[input:focus-visible]:outline-focus",
                      !resultado && "cursor-pointer hover:bg-surface-hover",
                      aCerta && "border-[#1f7a4d] bg-[#e6f4ec] text-[#14532d]",
                      aCerta && !reduzido && s.charadaCerta,
                      aErrada && "border-[#b3122a] bg-[#fdecee] text-[#7f1d1d]",
                      resultado && !aCerta && !aErrada && "border-border text-foreground-muted",
                      !resultado && !marcada && "border-border text-foreground",
                    )}
                    style={
                      !resultado && marcada
                        ? { borderColor: cores.acento, background: cores.suave, color: "#0b0b0c" }
                        : undefined
                    }
                  >
                    <input
                      type="radio"
                      name={grupo}
                      value={i}
                      checked={marcada}
                      onChange={() => setEscolha(i)}
                      className="sr-only"
                    />
                    <span
                      aria-hidden
                      className={cn(
                        "grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold",
                        aCerta && "bg-[#1f7a4d] text-white",
                        aErrada && "bg-[#b3122a] text-white",
                        !aCerta && !aErrada && !marcada && "bg-surface text-foreground-muted",
                      )}
                      style={
                        !aCerta && !aErrada && marcada ? { background: cores.acento, color: "#ffffff" } : undefined
                      }
                    >
                      {aCerta || aErrada ? <Marca certa={aCerta} /> : LETRAS[i]}
                    </span>
                    <span className="min-w-0 flex-1 font-medium">{preencher(opcao, valores)}</span>
                    {aCerta ? (
                      <span className="shrink-0 text-[0.68rem] font-bold uppercase">Resposta certa</span>
                    ) : null}
                    {aErrada ? <span className="shrink-0 text-[0.68rem] font-bold uppercase">Sua resposta</span> : null}
                  </label>
                );
              })}
            </div>
          </fieldset>

          {/* O resultado mora dentro da janela: o leitor de tela anuncia daqui. */}
          <div role="status" aria-live="polite" className={cn(resultado && "mt-3")}>
            {resultado ? (
              <div
                className={cn("rounded-xl px-3.5 py-3", !reduzido && s.entra)}
                style={{ background: resultado.certa ? "#e6f4ec" : cores.suave }}
              >
                <p className="text-small leading-snug font-semibold text-foreground">
                  <span className="sr-only">{resultado.certa ? "Acertou. " : "Não foi desta vez. "}</span>
                  {preencher(resultado.certa ? cfg.acertou : cfg.errou, valores)}
                </p>
                {!resultado.certa ? (
                  <p className="sr-only">A resposta certa: {preencher(item.opcoes[item.certa] as string, valores)}.</p>
                ) : null}
                {item.comentario ? (
                  <p className="mt-1 text-xs leading-relaxed text-foreground-muted">
                    {preencher(item.comentario, valores)}
                  </p>
                ) : null}
                {resultado.novas.map((f) => (
                  <p
                    key={f.id}
                    className="mt-2 inline-flex items-center gap-2 rounded-full bg-white py-0.5 pr-3 pl-1 text-[0.7rem] font-bold"
                    style={{ color: f.rara ? "#7a5a12" : cores.acento }}
                  >
                    <Arte nome={f.arte} artes={carregado.artes} tamanho={26} reduzido />
                    {f.rara ? "Figurinha rara: " : "Figurinha nova: "}
                    {f.nome}
                  </p>
                ))}
              </div>
            ) : null}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
            {resultado ? (
              <button
                ref={continuarRef}
                type="button"
                onClick={fechar}
                className={cn(
                  "ml-auto inline-flex min-h-11 items-center rounded-full px-5 text-small font-semibold text-white",
                  FOCO,
                )}
                style={{ background: cores.acento }}
              >
                {cfg.continuar ? preencher(cfg.continuar, valores) : "Continuar"}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={fechar}
                  className={cn(
                    "inline-flex min-h-11 items-center rounded-full border border-border-strong bg-white px-4 text-small font-semibold text-foreground hover:bg-surface-hover",
                    FOCO,
                  )}
                >
                  {cfg.pular ? preencher(cfg.pular, valores) : "Agora não"}
                </button>
                <button
                  type="submit"
                  disabled={escolha === null}
                  className={cn(
                    "inline-flex min-h-11 items-center rounded-full px-5 text-small font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40",
                    FOCO,
                  )}
                  style={{ background: cores.acento }}
                >
                  {cfg.responder ? preencher(cfg.responder, valores) : "Responder"}
                </button>
              </>
            )}
          </div>
          <p className="mt-3 text-center text-[0.66rem] text-foreground-subtle">
            Só por diversão: não muda nenhuma nota do lote.
          </p>
        </form>
      </div>
    </JanelaDaTemporada>
  );
}
