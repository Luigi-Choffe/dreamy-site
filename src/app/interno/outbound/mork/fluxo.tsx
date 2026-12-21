"use client";

import { LazyMotion, domAnimation, m, useInView, useReducedMotion, useSpring, useTransform } from "motion/react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { EVENTO_AO_VIVO, EVENTO_POSICOES, type DetalheDoEvento } from "../aquario-ao-vivo";
import { lerDiretor, useDiretor, useSomaDoDemo } from "../palco-demo";
import type { Contagem } from "@/lib/outbound/demo-diretor";
import { EnvelopeDeSaida, PilhaDeDados } from "./objetos-fluxo";

/**
 * O NÚCLEO (aba MORK): o motor de inteligência do projeto como UMA máquina só.
 * Um vaso de vidro contém entrada, cérebro (o Aquário) e ações. v2 (pedido do
 * Luigi, 2026-12-11): nada de "artérias" soltas. Cada conector é um traço de
 * circuito que SAI DA BORDA de um painel e TERMINA ANCORADO no corpo do MORK,
 * medido na hora (getBoundingClientRect + ResizeObserver): entrada chega ao
 * MORK pela esquerda, ações saem dele pela direita. O traço corre pelo vão
 * entre painel e lente e entra na altura do MORK, acima da primeira fileira de
 * agentes, sem cruzar corpo nem crachá. Encaixes visíveis nas duas pontas,
 * partículas no sentido do fluxo (paradas com movimento reduzido). Empilhado
 * (abaixo de lg), vira um conector vertical curto entre os blocos. Números
 * REAIS, contadores com mola. Sem PII: só agregados.
 */

const fmtInt = new Intl.NumberFormat("pt-BR").format;

const VERDE = "rgb(70 235 126";

const FLUXO_CSS = `
.fluxo-traco {
  fill: none;
  stroke: ${VERDE} / 0.55);
  stroke-width: 1.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.fluxo-traco-halo {
  fill: none;
  stroke: ${VERDE} / 0.14);
  stroke-width: 7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.fluxo-particula {
  fill: #46eb7e;
  filter: drop-shadow(0 0 3px rgb(70 235 126 / 0.9));
}
.fluxo-envelope {
  filter: drop-shadow(0 0 6px rgb(70 235 126 / 0.75));
}
@media (prefers-reduced-motion: reduce) {
  .fluxo-particula,
  .fluxo-envelope { display: none; }
}
`;

/** Número que conta de zero com mola quando entra na viewport. */
function Contador({ valor }: { valor: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "-40px" });
  const reduce = useReducedMotion();
  const spring = useSpring(0, { stiffness: 80, damping: 22 });
  const texto = useTransform(spring, (v) => fmtInt(Math.round(v)));

  useEffect(() => {
    if (inView) spring.set(valor);
  }, [inView, valor, spring]);

  if (reduce) return <span ref={ref}>{fmtInt(valor)}</span>;
  return (
    <span ref={ref}>
      <m.span>{texto}</m.span>
    </span>
  );
}

/**
 * No demo o número acompanha a encenação do palco: cada peça que chega soma, com
 * o ganho subindo ao lado ("+1"). Fora do demo é o contador de sempre.
 */
function Valor({ valor, chave, demo }: { valor: number; chave: keyof Contagem; demo: boolean }) {
  const atual = useSomaDoDemo(chave, valor, demo);
  const reduce = useReducedMotion();
  const [passo, setPasso] = useState({ de: atual, para: atual });
  if (passo.para !== atual) setPasso({ de: passo.para, para: atual });
  const ganho = passo.para - passo.de;
  return (
    <span className="relative inline-block">
      {demo && !reduce && ganho > 0 ? (
        <m.span
          key={passo.para}
          aria-hidden
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: [0, 1, 1, 0], y: -12 }}
          transition={{ duration: 1.3, times: [0, 0.15, 0.6, 1] }}
          className="absolute right-full mr-2 text-xs font-bold text-brand-strong"
        >
          +{ganho}
        </m.span>
      ) : null}
      <Contador valor={atual} />
    </span>
  );
}

/** Encaixe de ponta: anel claro com miolo verde, a "porta" onde o traço se conecta. */
function Encaixe({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <circle cx={x} cy={y} r={6.5} fill="rgb(255 255 255 / 0.95)" stroke="rgb(11 11 12 / 0.08)" />
      <circle cx={x} cy={y} r={3.2} fill="#46eb7e" />
      <circle cx={x - 1} cy={y - 1} r={1} fill="rgb(255 255 255 / 0.8)" />
    </g>
  );
}

