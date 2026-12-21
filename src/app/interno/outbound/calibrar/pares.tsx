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
  type ReactNode,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { contarPalavras, rotuloAtributo, rotuloValor } from "@/lib/outbound/calibragem";
import {
  segmentosDoTexto,
  type EscolhaDeParEntrada,
  type LadoDoPar,
  type OperacaoDePar,
  type VencedoraDoPar,
} from "@/lib/outbound/calibragem-pares";
import type { TemaDaTemporada1 } from "@/lib/outbound/temporada";
import {
  conquistasNovas,
  falaDoMork,
  placarDoJogo,
  type EventoDoJogo,
  type FalaDoJogo,
  type IdDaConquista,
  type ParDoJogo,
} from "@/lib/outbound/calibragem-jogo";
import type { LetterMarcaFrase } from "@/lib/outbound/types";
import { useToast } from "@/components/ui/Toast";
import { cn } from "@/lib/utils/cn";
import { ensinarComEstado } from "../ensinar-actions";
import { gravarParesAction, type ResultadoDosPares } from "./actions";
import { fluxoDeParesInicial, passoDePar, type AcaoDePar } from "./fluxo-pares";
import {
  CarimbosDoTema,
  CarimbosQueBatem,
  Colofao,
  Confete,
  MesaDoJogo,
  RecadoDoMork,
  useSom,
  type OutroAvaliador,
} from "./jogo";

/**
 * Modo por pares do Calibrador (docs/CALIBRAGEM-PARES.md): duas cartas para o
 * mesmo lead, lado a lado. Escolhe A, B ou "nenhuma serve" e toca nas frases
 * para marcar ruim (um toque) ou boa (dois toques). Pensado para o celular: as
 * cartas empilham e a escolha fica numa doca fixa embaixo.
 *
 * Como no modo carta a carta, a tela nunca espera o banco: a escolha vale na hora
 * e uma caixa de saída grava em segundo plano, tentando de novo se falhar.
 */

export interface LadoNaTela {
  id: string;
  assunto: string;
  corpo: string;
  estrategia: string;
  atributos?: Record<string, string>;
  /** Rótulo de quem escreveu. Nunca aparece na tela: só o MORK comenta, depois da escolha. */
  variante?: string;
}

export interface ParNaTela {
  chave: string;
  par: string;
  primeiroNome: string;
  cargo: string;
  empresa: string;
  foraDaBase: boolean;
  /** Fatos do dossiê que alguma das duas cartas usa (já redigidos). */
  fatos: string[];
  A: LadoNaTela;
  B: LadoNaTela;
  escolha?: EscolhaDeParEntrada;
}

interface LoteNoSeletor {
  lote: string;
  total: number;
  avaliadas: number;
}

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";
const ROTULO = "text-xs font-semibold tracking-wide text-foreground-subtle uppercase";

const ROTULO_ESCOLHA: Record<VencedoraDoPar, string> = { A: "A", B: "B", nenhuma: "Nenhuma serve" };

// ─── Caixa de saída ──────────────────────────────────────────────────────────

interface Sincronia {
  fase: "ocioso" | "salvando" | "erro";
  pendentes: number;
  erro?: string;
  perdidas: number;
}

function chaveDaOperacao(op: OperacaoDePar): string {
  return [op.a, op.b].sort().join("|");
}

