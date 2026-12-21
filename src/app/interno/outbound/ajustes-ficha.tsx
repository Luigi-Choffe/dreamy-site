"use client";

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import {
  CASOS_CITAVEIS,
  descreverValor,
  FORMAS_DE_PEDIDO,
  hhmm,
  ITENS_RUBRICA,
  ROTULO_DO_CAMPO,
  TONS,
  type AgenteAjustavel,
  type EntradaDoHistorico,
} from "@/lib/outbound/ajustes-core";
import { RUBRICA_CRITICA } from "@/lib/outbound/types";
import { previaAjusteAction, salvarAjusteComEstado } from "./ajustes-actions";
import type { FichaDoAgente } from "./ficha-dados";
import { useToast } from "@/components/ui/Toast";
import { SEM_RESPOSTA_DO_SERVIDOR, semDerrubar } from "./acao-segura";

/**
 * AJUSTES na ficha viva (docs/AQUARIO-INTERATIVO.md, etapa 3): controles curtos
 * que mudam as regras REAIS da cadeira. Cada linha: rótulo, controle compacto
 * e, ao mudar, a prévia do efeito com os dados reais (calculada no servidor).
 * Salvar só aparece com mudança e pede confirmação em dois passos. Histórico
 * curto com "voltar a este valor" e "restaurar padrão". Tudo provisório até a
 * calibragem final.
 */

type Tipo =
  | { tipo: "numero"; min: number; max: number; passo: number; unidade?: string }
  | { tipo: "chips"; opcoes: readonly string[]; modo: "ligados" | "desligados" }
  | { tipo: "segmento"; opcoes: readonly string[] }
  | { tipo: "toggle" }
  | { tipo: "janela" }
  | { tipo: "dias" }
  | { tipo: "pesos" };

interface Campo {
  campo: string;
  ajuda?: string;
  controle: Tipo;
}

const CAMPOS_DA_FICHA: Record<AgenteAjustavel, Campo[]> = {
  verbo: [
    {
      campo: "t1Max",
      ajuda: "acima disso o t1 reprova",
      controle: { tipo: "numero", min: 80, max: 150, passo: 5, unidade: "palavras" },
    },
    {
      campo: "t1Aviso",
      ajuda: "acima disso o t1 leva aviso",
      controle: { tipo: "numero", min: 80, max: 150, passo: 5, unidade: "palavras" },
    },
    {
      campo: "pedidos",
      ajuda: "forma de pedido desligada reprova",
      controle: { tipo: "chips", opcoes: FORMAS_DE_PEDIDO, modo: "ligados" },
    },
    {
      campo: "casosDesligados",
      ajuda: "caso desligado citado reprova",
      controle: { tipo: "chips", opcoes: CASOS_CITAVEIS, modo: "desligados" },
    },
    { campo: "tom", ajuda: "vai para o prompt e para a fila", controle: { tipo: "segmento", opcoes: TONS } },
  ],
  mira: [
    { campo: "corte", ajuda: "abaixo dela, reescrita", controle: { tipo: "numero", min: 5, max: 9, passo: 0.5 } },
    { campo: "pesos", ajuda: "peso de cada item na média", controle: { tipo: "pesos" } },
  ],
  garimpo: [
    {
      campo: "mesesNoticia",
      ajuda: "até quando uma notícia conta como recente",
      controle: { tipo: "numero", min: 3, max: 24, passo: 1, unidade: "meses" },
    },
  ],
  trato: [
    {
      campo: "prazoHoras",
      ajuda: "para classificar uma resposta",
      controle: { tipo: "numero", min: 4, max: 168, passo: 4, unidade: "h" },
    },
    { campo: "lembrete", ajuda: "tarefa no Hoje quando o prazo estoura", controle: { tipo: "toggle" } },
  ],
  mork: [
    {
      campo: "teto",
      ajuda: "o efetivo é o menor entre este, o do .env.local e a rampa",
      controle: { tipo: "numero", min: 5, max: 80, passo: 1, unidade: "por dia" },
    },
    { campo: "manha", controle: { tipo: "janela" } },
    { campo: "tarde", controle: { tipo: "janela" } },
    { campo: "dias", controle: { tipo: "dias" } },
  ],
};

const DIAS = [
  [1, "seg"],
  [2, "ter"],
  [3, "qua"],
  [4, "qui"],
  [5, "sex"],
] as const;

const CHIP =
  "rounded-full border px-2 py-0.5 text-[0.62rem] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none";
