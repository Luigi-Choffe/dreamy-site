"use client";

import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
  useTransition,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  avisosDaReescrita,
  cartaReescrita,
  contarPalavras,
  identidadesDe,
  preferencias,
  motivoEmFrase,
  rotuloAtributo,
  rotuloValor,
  type AvaliacaoEntrada,
  type CartaCalibravel,
  type OperacaoDeAvaliacao,
} from "@/lib/outbound/calibragem";
import {
  MOTIVOS_AVALIACAO,
  TOQUES_SEGUINTES,
  type LetterStatus,
  type LetterToque,
  type LetterIdeia,
  type LetterToqueSeguinte,
  type LetterVeredito,
  type LetterVersoesDosToques,
} from "@/lib/outbound/types";
import { concordanciaDaRodada } from "@/lib/outbound/calibragem-escolhas";
import { cn } from "@/lib/utils/cn";
import { EnsinarDaSelecao } from "../ensinar-ficha";
import { EscolhasDaCarta, type EscolhaNaTela } from "./escolhas-carta";
import {
  artesNeutras,
  dadosDaDoacao,
  kgDoados,
  palavrasCortadas,
  TEMA_NEUTRO,
  TEMPORADA_VAZIA,
  vereditosDoLote,
  type EstadoDaTemporada,
  type CartaParaQuadro,
  type TemaCarregado,
} from "@/lib/outbound/temporada";
import {
  AberturaDaTemporada,
  CamadaDaTemporada,
  CantinhoDaTemporada,
  FinalDaTemporada,
  useTemporada,
  type LoteDaTemporada,
  type Temporada,
} from "./temporada/motor-cliente";
import { ModoEditora } from "./temporada/fase3";
import { FaixaDoMundo } from "./temporada/mundo";
import { ComoUsar, PassoDoOnboardingNaTela, useOnboarding, valoresDoOnboarding } from "./temporada/onboarding";
import { gravarAvaliacoesAction, type ResultadoDaGravacao } from "./actions";
import { chaveDoLote, memoriaLocal, type VersaoGuardada } from "./memoria-local";
import {
  ensinadoNoLote,
  faixaDoToque,
  escritaSemVeredito,
  fluxoInicial,
  passo,
  pendenciasDaCarta,
  type Acao,
  type Fluxo,
  type PendenciaDaCarta,
} from "./fluxo";
import { LeituraCalibragem, PlacarDaCalibragem } from "./leitura";

/**
 * O Calibrador (PRD-PROSPECT §12): uma carta por vez, "enviaria ou não", motivos
 * em um toque e, quando ele quiser, a versão dele.
 *
 * A tela nunca espera o banco: a nota vale no navegador na hora e vai para uma
 * caixa de saída que grava em segundo plano, uma leva por vez (a leitura do Neon
 * leva de 4 a 49 s; esperar por ela a cada carta mataria o ritmo). Se a gravação
 * falha, a tela avisa, tenta de novo sozinha e não deixa fechar a aba calado.
 */

export interface CartaNaTela {
  id: string;
  contactId: string;
  estrategia: string;
  status: LetterStatus;
  notaFinal?: number;
  /** O t1, que é o que ele avalia. */
  assunto: string;
  corpo: string;
  demaisToques: Array<{ id: string; offsetDays: number; assunto: string; corpo: string }>;
  primeiroNome: string;
  cargo: string;
  empresa: string;
  /** O contato saiu da base: não há nome, cargo nem fatos para mostrar. */
  foraDaBase: boolean;
  motivo: string;
  fatos: string[];
  atributos?: Record<string, string>;
  simulada: boolean;
  avaliacao?: AvaliacaoEntrada;
  /** Guia v4: os três assuntos alternativos (pessoal, curioso, gatilho, nesta ordem). */
  assuntosAlternativos?: string[];
  /** Guia v4: as ideias que o NIX considerou. */
  ideias?: LetterIdeia[];
  /** A escolha rápida de quem está avaliando (assunto e ideia). */
  escolha?: EscolhaNaTela;
  /** Guia v4: a mensagem do LinkedIn (sai depois do t1). Só leitura no Calibrador. */
  linkedin?: string;
}

/** O que a outra pessoa do seletor respondeu, por carta: só a tela final usa (antes, enviesaria). */
export interface RespostasDoOutro {
  nome: string;
  rotulo: string;
  respostas: Record<string, { veredito?: LetterVeredito; assunto?: EscolhaNaTela["assunto"] }>;
  /**
   * O servidor ainda NÃO mandou as respostas do outro: este avaliador não tinha terminado o lote quando a
   * página carregou. A comparação só existe com o lote inteiro avaliado (ver antes enviesaria).
   */
  aguardando?: boolean;
}

interface LoteNoSeletor {
  lote: string;
  total: number;
  avaliadas: number;
}

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const ROTULO = "text-xs font-semibold tracking-wide text-foreground-subtle uppercase";
/** Arrastar mais do que isto (px) para o lado vale como veredito. */
const LIMIAR_DO_GESTO = 96;

const VEREDITO: Record<LetterVeredito, { rotulo: string; carimbo: string }> = {
  enviaria: { rotulo: "Enviaria", carimbo: "border-brand-strong text-brand-strong" },
  nao_enviaria: { rotulo: "Não enviaria", carimbo: "border-error text-error" },
};

/** As pendências em uma frase ("o assunto que você abriria e um motivo ou comentário"). */
function textoDasPendencias(p: readonly PendenciaDaCarta[]): string {
  const partes = p.map((x) =>
    x === "assunto" ? "falta o assunto que você abriria" : "falta dizer por que não enviaria",
  );
  return partes.join(" e ");
}

// ─── Ícones ──────────────────────────────────────────────────────────────────

function Icone({
  nome,
  className,
}: {
  nome: "x" | "enviar" | "seta" | "voltar" | "lapis" | "visto";
  className?: string;
}) {
  const caminho = {
    x: "M5 5l10 10M15 5 5 15",
    enviar: "M3.5 10 16.5 4l-4 13-3-5.5L3.5 10Zm6 1.5 7-7.5",
    seta: "M4 10h12m-4.5-4.5L16 10l-4.5 4.5",
    voltar: "M7.5 5.5 3.5 9.5l4 4M4 9.5h7.5a4.5 4.5 0 0 1 0 9H9",
    lapis: "M4 16l.8-3.4L13.6 3.8a1.4 1.4 0 0 1 2 0l.6.6a1.4 1.4 0 0 1 0 2L7.4 15.2 4 16Z",
    visto: "m4.5 10.5 3.5 3.5 7.5-8",
  }[nome];
  return (
    <svg
      viewBox="0 0 20 20"
      aria-hidden
      focusable={false}
      className={cn("size-5 shrink-0", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={caminho} />
    </svg>
  );
}

function Tecla({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "hidden min-w-5 rounded-xs border border-current/30 px-1 py-px text-center font-sans text-[0.6875rem] leading-4 font-semibold opacity-75 lg:inline-block",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

// ─── Caixa de saída ──────────────────────────────────────────────────────────

interface Sincronia {
  fase: "ocioso" | "salvando" | "erro";
  /** Notas ainda não confirmadas pelo servidor. */
  pendentes: number;
  erro?: string;
  /** Notas que o servidor recusou de vez (pedido inválido ou carta que não existe mais). */
  perdidas: number;
}

/**
 * O que ainda não chegou ao store, de QUALQUER Calibrador desta aba (uma marca por pendência). Mora fora
 * do componente de propósito: trocar de lote ou de avaliador desmonta o Calibrador, e o aviso de fechar
 * a aba sumia junto, com a nota ainda a caminho (ou esperando para tentar de novo).
 */
const pendenciasDaAba = new Set<object>();
let avisoDeSaidaLigado = false;
function marcarPendencia(marca: object, pendente: boolean): void {
  if (pendente) pendenciasDaAba.add(marca);
  else pendenciasDaAba.delete(marca);
  if (avisoDeSaidaLigado || typeof window === "undefined") return;
  avisoDeSaidaLigado = true;
  window.addEventListener("beforeunload", (e) => {
    if (pendenciasDaAba.size > 0) e.preventDefault();
  });
}

/**
 * Grava em segundo plano, uma leva por vez. Nota nova da MESMA carta substitui a
 * que ainda está na fila (o veredito e, logo depois, os motivos viram uma gravação).
 */
function useCaixaDeSaida(isDemo: boolean, avaliador: string) {
  const fila = useRef(new Map<string, OperacaoDeAvaliacao>());
  const marcaDaFila = useRef({});
  const marcaDoTexto = useRef({});
  const emVoo = useRef(false);
  const tentativas = useRef(0);
  const relogio = useRef<number | null>(null);
  const [sincronia, setSincronia] = useState<Sincronia>({ fase: "ocioso", pendentes: 0, perdidas: 0 });

  const drenarRef = useRef<() => Promise<void>>(async () => {});

  const drenar = useCallback(async () => {
    if (emVoo.current) return;
    emVoo.current = true;
    if (relogio.current !== null) {
      window.clearTimeout(relogio.current);
      relogio.current = null;
    }
    while (fila.current.size > 0) {
      const leva = [...fila.current.values()];
      fila.current = new Map();
      setSincronia((s) => ({ ...s, fase: "salvando", pendentes: leva.length, erro: undefined }));
      let resultado: ResultadoDaGravacao;
      try {
        const dados = new FormData();
        dados.set("operacoes", JSON.stringify(leva));
        dados.set("avaliador", avaliador);
        if (isDemo) dados.set("demo", "1");
        resultado = await gravarAvaliacoesAction(dados);
      } catch {
        resultado = {
          ok: false,
          retentavel: true,
          error: "Sem resposta do servidor. Confira se o app continua rodando.",
          gravadas: 0,
          desfeitas: 0,
          naoEncontradas: [],
        };
      }
      if (!resultado.ok && resultado.retentavel !== false) {
        // Volta para a fila só o que não ganhou nota mais nova enquanto a gravação ia.
        for (const op of leva) if (!fila.current.has(op.letterId)) fila.current.set(op.letterId, op);
        tentativas.current += 1;
        const espera = Math.min(30_000, 3_000 * 2 ** (tentativas.current - 1));
        setSincronia((s) => ({ ...s, fase: "erro", pendentes: fila.current.size, erro: resultado.error }));
        emVoo.current = false;
        relogio.current = window.setTimeout(() => {
          relogio.current = null;
          void drenarRef.current();
        }, espera);
        return;
      }
      tentativas.current = 0;
      const perdidas = resultado.ok ? resultado.naoEncontradas.length : leva.length;
      if (perdidas > 0) {
        setSincronia((s) => ({ ...s, perdidas: s.perdidas + perdidas, erro: resultado.ok ? s.erro : resultado.error }));
      }
    }
    emVoo.current = false;
    marcarPendencia(marcaDaFila.current, false);
    setSincronia((s) => ({ ...s, fase: "ocioso", pendentes: 0 }));
  }, [isDemo, avaliador]);

  useEffect(() => {
    drenarRef.current = drenar;
  }, [drenar]);

  const enfileirar = useCallback(
    (operacoes: readonly OperacaoDeAvaliacao[]) => {
      if (operacoes.length === 0) return;
      for (const op of operacoes) fila.current.set(op.letterId, op);
      marcarPendencia(marcaDaFila.current, true);
      setSincronia((s) => (s.fase === "ocioso" ? { ...s, fase: "salvando", pendentes: fila.current.size } : s));
      void drenar();
    },
    [drenar],
  );

  const tentarAgora = useCallback(() => {
    tentativas.current = 0;
    void drenar();
  }, [drenar]);

  // Fechar a aba com nota a caminho: o navegador pergunta antes (`pendenciasDaAba`, que sobrevive ao
  // componente). Texto digitado que ainda não entrou na fila também conta.
  const digitando = useCallback((pendente: boolean) => marcarPendencia(marcaDoTexto.current, pendente), []);

  return { sincronia, enfileirar, tentarAgora, digitando };
}

function EstadoDaGravacao({ sincronia, aoTentar }: { sincronia: Sincronia; aoTentar: () => void }) {
  if (sincronia.fase === "erro") {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-error/40 bg-error-soft px-3 py-2 text-xs text-foreground"
      >
        <span>
          <strong className="font-semibold text-error">
            {sincronia.pendentes} {sincronia.pendentes === 1 ? "nota não foi gravada" : "notas não foram gravadas"}.
          </strong>{" "}
          {sincronia.erro} Pode continuar avaliando: a tela tenta de novo sozinha.
        </span>
        <button
          type="button"
          onClick={aoTentar}
          className={cn("rounded-full border border-error px-2.5 py-1 font-semibold text-error hover:bg-white", FOCO)}
        >
          Tentar agora
        </button>
      </div>
    );
  }
  return (
    <p role="status" className="flex items-center gap-1.5 text-xs text-foreground-muted">
      {sincronia.fase === "salvando" ? (
        <>
          <span aria-hidden className="size-2 rounded-full bg-warning motion-safe:animate-pulse" />
          gravando {sincronia.pendentes} {sincronia.pendentes === 1 ? "nota" : "notas"}
        </>
      ) : (
        <>
          <Icone nome="visto" className="size-3.5 text-success" />
          gravado
        </>
      )}
    </p>
  );
}

// ─── A carta ─────────────────────────────────────────────────────────────────

function Carimbo({ veredito, className }: { veredito: LetterVeredito; className?: string }) {
  return (
    <span
      className={cn(
        "inline-block -rotate-6 rounded-md border-[3px] bg-white/85 px-2.5 py-1 font-display text-small font-extrabold tracking-[0.14em] whitespace-nowrap uppercase",
        VEREDITO[veredito].carimbo,
        className,
      )}
    >
      {VEREDITO[veredito].rotulo}
    </span>
  );
}

/** O e-mail como o lead veria: letra de cliente de e-mail, assinatura oficial esmaecida. */
function CartaComoEmail({
  carta,
  assinatura,
  veredito,
  aoDecidir,
  tituloRef,
}: {
  carta: CartaNaTela;
  assinatura: string;
  veredito: LetterVeredito | null;
  aoDecidir: (veredito: LetterVeredito) => void;
  tituloRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const folha = useRef<HTMLElement>(null);
  const previa = useRef<HTMLDivElement>(null);
  const gesto = useRef<{ id: number; x: number; y: number; lado: boolean } | null>(null);

  // Arrastar é reforço para o dedo: os botões fazem o mesmo e nunca dependem disto.
  const mover = (dx: number) => {
    const el = folha.current;
    if (!el) return;
    el.style.transition = "none";
    el.style.translate = `${dx}px 0`;
    el.style.rotate = `${dx / 40}deg`;
    const p = previa.current;
    if (p) {
      p.style.opacity = String(Math.min(1, Math.abs(dx) / LIMIAR_DO_GESTO));
      p.dataset.lado = dx > 0 ? "enviaria" : "nao_enviaria";
    }
  };
  const soltar = () => {
    const el = folha.current;
    if (el) {
      el.style.transition = "";
      el.style.translate = "";
      el.style.rotate = "";
    }
    if (previa.current) previa.current.style.opacity = "0";
    gesto.current = null;
  };
  const aoTocar = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.pointerType === "mouse") return;
    gesto.current = { id: e.pointerId, x: e.clientX, y: e.clientY, lado: false };
  };
  const aoArrastar = (e: ReactPointerEvent<HTMLElement>) => {
    const g = gesto.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (!g.lado) {
      if (Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx)) {
        gesto.current = null; // é rolagem
        return;
      }
      if (Math.abs(dx) < 14) return;
      g.lado = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ponteiro já solto: o gesto segue sem captura
      }
    }
    mover(dx);
  };
  const aoSoltar = (e: ReactPointerEvent<HTMLElement>) => {
    const g = gesto.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x;
    const valeu = g.lado && Math.abs(dx) >= LIMIAR_DO_GESTO;
    soltar();
    if (valeu) aoDecidir(dx > 0 ? "enviaria" : "nao_enviaria");
  };

  const palavras = contarPalavras(carta.corpo);
  return (
    <article
      ref={folha}
      data-tour="carta"
      aria-label="Carta em avaliação"
      onPointerDown={aoTocar}
      onPointerMove={aoArrastar}
      onPointerUp={aoSoltar}
      onPointerCancel={soltar}
      className="calibrar-entra relative touch-pan-y rounded-2xl border border-border-strong/60 bg-white shadow-md transition-[translate,rotate] duration-(--duration-fast) ease-(--ease-out) motion-reduce:transition-none"
    >
      <header className="border-b border-border px-5 py-4 sm:px-8 sm:py-5">
        <div className="flex items-baseline gap-2.5">
          <p className={ROTULO}>Assunto</p>
          <p className="text-xs text-foreground-subtle tabular-nums">
            {palavras} {palavras === 1 ? "palavra" : "palavras"} no corpo
          </p>
        </div>
        <h2
          ref={tituloRef}
          tabIndex={-1}
          className="mt-1 [font-family:Arial,Helvetica,sans-serif] text-[1.1875rem] leading-snug font-bold text-foreground outline-none sm:text-[1.3125rem]"
        >
          {carta.assunto}
        </h2>
      </header>
      <div className="px-5 py-5 sm:px-8 sm:py-7">
        <p className="max-w-[64ch] [font-family:Arial,Helvetica,sans-serif] text-[1rem] leading-[1.65] whitespace-pre-wrap text-foreground sm:text-[1.0625rem]">
          {carta.corpo}
        </p>
        <div className="mt-6 border-t border-border pt-4">
          <p className="sr-only">Assinatura oficial, anexada no envio:</p>
          <p className="[font-family:Arial,Helvetica,sans-serif] text-xs leading-relaxed whitespace-pre-wrap text-foreground-subtle">
            {assinatura}
          </p>
        </div>
      </div>
      {/* O carimbo do veredito bate na borda de cima, como selo: nunca cobre o texto nem some atrás da doca. */}
      {veredito ? (
        <Carimbo
          key={veredito}
          veredito={veredito}
          className="calibrar-carimbo absolute -top-4 right-5 bg-white sm:right-8"
        />
      ) : null}
      {/* Prévia do carimbo enquanto arrasta (só toque). */}
      <div
        ref={previa}
        aria-hidden
        style={{ opacity: 0 }}
        className="group pointer-events-none absolute -top-4 right-5 sm:right-8"
      >
        <span className="hidden group-data-[lado=enviaria]:inline">
          <Carimbo veredito="enviaria" className="bg-white" />
        </span>
        <span className="hidden group-data-[lado=nao_enviaria]:inline">
          <Carimbo veredito="nao_enviaria" className="bg-white" />
        </span>
      </div>
    </article>
  );
}

