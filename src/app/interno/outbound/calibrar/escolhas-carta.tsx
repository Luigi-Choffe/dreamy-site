"use client";

import { useEffect, useId, useRef, useState } from "react";
import type { LetterEscolhaRapida, LetterIdeia } from "@/lib/outbound/types";
import { cn } from "@/lib/utils/cn";
import { gravarEscolhaRapidaAction } from "./actions";
import { voltarCampo } from "./fluxo";

/**
 * Guia v4, Calibrador carta única (calibragem-04): "Qual assunto você abriria?"
 * com as três alternativas e "nenhum", e, recolhido, "As 3 ideias que o NIX
 * considerou" para marcar a preferida. Um toque grava (tocar de novo desfaz),
 * por avaliador. A ordem dos assuntos é embaralhada por carta e avaliador, e o
 * estilo (pessoal, curioso, gatilho) não aparece: os dois enviesariam a escolha.
 */

export interface EscolhaNaTela {
  assunto?: LetterEscolhaRapida["assunto"];
  ideia?: number;
}

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const ROTULO = "text-xs font-semibold tracking-wide text-foreground-subtle uppercase";

/** Embaralha 0..n-1 de forma estável por semente (mesma carta, mesma ordem para a mesma pessoa). */
export function ordemEstavel(n: number, semente: string): number[] {
  let h = 2166136261;
  for (const ch of semente) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  const ordem = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i -= 1) {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    const j = h % (i + 1);
    [ordem[i], ordem[j]] = [ordem[j] as number, ordem[i] as number];
  }
  return ordem;
}

