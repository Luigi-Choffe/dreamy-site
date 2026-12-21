"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useToast } from "@/components/ui/Toast";
import { PERSONAS } from "@/lib/outbound/chat-personas";
import { TEAM, type SeatSlug } from "@/lib/outbound/team";
import { AgenteCorpo } from "./agentes-corpo";
import { abrirFicha } from "./ficha-viva";
import { MorkCrt } from "./mork-crt";
import { EnsinarDaSelecao } from "./ensinar-ficha";
import { criarDemandaDaConversaComEstado } from "./stateful-actions";
import { ICONE_DO_AGENTE } from "./team-icones";
import { semDerrubar } from "./acao-segura";

/**
 * CONVERSAR COM O TIME (docs/AQUARIO-INTERATIVO.md, etapa 4): o antigo
 * "Pergunte ao MORK" agora fala com qualquer agente. Cada um responde em
 * primeira pessoa com o contexto real da cadeira (a rota monta, sem PII). SÓ
 * leitura: quando a resposta pede trabalho, o agente propõe UMA demanda, e ela
 * só nasce com clique e confirmação ("Criar demanda para X"). As conversas vivem
 * na memória da página, uma por agente (nada é gravado).
 */

interface Proposta {
  titulo: string;
  cadeira: SeatSlug;
  prioridade: "normal" | "alta";
  ref?: string;
}

interface Msg {
  papel: "voce" | "agente";
  texto: string;
  demanda?: Proposta;
}

/** Últimas trocas enviadas como contexto (a rota também limita). */
const HISTORICO_MAX = 6;
const CONTRATADOS = TEAM.filter((s) => s.hired);
const nomeDe = (slug: SeatSlug) => TEAM.find((s) => s.slug === slug)?.nome ?? slug;

function Rosto({ slug, pensando = false, px = 30 }: { slug: SeatSlug; pensando?: boolean; px?: number }) {
  if (slug === "mork") {
    return <MorkCrt tamanho="sm" px={px} estado={pensando ? "pensando" : "ok"} rotulo="MORK" className="shrink-0" />;
  }
  // "Pensando" = o corpo em atividade (a lente lê, o carro datilografa, a luz da gema pulsa).
  return (
    <span className="shrink-0" aria-hidden>
      <AgenteCorpo slug={slug} ativo={pensando} acordado px={px} />
    </span>
  );
}

function CartaoDeProposta({ proposta, origem, isDemo }: { proposta: Proposta; origem: SeatSlug; isDemo: boolean }) {
  const [armado, setArmado] = useState(false);
  const [criada, setCriada] = useState(false);
  const [criando, iniciar] = useTransition();
  const { toast } = useToast();
  const nome = nomeDe(proposta.cadeira);
  useEffect(() => {
    if (!armado) return;
    const t = window.setTimeout(() => setArmado(false), 5000);
    return () => window.clearTimeout(t);
  }, [armado]);

  return (
    <div className="mt-1.5 rounded-xl border border-[rgb(70_235_126/0.35)] bg-[rgb(70_235_126/0.06)] px-3 py-2">
      <p className="text-[0.58rem] font-bold tracking-[0.14em] text-brand-strong uppercase">
        Proposta de demanda · para {nome}
        {proposta.prioridade === "alta" ? " · prioridade alta" : ""}
      </p>
      <p className="mt-0.5 text-[0.72rem] font-semibold text-foreground">{proposta.titulo}</p>
      {criada ? (
        <p className="mt-1.5 text-[0.66rem] text-foreground-muted">
          Criada.{" "}
          <button
            type="button"
            onClick={() => abrirFicha(proposta.cadeira)}
            className="font-semibold text-brand-strong hover:underline"
          >
            ver na fila
          </button>
        </p>
      ) : (
        <button
          type="button"
          disabled={criando}
          onClick={() => {
            if (!armado) {
              setArmado(true);
              return;
            }
            setArmado(false);
            const fd = new FormData();
            fd.set("titulo", proposta.titulo);
            fd.set("cadeira", proposta.cadeira);
            fd.set("origem", origem);
            if (proposta.prioridade === "alta") fd.set("priority", "alta");
            if (proposta.ref) fd.set("ref", proposta.ref);
            if (isDemo) fd.set("demo", "1");
            iniciar(async () => {
              const r = await semDerrubar(() => criarDemandaDaConversaComEstado(fd));
              if (r.error) {
                toast({ variant: "error", title: "A demanda não foi criada", description: r.error });
                return;
              }
              setCriada(true);
              toast({
                variant: "success",
                title: `Demanda criada para ${nome}`,
                description: proposta.titulo,
                action: { label: "ver na fila", onClick: () => abrirFicha(proposta.cadeira) },
              });
            });
          }}
          className={`mt-1.5 rounded-full px-3 py-1 text-[0.66rem] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none ${
            armado ? "bg-error text-white" : "bg-foreground text-background hover:bg-foreground/85"
          } ${criando ? "cursor-progress opacity-60" : ""}`}
        >
          {criando ? "Criando…" : armado ? "Confirmar" : `Criar demanda para ${nome}`}
        </button>
      )}
    </div>
  );
}

