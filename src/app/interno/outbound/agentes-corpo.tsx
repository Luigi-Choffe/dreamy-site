"use client";

import type { CSSProperties, ReactNode } from "react";
import type { SeatSlug } from "@/lib/outbound/team";
import a from "./agentes-corpo.module.css";
import { Caixa, corpo3d as c, Grupo, Placa, Tambor, usePiscada, useMovimentoReduzido } from "./corpo-3d";

/**
 * O time do MORK, cada um no próprio corpo (pedido do Luigi, 2026-12-11, v2):
 * nada de "todos creme com a mesma telinha". O que é comum é só a linguagem
 * visual: objeto em CSS 3D de verdade (corpo-3d.tsx), luz de cima com brilho
 * especular suave, sombra de contato, cantos arredondados, escala parecida com
 * a do MORK pequeno. Cor, material e rosto são de cada um:
 *
 * - NIX (verbo, redator): máquina de escrever em esmalte verde-sálvia, teclas
 *   pretas com aro cromado; o rosto é desenhado a tinta na folha.
 * - THAO (garimpo, leads e ICP): cristal de esmeralda facetado (bipirâmide de
 *   8 faces translúcidas) sobre um pedestal de nogueira; rosto luminoso dentro.
 * - TAY (trato, respostas e CRM): caixa de correio de metal vermelho-tomate,
 *   poste grafite, olhos de botão esmaltados; a bandeirinha amarela sobe
 *   quando há trabalho real.
 * - ZED (forja, engenheiro): robozinho industrial laranja, chapas e parafusos,
 *   visor de vidro escuro com olhos de LED ciano, chave inglesa cromada.
 * - MIRA (mira, leitora cética): lupa de latão polido com cabo de madeira
 *   escura; atrás da lente azulada, um olho grande de sobrancelha arqueada.
 *
 * Estados como o MORK no Aquário: `ativo` (status.live) mostra o rosto de
 * trabalho; senão o agente dorme, com o rosto de descanso dele e os "z". No
 * hover/foco do nó (atributo `data-acorda` no ancestral) ele acorda para a
 * ficha, só no rosto: a bandeira do TAY e o brilho da gema seguem o estado
 * real. Movimento reduzido: sem piscada, sem respiração, sem brilho pulsando
 * nem carro datilografando.
 */

export type SlugDoAgente = Exclude<SeatSlug, "mork">;

/** Retângulo em `--u` dentro de uma face (left, top, largura, altura). */
function em(l: number, t: number, w: number, h: number): CSSProperties {
  const u = (n: number) => `calc(var(--u) * ${n})`;
  return { left: u(l), top: u(t), width: u(w), height: u(h) };
}

// ─── Rostos (SVG vetorial, um estilo por agente) ─────────────────────────────

/** Os "z" de quem dorme, no traço de cada um. */
function Zs({ x, y, s = 1, className }: { x: number; y: number; s?: number; className?: string }) {
  const z = (dx: number, dy: number, k: number) => `M${x + dx} ${y + dy}h${3 * k}l${-3 * k} ${3 * k}h${3 * k}`;
  return (
    <g className={className} fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path className={c.zzz} d={z(0, 3 * s, 0.8 * s)} />
      <path className={`${c.zzz} ${c.zzz2}`} d={z(3.6 * s, -1 * s, 1.1 * s)} />
    </g>
  );
}

/** Acordado e dormindo no mesmo SVG: o CSS mostra um ou outro (e acorda no hover do nó). */
function Rosto({
  viewBox,
  acordado,
  sono,
  className,
}: {
  viewBox: string;
  acordado: ReactNode;
  sono: ReactNode;
  className?: string;
}) {
  return (
    <svg viewBox={viewBox} className={`${a.rosto} ${className ?? ""}`} aria-hidden focusable="false">
      <g className={a.acordado}>{acordado}</g>
      <g className={a.sono}>{sono}</g>
    </svg>
  );
}

