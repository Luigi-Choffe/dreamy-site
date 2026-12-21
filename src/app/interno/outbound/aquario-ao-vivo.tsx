"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { EventoAoVivo } from "@/lib/outbound/ao-vivo-core";
import {
  aplicarLayout,
  chaveDoLayout,
  faixaDaLargura,
  lerLayout,
  passoDaSeta,
  posicionar,
  serializarLayout,
  type LayoutDoPalco,
} from "@/lib/outbound/palco-core";
import { useDiretor } from "./palco-demo";

/**
 * AO VIVO (etapa 6 do Aquário interativo): o palco acende com eventos REAIS.
 *
 * - Lê `GET /api/outbound/ao-vivo` a cada ~10 s (sem websocket); pausa com a
 *   aba oculta ou o palco fora da tela; recua em caso de erro (20 s, 40 s...).
 * - Uma FILA de coreografias: um evento por vez, curto, nunca empilhado. O
 *   canvas (aquario-rede.tsx) e os conectores (mork/fluxo.tsx) ouvem
 *   `aquario:evento`; os corpos ganham `data-evento` por um instante.
 *   prefers-reduced-motion: nada se mexe, só o registro em texto.
 * - "Editar palco": arrastar os agentes dentro da lente (limites e distância
 *   mínima em palco-core.ts), setas movem o agente focado, "Restaurar layout".
 *   Salvo no navegador por pessoa (hash curto da sessão) e faixa de largura.
 * - Modo foco: Alt+clique num agente (ou "Focar" na ficha) destaca só ele e as
 *   ligações dele, com os eventos dele no pé do palco; Esc sai.
 *
 * Fora do modo edição nada muda: clicar abre a ficha e a bandeja (etapa 2)
 * continua arrastando para os agentes. Sem PII: os eventos já chegam limpos.
 */

export const EVENTO_AO_VIVO = "aquario:evento";
export const EVENTO_POSICOES = "aquario:posicoes";
export const EVENTO_FOCO = "aquario:foco";
/** Pedido de foco vindo de fora do palco (botão "Focar" da ficha). */
export const PEDIDO_DE_FOCO = "aquario:focar";

export interface DetalheDoEvento {
  palco: string;
  evento: EventoAoVivo;
  /** false: sem movimento (movimento reduzido ou o último evento ao abrir a página). */
  animar: boolean;
  /** Evento que acabou de acontecer (lido no polling), não o histórico de quando a página abriu. */
  novo: boolean;
}

export interface DetalheDasPosicoes {
  palco: string;
  layout: LayoutDoPalco;
}

export interface DetalheDoFoco {
  palco: string;
  slug: string | null;
}

const INTERVALO_MS = 10_000;
const RECUO_MAX_MS = 120_000;
const COREOGRAFIA_MS = 2400;
const COREOGRAFIA_REDUZIDA_MS = 500;
const AVISO_MS = 10_000;
const HISTORICO_MAX = 40;

type Estado = "iniciando" | "ao vivo" | "pausado" | "reconectando";

function comDemo(href: string, isDemo: boolean): string {
  if (!isDemo) return href;
  // A âncora (#respostas) vem depois da consulta: "?demo=1" colado no fim dela não chegava ao servidor.
  const [caminho = "", ancora] = href.split("#");
  return `${caminho}${caminho.includes("?") ? "&" : "?"}demo=1${ancora ? `#${ancora}` : ""}`;
}

const hora = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" });

