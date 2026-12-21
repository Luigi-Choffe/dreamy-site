"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

/**
 * Selo DEMO (substitui a faixa grande): um chip pequeno no cabeçalho, com o
 * aviso completo no `title`/`aria-label` e o link "sair". Com `vivo`, também é o
 * PULSO do modo demonstração: a cada ~6 s (aba visível) pede um tick ao
 * simulador (`POST /api/outbound/demo-vivo?demo=1`, que limita o ritmo por tempo
 * no servidor) e, quando a versão muda, recarrega as partes do servidor com
 * `router.refresh()`: rolagem, abas e campos abertos ficam como estão. Enquanto
 * a pessoa digita num campo ou um diálogo está aberto, a recarga espera.
 */

const PULSO_MS = 6_000;
const RECUO_MAX_MS = 60_000;

export const AVISO_DO_DEMO =
  "Modo demonstração: dados simulados por pnpm outbound:demo e pelo simulador do demo. Nenhum número, contato ou e-mail aqui é real e nada é enviado.";

function ocupado(): boolean {
  const el = document.activeElement;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) {
    return true;
  }
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  // "Editar palco" ligado também é ocupação: a atualização da página no meio de um arraste o cancelava.
  if (document.querySelector("[data-editando]") !== null) return true;
  return document.querySelector('[role="dialog"]') !== null;
}

export function SeloDemo({ sairHref, vivo = true }: { sairHref: string; vivo?: boolean }) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const versao = useRef<number | null>(null);
  const devendo = useRef(false);

  useEffect(() => {
    if (!vivo) return;
    let timer = 0;
    let falhas = 0;
    let ativo = true;
    let emCurso = false;

    const agendar = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(pulsar, ms);
    };
    const recarregar = () => {
      if (ocupado()) {
        devendo.current = true;
        return;
      }
      devendo.current = false;
      startTransition(() => router.refresh());
    };

    async function pulsar() {
      if (!ativo || emCurso) return;
      if (document.hidden) return; // volta no visibilitychange
      emCurso = true;
      try {
        const res = await fetch("/api/outbound/demo-vivo?demo=1", { method: "POST", cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const corpo = (await res.json()) as { versao?: number };
        if (!ativo) return;
        const nova = typeof corpo.versao === "number" ? corpo.versao : null;
        if (nova !== null && versao.current !== null && nova !== versao.current) recarregar();
        else if (devendo.current) recarregar();
        if (nova !== null) versao.current = nova;
        falhas = 0;
        agendar(PULSO_MS);
      } catch {
        if (!ativo) return;
        falhas += 1;
        agendar(Math.min(RECUO_MAX_MS, PULSO_MS * 2 ** falhas));
      } finally {
        emCurso = false;
      }
    }

    const aoVoltar = () => {
      if (!document.hidden) agendar(300);
    };
    document.addEventListener("visibilitychange", aoVoltar);
    agendar(1200);
    return () => {
      ativo = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [vivo, router]);

  return (
    <span
      role="note"
      aria-label={AVISO_DO_DEMO}
      title={AVISO_DO_DEMO}
      className="inline-flex items-center gap-1.5 rounded-full border border-warning/50 bg-warning-soft/60 py-0.5 pr-1 pl-2 align-middle text-[0.625rem] leading-none font-semibold tracking-[0.12em] text-warning uppercase"
    >
      <span aria-hidden className={`size-1.5 shrink-0 rounded-full bg-current ${vivo ? "pulse-live" : ""}`} />
      <span aria-hidden>Demo</span>
      <Link
        href={sairHref}
        aria-label="Sair do modo demo"
        title="Sair do modo demo"
        className="rounded-full px-1.5 py-0.5 tracking-normal text-foreground-muted normal-case underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
      >
        sair
      </Link>
    </span>
  );
}
