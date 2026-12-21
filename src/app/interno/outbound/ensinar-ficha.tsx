"use client";

import Link from "next/link";
import { useEffect, useId, useState, useTransition } from "react";
import { useToast } from "@/components/ui/Toast";
import type { AgenteEnsinavel, OrigemDoEnsinamento, TipoDeEnsinamento } from "@/lib/outbound/ensinar-core";
import { desativarEnsinamentoComEstado, ensinarComEstado } from "./ensinar-actions";
import type { FichaDoAgente } from "./ficha-dados";
import { criarDemandaDaConversaComEstado } from "./stateful-actions";
import { semDerrubar } from "./acao-segura";

/**
 * ENSINAR (docs/AQUARIO-INTERATIVO.md, etapa 5): frases boas, ruins e regras
 * ("nunca diga X") ensinadas ao NIX e à MIRA, pelo mesmo avaliador da
 * calibragem. Entram nos prompts e na fila (só as ativas, mais recentes
 * primeiro); a regra vira aviso leve no revisor. Desfazer = desativar.
 * Também aqui: "Onde eu discordo" (MIRA x Luigi e Alicia).
 */

const ROTULO_TIPO: Record<TipoDeEnsinamento, string> = { boa: "Boa", ruim: "Ruim", regra: "Regra" };
const COR_TIPO: Record<TipoDeEnsinamento, string> = {
  boa: "bg-[rgb(70_235_126/0.16)] text-brand-strong",
  ruim: "bg-[rgb(255_106_77/0.12)] text-[#c2412b]",
  regra: "bg-[rgb(11_11_12/0.06)] text-foreground-muted",
};
const rotulo = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const nomeDo = (agente: AgenteEnsinavel) => (agente === "verbo" ? "NIX" : "MIRA");
const aoAgente = (agente: AgenteEnsinavel) => (agente === "verbo" ? "ao NIX" : "à MIRA");

function Segmento<T extends string>({
  opcoes,
  valor,
  aoMudar,
  rotuloDe,
  nome,
}: {
  opcoes: readonly T[];
  valor: T;
  aoMudar: (v: T) => void;
  rotuloDe: (v: T) => string;
  nome: string;
}) {
  return (
    <span className="inline-flex rounded-full bg-[rgb(11_11_12/0.04)] p-0.5" role="radiogroup" aria-label={nome}>
      {opcoes.map((op) => (
        <button
          key={op}
          type="button"
          role="radio"
          aria-checked={valor === op}
          onClick={() => aoMudar(op)}
          className={`rounded-full px-2 py-0.5 text-[0.62rem] font-semibold focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none ${
            valor === op ? "bg-white text-foreground shadow-sm" : "text-foreground-subtle"
          }`}
        >
          {rotuloDe(op)}
        </button>
      ))}
    </span>
  );
}

/**
 * Formulário curto de ensinar (ficha, chat e Calibrador). Confirmação leve: o
 * primeiro clique arma, o segundo grava.
 */