const CHIP_ON = "border-[rgb(70_235_126/0.5)] bg-[rgb(70_235_126/0.14)] text-brand-strong";
const CHIP_OFF = "border-border bg-white/70 text-foreground-subtle line-through decoration-1";

function igual(a: unknown, b: unknown) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function Stepper({
  valor,
  min,
  max,
  passo,
  unidade,
  rotulo,
  aoMudar,
}: {
  valor: number;
  min: number;
  max: number;
  passo: number;
  unidade?: string;
  rotulo: string;
  aoMudar: (v: number) => void;
}) {
  const arred = (v: number) => Math.round(v * 100) / 100;
  const botao =
    "grid size-6 place-items-center rounded-full text-foreground-muted hover:bg-[rgb(11_11_12/0.06)] disabled:opacity-30 focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none";
  return (
    <span
      className="inline-flex items-center gap-0.5 rounded-full bg-[rgb(11_11_12/0.04)] p-0.5"
      role="group"
      aria-label={rotulo}
    >
      <button
        type="button"
        className={botao}
        aria-label={`diminuir ${rotulo}`}
        disabled={valor <= min}
        onClick={() => aoMudar(arred(Math.max(min, valor - passo)))}
      >
        −
      </button>
      <span
        className="min-w-[2.6rem] text-center text-xs font-semibold text-foreground tabular-nums"
        aria-live="polite"
      >
        {String(valor).replace(".", ",")}
        {unidade ? <span className="ml-0.5 text-[0.56rem] font-normal text-foreground-subtle">{unidade}</span> : null}
      </span>
      <button
        type="button"
        className={botao}
        aria-label={`aumentar ${rotulo}`}
        disabled={valor >= max}
        onClick={() => aoMudar(arred(Math.min(max, valor + passo)))}
      >
        +
      </button>
    </span>
  );
}

