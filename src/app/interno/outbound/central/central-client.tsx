"use client";

import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";
import { useRouter } from "next/navigation";
import type { Segmento } from "@/lib/outbound/central-core";

/**
 * Únicos pedaços interativos da Central (o resto é Server Component):
 * a auto-atualização e a troca de abas da prévia de e-mail.
 */

// ─── Auto-atualização ────────────────────────────────────────────────────────

const INTERVALO_MS = 30_000;

/**
 * Pede os dados de novo ao servidor com `router.refresh()` (rolagem e abas
 * abertas ficam como estão) 30 s DEPOIS de a atualização anterior terminar:
 * leitura lenta do banco nunca empilha pedidos. Com a aba oculta nada roda; ao
 * voltar, se o prazo já venceu, atualiza na hora. O horário exibido é o do
 * último render do SERVIDOR (vem pronto por prop), não o do relógio do navegador.
 */
export function AutoAtualiza({
  horario,
  iso,
  conferidoIso,
}: {
  /** A hora mostrada: quando a fonte foi conferida pela última vez. */
  horario: string;
  /** A hora deste pedido: muda a cada atualização e reinicia o prazo. */
  iso: string;
  conferidoIso?: string;
}) {
  const router = useRouter();
  const [atualizando, startTransition] = useTransition();

  useEffect(() => {
    // Um pedido por vez: o próximo prazo só começa a contar quando este acabar
    // (com dado novo, `iso` muda; se o pedido falhar, `atualizando` volta a false).
    if (atualizando) return;
    let venceuOculta = false;
    const atualizar = () => startTransition(() => router.refresh());
    const timer = window.setTimeout(() => {
      if (document.visibilityState === "visible") atualizar();
      else venceuOculta = true;
    }, INTERVALO_MS);
    const aoVoltar = () => {
      if (venceuOculta && document.visibilityState === "visible") {
        venceuOculta = false;
        atualizar();
      }
    };
    document.addEventListener("visibilitychange", aoVoltar);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", aoVoltar);
    };
  }, [router, iso, atualizando]);

  return (
    <div className="flex items-center gap-2 text-xs text-foreground-muted">
      <span aria-hidden className="pulse-live size-2 shrink-0 rounded-full bg-brand" />
      <span className="tabular-nums">
        atualizado às <time dateTime={conferidoIso ?? iso}>{horario}</time>
      </span>
      <button
        type="button"
        onClick={() => startTransition(() => router.refresh())}
        disabled={atualizando}
        title="A página se atualiza sozinha a cada 30 segundos, enquanto a aba estiver visível."
        className="rounded-full border border-border-strong px-2.5 py-1 font-semibold text-foreground transition-colors duration-(--duration-fast) hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:opacity-60"
      >
        {atualizando ? "atualizando" : "atualizar"}
      </button>
    </div>
  );
}

// ─── Prévia do e-mail ────────────────────────────────────────────────────────

export interface PreviaPassoProps {
  stepId: string;
  /** "sai no dia da inscrição" · "3 dias depois do E1". */
  quando: string;
  assunto: Segmento[];
  corpo: Segmento[];
  /** "Marina, Controller na Fictícia Ltda"; null quando o passo ainda não saiu. */
  destinatario: string | null;
  /** "02/12 09:34", já formatado no servidor. */
  enviadoEm: string | null;
  enviados: number;
  palavrasTotal: number;
  palavrasPessoais: number;
}

export interface PreviaCampanhaProps {
  slug: string;
  titulo: string;
  /** "ativa", "pausada"... (mesmo rótulo da lista de campanhas). */
  situacao: string;
  enviados: number;
  passos: PreviaPassoProps[];
}

const CONTROL =
  "rounded-md border border-border bg-surface px-2.5 py-1.5 text-small text-foreground " +
  "hover:border-border-strong focus:border-brand-strong focus:ring-3 focus:ring-brand-strong/20 focus:outline-none";

/** Texto com os trechos que mudam por pessoa marcados (fundo + sublinhado: nunca só cor). */
function TextoMarcado({ segmentos, modelo }: { segmentos: Segmento[]; modelo: boolean }) {
  return (
    <>
      {segmentos.map((segmento, i) => {
        if (!segmento.variavel) return <span key={i}>{segmento.texto}</span>;
        if (segmento.faltando) {
          return (
            <span
              key={i}
              title={
                modelo
                  ? `Variável ${segmento.variavel}: preenchida com o dado de cada contato`
                  : `Variável ${segmento.variavel} sem valor para este contato`
              }
              className={
                modelo
                  ? "rounded-xs bg-background-secondary px-1 font-mono text-[0.85em] text-foreground-muted"
                  : "rounded-xs bg-warning-soft px-1 font-mono text-[0.85em] text-warning underline decoration-dotted"
              }
            >
              {segmento.texto}
            </span>
          );
        }
        return (
          <mark
            key={i}
            title={`Muda por pessoa (variável ${segmento.variavel})`}
            className="rounded-xs bg-brand-soft-strong px-0.5 text-foreground underline decoration-brand-strong decoration-2 underline-offset-4"
          >
            {segmento.texto}
          </mark>
        );
      })}
    </>
  );
}