/** Atributo de coreografia do corpo: o CSS (aquario.tsx e agentes-corpo.module.css) faz o resto. */
function gestoDoEvento(e: EventoAoVivo): Array<{ slug: string; gesto: string }> {
  switch (e.tipo) {
    case "carta_importada":
      return [
        { slug: "verbo", gesto: "entrega" },
        { slug: "mork", gesto: "recebe" },
      ];
    case "carta_enviada":
      return [{ slug: "mork", gesto: "envia" }];
    case "critica":
      return [{ slug: "mira", gesto: "critica" }];
    case "pesquisa":
      return [{ slug: "garimpo", gesto: "pesquisa" }];
    case "resposta_nova":
      return [{ slug: "trato", gesto: "resposta" }];
    case "conversa":
      // Só no demo vivo: quem fala pulsa, quem ouve recebe.
      return [
        { slug: e.agente, gesto: "pulso" },
        ...(e.para && e.para !== "acoes" ? [{ slug: e.para, gesto: "recebe" }] : []),
      ];
    case "demanda_criada":
      return [
        { slug: "mork", gesto: "pulso" },
        ...(e.para && e.para !== "acoes" ? [{ slug: e.para, gesto: "recebe" }] : []),
      ];
    default:
      return [{ slug: e.agente, gesto: "pulso" }];
  }
}