/** NIX: traço de tinta na folha; olhar baixo de quem escreve, pontinha da língua. */
function RostoNix({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 90 60"
      className={a.tinta}
      acordado={
        <>
          <path d="M23 18 Q29 15 35 17.5 M67 18 Q61 15 55 17.5" />
          {piscando ? (
            <path d="M25 29 h10 M55 29 h10" />
          ) : (
            <>
              <ellipse cx="30" cy="29" rx="3.6" ry="5" className={a.cheio} />
              <ellipse cx="60" cy="29" rx="3.6" ry="5" className={a.cheio} />
            </>
          )}
          <path d="M35 42 Q45 49 55 42" />
          <path d="M50 45.5 q3 5 6 0" className={a.lingua} />
        </>
      }
      sono={
        <>
          <path d="M24 29 Q30 34 36 29 M54 29 Q60 34 66 29" />
          <path d="M40 43 Q45 46 50 43" />
          <Zs x={70} y={6} s={1.6} />
        </>
      }
    />
  );
}

/** THAO: luz dentro do cristal; olhos de brilho, sorriso aberto. */
function RostoThao({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 40 40"
      className={a.luz}
      acordado={
        <>
          {piscando ? (
            <path d="M11 17 h5 M24 17 h5" />
          ) : (
            <>
              <rect x="11.5" y="12.5" width="4" height="7" rx="2" className={a.cheio} />
              <rect x="24.5" y="12.5" width="4" height="7" rx="2" className={a.cheio} />
            </>
          )}
          <path d="M14 25 Q20 31 26 25" />
        </>
      }
      sono={
        <>
          <path d="M11 18 Q13.5 20.5 16 18 M24 18 Q26.5 20.5 29 18" />
          <path d="M18 26 h4" />
          <Zs x={29} y={4} s={1.1} />
        </>
      }
    />
  );
}

/** TAY: olhos de botão esmaltados na porta vermelha, sorriso de quem atende. */
function RostoTay({ piscando }: { piscando: boolean }) {
  const botao = (cx: number) => (
    <g key={cx}>
      <circle cx={cx} cy="24" r="10" className={a.botaoAro} />
      <circle cx={cx} cy="24" r="8.2" className={a.esmalte} />
    </g>
  );
  return (
    <Rosto
      viewBox="0 0 64 56"
      className={a.tayRosto}
      acordado={
        <>
          {botao(20)}
          {botao(44)}
          {piscando ? (
            <path d="M13 24 h14 M37 24 h14" className={a.tracoEscuro} />
          ) : (
            <>
              <circle cx="21.5" cy="25.5" r="4" className={a.pupila} />
              <circle cx="45.5" cy="25.5" r="4" className={a.pupila} />
              <circle cx="23" cy="23.6" r="1.3" className={a.reflexo} />
              <circle cx="47" cy="23.6" r="1.3" className={a.reflexo} />
            </>
          )}
          <path d="M24 41 Q32 48 40 41" className={a.tracoEscuro} />
        </>
      }
      sono={
        <>
          {botao(20)}
          {botao(44)}
          <path d="M13.5 24 Q20 29 26.5 24 M37.5 24 Q44 29 50.5 24" className={a.tracoEscuro} />
          <path d="M28 43 h8" className={a.tracoEscuro} />
          <Zs x={52} y={2} s={1.3} className={a.zClaro} />
        </>
      }
    />
  );
}

/** ZED: olhos de LED ciano no visor; dormindo, o LED baixa para traços. */
function RostoZed({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 60 34"
      className={a.led}
      acordado={
        <>
          {piscando ? (
            <path d="M15 14 h9 M36 14 h9" />
          ) : (
            <>
              <rect x="15" y="7" width="9" height="12" rx="3" className={a.cheio} />
              <rect x="36" y="7" width="9" height="12" rx="3" className={a.cheio} />
            </>
          )}
          <path d="M23 25 Q30 29 37 25" />
        </>
      }
      sono={
        <>
          <path d="M15 15 h9 M36 15 h9" />
          <path d="M27 25 h6" />
          <Zs x={48} y={1} s={1.1} />
        </>
      }
    />
  );
}

