"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  acessorioDoMork,
  canecaDe,
  canteiroDe,
  dataPorExtenso,
  diffPorPalavra,
  exigenciasDaConquista,
  formatarKg,
  itensDoCloset,
  juntarNomes,
  limparNome,
  luzesDoMar,
  marAceso,
  NOME_DO_BICHO_MAX,
  preencher,
  totalCortado,
  visualDoMork,
  type Muda,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { MorkCrt } from "../../mork-crt";
import { FOCO, useMovimentoReduzido } from "./comum";
import { Arte } from "./efeitos";
import type { Temporada } from "./motor-cliente";
import { useLugar } from "./paraquedas";
import s from "./temporada.module.css";

/**
 * Fase 3 das temporadas (docs/TEMPORADAS.md): efeitos `bastao-de-luz`,
 * `closet`, `canteiro`, `caneca` e `caneta-vermelha`, e os bichinhos com nome
 * (com o certificado de adoção). Genéricos: textos, cores e artes vêm do tema.
 */

/* ─── O MORK vestido (closet) ─────────────────────────────────────────────── */

function LinhasDeVelocidade({ px, cor }: { px: number; cor: string }) {
  const raios = Array.from({ length: 16 }, (_, i) => (i * 360) / 16);
  return (
    <svg
      viewBox="-50 -50 100 100"
      width={px * 1.7}
      height={px * 1.7}
      aria-hidden
      focusable="false"
      className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2"
    >
      {raios.map((a, i) => (
        <line
          key={a}
          x1={Math.cos((a * Math.PI) / 180) * (i % 2 ? 30 : 34)}
          y1={Math.sin((a * Math.PI) / 180) * (i % 2 ? 30 : 34)}
          x2={Math.cos((a * Math.PI) / 180) * 49}
          y2={Math.sin((a * Math.PI) / 180) * 49}
          stroke={cor}
          strokeOpacity="0.55"
          strokeWidth={i % 2 ? 1.4 : 2.4}
          strokeLinecap="round"
        />
      ))}
    </svg>
  );
}

/** O MORK com o visual escolhido no closet (ou, sem closet, o acessório do último marco). */
export function MorkVestido({
  temporada,
  px,
  visualId,
}: {
  temporada: Temporada;
  px: number;
  /** Para a prévia do closet: vestir este item em vez do escolhido ("" = sem nada). */
  visualId?: string;
}) {
  const { estado, carregado, cores } = temporada;
  const { tema, artes } = carregado;
  const visual =
    visualId === undefined
      ? visualDoMork(estado, tema)
      : tema.closet?.itens.find((i) => i.id === visualId && visualId !== "");
  const semCloset = visualId === undefined && !tema.closet;
  const arte = visual ? visual.arte : semCloset ? acessorioDoMork(estado, tema) : undefined;
  const chibi = Boolean(visual?.chibi);
  const tamanho = chibi ? Math.round(px * 0.78) : px;
  const topo = visual?.posicao === "topo";
  return (
    <span aria-hidden className="relative inline-flex shrink-0 items-center justify-center" style={{ width: px }}>
      {chibi ? <LinhasDeVelocidade px={px} cor={cores.acento} /> : null}
      <span className="relative">
        <MorkCrt tamanho="sm" px={tamanho} estado="ok" />
        {arte ? (
          <span
            className={cn("absolute", topo ? "left-1/2 -translate-x-1/2" : "rotate-12")}
            style={topo ? { top: -tamanho * 0.42 } : { top: -tamanho * 0.22, right: -tamanho * 0.3 }}
          >
            <Arte nome={arte} artes={artes} tamanho={Math.round(tamanho * (topo ? 0.75 : 0.6))} />
          </span>
        ) : null}
      </span>
    </span>
  );
}

const CARTAO_DO_CLOSET =
  "relative flex h-full w-full flex-col items-center justify-start gap-1 rounded-xl border bg-white px-1.5 pt-2 pb-2.5";

