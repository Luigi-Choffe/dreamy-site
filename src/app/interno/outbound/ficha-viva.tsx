"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { TEAM, type SeatSlug } from "@/lib/outbound/team";
import { AgenteCorpo } from "./agentes-corpo";
import { AjustesDaFicha } from "./ajustes-ficha";
import { pedirFoco, usePalcoVivoNaPagina } from "./aquario-ao-vivo";
import { ChatDoTime } from "./chat-do-time";
import { DiscordanciaDaMira, EnsinarDaFicha } from "./ensinar-ficha";
import type { FichaDoAgente } from "./ficha-dados";
import { FormComEstado } from "./form-com-estado";
import { MorkCrt } from "./mork-crt";
import { ConfirmSubmit, SubmitButton } from "./pending";
import { abrirDemandaParaAgenteComEstado, pausarCartasComEstado } from "./stateful-actions";

/**
 * FICHA VIVA (docs/AQUARIO-INTERATIVO.md, etapa 1): clicar (ou Enter/Espaço) num
 * agente do Aquário abre um painel com o trabalho dele: o que faz agora, a fila,
 * números próprios, últimas entregas e atalhos de UMA ação.
 *
 * Estado na URL (`?agente=<slug>`), com `history.pushState` (o Next sincroniza o
 * `useSearchParams` sem ida ao servidor): link direto abre a ficha, e o voltar
 * do navegador fecha. Drawer à direita no desktop, bottom sheet no celular; foco
 * preso no painel, Esc fecha, o foco volta ao nó. Movimento reduzido: sem slide.
 */

const SLUGS = new Set<string>(TEAM.map((s) => s.slug));

/** Esta aba empurrou a entrada do histórico? Então fechar é voltar; senão, só tirar o parâmetro. */
let empurrado = false;

function urlSem(param: string): string {
  const url = new URL(window.location.href);
  url.searchParams.delete(param);
  url.searchParams.delete("conversa");
  return `${url.pathname}${url.search}${url.hash}`;
}

export function abrirFicha(slug: SeatSlug): void {
  const url = new URL(window.location.href);
  url.searchParams.set("agente", slug);
  const destino = `${url.pathname}${url.search}${url.hash}`;
  if (new URL(window.location.href).searchParams.get("agente")) {
    window.history.replaceState(null, "", destino);
  } else {
    empurrado = true;
    window.history.pushState(null, "", destino);
  }
}

/** "Conversar" da ficha: a mesma ficha passa a mostrar o chat com o agente (`?conversa=1`). */
function alternarConversa(ligar: boolean): void {
  const url = new URL(window.location.href);
  if (ligar) url.searchParams.set("conversa", "1");
  else url.searchParams.delete("conversa");
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
}

/** Abre a ficha de um agente já na conversa (link direto: ?agente=<slug>&conversa=1). */
export function abrirConversa(slug: SeatSlug): void {
  abrirFicha(slug);
  alternarConversa(true);
}

function fecharFicha(): void {
  if (empurrado) {
    empurrado = false;
    window.history.back();
  } else {
    window.history.replaceState(null, "", urlSem("agente"));
  }
}

/** O nó do Aquário vira botão: abre a ficha do agente (clique, Enter ou Espaço). */
export function AbrirFicha({
  slug,
  rotulo,
  descritoPor,
  className,
  children,
}: {
  slug: SeatSlug;
  rotulo: string;
  descritoPor?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      data-ficha-gatilho={slug}
      aria-label={rotulo}
      aria-describedby={descritoPor}
      aria-haspopup="dialog"
      onClick={() => abrirFicha(slug)}
      className={className}
    >
      {children}
    </button>
  );
}

function href(caminho: string, isDemo: boolean): string {
  if (!isDemo) return caminho;
  // A âncora vem depois da consulta: "?demo=1" depois de "#respostas" não chegava ao servidor.
  const [base = "", ancora] = caminho.split("#");
  return `${base}${base.includes("?") ? "&" : "?"}demo=1${ancora ? `#${ancora}` : ""}`;
}

const dataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function idade(dias: number): string {
  if (dias === 0) return "hoje";
  if (dias === 1) return "há 1 dia";
  return `há ${dias} dias`;
}

