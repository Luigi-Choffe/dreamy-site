"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

/**
 * Pedaços interativos do placar da Central: o número que conta quando muda e a
 * tendência com leitura por coluna. Movimento reduzido: o número troca direto.
 */

// ─── Número que conta ao mudar ───────────────────────────────────────────────

const DURACAO_MS = 700;

function formatar(n: number, casas: number): string {
  return n.toLocaleString("pt-BR", { minimumFractionDigits: casas, maximumFractionDigits: casas });
}

/**
 * Mostra `valor` já pronto no render (igual ao do servidor) e, quando a
 * auto-atualização traz um valor diferente, conta do antigo até o novo
 * escrevendo direto no texto do elemento (sem re-render por quadro); no fim, o
 * texto é o mesmo que o React renderizou. O número que mudou brilha um instante.
 */
export function Numero({ valor, casas = 0, className }: { valor: number; casas?: number; className?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const anterior = useRef(valor);

  useEffect(() => {
    const de = anterior.current;
    anterior.current = valor;
    const alvo = el.current;
    if (de === valor || !alvo) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const final = formatar(valor, casas);
    const inicio = performance.now();
    let quadro = 0;
    let apagar = 0;
    alvo.dataset.mudou = "1";
    const passo = (t: number) => {
      const p = Math.min(1, (t - inicio) / DURACAO_MS);
      const atual = de + (valor - de) * (1 - (1 - p) ** 3);
      alvo.textContent = p < 1 ? formatar(casas === 0 ? Math.round(atual) : atual, casas) : final;
      if (p < 1) quadro = requestAnimationFrame(passo);
      else apagar = window.setTimeout(() => delete alvo.dataset.mudou, 900);
    };
    quadro = requestAnimationFrame(passo);
    return () => {
      cancelAnimationFrame(quadro);
      window.clearTimeout(apagar);
      alvo.textContent = final;
      delete alvo.dataset.mudou;
    };
  }, [valor, casas]);

  return (
    <span
      ref={el}
      className={`tabular-nums transition-[text-shadow] duration-700 data-[mudou]:[text-shadow:0_0_18px_currentColor] ${className ?? ""}`}
    >
      {formatar(valor, casas)}
    </span>
  );
}

// ─── Tendência: pequenos múltiplos com leitura por coluna ────────────────────

export interface SerieDaTendencia {
  id: string;
  rotulo: string;
  valores: number[];
}

export interface TendenciaProps {
  /** Rótulo curto de cada coluna ("07/12" ou "sem. 07/12"). */
  colunas: string[];
  /** Rótulo longo, para a leitura ("semana de 07/12 a 13/12"). */
  colunasLongas: string[];
  series: SerieDaTendencia[];
  /** Coluna que ainda está correndo (hoje ou a semana atual): desenhada mais clara. */
  colunaAtual: number;
}

/**
 * Uma linha por medida, cada uma na própria escala (nunca dois eixos no mesmo
 * gráfico). Passar o mouse ou usar as setas escolhe uma coluna e a leitura no
 * topo mostra as quatro medidas daquele período.
 */
export function TendenciaInterativa({ colunas, colunasLongas, series, colunaAtual }: TendenciaProps) {
  const [ativa, setAtiva] = useState<number | null>(null);
  const idLeitura = useId();
  const n = colunas.length;
  const escolhida = ativa ?? n - 1;

  const teclado = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const delta = e.key === "ArrowRight" ? 1 : -1;
      setAtiva(Math.min(n - 1, Math.max(0, escolhida + delta)));
    } else if (e.key === "Home") {
      e.preventDefault();
      setAtiva(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setAtiva(n - 1);
    }
  };

  const leitura = series.map((s) => `${s.rotulo.toLowerCase()}: ${formatar(s.valores[escolhida] ?? 0, 0)}`).join(" · ");

  return (
    <div
      tabIndex={0}
      role="group"
      aria-label="Tendência. Use as setas para escolher o período."
      aria-describedby={idLeitura}
      onKeyDown={teclado}
      onMouseLeave={() => setAtiva(null)}
      className="rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus"
    >
      <p id={idLeitura} aria-live="polite" className="min-h-10 text-small text-foreground">
        <span className="font-semibold">{colunasLongas[escolhida]}</span>
        {escolhida === colunaAtual ? <span className="text-foreground-muted"> (ainda correndo)</span> : null}
        <span className="block text-xs text-foreground-muted">{leitura}</span>
      </p>
      <div className="mt-3 flex flex-col gap-3">
        {series.map((s) => {
          const max = Math.max(1, ...s.valores);
          const total = s.valores.reduce((a, b) => a + b, 0);
          return (
            <div key={s.id} className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] items-end gap-x-3">
              <div className="min-w-0 pb-0.5">
                <p className="truncate text-xs font-medium text-foreground-muted">{s.rotulo}</p>
                <p className="font-display text-body leading-none font-bold text-foreground tabular-nums">
                  {formatar(total, 0)}
                  <span className="ml-1 font-sans text-xs font-normal text-foreground-subtle">no período</span>
                </p>
              </div>
              <div className="flex h-12 items-end gap-[2px]" aria-hidden>
                {s.valores.map((v, i) => {
                  const altura = v === 0 ? 0 : Math.max(8, (v / max) * 100);
                  const marcada = i === escolhida;
                  return (
                    <div
                      key={i}
                      onMouseEnter={() => setAtiva(i)}
                      className={`relative flex h-full min-w-0 flex-1 items-end rounded-[4px] transition-colors duration-150 ${marcada ? "bg-foreground/[0.05]" : ""}`}
                    >
                      {v === 0 ? (
                        <span className="h-[2px] w-full rounded-full bg-border-strong" />
                      ) : (
                        <span
                          className={`w-full rounded-t-[4px] ${i === colunaAtual ? "bg-brand-strong/45" : "bg-brand-strong"}`}
                          style={{ height: `${altura}%` }}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
        <div className="grid grid-cols-[minmax(0,7.5rem)_minmax(0,1fr)] gap-x-3" aria-hidden>
          <span />
          <div className="flex justify-between text-xs text-foreground-subtle tabular-nums">
            <span>{colunas[0]}</span>
            {n > 2 ? <span>{colunas[Math.floor((n - 1) / 2)]}</span> : null}
            <span>{colunas[n - 1]}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
