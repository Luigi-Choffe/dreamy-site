"use client";

import { useEffect, useId, useRef, useState, useTransition, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useToast } from "@/components/ui/Toast";
import {
  ACEITA,
  ROTULO_DO_TIPO,
  TIPOS_DA_BANDEJA,
  type Bandeja,
  type ItemDaBandeja,
  type TipoDoItem,
} from "@/lib/outbound/bandeja-tipos";
import type { SeatSlug } from "@/lib/outbound/team";
import { abrirFicha } from "./ficha-viva";
import { atribuirItemComEstado } from "./stateful-actions";
import { semDerrubar } from "./acao-segura";

/**
 * BANDEJA "Esperando alguém" (docs/AQUARIO-INTERATIVO.md, etapa 2): o trabalho
 * sem dono, recolhido numa barra discreta no pé do palco. Arrastar um item até
 * um agente (mouse ou toque, pointer events, sem biblioteca) cria a demanda
 * certa para ele; só quem aceita o item acende, o resto esmaece. Soltar fora
 * volta o item para o lugar. Shift ao soltar = prioridade alta. Sem mouse: o
 * menu "Atribuir a…" de cada item, com teclado completo; o resultado é
 * anunciado numa região aria-live e num aviso com "ver na fila".
 */

const ICONE: Record<TipoDoItem, string> = {
  empresa: "M3 13V4.5L8 2l5 2.5V13M6 13V9h4v4",
  carta: "M2.5 4h11v8h-11zM2.5 4.5 8 9l5.5-4.5",
  lote: "M3 3.5h10M3 8h10M3 12.5h6",
  resposta: "M3 3.5h10v6.5H7l-3 2.5V10H3z",
};

function Icone({ tipo, className }: { tipo: TipoDoItem; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} aria-hidden focusable="false">
      <path
        d={ICONE[tipo]}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Marca os nós do(s) Aquário(s) da página: quem aceita acende, quem não aceita esmaece. */
function marcarAlvos(tipo: TipoDoItem | null) {
  const aceitos = tipo ? (ACEITA[tipo] as readonly string[]) : [];
  document.documentElement.toggleAttribute("data-arrastando", tipo !== null);
  for (const li of document.querySelectorAll<HTMLElement>("li[data-seat]")) {
    if (!tipo) {
      li.removeAttribute("data-alvo");
      li.removeAttribute("data-sobre");
      continue;
    }
    li.setAttribute("data-alvo", aceitos.includes(li.dataset.seat ?? "") ? "sim" : "nao");
  }
}

/** O agente "recebe": um quique curto no corpo do nó. */
function receber(slug: string) {
  for (const li of document.querySelectorAll<HTMLElement>(`li[data-seat="${slug}"]`)) {
    li.removeAttribute("data-recebeu");
    void li.offsetWidth;
    li.setAttribute("data-recebeu", "");
    window.setTimeout(() => li.removeAttribute("data-recebeu"), 900);
  }
}

function alvoSob(x: number, y: number): HTMLElement | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const li = (el as HTMLElement).closest<HTMLElement>("li[data-seat]");
    if (li) return li;
  }
  return null;
}

interface Arrasto {
  item: ItemDaBandeja;
  origem: DOMRect;
  dx: number;
  dy: number;
}