export function ChatDoTime({
  isDemo,
  iaLigada,
  agenteInicial = "mork",
  fixo = false,
  variante = "sala",
}: {
  isDemo: boolean;
  /** Há chave de IA no servidor. Sem ela (e fora do demo), o chat mostra o estado desligado. */
  iaLigada: boolean;
  agenteInicial?: SeatSlug;
  /** Sem seletor: a conversa é com este agente (aberta pela ficha). */
  fixo?: boolean;
  variante?: "sala" | "ficha";
}) {
  const [agente, setAgente] = useState<SeatSlug>(agenteInicial);
  const [conversas, setConversas] = useState<Partial<Record<SeatSlug, Msg[]>>>({});
  const [texto, setTexto] = useState("");
  const [pensando, setPensando] = useState<SeatSlug | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [modelo, setModelo] = useState<string | null>(null);
  const fimRef = useRef<HTMLDivElement>(null);
  const msgs = conversas[agente] ?? [];
  const desligado = !iaLigada && !isDemo;
  const nome = nomeDe(agente);

  useEffect(() => {
    if (msgs.length > 0 || pensando) fimRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [msgs.length, pensando]);

  async function perguntar(pergunta: string) {
    const limpa = pergunta.trim();
    if (!limpa || pensando || desligado) return;
    const alvo = agente;
    setErro(null);
    setTexto("");
    const historico = (conversas[alvo] ?? []).slice(-HISTORICO_MAX).map((m) => ({ papel: m.papel, texto: m.texto }));
    setConversas((c) => ({ ...c, [alvo]: [...(c[alvo] ?? []), { papel: "voce", texto: limpa }] }));
    setPensando(alvo);
    // Falhou: a pergunta volta para o campo (se a pessoa ainda não digitou outra coisa) e sai da conversa.
    // Antes ela ficava como um turno sem resposta, e a tentativa seguinte empilhava duas falas seguidas.
    const devolverPergunta = () => {
      setTexto((atual) => (atual.trim() === "" ? limpa : atual));
      setConversas((c) => {
        const falas = c[alvo] ?? [];
        const ultima = falas.at(-1);
        return ultima?.papel === "voce" && ultima.texto === limpa ? { ...c, [alvo]: falas.slice(0, -1) } : c;
      });
    };
    try {
      const res = await fetch("/api/outbound/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ demo: isDemo, agente: alvo, pergunta: limpa, historico }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        resposta?: string;
        demanda?: Proposta;
        model?: string;
        error?: string;
      } | null;
      if (!res.ok || !data?.ok || !data.resposta) {
        setErro(data?.error ?? `O servidor respondeu ${res.status}. Tente de novo.`);
        devolverPergunta();
        return;
      }
      setModelo(data.model ?? null);
      setConversas((c) => ({
        ...c,
        [alvo]: [...(c[alvo] ?? []), { papel: "agente", texto: data.resposta!, demanda: data.demanda }],
      }));
    } catch {
      setErro("Não deu para falar com o servidor agora. Tente de novo em instantes.");
      devolverPergunta();
    } finally {
      setPensando(null);
    }
  }

  return (
    <section aria-label={`Conversar com ${nome}`} className="flex h-full min-h-0 flex-col">
      <header className="flex items-baseline justify-between gap-2 px-1">
        <h2 className="font-display text-[0.68rem] font-bold tracking-[0.24em] text-foreground-muted uppercase">
          {fixo ? `Conversar com ${nome}` : "Conversar com o time"}
        </h2>
        {modelo ? <p className="text-[0.6rem] text-foreground-subtle">{modelo}</p> : null}
      </header>

      {fixo ? null : (
        <div role="tablist" aria-label="Com quem conversar" className="mt-2 flex flex-wrap gap-1">
          {CONTRATADOS.map((s) => {
            const Icone = ICONE_DO_AGENTE[s.slug];
            const ativo = s.slug === agente;
            return (
              <button
                key={s.slug}
                type="button"
                role="tab"
                aria-selected={ativo}
                onClick={() => {
                  setAgente(s.slug);
                  setErro(null);
                }}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[0.62rem] font-semibold transition-colors focus-visible:ring-2 focus-visible:ring-[#46eb7e]/60 focus-visible:outline-none ${
                  ativo
                    ? "bg-foreground text-background"
                    : "bg-[rgb(11_11_12/0.04)] text-foreground-muted hover:bg-[rgb(11_11_12/0.08)] hover:text-foreground"
                }`}
              >
                <Icone className="size-3" strokeWidth={2.2} aria-hidden focusable="false" />
                {s.nome}
              </button>
            );
          })}
        </div>
      )}

      <div
        aria-live="polite"
        className={`no-scrollbar mt-2 flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5 ${variante === "ficha" ? "" : ""}`}
      >
        {desligado ? (
          <div className="rounded-2xl bg-[rgb(11_11_12/0.03)] px-4 py-3">
            <p className="text-[0.74rem] font-semibold text-foreground">A conversa com o time está desligada</p>
            <p className="mt-1 text-[0.68rem] leading-snug text-foreground-muted">
              Defina OUTBOUND_ANTHROPIC_API_KEY (ou OUTBOUND_OPENAI_API_KEY) no .env.local e recarregue. A ficha, a
              bandeja e os ajustes funcionam sem ela.
            </p>
          </div>
        ) : msgs.length === 0 && !pensando ? (
          <div className="flex flex-col gap-2 py-1">
            <div className="flex items-center gap-2">
              <Rosto slug={agente} px={34} />
              <p className="text-[0.7rem] leading-snug text-foreground-muted">{PERSONAS[agente].papel}</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PERSONAS[agente].sugestoes.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => perguntar(s)}
                  className="rounded-full bg-background-secondary px-2.5 py-1 text-[0.68rem] font-semibold text-foreground-muted transition-colors duration-(--duration-fast) hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : null}

        {msgs.map((m, i) =>
          m.papel === "voce" ? (
            <p
              key={i}
              className="max-w-[85%] self-end rounded-2xl rounded-br-md bg-background-secondary px-3 py-1.5 text-[0.74rem] leading-snug break-words whitespace-pre-wrap text-foreground"
            >
              {m.texto}
            </p>
          ) : (
            <div key={i} className="flex max-w-[94%] items-start gap-1.5 self-start">
              <Rosto slug={agente} />
              <div className="min-w-0">
                <p className="text-[0.58rem] font-bold tracking-[0.12em] text-foreground-subtle uppercase">{nome}</p>
                <p className="mt-0.5 rounded-2xl rounded-tl-md border border-border bg-white/75 px-3 py-1.5 text-[0.74rem] leading-snug break-words whitespace-pre-wrap text-foreground">
                  {m.texto}
                </p>
                {m.demanda ? <CartaoDeProposta proposta={m.demanda} origem={agente} isDemo={isDemo} /> : null}
                {agente === "verbo" || agente === "mira" ? (
                  <EnsinarDaSelecao
                    agente={agente}
                    origem={{ tipo: "chat" }}
                    isDemo={isDemo}
                    rotulo="Ensinar isto"
                    textoSugerido={/["“]([^"”]{5,280})["”]/.exec(m.texto)?.[1] ?? ""}
                  />
                ) : null}
              </div>
            </div>
          ),
        )}

        {pensando === agente ? (
          <div className="flex items-center gap-1.5 self-start px-1" aria-label={`${nome} está pensando`}>
            <Rosto slug={agente} pensando />
            <span aria-hidden className="flex gap-1">
              {[0, 1, 2].map((k) => (
                <span
                  key={k}
                  className="size-1.5 rounded-full bg-foreground-subtle motion-safe:animate-pulse"
                  style={{ animationDelay: `${k * 180}ms` }}
                />
              ))}
            </span>
          </div>
        ) : null}

        {erro ? (
          <p role="alert" className="rounded-xl bg-error-soft px-3 py-2 text-[0.7rem] text-error">
            {erro}
          </p>
        ) : null}
        <div ref={fimRef} />
      </div>

      <form
        className="mt-2 flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          void perguntar(texto);
        }}
      >
        <label htmlFor={`chat-pergunta-${variante}`} className="sr-only">
          Pergunta para {nome}
        </label>
        <input
          id={`chat-pergunta-${variante}`}
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          maxLength={500}
          disabled={desligado}
          placeholder={`pergunte ${agente === "mira" ? "à" : "ao"} ${nome}…`}
          className="h-8 w-full min-w-0 rounded-full border border-border bg-surface px-3 text-xs text-foreground placeholder:text-foreground-subtle/80 hover:border-border-strong focus:border-brand-strong focus:ring-3 focus:ring-brand-strong/20 focus:outline-none disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={pensando !== null || texto.trim().length === 0 || desligado}
          className="h-8 shrink-0 rounded-full bg-brand-soft px-3 text-xs font-semibold text-brand-strong transition-colors duration-(--duration-fast) hover:bg-brand-soft-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pensando ? "…" : "Enviar"}
        </button>
      </form>
      <p className="mt-1.5 px-1 text-[0.6rem] leading-snug text-foreground-subtle">
        Escrito por IA com os dados do console. O agente não executa nada: uma demanda só nasce quando você confirma.
      </p>
    </section>
  );
}