const EYEBROW = "text-[0.6rem] font-bold tracking-[0.2em] text-foreground-subtle uppercase";

const FICHA_CSS = `
.ficha-fundo { animation: ficha-fundo 220ms ease both; }
.ficha-painel { animation: ficha-entra 380ms cubic-bezier(0.22, 1, 0.36, 1) both; }
@keyframes ficha-fundo { from { opacity: 0; } }
@keyframes ficha-entra { from { transform: translateX(24px); opacity: 0; } }
@media (max-width: 639px) {
  @keyframes ficha-entra { from { transform: translateY(32px); opacity: 0; } }
}
@media (prefers-reduced-motion: reduce) {
  .ficha-fundo, .ficha-painel { animation: none; }
}
`;

function Secao({ titulo, extra, children }: { titulo: string; extra?: ReactNode; children: ReactNode }) {
  return (
    <section className="border-t border-[rgb(11_11_12/0.06)] px-6 py-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className={EYEBROW}>{titulo}</h3>
        {extra}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

function Numeros({ ficha }: { ficha: FichaDoAgente }) {
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl bg-[rgb(11_11_12/0.06)]">
      {ficha.numeros.map((n, i) => (
        <div
          key={n.rotulo}
          className={`bg-white/90 px-3.5 py-3 ${
            i === ficha.numeros.length - 1 && ficha.numeros.length % 2 === 1 ? "col-span-2" : ""
          }`}
        >
          <dt className="text-[0.66rem] font-semibold text-foreground-muted">{n.rotulo}</dt>
          <dd
            className={`mt-1 font-display leading-tight font-bold tabular-nums ${
              n.valor.length > 14 ? "text-[0.82rem]" : "text-lg"
            } ${n.vivo ? "text-brand-strong" : "text-foreground"}`}
          >
            {n.valor}
          </dd>
          {n.detalhe ? (
            <dd className="mt-0.5 text-[0.62rem] leading-snug text-foreground-subtle">{n.detalhe}</dd>
          ) : null}
        </div>
      ))}
    </dl>
  );
}

function PausaDoMork({ ficha, isDemo }: { ficha: FichaDoAgente; isDemo: boolean }) {
  if (ficha.pausa) {
    return (
      <div className="rounded-2xl border border-[rgb(240_178_58/0.35)] bg-[rgb(240_178_58/0.08)] px-4 py-3">
        <p className="text-xs font-semibold text-foreground">Envio de cartas pausado</p>
        <p className="mt-1 text-[0.7rem] leading-relaxed text-foreground-muted">
          Desde {dataHora.format(new Date(ficha.pausa.em))}, por {ficha.pausa.por}. Motivo: {ficha.pausa.motivo}. Nada
          sai até alguém retomar no terminal:
        </p>
        <code className="mt-2 block rounded-lg bg-white/80 px-2.5 py-1.5 font-mono text-[0.68rem] text-foreground select-all">
          {ficha.pausa.comando}
        </code>
      </div>
    );
  }
  return (
    <FormComEstado action={pausarCartasComEstado} className="flex flex-col gap-2">
      <input type="hidden" name="confirmar" value="pausar" />
      {isDemo ? <input type="hidden" name="demo" value="1" /> : null}
      <label htmlFor="ficha-motivo-pausa" className="text-[0.7rem] text-foreground-muted">
        Pausar segura TODAS as cartas no próximo gatilho (o dry-run e o log mostram o motivo). Retomar é só pelo
        terminal.
      </label>
      <div className="flex items-center gap-2">
        <input
          id="ficha-motivo-pausa"
          name="motivo"
          maxLength={140}
          placeholder="motivo (opcional)"
          className="min-w-0 flex-1 rounded-lg border border-border bg-white/80 px-2.5 py-1.5 text-xs text-foreground placeholder:text-foreground-subtle/80 focus:border-brand-strong focus:ring-3 focus:ring-brand-strong/20 focus:outline-none"
        />
        <ConfirmSubmit
          confirmLabel="Confirmar a pausa"
          pendingLabel="Pausando…"
          className="shrink-0 rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background transition-colors hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
        >
          Pausar envio de cartas
        </ConfirmSubmit>
      </div>
    </FormComEstado>
  );
}

function Fila({ ficha }: { ficha: FichaDoAgente }) {
  if (ficha.fila.length === 0) {
    return (
      <p className="rounded-2xl bg-[rgb(11_11_12/0.03)] px-4 py-3 text-[0.72rem] leading-relaxed text-foreground-muted">
        {ficha.slug === "mira"
          ? "A MIRA não tem fila própria: ela lê cada lote na etapa crítica, depois do NIX."
          : `Fila vazia. Nada esperando o ${ficha.nome} agora.`}
      </p>
    );
  }
  return (
    <ul className="flex flex-col divide-y divide-[rgb(11_11_12/0.05)]">
      {ficha.fila.slice(0, 5).map((item) => (
        <li key={item.id} className="flex items-baseline gap-2 py-2 first:pt-0 last:pb-0">
          <span
            aria-hidden
            className={`size-1.5 shrink-0 translate-y-[-1px] rounded-full ${
              item.status === "em_andamento" ? "bg-[#46eb7e]" : "border border-border-strong"
            }`}
          />
          <span className="min-w-0 flex-1 truncate text-[0.76rem] text-foreground" title={item.title}>
            {item.title}
          </span>
          {item.priority === "alta" ? (
            <span className="shrink-0 rounded-full bg-[rgb(255_106_77/0.12)] px-1.5 py-px text-[0.58rem] font-bold text-[#c2412b]">
              alta
            </span>
          ) : null}
          <span className="shrink-0 text-[0.62rem] text-foreground-subtle tabular-nums">{idade(item.idadeDias)}</span>
        </li>
      ))}
      {ficha.fila.length > 5 ? (
        <li className="pt-2 text-[0.66rem] text-foreground-subtle">e mais {ficha.fila.length - 5} na fila</li>
      ) : null}
    </ul>
  );
}

function Entregas({ ficha, isDemo }: { ficha: FichaDoAgente; isDemo: boolean }) {
  if (ficha.entregas.length === 0) {
    return <p className="text-[0.72rem] text-foreground-muted">Nada registrado no diário para esta cadeira ainda.</p>;
  }
  return (
    <ol className="flex flex-col gap-1">
      {ficha.entregas.map((e) => (
        <li key={e.id}>
          <Link
            href={href(e.href, isDemo)}
            className="group -mx-1.5 grid grid-cols-[4.4rem_minmax(0,1fr)] items-baseline gap-2 rounded-lg px-1.5 py-1 hover:bg-[rgb(11_11_12/0.04)] focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
          >
            <span className="text-[0.62rem] text-foreground-subtle tabular-nums">
              {dataHora.format(new Date(e.at))}
            </span>
            <span className="truncate text-[0.74rem] text-foreground group-hover:text-brand-strong" title={e.summary}>
              {e.summary}
            </span>
          </Link>
        </li>
      ))}
    </ol>
  );
}

function ListaCurta({
  titulo,
  itens,
}: {
  titulo: string;
  itens: Array<{ chave: string; texto: string; lado: string; dica?: string }>;
}) {
  if (itens.length === 0) return null;
  return (
    <details className="group mt-3 rounded-2xl bg-[rgb(11_11_12/0.03)] px-4 py-2.5">
      <summary className="cursor-pointer list-none text-[0.72rem] font-semibold text-foreground marker:hidden">
        {titulo} <span className="text-foreground-subtle group-open:hidden">({itens.length})</span>
      </summary>
      <ul className="mt-2 flex flex-col gap-1.5">
        {itens.map((i) => (
          <li key={i.chave} className="text-[0.7rem] leading-snug">
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-foreground">{i.texto}</span>
              <span className="shrink-0 font-semibold text-foreground-muted tabular-nums">{i.lado}</span>
            </span>
            {i.dica ? <span className="block truncate text-foreground-subtle">{i.dica}</span> : null}
          </li>
        ))}
      </ul>
    </details>
  );
}

function AbrirDemanda({ ficha, isDemo }: { ficha: FichaDoAgente; isDemo: boolean }) {
  const id = useId();
  return (
    <details className="group">
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-full border border-border bg-white/80 px-3 py-1.5 text-xs font-semibold text-foreground marker:hidden hover:border-border-strong">
        Abrir demanda para {ficha.nome}
      </summary>
      <FormComEstado action={abrirDemandaParaAgenteComEstado} resetOnOk className="mt-3 flex flex-col gap-2">
        <input type="hidden" name="seat" value={ficha.slug} />
        {isDemo ? <input type="hidden" name="demo" value="1" /> : null}
        <label htmlFor={`${id}-pedido`} className="text-[0.7rem] font-semibold text-foreground">
          O que o {ficha.nome} deve fazer?
        </label>
        <textarea
          id={`${id}-pedido`}
          name="pedido"
          required
          rows={2}
          className="w-full resize-y rounded-lg border border-border bg-white/90 px-2.5 py-1.5 text-xs text-foreground focus:border-brand-strong focus:ring-3 focus:ring-brand-strong/20 focus:outline-none"
        />
        <div className="flex items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 text-[0.7rem] text-foreground-muted">
            <input type="checkbox" name="priority" value="alta" className="accent-[#2fae5f]" />
            prioridade alta
          </label>
          <SubmitButton size="sm" loadingLabel="Abrindo">
            Abrir demanda
          </SubmitButton>
        </div>
      </FormComEstado>
    </details>
  );
}

function Painel({
  ficha,
  isDemo,
  iaLigada,
  conversa,
  aoFechar,
}: {
  ficha: FichaDoAgente;
  isDemo: boolean;
  iaLigada: boolean;
  /** Mostra o chat com o agente no lugar da ficha. */
  conversa: boolean;
  aoFechar: () => void;
}) {
  const tituloId = useId();
  const painelRef = useRef<HTMLDivElement>(null);
  // "Focar" (etapa 6) só existe quando a página tem o palco ao vivo (aba MORK).
  const temPalco = usePalcoVivoNaPagina();

  // Foco preso: Tab circula dentro do painel; Esc fecha.
  useEffect(() => {
    const painel = painelRef.current;
    if (!painel) return;
    painel.querySelector<HTMLElement>("[data-foco-inicial]")?.focus();
    const aoTeclar = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        ev.preventDefault();
        aoFechar();
        return;
      }
      if (ev.key !== "Tab") return;
      const focaveis = [
        ...painel.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([type="hidden"]), textarea, select, summary, [tabindex]:not([tabindex="-1"])',
        ),
      ].filter((el) => el.offsetParent !== null);
      const primeiro = focaveis[0];
      const ultimo = focaveis[focaveis.length - 1];
      if (!primeiro || !ultimo) return;
      if (ev.shiftKey && document.activeElement === primeiro) {
        ev.preventDefault();
        ultimo.focus();
      } else if (!ev.shiftKey && document.activeElement === ultimo) {
        ev.preventDefault();
        primeiro.focus();
      }
    };
    document.addEventListener("keydown", aoTeclar);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", aoTeclar);
      document.body.style.overflow = overflow;
    };
  }, [aoFechar, ficha.slug]);

  return (
    <div className="fixed inset-0 z-[80]">
      <style>{FICHA_CSS}</style>
      <div
        aria-hidden
        className="ficha-fundo absolute inset-0 bg-[rgb(11_11_12/0.18)] backdrop-blur-[2px]"
        onClick={aoFechar}
      />
      <div
        ref={painelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={tituloId}
        className="ficha-painel absolute inset-x-0 bottom-0 flex max-h-[88dvh] flex-col overflow-hidden rounded-t-3xl border border-white/80 shadow-[0_-20px_60px_-30px_rgb(11_11_12/0.5)] sm:inset-y-3 sm:right-3 sm:left-auto sm:max-h-none sm:w-[27rem] sm:rounded-3xl sm:shadow-[0_30px_80px_-40px_rgb(11_11_12/0.55)]"
        style={{
          background: "linear-gradient(180deg, rgb(255 255 255 / 0.97), rgb(250 251 250 / 0.94))",
          backdropFilter: "blur(20px) saturate(160%)",
          WebkitBackdropFilter: "blur(20px) saturate(160%)",
        }}
      >
        {/* Alça do bottom sheet (só no celular). */}
        <span aria-hidden className="mx-auto mt-2.5 h-1 w-10 shrink-0 rounded-full bg-[rgb(11_11_12/0.15)] sm:hidden" />

        <header className="flex items-start gap-4 px-6 pt-4 pb-5 sm:pt-6">
          <span aria-hidden className="-my-2 -ml-2 shrink-0">
            {ficha.slug === "mork" ? (
              <MorkCrt tamanho="sm" px={72} estado="ok" />
            ) : (
              <AgenteCorpo slug={ficha.slug} ativo={ficha.vivo} acordado px={72} />
            )}
          </span>
          <div className="min-w-0 flex-1 pt-1">
            <p className="text-[0.6rem] font-bold tracking-[0.2em] text-brand-strong uppercase">{ficha.cargo}</p>
            <h2 id={tituloId} className="mt-0.5 font-display text-xl leading-tight font-bold text-foreground">
              {ficha.nome}
            </h2>
            <p
              className={`mt-1.5 inline-flex items-center gap-1.5 text-[0.68rem] font-semibold ${
                ficha.vivo ? "text-brand-strong" : "text-foreground-subtle"
              }`}
            >
              <span
                aria-hidden
                className={`size-1.5 rounded-full ${ficha.vivo ? "aqua-viva bg-[#46eb7e]" : "border border-border-strong"}`}
              />
              {ficha.estado}
            </p>
          </div>
          <button
            type="button"
            data-foco-inicial
            onClick={aoFechar}
            aria-label={`Fechar a ficha do ${ficha.nome}`}
            className="-mt-1 -mr-2 grid size-9 shrink-0 place-items-center rounded-full text-foreground-muted hover:bg-[rgb(11_11_12/0.05)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
          >
            <svg viewBox="0 0 16 16" className="size-4" aria-hidden focusable="false">
              <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </button>
        </header>

        {conversa ? (
          <div className="flex min-h-0 flex-1 flex-col px-6 pb-5">
            <button
              type="button"
              onClick={() => alternarConversa(false)}
              className="mb-3 self-start text-[0.68rem] font-semibold text-foreground-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
            >
              ← Voltar à ficha
            </button>
            <div className="min-h-0 flex-1">
              <ChatDoTime isDemo={isDemo} iaLigada={iaLigada} agenteInicial={ficha.slug} fixo variante="ficha" />
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <p className="px-6 pb-5 text-[0.8rem] leading-relaxed text-foreground">
              <span className="text-foreground-subtle">Agora: </span>
              {ficha.agora}
            </p>

            <Secao titulo="Números">
              <Numeros ficha={ficha} />
              {ficha.slug === "garimpo" && ficha.semPesquisa ? (
                <ListaCurta
                  titulo="Empresas sem pesquisa"
                  itens={ficha.semPesquisa.map((e) => ({
                    chave: e.empresa,
                    texto: e.empresa,
                    lado: `${e.contatos} ${e.contatos === 1 ? "contato" : "contatos"}`,
                  }))}
                />
              ) : null}
              {ficha.slug === "mira" && ficha.notas ? (
                <ListaCurta
                  titulo="Notas do último lote"
                  itens={ficha.notas.map((n) => ({
                    chave: n.letterId,
                    texto: n.empresa,
                    lado: n.nota.toFixed(1).replace(".", ","),
                    dica: n.apagaria,
                  }))}
                />
              ) : null}
            </Secao>

            {ficha.slug === "mork" ? (
              <Secao titulo="Envio de cartas">
                <PausaDoMork ficha={ficha} isDemo={isDemo} />
              </Secao>
            ) : null}

            {/* MIRA x Luigi e Alicia (etapa 5). */}
            <DiscordanciaDaMira ficha={ficha} isDemo={isDemo} />

            <Secao
              titulo="Fila"
              extra={
                ficha.fila.length > 0 ? (
                  <span className="text-[0.62rem] text-foreground-subtle tabular-nums">
                    {ficha.fila.length === 1 ? "1 aberta" : `${ficha.fila.length} abertas`}
                  </span>
                ) : null
              }
            >
              <Fila ficha={ficha} />
            </Secao>

            <Secao titulo="Últimas entregas">
              <Entregas ficha={ficha} isDemo={isDemo} />
            </Secao>

            {/* Ajustes da cadeira (etapa 3): recolhidos por padrão; mudam as regras reais. */}
            <AjustesDaFicha ficha={ficha} isDemo={isDemo} />

            {/* Ensinar (etapa 5, NIX e MIRA): exemplos e regras que entram no próximo lote. */}
            <EnsinarDaFicha ficha={ficha} isDemo={isDemo} />
          </div>
        )}

        <footer
          className={`flex flex-wrap items-center gap-2 border-t border-[rgb(11_11_12/0.06)] px-6 py-4 ${conversa ? "hidden" : ""}`}
        >
          <button
            type="button"
            onClick={() => alternarConversa(true)}
            className="inline-flex items-center rounded-full bg-[#46eb7e] px-3 py-1.5 text-xs font-semibold text-[#063b1c] hover:bg-[#3bd872] focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            Conversar
          </button>
          {ficha.atalhos.map((a) => (
            <Link
              key={a.rotulo}
              href={href(a.href, isDemo)}
              className="inline-flex items-center rounded-full bg-foreground px-3 py-1.5 text-xs font-semibold text-background hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
            >
              {a.rotulo}
            </Link>
          ))}
          <AbrirDemanda ficha={ficha} isDemo={isDemo} />
          {temPalco ? (
            <button
              type="button"
              onClick={() => {
                aoFechar();
                pedirFoco(ficha.slug);
              }}
              title="Destacar só este agente e as ligações dele no palco (Esc sai)"
              className="ml-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-semibold text-foreground-muted hover:bg-[rgb(11_11_12/0.05)] hover:text-foreground focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
            >
              <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden focusable="false">
                <circle cx="8" cy="8" r="5.6" fill="none" stroke="currentColor" strokeWidth="1.3" />
                <circle cx="8" cy="8" r="2" fill="currentColor" />
              </svg>
              Focar
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

/** O painel, uma vez por página (no shell): abre quando a URL tem `?agente=<slug>`. */
export function FichaViva({
  fichas,
  isDemo,
  iaLigada,
}: {
  fichas: Record<SeatSlug, FichaDoAgente>;
  isDemo: boolean;
  iaLigada: boolean;
}) {
  const params = useSearchParams();
  const conversa = params.get("conversa") === "1";
  const pedido = params.get("agente");
  const slug = pedido && SLUGS.has(pedido) ? (pedido as SeatSlug) : null;
  // Só no navegador (o portal precisa do document.body); no servidor, nada.
  const montado = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const ultimo = useRef<SeatSlug | null>(null);

  // Voltar do navegador fechou a ficha: a próxima abertura empurra de novo.
  useEffect(() => {
    const aoVoltar = () => {
      if (!new URL(window.location.href).searchParams.get("agente")) empurrado = false;
    };
    window.addEventListener("popstate", aoVoltar);
    return () => window.removeEventListener("popstate", aoVoltar);
  }, []);

  // Ao fechar, o foco volta ao nó do agente (o visível, se houver dois Aquários na página).
  useEffect(() => {
    if (slug) {
      ultimo.current = slug;
      return;
    }
    const anterior = ultimo.current;
    if (!anterior) return;
    ultimo.current = null;
    const gatilhos = [...document.querySelectorAll<HTMLElement>(`[data-ficha-gatilho="${anterior}"]`)];
    gatilhos.find((g) => g.offsetParent !== null)?.focus();
  }, [slug]);

  const fechar = useCallback(() => fecharFicha(), []);

  if (!montado || !slug) return null;
  const ficha = fichas[slug];
  if (!ficha) return null;
  return createPortal(
    <Painel key={slug} ficha={ficha} isDemo={isDemo} iaLigada={iaLigada} conversa={conversa} aoFechar={fechar} />,
    document.body,
  );
}