export function EnsinarRapido({
  agente,
  avaliadores = ["luigi", "alicia"],
  porInicial = "luigi",
  textoInicial = "",
  tipoInicial = "ruim",
  origem = { tipo: "digitado" },
  isDemo,
  aoTerminar,
  compacto = false,
}: {
  agente: AgenteEnsinavel;
  avaliadores?: readonly string[];
  porInicial?: string;
  textoInicial?: string;
  tipoInicial?: TipoDeEnsinamento;
  origem?: OrigemDoEnsinamento;
  isDemo: boolean;
  aoTerminar?: () => void;
  compacto?: boolean;
}) {
  const [texto, setTexto] = useState(textoInicial);
  const [tipo, setTipo] = useState<TipoDeEnsinamento>(tipoInicial);
  const [motivo, setMotivo] = useState("");
  const [por, setPor] = useState(porInicial);
  const [armado, setArmado] = useState(false);
  const [gravando, iniciar] = useTransition();
  const { toast } = useToast();
  const id = useId();
  useEffect(() => {
    if (!armado) return;
    const t = window.setTimeout(() => setArmado(false), 5000);
    return () => window.clearTimeout(t);
  }, [armado]);

  const salvar = () => {
    if (!armado) {
      setArmado(true);
      return;
    }
    setArmado(false);
    const fd = new FormData();
    fd.set("agente", agente);
    fd.set("tipo", tipo);
    fd.set("texto", texto);
    if (motivo.trim()) fd.set("motivo", motivo);
    fd.set("por", por);
    fd.set("origem", origem.tipo);
    if (origem.tipo === "carta") {
      fd.set("letterId", origem.letterId);
      if (origem.toque) fd.set("toque", origem.toque);
    }
    if (origem.tipo === "resposta") fd.set("inboxId", origem.inboxId);
    if (isDemo) fd.set("demo", "1");
    iniciar(async () => {
      const r = await semDerrubar(() => ensinarComEstado(fd));
      if (r.error) {
        toast({ variant: "error", title: "Não foi ensinado", description: r.error });
        return;
      }
      toast({ variant: r.duplicado ? "info" : "success", title: r.ok ?? "Ensinado." });
      setTexto("");
      setMotivo("");
      aoTerminar?.();
    });
  };

  return (
    <div className={`flex flex-col gap-2 ${compacto ? "" : "rounded-2xl bg-[rgb(11_11_12/0.03)] p-3"}`}>
      <label htmlFor={`${id}-texto`} className="sr-only">
        Frase para ensinar {aoAgente(agente)}
      </label>
      <textarea
        id={`${id}-texto`}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        maxLength={300}
        rows={2}
        placeholder={tipo === "regra" ? 'ex.: nunca diga "numa tela só"' : "cole ou digite a frase"}
        className="w-full resize-y rounded-lg border border-border bg-white/90 px-2.5 py-1.5 text-xs text-foreground placeholder:text-foreground-subtle/80 focus:border-brand-strong focus:ring-3 focus:ring-brand-strong/20 focus:outline-none"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Segmento
          nome="Tipo"
          opcoes={["boa", "ruim", "regra"] as const}
          valor={tipo}
          aoMudar={setTipo}
          rotuloDe={(v) => ROTULO_TIPO[v]}
        />
        <Segmento nome="Quem ensina" opcoes={avaliadores} valor={por} aoMudar={setPor} rotuloDe={rotulo} />
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor={`${id}-motivo`} className="sr-only">
          Motivo (opcional)
        </label>
        <input
          id={`${id}-motivo`}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          maxLength={160}
          placeholder="motivo curto (opcional)"
          className="min-w-0 flex-1 rounded-lg border border-border bg-white/90 px-2.5 py-1 text-xs text-foreground placeholder:text-foreground-subtle/80 focus:border-brand-strong focus:outline-none"
        />
        <button
          type="button"
          disabled={gravando || texto.trim().length < 3}
          onClick={salvar}
          className={`shrink-0 rounded-full px-3 py-1 text-[0.66rem] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none disabled:opacity-40 ${
            armado ? "bg-error text-white" : "bg-foreground text-background hover:bg-foreground/85"
          }`}
        >
          {gravando ? "Ensinando…" : armado ? "Confirmar" : `Ensinar ${aoAgente(agente)}`}
        </button>
      </div>
    </div>
  );
}

/**
 * "Ensinar isto": um link discreto que abre o formulário curto já com a frase
 * selecionada na tela (ou com `textoSugerido`). Usado no Calibrador de carta
 * única e no chat do NIX e da MIRA.
 */
export function EnsinarDaSelecao({
  agente,
  porInicial,
  origem,
  isDemo,
  rotulo,
  textoSugerido = "",
  avaliadores,
}: {
  agente: AgenteEnsinavel;
  porInicial?: string;
  origem: OrigemDoEnsinamento;
  isDemo: boolean;
  rotulo: string;
  textoSugerido?: string;
  avaliadores?: readonly string[];
}) {
  const [aberto, setAberto] = useState<string | null>(null);
  const [cortado, setCortado] = useState(false);
  return (
    <div className="mt-1.5">
      {aberto === null ? (
        <button
          type="button"
          onClick={() => {
            const selecao = typeof window !== "undefined" ? (window.getSelection()?.toString() ?? "").trim() : "";
            const inteiro = selecao || textoSugerido;
            // O ensinamento cabe em 300 caracteres: quando a seleção passa disso, ela é cortada E a tela avisa.
            setCortado(inteiro.length > 300);
            setAberto(inteiro.slice(0, 300));
          }}
          className="text-[0.64rem] font-semibold text-foreground-muted hover:text-brand-strong hover:underline focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
        >
          {rotulo}
        </button>
      ) : (
        <div className="max-w-xl">
          {cortado ? (
            <p role="status" className="mb-1 text-[0.7rem] font-semibold text-warning">
              A seleção passou de 300 caracteres e foi cortada. Confira o fim da frase antes de ensinar.
            </p>
          ) : null}
          <EnsinarRapido
            key={aberto}
            agente={agente}
            porInicial={porInicial}
            avaliadores={avaliadores ?? [...new Set(["luigi", "alicia", ...(porInicial ? [porInicial] : [])])]}
            textoInicial={aberto}
            origem={origem}
            isDemo={isDemo}
            aoTerminar={() => setAberto(null)}
          />
          <button
            type="button"
            onClick={() => setAberto(null)}
            className="mt-1 text-[0.62rem] font-semibold text-foreground-subtle hover:text-foreground"
          >
            fechar
          </button>
        </div>
      )}
    </div>
  );
}