function aMinutos(hora: string): number {
  const [h, m] = hora.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function Controle({
  campo,
  valor,
  aoMudar,
  rotulo,
}: {
  campo: Campo;
  valor: unknown;
  aoMudar: (v: unknown) => void;
  rotulo: string;
}) {
  const c = campo.controle;
  if (c.tipo === "numero") {
    return (
      <Stepper
        valor={Number(valor)}
        min={c.min}
        max={c.max}
        passo={c.passo}
        unidade={c.unidade}
        rotulo={rotulo}
        aoMudar={aoMudar}
      />
    );
  }
  if (c.tipo === "chips") {
    const lista = (valor as string[]) ?? [];
    return (
      <span className="flex flex-wrap justify-end gap-1">
        {c.opcoes.map((op) => {
          const marcado = lista.includes(op);
          const ligado = c.modo === "ligados" ? marcado : !marcado;
          return (
            <button
              key={op}
              type="button"
              aria-pressed={ligado}
              onClick={() => aoMudar(marcado ? lista.filter((x) => x !== op) : [...lista, op])}
              className={`${CHIP} ${ligado ? CHIP_ON : CHIP_OFF}`}
            >
              {op}
            </button>
          );
        })}
      </span>
    );
  }
  if (c.tipo === "segmento") {
    const opcoes = ["padrão", ...c.opcoes];
    return (
      <span className="inline-flex rounded-full bg-[rgb(11_11_12/0.04)] p-0.5" role="radiogroup" aria-label={rotulo}>
        {opcoes.map((op) => {
          const atual = (valor ?? "padrão") === op;
          return (
            <button
              key={op}
              type="button"
              role="radio"
              aria-checked={atual}
              onClick={() => aoMudar(op === "padrão" ? undefined : op)}
              className={`rounded-full px-2 py-0.5 text-[0.62rem] font-semibold focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none ${
                atual ? "bg-white text-foreground shadow-sm" : "text-foreground-subtle"
              }`}
            >
              {op}
            </button>
          );
        })}
      </span>
    );
  }
  if (c.tipo === "toggle") {
    const ligado = valor === true;
    return (
      <button
        type="button"
        role="switch"
        aria-checked={ligado}
        aria-label={rotulo}
        onClick={() => aoMudar(!ligado)}
        className={`relative h-5 w-9 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none ${ligado ? "bg-[#2fae5f]" : "bg-[rgb(11_11_12/0.15)]"}`}
      >
        <span
          className={`absolute top-0.5 left-0 size-4 rounded-full bg-white shadow transition-transform ${ligado ? "translate-x-4" : "translate-x-0.5"}`}
        />
      </button>
    );
  }
  if (c.tipo === "janela") {
    const j = valor as { ligada: boolean; inicio: number; fim: number };
    const hora =
      "w-[4.6rem] rounded-md border border-border bg-white/80 px-1 py-0.5 text-[0.66rem] tabular-nums focus:border-brand-strong focus:outline-none disabled:opacity-40";
    return (
      <span className="inline-flex items-center gap-1.5">
        <input
          type="time"
          step={900}
          min="08:00"
          max="18:00"
          value={hhmm(j.inicio)}
          disabled={!j.ligada}
          aria-label={`${rotulo}: início`}
          onChange={(e) => aoMudar({ ...j, inicio: aMinutos(e.target.value) })}
          className={hora}
        />
        <span className="text-[0.6rem] text-foreground-subtle">a</span>
        <input
          type="time"
          step={900}
          min="08:00"
          max="18:00"
          value={hhmm(j.fim)}
          disabled={!j.ligada}
          aria-label={`${rotulo}: fim`}
          onChange={(e) => aoMudar({ ...j, fim: aMinutos(e.target.value) })}
          className={hora}
        />
        <button
          type="button"
          role="switch"
          aria-checked={j.ligada}
          aria-label={`${rotulo} ligada`}
          onClick={() => aoMudar({ ...j, ligada: !j.ligada })}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none ${j.ligada ? "bg-[#2fae5f]" : "bg-[rgb(11_11_12/0.15)]"}`}
        >
          <span
            className={`absolute top-0.5 left-0 size-4 rounded-full bg-white shadow transition-transform ${j.ligada ? "translate-x-4" : "translate-x-0.5"}`}
          />
        </button>
      </span>
    );
  }
  if (c.tipo === "dias") {
    const dias = (valor as number[]) ?? [];
    return (
      <span className="flex gap-1">
        {DIAS.map(([n, nome]) => {
          const ligado = dias.includes(n);
          return (
            <button
              key={n}
              type="button"
              aria-pressed={ligado}
              onClick={() => aoMudar(ligado ? dias.filter((d) => d !== n) : [...dias, n].sort())}
              className={`${CHIP} ${ligado ? CHIP_ON : CHIP_OFF}`}
            >
              {nome}
            </button>
          );
        })}
      </span>
    );
  }
  const pesos = (valor as Record<string, number>) ?? {};
  return (
    <span className="grid grid-cols-1 gap-1 sm:grid-cols-2">
      {ITENS_RUBRICA.map((item) => (
        <span key={item} className="flex items-center justify-between gap-1.5">
          <span className="text-[0.62rem] text-foreground-muted" title={RUBRICA_CRITICA[item]}>
            {item}
          </span>
          <Stepper
            valor={pesos[item] ?? 1}
            min={0.5}
            max={2}
            passo={0.25}
            rotulo={`peso de ${item}`}
            aoMudar={(v) => aoMudar({ ...pesos, [item]: v })}
          />
        </span>
      ))}
    </span>
  );
}

/**
 * Botão de gravação em dois passos (o primeiro clique arma, o segundo salva).
 * Chama a action direto e avisa no callback: o botão pode sumir quando os dados
 * voltam do servidor (a linha deixa de ter mudança) e o aviso sai mesmo assim.
 */
function FormDoAjuste({
  agente,
  campo,
  valor,
  isDemo,
  children,
  confirmar,
  className,
  aoSalvar,
}: {
  agente: AgenteAjustavel;
  campo: string;
  valor: unknown;
  isDemo: boolean;
  children: ReactNode;
  confirmar: string;
  className?: string;
  aoSalvar?: () => void;
}) {
  const [armado, setArmado] = useState(false);
  const [salvando, iniciar] = useTransition();
  const { toast } = useToast();
  useEffect(() => {
    if (!armado) return;
    const t = window.setTimeout(() => setArmado(false), 5000);
    return () => window.clearTimeout(t);
  }, [armado]);
  return (
    <button
      type="button"
      disabled={salvando}
      aria-busy={salvando || undefined}
      onClick={() => {
        if (!armado) {
          setArmado(true);
          return;
        }
        setArmado(false);
        const fd = new FormData();
        fd.set("agente", agente);
        fd.set("campo", campo);
        fd.set("valor", valor === undefined ? "" : JSON.stringify(valor));
        if (isDemo) fd.set("demo", "1");
        iniciar(async () => {
          const r = await semDerrubar(() => salvarAjusteComEstado(null, fd));
          if (r.error) toast({ variant: "error", title: "O ajuste não foi salvo", description: r.error });
          else {
            toast({
              variant: "success",
              title: r.ok ?? "Ajuste salvo.",
              description: "Registrado no diário; dá para desfazer no histórico.",
            });
            aoSalvar?.();
          }
        });
      }}
      className={`${className ?? ""} ${armado ? "!bg-error !text-white" : ""} ${salvando ? "cursor-progress opacity-60" : ""}`}
    >
      {salvando ? "Salvando…" : armado ? confirmar : children}
    </button>
  );
}

function LinhaDeAjuste({
  agente,
  campo,
  atual,
  padrao,
  isDemo,
}: {
  agente: AgenteAjustavel;
  campo: Campo;
  atual: unknown;
  padrao: unknown;
  isDemo: boolean;
}) {
  const efetivo = atual ?? padrao;
  const [rascunho, setRascunho] = useState<{ base: string; valor: unknown } | null>(null);
  const [previa, setPrevia] = useState<{ texto?: string; erro?: string } | null>(null);
  const [, iniciar] = useTransition();
  const base = JSON.stringify(efetivo ?? null);
  // O servidor gravou (ou outra aba mudou): o rascunho velho some DE VEZ. Antes ele só deixava de valer
  // enquanto a base era outra: salvar e depois "restaurar padrão" devolvia a base antiga, e o rascunho já
  // salvo reaparecia como mudança pendente.
  if (rascunho && rascunho.base !== base) setRascunho(null);
  const valor = rascunho && rascunho.base === base ? rascunho.valor : efetivo;
  const mudou = rascunho !== null && rascunho.base === base && !igual(rascunho.valor, efetivo);
  const rotulo = ROTULO_DO_CAMPO[`${agente}.${campo.campo}`] ?? campo.campo;
  const relogio = useRef<number | undefined>(undefined);
  const id = useId();

  const mudar = (v: unknown) => {
    setRascunho({ base, valor: v });
    window.clearTimeout(relogio.current);
    relogio.current = window.setTimeout(() => {
      const fd = new FormData();
      fd.set("agente", agente);
      fd.set("campo", campo.campo);
      fd.set("valor", v === undefined ? "" : JSON.stringify(v));
      if (isDemo) fd.set("demo", "1");
      iniciar(async () => {
        // A prévia devolve `{ erro }`; a rejeição da chamada vira o mesmo aviso, sem derrubar a página.
        try {
          setPrevia(await previaAjusteAction(fd));
        } catch {
          setPrevia({ erro: SEM_RESPOSTA_DO_SERVIDOR });
        }
      });
    }, 250);
  };
  useEffect(() => () => window.clearTimeout(relogio.current), []);

  return (
    <li className="py-2.5 first:pt-0 last:pb-0">
      <div
        className={`flex gap-3 ${["pesos", "chips", "janela"].includes(campo.controle.tipo) ? "flex-col" : "items-center justify-between"}`}
      >
        <div className="min-w-0">
          <p id={id} className="text-[0.74rem] font-semibold text-foreground">
            {rotulo.charAt(0).toUpperCase() + rotulo.slice(1)}
            {atual === undefined ? (
              <span className="ml-1.5 text-[0.58rem] font-normal text-foreground-subtle">padrão</span>
            ) : null}
          </p>
          {campo.ajuda ? <p className="text-[0.6rem] text-foreground-subtle">{campo.ajuda}</p> : null}
        </div>
        <div
          aria-labelledby={id}
          className={["pesos", "chips", "janela"].includes(campo.controle.tipo) ? "" : "shrink-0"}
        >
          <Controle campo={campo} valor={valor} aoMudar={mudar} rotulo={rotulo} />
        </div>
      </div>
      {mudou ? (
        <div className="mt-2 rounded-xl bg-[rgb(70_235_126/0.07)] px-3 py-2">
          <p className="text-[0.64rem] leading-snug text-foreground-muted" aria-live="polite">
            {previa?.erro ? (
              <span className="text-error">{previa.erro}</span>
            ) : (
              (previa?.texto ?? "Calculando o efeito…")
            )}
          </p>
          <div className="mt-1.5 flex items-center gap-2">
            <FormDoAjuste
              agente={agente}
              campo={campo.campo}
              valor={valor}
              isDemo={isDemo}
              confirmar="Confirmar e salvar"
              className="rounded-full bg-foreground px-3 py-1 text-[0.66rem] font-semibold text-background hover:bg-foreground/85 focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none"
            >
              Salvar
            </FormDoAjuste>
            <button
              type="button"
              onClick={() => {
                setRascunho(null);
                setPrevia(null);
              }}
              className="text-[0.64rem] font-semibold text-foreground-muted hover:text-foreground"
            >
              Descartar
            </button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

const dataHora = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function Historico({
  agente,
  historico,
  isDemo,
}: {
  agente: AgenteAjustavel;
  historico: EntradaDoHistorico[];
  isDemo: boolean;
}) {
  if (historico.length === 0) return null;
  return (
    <div className="mt-3 border-t border-[rgb(11_11_12/0.06)] pt-3">
      <p className="text-[0.58rem] font-bold tracking-[0.16em] text-foreground-subtle uppercase">Histórico</p>
      <ol className="mt-1.5 flex flex-col gap-1.5">
        {historico.map((h) => (
          <li key={`${h.em}-${h.campo}`} className="flex items-baseline gap-2 text-[0.64rem]">
            <span className="shrink-0 text-foreground-subtle tabular-nums">{dataHora.format(new Date(h.em))}</span>
            <span className="min-w-0 flex-1 truncate text-foreground-muted" title={`por ${h.por}`}>
              {ROTULO_DO_CAMPO[`${agente}.${h.campo}`] ?? h.campo}: {descreverValor(agente, h.campo, h.antes)} →{" "}
              {descreverValor(agente, h.campo, h.depois)}
            </span>
            <FormDoAjuste
              agente={agente}
              campo={h.campo}
              valor={h.antes}
              isDemo={isDemo}
              confirmar="Confirmar"
              className="shrink-0 font-semibold text-brand-strong hover:underline"
            >
              {h.antes === undefined ? "restaurar padrão" : "voltar a este valor"}
            </FormDoAjuste>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** A seção "Ajustes" da ficha (recolhida por padrão). */
export function AjustesDaFicha({ ficha, isDemo }: { ficha: FichaDoAgente; isDemo: boolean }) {
  const a = ficha.ajustes;
  if (!a) return null;
  const campos = CAMPOS_DA_FICHA[a.agente];
  const ajustados = campos.filter((c) => a.valores[c.campo] !== undefined);
  return (
    <section className="border-t border-[rgb(11_11_12/0.06)] px-6 py-5">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-baseline justify-between gap-3 marker:hidden">
          <span className="text-[0.6rem] font-bold tracking-[0.2em] text-foreground-subtle uppercase">
            Ajustes
            {ajustados.length > 0 ? (
              <span className="ml-1.5 tracking-normal text-brand-strong normal-case">
                {ajustados.length} {ajustados.length === 1 ? "ajustado" : "ajustados"}
              </span>
            ) : null}
          </span>
          <span className="flex items-center gap-2">
            <span className="rounded-full bg-[rgb(240_178_58/0.14)] px-2 py-0.5 text-[0.56rem] font-semibold text-[#9a6a10]">
              provisório até a calibragem final
            </span>
            <svg
              viewBox="0 0 16 16"
              className="size-3 text-foreground-subtle transition-transform group-open:rotate-180"
              aria-hidden
              focusable="false"
            >
              <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
            </svg>
          </span>
        </summary>
        <ul className="mt-3 flex flex-col divide-y divide-[rgb(11_11_12/0.05)]">
          {campos.map((c) => (
            <LinhaDeAjuste
              key={c.campo}
              agente={a.agente}
              campo={c}
              atual={a.valores[c.campo]}
              padrao={a.padroes[c.campo]}
              isDemo={isDemo}
            />
          ))}
        </ul>
        {ajustados.length > 0 ? (
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {ajustados.map((c) => (
              <FormDoAjuste
                key={c.campo}
                agente={a.agente}
                campo={c.campo}
                valor={undefined}
                isDemo={isDemo}
                confirmar="Confirmar"
                className="text-[0.62rem] font-semibold text-foreground-muted hover:text-foreground hover:underline"
              >
                restaurar padrão: {ROTULO_DO_CAMPO[`${a.agente}.${c.campo}`]}
              </FormDoAjuste>
            ))}
          </div>
        ) : null}
        <p className="mt-3 text-[0.6rem] leading-snug text-foreground-subtle">
          Mudança de regra não mexe em carta aprovada ou enviada; vale na próxima revisão, crítica ou gatilho. Fica no
          diário e pode ser desfeita aqui.
        </p>
        <Historico agente={a.agente} historico={a.historico} isDemo={isDemo} />
      </details>
    </section>
  );
}
