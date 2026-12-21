"use client";

import { useId, useState } from "react";
import {
  cinemaVisto,
  diarioDoRoteiro,
  formatarKg,
  preencherSemSobra,
  valoresDaTemporada,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { CinemaNoDiario } from "./cinema";
import { FOCO, useMovimentoReduzido } from "./comum";
import { Arte } from "./efeitos";
import { JanelaDaTemporada } from "./janela";
import type { Temporada } from "./motor-cliente";
import s from "./temporada.module.css";

/**
 * ROTEIRO (docs/TEMPORADAS.md): o DIÁRIO das cenas já vistas. As cenas em si
 * aparecem como as reações de sempre (motor-cliente.tsx); aqui fica só a
 * releitura: uma janela aberta pelo botão do cantinho e uma seção recolhível
 * na tela final. Cena ainda não vista não aparece (sem spoiler). Os textos vêm
 * do tema `roteiro`.
 */

interface PropsDoDiario {
  temporada: Temporada;
  total: number;
  /** Quilos da doação, das notas reais (só para a cena antiga, salva sem a fala). */
  kg: number;
}

function diarioDe({ temporada, total, kg }: PropsDoDiario) {
  const { carregado, estado, nome } = temporada;
  const { tema } = carregado;
  const valores = valoresDaTemporada(estado, tema, {
    nome,
    total,
    ...(tema.doacao ? { kg: formatarKg(kg) } : {}),
  });
  const grupos = diarioDoRoteiro(estado, tema, valores);
  return { grupos, valores, cenas: grupos.reduce((n, g) => n + g.cenas.length, 0) };
}

function contagem(n: number): string {
  return n === 1 ? "1 cena até aqui" : `${n} cenas até aqui`;
}

/** As cenas vistas, na ordem, por capítulo. `nivel` é o do título de capítulo (hierarquia de títulos). */
function ListaDoDiario({ temporada, total, kg, nivel }: PropsDoDiario & { nivel: "h3" | "h4" }) {
  const { carregado, cores } = temporada;
  const { grupos } = diarioDe({ temporada, total, kg });
  const Titulo = nivel;
  return (
    <div className="flex flex-col gap-5">
      {/* Cinema: as cutscenes já vistas, na ordem, cada uma com o "ver de novo". */}
      <CinemaNoDiario temporada={temporada} />
      {grupos.map((g, i) => (
        <section key={g.capitulo ?? `sem-capitulo-${i}`} data-capitulo-do-diario="">
          {g.capitulo ? (
            <Titulo
              className="flex items-center gap-3 font-sans text-[0.68rem] font-bold tracking-[0.18em] uppercase"
              style={{ color: cores.acento }}
            >
              {g.capitulo}
              <span aria-hidden className="h-px flex-1" style={{ background: `${cores.acento}33` }} />
            </Titulo>
          ) : null}
          <ul className={cn("flex flex-col gap-3", g.capitulo && "mt-2.5")}>
            {g.cenas.map((c) => (
              <li key={c.id} data-cena-do-diario={c.id} className="flex items-start gap-3">
                <span
                  aria-hidden
                  className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-full"
                  style={{ background: cores.suave }}
                >
                  {c.arte && carregado.artes[c.arte] ? (
                    <Arte nome={c.arte} artes={carregado.artes} tamanho={26} reduzido />
                  ) : (
                    <span className="size-1.5 rounded-full" style={{ background: cores.acento }} />
                  )}
                </span>
                <p className="min-w-0 flex-1 font-[Georgia,serif] text-[0.95rem] leading-relaxed text-[#2b2416]">
                  {c.fala}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** O botão do cantinho (só com `rotuloBotao` no tema) e a janela do diário. */
export function BotaoDoDiario(props: PropsDoDiario) {
  const { temporada } = props;
  const tituloId = useId();
  const reduzido = useMovimentoReduzido();
  const [aberto, setAberto] = useState(false);
  const roteiro = temporada.carregado.tema.roteiro;
  const { cenas, valores } = diarioDe(props);
  if (!roteiro?.rotuloBotao) return null;
  const { cores } = temporada;
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        data-botao-do-diario=""
        onClick={() => setAberto(true)}
        className={cn(
          "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold hover:bg-surface-hover",
          FOCO,
        )}
        style={{ borderColor: `${cores.acento}55`, color: cores.acento }}
      >
        <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
          <path
            d="M4 3.5h9.5a2 2 0 0 1 2 2V17H6a2 2 0 0 1-2-2zM4 15a2 2 0 0 1 2-2h9.5M7.5 6.5h5M7.5 9.5h3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {preencherSemSobra(roteiro.rotuloBotao, valores)}
        <span className="text-foreground-muted tabular-nums">{cenas}</span>
      </button>
      {aberto ? (
        <JanelaDaTemporada rotuloId={tituloId} aoFechar={() => setAberto(false)} className="max-w-[34rem]">
          <div
            data-diario=""
            className={cn("overflow-hidden rounded-2xl border bg-[#fffdf6] shadow-2xl", !reduzido && s.entra)}
            style={{ borderColor: `${cores.acento}44` }}
          >
            <div
              className="flex items-start justify-between gap-3 border-b px-5 pt-4 pb-3 sm:px-6"
              style={{
                borderColor: `${cores.acento}22`,
                background: `linear-gradient(180deg, ${cores.suave}, #fffdf6)`,
              }}
            >
              <div className="min-w-0">
                <h2 id={tituloId} className="font-[Georgia,serif] text-xl leading-tight font-bold text-[#2b2416]">
                  {preencherSemSobra(roteiro.titulo, valores)}
                </h2>
                <p className="mt-0.5 text-xs text-[#6f5a2e] tabular-nums">{contagem(cenas)}</p>
              </div>
              <button
                type="button"
                onClick={() => setAberto(false)}
                className={cn(
                  "inline-flex min-h-9 shrink-0 items-center rounded-full border border-border-strong bg-white px-3.5 text-xs font-semibold text-foreground hover:bg-surface-hover",
                  FOCO,
                )}
              >
                Fechar
              </button>
            </div>
            <div className="px-5 py-4 sm:px-6">
              {cenas === 0 ? (
                <div className="flex flex-col gap-4">
                  <CinemaNoDiario temporada={temporada} />
                  <p className="text-small leading-relaxed text-[#6f5a2e]">
                    {roteiro.vazio
                      ? preencherSemSobra(roteiro.vazio, valores)
                      : "As cenas entram aqui conforme a história anda."}
                  </p>
                </div>
              ) : (
                <ListaDoDiario {...props} nivel="h3" />
              )}
            </div>
          </div>
        </JanelaDaTemporada>
      ) : null}
    </>
  );
}

/** A mesma lista, como seção recolhível da tela final (antes do jornal). */
export function DiarioNaTelaFinal(props: PropsDoDiario) {
  const { temporada } = props;
  const id = useId();
  const [aberto, setAberto] = useState(true);
  const roteiro = temporada.carregado.tema.roteiro;
  const { cenas, valores } = diarioDe(props);
  const filmes = cinemaVisto(temporada.estado, temporada.carregado.tema).length;
  if (!roteiro || (cenas === 0 && !roteiro.vazio && filmes === 0)) return null;
  const { cores } = temporada;
  return (
    <div data-diario-final="" className="border-t px-5 py-4 sm:px-7" style={{ borderColor: `${cores.acento}22` }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-display text-body font-bold text-foreground">
          {preencherSemSobra(roteiro.titulo, valores)}{" "}
          {cenas > 0 ? <span className="text-small text-foreground-muted tabular-nums">{contagem(cenas)}</span> : null}
        </h3>
        {cenas > 0 ? (
          <button
            type="button"
            aria-expanded={aberto}
            aria-controls={`${id}-diario`}
            onClick={() => setAberto((v) => !v)}
            className={cn("rounded-full px-3 py-1 text-xs font-semibold hover:bg-surface-hover", FOCO)}
            style={{ color: cores.acento }}
          >
            {aberto ? "Recolher" : "Reler"}
          </button>
        ) : null}
      </div>
      {cenas === 0 ? (
        <div className="mt-2 flex max-w-[44rem] flex-col gap-3">
          <CinemaNoDiario temporada={temporada} />
          <p className="text-small text-foreground-muted">{preencherSemSobra(roteiro.vazio ?? "", valores)}</p>
        </div>
      ) : aberto ? (
        <div id={`${id}-diario`} className="mt-3 max-w-[44rem] rounded-xl bg-[#fffdf6] px-4 py-4 sm:px-5">
          <ListaDoDiario {...props} nivel="h4" />
        </div>
      ) : null}
    </div>
  );
}