function MenuAtribuir({
  item,
  nomes,
  aoAtribuir,
}: {
  item: ItemDaBandeja;
  nomes: Record<SeatSlug, string>;
  aoAtribuir: (slug: SeatSlug, alta: boolean) => void;
}) {
  const [aberto, setAberto] = useState(false);
  const [alta, setAlta] = useState(false);
  // O menu vive num portal com posição fixa: dentro do painel rolável ele seria cortado.
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const menuId = useId();
  const botaoRef = useRef<HTMLButtonElement>(null);
  const listaRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!aberto) return;
    listaRef.current?.querySelector<HTMLElement>("button")?.focus();
    const fecharAoRolar = (ev: Event) => {
      if (!listaRef.current?.contains(ev.target as Node)) setAberto(false);
    };
    window.addEventListener("scroll", fecharAoRolar, true);
    window.addEventListener("resize", fecharAoRolar);
    const fora = (ev: MouseEvent) => {
      if (!listaRef.current?.contains(ev.target as Node) && ev.target !== botaoRef.current) setAberto(false);
    };
    document.addEventListener("mousedown", fora);
    return () => {
      document.removeEventListener("mousedown", fora);
      window.removeEventListener("scroll", fecharAoRolar, true);
      window.removeEventListener("resize", fecharAoRolar);
    };
  }, [aberto]);

  const alternar = () => {
    if (aberto) {
      setAberto(false);
      return;
    }
    const r = botaoRef.current?.getBoundingClientRect();
    if (r) {
      const right = Math.max(8, window.innerWidth - r.right);
      // Abre para baixo; perto do pé da tela, para cima.
      setPos(
        window.innerHeight - r.bottom > 180
          ? { top: r.bottom + 4, right }
          : { bottom: window.innerHeight - r.top + 4, right },
      );
    }
    setAberto(true);
  };

  const fechar = () => {
    setAberto(false);
    botaoRef.current?.focus();
  };

  return (
    <span className="relative shrink-0">
      <button
        ref={botaoRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={aberto}
        aria-controls={aberto ? menuId : undefined}
        aria-label={`Atribuir ${item.alvo} a um agente`}
        onClick={alternar}
        className="rounded-full px-2 py-1 text-[0.62rem] font-semibold text-foreground-muted hover:bg-[rgb(11_11_12/0.05)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
      >
        Atribuir a…
      </button>
      {aberto && pos
        ? createPortal(
            <div
              ref={listaRef}
              id={menuId}
              style={{ position: "fixed", top: pos.top, bottom: pos.bottom, right: pos.right }}
              role="menu"
              aria-label={`Atribuir ${item.alvo}`}
              onKeyDown={(ev) => {
                if (ev.key === "Escape") {
                  ev.preventDefault();
                  fechar();
                }
                if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
                  ev.preventDefault();
                  const itens = [...(listaRef.current?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];
                  const i = itens.indexOf(document.activeElement as HTMLElement);
                  itens[(i + (ev.key === "ArrowDown" ? 1 : itens.length - 1)) % itens.length]?.focus();
                }
              }}
              className="aqua-glass aqua-ficha z-[96] flex w-48 flex-col gap-0.5 rounded-xl p-1.5"
            >
              {(ACEITA[item.tipo] as readonly SeatSlug[]).map((slug) => (
                <button
                  key={slug}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setAberto(false);
                    aoAtribuir(slug, alta);
                  }}
                  className="flex items-baseline justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-semibold text-foreground hover:bg-[rgb(70_235_126/0.12)] focus-visible:bg-[rgb(70_235_126/0.12)] focus-visible:outline-none"
                >
                  {nomes[slug]}
                  <span className="text-[0.6rem] font-normal text-foreground-subtle">
                    {slug === "mork" ? "distribui" : ROTULO_DO_TIPO[item.tipo].acao}
                  </span>
                </button>
              ))}
              <label className="mt-0.5 flex items-center gap-1.5 border-t border-[rgb(11_11_12/0.06)] px-2.5 pt-1.5 pb-0.5 text-[0.62rem] text-foreground-muted">
                <input
                  type="checkbox"
                  role="menuitemcheckbox"
                  aria-checked={alta}
                  checked={alta}
                  onChange={(e) => setAlta(e.target.checked)}
                  className="accent-[#2fae5f]"
                />
                prioridade alta
              </label>
            </div>,
            document.body,
          )
        : null}
    </span>
  );
}