/** O selinho de "vestido agora" no canto do item escolhido. */
function MarcaDeEscolhido({ cor }: { cor: string }) {
  return (
    <span
      aria-hidden
      className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full text-white shadow-sm"
      style={{ background: cor }}
    >
      <svg viewBox="0 0 12 12" className="size-3" focusable="false">
        <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export function ClosetDoMork({ temporada }: { temporada: Temporada }) {
  const { estado, carregado, cores } = temporada;
  const closet = carregado.tema.closet;
  if (!closet) return null;
  const itens = itensDoCloset(estado, carregado.tema);
  const vestido = visualDoMork(estado, carregado.tema)?.id ?? "";
  const vestir = (id: string, nome: string) =>
    temporada.mudar(
      (e) => {
        const novo = { ...e };
        if (id) novo.visual = id;
        else delete novo.visual;
        return novo;
      },
      id ? `O MORK vestiu: ${nome}.` : "O MORK tirou o acessório.",
    );
  // Escolhido: borda de 2px e fundo na cor da casa; os outros, borda neutra (nunca a cor do texto).
  const escolhido = (sim: boolean) =>
    sim
      ? { borderColor: cores.acento, background: cores.suave, boxShadow: `inset 0 0 0 1px ${cores.acento}` }
      : { borderColor: "#e5e2dc" };
  return (
    <div>
      <h4 className="text-xs font-bold tracking-wide text-foreground-muted uppercase">{closet.titulo}</h4>
      <ul className="mt-2 grid grid-cols-3 gap-2 pt-1 pr-1 sm:grid-cols-5" aria-label={closet.titulo}>
        <li>
          <button
            type="button"
            aria-pressed={vestido === ""}
            onClick={() => vestir("", "")}
            className={cn(CARTAO_DO_CLOSET, FOCO)}
            style={escolhido(vestido === "")}
          >
            {vestido === "" ? <MarcaDeEscolhido cor={cores.acento} /> : null}
            <span className="grid h-11 place-items-center">
              <MorkVestido temporada={temporada} px={34} visualId="" />
            </span>
            <span className="text-[0.64rem] font-semibold text-foreground">Sem nada</span>
          </button>
        </li>
        {itens.map(({ item, livre }) => {
          const f = carregado.tema.figurinhas.find((x) => x.id === item.figurinha);
          return (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={vestido === item.id}
                disabled={!livre}
                title={livre ? `Vestir: ${item.nome}` : `Destrava com a figurinha: ${f?.nome ?? item.figurinha}`}
                onClick={() => vestir(item.id, item.nome)}
                className={cn(
                  CARTAO_DO_CLOSET,
                  "disabled:cursor-not-allowed disabled:border-dashed disabled:bg-surface",
                  FOCO,
                )}
                style={escolhido(vestido === item.id)}
              >
                {vestido === item.id ? <MarcaDeEscolhido cor={cores.acento} /> : null}
                <span className={cn("grid h-11 place-items-center", !livre && "opacity-30 grayscale")}>
                  <MorkVestido temporada={temporada} px={34} visualId={item.id} />
                </span>
                <span className="text-[0.64rem] leading-tight font-semibold text-foreground">
                  {item.nome}
                  {!livre ? (
                    <span className="block font-normal text-foreground-subtle">{f ? f.como : "bloqueado"}</span>
                  ) : null}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ─── Bastão de luz e o mar ───────────────────────────────────────────────── */

function DesenhoDoBastao({ cor, angulo, aceso }: { cor: string; angulo: number; aceso: number }) {
  const id = useId();
  return (
    <svg
      viewBox="0 0 60 140"
      width={42}
      height={98}
      aria-hidden
      focusable="false"
      style={{ transform: `rotate(${angulo}deg)`, transformOrigin: "50% 92%", transition: "transform 120ms ease-out" }}
    >
      <defs>
        <radialGradient id={`${id}-luz`}>
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor={cor} />
          <stop offset="1" stopColor={cor} stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle cx="30" cy="30" r={22 + aceso * 8} fill={`url(#${id}-luz)`} opacity={0.5 + aceso * 0.5} />
      <circle cx="30" cy="30" r="17" fill="#ffffff" stroke={cor} strokeWidth="3" />
      <circle cx="30" cy="30" r="9" fill={cor} opacity="0.85" />
      <rect x="25" y="46" width="10" height="84" rx="5" fill="#2b2433" />
      <rect x="27" y="52" width="3" height="60" rx="1.5" fill="#ffffff" opacity="0.25" />
    </svg>
  );
}

function MarDeLuzes({ cor, fracao, n, reduzido }: { cor: string; fracao: number; n: number; reduzido: boolean }) {
  const luzes = luzesDoMar(n);
  const acesas = Math.round(fracao * n);
  return (
    <span aria-hidden className="pointer-events-none absolute inset-0">
      {luzes.map((l, i) => (
        <span
          key={`${l.x}-${l.y}`}
          className={cn("absolute size-1.5 rounded-full", i < acesas && !reduzido && s.luzPisca)}
          style={{
            left: `${l.x}%`,
            top: `${l.y}%`,
            background: i < acesas ? cor : "#ffffff22",
            boxShadow: i < acesas ? `0 0 6px ${cor}` : "none",
            animationDelay: `${l.atraso}s`,
            transition: "background 300ms, box-shadow 300ms",
          }}
        />
      ))}
    </span>
  );
}

/** Nos marcos: ela balança o bastão (arrastando ou com as setas) e o mar acende atrás. */
/** Quanto o bastão fica na tela depois de o mar acender, e sem ninguém mexer nele. */
const BASTAO_ACESO_MS = 4000;
const BASTAO_PARADO_MS = 20_000;

export function BastaoNaTela({ temporada }: { temporada: Temporada }) {
  const textos = temporada.carregado.tema.bastao;
  const reduzido = useMovimentoReduzido();
  const lugar = useLugar();
  const [angulo, setAngulo] = useState(0);
  const [balancos, setBalancos] = useState(0);
  const lado = useRef<-1 | 0 | 1>(0);
  const arrasto = useRef<{ x0: number } | null>(null);
  const anunciou = useRef(false);
  const contados = useRef(0);
  // O bastão sai sozinho: uns segundos depois de o mar acender inteiro, ou se ela não mexer nele por um
  // tempo. Sem isso, quem seguia sem clicar em "pronto" ficava sem cenas, charadas e paraquedas.
  const fecharBastao = temporada.fecharBastao;
  const aceso = Boolean(textos) && balancos >= (textos?.balancos ?? Infinity);
  useEffect(() => {
    const t = window.setTimeout(fecharBastao, aceso ? BASTAO_ACESO_MS : BASTAO_PARADO_MS);
    return () => window.clearTimeout(t);
    // Recomeça a cada balanço (ela está brincando) e quando acende.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [balancos, aceso]);
  if (!textos || !lugar) return null;
  const meta = textos.balancos;
  const fracao = marAceso(balancos, meta);
  const cheio = fracao >= 1;

  const inclinar = (a: number) => {
    const v = Math.max(-40, Math.min(40, a));
    setAngulo(v);
    const novo = v > 14 ? 1 : v < -14 ? -1 : 0;
    if (novo !== 0 && novo !== lado.current) {
      if (lado.current !== 0) {
        // Conta fora do atualizador: anunciar muda o estado do pai (nunca durante o render).
        const n = Math.min(meta, contados.current + 1);
        contados.current = n;
        setBalancos(n);
        if (n >= meta && !anunciou.current) {
          anunciou.current = true;
          temporada.anunciar("O mar de luzes acendeu inteiro.");
        }
        if (temporada.estado.som) {
          try {
            navigator.vibrate?.(8);
          } catch {
            // Sem vibração: segue.
          }
        }
      }
      lado.current = novo;
    }
  };
  const lateral = lugar.modo === "lateral";
  const conteudo = (
    <div className={cn("flex gap-3", lateral ? "flex-col" : "items-center")}>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${textos.titulo}. Use as setas para balançar.`}
        aria-valuemin={0}
        aria-valuemax={meta}
        aria-valuenow={balancos}
        aria-valuetext={cheio ? "Mar aceso" : `${balancos} de ${meta} balançadas`}
        className={cn(
          "relative grid shrink-0 cursor-grab touch-none place-items-center overflow-hidden rounded-xl select-none active:cursor-grabbing",
          lateral ? "h-36 w-full" : "h-[88px] w-28",
          FOCO,
        )}
        style={{ background: "linear-gradient(180deg, #120d1f, #2a1d45)" }}
        onPointerDown={(e) => {
          arrasto.current = { x0: e.clientX };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!arrasto.current) return;
          inclinar((e.clientX - arrasto.current.x0) * 0.8);
        }}
        onPointerUp={() => {
          arrasto.current = null;
          setAngulo(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault();
            inclinar(e.key === "ArrowLeft" ? -32 : 32);
          }
        }}
        onKeyUp={() => setAngulo(0)}
      >
        <MarDeLuzes cor={textos.cor} fracao={fracao} n={lateral ? 42 : 18} reduzido={reduzido} />
        <span className={lateral ? "" : "scale-75"}>
          <DesenhoDoBastao cor={textos.cor} angulo={reduzido ? 0 : angulo} aceso={fracao} />
        </span>
      </div>
      <div className={cn("min-w-0", lateral ? "text-center" : "flex-1")}>
        <p className={cn("leading-snug font-semibold text-foreground", lateral ? "text-[0.82rem]" : "text-[0.74rem]")}>
          {cheio ? textos.fraseFinal : textos.titulo}
        </p>
        {!cheio ? <p className="mt-0.5 text-[0.7rem] leading-snug text-foreground-muted">{textos.instrucao}</p> : null}
        <div className={cn("mt-2 flex gap-2", lateral && "justify-center")}>
          {!cheio ? (
            <button
              type="button"
              onClick={() => inclinar(lado.current === 1 ? -32 : 32)}
              className={cn(
                "inline-flex min-h-9 items-center rounded-full border px-3 text-xs font-semibold text-foreground",
                FOCO,
              )}
            >
              Balançar
            </button>
          ) : null}
          <button
            type="button"
            onClick={temporada.fecharBastao}
            className={cn(
              "inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-semibold text-white",
              FOCO,
            )}
            style={{ background: textos.cor }}
          >
            {textos.pronto}
          </button>
        </div>
      </div>
    </div>
  );
  const encaixe = lateral ? document.querySelector("[data-paraquedas-lateral]") : null;
  if (encaixe) {
    return createPortal(
      <div
        data-bastao=""
        className="rounded-2xl border bg-white px-4 py-4 shadow-sm"
        style={{ borderColor: `${textos.cor}44` }}
      >
        {conteudo}
      </div>,
      encaixe,
    );
  }
  const faixa = lateral ? null : document.querySelector("[data-faixa-temporada]");
  if (faixa) {
    return createPortal(
      <div data-bastao="" className={cn("px-2 py-2", s.faixaParaquedas)}>
        {conteudo}
      </div>,
      faixa,
    );
  }
  return createPortal(
    <div
      data-bastao=""
      className={cn(
        "fixed bottom-4 z-40 rounded-2xl border bg-white px-4 py-3 shadow-lg",
        lateral ? "right-6 w-[300px]" : "inset-x-3",
      )}
    >
      {conteudo}
    </div>,
    document.body,
  );
}

/** As estrelas colecionáveis, no álbum. */
export function EstrelasDaTemporada({ temporada }: { temporada: Temporada }) {
  const cfg = temporada.carregado.tema.bastao?.estrelas;
  const cor = temporada.carregado.tema.bastao?.cor ?? temporada.cores.acento;
  if (!cfg) return null;
  const tem = Math.min(cfg.total, temporada.estado.estrelas);
  return (
    <div>
      <h4 className="text-xs font-bold tracking-wide text-foreground-muted uppercase">
        {cfg.nome}{" "}
        <span className="font-semibold tabular-nums">
          · {tem} de {cfg.total}
        </span>
      </h4>
      <p className="sr-only">
        {tem} de {cfg.total}. Uma a cada {cfg.aCada} cartas.
      </p>
      <div aria-hidden className="mt-1.5 flex gap-1.5">
        {Array.from({ length: cfg.total }, (_, i) => (
          <svg key={i} viewBox="0 0 24 24" width={22} height={22} focusable="false">
            <path
              d="M12 2l2.9 6.6 7.1.6-5.4 4.7 1.6 7.1L12 17.3 5.8 21l1.6-7.1L2 9.2l7.1-.6z"
              fill={i < tem ? cor : "none"}
              stroke={i < tem ? cor : "#c9c9d1"}
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
          </svg>
        ))}
      </div>
    </div>
  );
}

/** A tela final: o mar inteiro aceso, a frase do tema e as estrelas. */
export function MarCompleto({ temporada }: { temporada: Temporada }) {
  const textos = temporada.carregado.tema.bastao;
  const reduzido = useMovimentoReduzido();
  if (!textos) return null;
  const cfg = textos.estrelas;
  return (
    <div
      className="relative overflow-hidden px-5 py-7 text-center sm:px-7"
      style={{ background: "linear-gradient(180deg, #120d1f, #2a1d45)" }}
    >
      <MarDeLuzes cor={textos.cor} fracao={1} n={110} reduzido={reduzido} />
      <p className="relative z-10 font-display text-body font-bold text-white [text-shadow:0_0_18px_#120d1f,0_0_6px_#120d1f] sm:text-h3">
        {textos.fraseFinal}
      </p>
      {cfg ? (
        <p className="relative z-10 mt-1 text-xs text-white/80 tabular-nums [text-shadow:0_0_10px_#120d1f,0_0_4px_#120d1f]">
          {cfg.nome}: {Math.min(cfg.total, temporada.estado.estrelas)} de {cfg.total}
        </p>
      ) : null}
    </div>
  );
}

/* ─── Bichinhos com nome e o certificado ──────────────────────────────────── */

export function BatizarBichinhos({ temporada, aoFechar }: { temporada: Temporada; aoFechar: () => void }) {
  const id = useId();
  const b = temporada.carregado.tema.bichinhos;
  const n = b?.nomes;
  const [nomes, setNomes] = useState<string[]>(() => (b?.artes ?? []).map((_, i) => temporada.estado.bichos[i] ?? ""));
  const primeiro = useRef<HTMLInputElement>(null);
  useEffect(() => {
    primeiro.current?.focus({ preventScroll: true });
  }, []);
  if (!b || !n) return null;
  const { cores, carregado } = temporada;
  const prontos = nomes.map(limparNome);
  const algum = prontos.some(Boolean);
  return (
    <form
      aria-labelledby={`${id}-t`}
      className="border-b px-4 py-3 sm:px-5"
      style={{ background: cores.suave, borderColor: `${cores.acento}22` }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!algum) return;
        temporada.mudar((est) => ({ ...est, bichos: prontos }), `Batizados: ${juntarNomes(prontos)}.`);
        aoFechar();
      }}
    >
      <p id={`${id}-t`} className="text-small font-semibold text-foreground">
        {n.titulo}
      </p>
      <p className="mt-0.5 text-xs text-foreground-muted">{n.texto}</p>
      <div className="mt-2 grid gap-3 sm:grid-cols-2">
        {b.artes.map((a, i) => (
          <div key={a.arte} className="flex items-start gap-2">
            <Arte nome={a.arte} artes={carregado.artes} tamanho={40} />
            <div className="min-w-0 flex-1">
              <label htmlFor={`${id}-${i}`} className="text-[0.7rem] font-semibold text-foreground">
                {n.rotulos[i] ?? `Bichinho ${i + 1}`}
              </label>
              <input
                id={`${id}-${i}`}
                ref={i === 0 ? primeiro : undefined}
                value={nomes[i] ?? ""}
                maxLength={NOME_DO_BICHO_MAX}
                onChange={(e) => setNomes((l) => l.map((x, j) => (j === i ? e.target.value : x)))}
                className={cn(
                  "mt-0.5 min-h-9 w-full rounded-lg border border-border-strong bg-white px-2.5 text-small",
                  FOCO,
                )}
              />
              {(n.sugestoes[i] ?? []).length > 0 ? (
                <div className="mt-1 flex flex-wrap gap-1" role="group" aria-label="Sugestões">
                  {(n.sugestoes[i] ?? []).map((sug) => (
                    <button
                      key={sug}
                      type="button"
                      onClick={() => setNomes((l) => l.map((x, j) => (j === i ? sug : x)))}
                      className={cn("rounded-full bg-white px-2 py-0.5 text-[0.66rem] font-semibold", FOCO)}
                      style={{ color: cores.acento }}
                    >
                      {sug}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>
        ))}
      </div>
      <div className="mt-2.5 flex gap-2">
        <button
          type="submit"
          disabled={!algum}
          className={cn(
            "inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-semibold text-white disabled:opacity-40",
            FOCO,
          )}
          style={{ background: cores.acento }}
        >
          {n.botao}
        </button>
        <button
          type="button"
          onClick={aoFechar}
          className={cn(
            "inline-flex min-h-9 items-center rounded-full border border-border-strong bg-white px-3.5 text-xs font-semibold",
            FOCO,
          )}
        >
          {n.depois}
        </button>
      </div>
    </form>
  );
}

const ESTILO_DE_IMPRESSAO = `@media print {
  body * { visibility: hidden !important; }
  [data-certificado], [data-certificado] * { visibility: visible !important; }
  [data-certificado] { position: fixed !important; inset: 0 !important; margin: auto !important; height: fit-content; box-shadow: none !important; }
  [data-certificado] [data-sem-impressao] { display: none !important; }
  @page { margin: 14mm; }
}`;

export function CertificadoDeAdocao({ temporada, kg }: { temporada: Temporada; kg: number }) {
  const { carregado, estado, cores, nome } = temporada;
  const b = carregado.tema.bichinhos;
  const c = b?.nomes?.certificado;
  const [imprimindo, setImprimindo] = useState(false);
  useEffect(() => {
    if (!imprimindo) return;
    const fim = () => setImprimindo(false);
    window.addEventListener("afterprint", fim);
    const t = window.setTimeout(() => window.print(), 60);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("afterprint", fim);
    };
  }, [imprimindo]);
  if (!b || !c) return null;
  const nomes = b.artes.map((_, i) => estado.bichos[i] || b.nomes?.padrao[i] || "");
  const valores = {
    nome,
    bichos: juntarNomes(nomes),
    kg: formatarKg(kg),
    ong: estado.ong ?? c.semOng,
    data: dataPorExtenso(new Date()),
  };
  return (
    <div className="border-t px-5 py-5 sm:px-7" style={{ borderColor: `${cores.acento}22` }}>
      {imprimindo ? <style>{ESTILO_DE_IMPRESSAO}</style> : null}
      <article
        data-certificado=""
        aria-label={c.titulo}
        className="relative mx-auto max-w-[40rem] rounded-xl border-[6px] border-double bg-[#fffdf6] px-6 py-6 text-center text-[#2b2416] sm:px-10"
        style={{ borderColor: cores.acento }}
      >
        <p className="text-[0.66rem] font-bold tracking-[0.3em] uppercase" style={{ color: cores.acento }}>
          {carregado.tema.nome}
        </p>
        <h3 className="mt-2 font-[Georgia,serif] text-2xl font-bold">{c.titulo}</h3>
        <div aria-hidden className="mt-3 flex items-end justify-center gap-4">
          {b.artes.map((a, i) => (
            <div key={a.arte} className="flex flex-col items-center">
              <Arte nome={a.feliz ?? a.arte} artes={carregado.artes} tamanho={64} reduzido />
              <span className="mt-1 font-[Georgia,serif] text-small font-bold italic">{nomes[i]}</span>
            </div>
          ))}
        </div>
        <p className="mx-auto mt-4 max-w-[34rem] font-[Georgia,serif] text-small leading-relaxed">
          {preencher(c.texto, valores)}
        </p>
        <p className="mt-4 font-[Georgia,serif] text-xs text-[#6f5a2e] italic">
          {valores.data} · {c.assinatura}
        </p>
        <button
          type="button"
          data-sem-impressao=""
          onClick={() => setImprimindo(true)}
          className={cn(
            "mt-4 inline-flex min-h-10 items-center rounded-full px-4 text-xs font-semibold text-white",
            FOCO,
          )}
          style={{ background: cores.acento }}
        >
          {c.botao}
        </button>
      </article>
    </div>
  );
}

/* ─── Canteiro em pixel art ───────────────────────────────────────────────── */

const PX = 3;

function Planta({ muda, x, cor, colhendo, i }: { muda: Muda; x: number; cor: string; colhendo: boolean; i: number }) {
  const r = (dx: number, dy: number, w: number, h: number, fill: string) => (
    <rect x={x + dx * PX} y={dy * PX} width={w * PX} height={h * PX} fill={fill} />
  );
  if (muda === "vazio") {
    return <g>{r(3, 13, 1, 1, "#7a5230")}</g>;
  }
  const verde = "#3f8f3a";
  const verdeClaro = "#69b85a";
  return (
    <g
      className={cn(s.plantaCresce, colhendo && s.colhe)}
      style={{ transformOrigin: `${x + 4 * PX}px ${14 * PX}px`, animationDelay: colhendo ? `${i * 0.08}s` : undefined }}
    >
      {r(3, 8, 1, 6, verde)}
      {r(1, 9, 2, 1, verdeClaro)}
      {r(4, 10, 2, 1, verdeClaro)}
      {muda === "dourada" ? (
        <>
          {r(2, 4, 3, 3, "#f2c230")}
          {r(3, 5, 1, 1, "#b8701a")}
          {r(1, 5, 1, 1, "#ffe07a")}
          {r(5, 5, 1, 1, "#ffe07a")}
          {r(3, 3, 1, 1, "#ffe07a")}
        </>
      ) : (
        <>
          {r(2, 6, 1, 2, verdeClaro)}
          {r(4, 6, 1, 2, verdeClaro)}
          {r(3, 5, 1, 1, cor)}
        </>
      )}
    </g>
  );
}

export function Canteiro({
  temporada,
  itens,
  colher = false,
}: {
  temporada: Temporada;
  itens: ReadonlyArray<{ id: string; avaliada: boolean; reescrita?: boolean }>;
  colher?: boolean;
}) {
  const c = temporada.carregado.tema.canteiro;
  const reduzido = useMovimentoReduzido();
  if (!c) return null;
  const mudas = canteiroDe(itens);
  const largura = Math.max(1, mudas.length) * 9 * PX;
  const plantadas = mudas.filter((m) => m !== "vazio").length;
  const douradas = mudas.filter((m) => m === "dourada").length;
  const estacao = c.estacoes[Math.min(c.atual, c.estacoes.length - 1)];
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-bold tracking-wide text-foreground-muted uppercase">
          {c.titulo}{" "}
          <span className="font-semibold tabular-nums">
            · {plantadas} {plantadas === 1 ? "muda" : "mudas"}
            {douradas ? `, ${douradas} ${douradas === 1 ? "dourada" : "douradas"}` : ""}
          </span>
        </h4>
        <ol aria-label="Estações" className="flex flex-wrap gap-1">
          {c.estacoes.map((e, i) => (
            <li
              key={e.nome}
              aria-current={i === c.atual ? "step" : undefined}
              title={e.texto}
              className="rounded-full px-2 py-0.5 text-[0.62rem] font-semibold"
              style={
                i === c.atual
                  ? { background: temporada.cores.acento, color: "#fff" }
                  : { background: "#f1efe9", color: "#8a8478" }
              }
            >
              {e.nome}
            </li>
          ))}
        </ol>
      </div>
      <div
        className="mt-1.5 overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label={`${c.titulo}: ${plantadas} de ${mudas.length} plantadas`}
      >
        <svg
          viewBox={`0 0 ${largura} ${15 * PX}`}
          width={largura}
          height={15 * PX}
          shapeRendering="crispEdges"
          aria-hidden
          focusable="false"
          className="block"
        >
          <rect x="0" y={13 * PX} width={largura} height={2 * PX} fill="#8a5a33" />
          <rect x="0" y={14 * PX} width={largura} height={PX} fill="#6b4425" />
          {mudas.map((m, i) => (
            <Planta
              key={`${itens[i]?.id}-${m}`}
              muda={m}
              x={i * 9 * PX}
              cor={temporada.cores.acento}
              colhendo={colher && !reduzido}
              i={i}
            />
          ))}
        </svg>
      </div>
      {estacao ? <p className="mt-1 text-[0.68rem] text-foreground-subtle">{estacao.texto}</p> : null}
      {colher ? <p className="mt-1 text-small font-semibold text-foreground">{c.colheita}</p> : null}
    </div>
  );
}

/* ─── Caneca ──────────────────────────────────────────────────────────────── */

export function Caneca({ temporada, avaliadas }: { temporada: Temporada; avaliadas: number }) {
  const c = temporada.carregado.tema.caneca;
  const id = useId();
  if (!c) return null;
  const { cheias, nivel } = canecaDe(avaliadas, c.aCada);
  // Acabou de encher (resto zero): mostra cheia até a próxima carta, nunca vazia no momento da conquista.
  const h = Math.round(16 * (cheias > 0 && nivel === 0 ? 1 : nivel));
  return (
    <span className="inline-flex items-center gap-1.5" title={`${c.rotulo}: enche a cada ${c.aCada} cartas`}>
      <svg viewBox="0 0 34 30" width={34} height={30} aria-hidden focusable="false">
        <defs>
          <clipPath id={id}>
            <rect x="5" y="7" width="20" height="19" rx="3" />
          </clipPath>
        </defs>
        <rect x="5" y="7" width="20" height="19" rx="3" fill="#fbf6ef" stroke="#9b8f80" strokeWidth="1.6" />
        <g clipPath={`url(#${id})`}>
          <rect x="0" y={26 - h} width="34" height={h} fill="#6b3f22" style={{ transition: "all 500ms" }} />
          {h > 1 ? <rect x="0" y={26 - h} width="34" height="2" fill="#a0673d" /> : null}
        </g>
        <path d="M25 11h3a4 4 0 0 1 0 8h-3" fill="none" stroke="#9b8f80" strokeWidth="1.6" />
        {cheias > 0 ? (
          <path d="M11 5q-2-2 0-4M16 5q-2-2 0-4M21 5q-2-2 0-4" stroke="#b9ada0" strokeWidth="1.2" fill="none" />
        ) : null}
      </svg>
      <span className="text-[0.7rem] whitespace-nowrap text-foreground-muted tabular-nums">
        {cheias} {cheias === 1 ? "caneca" : "canecas"}
      </span>
    </span>
  );
}

export function ConquistaDaCaneca({ temporada, avaliadas }: { temporada: Temporada; avaliadas: number }) {
  const c = temporada.carregado.tema.caneca?.conquista;
  if (!c) return null;
  const feito = (temporada.estado.figurinhas[c.figurinha] ?? 0) > 0;
  const exig = exigenciasDaConquista(temporada.estado, avaliadas, temporada.carregado.tema);
  return (
    <div>
      <h4 className="text-xs font-bold tracking-wide text-foreground-muted uppercase">
        {c.titulo} {feito ? <span style={{ color: temporada.cores.acento }}>· conquistada</span> : null}
      </h4>
      <ul className="mt-1 flex flex-wrap gap-1.5">
        {exig.map((ok, i) => (
          <li
            key={c.itens[i] ?? i}
            className="rounded-full px-2 py-0.5 text-[0.66rem] font-semibold"
            style={
              ok
                ? { background: temporada.cores.suave, color: temporada.cores.acento }
                : { background: "#f1efe9", color: "#8a8478" }
            }
          >
            <span aria-hidden>{ok ? "✓ " : "○ "}</span>
            <span className="sr-only">{ok ? "Feito: " : "Falta: "}</span>
            {c.itens[i] ?? `Item ${i + 1}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

/* ─── Caneta vermelha (modo editora, só visual) ───────────────────────────── */

export function ModoEditora({
  temporada,
  letterId,
  original,
  corpo,
}: {
  temporada: Temporada;
  letterId: string;
  original: string;
  corpo: string;
}) {
  const c = temporada.carregado.tema.caneta;
  const [ligado, setLigado] = useState(false);
  const reduzido = useMovimentoReduzido();
  if (!c) return null;
  const pedacos = ligado ? diffPorPalavra(original, corpo) : [];
  const aqui = pedacos.filter((p) => p.removida).length;
  const outros = totalCortado(
    Object.fromEntries(Object.entries(temporada.estado.cortes).filter(([id]) => id !== letterId)),
  );
  const total = outros + aqui;
  const falta = Math.max(0, c.limiar - total);
  return (
    <div className="mt-3">
      <button
        type="button"
        aria-pressed={ligado}
        onClick={() => setLigado((v) => !v)}
        className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold", FOCO)}
        style={{ borderColor: "#c4122f66", color: "#b0102a" }}
      >
        <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
          <path d="M3 17l2-6 9-9 4 4-9 9z M5 11l4 4" fill="none" stroke="currentColor" strokeWidth="1.6" />
        </svg>
        {c.rotulo}
      </button>
      {ligado ? (
        <div className="mt-2 rounded-xl border border-[#c4122f33] bg-[#fffafa] px-4 py-3">
          <p className="text-xs font-semibold text-foreground tabular-nums" aria-live="polite">
            {aqui} {aqui === 1 ? "palavra salva" : "palavras salvas"} nesta carta · {total} {c.contador} na temporada
            {(temporada.estado.figurinhas[c.selo.figurinha] ?? 0) > 0
              ? ` · ${c.selo.titulo}: conquistado`
              : falta > 0
                ? ` · faltam ${falta} para ${c.selo.titulo}`
                : ` · ${c.selo.titulo} chega ao salvar`}
          </p>
          <p className="mt-2 max-h-64 overflow-y-auto [font-family:Arial,Helvetica,sans-serif] text-[0.92rem] leading-[1.7] whitespace-pre-wrap text-foreground-muted">
            {pedacos.map((p, i) => (
              <span key={i}>
                <span
                  className={cn(p.removida && s.riscada, p.removida && reduzido && s.riscadaParada)}
                  aria-label={p.removida ? `cortada: ${p.texto}` : undefined}
                >
                  {p.texto}
                </span>
                {p.espaco}
              </span>
            ))}
          </p>
          <p className="mt-1.5 text-[0.66rem] text-foreground-subtle">
            Só para ver: o texto salvo é o que está no campo acima.
          </p>
        </div>
      ) : null}
    </div>
  );
}