function useCaixaDeSaida(isDemo: boolean, avaliador: string) {
  const fila = useRef(new Map<string, OperacaoDePar>());
  const emVoo = useRef(false);
  const tentativas = useRef(0);
  const relogio = useRef<number | null>(null);
  const drenarRef = useRef<() => Promise<void>>(async () => {});
  const [sincronia, setSincronia] = useState<Sincronia>({ fase: "ocioso", pendentes: 0, perdidas: 0 });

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
      let resultado: ResultadoDosPares;
      try {
        const dados = new FormData();
        dados.set("operacoes", JSON.stringify(leva));
        dados.set("avaliador", avaliador);
        if (isDemo) dados.set("demo", "1");
        resultado = await gravarParesAction(dados);
      } catch {
        resultado = {
          ok: false,
          retentavel: true,
          error: "Sem resposta do servidor. Confira se o app continua rodando.",
          gravados: 0,
          desfeitos: 0,
          naoEncontrados: [],
          recusados: 0,
        };
      }
      if (!resultado.ok && resultado.retentavel !== false) {
        for (const op of leva) if (!fila.current.has(chaveDaOperacao(op))) fila.current.set(chaveDaOperacao(op), op);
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
      const perdidas = resultado.ok ? resultado.naoEncontrados.length + resultado.recusados : leva.length;
      if (perdidas > 0) {
        setSincronia((s) => ({ ...s, perdidas: s.perdidas + perdidas, erro: resultado.ok ? s.erro : resultado.error }));
      }
    }
    emVoo.current = false;
    setSincronia((s) => ({ ...s, fase: "ocioso", pendentes: 0 }));
  }, [isDemo, avaliador]);

  useEffect(() => {
    drenarRef.current = drenar;
  }, [drenar]);

  const enfileirar = useCallback(
    (operacoes: readonly OperacaoDePar[]) => {
      if (operacoes.length === 0) return;
      for (const op of operacoes) fila.current.set(chaveDaOperacao(op), op);
      setSincronia((s) => (s.fase === "ocioso" ? { ...s, fase: "salvando", pendentes: fila.current.size } : s));
      void drenar();
    },
    [drenar],
  );

  const tentarAgora = useCallback(() => {
    tentativas.current = 0;
    void drenar();
  }, [drenar]);

  const ocupado = sincronia.fase !== "ocioso";
  useEffect(() => {
    if (!ocupado) return;
    const avisar = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", avisar);
    return () => window.removeEventListener("beforeunload", avisar);
  }, [ocupado]);

  return { sincronia, enfileirar, tentarAgora };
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
            {sincronia.pendentes}{" "}
            {sincronia.pendentes === 1 ? "escolha não foi gravada" : "escolhas não foram gravadas"}.
          </strong>{" "}
          {sincronia.erro} Pode continuar: a tela tenta de novo sozinha.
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
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          sincronia.fase === "salvando" ? "bg-warning motion-safe:animate-pulse" : "bg-success",
        )}
      />
      {sincronia.fase === "salvando" ? "gravando" : "gravado"}
    </p>
  );
}

// ─── Uma carta do par ────────────────────────────────────────────────────────

function FraseTocavel({
  texto,
  marca,
  aoTocar,
}: {
  texto: string;
  marca: LetterMarcaFrase | undefined;
  aoTocar: () => void;
}) {
  return (
    <button
      type="button"
      onClick={aoTocar}
      aria-label={`${texto} ${marca === "ruim" ? "(marcada como ruim)" : marca === "boa" ? "(marcada como boa)" : ""}`.trim()}
      className={cn(
        "inline cursor-pointer rounded-xs [box-decoration-break:clone] px-0.5 text-left [font:inherit] hover:bg-background-secondary",
        FOCO,
        marca === "ruim" && "bg-error-soft text-foreground line-through decoration-error decoration-2",
        marca === "boa" && "bg-brand-soft-strong text-foreground underline decoration-brand-strong decoration-2",
      )}
    >
      {texto}
    </button>
  );
}

function TextoTocavel({
  texto,
  marcas,
  aoMarcar,
}: {
  texto: string;
  marcas: Record<string, LetterMarcaFrase>;
  aoMarcar: (frase: string) => void;
}) {
  return (
    <>
      {segmentosDoTexto(texto).map((s, i) =>
        s.frase ? (
          <FraseTocavel key={i} texto={s.texto} marca={marcas[s.frase]} aoTocar={() => aoMarcar(s.frase as string)} />
        ) : (
          <span key={i}>{s.texto}</span>
        ),
      )}
    </>
  );
}

/**
 * Atalho da etapa 5 do Aquário: cada frase já marcada nesta carta pode virar
 * exemplo do NIX com um toque. A marca continua gravada pela calibragem (a
 * fonte); isto só manda a mesma frase para os prompts, sem duplicar.
 */
function EnsinarMarcadas({
  carta,
  marcas,
  avaliador,
  isDemo,
}: {
  carta: LadoNaTela;
  marcas: Record<string, LetterMarcaFrase>;
  avaliador: string;
  isDemo: boolean;
}) {
  const [ensinadas, setEnsinadas] = useState<Record<string, boolean>>({});
  const [, iniciar] = useTransition();
  const { toast } = useToast();
  const lista = Object.entries(marcas);
  if (lista.length === 0) return null;
  return (
    <div className="mt-3 flex flex-wrap items-baseline gap-1.5 border-t border-border pt-3">
      <span className={ROTULO}>Ensinar ao NIX</span>
      {lista.map(([frase, marca]) => (
        <button
          key={frase}
          type="button"
          disabled={ensinadas[frase]}
          onClick={() => {
            const fd = new FormData();
            fd.set("agente", "verbo");
            fd.set("tipo", marca);
            fd.set("texto", frase);
            fd.set("por", avaliador);
            fd.set("origem", "carta");
            fd.set("letterId", carta.id);
            fd.set("toque", "t1");
            if (isDemo) fd.set("demo", "1");
            iniciar(async () => {
              const r = await ensinarComEstado(fd);
              if (r.error) {
                toast({ variant: "error", title: "Não foi ensinado", description: r.error });
                return;
              }
              setEnsinadas((e) => ({ ...e, [frase]: true }));
              toast({ variant: r.duplicado ? "info" : "success", title: r.ok ?? "Ensinado ao NIX." });
            });
          }}
          className={cn(
            "max-w-full truncate rounded-full border px-2 py-0.5 text-left text-xs",
            FOCO,
            marca === "boa" ? "border-brand-strong/40 text-brand-strong" : "border-error/40 text-error",
            ensinadas[frase] && "opacity-50",
          )}
          title={frase}
        >
          {ensinadas[frase] ? "ensinada: " : marca === "boa" ? "boa: " : "ruim: "}
          {frase.length > 48 ? `${frase.slice(0, 47)}…` : frase}
        </button>
      ))}
    </div>
  );
}