// ─── "Eu escreveria assim" ───────────────────────────────────────────────────

/** Faixa de palavras do t1 no guia v4 (GUIA-VOZ-V4.md, "A sequência"). */
export const FAIXA_T1_V4 = { min: 80, max: 130 } as const;

/** O original, para comparar com a reescrita (coluna lateral no desktop, recolhido no celular). */
function OriginalParaComparar({
  original,
  className,
}: {
  original: { assunto: string; corpo: string };
  className?: string;
}) {
  return (
    <div className={className}>
      <p className={ROTULO}>Original · {contarPalavras(original.corpo)} palavras</p>
      <p className="mt-1.5 [font-family:Arial,Helvetica,sans-serif] text-small font-bold text-foreground">
        {original.assunto}
      </p>
      <p className="mt-2 [font-family:Arial,Helvetica,sans-serif] text-small leading-relaxed whitespace-pre-wrap text-foreground">
        {original.corpo}
      </p>
    </div>
  );
}

function Editor({
  original,
  toque,
  inicial,
  base,
  recuperado,
  faixa,
  aoSalvar,
  aoCancelar,
  aoRemover,
  aoGuardarRascunho,
  extra,
}: {
  /**
   * Tira a versão SALVA (volta a valer o original). Com o texto igual ao original e uma versão salva, o
   * botão de salvar vira "Remover minha versão": antes, "voltar ao original" deixava o salvar desligado e
   * a versão antiga continuava valendo sem ninguém perceber.
   */
  aoRemover?: () => void;
  /** O texto que veio (o t1 ou um toque seguinte). */
  original: { assunto: string; corpo: string };
  /** Ausente: o editor do t1 (assunto e corpo). Com ele: só o corpo do toque seguinte (o assunto é o Re: do t1). */
  toque?: LetterToqueSeguinte;
  inicial: { assunto: string; corpo: string };
  /** O que já está gravado (a versão salva ou o original): igual a isto, não há rascunho a guardar. */
  base: { assunto: string; corpo: string };
  /** O texto inicial veio de um rascunho não salvo, guardado no navegador. */
  recuperado: boolean;
  /** Faixa de palavras do guia para o corpo (ausente: sem faixa; sem `min`: só teto). */
  faixa?: { min?: number; max: number };
  aoSalvar: (versao: { assunto: string; corpo: string }) => void;
  aoCancelar: () => void;
  /** Guarda o rascunho no navegador enquanto digita (`null` = nada a guardar). */
  aoGuardarRascunho: (versao: { assunto: string; corpo: string } | null) => void;
  /** Temporada (fase 3): um painel só visual abaixo do corpo (modo editora). Não mexe no texto. */
  extra?: (corpo: string) => React.ReactNode;
}) {
  const id = useId();
  const comAssunto = toque === undefined;
  const [assunto, setAssunto] = useState(comAssunto ? inicial.assunto : original.assunto);
  const [corpo, setCorpo] = useState(inicial.corpo);
  // "Voltar ao original" guarda o texto de antes para dar para desfazer.
  const [antesDeVoltar, setAntesDeVoltar] = useState<{ assunto: string; corpo: string } | null>(null);
  const campo = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = campo.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(0, 0);
  }, []);

  // Rascunho automático: cada mudança vai para o navegador na hora (fechar a aba não perde nada).
  useEffect(() => {
    const igualABase = assunto.trim() === base.assunto.trim() && corpo.trim() === base.corpo.trim();
    aoGuardarRascunho(igualABase ? null : { assunto, corpo });
  }, [assunto, corpo, base.assunto, base.corpo, aoGuardarRascunho]);

  const antes = contarPalavras(original.corpo);
  const depois = contarPalavras(corpo);
  const diferenca = depois - antes;
  const igual = assunto.trim() === original.assunto.trim() && corpo.trim() === original.corpo.trim();
  const semMudanca = assunto.trim() === base.assunto.trim() && corpo.trim() === base.corpo.trim();
  // Há uma versão salva (a base não é o original) e o texto voltou a ser o original: salvar não faz
  // sentido, remover faz.
  const temVersaoSalva = base.assunto.trim() !== original.assunto.trim() || base.corpo.trim() !== original.corpo.trim();
  const podeRemover = igual && temVersaoSalva && aoRemover !== undefined;
  const vazio = assunto.trim() === "" || corpo.trim() === "";
  const foraDaFaixa = faixa ? depois < (faixa.min ?? 0) || depois > faixa.max : false;
  const avisos = avisosDaReescrita(`${comAssunto ? assunto : ""}\n${corpo}`);
  const nomeDoToque = toque ? toque.toUpperCase() : "";
  const titulo = toque ? `Eu escreveria assim: ${nomeDoToque}` : "Eu escreveria assim";
  const salvar = () => {
    if (!vazio && !igual) aoSalvar({ assunto: assunto.trim(), corpo: corpo.trim() });
  };
  const voltarAoOriginal = () => {
    setAntesDeVoltar({ assunto, corpo });
    setAssunto(original.assunto);
    setCorpo(original.corpo);
  };

  return (
    <form
      aria-label={titulo}
      onSubmit={(e) => {
        e.preventDefault();
        salvar();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          aoCancelar();
        } else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          salvar();
        }
      }}
      className="rounded-2xl border-2 border-foreground bg-white shadow-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-border px-5 py-3 sm:px-8">
        <p className="font-display text-body font-bold text-foreground">{titulo}</p>
        <p className="text-xs text-foreground-muted">
          {toque
            ? "Mostre como este toque deveria ser. Só o corpo muda; o rascunho fica salvo enquanto você escreve."
            : "É o sinal mais rico para o NIX: mostre como a carta deveria ser. O rascunho fica salvo enquanto você escreve."}
        </p>
      </div>
      <div className="px-5 py-4 sm:px-8 sm:py-5">
        {recuperado ? (
          <p role="status" className="mb-3 rounded-lg bg-brand-soft px-3 py-2 text-xs text-foreground">
            Recuperamos o rascunho que você não tinha salvado.
          </p>
        ) : null}
        <details className="mb-4 rounded-xl border border-border bg-surface px-4 py-3 lg:hidden">
          <summary className={cn("cursor-pointer rounded-sm text-small font-semibold text-foreground", FOCO)}>
            Ver o original para comparar
          </summary>
          <OriginalParaComparar original={original} className="mt-3" />
        </details>
        {comAssunto ? (
          <>
            <label htmlFor={`${id}-assunto`} className={ROTULO}>
              Assunto
            </label>
            <input
              id={`${id}-assunto`}
              type="text"
              value={assunto}
              maxLength={300}
              onChange={(e) => {
                setAntesDeVoltar(null);
                setAssunto(e.target.value);
              }}
              className={cn(
                "mt-1 w-full rounded-lg border border-border-strong bg-white px-3 py-2 [font-family:Arial,Helvetica,sans-serif] text-[1.0625rem] font-bold text-foreground",
                FOCO,
              )}
            />
          </>
        ) : (
          <div>
            <p className={ROTULO}>Assunto</p>
            <p className="mt-1 [font-family:Arial,Helvetica,sans-serif] text-[1.0625rem] font-bold text-foreground">
              {original.assunto}
            </p>
            <p className="mt-0.5 text-xs text-foreground-muted">
              Sai como resposta ao primeiro e-mail, então o assunto não muda.
            </p>
          </div>
        )}
        <label htmlFor={`${id}-corpo`} className={cn(ROTULO, "mt-4 block")}>
          {toque ? `Corpo do ${nomeDoToque}` : "Corpo do primeiro e-mail"}
        </label>
        <textarea
          id={`${id}-corpo`}
          ref={campo}
          value={corpo}
          maxLength={toque ? 3000 : 8000}
          rows={Math.min(24, Math.max(toque ? 8 : 12, corpo.split("\n").length + (toque ? 4 : 6)))}
          onChange={(e) => {
            setAntesDeVoltar(null);
            setCorpo(e.target.value);
          }}
          className={cn(
            "mt-1 w-full resize-y rounded-lg border border-border-strong bg-white px-3 py-2.5 [font-family:Arial,Helvetica,sans-serif] text-[1rem] leading-[1.65] text-foreground sm:text-[1.0625rem]",
            FOCO,
          )}
        />
        {extra ? extra(corpo) : null}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="text-xs text-foreground-muted tabular-nums">
            <p aria-live="polite">
              <span className={cn("font-semibold", foraDaFaixa ? "text-error" : "text-foreground")}>
                {depois} palavras
              </span>
              {faixa
                ? faixa.min !== undefined
                  ? ` (o guia pede de ${faixa.min} a ${faixa.max})`
                  : ` (o guia pede até ${faixa.max})`
                : ""}
              {diferenca === 0
                ? ", o mesmo tamanho do original"
                : `, ${Math.abs(diferenca)} a ${diferenca < 0 ? "menos" : "mais"} que o original`}
              {igual ? ". Nada mudou ainda." : "."}
            </p>
            {avisos.map((a) => (
              <p key={a} className="mt-1 rounded-md bg-warning-soft px-2 py-1 font-semibold text-foreground">
                {a}
              </p>
            ))}
            {antesDeVoltar ? (
              <button
                type="button"
                onClick={() => {
                  setAssunto(antesDeVoltar.assunto);
                  setCorpo(antesDeVoltar.corpo);
                  setAntesDeVoltar(null);
                }}
                className={cn("mt-1 rounded-sm font-semibold text-foreground underline underline-offset-2", FOCO)}
              >
                Desfazer: trazer de volta o meu texto
              </button>
            ) : !igual ? (
              <button
                type="button"
                onClick={voltarAoOriginal}
                className={cn(
                  "mt-1 rounded-sm text-foreground-muted underline underline-offset-2 hover:text-foreground",
                  FOCO,
                )}
              >
                Voltar ao original
              </button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={aoCancelar}
              className={cn(
                "min-h-11 rounded-full border border-border-strong px-4 text-small font-semibold text-foreground hover:bg-surface-hover",
                FOCO,
              )}
            >
              {semMudanca ? "Fechar" : "Fechar sem salvar"} <Tecla className="ml-1">Esc</Tecla>
            </button>
            {podeRemover ? (
              <button
                type="button"
                data-remover-versao=""
                onClick={aoRemover}
                className={cn(
                  "min-h-11 rounded-full bg-foreground px-5 text-small font-semibold text-background hover:opacity-90",
                  FOCO,
                )}
              >
                Remover minha versão
              </button>
            ) : (
              <button
                type="submit"
                disabled={vazio || igual}
                className={cn(
                  "min-h-11 rounded-full bg-foreground px-5 text-small font-semibold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45",
                  FOCO,
                )}
              >
                Salvar minha versão <Tecla className="ml-1">⌘ Enter</Tecla>
              </button>
            )}
          </div>
        </div>
        {!semMudanca ? (
          <p className="mt-2 text-right text-xs text-foreground-subtle">
            Fechar sem salvar não apaga: o rascunho volta quando você abrir de novo.
          </p>
        ) : null}
      </div>
    </form>
  );
}