/** MIRA: um olho grande atrás da lente; pálpebra meio baixa, sobrancelha arqueada. */
function RostoMira({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 60 60"
      className={a.olhoMira}
      acordado={
        <>
          <path d="M14 17 Q31 3 47 14" className={a.sobrancelha} />
          {piscando ? (
            <path d="M12 33 Q30 40 48 33" className={a.palpebra} />
          ) : (
            <>
              <ellipse cx="30" cy="33" rx="18" ry="12" className={a.esclera} />
              <circle cx="31" cy="34" r="8.5" className={a.iris} />
              <circle cx="31" cy="34" r="4" className={a.pupila} />
              <circle cx="34" cy="31" r="1.8" className={a.reflexo} />
              {/* pálpebra de cima, meio baixa: o "hmm" cético */}
              <path d="M11 30 Q30 18 49 30 L49 26 Q30 12 11 26 Z" className={a.palpebraCheia} />
              <path d="M11 30 Q30 18 49 30" className={a.palpebra} />
            </>
          )}
        </>
      }
      sono={
        <>
          <path d="M15 21 Q31 13 46 19" className={a.sobrancelha} />
          <path d="M12 33 Q30 42 48 33" className={a.palpebra} />
          <path d="M18 37 l-2 3 M26 39 l-1 3.4 M34 39 l1 3.4 M42 37 l2 3" className={a.palpebra} />
          <Zs x={46} y={4} s={1.2} className={a.zEscuro} />
        </>
      }
    />
  );
}

// ─── Corpos ──────────────────────────────────────────────────────────────────

type Corpo = (p: { piscando: boolean }) => ReactNode;

/** NIX: máquina de escrever portátil em esmalte verde-sálvia; o rosto está na folha. */
const MaquinaDeEscrever: Corpo = ({ piscando }) => (
  <>
    <Caixa
      w={12.4}
      h={2.8}
      d={8}
      y={3.8}
      className={a.esmalteVerde}
      frente={
        <span className={a.plaquinha} style={em(4.7, 0.85, 3, 1.05)}>
          NIX
        </span>
      }
    />
    <Caixa w={11} h={0.8} d={4} y={2.3} z={1.8} rx={-12} className={a.teclado} />
    <Caixa w={12.4} h={1.8} d={3.2} y={1.6} z={-2.4} className={a.esmalteVerde} />
    <div className={a.carro}>
      <Grupo y={0.1} z={-2.4} ry={90}>
        <Tambor raio={0.85} comprimento={12.4} n={10} className={a.rolo} />
      </Grupo>
      <Caixa w={0.8} h={1.8} d={1.8} x={-6.6} y={0.1} z={-2.4} className={a.botaoCromo} />
      <Caixa w={0.8} h={1.8} d={1.8} x={6.6} y={0.1} z={-2.4} className={a.botaoCromo} />
      <Placa w={9.4} h={7.8} y={-3.5} z={-2.95} rx={6} className={a.folha}>
        <span className={a.areaRosto} style={em(0.6, 0.15, 8.2, 5.2)}>
          <RostoNix piscando={piscando} />
        </span>
        <span className={a.linhaTexto} style={em(1.2, 6.3, 6.6, 0.18)} />
        <span className={a.linhaTexto} style={em(1.2, 6.8, 4.4, 0.18)} />
      </Placa>
    </div>
  </>
);

/** Faces da bipirâmide do cristal: 4 de cima (topo alto) e 4 de baixo (ponta curta). */
const S = 3.4; // meia aresta do "equador" quadrado
const H_TOPO = 6;
const H_BASE = 3.2;
const L_TOPO = Math.hypot(H_TOPO, S);
const L_BASE = Math.hypot(H_BASE, S);
const INCL_TOPO = (Math.atan(S / H_TOPO) * 180) / Math.PI;
const INCL_BASE = (Math.atan(S / H_BASE) * 180) / Math.PI;