function useReducedMotion(): boolean {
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

/**
 * O mesmo objeto enquanto o CONTEÚDO não muda. No demo a página é atualizada a cada tick do simulador e
 * as props chegam com identidade nova: os efeitos que dependem delas (os ouvintes do arraste, a carga do
 * layout salvo) eram refeitos a cada atualização, e o arraste em curso se perdia.
 */
function useEstavel<T>(valor: T): T {
  const [guardado, setGuardado] = useState(valor);
  const igual = guardado === valor || JSON.stringify(guardado) === JSON.stringify(valor);
  if (!igual) setGuardado(valor);
  return igual ? guardado : valor;
}

export function PalcoAoVivo({
  palco,
  isDemo,
  padrao: padraoDaProp,
  nomes: nomesDaProp,
  compacto = false,
}: {
  /** Id do palco ("coluna"): os ouvintes filtram por ele (pode haver dois Aquários na página). */
  palco: string;
  isDemo: boolean;
  /** Posições padrão (teamGraph), em %. */
  padrao: LayoutDoPalco;
  nomes: Record<string, string>;
  /** Sala lateral (só no demo): sem o botão "Editar palco". */
  compacto?: boolean;
}) {
  const padrao = useEstavel(padraoDaProp);
  const nomes = useEstavel(nomesDaProp);
  const ancora = useRef<HTMLSpanElement>(null);
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [estado, setEstado] = useState<Estado>(isDemo ? "ao vivo" : "iniciando");
  const [editando, setEditando] = useState(false);
  const [foco, setFoco] = useState<string | null>(null);
  const [aviso, setAviso] = useState<EventoAoVivo | null>(null);
  const [falado, setFalado] = useState("");
  const [historico, setHistorico] = useState<EventoAoVivo[]>([]);
  const [quem, setQuem] = useState<string | null>(isDemo ? "demo" : null);
  const reduzido = useReducedMotion();
  const reduzidoRef = useRef(reduzido);
  const layoutRef = useRef<LayoutDoPalco>(padrao);

  useEffect(() => {
    reduzidoRef.current = reduzido;
  }, [reduzido]);

  // O palco desta lente (o nó irmão do cabeçalho).
  useEffect(() => {
    const el = ancora.current?.closest("section")?.querySelector<HTMLElement>(".aqua-stage") ?? null;
    if (el) el.setAttribute("data-palco-vivo", palco);
    // Uma vez por montagem: o palco não troca de elemento depois do primeiro render.
    setStage(el);
  }, [palco]);

  /* ── Layout: aplicar, salvar, restaurar ─────────────────────────────── */

  const aplicar = useCallback(
    (layout: LayoutDoPalco) => {
      if (!stage) return;
      layoutRef.current = layout;
      for (const [slug, p] of Object.entries(layout)) {
        const li = stage.querySelector<HTMLElement>(`li[data-seat="${slug}"]`);
        if (!li) continue;
        li.style.setProperty("--x", `${p.x}%`);
        li.style.setProperty("--y", `${p.y}%`);
      }
      window.dispatchEvent(
        new CustomEvent<DetalheDasPosicoes>(EVENTO_POSICOES, { detail: { palco, layout: { ...layout } } }),
      );
    },
    [stage, palco],
  );

  const chave = useCallback(() => (quem ? chaveDoLayout(quem, faixaDaLargura(window.innerWidth)) : null), [quem]);

  const salvar = useCallback(() => {
    const k = chave();
    if (!k) return;
    try {
      const texto = serializarLayout(layoutRef.current, padrao);
      if (texto) window.localStorage.setItem(k, texto);
      else window.localStorage.removeItem(k);
    } catch {
      // Navegador sem armazenamento (modo privado restrito): o layout vale só nesta visita.
    }
  }, [chave, padrao]);

  // Ao saber quem é (primeira leitura) e a cada troca de faixa de largura: aplica o salvo.
  useEffect(() => {
    // A sala lateral tem grade própria: o layout salvo é do palco grande.
    if (!stage || !quem || compacto) return;
    let faixa = "";
    const carregar = () => {
      const agora = faixaDaLargura(window.innerWidth);
      if (agora === faixa) return;
      faixa = agora;
      let salvo: LayoutDoPalco | null = null;
      try {
        salvo = lerLayout(window.localStorage.getItem(chaveDoLayout(quem, agora)), Object.keys(padrao));
      } catch {
        salvo = null;
      }
      aplicar(aplicarLayout(padrao, salvo));
    };
    carregar();
    window.addEventListener("resize", carregar);
    return () => window.removeEventListener("resize", carregar);
  }, [stage, quem, padrao, aplicar, compacto]);

  const restaurar = useCallback(() => {
    aplicar({ ...padrao });
    salvar();
    setFalado("Layout do palco restaurado.");
  }, [aplicar, padrao, salvar]);

  /* ── Coreografia: uma fila, um evento por vez ───────────────────────── */

  const fila = useRef<Array<{ evento: EventoAoVivo; animar: boolean }>>([]);
  const tocando = useRef(false);
  /** O próximo da fila, chamado ao fim de cada coreografia (ref: a função se reagenda). */
  const seguinte = useRef<() => void>(() => {});

  const tocar = useCallback(() => {
    if (tocando.current || !stage) return;
    const proximo = fila.current.shift();
    if (!proximo) return;
    tocando.current = true;
    const { evento } = proximo;
    const animar = proximo.animar && !reduzidoRef.current;
    window.dispatchEvent(
      new CustomEvent<DetalheDoEvento>(EVENTO_AO_VIVO, { detail: { palco, evento, animar, novo: proximo.animar } }),
    );
    if (proximo.animar) {
      setFalado(evento.texto);
      if (evento.tipo === "resposta_nova") setAviso(evento);
    }
    const marcados: HTMLElement[] = [];
    if (animar) {
      for (const { slug, gesto } of gestoDoEvento(evento)) {
        const li = stage.querySelector<HTMLElement>(`li[data-seat="${slug}"]`);
        if (!li) continue;
        li.setAttribute("data-evento", gesto);
        marcados.push(li);
        const corpo = li.querySelector<HTMLElement>("[data-agente]");
        if (corpo) {
          corpo.setAttribute("data-evento", gesto);
          marcados.push(corpo);
        }
      }
    }
    window.setTimeout(
      () => {
        for (const el of marcados) el.removeAttribute("data-evento");
        tocando.current = false;
        seguinte.current();
      },
      animar ? COREOGRAFIA_MS : proximo.animar ? COREOGRAFIA_REDUZIDA_MS : 0,
    );
  }, [stage, palco]);

  useEffect(() => {
    seguinte.current = tocar;
  }, [tocar]);

  const enfileirar = useCallback(
    (eventos: EventoAoVivo[], animar: boolean) => {
      if (eventos.length === 0) return;
      // Uma rajada grande vira as 4 últimas coreografias; o resto fica no histórico.
      for (const evento of animar ? eventos.slice(-4) : eventos.slice(-1)) fila.current.push({ evento, animar });
      setHistorico((h) => [...h, ...eventos].slice(-HISTORICO_MAX));
      tocar();
    },
    [tocar],
  );

  // O aviso de resposta some sozinho; enquanto aparece, ocupa o lugar da legenda do pé.
  useEffect(() => {
    if (!stage) return;
    if (aviso && !editando && !foco) stage.setAttribute("data-aviso", "");
    else stage.removeAttribute("data-aviso");
  }, [stage, aviso, editando, foco]);

  useEffect(() => {
    if (!aviso) return;
    const t = window.setTimeout(() => setAviso(null), AVISO_MS);
    return () => window.clearTimeout(t);
  }, [aviso]);

  /* ── Polling ─────────────────────────────────────────────────────────── */

  // No demo quem conta a história é o diretor (palco-demo.tsx): nada de leitura nem de fila aqui,
  // só o layout salvo, o modo edição e o foco.
  useEffect(() => {
    if (!stage || isDemo) return;
    let cursor: string | null = null;
    let timer = 0;
    let falhas = 0;
    let vivo = true;
    let emCurso = false;
    const visivel = { pagina: !document.hidden, palco: true };

    const agendar = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(ler, ms);
    };

    async function ler() {
      if (!vivo || emCurso) return;
      // Primeira leitura sempre acontece (layout por pessoa e legenda); as outras só com o palco à vista.
      if (cursor !== null && (!visivel.pagina || !visivel.palco)) {
        setEstado("pausado");
        return;
      }
      emCurso = true;
      try {
        const url = new URL("/api/outbound/ao-vivo", window.location.origin);
        if (cursor) url.searchParams.set("desde", cursor);
        const res = await fetch(url, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const corpo = (await res.json()) as {
          cursor: string;
          eventos: EventoAoVivo[];
          recentes?: EventoAoVivo[];
          quem?: string;
        };
        if (!vivo) return;
        if (corpo.quem) setQuem(corpo.quem);
        if (cursor === null) {
          // Abrindo a página: nada é reencenado; o último evento vai para a legenda, sem movimento.
          enfileirar(corpo.recentes ?? [], false);
        } else {
          enfileirar(corpo.eventos, true);
        }
        cursor = corpo.cursor;
        falhas = 0;
        setEstado(visivel.pagina && visivel.palco ? "ao vivo" : "pausado");
        agendar(INTERVALO_MS);
      } catch {
        if (!vivo) return;
        falhas += 1;
        setEstado("reconectando");
        agendar(Math.min(RECUO_MAX_MS, INTERVALO_MS * 2 ** falhas));
      } finally {
        emCurso = false;
      }
    }

    const rever = () => {
      const deve = visivel.pagina && visivel.palco;
      if (deve) {
        setEstado((e) => (e === "pausado" ? "ao vivo" : e));
        agendar(300);
      } else {
        window.clearTimeout(timer);
        setEstado("pausado");
      }
    };
    const onVisibility = () => {
      visivel.pagina = !document.hidden;
      rever();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const io = new IntersectionObserver(([entry]) => {
      visivel.palco = entry?.isIntersecting ?? true;
      if (cursor !== null) rever();
    });
    io.observe(stage);
    void ler();
    return () => {
      vivo = false;
      window.clearTimeout(timer);
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [stage, isDemo, enfileirar]);

  /* ── Foco ───────────────────────────────────────────────────────────── */

  useEffect(() => {
    if (!stage) return;
    if (foco) stage.setAttribute("data-foco", foco);
    else stage.removeAttribute("data-foco");
    for (const li of stage.querySelectorAll<HTMLElement>("li[data-seat]")) {
      if (li.dataset.seat === foco) li.setAttribute("data-focado", "");
      else li.removeAttribute("data-focado");
    }
    window.dispatchEvent(new CustomEvent<DetalheDoFoco>(EVENTO_FOCO, { detail: { palco, slug: foco } }));
  }, [stage, foco, palco]);

  useEffect(() => {
    const pedido = (e: Event) => {
      const slug = (e as CustomEvent<string>).detail;
      if (typeof slug === "string" && slug in padrao) {
        setEditando(false);
        setFoco(slug);
        stage?.scrollIntoView({ block: "nearest", behavior: reduzidoRef.current ? "auto" : "smooth" });
      }
    };
    window.addEventListener(PEDIDO_DE_FOCO, pedido);
    return () => window.removeEventListener(PEDIDO_DE_FOCO, pedido);
  }, [padrao, stage]);

  /* ── Modo edição + Alt+clique + teclado ─────────────────────────────── */

  useEffect(() => {
    if (!stage) return;
    if (editando) stage.setAttribute("data-editando", "");
    else stage.removeAttribute("data-editando");
  }, [stage, editando]);

  useEffect(() => {
    if (!stage) return;
    const noDe = (alvo: EventTarget | null) =>
      alvo instanceof Element ? alvo.closest<HTMLElement>("li[data-seat]") : null;
    const dims = () => {
      const r = stage.getBoundingClientRect();
      return { w: r.width, h: r.height };
    };

    let arraste: { slug: string; li: HTMLElement; x0: number; y0: number; px: number; py: number } | null = null;

    const onClick = (e: MouseEvent) => {
      const li = noDe(e.target);
      if (!li) return;
      if (editando) {
        // Editando: clicar não abre a ficha (soltar um arraste dispara clique).
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const slug = li.dataset.seat ?? null;
        setFoco((atual) => (atual === slug ? null : slug));
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (!editando || e.button !== 0) return;
      const li = noDe(e.target);
      const slug = li?.dataset.seat;
      if (!li || !slug) return;
      const p = layoutRef.current[slug];
      if (!p) return;
      e.preventDefault();
      li.querySelector<HTMLElement>("[data-ficha-gatilho]")?.focus({ preventScroll: true });
      stage.setPointerCapture(e.pointerId);
      li.setAttribute("data-arrastando-no", "");
      arraste = { slug, li, x0: e.clientX, y0: e.clientY, px: p.x, py: p.y };
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!arraste) return;
      const d = dims();
      if (d.w <= 0 || d.h <= 0) return;
      const alvo = {
        x: arraste.px + ((e.clientX - arraste.x0) / d.w) * 100,
        y: arraste.py + ((e.clientY - arraste.y0) / d.h) * 100,
      };
      const nova = posicionar(arraste.slug, alvo, layoutRef.current, d);
      aplicar({ ...layoutRef.current, [arraste.slug]: nova });
    };

    const onPointerUp = (e: PointerEvent) => {
      if (!arraste) return;
      if (stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
      arraste.li.removeAttribute("data-arrastando-no");
      arraste = null;
      salvar();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!editando) return;
      const li = noDe(e.target);
      const slug = li?.dataset.seat;
      if (!li || !slug) return;
      if (e.key === "Enter" || e.key === " ") {
        // Editando, Enter/Espaço não abrem a ficha.
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      const atual = layoutRef.current[slug];
      const pedido = atual ? passoDaSeta(atual, e.key, e.shiftKey) : null;
      if (!pedido) return;
      e.preventDefault();
      e.stopPropagation();
      const nova = posicionar(slug, pedido, layoutRef.current, dims());
      aplicar({ ...layoutRef.current, [slug]: nova });
      salvar();
      setFalado(`${nomes[slug] ?? slug} em ${Math.round(nova.x)}% por ${Math.round(nova.y)}%.`);
    };

    stage.addEventListener("click", onClick, true);
    stage.addEventListener("pointerdown", onPointerDown, true);
    stage.addEventListener("pointermove", onPointerMove);
    stage.addEventListener("pointerup", onPointerUp);
    stage.addEventListener("pointercancel", onPointerUp);
    stage.addEventListener("keydown", onKeyDown, true);
    return () => {
      stage.removeEventListener("click", onClick, true);
      stage.removeEventListener("pointerdown", onPointerDown, true);
      stage.removeEventListener("pointermove", onPointerMove);
      stage.removeEventListener("pointerup", onPointerUp);
      stage.removeEventListener("pointercancel", onPointerUp);
      stage.removeEventListener("keydown", onKeyDown, true);
    };
  }, [stage, editando, aplicar, salvar, nomes]);

  // Esc: sai do modo edição, depois do foco (nunca com a ficha aberta: lá o Esc é dela).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || document.querySelector('[role="dialog"]')) return;
      if (editando) setEditando(false);
      else if (foco) setFoco(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editando, foco]);

  /* ── Render ─────────────────────────────────────────────────────────── */

  const feedDoDemo = useDiretor((e) => e.feed, isDemo);
  const falaDoFoco =
    isDemo && foco ? feedDoDemo.filter((l) => l.quem === foco || l.para === foco).slice(-1)[0] : undefined;
  const doFoco = foco ? historico.filter((e) => e.agente === foco || e.para === foco).slice(-1) : [];
  const rotuloEstado =
    estado === "ao vivo"
      ? "ao vivo"
      : estado === "pausado"
        ? "pausado"
        : estado === "reconectando"
          ? "reconectando"
          : "";

  return (
    <>
      <span
        ref={ancora}
        className={`inline-flex items-center gap-1 text-[0.58rem] font-semibold tracking-normal normal-case ${
          estado === "ao vivo" ? "text-brand-strong" : "text-foreground-subtle"
        }`}
        title={
          estado === "pausado"
            ? "Pausado: a aba está oculta ou o palco saiu da tela"
            : estado === "reconectando"
              ? "Sem resposta do console; tentando de novo"
              : isDemo
                ? "Demonstração: encenação com dados inventados"
                : "Lendo os eventos reais a cada 10 segundos"
        }
      >
        {rotuloEstado ? (
          <>
            <span
              aria-hidden
              className={`inline-block size-1.5 rounded-full ${
                estado === "ao vivo" ? "aqua-viva bg-[#46eb7e]" : "border border-border-strong"
              }`}
            />
            {rotuloEstado}
          </>
        ) : null}
      </span>

      {stage
        ? createPortal(
            <>
              {/* Registro textual acessível de cada evento (o canvas é decorativo). */}
              <p aria-live="polite" className="sr-only">
                {falado}
              </p>

              {/* Editar palco: discreto, no canto da lente. */}
              {editando || compacto ? null : (
                <button
                  type="button"
                  onClick={() => {
                    setFoco(null);
                    setEditando(true);
                    setFalado("Editando o palco: arraste os agentes ou use as setas no agente com foco. Esc termina.");
                  }}
                  aria-label="Editar palco: reorganizar os agentes"
                  title="Editar palco"
                  className="absolute top-0 right-0 z-30 grid size-7 place-items-center rounded-full text-foreground-subtle transition-colors hover:bg-white/70 hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
                >
                  <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden focusable="false">
                    <path
                      d="M8 1.8v12.4M1.8 8h12.4M8 1.8 6.4 3.4M8 1.8l1.6 1.6M8 14.2l-1.6-1.6M8 14.2l1.6-1.6M1.8 8l1.6-1.6M1.8 8l1.6 1.6M14.2 8l-1.6-1.6M14.2 8l-1.6 1.6"
                      stroke="currentColor"
                      strokeWidth="1.3"
                      strokeLinecap="round"
                      fill="none"
                    />
                  </svg>
                </button>
              )}

              {/* Aviso discreto de resposta nova. */}
              {aviso && !editando && !foco ? (
                <div
                  role="status"
                  className="aqua-glass aqua-aviso absolute inset-x-0 bottom-0 z-50 flex items-center gap-2 rounded-full py-1.5 pr-1.5 pl-3"
                >
                  <span aria-hidden className="aqua-viva inline-block size-1.5 shrink-0 rounded-full bg-[#46eb7e]" />
                  <span className="min-w-0 flex-1 truncate text-[0.68rem] font-semibold text-foreground">
                    {aviso.texto}
                  </span>
                  <Link
                    href={comDemo(aviso.href ?? "/interno/outbound/central#respostas", isDemo)}
                    className="shrink-0 rounded-full bg-foreground px-2.5 py-1 text-[0.62rem] font-semibold text-background hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
                  >
                    Abrir
                  </Link>
                  <button
                    type="button"
                    onClick={() => setAviso(null)}
                    aria-label="Dispensar o aviso"
                    className="grid size-6 shrink-0 place-items-center rounded-full text-foreground-subtle hover:bg-[rgb(11_11_12/0.05)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
                  >
                    <svg viewBox="0 0 16 16" className="size-3" aria-hidden focusable="false">
                      <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                    </svg>
                  </button>
                </div>
              ) : null}

              {/* Barra do modo edição. */}
              {editando ? (
                <div
                  role="group"
                  aria-label="Editar palco"
                  className="aqua-glass absolute inset-x-0 bottom-0 z-40 flex items-center gap-1.5 rounded-full py-1.5 pr-1.5 pl-3"
                >
                  <p className="min-w-0 flex-1 truncate text-[0.64rem] text-foreground-muted">
                    Arraste os agentes ou use as setas.
                  </p>
                  <button
                    type="button"
                    onClick={restaurar}
                    className="rounded-full px-2.5 py-1 text-[0.64rem] font-semibold text-foreground-muted hover:bg-[rgb(11_11_12/0.05)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
                  >
                    <span className="sr-only">Restaurar layout</span>
                    <span aria-hidden>Restaurar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditando(false);
                      setFalado("Palco salvo.");
                    }}
                    className="rounded-full bg-foreground px-3 py-1 text-[0.64rem] font-semibold text-background hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
                  >
                    Pronto
                  </button>
                </div>
              ) : null}

              {/* Modo foco: quem, os eventos dele e a saída. */}
              {foco && !editando ? (
                <div
                  role="group"
                  aria-label={`Foco no ${nomes[foco] ?? foco}`}
                  className="aqua-glass absolute inset-x-0 bottom-0 z-40 max-h-[3.25rem] rounded-2xl px-3 py-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[0.6rem] font-bold tracking-[0.16em] text-brand-strong uppercase">
                      Foco · {nomes[foco] ?? foco}
                    </p>
                    <button
                      type="button"
                      onClick={() => setFoco(null)}
                      className="rounded-full px-2 py-0.5 text-[0.62rem] font-semibold text-foreground-muted hover:bg-[rgb(11_11_12/0.05)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
                    >
                      Sair <span className="text-foreground-subtle">(Esc)</span>
                    </button>
                  </div>
                  {falaDoFoco ? (
                    <p className="truncate text-[0.64rem] leading-snug text-foreground-muted">{falaDoFoco.texto}</p>
                  ) : doFoco.length === 0 ? (
                    <p className="truncate text-[0.64rem] leading-snug text-foreground-subtle">
                      Nenhum evento recente desta cadeira. O próximo aparece aqui.
                    </p>
                  ) : (
                    <ol className="flex flex-col">
                      {doFoco.map((e) => (
                        <li key={e.id} className="flex min-w-0 items-baseline gap-2 text-[0.64rem] leading-snug">
                          <span className="shrink-0 text-foreground-subtle tabular-nums">
                            {hora.format(new Date(e.em))}
                          </span>
                          <span className="min-w-0 truncate text-foreground-muted">{e.texto}</span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              ) : null}
            </>,
            stage,
          )
        : null}
    </>
  );
}

/** Botão "Focar" da ficha: só aparece quando a página tem um palco ao vivo. */
export function usePalcoVivoNaPagina(): boolean {
  return useSyncExternalStore(
    () => () => {},
    () => document.querySelector("[data-palco-vivo]") !== null,
    () => false,
  );
}

export function pedirFoco(slug: string): void {
  window.dispatchEvent(new CustomEvent<string>(PEDIDO_DE_FOCO, { detail: slug }));
}