export function BandejaDeTrabalho({
  bandeja,
  nomes,
  isDemo,
  compacta = false,
}: {
  bandeja: Bandeja;
  nomes: Record<SeatSlug, string>;
  isDemo: boolean;
  /** Sala lateral: barra menor. */
  compacta?: boolean;
}) {
  const [aberta, setAberta] = useState(false);
  const [verTodos, setVerTodos] = useState<Partial<Record<TipoDoItem, boolean>>>({});
  const [atribuidos, setAtribuidos] = useState<Record<string, string>>({});
  const [anuncio, setAnuncio] = useState("");
  const [arrasto, setArrasto] = useState<Arrasto | null>(null);
  const [, iniciar] = useTransition();
  const fantasmaRef = useRef<HTMLDivElement>(null);
  const inicio = useRef<{ x: number; y: number; item: ItemDaBandeja; el: HTMLElement } | null>(null);
  const painelId = useId();
  const { toast } = useToast();

  const pendentes = TIPOS_DA_BANDEJA.map((tipo) => ({
    tipo,
    total: bandeja[tipo].filter((i) => !i.naFila && !atribuidos[i.ref]).length,
  }));
  const total = pendentes.reduce((s, p) => s + p.total, 0);

  const atribuir = (item: ItemDaBandeja, slug: SeatSlug, alta: boolean) => {
    const nome = nomes[slug];
    setAtribuidos((a) => ({ ...a, [item.ref]: nome }));
    const fd = new FormData();
    fd.set("ref", item.ref);
    fd.set("seat", slug);
    if (alta) fd.set("priority", "alta");
    if (isDemo) fd.set("demo", "1");
    iniciar(async () => {
      const r = await semDerrubar(() => atribuirItemComEstado(fd));
      if (r.error) {
        setAtribuidos((a) => {
          const resto = { ...a };
          delete resto[item.ref];
          return resto;
        });
        setAnuncio(`Não deu: ${r.error}`);
        toast({ variant: "error", title: "A atribuição não foi feita", description: r.error });
        return;
      }
      receber(slug);
      const frase = `Demanda criada para ${nome}${alta ? ", prioridade alta" : ""}: ${ROTULO_DO_TIPO[item.tipo].acao} ${item.alvo}.`;
      setAnuncio(frase);
      toast({
        variant: "success",
        title: `Demanda criada para ${nome}`,
        description: `${ROTULO_DO_TIPO[item.tipo].acao.charAt(0).toUpperCase()}${ROTULO_DO_TIPO[item.tipo].acao.slice(1)} ${item.alvo}${alta ? " (prioridade alta)" : ""}.`,
        action: { label: "ver na fila", onClick: () => abrirFicha(slug) },
      });
    });
  };

  /* ─── Arrastar (pointer events: mouse e toque) ─────────────────────────── */

  const aoApertar = (ev: ReactPointerEvent<HTMLElement>, item: ItemDaBandeja) => {
    if (ev.button !== 0 || item.naFila || atribuidos[item.ref]) return;
    inicio.current = { x: ev.clientX, y: ev.clientY, item, el: ev.currentTarget };
    ev.currentTarget.setPointerCapture(ev.pointerId);
  };

  const aoMover = (ev: ReactPointerEvent<HTMLElement>) => {
    const ini = inicio.current;
    if (!ini) return;
    if (!arrasto) {
      if (Math.hypot(ev.clientX - ini.x, ev.clientY - ini.y) < 6) return;
      const origem = ini.el.getBoundingClientRect();
      setArrasto({ item: ini.item, origem, dx: ini.x - origem.left, dy: ini.y - origem.top });
      marcarAlvos(ini.item.tipo);
      return;
    }
    const f = fantasmaRef.current;
    if (f) f.style.transform = `translate(${ev.clientX - arrasto.dx}px, ${ev.clientY - arrasto.dy}px)`;
    const li = alvoSob(ev.clientX, ev.clientY);
    for (const outro of document.querySelectorAll<HTMLElement>("li[data-sobre]")) {
      if (outro !== li) outro.removeAttribute("data-sobre");
    }
    if (li && li.dataset.alvo === "sim") li.setAttribute("data-sobre", "");
  };

  const terminar = (ev: ReactPointerEvent<HTMLElement> | null, cancelar: boolean) => {
    const ini = inicio.current;
    inicio.current = null;
    if (!ini || !arrasto) {
      marcarAlvos(null);
      return;
    }
    const li = !cancelar && ev ? alvoSob(ev.clientX, ev.clientY) : null;
    const slug = li?.dataset.alvo === "sim" ? (li.dataset.seat as SeatSlug) : null;
    marcarAlvos(null);
    if (slug) {
      setArrasto(null);
      atribuir(arrasto.item, slug, Boolean(ev?.shiftKey));
      return;
    }
    // Soltou fora: o item volta para o lugar, com animação (sem, se o movimento é reduzido).
    const f = fantasmaRef.current;
    const reduzido = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (f && !reduzido) {
      f.style.transition = "transform 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms ease";
      f.style.transform = `translate(${arrasto.origem.left}px, ${arrasto.origem.top}px)`;
      f.style.opacity = "0.4";
      window.setTimeout(() => setArrasto(null), 320);
    } else {
      setArrasto(null);
    }
    setAnuncio("Arrasto cancelado: o item voltou para a bandeja.");
  };

  useEffect(() => {
    if (!arrasto) return;
    const esc = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") terminar(null, true);
    };
    document.addEventListener("keydown", esc);
    return () => document.removeEventListener("keydown", esc);
  });

  useEffect(() => () => marcarAlvos(null), []);

  if (total === 0 && Object.keys(atribuidos).length === 0) {
    return (
      <p className="px-1 text-[0.62rem] text-foreground-subtle">Nada esperando alguém: todo trabalho já tem dono.</p>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={aberta}
        aria-controls={painelId}
        onClick={() => setAberta((v) => !v)}
        className="aqua-glass flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
      >
        <span className="text-[0.6rem] font-bold tracking-[0.18em] text-foreground-muted uppercase">
          Esperando alguém
        </span>
        <span className="ml-auto flex items-center gap-2 text-[0.62rem] text-foreground-subtle tabular-nums">
          {pendentes
            .filter((p) => p.total > 0)
            .slice(0, compacta ? 2 : 4)
            .map((p) => (
              <span key={p.tipo} className="inline-flex items-center gap-1" title={ROTULO_DO_TIPO[p.tipo].plural}>
                <Icone tipo={p.tipo} className="size-3" />
                {p.total}
              </span>
            ))}
          <svg
            viewBox="0 0 16 16"
            className={`size-3 transition-transform ${aberta ? "rotate-180" : ""}`}
            aria-hidden
            focusable="false"
          >
            <path d="M4 10l4-4 4 4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </span>
      </button>

      {aberta ? (
        <div
          id={painelId}
          className={`aqua-glass aqua-ficha absolute inset-x-0 bottom-full z-40 mb-2 max-h-[min(24rem,60vh)] overflow-y-auto overscroll-contain rounded-2xl p-3 transition-opacity duration-200 ${
            arrasto ? "pointer-events-none opacity-0" : "opacity-100"
          }`}
        >
          <p className="px-1 text-[0.62rem] leading-snug text-foreground-subtle">
            Arraste até um agente (Shift ao soltar: prioridade alta) ou use “Atribuir a…”.
          </p>
          {TIPOS_DA_BANDEJA.map((tipo) => {
            const itens = bandeja[tipo];
            if (itens.length === 0) return null;
            const todos = verTodos[tipo] === true;
            const visiveis = todos ? itens : itens.slice(0, 5);
            const livres = itens.filter((i) => !i.naFila && !atribuidos[i.ref]).length;
            return (
              <section key={tipo} className="mt-3 first-of-type:mt-2">
                <h4 className="flex items-baseline justify-between px-1 text-[0.6rem] font-bold tracking-[0.14em] text-foreground-muted uppercase">
                  {ROTULO_DO_TIPO[tipo].plural}
                  <span className="font-semibold tracking-normal text-foreground-subtle normal-case tabular-nums">
                    {livres} {livres === 1 ? "livre" : "livres"}
                  </span>
                </h4>
                <ul className="mt-1 flex flex-col">
                  {visiveis.map((item) => {
                    const dono = item.naFila
                      ? (nomes[item.naFila.cadeira as SeatSlug] ?? "um agente")
                      : atribuidos[item.ref];
                    return (
                      <li
                        key={item.ref}
                        className={`flex items-center gap-2 rounded-lg px-1 py-1 ${dono ? "opacity-55" : "hover:bg-[rgb(11_11_12/0.035)]"}`}
                      >
                        <span
                          aria-hidden
                          onPointerDown={(ev) => aoApertar(ev, item)}
                          onPointerMove={aoMover}
                          onPointerUp={(ev) => terminar(ev, false)}
                          onPointerCancel={() => terminar(null, true)}
                          className={`grid size-7 shrink-0 touch-none place-items-center rounded-md text-foreground-subtle ${
                            dono
                              ? ""
                              : "cursor-grab bg-white/70 shadow-[0_0_0_1px_rgb(11_11_12/0.06)] active:cursor-grabbing"
                          }`}
                          title={dono ? undefined : "Arraste até um agente"}
                        >
                          <Icone tipo={tipo} className="size-3.5" />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span
                            className="block truncate text-[0.72rem] font-semibold text-foreground"
                            title={item.alvo}
                          >
                            {item.alvo}
                          </span>
                          <span className="block truncate text-[0.6rem] text-foreground-subtle">
                            {dono ? `na fila do ${dono}` : item.detalhe}
                          </span>
                        </span>
                        {dono ? null : (
                          <MenuAtribuir item={item} nomes={nomes} aoAtribuir={(s, a) => atribuir(item, s, a)} />
                        )}
                      </li>
                    );
                  })}
                </ul>
                {itens.length > 5 ? (
                  <button
                    type="button"
                    onClick={() => setVerTodos((v) => ({ ...v, [tipo]: !todos }))}
                    className="mt-0.5 px-1 text-[0.62rem] font-semibold text-brand-strong hover:underline focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
                  >
                    {todos ? "mostrar menos" : `ver todos (${itens.length})`}
                  </button>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : null}

      <p className="sr-only" aria-live="polite">
        {anuncio}
      </p>

      {arrasto
        ? createPortal(
            <div
              ref={fantasmaRef}
              aria-hidden
              className="aqua-glass aqua-ficha pointer-events-none fixed top-0 left-0 z-[95] flex max-w-[15rem] items-center gap-2 rounded-xl px-2.5 py-1.5 shadow-[0_18px_40px_-16px_rgb(11_11_12/0.45)]"
              style={{ transform: `translate(${arrasto.origem.left}px, ${arrasto.origem.top}px)` }}
            >
              <Icone tipo={arrasto.item.tipo} className="size-3.5 text-brand-strong" />
              <span className="truncate text-[0.72rem] font-semibold text-foreground">{arrasto.item.alvo}</span>
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