/** THAO: cristal de esmeralda facetado sobre pedestal de nogueira, com luz por dentro. */
const Cristal: Corpo = ({ piscando }) => (
  <>
    {/* pedestal: cilindro de madeira (tambor de eixo vertical) com tampo de anéis */}
    <Grupo y={5} rx={90}>
      <Tambor raio={2.9} comprimento={1.6} n={18} className={a.madeira} />
    </Grupo>
    <Placa w={5.8} h={5.8} y={4.2} rx={90} className={a.tampoMadeira} />
    {/* o cristal, girado 45 graus: uma aresta aponta para quem olha */}
    <div className={a.cristal}>
      <Grupo y={0.9} ry={45}>
        {[0, 1, 2, 3].map((i) => (
          <Grupo key={`t${i}`} ry={i * 90}>
            <Placa
              w={2 * S}
              h={L_TOPO}
              y={-H_TOPO / 2}
              z={S / 2}
              rx={INCL_TOPO}
              className={`${a.faceta} ${a.facetaTopo}`}
              style={{ "--f": i } as CSSProperties}
            />
            <Placa
              w={2 * S}
              h={L_BASE}
              y={H_BASE / 2}
              z={S / 2}
              rx={-INCL_BASE}
              className={`${a.faceta} ${a.facetaBase}`}
              style={{ "--f": i } as CSSProperties}
            />
          </Grupo>
        ))}
      </Grupo>
      {/* a luz de dentro, virada para quem olha (desfaz a pose do palco) */}
      <Grupo y={-0.4} ry={22}>
        <Placa w={5.2} h={5.2} z={1.4} rx={11} className={a.miolo}>
          <RostoThao piscando={piscando} />
        </Placa>
      </Grupo>
    </div>
  </>
);

/** TAY: caixa de correio americana de metal vermelho, poste grafite, bandeirinha amarela. */
const CaixaDeCorreio: Corpo = ({ piscando }) => (
  <>
    <Caixa w={3.8} h={0.45} d={3.8} y={7.3} className={a.grafite} />
    <Caixa w={1.3} h={4.4} d={1.3} y={4.9} className={a.grafite} />
    <Caixa w={3.2} h={0.45} d={6.4} y={2.85} className={a.grafite} />
    <Caixa w={8.4} h={3.6} d={9.4} y={0.8} className={a.correio} />
    <Tambor raio={4.2} comprimento={9.4} n={14} de={0} ate={180} espessura={0.35} y={-1} className={a.vermelho} />
    <Placa w={8.5} h={7.8} y={-1.3} z={-4.72} ry={180} className={a.portaTras} />
    <Placa w={8.5} h={7.8} y={-1.3} z={4.75} className={a.porta}>
      <span className={a.trinco} style={em(3.65, 0.6, 1.2, 0.5)} />
      <span className={a.areaRosto} style={em(0.9, 1.6, 6.7, 5.9)}>
        <RostoTay piscando={piscando} />
      </span>
    </Placa>
    <Grupo x={4.28} y={1} z={-2.4}>
      <div className={`${c.grupo} ${a.mastro}`}>
        <Caixa w={0.3} h={3.8} d={0.3} y={-1.9} className={a.cromo} />
        <Caixa w={0.24} h={1.5} d={2.3} y={-3.2} z={1.25} className={a.bandeira} />
      </div>
    </Grupo>
  </>
);