function CartaDoPar({
  lado,
  carta,
  escolhida,
  descartada,
  marcas,
  aoMarcar,
  assinatura,
  mostrarAtributos,
  avaliador,
  isDemo,
}: {
  lado: LadoDoPar;
  carta: LadoNaTela;
  escolhida: boolean;
  descartada: boolean;
  marcas: Record<string, LetterMarcaFrase>;
  aoMarcar: (frase: string) => void;
  assinatura: string;
  mostrarAtributos: boolean;
  avaliador: string;
  isDemo: boolean;
}) {
  const palavras = contarPalavras(carta.corpo);
  return (
    <article
      aria-label={`Carta ${lado}`}
      className={cn(
        "relative rounded-2xl border bg-white shadow-md transition-[box-shadow,opacity] duration-(--duration-fast) motion-reduce:transition-none",
        escolhida ? "border-brand-strong ring-4 ring-brand-strong/30" : "border-border-strong/60",
        descartada && "opacity-70",
      )}
    >
      <header className="flex items-start gap-3 border-b border-border px-4 py-3 sm:px-6 sm:py-4">
        <span
          aria-hidden
          className={cn(
            "grid size-9 shrink-0 place-items-center rounded-full font-display text-body font-extrabold",
            escolhida ? "bg-brand text-brand-ink" : "bg-foreground text-background",
          )}
        >
          {lado}
        </span>
        <div className="min-w-0">
          <p className="flex items-baseline gap-2">
            <span className={ROTULO}>Assunto</span>
            <span className="text-xs text-foreground-subtle tabular-nums">{palavras} palavras no corpo</span>
          </p>
          <h2 className="mt-0.5 [font-family:Arial,Helvetica,sans-serif] text-[1.0625rem] leading-snug font-bold text-foreground">
            <TextoTocavel texto={carta.assunto} marcas={marcas} aoMarcar={aoMarcar} />
          </h2>
        </div>
        {escolhida ? (
          <span className="ml-auto shrink-0 rounded-full bg-brand-soft-strong px-2 py-0.5 text-xs font-bold text-foreground">
            Escolhida
          </span>
        ) : null}
      </header>
      <div className="px-4 py-4 sm:px-6 sm:py-5">
        <p className="[font-family:Arial,Helvetica,sans-serif] text-[1rem] leading-[1.7] whitespace-pre-wrap text-foreground">
          <TextoTocavel texto={carta.corpo} marcas={marcas} aoMarcar={aoMarcar} />
        </p>
        <p className="mt-4 border-t border-border pt-3 [font-family:Arial,Helvetica,sans-serif] text-xs leading-relaxed whitespace-pre-wrap text-foreground-subtle">
          <span className="sr-only">Assinatura oficial, anexada no envio: </span>
          {assinatura}
        </p>
        <EnsinarMarcadas carta={carta} marcas={marcas} avaliador={avaliador} isDemo={isDemo} />
        {mostrarAtributos ? (
          <div className="mt-3 rounded-lg border border-dashed border-border-strong px-3 py-2 motion-safe:animate-fade-in">
            <p className={ROTULO}>Escrita com</p>
            {carta.atributos && Object.keys(carta.atributos).length > 0 ? (
              <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-foreground-muted">
                {Object.entries(carta.atributos).map(([k, v]) => (
                  <li key={k}>
                    {rotuloAtributo(k).toLowerCase()}:{" "}
                    <span className="font-semibold text-foreground">{rotuloValor(k, v)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-xs text-foreground-muted">
                Sem atributos. Estratégia: <span className="font-semibold text-foreground">{carta.estrategia}</span>.
              </p>
            )}
          </div>
        ) : null}
      </div>
    </article>
  );
}

// ─── Resumo ──────────────────────────────────────────────────────────────────

function ResumoDosPares({
  pares,
  salvas,
  aoRever,
  aoVoltar,
  semCabecalho = false,
}: {
  pares: ParNaTela[];
  salvas: Record<string, EscolhaDeParEntrada | undefined>;
  aoRever: (chave: string) => void;
  aoVoltar: () => void;
  /** No fim do lote, o colofão faz o papel do cabeçalho. */
  semCabecalho?: boolean;
}) {
  const escolhas = pares.map((p) => salvas[p.chave]);
  const feitos = escolhas.filter(Boolean).length;
  const conta = (v: VencedoraDoPar) => escolhas.filter((e) => e?.vencedora === v).length;
  const frases = (marca: LetterMarcaFrase) =>
    escolhas.reduce(
      (n, e) => n + [...(e?.frases?.A ?? []), ...(e?.frases?.B ?? [])].filter((f) => f.marca === marca).length,
      0,
    );
  const faltam = pares.length - feitos;
  return (
    <section aria-labelledby="resumo-pares" className="mt-6 flex flex-col gap-5">
      <div className={cn("rounded-2xl border border-border bg-surface px-5 py-4", semCabecalho && "sr-only")}>
        <h2 id="resumo-pares" className="font-display text-h4 font-bold">
          {faltam === 0 ? "Pronto, todos os pares escolhidos. Obrigado!" : `Faltam ${faltam} de ${pares.length} pares.`}
        </h2>
        <p className="mt-1 text-small text-foreground-muted">
          A em {conta("A")}, B em {conta("B")}, nenhuma serve em {conta("nenhuma")}. Frases marcadas: {frases("ruim")}{" "}
          ruins e {frases("boa")} boas. Tudo já está gravado; nenhum e-mail foi enviado.
        </p>
        {faltam > 0 ? (
          <button
            type="button"
            onClick={aoVoltar}
            className={cn(
              "mt-3 inline-flex min-h-11 items-center rounded-2xl bg-foreground px-5 font-display text-body font-bold text-background hover:opacity-90",
              FOCO,
            )}
          >
            Continuar escolhendo
          </button>
        ) : null}
      </div>
      <div tabIndex={0} role="region" aria-label="Pares e escolhas" className="relative overflow-x-auto">
        <table className="w-full min-w-[34rem] text-left text-small">
          <thead>
            <tr className="border-b border-border text-xs text-foreground-subtle">
              <th scope="col" className="py-2 pr-3 font-semibold">
                Par
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                Assunto A
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                Assunto B
              </th>
              <th scope="col" className="py-2 pr-3 font-semibold">
                Escolha
              </th>
              <th scope="col" className="py-2 font-semibold">
                <span className="sr-only">Ação</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {pares.map((p, i) => {
              const e = salvas[p.chave];
              return (
                <tr key={p.chave} className="border-b border-border/70">
                  <td className="py-2 pr-3 tabular-nums">{i + 1}</td>
                  <td className="py-2 pr-3">{p.A.assunto}</td>
                  <td className="py-2 pr-3">{p.B.assunto}</td>
                  <td className="py-2 pr-3 font-semibold">
                    {e ? ROTULO_ESCOLHA[e.vencedora] : <span className="text-foreground-muted">falta</span>}
                  </td>
                  <td className="py-2">
                    <button
                      type="button"
                      onClick={() => aoRever(p.chave)}
                      className={cn("rounded-sm text-xs font-semibold underline underline-offset-2", FOCO)}
                    >
                      {e ? "Rever" : "Escolher"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ─── A tela ──────────────────────────────────────────────────────────────────

function Tecla({ children }: { children: ReactNode }) {
  return (
    <kbd className="hidden min-w-5 rounded-xs border border-current/30 px-1 py-px text-center font-sans text-[0.6875rem] leading-4 font-semibold opacity-75 lg:inline-block">
      {children}
    </kbd>
  );
}

export function CalibradorDePares({
  lote,
  lotes,
  pares,
  isDemo,
  assinatura,
  abrirNoResumo,
  centralHref,
  avaliador,
  rotuloDoAvaliador,
  foraDosPares,
  outro,
  hrefDoOutro,
  temporada1,
}: {
  lote: string;
  lotes: LoteNoSeletor[];
  pares: ParNaTela[];
  isDemo: boolean;
  assinatura: string;
  abrirNoResumo: boolean;
  centralHref?: string;
  avaliador: string;
  rotuloDoAvaliador: string;
  /** Cartas do lote sem par, ou em par incompleto: o modo por pares não mostra. */
  foraDosPares: number;
  /** A outra pessoa que avalia o lote: a comparação só aparece no colofão, no fim. */
  outro?: OutroAvaliador;
  /** Link para a outra pessoa jogar o mesmo lote. */
  hrefDoOutro?: string;
  /** Tema LOCAL de quem avalia (docs/TEMPORADAS.md): piscadelas, carimbos, colofão e recado. */
  temporada1?: TemaDaTemporada1;
}) {
  const id = useId();
  const router = useRouter();
  const [trocandoLote, iniciarTroca] = useTransition();
  const [fluxo, setFluxo] = useState(() =>
    fluxoDeParesInicial(
      pares.map((p) => ({ chave: p.chave, a: p.A.id, b: p.B.id, escolha: p.escolha })),
      abrirNoResumo,
    ),
  );
  const [aviso, setAviso] = useState("");
  const { sincronia, enfileirar, tentarAgora } = useCaixaDeSaida(isDemo, avaliador);
  const porChave = useMemo(() => new Map(pares.map((p) => [p.chave, p])), [pares]);
  const atual = porChave.get(fluxo.pares[fluxo.atual]?.chave ?? "");
  const { rascunho } = fluxo;
  const feitos = Object.values(fluxo.salvas).filter(Boolean).length;
  const total = pares.length;
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const docaRef = useRef<HTMLDivElement>(null);
  const raizRef = useRef<HTMLDivElement>(null);

  // ─── O jogo: tudo sai das escolhas gravadas (recarregar devolve o mesmo placar) ───
  // Piscadelas só com tema local (falas e carimbos); sem tema, o jogo de sempre.
  const piscadas = temporada1 ? { falas: temporada1.falas, carimbos: temporada1.carimbos } : undefined;
  const paresDoJogo = useMemo<ParDoJogo[]>(
    () =>
      fluxo.pares.flatMap((p) => {
        const t = porChave.get(p.chave);
        if (!t) return [];
        const lado = (l: LadoNaTela) => ({ assunto: l.assunto, variante: l.variante, atributos: l.atributos });
        return [{ chave: p.chave, A: lado(t.A), B: lado(t.B) }];
      }),
    [fluxo.pares, porChave],
  );
  const placar = useMemo(() => placarDoJogo(paresDoJogo, fluxo.salvas), [paresDoJogo, fluxo.salvas]);
  const [fala, setFala] = useState<FalaDoJogo>(() =>
    falaDoMork({
      evento: { tipo: "inicio" },
      nome: rotuloDoAvaliador,
      avaliador,
      pares: paresDoJogo,
      salvas: fluxo.salvas,
      antes: placar,
      depois: placar,
      seq: 0,
      piscadas,
    }),
  );
  const falaSeq = useRef(1);
  const ditos = useRef<string[]>([]);
  // Carimbos já anunciados: os que vieram do banco não batem de novo ao recarregar.
  const anunciados = useRef(new Set<IdDaConquista>(placar.conquistas));
  const [filaDeCarimbos, setFilaDeCarimbos] = useState<Array<{ id: IdDaConquista; k: number }>>([]);
  const [ganho, setGanho] = useState<{ n: number; k: number } | null>(null);
  const [festa, setFesta] = useState(false);
  // O recado do tema local: abre no fim do lote, antes da colheita, e dá para rever depois.
  const recadoDoLuigi = temporada1?.recado;
  const [recado, setRecado] = useState(false);
  const fecharRecado = useCallback(() => {
    setRecado(false);
    setFesta(true);
  }, []);
  const som = useSom();
  const sumirCarimbo = useCallback((k: number) => setFilaDeCarimbos((f) => f.filter((c) => c.k !== k)), []);

  const despachar = (acao: AcaoDePar) => {
    const resultado = passoDePar(fluxo, acao);
    if (resultado.fluxo === fluxo) return false;
    setFluxo(resultado.fluxo);
    enfileirar(resultado.gravar);
    reagir(acao, resultado.fluxo);
    return true;
  };

  /** O MORK comenta o gesto que acabou de acontecer; carimbos novos batem; pontos sobem. */
  const reagir = (acao: AcaoDePar, novo: typeof fluxo) => {
    const chave = fluxo.pares[fluxo.atual]?.chave ?? "";
    let evento: EventoDoJogo | null = null;
    if (acao.tipo === "escolher") {
      evento =
        fluxo.rascunho.vencedora === acao.vencedora
          ? { tipo: "desfez", chave }
          : { tipo: "escolheu", chave, vencedora: acao.vencedora };
    } else if (acao.tipo === "marcar") {
      evento = {
        tipo: "marcou",
        chave,
        lado: acao.lado,
        frase: acao.frase,
        marca: novo.rascunho.frases[acao.lado][acao.frase] ?? null,
      };
    } else if (acao.tipo === "guardar") {
      const texto = novo.rascunho.comentario.trim();
      if (texto && texto !== (fluxo.salvas[chave]?.comentario ?? "").trim())
        evento = { tipo: "comentou", chave, texto };
    } else if (acao.tipo === "proximo") {
      evento = { tipo: "avancou", chave };
    } else if (acao.tipo === "anterior" || acao.tipo === "rever") {
      const alvo = novo.pares[novo.atual]?.chave;
      if (alvo && !novo.resumo) evento = { tipo: "voltou", chave: alvo };
    }
    if (!evento) return;
    const depois = placarDoJogo(paresDoJogo, novo.salvas);
    const nova = falaDoMork({
      evento,
      nome: rotuloDoAvaliador,
      avaliador,
      pares: paresDoJogo,
      salvas: novo.salvas,
      antes: placar,
      depois,
      marcasDoPar: novo.rascunho.frases,
      seq: falaSeq.current,
      ultima: fala.frases.join(" "),
      ditos: ditos.current,
      piscadas,
    });
    falaSeq.current += 1;
    if (nova.padrao) ditos.current = [...ditos.current, nova.padrao];
    setFala(nova);

    // Fechou o lote no "Concluir": confete (sem movimento reduzido, o CSS esconde) e o carimbo final.
    const fechou = evento.tipo === "avancou" && depois.total > 0 && depois.escolhidos >= depois.total && !festa;
    const novos = [...conquistasNovas(placar, depois), ...(fechou ? (["editora-chefe"] as const) : [])].filter(
      (id) => !anunciados.current.has(id) && (id !== "editora-chefe" || fechou),
    );
    if (novos.length > 0) {
      for (const id of novos) anunciados.current.add(id);
      setFilaDeCarimbos((f) => [...f, ...novos.map((id, i) => ({ id, k: falaSeq.current * 10 + i }))]);
    }
    const delta = depois.pontos - placar.pontos;
    if (delta > 0) setGanho({ n: delta, k: falaSeq.current });
    if (fechou) {
      if (recadoDoLuigi) setRecado(true);
      else setFesta(true);
      som.tocar("fim");
    } else if (novos.length > 0) som.tocar("carimbo");
    else if (acao.tipo === "marcar" || acao.tipo === "escolher") som.tocar("toque");
  };
  const escolher = (v: VencedoraDoPar) => {
    if (despachar({ tipo: "escolher", vencedora: v })) {
      setAviso(
        rascunho.vencedora === v ? "Escolha desfeita." : `Escolhida: ${ROTULO_ESCOLHA[v]}. Marque frases ou siga.`,
      );
    }
  };
  const proximo = () => {
    if (despachar({ tipo: "proximo" })) setAviso(feitos + 1 >= total ? "Todos os pares escolhidos." : "Próximo par.");
  };

  const parNaTela = fluxo.resumo ? null : (atual?.chave ?? null);
  useEffect(() => {
    if (!parNaTela) return;
    window.scrollTo({ top: 0 });
    tituloRef.current?.focus({ preventScroll: true });
  }, [parNaTela]);

  useEffect(() => {
    const doca = docaRef.current;
    const raiz = raizRef.current;
    if (!doca || !raiz) return;
    const medir = () => {
      raiz.style.setProperty("--doca", `${doca.offsetHeight}px`);
      document.documentElement.style.scrollPaddingBottom = `${doca.offsetHeight + 16}px`;
    };
    medir();
    const observador = new ResizeObserver(medir);
    observador.observe(doca);
    return () => {
      observador.disconnect();
      document.documentElement.style.scrollPaddingBottom = "";
      raiz.style.removeProperty("--doca");
    };
  }, [fluxo.resumo]);

  const aoTeclar = useEffectEvent((e: KeyboardEvent) => {
    if (fluxo.resumo || !atual || e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented) return;
    const alvo = e.target as HTMLElement | null;
    if (alvo instanceof HTMLInputElement || alvo instanceof HTMLTextAreaElement || alvo instanceof HTMLSelectElement)
      return;
    if (alvo?.isContentEditable) return;
    // Janela aberta por cima (como usar, a temporada): os atalhos não escolhem o par escondido atrás.
    if (alvo?.closest?.('[role="dialog"]') || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
    const tecla = e.key.toLowerCase();
    if (tecla === "a" || tecla === "1") {
      e.preventDefault();
      escolher("A");
    } else if (tecla === "b" || tecla === "2") {
      e.preventDefault();
      escolher("B");
    } else if (tecla === "n" || tecla === "0") {
      e.preventDefault();
      escolher("nenhuma");
    } else if (tecla === "u") {
      e.preventDefault();
      despachar({ tipo: "anterior" });
    } else if (tecla === "enter" && rascunho.vencedora && !alvo?.closest("button, a, summary")) {
      e.preventDefault();
      proximo();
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
    iniciarTroca(() => router.push(`/interno/outbound/calibrar?${params.toString()}`));
  };

  const BOTAO_MIUDO = cn(
    "inline-flex min-h-9 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 text-xs font-semibold text-foreground hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-45",
    FOCO,
  );

  return (
    <CarimbosDoTema.Provider value={temporada1?.carimbos}>
      <div ref={raizRef} className={cn(!fluxo.resumo && "pb-[calc(var(--doca,9rem)+1.5rem)]")}>
        <p aria-live="polite" className="sr-only">
          {aviso}
        </p>
        <header className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
          <div className="min-w-0">
            <p className="eyebrow">Calibrador · por pares</p>
            <h1 ref={tituloRef} tabIndex={-1} className="mt-1 font-display text-h3 font-bold outline-none">
              {fluxo.resumo ? "Suas escolhas" : "Qual das duas você enviaria?"}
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
                    {l.lote} ({l.lote === lote ? feitos : l.avaliadas} de {l.total})
                  </option>
                ))}
              </select>
              {trocandoLote ? <span className="text-xs text-foreground-muted">abrindo</span> : null}
            </div>
            <button
              type="button"
              onClick={som.alternar}
              aria-pressed={som.ligado}
              className={cn(
                "rounded-sm text-xs text-foreground-muted underline underline-offset-2 hover:text-foreground",
                FOCO,
              )}
            >
              {som.ligado ? "Som ligado" : "Som desligado"}
            </button>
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
              {fluxo.resumo ? `${feitos} de ${total} escolhidos` : `Par ${fluxo.atual + 1} de ${total}`}
            </p>
            <div
              role="progressbar"
              aria-label="Pares escolhidos no lote"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={feitos}
              className="sr-only"
            />
          </div>
          {fluxo.resumo ? null : (
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => despachar({ tipo: "anterior" })}
                disabled={fluxo.atual === 0}
                className={BOTAO_MIUDO}
              >
                Par anterior <Tecla>U</Tecla>
              </button>
              <button type="button" onClick={() => despachar({ tipo: "resumo", aberto: true })} className={BOTAO_MIUDO}>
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
            {sincronia.perdidas} {sincronia.perdidas === 1 ? "escolha não entrou" : "escolhas não entraram"} no banco
            {sincronia.erro ? ` (${sincronia.erro})` : ": o lote deve ter sido importado de novo"}. Recarregue a página.
          </p>
        ) : null}
        <MesaDoJogo
          placar={placar}
          fala={fala}
          pares={paresDoJogo}
          salvas={fluxo.salvas}
          atual={parNaTela}
          avaliador={avaliador}
          comLaco={temporada1?.laco === true}
          ganho={ganho}
          aoIr={(chave) => despachar({ tipo: "rever", chave })}
          carimbos={<CarimbosQueBatem fila={filaDeCarimbos} avaliador={avaliador} aoSumir={sumirCarimbo} />}
        />
        {recado && recadoDoLuigi ? (
          <RecadoDoMork
            frases={recadoDoLuigi}
            aoFechar={fecharRecado}
            laco={temporada1?.laco === true}
            coracao={temporada1?.coracaoNoFim === true}
          />
        ) : null}
        {festa ? <Confete key="festa" /> : null}
        {foraDosPares > 0 ? (
          <p className="mt-2 text-xs text-foreground-muted">
            {foraDosPares} {foraDosPares === 1 ? "carta deste lote está" : "cartas deste lote estão"} fora de par e não
            aparecem aqui.
          </p>
        ) : null}

        {fluxo.resumo || !atual ? (
          <>
            {feitos >= total && total > 0 ? (
              <Colofao
                placar={placar}
                pares={paresDoJogo}
                salvas={fluxo.salvas}
                avaliador={avaliador}
                rotulo={rotuloDoAvaliador}
                {...(temporada1 ? { temporada1 } : {})}
                outro={outro}
                hrefDoOutro={hrefDoOutro}
                aoRever={(chave) => despachar({ tipo: "rever", chave })}
                aoAbrirRecado={recadoDoLuigi ? () => setRecado(true) : undefined}
              />
            ) : null}
            <ResumoDosPares
              semCabecalho={feitos >= total && total > 0}
              pares={fluxo.pares.map((p) => porChave.get(p.chave)).filter((p): p is ParNaTela => Boolean(p))}
              salvas={fluxo.salvas}
              aoRever={(chave) => despachar({ tipo: "rever", chave })}
              aoVoltar={() => despachar({ tipo: "resumo", aberto: false })}
            />
          </>
        ) : (
          <main className="mt-5">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <p className="text-small text-foreground">
                Para{" "}
                {atual.foraDaBase ? (
                  "um contato que saiu da base"
                ) : (
                  <>
                    <strong className="font-semibold">{atual.primeiroNome}</strong>
                    {atual.cargo ? `, ${atual.cargo}` : ""}
                    {atual.empresa ? ` · ${atual.empresa}` : ""}
                  </>
                )}
              </p>
              <p className="text-xs text-foreground-muted">
                Toque numa frase: uma vez marca <span className="font-semibold text-error">ruim</span>, duas marca{" "}
                <span className="font-semibold text-brand-strong">boa</span>, três limpa.
              </p>
            </div>
            {atual.fatos.length > 0 ? (
              <details className="mt-2 rounded-xl border border-border bg-surface px-4 py-2.5">
                <summary className={cn("cursor-pointer rounded-sm text-small font-semibold text-foreground", FOCO)}>
                  O que sabemos deste lead
                </summary>
                <ul className="mt-2 flex flex-col gap-1.5 text-small text-foreground">
                  {atual.fatos.map((f, i) => (
                    <li key={i} className="border-l-2 border-border-strong pl-2.5">
                      {f}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
              {(["A", "B"] as const).map((lado) => (
                <CartaDoPar
                  key={`${atual.chave}-${lado}`}
                  lado={lado}
                  carta={atual[lado]}
                  escolhida={rascunho.vencedora === lado}
                  descartada={rascunho.vencedora !== null && rascunho.vencedora !== lado}
                  marcas={rascunho.frases[lado]}
                  aoMarcar={(frase) => despachar({ tipo: "marcar", lado, frase })}
                  assinatura={assinatura}
                  mostrarAtributos={rascunho.vencedora !== null}
                  avaliador={avaliador}
                  isDemo={isDemo}
                />
              ))}
            </div>

            <div
              ref={docaRef}
              className="fixed inset-x-0 bottom-0 z-20 border-t border-border-strong/60 bg-white px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-8px_24px_-16px_rgb(11_11_12/0.25)]"
            >
              <div className="mx-auto flex max-w-[76rem] flex-col gap-2.5">
                <div role="group" aria-label="Qual você enviaria" className="grid grid-cols-3 gap-2">
                  {(["A", "B", "nenhuma"] as const).map((v) => {
                    const ativo = rascunho.vencedora === v;
                    return (
                      <button
                        key={v}
                        type="button"
                        aria-pressed={ativo}
                        onClick={() => escolher(v)}
                        className={cn(
                          "inline-flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border-2 px-2 font-display text-small font-bold sm:text-body",
                          FOCO,
                          ativo
                            ? v === "nenhuma"
                              ? "border-error bg-error-soft text-error"
                              : "border-brand-strong bg-brand text-brand-ink"
                            : "border-foreground bg-white text-foreground hover:bg-surface-hover",
                        )}
                      >
                        {v === "nenhuma" ? "Nenhuma serve" : `Enviaria a ${v}`}
                        <Tecla>{v === "nenhuma" ? "N" : v}</Tecla>
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <label htmlFor={`${id}-comentario`} className="sr-only">
                      Comentário sobre o par, se quiser
                    </label>
                    <textarea
                      id={`${id}-comentario`}
                      rows={1}
                      maxLength={2000}
                      value={rascunho.comentario}
                      placeholder="Comentário, se quiser"
                      onChange={(e) => despachar({ tipo: "comentario", texto: e.target.value })}
                      onBlur={() => despachar({ tipo: "guardar" })}
                      className={cn(
                        "block [field-sizing:content] max-h-24 min-h-11 w-full resize-none rounded-xl border border-border-strong bg-white px-3 py-2.5 text-small text-foreground placeholder:text-foreground-subtle",
                        FOCO,
                      )}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={proximo}
                    disabled={!rascunho.vencedora}
                    className={cn(
                      "inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-2xl bg-foreground px-5 font-display text-body font-bold text-background hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40",
                      FOCO,
                    )}
                  >
                    {feitos + (fluxo.salvas[atual.chave] ? 0 : 1) >= total ? "Concluir" : "Próximo"}
                    <Tecla>Enter</Tecla>
                  </button>
                </div>
              </div>
            </div>
          </main>
        )}
      </div>
    </CarimbosDoTema.Provider>
  );
}