export function PreviaEmails({ campanhas, assinatura }: { campanhas: PreviaCampanhaProps[]; assinatura: string }) {
  const id = useId();
  const [slug, setSlug] = useState(campanhas[0]?.slug ?? "");
  const [stepId, setStepId] = useState(campanhas[0]?.passos[0]?.stepId ?? "");
  const abas = useRef<Array<HTMLButtonElement | null>>([]);

  const campanha = campanhas.find((c) => c.slug === slug) ?? campanhas[0];
  if (!campanha) return null;
  const passo = campanha.passos.find((p) => p.stepId === stepId) ?? campanha.passos[0];
  if (!passo) return null;
  const indice = campanha.passos.indexOf(passo);
  const modelo = passo.destinatario === null;
  const proporcao = passo.palavrasTotal > 0 ? Math.round((passo.palavrasPessoais / passo.palavrasTotal) * 100) : 0;

  const trocarCampanha = (novo: string) => {
    setSlug(novo);
    const proxima = campanhas.find((c) => c.slug === novo);
    // Mantém o passo aberto quando a outra campanha também o tem (comparar E2 com E2).
    if (proxima && !proxima.passos.some((p) => p.stepId === stepId)) setStepId(proxima.passos[0]?.stepId ?? "");
  };

  const aoTeclar = (event: KeyboardEvent<HTMLDivElement>) => {
    const total = campanha.passos.length;
    let alvo: number | null = null;
    if (event.key === "ArrowRight") alvo = (indice + 1) % total;
    else if (event.key === "ArrowLeft") alvo = (indice - 1 + total) % total;
    else if (event.key === "Home") alvo = 0;
    else if (event.key === "End") alvo = total - 1;
    if (alvo === null) return;
    event.preventDefault();
    const destino = campanha.passos[alvo];
    if (!destino) return;
    setStepId(destino.stepId);
    abas.current[alvo]?.focus();
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="flex min-w-0 flex-col gap-1">
          <label htmlFor={`${id}-campanha`} className="text-xs font-semibold text-foreground">
            Campanha
          </label>
          <select
            id={`${id}-campanha`}
            value={campanha.slug}
            onChange={(event) => trocarCampanha(event.target.value)}
            className={`${CONTROL} max-w-full`}
          >
            {campanhas.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.titulo} ({c.situacao}, {c.enviados.toLocaleString("pt-BR")} enviados)
              </option>
            ))}
          </select>
        </div>

        <div
          role="tablist"
          aria-label="Passo da cadência"
          onKeyDown={aoTeclar}
          className="flex gap-1 rounded-full border border-border bg-background-secondary/60 p-1"
        >
          {campanha.passos.map((p, i) => {
            const ativo = p.stepId === passo.stepId;
            return (
              <button
                key={p.stepId}
                ref={(el) => {
                  abas.current[i] = el;
                }}
                type="button"
                role="tab"
                id={`${id}-aba-${p.stepId}`}
                aria-selected={ativo}
                aria-controls={`${id}-painel`}
                tabIndex={ativo ? 0 : -1}
                onClick={() => setStepId(p.stepId)}
                className={`rounded-full px-3.5 py-1.5 text-small font-semibold uppercase transition-colors duration-(--duration-fast) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus ${
                  ativo
                    ? "bg-foreground text-background"
                    : "text-foreground-muted hover:bg-surface-hover hover:text-foreground"
                }`}
              >
                {p.stepId}
              </button>
            );
          })}
        </div>
      </div>

      <div
        role="tabpanel"
        id={`${id}-painel`}
        aria-labelledby={`${id}-aba-${passo.stepId}`}
        tabIndex={0}
        className="rounded-lg border border-border bg-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-1.5 border-b border-border px-5 py-4 text-small">
          <dt className="text-foreground-subtle">Para</dt>
          <dd className="font-medium text-foreground">
            {passo.destinatario ?? "ninguém ainda: este passo não saiu para nenhum contato"}
          </dd>
          <dt className="text-foreground-subtle">Assunto</dt>
          <dd className="font-semibold text-foreground">
            <TextoMarcado segmentos={passo.assunto} modelo={modelo} />
          </dd>
          <dt className="text-foreground-subtle">Quando</dt>
          <dd className="text-foreground-muted">
            {passo.quando}
            {passo.enviadoEm ? ` · este saiu em ${passo.enviadoEm}` : ""}
          </dd>
        </dl>

        <div className="px-5 py-5">
          <p className="max-w-[68ch] text-body leading-relaxed whitespace-pre-wrap text-foreground">
            <TextoMarcado segmentos={passo.corpo} modelo={modelo} />
          </p>
          <p className="mt-5 max-w-[68ch] border-t border-border pt-4 text-small whitespace-pre-wrap text-foreground-subtle">
            {assinatura}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border bg-background-secondary/40 px-5 py-3 text-xs text-foreground-muted">
          {modelo ? (
            <span>Modelo do passo, com as variáveis ainda sem preencher.</span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5">
                <mark className="rounded-xs bg-brand-soft-strong px-1 text-foreground underline decoration-brand-strong decoration-2 underline-offset-2">
                  marcado
                </mark>
                muda por pessoa
              </span>
              <span>
                <strong className="font-semibold text-foreground tabular-nums">
                  {passo.palavrasPessoais} de {passo.palavrasTotal} palavras
                </strong>{" "}
                ({proporcao}%) mudam por pessoa. O resto é igual para os{" "}
                <span className="tabular-nums">{passo.enviados.toLocaleString("pt-BR")}</span> que receberam este passo.
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