export function EscolhasDaCarta({
  letterId,
  assuntos,
  ideias,
  escolha,
  aoMudar,
  avaliador,
  isDemo,
  aoReagir,
  idDoAssunto,
  destacarAssunto = false,
}: {
  letterId: string;
  assuntos?: string[];
  ideias?: LetterIdeia[];
  escolha: EscolhaNaTela;
  aoMudar: (nova: EscolhaNaTela) => void;
  avaliador: string;
  isDemo: boolean;
  /** Temporada (docs/TEMPORADAS.md): a escolha vira reação junto do botão tocado. Não muda o que é gravado. */
  aoReagir?: (campo: "assunto" | "ideia", botao: Element) => void;
  /** Âncora do bloco do assunto (o aviso "falta o assunto" leva até aqui). */
  idDoAssunto?: string;
  /** Aviso suave: o veredito foi dado e o assunto ainda não. */
  destacarAssunto?: boolean;
}) {
  const id = useId();
  const [erro, setErro] = useState("");
  // A escolha mais recente da tela e o número do último pedido de cada campo: a falha de um pedido só
  // desfaz o campo DELE, e só se nenhum toque mais novo veio depois.
  const escolhaRef = useRef(escolha);
  useEffect(() => {
    escolhaRef.current = escolha;
  }, [escolha]);
  const pedidos = useRef({ assunto: 0, ideia: 0 });
  if ((!assuntos || assuntos.length !== 3) && (!ideias || ideias.length === 0)) return null;
  const ordem = ordemEstavel(3, `${letterId}:${avaliador}`);

  const gravar = async (campo: "assunto" | "ideia", valor: number | "nenhum" | null, anterior: EscolhaNaTela) => {
    pedidos.current[campo] += 1;
    const pedido = pedidos.current[campo];
    /**
     * Volta só o campo que falhou. Antes a tela inteira voltava ao retrato de antes do toque: falhar o
     * assunto apagava da tela a ideia que tinha sido gravada com sucesso nesse meio-tempo.
     */
    const desfazerOCampo = () => {
      if (pedidos.current[campo] !== pedido) return;
      aoMudar(voltarCampo(escolhaRef.current, anterior, campo));
    };
    setErro("");
    const dados = new FormData();
    dados.set("operacao", JSON.stringify({ letterId, campo, valor }));
    dados.set("avaliador", avaliador);
    if (isDemo) dados.set("demo", "1");
    try {
      const r = await gravarEscolhaRapidaAction(dados);
      if (!r.ok) {
        desfazerOCampo();
        setErro(r.error ?? "Não deu para gravar a escolha. Tente de novo.");
      }
    } catch {
      desfazerOCampo();
      setErro("Sem resposta do servidor. Confira se o app continua rodando e toque de novo.");
    }
  };

  const escolher = (campo: "assunto" | "ideia", valor: number | "nenhum", botao?: Element) => {
    const anterior = escolha;
    const atual = campo === "assunto" ? escolha.assunto : escolha.ideia;
    const novoValor = atual === valor ? null : valor;
    const nova: EscolhaNaTela = { ...escolha };
    if (novoValor === null) delete nova[campo];
    else if (campo === "assunto") nova.assunto = novoValor as EscolhaNaTela["assunto"];
    else nova.ideia = novoValor as number;
    escolhaRef.current = nova;
    aoMudar(nova);
    void gravar(campo, novoValor, anterior);
    if (novoValor !== null && botao) aoReagir?.(campo, botao);
  };

  const jaEscolheuIdeia = escolha.ideia !== undefined;

  const CHIP = cn(
    "inline-flex min-h-10 w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-small font-semibold",
    FOCO,
  );

  return (
    <section
      aria-label="Assunto e ideia desta carta"
      className="mt-4 rounded-2xl border border-border-strong/60 bg-white px-5 py-4 shadow-sm sm:px-8"
    >
      {assuntos && assuntos.length === 3 ? (
        <div
          id={idDoAssunto}
          data-tour="assunto"
          className={cn(
            "scroll-mt-6 rounded-xl transition-shadow",
            destacarAssunto && "ring-2 ring-warning ring-offset-8 ring-offset-white",
          )}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 id={`${id}-titulo`} className="font-display text-body font-bold text-foreground">
              Qual assunto você abriria?
            </h3>
            <p className="text-xs text-foreground-subtle">um toque grava; toque de novo para desfazer</p>
          </div>
          <p className="mt-1 text-xs text-foreground-muted">
            Imagine a carta chegando na sua caixa de entrada, onde só o assunto aparece. Os assuntos mais escolhidos vão
            para o teste do primeiro envio.
          </p>
          <div role="group" aria-labelledby={`${id}-titulo`} className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {ordem.map((i) => {
              const ativo = escolha.assunto === i;
              return (
                <button
                  key={i}
                  type="button"
                  aria-pressed={ativo}
                  onClick={(e) => escolher("assunto", i, e.currentTarget)}
                  className={cn(
                    CHIP,
                    "[font-family:Arial,Helvetica,sans-serif]",
                    ativo
                      ? "border-brand-strong bg-brand-soft-strong text-foreground"
                      : "border-border-strong bg-white text-foreground hover:bg-surface-hover",
                  )}
                >
                  <span
                    aria-hidden
                    className={cn(
                      "grid size-4 shrink-0 place-items-center rounded-full border",
                      ativo ? "border-brand-strong bg-brand-strong" : "border-border-strong",
                    )}
                  >
                    {ativo ? <span className="size-1.5 rounded-full bg-white" /> : null}
                  </span>
                  {assuntos[i]}
                </button>
              );
            })}
            <button
              type="button"
              aria-pressed={escolha.assunto === "nenhum"}
              onClick={(e) => escolher("assunto", "nenhum", e.currentTarget)}
              className={cn(
                CHIP,
                "font-medium",
                escolha.assunto === "nenhum"
                  ? "border-foreground bg-foreground text-background"
                  : "border-dashed border-border-strong text-foreground-muted hover:bg-surface-hover hover:text-foreground",
              )}
            >
              Nenhum me faria abrir
            </button>
          </div>
        </div>
      ) : null}

      {ideias && ideias.length > 0 ? (
        <details
          data-tour="ideias"
          className={cn("group", assuntos?.length === 3 ? "mt-4 border-t border-border pt-3" : "")}
        >
          <summary
            className={cn(
              "flex cursor-pointer list-none items-center justify-between gap-3 rounded-lg py-1 [&::-webkit-details-marker]:hidden",
              FOCO,
            )}
          >
            <span className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-display text-small font-bold text-foreground">
                {ideias.length === 1
                  ? "A ideia que o NIX considerou"
                  : `As ${ideias.length} ideias que o NIX considerou`}
              </span>
              {escolha.ideia !== undefined ? (
                <span className="text-xs font-semibold text-brand-strong">você marcou a {escolha.ideia + 1}</span>
              ) : (
                <span className="text-xs text-foreground-subtle">
                  opcional: qual faria o dono pensar &ldquo;que legal, ninguém tinha me mostrado isso&rdquo;?
                </span>
              )}
            </span>
            <span aria-hidden className="text-foreground-subtle transition-transform group-open:rotate-180">
              ⌄
            </span>
          </summary>
          <ol className="mt-3 flex flex-col gap-2">
            {ideias.map((ideia, i) => {
              const ativo = escolha.ideia === i;
              return (
                <li
                  key={i}
                  className={cn(
                    "rounded-xl border px-4 py-3",
                    ativo ? "border-brand-strong bg-brand-soft" : "border-border bg-surface",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1 basis-64">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className={ROTULO}>Ideia {i + 1}</span>
                        {/* Qual ideia virou a carta e a nota do redator só aparecem DEPOIS da escolha dela:
                            antes, as duas marcas diziam qual era a "certa" e a preferência deixava de ser dela. */}
                        {jaEscolheuIdeia && ideia.escolhida ? (
                          <span
                            data-ideia-da-carta
                            className="rounded-full bg-foreground px-2 py-0.5 text-[0.65rem] font-bold text-background"
                          >
                            a da carta
                          </span>
                        ) : null}
                        {jaEscolheuIdeia ? (
                          <span className="text-xs text-foreground-subtle tabular-nums">
                            caramba {String(ideia.caramba).replace(".", ",")} de 10
                          </span>
                        ) : null}
                      </p>
                      <p className="mt-1 text-small leading-relaxed font-semibold text-foreground">{ideia.oQue}</p>
                      <p className="mt-1 text-xs leading-relaxed text-foreground-muted">
                        <span className="font-semibold text-foreground">Para quem: </span>
                        {ideia.paraQuem}
                      </p>
                      <p className="mt-0.5 text-xs leading-relaxed text-foreground-muted">
                        <span className="font-semibold text-foreground">Por que agora: </span>
                        {ideia.porQueAgora}
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-pressed={ativo}
                      onClick={(e) => escolher("ideia", i, e.currentTarget)}
                      className={cn(
                        "inline-flex min-h-9 shrink-0 items-center rounded-full border px-3 text-xs font-semibold",
                        FOCO,
                        ativo
                          ? "border-brand-strong bg-brand-strong text-white"
                          : "border-border-strong text-foreground hover:bg-surface-hover",
                      )}
                    >
                      {ativo ? "Preferida" : "Prefiro esta"}
                      <span className="sr-only">: ideia {i + 1}</span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ol>
        </details>
      ) : null}

      {erro ? (
        <p role="alert" className="mt-3 rounded-lg bg-warning-soft px-3 py-2 text-xs text-foreground">
          {erro}
        </p>
      ) : null}
    </section>
  );
}