/** ZED: robozinho de caixa industrial laranja, visor ciano e chave cromada. */
const Robo: Corpo = ({ piscando }) => (
  <>
    <Caixa w={4.2} h={1.2} d={6.6} x={-3.1} y={5.4} className={a.esteira} />
    <Caixa w={4.2} h={1.2} d={6.6} x={3.1} y={5.4} className={a.esteira} />
    <Caixa
      w={11}
      h={8.2}
      d={7}
      y={0.7}
      className={a.laranja}
      frente={
        <>
          <span className={a.visorZed} style={em(1.2, 1.2, 8.6, 4.9)}>
            <RostoZed piscando={piscando} />
          </span>
          <span className={a.grelha} style={em(3.4, 6.65, 4.2, 0.9)} />
        </>
      }
      dir={<span className={a.chapa} style={em(1.1, 1.3, 4.8, 5.6)} />}
    />
    {/* antena com bolinha de LED */}
    <Caixa w={0.3} h={1.9} d={0.3} x={2.8} y={-4.3} className={a.cromo} />
    <Caixa w={1} h={1} d={1} x={2.8} y={-5.5} className={a.bolinha} />
    <Caixa w={3.6} h={0.6} d={2.4} x={-2.2} y={-3.7} className={a.laranjaEscuro} />
    <Grupo x={5.6} y={1.6} z={1} ry={90}>
      <Placa w={2.4} h={7.6} rz={-16} className={a.chave}>
        <svg viewBox="0 0 24 76" aria-hidden focusable="false">
          <defs>
            <linearGradient id="cromo-chave" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#ffffff" />
              <stop offset="0.35" stopColor="#d9dee1" />
              <stop offset="0.6" stopColor="#8a949a" />
              <stop offset="1" stopColor="#c9d0d4" />
            </linearGradient>
          </defs>
          <path
            fill="url(#cromo-chave)"
            stroke="#5d676d"
            strokeWidth="0.8"
            d="M8 2h8v9l4 3v9l-4 3v8l-1 34a3.5 3.5 0 0 1-7 0L9 34v-8l-4-3v-9l3-3V2zm2 14v7h4v-7z"
          />
        </svg>
      </Placa>
    </Grupo>
  </>
);

/** MIRA: lupa de latão polido, cabo de madeira escura; atrás da lente, o olho. */
const Lupa: Corpo = ({ piscando }) => (
  <Grupo x={-1.4} y={-1.3} rz={-10}>
    <Grupo rz={-45}>
      <Caixa w={1.8} h={1.4} d={1.6} y={5.1} className={a.latao} />
      <Caixa w={1.5} h={4.6} d={1.5} y={8.1} className={a.caboMadeira} />
      <Caixa w={1.7} h={0.6} d={1.7} y={10.6} className={a.latao} />
    </Grupo>
    <Tambor raio={4.5} comprimento={1.3} n={28} espessura={0.5} className={a.latao} />
    <Placa w={9.1} h={9.1} z={-0.66} ry={180} className={a.anelLatao} />
    <Placa w={7.4} h={7.4} z={-0.25} className={a.fundoLente}>
      <RostoMira piscando={piscando} />
    </Placa>
    <Placa w={7.4} h={7.4} z={0.3} className={a.vidro} />
    <Placa w={9.1} h={9.1} z={0.67} className={a.anelLatao} />
  </Grupo>
);

const CORPOS: Record<SlugDoAgente, { Corpo: Corpo; className: string }> = {
  verbo: { Corpo: MaquinaDeEscrever, className: a.nix },
  garimpo: { Corpo: Cristal, className: a.thao },
  trato: { Corpo: CaixaDeCorreio, className: a.tay },
  forja: { Corpo: Robo, className: a.zed },
  mira: { Corpo: Lupa, className: a.mira },
};

/**
 * Avatar 3D de um agente do time. `px`: lado do palco (o objeto inteiro escala
 * junto). `fase`: desencontra respiração e brilhos entre os nós do Aquário.
 */
export function AgenteCorpo({
  slug,
  ativo,
  px = 56,
  rotulo,
  fase = 0,
  className,
}: {
  slug: SlugDoAgente;
  ativo: boolean;
  px?: number;
  /** Nome para leitor de tela; sem ele o avatar é decorativo (o nó já se apresenta). */
  rotulo?: string;
  fase?: number;
  className?: string;
}) {
  const reduzido = useMovimentoReduzido();
  const piscando = usePiscada(!reduzido);
  const { Corpo, className: corpoClasse } = CORPOS[slug];
  const estilo = { "--u": `${px / 15}px`, "--fase": `${fase * -1.7}s` } as CSSProperties;
  return (
    <span
      className={`${a.raiz} ${corpoClasse} ${className ?? ""}`}
      data-agente={slug}
      data-estado={ativo ? "ativo" : "dormindo"}
      style={estilo}
      {...(rotulo ? { role: "img", "aria-label": rotulo } : { "aria-hidden": true })}
    >
      <span className={c.palco}>
        <span className={c.sombra} />
        <span className={c.objeto}>
          <span className={c.corpo}>
            <Corpo piscando={piscando} />
          </span>
        </span>
      </span>
    </span>
  );
}