/** Partículas no sentido do traço (SMIL: leve, sem JS por quadro). */
function Particulas({ d, dur }: { d: string; dur: number }) {
  return (
    <>
      {[0, 1, 2].map((k) => (
        <circle key={k} r={2.4} className="fluxo-particula" opacity={0}>
          <animateMotion dur={`${dur}s`} repeatCount="indefinite" begin={`${(k * dur) / 3}s`} path={d} />
          <animate
            attributeName="opacity"
            dur={`${dur}s`}
            repeatCount="indefinite"
            begin={`${(k * dur) / 3}s`}
            values="0;1;1;0"
            keyTimes="0;0.12;0.85;1"
          />
        </circle>
      ))}
    </>
  );
}

/** Empilhado (abaixo de lg): conector vertical curto, de encaixe a encaixe, sem curva solta. */
function DutoVertical() {
  const d = "M12 8 V48";
  return (
    <svg viewBox="0 0 24 56" className="mx-auto -my-2 h-14 w-6 lg:hidden" aria-hidden focusable="false">
      <path d={d} className="fluxo-traco-halo" />
      <path d={d} className="fluxo-traco" />
      <Particulas d={d} dur={1.8} />
      <Encaixe x={12} y={6} />
      <Encaixe x={12} y={50} />
    </svg>
  );
}

/**
 * Painel do núcleo: superfície com o acabamento dos agentes (luz de cima,
 * filete claro no topo, sombra de contato), ícone 3D, contadores de mola.
 */