// ─── Tela final ──────────────────────────────────────────────────────────────

function Resumo({
  lote,
  cartas,
  fluxo,
  escolhas,
  outro,
  rotuloDoAvaliador,
  modoLocal = false,
  temporada,
  aoRever,
  aoVoltar,
}: {
  lote: string;
  cartas: CartaNaTela[];
  fluxo: Fluxo;
  escolhas: Record<string, EscolhaNaTela>;
  outro?: RespostasDoOutro;
  rotuloDoAvaliador: string;
  modoLocal?: boolean;
  /** Temporada (camada de experiência): o fechamento entra no topo da tela final. */
  temporada?: { api: Temporada; avaliadas: number; kg: number; reescritas: number; lote?: LoteDaTemporada };
  aoRever: (id: string) => void;
  aoVoltar: () => void;
}) {
  const leitura = useMemo(() => {
    const calibraveis: CartaCalibravel[] = cartas.map((c) => {
      const nota = fluxo.avaliacoes[c.id];
      return {
        id: c.id,
        lote,
        contactId: c.contactId,
        estrategia: c.estrategia,
        status: c.status,
        toques: [
          { id: "t1", offsetDays: 0, assunto: c.assunto, corpo: c.corpo },
          ...c.demaisToques.filter((t): t is LetterToque => ehToqueSeguinte(t.id)),
        ],
        atributos: c.atributos,
        avaliacao: nota ? { ...nota, em: "", por: "" } : undefined,
      };
    });
    const identidades = identidadesDe(
      cartas.filter((c) => !c.foraDaBase).map((c) => ({ id: c.contactId, nome: c.primeiroNome, empresa: c.empresa })),
    );
    return preferencias(calibraveis, { identidades });
  }, [cartas, fluxo.avaliacoes, lote]);

  const avaliadas = cartas.filter((c) => fluxo.avaliacoes[c.id]);
  const faltam = fluxo.fila.length;

  return (
    <div className="mt-6 flex flex-col gap-8 pb-16">
      {faltam > 0 ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-surface px-5 py-3 text-small">
          <span className="text-foreground">
            Faltam <strong className="font-semibold tabular-nums">{faltam}</strong> {faltam === 1 ? "carta" : "cartas"}{" "}
            neste lote. A leitura abaixo é parcial.
          </span>
          <button
            type="button"
            onClick={aoVoltar}
            className={cn(
              "inline-flex min-h-10 items-center gap-2 rounded-full bg-foreground px-4 text-small font-semibold text-background hover:opacity-90",
              FOCO,
            )}
          >
            Voltar às cartas <Icone nome="seta" className="size-4" />
          </button>
        </div>
      ) : null}

      <OQueVoceEnsinou cartas={cartas} fluxo={fluxo} escolhas={escolhas} />
      {temporada ? (
        <FinalDaTemporada
          temporada={temporada.api}
          avaliadas={temporada.avaliadas}
          total={cartas.length}
          kg={temporada.kg}
          {...(temporada.lote ? { lote: temporada.lote } : {})}
          // O jornal da temporada recebe só contagens (nunca uma nota, um assunto ou uma edição).
          numeros={{ ...vereditosDoLote(fluxo.avaliacoes), reescritas: temporada.reescritas }}
        />
      ) : null}
      <PlacarDaCalibragem p={leitura} />
      <VoceEOutro
        cartas={cartas}
        fluxo={fluxo}
        escolhas={escolhas}
        outro={outro}
        rotuloDoAvaliador={rotuloDoAvaliador}
      />
      <LeituraCalibragem p={leitura} />

      {avaliadas.length > 0 ? (
        <section aria-labelledby="suas-notas">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 id="suas-notas" className="font-display text-h4 font-bold">
              Suas notas
            </h2>
            <p className="text-xs text-foreground-subtle">mudou de ideia? reabra a carta</p>
          </div>
          <ul className="mt-3 divide-y divide-border rounded-xl border border-border bg-surface shadow-sm">
            {avaliadas.map((c) => {
              const nota = fluxo.avaliacoes[c.id] as AvaliacaoEntrada;
              const sim = nota.veredito === "enviaria";
              return (
                <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 sm:py-2.5">
                  <span
                    className={cn(
                      "inline-flex w-[7.25rem] shrink-0 items-center gap-1.5 text-xs font-semibold",
                      sim ? "text-success" : "text-error",
                    )}
                  >
                    <Icone nome={sim ? "visto" : "x"} className="size-3.5" />
                    {VEREDITO[nota.veredito].rotulo}
                  </span>
                  <span className="order-last min-w-0 basis-full text-small text-foreground sm:order-none sm:flex-1 sm:basis-48">
                    <span className="font-medium">{c.assunto}</span>
                    <span className="text-foreground-muted">
                      {c.primeiroNome ? ` · ${c.primeiroNome}` : ""}
                      {nota.motivos.length > 0 ? ` · ${nota.motivos.map(motivoEmFrase).join(", ")}` : ""}
                      {nota.versaoLuigi ? " · com a sua versão" : ""}
                      {toquesReescritosDe(nota).length > 0
                        ? ` · reescreveu ${toquesReescritosDe(nota)
                            .map((t) => t.toUpperCase())
                            .join(", ")}`
                        : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => aoRever(c.id)}
                    className={cn(
                      "ml-auto min-h-9 rounded-full border border-border-strong px-3 text-xs font-semibold text-foreground hover:bg-surface-hover",
                      FOCO,
                    )}
                  >
                    Rever<span className="sr-only">: {c.assunto}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="proximo-passo" className="max-w-[78ch]">
        <h2 id="proximo-passo" className="font-display text-h4 font-bold">
          Próximo passo
        </h2>
        <p className="mt-2 text-small text-foreground-muted">
          {modoLocal
            ? "As notas estão salvas neste Mac (Calibrador local) e sobem para o banco com `pnpm outbound:calibrador-local subir --confirm`. O comando abaixo já lê daqui; para os redatores usarem no próximo lote, o MORK roda:"
            : "As notas já estão no banco. Para os redatores usarem no próximo lote, o MORK roda:"}
        </p>
        <p className="mt-2">
          <code className="rounded-xs bg-background-secondary px-1.5 py-0.5 font-mono text-xs break-all text-foreground">
            pnpm outbound:cartas aprender --lote {lote}
          </code>
        </p>
        <p className="mt-2 text-small text-foreground-muted">
          O comando grava a preferência por atributo e os exemplos, sem nome nem empresa de lead, em{" "}
          <code className="rounded-xs bg-background-secondary px-1.5 py-0.5 font-mono text-xs break-all text-foreground">
            .outbound/calibragem/
          </code>
          . Nenhuma carta deste lote é enviada.
        </p>
      </section>
    </div>
  );
}

/**
 * Tela final, antes da festa da temporada: as contagens do que a pessoa
 * ensinou neste lote (vereditos, assuntos, ideias, motivos, comentários,
 * reescritas). Só leitura do que já está na tela.
 */
function OQueVoceEnsinou({
  cartas,
  fluxo,
  escolhas,
}: {
  cartas: CartaNaTela[];
  fluxo: Fluxo;
  escolhas: Record<string, EscolhaNaTela>;
}) {
  const e = ensinadoNoLote(cartas, fluxo.avaliacoes, escolhas);
  if (e.avaliadas === 0) return null;
  const itens: Array<{ rotulo: string; valor: string; nota?: string }> = [
    {
      rotulo: "Cartas com veredito",
      valor: `${e.avaliadas} de ${e.total}`,
      nota: `${e.enviaria} enviaria, ${e.naoEnviaria} não`,
    },
    ...(e.comAssuntos > 0
      ? [
          {
            rotulo: "Assuntos escolhidos",
            valor: `${e.assuntos} de ${e.comAssuntos}`,
            nota: "vão para o teste do primeiro envio",
          },
        ]
      : []),
    ...(e.comIdeias > 0
      ? [{ rotulo: "Ideias marcadas", valor: `${e.ideias} de ${e.comIdeias}`, nota: "opcional" }]
      : []),
    { rotulo: "Com motivo", valor: String(e.comMotivo), nota: e.comMotivo === 1 ? "carta" : "cartas" },
    { rotulo: "Comentários", valor: String(e.comentarios) },
    { rotulo: "Reescritas", valor: String(e.reescritas), nota: "do primeiro e-mail, o sinal mais rico" },
    ...(TOQUES_SEGUINTES.some((t) => e.reescritasPorToque[t] > 0)
      ? [
          {
            rotulo: "Toques reescritos",
            valor: String(TOQUES_SEGUINTES.reduce((acc, t) => acc + e.reescritasPorToque[t], 0)),
            nota: TOQUES_SEGUINTES.map((t) => `${t.toUpperCase()} ${e.reescritasPorToque[t]}`).join(" · "),
          },
        ]
      : []),
    ...(e.comToques > 0 ? [{ rotulo: "Sequências julgadas", valor: String(e.comToques), nota: "t2 a t4" }] : []),
  ];
  return (
    <section
      aria-labelledby="o-que-ensinou"
      className="rounded-2xl border border-border bg-surface px-5 py-4 shadow-sm"
    >
      <h2 id="o-que-ensinou" className="font-display text-h4 font-bold">
        O que você ensinou neste lote
      </h2>
      <dl className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {itens.map((i) => (
          <div key={i.rotulo} className="rounded-xl border border-border bg-white px-4 py-3">
            <dt className="text-xs font-semibold text-foreground-muted">{i.rotulo}</dt>
            <dd className="mt-0.5 font-display text-h4 font-bold text-foreground tabular-nums">{i.valor}</dd>
            {i.nota ? <dd className="text-xs text-foreground-muted">{i.nota}</dd> : null}
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * Tela final: a concordância entre quem avalia e a outra pessoa do seletor, em
 * veredito e em assunto, só nas cartas que os dois já avaliaram. Aparece no fim
 * (antes disso, ver a resposta do outro enviesaria).
 */
function VoceEOutro({
  cartas,
  fluxo,
  escolhas,
  outro,
  rotuloDoAvaliador,
}: {
  cartas: CartaNaTela[];
  fluxo: Fluxo;
  escolhas: Record<string, EscolhaNaTela>;
  outro?: RespostasDoOutro;
  rotuloDoAvaliador: string;
}) {
  if (!outro) return null;
  // Só com o lote inteiro avaliado: com carta por avaliar, a comparação diria o veredito do outro carta a carta.
  if (fluxo.fila.length > 0) return null;
  if (outro.aguardando) {
    return (
      <section
        aria-labelledby="voce-e-outro"
        className="rounded-2xl border border-border bg-surface px-5 py-4 shadow-sm"
      >
        <h2 id="voce-e-outro" className="font-display text-h4 font-bold">
          {rotuloDoAvaliador} e {outro.rotulo}
        </h2>
        <p className="mt-2 text-small text-foreground-muted">
          Você terminou o lote. A comparação com {outro.rotulo} só é buscada depois disso (ver antes enviesaria).
        </p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-2 inline-flex min-h-10 items-center rounded-full border border-border-strong px-4 text-small font-semibold text-foreground hover:bg-surface-hover"
        >
          Ver a comparação
        </button>
      </section>
    );
  }
  const c = concordanciaDaRodada(
    cartas.map((carta) => ({
      id: carta.id,
      meu: { veredito: fluxo.avaliacoes[carta.id]?.veredito, assunto: escolhas[carta.id]?.assunto },
      outro: outro.respostas[carta.id],
    })),
  );
  const pct = (n: number, d: number) => `${Math.round((n / d) * 100)}%`;
  const blocos = [
    { rotulo: "No veredito", ...c.vereditos, unidade: "cartas" },
    { rotulo: "No assunto que abririam", ...c.assuntos, unidade: "cartas" },
  ];
  return (
    <section aria-labelledby="voce-e-outro" className="rounded-2xl border border-border bg-surface px-5 py-4 shadow-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="voce-e-outro" className="font-display text-h4 font-bold">
          {rotuloDoAvaliador} e {outro.rotulo}
        </h2>
        <p className="text-xs text-foreground-subtle">só nas cartas que os dois já avaliaram</p>
      </div>
      {c.vereditos.comparadas === 0 && c.assuntos.comparadas === 0 ? (
        <p className="mt-2 text-small text-foreground-muted">
          {outro.rotulo} ainda não avaliou estas cartas. Quando avaliar, a concordância entre os dois aparece aqui.
        </p>
      ) : (
        <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          {blocos.map((b) => (
            <div key={b.rotulo} className="rounded-xl border border-border bg-white px-4 py-3">
              <dt className="text-xs font-semibold text-foreground-muted">{b.rotulo}</dt>
              {b.comparadas === 0 ? (
                <dd className="mt-1 text-small text-foreground-subtle">sem cartas em comum ainda</dd>
              ) : (
                <>
                  <dd className="mt-0.5 font-display text-h3 font-bold text-foreground tabular-nums">
                    {pct(b.concordam, b.comparadas)}
                  </dd>
                  <dd className="text-xs text-foreground-muted tabular-nums">
                    concordaram em {b.concordam} de {b.comparadas} {b.unidade}
                  </dd>
                </>
              )}
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

/** A carta vista pelo quadro da temporada: o assunto e a ideia que ELA escolheu (ou os do NIX). */
function cartaParaQuadro(c: CartaNaTela, escolha: EscolhaNaTela | undefined, i: number): CartaParaQuadro {
  const assunto =
    typeof escolha?.assunto === "number" ? (c.assuntosAlternativos?.[escolha.assunto] ?? c.assunto) : c.assunto;
  const ideia =
    (typeof escolha?.ideia === "number" ? c.ideias?.[escolha.ideia]?.oQue : undefined) ??
    c.ideias?.find((x) => x.escolhida)?.oQue;
  return {
    id: c.id,
    empresa: c.empresa || `Carta ${i + 1}`,
    assunto,
    gatilho: c.motivo,
    ...(ideia ? { ideia } : {}),
  };
}

/** Tema usado só para os hooks rodarem quando não há temporada (nada aparece). */
const TEMA_SEM_TEMPORADA: TemaCarregado = { tema: TEMA_NEUTRO, artes: artesNeutras(), origem: "neutro" };

// ─── O Calibrador ────────────────────────────────────────────────────────────

function ehToqueSeguinte(id: string): id is LetterToqueSeguinte {
  return (TOQUES_SEGUINTES as readonly string[]).includes(id);
}

/** Os toques seguintes que a nota reescreveu, na ordem. */
function toquesReescritosDe(nota: { versoesDosToques?: LetterVersoesDosToques } | undefined): LetterToqueSeguinte[] {
  const v = nota?.versoesDosToques;
  return v ? TOQUES_SEGUINTES.filter((t) => Boolean(v[t])) : [];
}

/**
 * Os toques seguintes da sequência, cada um com "enviaria ou não" e nada mais
 * (PRD-PROSPECT §14, melhoria 5). Sem motivos obrigatórios: o veredito do t1 já
 * carrega o porquê; aqui a pergunta é só se a sequência se sustenta. Cada toque
 * também aceita "Eu escreveria assim" (só o corpo; o assunto é o Re: do t1).
 */
function ToquesSeguintes({
  idBase,
  toques,
  linkedin,
  vereditos,
  versoes,
  comRascunho,
  aoDecidir,
  aoReescrever,
  aoRemoverVersao,
}: {
  /** Prefixo dos ids: cada toque vira `${idBase}-toque-t2` (a tela volta para ele ao fechar o editor). */
  idBase: string;
  toques: CartaNaTela["demaisToques"];
  /** Guia v4: a mensagem do LinkedIn, só para ler (sem veredito próprio). */
  linkedin?: string;
  vereditos: Partial<Record<LetterToqueSeguinte, LetterVeredito>>;
  versoes: LetterVersoesDosToques;
  /** Toques com rascunho de reescrita não salvo, guardado no navegador. */
  comRascunho: Partial<Record<LetterToqueSeguinte, boolean>>;
  aoDecidir: (toque: LetterToqueSeguinte, veredito: LetterVeredito) => void;
  aoReescrever: (toque: LetterToqueSeguinte) => void;
  aoRemoverVersao: (toque: LetterToqueSeguinte) => void;
}) {
  const avaliaveis = toques.filter((t) => ehToqueSeguinte(t.id));
  if (avaliaveis.length === 0 && !linkedin) return null;
  const feitos = avaliaveis.filter((t) => vereditos[t.id as LetterToqueSeguinte]).length;
  const reescritos = avaliaveis.filter((t) => versoes[t.id as LetterToqueSeguinte]).length;
  return (
    <section
      data-tour="toques"
      aria-labelledby="toques-seguintes"
      className="mt-4 rounded-2xl border border-border-strong/60 bg-white px-4 py-4 shadow-sm motion-safe:animate-fade-in sm:px-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="toques-seguintes" className="font-display text-body font-bold text-foreground">
          E os toques seguintes?
        </h2>
        <p className="text-xs text-foreground-muted tabular-nums">
          {feitos} de {avaliaveis.length} com veredito
          {reescritos > 0 ? ` · ${reescritos} ${reescritos === 1 ? "reescrito" : "reescritos"}` : ""} · opcional, sem
          motivo
        </p>
      </div>
      <p className="mt-1 text-xs text-foreground-muted">
        Só saem se o lead não responder. Clique de novo no mesmo veredito para desmarcar.
      </p>
      {avaliaveis.map((t) => {
        const toque = t.id as LetterToqueSeguinte;
        const atual = vereditos[toque];
        const versao = versoes[toque];
        const nome = t.id.toUpperCase();
        const faixa = faixaDoToque(toque);
        const palavrasDaVersao = versao ? contarPalavras(versao.corpo) : 0;
        return (
          <article
            key={t.id}
            id={`${idBase}-toque-${t.id}`}
            aria-label={`${nome}${versao ? ", reescrito por você" : ""}`}
            className="mt-4 scroll-mt-4 border-t border-border pt-4"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className={ROTULO}>
                {nome} · {t.offsetDays} {t.offsetDays === 1 ? "dia útil" : "dias úteis"} depois do anterior
              </p>
              {versao ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-foreground px-2 py-0.5 text-[0.6875rem] font-semibold text-background">
                  <Icone nome="lapis" className="size-3" />
                  Reescrito por você
                </span>
              ) : null}
            </div>
            <p className="mt-1 [font-family:Arial,Helvetica,sans-serif] text-small font-semibold text-foreground">
              {t.assunto}
            </p>
            <p className="mt-1 max-w-[64ch] [font-family:Arial,Helvetica,sans-serif] text-[0.9375rem] leading-relaxed whitespace-pre-wrap text-foreground">
              {t.corpo}
            </p>
            <p className="mt-1 text-xs text-foreground-subtle tabular-nums">
              {contarPalavras(t.corpo)} palavras
              {faixa.min !== undefined
                ? ` (o guia pede de ${faixa.min} a ${faixa.max})`
                : ` (o guia pede até ${faixa.max})`}
            </p>
            {versao ? (
              <details className="mt-3 rounded-xl border border-foreground/25 bg-surface px-4 py-3">
                <summary
                  data-foco-toque=""
                  className={cn("cursor-pointer rounded-sm text-small font-semibold text-foreground", FOCO)}
                >
                  Ver minha versão{" "}
                  <span className="font-normal text-foreground-muted tabular-nums">
                    ({palavrasDaVersao} palavras, contra {contarPalavras(t.corpo)} do original)
                  </span>
                </summary>
                <p className="mt-2 max-w-[64ch] [font-family:Arial,Helvetica,sans-serif] text-[0.9375rem] leading-relaxed whitespace-pre-wrap text-foreground">
                  {versao.corpo}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => aoReescrever(toque)}
                    className={cn(
                      "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-strong px-3.5 text-small font-semibold text-foreground hover:bg-surface-hover",
                      FOCO,
                    )}
                  >
                    <Icone nome="lapis" className="size-4" />
                    {comRascunho[toque] ? "Continuar editando" : "Editar"}
                    <span className="sr-only"> o {nome}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => aoRemoverVersao(toque)}
                    className={cn(
                      "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-strong px-3.5 text-small font-semibold text-foreground hover:bg-surface-hover",
                      FOCO,
                    )}
                  >
                    Remover<span className="sr-only"> minha versão do {nome}</span>
                  </button>
                </div>
              </details>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div role="group" aria-label={`Veredito do ${nome}`} className="flex flex-wrap gap-2">
                {(["nao_enviaria", "enviaria"] as const).map((v) => {
                  const ativo = atual === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => aoDecidir(toque, v)}
                      className={cn(
                        "inline-flex min-h-10 items-center justify-center gap-1.5 rounded-full border px-3.5 text-small font-semibold",
                        FOCO,
                        ativo
                          ? v === "enviaria"
                            ? "border-brand-strong bg-brand-soft-strong text-foreground"
                            : "border-error bg-error-soft text-error"
                          : "border-border-strong text-foreground-muted hover:bg-surface-hover hover:text-foreground",
                      )}
                    >
                      <Icone nome={v === "enviaria" ? "enviar" : "x"} className="size-4" />
                      {VEREDITO[v].rotulo}
                    </button>
                  );
                })}
              </div>
              {versao ? null : (
                <button
                  type="button"
                  data-foco-toque=""
                  onClick={() => aoReescrever(toque)}
                  className={cn(
                    "inline-flex min-h-10 items-center gap-1.5 rounded-full border-2 border-foreground bg-white px-3.5 text-small font-semibold text-foreground hover:bg-surface-hover",
                    FOCO,
                  )}
                >
                  <Icone nome="lapis" className="size-4" />
                  {comRascunho[toque] ? "Continuar meu rascunho" : "Eu escreveria assim"}
                  <span className="sr-only"> o {nome}</span>
                </button>
              )}
              {!versao && comRascunho[toque] ? (
                <span className="text-xs text-foreground-muted">há um rascunho seu não salvo</span>
              ) : null}
            </div>
          </article>
        );
      })}
      {linkedin ? (
        <article className="mt-4 border-t border-border pt-4">
          <p className={ROTULO}>LinkedIn · sai depois do primeiro e-mail</p>
          <p className="mt-1 max-w-[64ch] text-[0.9375rem] leading-relaxed whitespace-pre-wrap text-foreground">
            {linkedin}
          </p>
          <p className="mt-1 text-xs text-foreground-subtle">
            Só para ler. Se algo nela incomodar, conte no comentário.
          </p>
        </article>
      ) : null}
    </section>
  );
}

/**
 * Verdadeiro enquanto `ativa` valer, por no máximo `ms`: a espera de uma coisa da temporada (a cutscene do
 * fim) nunca vira uma tela da avaliação presa. Depois do prazo, solta sozinha.
 */
function useEsperaCurta(ativa: boolean, ms = 5000): boolean {
  const [venceu, setVenceu] = useState(false);
  if (!ativa && venceu) setVenceu(false);
  useEffect(() => {
    if (!ativa) return;
    const t = window.setTimeout(() => setVenceu(true), ms);
    return () => window.clearTimeout(t);
  }, [ativa, ms]);
  return ativa && !venceu;
}

export function Calibrador({
  lote,
  lotes,
  cartas,
  isDemo,
  modoLocal = false,
  assinatura,
  abrirNoResumo,
  centralHref,
  avaliador,
  rotuloDoAvaliador,
  outro,
  temporada: temporadaInicial,
}: {
  lote: string;
  lotes: LoteNoSeletor[];
  cartas: CartaNaTela[];
  isDemo: boolean;
  /** A rodada roda em arquivos deste Mac (Calibrador local): as notas só vão para o banco no `subir`. */
  modoLocal?: boolean;
  assinatura: string;
  abrirNoResumo: boolean;
  /** Link para a Central (ausente: a tela não oferece o atalho). */
  centralHref?: string;
  /** Quem está avaliando ("luigi", "alicia"): as notas desta tela são só dele. */
  avaliador: string;
  rotuloDoAvaliador: string;
  /** A outra pessoa do seletor: a tela final mostra a concordância entre os dois. */
  outro?: RespostasDoOutro;
  /**
   * Temporada (docs/TEMPORADAS.md; só carta única, nunca para o Luigi): o
   * progresso salvo e o tema já carregado no servidor. Ausente = a tela de
   * sempre. A coleta de dados não muda em nenhum caso.
   */
  temporada?: { estado: EstadoDaTemporada; carregado: TemaCarregado };
}) {
  const id = useId();
  const router = useRouter();
  const [trocandoLote, iniciarTroca] = useTransition();
  const [fluxo, setFluxo] = useState(() => fluxoInicial(cartas, abrirNoResumo));
  const [porQueAberto, setPorQueAberto] = useState(false);
  const [aviso, setAviso] = useState("");
  // Guia v4: assunto e ideia escolhidos (gravados na hora, um toque cada).
  const [escolhas, setEscolhas] = useState<Record<string, EscolhaNaTela>>(() =>
    Object.fromEntries(cartas.filter((c) => c.escolha).map((c) => [c.id, c.escolha as EscolhaNaTela])),
  );
  const { sincronia, enfileirar, tentarAgora, digitando } = useCaixaDeSaida(isDemo, avaliador);
  // Temporada (docs/TEMPORADAS.md): só camada de experiência. Sem `temporada`, nada disto aparece.
  const temporadaAtiva = temporadaInicial !== undefined;
  const {
    temporada,
    atual: reacaoAtual,
    anuncio: anuncioDaTemporada,
    reduzido,
  } = useTemporada({
    carregado: temporadaInicial?.carregado ?? TEMA_SEM_TEMPORADA,
    inicial: temporadaInicial?.estado ?? TEMPORADA_VAZIA,
    isDemo,
    avaliador,
    nome: rotuloDoAvaliador,
    total: cartas.length,
  });

  const porId = useMemo(() => new Map(cartas.map((c) => [c.id, c])), [cartas]);
  const atual = fluxo.fila[0] ? porId.get(fluxo.fila[0]) : undefined;
  const { rascunho } = fluxo;
  const total = cartas.length;
  // A apresentação da temporada (temporada/onboarding.tsx): passo salvo no documento da temporada.
  const onb = useOnboarding({
    ...(temporadaAtiva ? { temporada } : {}),
    temCarta: !fluxo.resumo && Boolean(atual),
  });
  const posicao = total - fluxo.fila.length + 1;
  // O NÚMERO da carta (o lugar dela na ordem deste avaliador) e não a posição na fila: ao rever uma carta
  // ou depois de pular, "Carta x de N" apontava para outra carta.
  const numeroDe = useMemo(() => new Map(cartas.map((c, i) => [c.id, i + 1])), [cartas]);
  const numeroDaCarta = (atual ? numeroDe.get(atual.id) : undefined) ?? Math.min(posicao, total);
  const jaAvaliadas = Object.values(fluxo.avaliacoes).filter(Boolean).length;
  // A doação honesta: as notas dela (gravadas) e o rascunho da carta da tela, que também já foi gravado.
  const doacao = dadosDaDoacao(
    fluxo.avaliacoes,
    atual
      ? {
          id: atual.id,
          veredito: rascunho.veredito,
          versao: rascunho.versao,
          versoesDosToques: rascunho.versoesDosToques,
        }
      : null,
  );
  const kg = kgDoados(doacao, temporada.carregado.tema);
  // A barra e o seletor de lote contam também a carta da tela com veredito: ele já foi gravado.
  const avaliadasNaTela = fluxo.resumo ? jaAvaliadas : Math.max(jaAvaliadas, doacao.avaliadas);
  // Fase 2 da temporada: o lote para o mapa e o quadro (só leitura do que já está na tela).
  const loteDaTemporada: LoteDaTemporada | undefined = temporadaAtiva
    ? {
        itens: cartas.map((c, i) => ({
          id: c.id,
          rotulo: c.empresa || `Carta ${i + 1}`,
          avaliada: Boolean(fluxo.avaliacoes[c.id]),
          // Uma carta reescrita em qualquer toque conta uma vez (a mesma regra da doação).
          reescrita:
            c.id === atual?.id && !fluxo.resumo
              ? cartaReescrita({
                  versaoLuigi: rascunho.versao ?? undefined,
                  versoesDosToques: rascunho.versoesDosToques,
                })
              : cartaReescrita(fluxo.avaliacoes[c.id]),
        })),
        ...(!fluxo.resumo && atual ? { atualId: atual.id } : {}),
        cartas: cartas.map((c, i) => cartaParaQuadro(c, escolhas[c.id], i)),
        ordem: cartas.filter((c) => fluxo.avaliacoes[c.id]).map((c) => c.id),
        // `rever` é definido adiante (depois do despacho); o clique só acontece com a tela montada.
        aoRever: (cartaId) => rever(cartaId),
      }
    : undefined;

  // A temporada guarda as contagens de agora (para o que acontece sem clique na carta: charada, volta).
  const contarNaTemporada = temporada.contar;
  // Cartas FECHADAS (nota dada e "Próxima" dado): a carta da tela com veredito ainda não conta. É a base do mundo.
  const fechadas = Math.max(0, doacao.avaliadas - (atual && !fluxo.resumo && rascunho.veredito ? 1 : 0));
  const mundoNaTela = temporadaAtiva && Boolean(temporada.carregado.tema.mundo);
  useEffect(() => {
    contarNaTemporada({
      avaliadas: doacao.avaliadas,
      reescritas: doacao.reescritas,
      posicao: Math.min(posicao, total),
      fechadas,
    });
  }, [contarNaTemporada, doacao.avaliadas, doacao.reescritas, posicao, total, fechadas]);

  const tituloRef = useRef<HTMLHeadingElement>(null);
  const proximaRef = useRef<HTMLButtonElement>(null);
  const comentarioRef = useRef<HTMLTextAreaElement>(null);
  const docaRef = useRef<HTMLDivElement>(null);
  const raizRef = useRef<HTMLDivElement>(null);

  const despachar = (acao: Acao) => {
    const resultado = passo(fluxo, acao);
    if (resultado.fluxo === fluxo) return false;
    setFluxo(resultado.fluxo);
    enfileirar(resultado.gravar);
    return true;
  };

  // Memória do navegador (memoria-local.ts): recarregar no meio de uma carta volta para ela.
  const chave = chaveDoLote(isDemo, lote, avaliador);
  const fluxoRef = useRef(fluxo);
  useEffect(() => {
    fluxoRef.current = fluxo;
  }, [fluxo]);
  const retomou = useRef(false);
  useEffect(() => {
    if (retomou.current) return;
    retomou.current = true;
    if (abrirNoResumo) return;
    const aberta = memoriaLocal.cartaAberta(chave);
    const f = fluxoRef.current;
    if (!aberta || !f.avaliacoes[aberta] || f.fila[0] === aberta) return;
    const r = passo(f, { tipo: "rever", id: aberta });
    if (r.fluxo !== f) setFluxo(r.fluxo);
  }, [abrirNoResumo, chave]);
  // A carta da tela com veredito e ainda sem "Próxima" é a que volta depois de recarregar.
  const abertaComNota = !fluxo.resumo && atual && rascunho.veredito ? atual.id : null;
  useEffect(() => {
    if (!retomou.current) return;
    memoriaLocal.guardarCartaAberta(chave, abertaComNota);
  }, [chave, abertaComNota]);

  // Comentário: grava sozinho um instante depois de parar de digitar (antes, só ao sair do campo).
  const comentarioDaTela = rascunho.comentario;
  const idDoComentario = atual?.id ?? null;
  const comentarioVisto = useRef<{ id: string | null; texto: string | undefined }>({ id: null, texto: undefined });
  const comentarioPorGravar = useRef(false);
  useEffect(() => {
    // Só o que foi DIGITADO nesta carta fica devendo: trocar de carta já grava a nota inteira.
    const digitou = comentarioVisto.current.id === idDoComentario && comentarioVisto.current.texto !== comentarioDaTela;
    comentarioVisto.current = { id: idDoComentario, texto: comentarioDaTela };
    comentarioPorGravar.current = digitou;
    digitando(digitou);
    const t = window.setTimeout(() => {
      enfileirar(passo(fluxoRef.current, { tipo: "guardar" }).gravar);
      comentarioPorGravar.current = false;
      digitando(false);
    }, 900);
    return () => window.clearTimeout(t);
  }, [comentarioDaTela, idDoComentario, enfileirar, digitando]);
  // Saiu da tela (outro lote, outro avaliador) com comentário recém-digitado: ele entra na fila agora.
  // Antes o relógio de 900 ms era cancelado na desmontagem e o texto se perdia sem aviso.
  const gravarODigitado = useCallback(() => {
    if (!comentarioPorGravar.current) return;
    comentarioPorGravar.current = false;
    enfileirar(passo(fluxoRef.current, { tipo: "guardar" }).gravar);
    digitando(false);
  }, [enfileirar, digitando]);
  useEffect(() => gravarODigitado, [gravarODigitado]);

  // Rascunho da reescrita guardado no navegador (só da carta na tela).
  const [rascunhoDaReescrita, setRascunhoDaReescrita] = useState<{ id: string; versao: VersaoGuardada } | null>(null);
  const idNaTela = atual?.id ?? null;
  useEffect(() => {
    if (!idNaTela) return;
    const v = memoriaLocal.reescrita(chave, idNaTela);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage só existe depois da hidratação
    setRascunhoDaReescrita(v ? { id: idNaTela, versao: v } : null);
  }, [chave, idNaTela, fluxo.editando]);
  const reescritaGuardada = rascunhoDaReescrita?.id === idNaTela ? rascunhoDaReescrita?.versao : undefined;
  const guardarReescrita = useCallback(
    (versao: VersaoGuardada | null) => {
      if (idNaTela) memoriaLocal.guardarReescrita(chave, idNaTela, versao);
    },
    [chave, idNaTela],
  );

  // Versão salva numa carta ainda sem veredito: a nota só vai para o store com o veredito, então a versão
  // mora no navegador até lá. Ao reabrir a carta (recarregou, fechou a aba) ela volta para a tela.
  const semVersaoNemVeredito = !rascunho.versao && !rascunho.veredito && !fluxo.editando && !fluxo.resumo;
  useEffect(() => {
    if (!idNaTela || !semVersaoNemVeredito) return;
    const pronta = memoriaLocal.versaoPronta(chave, idNaTela);
    if (!pronta) return;
    const recuperado = passo(fluxoRef.current, { tipo: "salvarVersao", versao: pronta });
    if (recuperado.fluxo === fluxoRef.current) return;
    // localStorage só existe depois da hidratação: por isso num efeito, e não no estado inicial.
    setFluxo(recuperado.fluxo);
    setAviso("Recuperamos a sua versão desta carta. Escolha o veredito para salvar.");
  }, [chave, idNaTela, semVersaoNemVeredito]);
  // Com o veredito dado e a caixa de saída vazia, a nota (com a versão) está no store: a cópia do navegador sai.
  const versaoNoStore =
    Boolean(rascunho.versao && rascunho.veredito) && sincronia.fase === "ocioso" && sincronia.pendentes === 0;
  useEffect(() => {
    if (idNaTela && versaoNoStore) memoriaLocal.guardarVersaoPronta(chave, idNaTela, null);
  }, [chave, idNaTela, versaoNoStore]);

  // Rascunho da reescrita de cada toque seguinte, também no navegador (um por toque).
  const toqueEditando = fluxo.editando ? fluxo.editandoToque : undefined;
  const [rascunhosDosToques, setRascunhosDosToques] = useState<{
    id: string;
    corpos: Partial<Record<LetterToqueSeguinte, string>>;
  } | null>(null);
  useEffect(() => {
    if (!idNaTela) return;
    const corpos: Partial<Record<LetterToqueSeguinte, string>> = {};
    for (const t of TOQUES_SEGUINTES) {
      const c = memoriaLocal.reescritaDoToque(chave, idNaTela, t);
      if (c !== null) corpos[t] = c;
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage só existe depois da hidratação
    setRascunhosDosToques({ id: idNaTela, corpos });
  }, [chave, idNaTela, fluxo.editando]);
  const corposGuardados = rascunhosDosToques?.id === idNaTela ? rascunhosDosToques.corpos : {};
  const guardarReescritaDoToque = useCallback(
    (versao: VersaoGuardada | null) => {
      if (idNaTela && toqueEditando) {
        memoriaLocal.guardarReescritaDoToque(chave, idNaTela, toqueEditando, versao ? versao.corpo : null);
      }
    },
    [chave, idNaTela, toqueEditando],
  );
  // Fechou o editor de um toque: a tela volta para aquele toque (não para o topo da carta).
  const ultimoToqueEditado = useRef<LetterToqueSeguinte | null>(null);

  // Aviso suave antes de seguir (nunca bloqueia): mostrado uma vez por carta.
  const [avisoNaCarta, setAvisoNaCarta] = useState<string | null>(null);
  const pendencias = atual
    ? pendenciasDaCarta(rascunho, {
        temAssuntos: atual.assuntosAlternativos?.length === 3,
        assuntoEscolhido: escolhas[atual.id]?.assunto !== undefined,
      })
    : [];
  const avisando = Boolean(atual && avisoNaCarta === atual.id && pendencias.length > 0);

  /** A contagem honesta logo depois de uma ação (o fluxo é puro: dá para calcular antes). */
  const avaliadasDepois = (depois: Fluxo): { avaliadas: number; reescritas: number } => {
    const id = depois.fila[0];
    return dadosDaDoacao(
      depois.avaliacoes,
      id
        ? {
            id,
            veredito: depois.rascunho.veredito,
            versao: depois.rascunho.versao,
            versoesDosToques: depois.rascunho.versoesDosToques,
          }
        : null,
    );
  };

  // A carta do último veredito que a temporada contou: marcar de novo NA MESMA carta (depois de trocar
  // ou de desfazer com U) não é "mais uma carta seguida" para o roteiro.
  const ultimaMarcada = useRef<string | null>(null);
  const decidir = (veredito: LetterVeredito) => {
    // A âncora é lida antes de a doca trocar de fase: a reação nasce no botão tocado.
    const ancora = temporadaAtiva ? document.querySelector(`[data-veredito="${veredito}"]`) : null;
    const depois = passo(fluxo, { tipo: "veredito", veredito }).fluxo;
    if (despachar({ tipo: "veredito", veredito })) {
      setAviso(`Marcado: ${VEREDITO[veredito].rotulo.toLowerCase()}. Escolha os motivos ou siga para a próxima.`);
      if (temporadaAtiva) {
        temporada.reagir(
          {
            tipo: veredito === "enviaria" ? "enviaria" : "nao_enviaria",
            // Trocar o veredito da mesma carta (ou desfazer e marcar de novo) não conta uma carta a mais
            // nas "seguidas" do roteiro.
            ...(rascunho.veredito || (atual && ultimaMarcada.current === atual.id) ? { troca: true } : {}),
          },
          ancora,
          avaliadasDepois(depois),
        );
        ultimaMarcada.current = atual?.id ?? null;
      }
    }
  };
  const proxima = () => {
    if (atual && rascunho.veredito && pendencias.length > 0 && avisoNaCarta !== atual.id) {
      setAvisoNaCarta(atual.id);
      setAviso(`Antes de seguir: ${textoDasPendencias(pendencias)}. Próxima de novo segue assim mesmo.`);
      return;
    }
    const ancora = temporadaAtiva ? proximaRef.current : null;
    const depois = passo(fluxo, { tipo: "proxima" }).fluxo;
    if (!despachar({ tipo: "proxima" })) return;
    if (temporadaAtiva) temporada.reagir({ tipo: "avancou" }, ancora, avaliadasDepois(depois));
    const numeroDaProxima = numeroDe.get(depois.fila[0] ?? "") ?? posicao + 1;
    setAviso(
      fluxo.fila.length > 1 ? `Carta ${numeroDaProxima} de ${total}.` : "Lote avaliado. Veja o que você ensinou.",
    );
  };
  /**
   * "Rever esta carta" (mapa, resumo) e "Ver resumo" fecham a carta da tela quando ela já tem veredito:
   * o fluxo grava a nota inteira (comentário e reescrita junto) e a temporada fica sabendo, como no
   * "Próxima". Sem o aviso, a carta fechava sem `avancou`: marco, cutscene e cena daquela carta sumiam.
   */
  const fechaACartaDaTela = (outra?: string) =>
    Boolean(atual && rascunho.veredito && !fluxo.resumo && !fluxo.editando && atual.id !== outra);
  const avisarQueFechou = () => {
    if (!temporadaAtiva) return;
    temporada.reagir({ tipo: "avancou" }, null, avaliadasDepois(passo(fluxo, { tipo: "proxima" }).fluxo));
  };
  const rever = (cartaId: string) => {
    const fechou = fechaACartaDaTela(cartaId);
    if (!despachar({ tipo: "rever", id: cartaId })) {
      if (escritaSemVeredito(rascunho)) setAviso(PEDE_VEREDITO);
      return;
    }
    if (fechou) avisarQueFechou();
  };
  const verResumo = () => {
    const fechou = fechaACartaDaTela();
    if (despachar({ tipo: "resumo", aberto: true }) && fechou) avisarQueFechou();
  };
  const pular = () => {
    if (despachar({ tipo: "pular" })) setAviso("Carta pulada. Ela volta no fim da fila.");
    else if (escritaSemVeredito(rascunho)) setAviso(PEDE_VEREDITO);
  };
  const seguraOFim = useEsperaCurta(temporadaAtiva && !atual && temporada.cinema !== null);
  const PEDE_VEREDITO = "Antes, escolha o veredito desta carta: é ele que salva o que você escreveu.";
  const desfazer = () => {
    const depois = passo(fluxo, { tipo: "desfazer" });
    if (depois.fluxo === fluxo) {
      if (escritaSemVeredito(rascunho)) setAviso(PEDE_VEREDITO);
      return;
    }
    if (!despachar({ tipo: "desfazer" })) return;
    // Três casos, três avisos: a nota saiu do banco; o veredito saiu e o texto ficou; ou só voltou uma carta.
    if (depois.gravar.some((g) => g.avaliacao === null)) setAviso("Nota desfeita. A carta voltou a ficar sem nota.");
    else if (depois.gravar.length > 0) {
      setAviso("Veredito desmarcado. O seu comentário e a sua versão continuam salvos: escolha o veredito de novo.");
    } else setAviso("Voltou para a carta anterior, com a nota como estava.");
  };

  // Carta nova na tela: volta ao topo e leva o foco para o assunto (leitor de tela anuncia a carta).
  const cartaNaTela = fluxo.resumo ? null : (atual?.id ?? null);
  useEffect(() => {
    if (!cartaNaTela) return;
    window.scrollTo({ top: 0 });
    tituloRef.current?.focus({ preventScroll: true });
  }, [cartaNaTela]);

  // Tela final: começa do topo (com o resumo do que ela ensinou), não no meio herdado da última carta.
  const naTelaFinal = fluxo.resumo || !atual;
  const primeiraPintura = useRef(true);
  useEffect(() => {
    if (primeiraPintura.current) {
      primeiraPintura.current = false;
      return;
    }
    if (naTelaFinal) window.scrollTo({ top: 0 });
  }, [naTelaFinal]);

  // Veredito dado: o foco vai para "Próxima", então Enter segue em frente.
  const fase2 = Boolean(rascunho.veredito) && !fluxo.editando && !fluxo.resumo;
  useEffect(() => {
    if (fase2) proximaRef.current?.focus({ preventScroll: true });
  }, [fase2, rascunho.veredito]);

  useEffect(() => {
    if (toqueEditando) {
      ultimoToqueEditado.current = toqueEditando;
      return;
    }
    const t = ultimoToqueEditado.current;
    if (!t || fluxo.editando) return;
    ultimoToqueEditado.current = null;
    const quadro = window.requestAnimationFrame(() => {
      const el = document.getElementById(`${id}-toque-${t}`);
      el?.scrollIntoView({ block: "center", behavior: "auto" });
      el?.querySelector<HTMLElement>("[data-foco-toque]")?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(quadro);
  }, [toqueEditando, fluxo.editando, id]);

  // A doca é fixa no celular: a página reserva embaixo a altura que ela ocupar.
  useEffect(() => {
    const doca = docaRef.current;
    const raiz = raizRef.current;
    if (!doca || !raiz) return;
    const medir = () => {
      raiz.style.setProperty("--doca", `${doca.offsetHeight}px`);
      // Foco por teclado nunca para escondido atrás da doca (WCAG 2.2, 2.4.11).
      document.documentElement.style.scrollPaddingBottom = `${doca.offsetHeight + 16}px`;
    };
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(doca);
    return () => {
      observador.disconnect();
      document.documentElement.style.scrollPaddingBottom = "";
    };
  }, [fluxo.resumo, fluxo.editando]);

  const aoTeclar = useEffectEvent((e: KeyboardEvent) => {
    if (fluxo.resumo || fluxo.editando || !atual) return;
    // A carta de aceitação da temporada ou a apresentação estão abertas: os atalhos esperam.
    if (temporadaAtiva && !temporada.estado.aberturaVista) return;
    if (onb.ativo) return;
    if (e.altKey || e.defaultPrevented) return;
    const alvo = e.target as HTMLElement | null;
    // Janela aberta por cima (mapa, quadro, selo, álbum): os atalhos não agem na carta escondida atrás.
    if (alvo?.closest?.('[role="dialog"]') || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    const digitando =
      alvo instanceof HTMLInputElement ||
      alvo instanceof HTMLTextAreaElement ||
      alvo instanceof HTMLSelectElement ||
      alvo?.isContentEditable === true;
    if (digitando) return;
    const tecla = e.key.toLowerCase();
    // Com o foco dentro de um grupo de botões que não é o do veredito (a escolha de assunto, os toques
    // seguintes, um bloco que abre e fecha), as teclas são daquele grupo: setas e letras não dão veredito
    // por engano. O Enter tem a regra dele, mais abaixo.
    const grupo = alvo?.closest?.('[role="radiogroup"], [role="group"], details');
    if (grupo && !grupo.hasAttribute("data-veredito-principal") && tecla !== "enter") return;
    if ((e.metaKey || e.ctrlKey) && tecla === "z") {
      e.preventDefault();
      desfazer();
      return;
    }
    if (e.metaKey || e.ctrlKey) return;

    if (tecla === "arrowleft" || tecla === "j") {
      e.preventDefault();
      decidir("nao_enviaria");
    } else if (tecla === "arrowright" || tecla === "k") {
      e.preventDefault();
      decidir("enviaria");
    } else if (tecla === "enter") {
      // Em botão ou link o Enter é do próprio elemento, menos nos chips e no veredito, onde segue em frente.
      const nativo = alvo?.closest("button, a, summary");
      if (nativo && !nativo.hasAttribute("data-enter-segue")) return;
      if (rascunho.veredito) {
        e.preventDefault();
        proxima();
      }
    } else if (tecla === "u") {
      e.preventDefault();
      desfazer();
    } else if (tecla === "p") {
      e.preventDefault();
      pular();
    } else if (tecla === "e") {
      e.preventDefault();
      despachar({ tipo: "abrirEditor" });
    } else if (tecla === "i") {
      e.preventDefault();
      setPorQueAberto((v) => !v);
    } else if (tecla === "c" && rascunho.veredito) {
      e.preventDefault();
      comentarioRef.current?.focus();
    } else if (rascunho.veredito && tecla >= "1" && tecla <= "9") {
      const motivo = MOTIVOS_AVALIACAO[rascunho.veredito][Number(tecla) - 1];
      if (motivo) {
        e.preventDefault();
        despachar({ tipo: "motivo", id: motivo.id });
      }
    }
  });
  useEffect(() => {
    const ouvir = (e: KeyboardEvent) => aoTeclar(e);
    window.addEventListener("keydown", ouvir);
    return () => window.removeEventListener("keydown", ouvir);
  }, []);

  const trocarLote = (novo: string) => {
    const params = new URLSearchParams({ lote: novo });
    if (avaliador !== "luigi") params.set("avaliador", avaliador);
    if (isDemo) params.set("demo", "1");
    gravarODigitado();
    iniciarTroca(() => router.push(`/interno/outbound/calibrar?${params.toString()}`));
  };

  const podeDesfazer = Boolean(rascunho.veredito) || fluxo.feitas.length > 0;
  const motivos = rascunho.veredito ? MOTIVOS_AVALIACAO[rascunho.veredito] : [];
  const versaoPalavras = rascunho.versao ? contarPalavras(rascunho.versao.corpo) : 0;
  // Com mais de uma ideia para escolher, a ficha só diz qual virou a carta DEPOIS da escolha dela.
  const podeVerAIdeia = (atual?.ideias?.length ?? 0) <= 1 || escolhas[atual?.id ?? ""]?.ideia !== undefined;
  const ideiaDaCarta = podeVerAIdeia ? atual?.ideias?.find((x) => x.escolhida)?.oQue : undefined;
  const toqueOriginal = toqueEditando ? atual?.demaisToques.find((t) => t.id === toqueEditando) : undefined;
  const BOTAO_MIUDO = cn(
    "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45",
    FOCO,
  );
  const BOTAO_QUIETO = cn(
    "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-strong px-3.5 text-small font-semibold text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45",
    FOCO,
  );

  return (
    <div ref={raizRef} className={cn(!fluxo.resumo && "pb-[calc(var(--doca,7rem)+1.5rem)] lg:pb-14")}>
      <p aria-live="polite" className="sr-only">
        {aviso}
      </p>
      {temporadaAtiva ? (
        <>
          <CamadaDaTemporada
            temporada={temporada}
            atual={reacaoAtual}
            anuncio={anuncioDaTemporada}
            reduzido={reduzido}
            semLateral={fluxo.resumo || !atual}
            emEspera={onb.ativo}
          />
          {!temporada.estado.aberturaVista && !fluxo.resumo && (onb.passo === "abertura" || onb.passo === "fim") ? (
            <AberturaDaTemporada
              carregado={temporada.carregado}
              nome={rotuloDoAvaliador}
              total={total}
              aoComecar={(casa, ancora) => {
                temporada.reagir({ tipo: "abriu", ...(casa ? { casa } : {}) }, ancora, doacao.avaliadas);
                onb.avancar();
                tituloRef.current?.focus({ preventScroll: true });
              }}
            />
          ) : null}
        </>
      ) : null}
      <PassoDoOnboardingNaTela
        onb={onb}
        onboarding={temporadaAtiva ? temporada.carregado.tema.onboarding : undefined}
        cores={temporada.cores}
        valores={valoresDoOnboarding(temporadaAtiva ? temporada : undefined, { nome: rotuloDoAvaliador, total })}
      />

      <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div className="min-w-0">
          <p className="eyebrow">Calibrador{cartas.some((c) => c.simulada) ? " · cartas simuladas" : ""}</p>
          <h1 className="mt-1 font-display text-h3 font-bold">
            {fluxo.resumo ? "O que você ensinou" : "Você enviaria esta carta?"}
          </h1>
          <p className="mt-1 text-small text-foreground-muted">
            Avaliando como <strong className="font-semibold text-foreground">{rotuloDoAvaliador}</strong>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2">
            <label htmlFor={`${id}-lote`} className="text-xs font-semibold text-foreground">
              Lote
            </label>
            <select
              id={`${id}-lote`}
              value={lote}
              disabled={trocandoLote}
              onChange={(e) => trocarLote(e.target.value)}
              className={cn(
                "max-w-[15rem] rounded-full border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-foreground disabled:opacity-60",
                FOCO,
              )}
            >
              {lotes.map((l) => (
                <option key={l.lote} value={l.lote}>
                  {l.lote} ({l.lote === lote ? avaliadasNaTela : l.avaliadas} de {l.total})
                </option>
              ))}
            </select>
            {trocandoLote ? <span className="text-xs text-foreground-muted">abrindo</span> : null}
          </div>
          <ComoUsar
            onb={onb}
            {...(temporadaAtiva && temporada.carregado.tema.onboarding?.comoUsar
              ? { rotulo: temporada.carregado.tema.onboarding.comoUsar }
              : {})}
            aoEscolher={(passo) => {
              // O tour mostra a carta: o editor aberto fecha antes.
              if (passo === "tour" && fluxo.editando) despachar({ tipo: "fecharEditor" });
              onb.rever(passo);
            }}
          />
          {centralHref ? (
            <Link
              href={centralHref}
              className={cn(
                "rounded-sm text-xs text-foreground-muted underline underline-offset-2 hover:text-foreground",
                FOCO,
              )}
            >
              Central
            </Link>
          ) : null}
        </div>
      </header>

      <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-[12rem] flex-1 items-center gap-3">
          <p className="shrink-0 text-small font-semibold text-foreground tabular-nums">
            {fluxo.resumo ? `${jaAvaliadas} de ${total} avaliadas` : `Carta ${numeroDaCarta} de ${total}`}
          </p>
          <div
            role="progressbar"
            aria-label="Cartas avaliadas no lote"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={avaliadasNaTela}
            className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-full bg-background-secondary"
          >
            <div
              className="h-full rounded-full bg-brand-strong transition-[width] duration-(--duration-base) ease-(--ease-out) motion-reduce:transition-none"
              style={{ width: `${total === 0 ? 0 : (avaliadasNaTela / total) * 100}%` }}
            />
          </div>
        </div>
        {fluxo.resumo || !atual ? null : (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" onClick={desfazer} disabled={!podeDesfazer || fluxo.editando} className={BOTAO_MIUDO}>
              <Icone nome="voltar" className="size-3.5" />
              Desfazer
              <Tecla>U</Tecla>
            </button>
            <button
              type="button"
              onClick={pular}
              disabled={Boolean(rascunho.veredito) || fluxo.editando || fluxo.fila.length < 2}
              className={BOTAO_MIUDO}
            >
              Pular
              <Tecla>P</Tecla>
            </button>
            <button type="button" onClick={verResumo} disabled={fluxo.editando} className={BOTAO_MIUDO}>
              Ver resumo
            </button>
          </div>
        )}
        <div className="ml-auto">
          <EstadoDaGravacao sincronia={sincronia} aoTentar={tentarAgora} />
        </div>
      </div>
      {sincronia.perdidas > 0 && sincronia.fase !== "erro" ? (
        <p role="alert" className="mt-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-foreground">
          {sincronia.perdidas} {sincronia.perdidas === 1 ? "nota não entrou" : "notas não entraram"} no banco
          {sincronia.erro
            ? ` (${sincronia.erro})`
            : ": a carta não existe mais, o lote deve ter sido importado de novo"}
          . Recarregue a página para ver o lote como está agora.
        </p>
      ) : null}

      {fluxo.resumo || !atual ? (
        // Com a cutscene do fim a caminho, a tela final espera por ela (no máximo alguns segundos: a
        // temporada nunca segura a tela da avaliação).
        <div {...(seguraOFim ? { inert: true, "aria-hidden": true, style: { visibility: "hidden" as const } } : {})}>
          <Resumo
            lote={lote}
            modoLocal={modoLocal}
            cartas={cartas}
            fluxo={fluxo}
            escolhas={escolhas}
            outro={outro}
            rotuloDoAvaliador={rotuloDoAvaliador}
            {...(temporadaAtiva
              ? {
                  temporada: {
                    api: temporada,
                    avaliadas: doacao.avaliadas,
                    kg,
                    reescritas: doacao.reescritas,
                    ...(loteDaTemporada ? { lote: loteDaTemporada } : {}),
                  },
                }
              : {})}
            aoRever={rever}
            aoVoltar={() => despachar({ tipo: "resumo", aberto: false })}
          />
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-[minmax(0,1fr)_20.5rem]">
          <main className="min-w-0" data-calibrador-main="">
            {fluxo.editando && toqueEditando && toqueOriginal ? (
              <Editor
                key={`${atual.id}-${toqueEditando}`}
                original={{ assunto: toqueOriginal.assunto, corpo: toqueOriginal.corpo }}
                toque={toqueEditando}
                aoRemover={() => {
                  const toque = toqueEditando;
                  despachar({ tipo: "removerVersaoDoToque", toque });
                  memoriaLocal.guardarReescritaDoToque(chave, atual.id, toque, null);
                  setAviso(`Sua versão do ${toque.toUpperCase()} foi removida: vale o texto original.`);
                }}
                inicial={{
                  assunto: toqueOriginal.assunto,
                  corpo:
                    corposGuardados[toqueEditando] ??
                    rascunho.versoesDosToques[toqueEditando]?.corpo ??
                    toqueOriginal.corpo,
                }}
                base={{
                  assunto: toqueOriginal.assunto,
                  corpo: rascunho.versoesDosToques[toqueEditando]?.corpo ?? toqueOriginal.corpo,
                }}
                recuperado={corposGuardados[toqueEditando] !== undefined}
                faixa={faixaDoToque(toqueEditando)}
                aoGuardarRascunho={guardarReescritaDoToque}
                aoSalvar={(versao) => {
                  const toque = toqueEditando;
                  const ancora = temporadaAtiva ? document.activeElement : null;
                  // A doação conta por carta: só a primeira reescrita da carta pede selo.
                  const jaReescrita = cartaReescrita({
                    versaoLuigi: rascunho.versao ?? undefined,
                    versoesDosToques: rascunho.versoesDosToques,
                  });
                  const acao: Acao = { tipo: "salvarVersaoDoToque", toque, corpo: versao.corpo };
                  const depois = passo(fluxo, acao).fluxo;
                  if (!despachar(acao)) return;
                  memoriaLocal.guardarReescritaDoToque(chave, atual.id, toque, null);
                  setAviso(`Sua versão do ${toque.toUpperCase()} foi salva.`);
                  if (temporadaAtiva) {
                    // Para a temporada, reescrever um toque seguinte também é reescrever.
                    temporada.reagir({ tipo: "reescreveu" }, ancora, avaliadasDepois(depois));
                    if (!jaReescrita) temporada.pedirSelo(atual.id);
                  }
                }}
                aoCancelar={() => despachar({ tipo: "fecharEditor" })}
              />
            ) : fluxo.editando ? (
              <Editor
                key={atual.id}
                original={{ assunto: atual.assunto, corpo: atual.corpo }}
                inicial={reescritaGuardada ?? rascunho.versao ?? { assunto: atual.assunto, corpo: atual.corpo }}
                base={rascunho.versao ?? { assunto: atual.assunto, corpo: atual.corpo }}
                recuperado={Boolean(reescritaGuardada)}
                {...(atual.assuntosAlternativos?.length === 3 ? { faixa: FAIXA_T1_V4 } : {})}
                aoGuardarRascunho={guardarReescrita}
                aoRemover={() => {
                  despachar({ tipo: "removerVersao" });
                  guardarReescrita(null);
                  memoriaLocal.guardarVersaoPronta(chave, atual.id, null);
                  setAviso("Sua versão foi removida: vale o texto original.");
                }}
                aoSalvar={(versao) => {
                  const ancora = temporadaAtiva ? document.activeElement : null;
                  const depois = passo(fluxo, { tipo: "salvarVersao", versao }).fluxo;
                  despachar({ tipo: "salvarVersao", versao });
                  guardarReescrita(null);
                  // Sem veredito a nota ainda não vai para o store: a versão fica guardada no navegador até lá.
                  if (!rascunho.veredito) memoriaLocal.guardarVersaoPronta(chave, atual.id, versao);
                  setAviso(
                    rascunho.veredito
                      ? "Sua versão foi salva."
                      : "Sua versão está pronta. Escolha o veredito desta carta para salvar.",
                  );
                  if (temporadaAtiva) {
                    // Fase 3: as palavras que ela cortou do original (só contagem da temporada).
                    temporada.reagir(
                      {
                        tipo: "reescreveu",
                        cortes: { letterId: atual.id, palavras: palavrasCortadas(atual.corpo, versao.corpo) },
                      },
                      ancora,
                      avaliadasDepois(depois),
                    );
                    // Fase 2: a versão JÁ foi para a fila de gravação; o selo desenhado vem depois e é só álbum.
                    temporada.pedirSelo(atual.id);
                  }
                }}
                aoCancelar={() => despachar({ tipo: "fecharEditor" })}
                {...(temporadaAtiva && temporada.carregado.tema.caneta
                  ? {
                      extra: (corpo: string) => (
                        <ModoEditora temporada={temporada} letterId={atual.id} original={atual.corpo} corpo={corpo} />
                      ),
                    }
                  : {})}
              />
            ) : (
              <>
                <CartaComoEmail
                  key={atual.id}
                  carta={atual}
                  assinatura={assinatura}
                  veredito={rascunho.veredito}
                  aoDecidir={decidir}
                  tituloRef={tituloRef}
                />
                {/* Guia v4: qual assunto abriria e qual ideia preferiria (um toque, gravado na hora). */}
                <EscolhasDaCarta
                  key={`${atual.id}-escolhas`}
                  letterId={atual.id}
                  assuntos={atual.assuntosAlternativos}
                  ideias={atual.ideias}
                  escolha={escolhas[atual.id] ?? {}}
                  aoMudar={(nova) => setEscolhas((e) => ({ ...e, [atual.id]: nova }))}
                  avaliador={avaliador}
                  isDemo={isDemo}
                  idDoAssunto={`${id}-assunto-alvo`}
                  destacarAssunto={avisando && pendencias.includes("assunto")}
                  {...(temporadaAtiva
                    ? {
                        aoReagir: (campo: "assunto" | "ideia", botao: Element) =>
                          temporada.reagir({ tipo: campo }, botao, doacao.avaliadas),
                      }
                    : {})}
                />
                {/* Depois do veredito: o porquê (motivos e comentário), no fluxo da página, logo abaixo das escolhas. */}
                {rascunho.veredito ? (
                  <section
                    id={`${id}-porque`}
                    aria-labelledby={`${id}-porque-titulo`}
                    className={cn(
                      "mt-4 rounded-2xl border bg-white px-5 py-4 shadow-sm motion-safe:animate-fade-in sm:px-8",
                      avisando && pendencias.includes("porque") ? "border-error" : "border-border-strong/60",
                    )}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                      <h3 id={`${id}-porque-titulo`} className="font-display text-body font-bold text-foreground">
                        {rascunho.veredito === "enviaria" ? "Por que enviaria?" : "Por que não enviaria?"}
                      </h3>
                      <p className="text-xs text-foreground-subtle">
                        marque quantos quiser<span className="hidden lg:inline">, ou use os números</span>
                      </p>
                    </div>
                    <div
                      role="group"
                      aria-label="Motivos, marque quantos quiser"
                      className="mt-3 flex flex-wrap gap-1.5 sm:gap-2"
                    >
                      {motivos.map((m, i) => {
                        const marcado = rascunho.motivos.includes(m.id);
                        return (
                          <button
                            key={m.id}
                            type="button"
                            aria-pressed={marcado}
                            data-enter-segue
                            onClick={() => despachar({ tipo: "motivo", id: m.id })}
                            className={cn(
                              "inline-flex min-h-10 items-center gap-1 rounded-full border px-3 text-small font-semibold sm:gap-1.5",
                              FOCO,
                              marcado
                                ? "border-foreground bg-foreground text-background"
                                : "border-border-strong bg-white text-foreground hover:bg-surface-hover",
                            )}
                          >
                            {marcado ? <Icone nome="visto" className="size-3.5" /> : null}
                            {m.rotulo}
                            <Tecla>{i + 1}</Tecla>
                          </button>
                        );
                      })}
                    </div>
                    <label htmlFor={`${id}-comentario`} className={cn(ROTULO, "mt-4 block")}>
                      Comentário <span className="font-normal tracking-normal normal-case">(opcional)</span>
                    </label>
                    <textarea
                      id={`${id}-comentario`}
                      ref={comentarioRef}
                      rows={2}
                      maxLength={2000}
                      value={rascunho.comentario}
                      placeholder="O que pesou? Ex.: a ideia é boa, mas a abertura soa como anúncio."
                      onChange={(e) => despachar({ tipo: "comentario", texto: e.target.value })}
                      onBlur={() => despachar({ tipo: "guardar" })}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey) {
                          e.preventDefault();
                          proxima();
                        }
                      }}
                      className={cn(
                        "mt-1 block [field-sizing:content] max-h-48 min-h-16 w-full resize-y rounded-xl border border-border-strong bg-white px-3 py-2.5 text-small leading-relaxed text-foreground placeholder:text-foreground-subtle",
                        FOCO,
                      )}
                    />
                    <p className="mt-1 text-xs text-foreground-subtle">
                      Grava sozinho enquanto você escreve. Enter segue para a próxima; Shift com Enter quebra a linha.
                    </p>
                  </section>
                ) : null}
              </>
            )}

            {/* Toques seguintes: veredito rápido, só depois do veredito do primeiro e-mail. */}
            {rascunho.veredito && !fluxo.editando && (atual.demaisToques.length > 0 || atual.linkedin) ? (
              <ToquesSeguintes
                key={`${atual.id}-seguintes`}
                idBase={id}
                toques={atual.demaisToques}
                {...(atual.linkedin ? { linkedin: atual.linkedin } : {})}
                vereditos={rascunho.toques}
                versoes={rascunho.versoesDosToques}
                comRascunho={Object.fromEntries(Object.keys(corposGuardados).map((t) => [t, true]))}
                aoDecidir={(toque, veredito) => despachar({ tipo: "vereditoToque", toque, veredito })}
                aoReescrever={(toque) => despachar({ tipo: "abrirEditor", toque })}
                aoRemoverVersao={(toque) => {
                  if (despachar({ tipo: "removerVersaoDoToque", toque })) {
                    memoriaLocal.guardarReescritaDoToque(chave, atual.id, toque, null);
                    setAviso(`Sua versão do ${toque.toUpperCase()} foi removida. O original segue valendo.`);
                  }
                }}
              />
            ) : null}

            {fluxo.editando ? null : (
              <>
                {/* Temporada: o presente do paraquedas pousa aqui no celular, no fluxo, longe dos botões. */}
                {temporadaAtiva ? <div data-paraquedas-fluxo="" className="mt-4 empty:hidden lg:hidden" /> : null}
                {/* Temporada: progresso, doação (se o tema tiver) e álbum, depois da tarefa. */}
                {temporadaAtiva ? (
                  <CantinhoDaTemporada
                    temporada={temporada}
                    avaliadas={doacao.avaliadas}
                    total={total}
                    kg={kg}
                    {...(loteDaTemporada ? { lote: loteDaTemporada } : {})}
                  />
                ) : null}
                {/* Etapa 5 do Aquário: selecione uma frase da carta e ensine ao NIX (boa, ruim ou regra). */}
                <EnsinarDaSelecao
                  key={`${atual.id}-ensinar`}
                  agente="verbo"
                  porInicial={avaliador}
                  origem={{ tipo: "carta", letterId: atual.id, toque: "t1" }}
                  isDemo={isDemo}
                  rotulo="Ensinar uma frase desta carta ao NIX (selecione e clique)"
                />
              </>
            )}

            {/* Doca de decisão: fixa embaixo no celular, presa ao pé da tela no desktop. Só o essencial. */}
            {fluxo.editando ? null : (
              <div
                ref={docaRef}
                data-doca=""
                data-tour="veredito"
                className="fixed inset-x-0 bottom-0 z-20 border-t border-border-strong/60 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_-16px_rgb(11_11_12/0.25)] lg:sticky lg:inset-x-auto lg:bottom-4 lg:z-10 lg:mt-4 lg:rounded-2xl lg:border lg:border-border-strong/60 lg:p-3 lg:shadow-lg"
              >
                {/* Temporada no estreito: o mundo, compacto e sempre à vista, e a faixa da reação, acima dos botões. */}
                {mundoNaTela ? <FaixaDoMundo temporada={temporada} fechadas={fechadas} total={total} compacta /> : null}
                {temporadaAtiva ? <div data-faixa-temporada="" /> : null}
                {rascunho.veredito === null ? (
                  <div>
                    {atual.assuntosAlternativos?.length === 3 ? (
                      <p
                        className={cn(
                          "mb-2 text-center text-xs text-foreground-muted",
                          // No celular, só nas primeiras cartas: depois a barra volta a ser só os dois botões.
                          jaAvaliadas >= 2 && "hidden lg:block",
                        )}
                      >
                        <span className="font-semibold text-foreground">Critério do guia:</span> enviaria se a ideia é
                        desta empresa, soa como gente e o convite é leve.
                      </p>
                    ) : null}
                    <div className="grid grid-cols-2 gap-3">
                      <button
                        type="button"
                        data-veredito="nao_enviaria"
                        onClick={() => decidir("nao_enviaria")}
                        className={cn(
                          "inline-flex min-h-13 items-center justify-center gap-2 rounded-2xl bg-foreground px-3 font-display text-body font-bold text-background transition-transform duration-(--duration-fast) hover:opacity-90 active:scale-[0.98] motion-reduce:transition-none",
                          FOCO,
                        )}
                      >
                        <Icone nome="x" />
                        Não enviaria
                        <Tecla className="ml-1">←</Tecla>
                      </button>
                      <button
                        type="button"
                        data-veredito="enviaria"
                        onClick={() => decidir("enviaria")}
                        className={cn(
                          "inline-flex min-h-13 items-center justify-center gap-2 rounded-2xl bg-brand px-3 font-display text-body font-bold text-brand-ink transition-transform duration-(--duration-fast) hover:bg-brand-hover active:scale-[0.98] motion-reduce:transition-none",
                          FOCO,
                        )}
                      >
                        <Icone nome="enviar" />
                        Enviaria
                        <Tecla className="ml-1">→</Tecla>
                      </button>
                    </div>
                    {jaAvaliadas === 0 && posicao === 1 ? (
                      <p className="mt-2 text-center text-xs text-foreground-muted lg:hidden">
                        Toque num botão ou arraste a carta para o lado.
                      </p>
                    ) : null}
                  </div>
                ) : (
                  <div className="flex flex-col gap-2">
                    <div className="flex items-center gap-2">
                      <div
                        role="group"
                        aria-label="Veredito"
                        data-veredito-principal=""
                        className="grid min-w-0 flex-1 grid-cols-2 gap-2"
                      >
                        {(["nao_enviaria", "enviaria"] as const).map((v) => {
                          const ativo = rascunho.veredito === v;
                          return (
                            <button
                              key={v}
                              type="button"
                              aria-pressed={ativo}
                              data-enter-segue
                              data-veredito={v}
                              onClick={() => decidir(v)}
                              className={cn(
                                "inline-flex min-h-11 items-center justify-center gap-1.5 rounded-full border px-2 text-xs font-semibold whitespace-nowrap sm:text-small",
                                FOCO,
                                ativo
                                  ? v === "enviaria"
                                    ? "border-brand-strong bg-brand-soft-strong text-foreground"
                                    : "border-error bg-error-soft text-error"
                                  : "border-border-strong text-foreground-muted hover:bg-surface-hover hover:text-foreground",
                              )}
                            >
                              <Icone nome={v === "enviaria" ? "enviar" : "x"} className="hidden size-4 sm:block" />
                              {VEREDITO[v].rotulo}
                            </button>
                          );
                        })}
                      </div>
                      <button
                        ref={proximaRef}
                        type="button"
                        onClick={proxima}
                        className={cn(
                          "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-foreground px-4 font-display text-body font-bold text-background hover:opacity-90 active:scale-[0.98] sm:px-6",
                          FOCO,
                        )}
                      >
                        {avisando ? "Seguir assim" : fluxo.fila.length > 1 ? "Próxima" : "Concluir"}
                        <Icone nome="seta" />
                        <Tecla>Enter</Tecla>
                      </button>
                    </div>
                    {pendencias.length > 0 ? (
                      <p
                        className={cn(
                          "rounded-lg px-3 py-1.5 text-xs",
                          avisando ? "bg-warning-soft font-semibold text-foreground" : "text-foreground-muted",
                        )}
                      >
                        {avisando ? "Antes de seguir: " : "Para a nota ensinar mais: "}
                        {pendencias.map((pd, i) => (
                          <span key={pd}>
                            {i > 0 ? " e " : ""}
                            <a
                              href={pd === "assunto" ? `#${id}-assunto-alvo` : `#${id}-porque`}
                              onClick={(e) => {
                                e.preventDefault();
                                const alvo = document.getElementById(
                                  pd === "assunto" ? `${id}-assunto-alvo` : `${id}-porque`,
                                );
                                alvo?.scrollIntoView({ block: "center", behavior: reduzido ? "auto" : "smooth" });
                                if (pd === "porque") comentarioRef.current?.focus({ preventScroll: true });
                              }}
                              className={cn("rounded-sm underline underline-offset-2", FOCO)}
                            >
                              {pd === "assunto" ? "escolha o assunto que você abriria" : "diga por que não enviaria"}
                            </a>
                          </span>
                        ))}
                        .{avisando ? " Ou siga assim mesmo." : ""}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            )}
          </main>

          <aside aria-label="Sobre esta carta" className="flex min-w-0 flex-col gap-3">
            {fluxo.editando ? (
              <div className="hidden rounded-xl border border-border bg-surface px-4 py-3 lg:sticky lg:top-4 lg:block lg:max-h-[calc(100vh-2rem)] lg:overflow-y-auto">
                <OriginalParaComparar
                  original={
                    toqueEditando && toqueOriginal
                      ? { assunto: toqueOriginal.assunto, corpo: toqueOriginal.corpo }
                      : { assunto: atual.assunto, corpo: atual.corpo }
                  }
                />
              </div>
            ) : rascunho.versao ? (
              <div data-tour="reescrever" className="rounded-xl border border-foreground/25 bg-surface px-4 py-3">
                {/* Só diz "salva" quando está no store: sem veredito, a nota (e a versão com ela) ainda não foi gravada. */}
                <p className="text-small font-semibold text-foreground">
                  {rascunho.veredito ? "Sua versão está salva" : "Sua versão está pronta"}
                </p>
                {rascunho.veredito ? null : (
                  <p role="status" className="mt-0.5 text-xs font-semibold text-foreground">
                    Escolha o veredito desta carta para salvar.
                  </p>
                )}
                <p className="mt-0.5 text-xs text-foreground-muted tabular-nums">
                  {versaoPalavras} palavras, contra {contarPalavras(atual.corpo)} do original.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => despachar({ tipo: "abrirEditor" })} className={BOTAO_QUIETO}>
                    <Icone nome="lapis" className="size-4" />
                    {reescritaGuardada ? "Continuar editando" : "Editar"}
                    <Tecla>E</Tecla>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      despachar({ tipo: "removerVersao" });
                      // "Remover" tira a versão de todo lugar: do rascunho e da cópia guardada no navegador.
                      memoriaLocal.guardarVersaoPronta(chave, atual.id, null);
                      guardarReescrita(null);
                    }}
                    className={BOTAO_QUIETO}
                  >
                    Remover
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                data-tour="reescrever"
                onClick={() => despachar({ tipo: "abrirEditor" })}
                className={cn(
                  "inline-flex min-h-12 flex-col items-center justify-center rounded-2xl border-2 border-foreground bg-white px-4 py-1.5 font-display text-body font-bold text-foreground hover:bg-surface-hover",
                  FOCO,
                )}
              >
                <span className="inline-flex items-center gap-2">
                  <Icone nome="lapis" />
                  {reescritaGuardada ? "Continuar meu rascunho" : "Eu escreveria assim"}
                  <Tecla>E</Tecla>
                </span>
                {reescritaGuardada ? (
                  <span className="font-sans text-xs font-normal text-foreground-muted">
                    há um rascunho seu não salvo
                  </span>
                ) : null}
              </button>
            )}

            {fluxo.editando ? null : (
              <section
                data-tour="porque"
                aria-labelledby={`${id}-porque-carta`}
                className="rounded-xl border border-border bg-surface px-4 py-3"
              >
                <h2 id={`${id}-porque-carta`} className="text-small font-semibold text-foreground">
                  Por que esta carta
                </h2>
                <dl className="mt-2 flex flex-col gap-2 text-small">
                  <div>
                    <dt className={ROTULO}>Para</dt>
                    <dd className="mt-0.5 text-foreground">
                      {atual.foraDaBase ? (
                        "O contato saiu da base: sem nome nem fatos para mostrar."
                      ) : (
                        <>
                          <span className="font-semibold">{atual.primeiroNome}</span>
                          {atual.cargo ? `, ${atual.cargo}` : ""}
                          {atual.empresa ? ` · ${atual.empresa}` : ""}
                        </>
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className={ROTULO}>Gatilho</dt>
                    <dd className="mt-0.5 leading-snug text-foreground">{atual.motivo}</dd>
                  </div>
                  {ideiaDaCarta ? (
                    <div>
                      <dt className={ROTULO}>A ideia da carta</dt>
                      <dd className="mt-0.5 leading-snug text-foreground">{ideiaDaCarta}</dd>
                    </div>
                  ) : null}
                </dl>
                <details
                  open={porQueAberto}
                  onToggle={(e) => setPorQueAberto(e.currentTarget.open)}
                  className="mt-2 border-t border-border pt-2"
                >
                  <summary className={cn("cursor-pointer rounded-sm text-xs font-semibold text-foreground", FOCO)}>
                    Fatos do dossiê ({atual.fatos.length}) <Tecla className="ml-1">I</Tecla>
                  </summary>
                  {atual.fatos.length === 0 ? (
                    <p className="mt-2 text-xs text-foreground-muted">A carta não cita nenhum fato do dossiê.</p>
                  ) : (
                    <ul className="mt-2 flex flex-col gap-1.5 text-xs text-foreground">
                      {atual.fatos.map((f, i) => (
                        <li key={i} className="border-l-2 border-border-strong pl-2.5">
                          {f}
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
              </section>
            )}

            {!fluxo.editando && !rascunho.veredito && (atual.demaisToques.length > 0 || atual.linkedin) ? (
              <details
                key={`${atual.id}-toques`}
                data-tour="toques"
                className="rounded-xl border border-border bg-surface px-4 py-3"
              >
                <summary className={cn("cursor-pointer rounded-sm text-small font-semibold text-foreground", FOCO)}>
                  {atual.demaisToques.length > 0
                    ? `Mais ${atual.demaisToques.length} ${atual.demaisToques.length === 1 ? "toque" : "toques"} na sequência`
                    : "A mensagem do LinkedIn"}
                </summary>
                <p className="mt-2 text-xs text-foreground-muted">
                  Comece pelo primeiro e-mail. Depois do veredito dele, cada toque seguinte ganha um veredito rápido e o
                  seu Eu escreveria assim. Eles só saem se o lead não responder.
                </p>
                {atual.demaisToques.map((t) => (
                  <div key={t.id} className="mt-3 border-t border-border pt-3">
                    <p className={ROTULO}>
                      {t.id.toUpperCase()} · {t.offsetDays} {t.offsetDays === 1 ? "dia útil" : "dias úteis"} depois
                    </p>
                    <p className="mt-1 text-small font-semibold text-foreground">{t.assunto}</p>
                    <p className="mt-1 max-w-[64ch] text-small whitespace-pre-wrap text-foreground">{t.corpo}</p>
                  </div>
                ))}
                {atual.linkedin ? (
                  <div className="mt-3 border-t border-border pt-3">
                    <p className={ROTULO}>LinkedIn · depois do primeiro e-mail</p>
                    <p className="mt-1 max-w-[64ch] text-small whitespace-pre-wrap text-foreground">{atual.linkedin}</p>
                  </div>
                ) : null}
              </details>
            ) : null}

            {/* Atributos só depois do veredito: antes, enviesariam a nota. */}
            {rascunho.veredito && !fluxo.editando ? (
              <div className="rounded-xl border border-dashed border-border-strong px-4 py-3 motion-safe:animate-fade-in">
                <p className={ROTULO}>Escrita com</p>
                {atual.atributos && Object.keys(atual.atributos).length > 0 ? (
                  <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-foreground-muted">
                    {Object.entries(atual.atributos).map(([k, v]) => (
                      <li key={k}>
                        {rotuloAtributo(k).toLowerCase()}:{" "}
                        <span className="font-semibold text-foreground">{rotuloValor(k, v)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-1 text-xs text-foreground-muted">
                    Esta carta não traz atributos. Estratégia:{" "}
                    <span className="font-semibold text-foreground">{atual.estrategia}</span>.
                  </p>
                )}
                {atual.notaFinal !== undefined ? (
                  <p className="mt-1.5 text-xs text-foreground-muted">
                    Revisor de código: nota{" "}
                    <span className="font-semibold text-foreground tabular-nums">
                      {atual.notaFinal.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                    </span>
                    , {atual.status === "reprovada" ? "reprovou" : "deixou passar"}.
                  </p>
                ) : null}
              </div>
            ) : null}

            {fluxo.editando ? null : (
              <p className="hidden text-xs leading-relaxed text-foreground-subtle lg:block">
                Teclado: seta esquerda ou J, não enviaria. Seta direita ou K, enviaria. Números marcam os motivos, C vai
                ao comentário, E abre a reescrita, I mostra os fatos, Enter segue. Os atalhos não agem enquanto você
                digita.
              </p>
            )}
            {/* Temporada (fase 2): no desktop o paraquedas pousa no pé da coluna, depois do que ajuda a julgar. */}
            {temporadaAtiva ? <div data-paraquedas-lateral="" className="empty:hidden" /> : null}
            {/* Temporada: o mundo, preso ao pé da coluna de apoio (sempre à vista, sem tirar espaço da carta). */}
            {mundoNaTela ? <FaixaDoMundo temporada={temporada} fechadas={fechadas} total={total} /> : null}
          </aside>
        </div>
      )}
    </div>
  );
}