function Desativar({ id, isDemo }: { id: string; isDemo: boolean }) {
  const [gravando, iniciar] = useTransition();
  const { toast } = useToast();
  return (
    <button
      type="button"
      disabled={gravando}
      onClick={() => {
        const fd = new FormData();
        fd.set("id", id);
        if (isDemo) fd.set("demo", "1");
        iniciar(async () => {
          const r = await semDerrubar(() => desativarEnsinamentoComEstado(fd));
          toast(r.error ? { variant: "error", title: r.error } : { variant: "success", title: r.ok ?? "Desativado." });
        });
      }}
      className="shrink-0 text-[0.6rem] font-semibold text-foreground-muted hover:text-foreground hover:underline disabled:opacity-40"
    >
      desativar
    </button>
  );
}

const dataCurta = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });

/** A seção "Ensinar" da ficha do NIX e da MIRA (recolhida por padrão). */
export function EnsinarDaFicha({ ficha, isDemo }: { ficha: FichaDoAgente; isDemo: boolean }) {
  const e = ficha.ensinar;
  if (!e) return null;
  const ativos = e.itens.filter((x) => x.ativo).length;
  return (
    <section className="border-t border-[rgb(11_11_12/0.06)] px-6 py-5">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3 marker:hidden">
          <span className="text-[0.6rem] font-bold tracking-[0.2em] text-foreground-subtle uppercase">
            Ensinar
            {e.novos > 0 ? (
              <span className="ml-1.5 tracking-normal text-brand-strong normal-case">
                {e.novos} {e.novos === 1 ? "exemplo novo" : "exemplos novos"} desde o último lote
              </span>
            ) : null}
          </span>
          <svg
            viewBox="0 0 16 16"
            className="size-3 text-foreground-subtle transition-transform group-open:rotate-180"
            aria-hidden
            focusable="false"
          >
            <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </summary>
        <div className="mt-3 flex flex-col gap-3">
          <EnsinarRapido agente={e.agente} avaliadores={e.avaliadores} isDemo={isDemo} />
          {e.doCalibrador && e.doCalibrador.boas + e.doCalibrador.ruins > 0 ? (
            <p className="text-[0.62rem] leading-snug text-foreground-subtle">
              Do Calibrador: {e.doCalibrador.boas} frases boas e {e.doCalibrador.ruins} ruins já marcadas nos pares
              (contam na calibragem; para virar exemplo do prompt, use “ensinar ao NIX” no próprio par).
            </p>
          ) : null}
          {e.itens.length > 0 ? (
            <ol className="flex flex-col divide-y divide-[rgb(11_11_12/0.05)]">
              {e.itens.map((x) => (
                <li key={x.id} className={`flex items-start gap-2 py-1.5 ${x.ativo ? "" : "opacity-45"}`}>
                  <span
                    className={`mt-px shrink-0 rounded-full px-1.5 py-px text-[0.56rem] font-bold ${COR_TIPO[x.tipo]}`}
                  >
                    {ROTULO_TIPO[x.tipo]}
                  </span>
                  <span className="min-w-0 flex-1 text-[0.7rem] leading-snug text-foreground">
                    “{x.texto}”
                    <span className="block text-[0.6rem] text-foreground-subtle">
                      {rotulo(x.por)} · {dataCurta.format(new Date(x.em))}
                      {x.motivo ? ` · ${x.motivo}` : ""}
                      {x.ativo ? "" : " · desativado"}
                    </span>
                  </span>
                  {x.ativo ? <Desativar id={x.id} isDemo={isDemo} /> : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[0.66rem] text-foreground-subtle">
              Nada ensinado {aoAgente(e.agente)} ainda. O que você ensinar entra no próximo lote ({nomeDo(e.agente)}).
            </p>
          )}
          <p className="text-[0.6rem] leading-snug text-foreground-subtle">
            {ativos} {ativos === 1 ? "ativo" : "ativos"} entre os mais recentes. Provisório até a calibragem final: a
            calibragem continua sendo a fonte; isto só a alimenta.
          </p>
        </div>
      </details>
    </section>
  );
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
const nota = (n: number) => n.toFixed(1).replace(".", ",");

/** "Onde eu discordo": a nota da MIRA frente ao veredito de quem calibra. */
export function DiscordanciaDaMira({ ficha, isDemo }: { ficha: FichaDoAgente; isDemo: boolean }) {
  const d = ficha.discordancia;
  const [criando, iniciar] = useTransition();
  const [criada, setCriada] = useState(false);
  const { toast } = useToast();
  if (!d) return null;
  const link = (lote: string, avaliador: string) =>
    `/interno/outbound/calibrar?${new URLSearchParams({ lote, ...(avaliador !== "luigi" ? { avaliador } : {}), ...(isDemo ? { demo: "1" } : {}) })}`;
  return (
    <section className="border-t border-[rgb(11_11_12/0.06)] px-6 py-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="text-[0.6rem] font-bold tracking-[0.2em] text-foreground-subtle uppercase">Onde eu discordo</h3>
        {d.taxa !== undefined ? (
          <span className="text-[0.62rem] text-foreground-subtle tabular-nums">
            concordo em {pct(d.taxa)} de {d.n}
          </span>
        ) : null}
      </div>
      {d.n === 0 ? (
        <div className="mt-3 rounded-2xl bg-[rgb(11_11_12/0.03)] px-4 py-3">
          <p className="text-[0.72rem] leading-relaxed text-foreground-muted">
            Ainda não li nenhuma carta que o Luigi ou a Alicia avaliaram. A comparação aparece quando eu der nota a um
            lote da calibragem.
          </p>
          {d.loteSugerido && !criada ? (
            <button
              type="button"
              disabled={criando}
              onClick={() => {
                const fd = new FormData();
                fd.set("titulo", `Dar nota ao lote: ${d.loteSugerido}`);
                fd.set("cadeira", "mira");
                fd.set("origem", "mira");
                fd.set("ref", `lote:${d.loteSugerido}`);
                if (isDemo) fd.set("demo", "1");
                iniciar(async () => {
                  const r = await semDerrubar(() => criarDemandaDaConversaComEstado(fd));
                  if (r.error) toast({ variant: "error", title: "A demanda não foi criada", description: r.error });
                  else {
                    setCriada(true);
                    toast({ variant: "success", title: r.ok ?? "Demanda criada." });
                  }
                });
              }}
              className="mt-2 rounded-full bg-foreground px-3 py-1 text-[0.66rem] font-semibold text-background hover:bg-foreground/85 disabled:opacity-50"
            >
              Criar demanda: MIRA dar nota ao lote {d.loteSugerido}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="mt-3 flex flex-col gap-2">
          <dl
            className={`grid gap-px overflow-hidden rounded-2xl bg-[rgb(11_11_12/0.06)] ${Object.keys(d.porAvaliador).length > 1 ? "grid-cols-2" : "grid-cols-1"}`}
          >
            {Object.entries(d.porAvaliador).map(([quem, p]) => (
              <div key={quem} className="bg-white/90 px-3.5 py-2.5">
                <dt className="text-[0.64rem] font-semibold text-foreground-muted">com {rotulo(quem)}</dt>
                <dd className="mt-0.5 font-display text-lg leading-tight font-bold text-foreground tabular-nums">
                  {pct(p.concordam / p.n)}
                </dd>
                <dd className="text-[0.6rem] text-foreground-subtle">{p.n} cartas</dd>
              </div>
            ))}
          </dl>
          {d.maiores.length > 0 ? (
            <ol className="flex flex-col gap-1">
              {d.maiores.map((m) => (
                <li key={`${m.letterId}-${m.avaliador}`}>
                  <Link
                    href={link(m.lote, m.avaliador)}
                    className="-mx-1.5 flex items-baseline gap-2 rounded-lg px-1.5 py-1 text-[0.7rem] hover:bg-[rgb(11_11_12/0.04)]"
                  >
                    <span className="shrink-0 font-semibold text-foreground tabular-nums">eu {nota(m.notaMira)}</span>
                    <span className="min-w-0 flex-1 truncate text-foreground-muted">
                      {rotulo(m.avaliador)} {m.avaliacao === "aprovou" ? "aprovou" : "rejeitou"} · {m.lote}
                    </span>
                    <span className="shrink-0 text-[0.6rem] font-semibold text-brand-strong">abrir</span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[0.66rem] text-foreground-subtle">Nenhuma discordância: concordo em tudo até aqui.</p>
          )}
          <p className="text-[0.6rem] text-foreground-subtle">
            Eu aprovo com nota {nota(d.corte)} ou mais; quem calibra aprova com “enviaria” ou escolhendo a carta no par.
          </p>
        </div>
      )}
    </section>
  );
}