function PainelDoNucleo({
  zona,
  icone,
  titulo,
  legenda,
  linhas,
  lado,
  demo,
  painelRef,
}: {
  zona: string;
  icone: ReactNode;
  titulo: string;
  legenda: string;
  linhas: Array<{ label: string; valor: number; chave: keyof Contagem }>;
  demo: boolean;
  lado: "esquerda" | "direita";
  painelRef: RefObject<HTMLDivElement | null>;
}) {
  const reduce = useReducedMotion();
  return (
    <div ref={painelRef} className="relative w-full">
      <m.div
        initial={reduce ? false : { opacity: 0, y: 14 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true, margin: "-60px" }}
        transition={{ type: "spring", stiffness: 120, damping: 20, delay: lado === "esquerda" ? 0 : 0.12 }}
        className="relative w-full rounded-2xl border border-white/80 p-5 backdrop-blur-sm"
        style={{
          background: "linear-gradient(180deg, rgb(255 255 255 / 0.9), rgb(255 255 255 / 0.66))",
          boxShadow:
            "inset 0 1px 0 rgb(255 255 255 / 0.95), 0 1px 2px rgb(11 11 12 / 0.05), 0 22px 40px -26px rgb(11 11 12 / 0.45)",
        }}
      >
        <div className="flex items-center gap-3">
          <span className="-my-2 -ml-2 shrink-0">{icone}</span>
          <div className="min-w-0">
            <p className="text-[0.58rem] font-bold tracking-[0.26em] text-brand-strong uppercase">{zona}</p>
            <h3 className="mt-0.5 font-display text-sm font-bold text-foreground">{titulo}</h3>
          </div>
        </div>
        <dl className="mt-4 flex flex-col divide-y divide-[rgb(11_11_12/0.05)]">
          {linhas.map((linha) => (
            <div key={linha.label} className="flex items-baseline justify-between gap-3 py-2 first:pt-0 last:pb-0">
              <dt className="text-[0.74rem] text-foreground-muted">{linha.label}</dt>
              <dd className="font-display text-lg font-bold text-foreground tabular-nums">
                <Valor valor={linha.valor} chave={linha.chave} demo={demo} />
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 border-t border-[rgb(11_11_12/0.06)] pt-2.5 text-[0.68rem] leading-snug text-foreground-subtle">
          {legenda}
        </p>
      </m.div>
    </div>
  );
}

interface Tracos {
  w: number;
  h: number;
  entrada: { d: string; a: [number, number]; b: [number, number] };
  saida: { d: string; a: [number, number]; b: [number, number] };
}

/** Traço de circuito com cantos arredondados: horizontal, vertical no vão, horizontal até o alvo. */
function tracoEmL(a: [number, number], xVao: number, b: [number, number]): string {
  const [ax, ay] = a;
  const [bx, by] = b;
  const dy = by - ay;
  if (Math.abs(dy) < 2) return `M${ax} ${ay} H${bx}`;
  const r = Math.min(14, Math.abs(dy) / 2, Math.abs(xVao - ax), Math.abs(bx - xVao));
  const sx1 = Math.sign(xVao - ax);
  const sy = Math.sign(dy);
  const sx2 = Math.sign(bx - xVao);
  return [
    `M${ax} ${ay}`,
    `H${xVao - sx1 * r}`,
    `Q${xVao} ${ay} ${xVao} ${ay + sy * r}`,
    `V${by - sy * r}`,
    `Q${xVao} ${by} ${xVao + sx2 * r} ${by}`,
    `H${bx}`,
  ].join(" ");
}

/**
 * Mede painéis, lente e o corpo do MORK e devolve os dois traços. Nulo quando
 * o layout não está lado a lado (empilhado: os conectores verticais assumem).
 */
function useTracos(
  vaso: RefObject<HTMLDivElement | null>,
  entrada: RefObject<HTMLDivElement | null>,
  lente: RefObject<HTMLDivElement | null>,
  saida: RefObject<HTMLDivElement | null>,
): Tracos | null {
  const [tracos, setTracos] = useState<Tracos | null>(null);
  useEffect(() => {
    const v = vaso.current;
    const e = entrada.current;
    const l = lente.current;
    const s = saida.current;
    if (!v || !e || !l || !s) return;
    let quadro = 0;
    const medir = () => {
      cancelAnimationFrame(quadro);
      quadro = requestAnimationFrame(() => {
        const rv = v.getBoundingClientRect();
        const re = e.getBoundingClientRect();
        const rl = l.getBoundingClientRect();
        const rs = s.getBoundingClientRect();
        const mork = l.querySelector('li[data-seat="mork"] [data-corpo]');
        const lado = re.right <= rl.left && rl.right <= rs.left;
        if (!mork || !lado) {
          setTracos(null);
          return;
        }
        const rm = mork.getBoundingClientRect();
        const px = (x: number) => Math.round(x - rv.left);
        const py = (y: number) => Math.round(y - rv.top);
        const morkY = py(rm.top + rm.height / 2);
        // Porta do painel na altura do título (o bloco que nomeia o fluxo).
        const portaE = py(Math.min(re.bottom - 28, re.top + 44));
        const portaS = py(Math.min(rs.bottom - 28, rs.top + 44));
        const aE: [number, number] = [px(re.right) + 8, portaE];
        const bE: [number, number] = [px(rm.left) - 6, morkY];
        const aS: [number, number] = [px(rm.right) + 6, morkY];
        const bS: [number, number] = [px(rs.left) - 8, portaS];
        const vaoE = Math.round((px(re.right) + px(rl.left)) / 2);
        const vaoS = Math.round((px(rl.right) + px(rs.left)) / 2);
        setTracos({
          w: Math.round(rv.width),
          h: Math.round(rv.height),
          entrada: { d: tracoEmL(aE, vaoE, bE), a: aE, b: bE },
          saida: { d: tracoEmL(aS, vaoS, bS), a: aS, b: bS },
        });
      });
    };
    medir();
    const ro = new ResizeObserver(medir);
    for (const el of [v, e, l, s]) ro.observe(el);
    window.addEventListener("resize", medir);
    // Etapa 6: o MORK pode mudar de lugar no "Editar palco"; o traço vai atrás.
    window.addEventListener(EVENTO_POSICOES, medir);
    return () => {
      cancelAnimationFrame(quadro);
      ro.disconnect();
      window.removeEventListener("resize", medir);
      window.removeEventListener(EVENTO_POSICOES, medir);
    };
  }, [vaso, entrada, lente, saida]);
  return tracos;
}

/**
 * Etapa 6, ao vivo: carta enviada de verdade, um envelope pequeno sai do MORK
 * pelo conector até o card "Ações". Um por vez; movimento reduzido: nada (o
 * registro em texto fica na legenda do palco).
 */
function EnvelopeEmTransito({ d }: { d: string }) {
  const caminho = useRef<SVGPathElement>(null);
  const envelope = useRef<SVGGElement>(null);
  const [voo, setVoo] = useState(0);
  useEffect(() => {
    const onEvento = (e: Event) => {
      const det = (e as CustomEvent<DetalheDoEvento>).detail;
      if (det?.palco !== "coluna" || !det.animar || det.evento.tipo !== "carta_enviada") return;
      setVoo((v) => v + 1);
    };
    window.addEventListener(EVENTO_AO_VIVO, onEvento);
    return () => window.removeEventListener(EVENTO_AO_VIVO, onEvento);
  }, []);
  useEffect(() => {
    const p = caminho.current;
    const g = envelope.current;
    if (!voo || !p || !g) return;
    const total = p.getTotalLength();
    const dur = 1800;
    let inicio = 0;
    let quadro = 0;
    const passo = (ts: number) => {
      if (!inicio) inicio = ts;
      const bruto = Math.min(1, (ts - inicio) / dur);
      const t = bruto < 0.5 ? 4 * bruto ** 3 : 1 - (-2 * bruto + 2) ** 3 / 2;
      const q = p.getPointAtLength(t * total);
      g.setAttribute("transform", `translate(${q.x} ${q.y})`);
      g.setAttribute("opacity", String(Math.min(1, bruto * 8, (1 - bruto) * 8)));
      if (bruto < 1) quadro = requestAnimationFrame(passo);
    };
    quadro = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(quadro);
  }, [voo]);
  return (
    <>
      <path ref={caminho} d={d} fill="none" stroke="none" />
      <g ref={envelope} opacity={0} className="fluxo-envelope">
        <rect
          x={-9}
          y={-6.5}
          width={18}
          height={13}
          rx={2.2}
          fill="#fff"
          stroke="rgb(11 11 12 / 0.2)"
          strokeWidth={0.8}
        />
        <path d="M-8 -5.4 L0 1 L8 -5.4" fill="none" stroke="rgb(20 140 70 / 0.9)" strokeWidth={1.2} />
      </g>
    </>
  );
}

/** Demo: as peças do diretor nos dois conectores (resposta entrando, cartas saindo), várias ao mesmo tempo. */
function PecasDoDemo({ entrada, saida }: { entrada: string; saida: string }) {
  const viagens = useDiretor((e) => e.viagens);
  const reduce = useReducedMotion();
  if (reduce) return null;
  return (
    <>
      {viagens
        .filter((v) => v.de === "entrada" || v.para === "acoes")
        .map((v) => (
          <PecaNoTraco
            key={v.id}
            d={v.de === "entrada" ? entrada : saida}
            resposta={v.de === "entrada"}
            saiuEm={v.saiuEm}
            chegaEm={v.chegaEm}
          />
        ))}
    </>
  );
}

function PecaNoTraco({
  d,
  resposta,
  saiuEm,
  chegaEm,
}: {
  d: string;
  resposta: boolean;
  saiuEm: number;
  chegaEm: number;
}) {
  const caminho = useRef<SVGPathElement>(null);
  const peca = useRef<SVGGElement>(null);
  useEffect(() => {
    const p = caminho.current;
    const g = peca.current;
    if (!p || !g) return;
    const total = p.getTotalLength();
    let quadro = 0;
    const passo = () => {
      const bruto = Math.min(1, Math.max(0, (lerDiretor().t - saiuEm) / (chegaEm - saiuEm)));
      const t = bruto < 0.5 ? 2 * bruto * bruto : 1 - (-2 * bruto + 2) ** 2 / 2;
      const q = p.getPointAtLength(t * total);
      g.setAttribute("transform", `translate(${q.x} ${q.y})`);
      g.setAttribute("opacity", String(Math.min(1, bruto * 8, (1 - bruto) * 8)));
      if (bruto < 1) quadro = requestAnimationFrame(passo);
    };
    quadro = requestAnimationFrame(passo);
    return () => cancelAnimationFrame(quadro);
  }, [d, saiuEm, chegaEm]);
  return (
    <>
      <path ref={caminho} d={d} fill="none" stroke="none" />
      <g ref={peca} opacity={0} className="fluxo-envelope">
        {resposta ? (
          <>
            <path
              d="M-11 -9 h22 a4 4 0 0 1 4 4 v7 a4 4 0 0 1 -4 4 h-14 l-5 5 v-5 h-3 a4 4 0 0 1 -4 -4 v-7 a4 4 0 0 1 4 -4z"
              fill="#46eb7e"
            />
            {[-5, 0, 5].map((x) => (
              <circle key={x} cx={x} cy={-1.5} r={1.5} fill="#0b0b0c" />
            ))}
          </>
        ) : (
          <>
            <rect x={-12} y={-8.5} width={24} height={17} rx={2.8} fill="#fff" stroke="rgb(11 11 12 / 0.2)" />
            <path d="M-11 -7 L0 1.6 L11 -7" fill="none" stroke="rgb(20 140 70 / 0.95)" strokeWidth={1.6} />
          </>
        )}
      </g>
    </>
  );
}

export function FluxoDoAgente({
  entrada,
  acoes,
  demo = false,
  children,
}: {
  entrada: { contatos: number; respostas: number };
  acoes: { enviados: number; reunioes: number; tarefas: number };
  /** Modo demonstração: peças e números seguem o diretor (palco-demo.tsx). */
  demo?: boolean;
  /** A lente do Aquário (server component), o cérebro no centro do núcleo. */
  children: ReactNode;
}) {
  const vasoRef = useRef<HTMLDivElement>(null);
  const entradaRef = useRef<HTMLDivElement>(null);
  const lenteRef = useRef<HTMLDivElement>(null);
  const saidaRef = useRef<HTMLDivElement>(null);
  const tracos = useTracos(vasoRef, entradaRef, lenteRef, saidaRef);
  return (
    <LazyMotion features={domAnimation}>
      <style>{FLUXO_CSS}</style>
      {/* O VASO: um vidro só para a máquina inteira. */}
      <div ref={vasoRef} className="aqua-glass relative overflow-hidden rounded-3xl p-5 lg:p-7">
        {/* A luz do núcleo: irradia do cérebro. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(42% 55% at 50% 42%, rgb(70 235 126 / 0.12), transparent 70%), radial-gradient(28% 36% at 10% 30%, rgb(70 235 126 / 0.04), transparent 75%), radial-gradient(28% 36% at 90% 30%, rgb(70 235 126 / 0.04), transparent 75%)",
          }}
        />
        {/* Os conectores: medidos de borda a corpo, atrás do conteúdo (fichas abertas
            passam por cima); encaixes nas pontas, partículas no sentido do fluxo. */}
        {tracos ? (
          <svg
            aria-hidden
            focusable="false"
            className="pointer-events-none absolute inset-0 hidden lg:block"
            width={tracos.w}
            height={tracos.h}
            viewBox={`0 0 ${tracos.w} ${tracos.h}`}
          >
            {[tracos.entrada, tracos.saida].map((t, i) => (
              <g key={i}>
                <path d={t.d} className="fluxo-traco-halo" />
                <path d={t.d} className="fluxo-traco" />
                <Particulas d={t.d} dur={2.6} />
                <Encaixe x={t.a[0]} y={t.a[1]} />
                <Encaixe x={t.b[0]} y={t.b[1]} />
              </g>
            ))}
            {demo ? (
              <PecasDoDemo entrada={tracos.entrada.d} saida={tracos.saida.d} />
            ) : (
              <EnvelopeEmTransito d={tracos.saida.d} />
            )}
          </svg>
        ) : null}

        <div className="relative grid grid-cols-1 items-center gap-5 lg:grid-cols-[minmax(14rem,1fr)_minmax(0,auto)_minmax(14rem,1fr)] lg:gap-10">
          <PainelDoNucleo
            painelRef={entradaRef}
            zona="Entrada de dados"
            lado="esquerda"
            demo={demo}
            icone={<PilhaDeDados />}
            titulo="O que alimenta o time"
            legenda="Leads do Clay, planilhas importadas e a caixa de respostas."
            linhas={[
              { label: "Contatos na base", valor: entrada.contatos, chave: "contatos" },
              { label: "Respostas recebidas", valor: entrada.respostas, chave: "respostas" },
            ]}
          />
          <DutoVertical />
          <div ref={lenteRef} className="flex flex-col items-center">
            <p className="text-[0.58rem] font-bold tracking-[0.26em] text-brand-strong uppercase">Raciocínio</p>
            <div className="mt-2">{children}</div>
          </div>
          <DutoVertical />
          <PainelDoNucleo
            painelRef={saidaRef}
            zona="Ações automatizadas"
            lado="direita"
            demo={demo}
            icone={<EnvelopeDeSaida />}
            titulo="O que o time produz"
            legenda="Disparos na voz do Luigi, follow-ups e agenda; nada sai sem gate humano."
            linhas={[
              { label: "E-mails enviados", valor: acoes.enviados, chave: "enviados" },
              { label: "Reuniões na agenda", valor: acoes.reunioes, chave: "reunioes" },
              { label: "Tarefas concluídas", valor: acoes.tarefas, chave: "tarefas" },
            ]}
          />
        </div>
      </div>
    </LazyMotion>
  );
}
