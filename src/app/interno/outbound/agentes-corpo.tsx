"use client";

import type { CSSProperties, ReactNode } from "react";
import type { SeatSlug } from "@/lib/outbound/team";
import a from "./agentes-corpo.module.css";
import { Caixa, corpo3d as c, Grupo, Placa, Tambor, usePiscada, useMovimentoReduzido } from "./corpo-3d";

/**
 * O time do MORK, cada um no próprio corpo (pedido do Luigi, 2026-12-11, v3):
 * referência de ícone 3D de produto, sóbrio. O que é comum é a linguagem
 * visual: objeto em CSS 3D de verdade (corpo-3d.tsx), luz de cima com brilho
 * especular suave, sombra de contato, cantos arredondados, escala do MORK
 * pequeno. Cor, material e expressão são de cada um, sempre mínimos:
 *
 * - NIX (verbo, redator): máquina de escrever em esmalte verde-sálvia, teclas
 *   pretas com aro cromado; na folha, dois pontos de tinta e uma linha.
 * - THAO (garimpo, leads e ICP): cristal de esmeralda facetado (bipirâmide de
 *   8 faces translúcidas) sobre pedestal de nogueira; dois pontos de luz dentro.
 * - TAY (trato, respostas e CRM): caixa de correio em azul-petróleo fosco,
 *   dois LEDs mornos sobre a fenda de cartas; a bandeira fina de latão sobe
 *   quando há trabalho real.
 * - ZED (forja, engenheiro): módulo industrial laranja com chapas, parafusos,
 *   alça cromada e visor de LED ciano; chave inglesa encostada.
 * - MIRA (mira, leitora cética): lupa de latão escovado com cabo de nogueira;
 *   na lente, a linha de leitura luminosa e dois pontos, sobrancelha num traço.
 *
 * Estados como o MORK no Aquário: `ativo` (status.live) acende a expressão;
 * dormindo, ela apaga e a luz baixa (sem "z" de desenho). No hover/foco do nó
 * (atributo `data-acorda` no ancestral) o rosto acende para a ficha; bandeira
 * e brilho da gema seguem o estado real. Movimento reduzido: sem piscada,
 * respiração, varredura da lente, brilho pulsando ou carro datilografando.
 */

export type SlugDoAgente = Exclude<SeatSlug, "mork">;

/** Retângulo em `--u` dentro de uma face (left, top, largura, altura). */
function em(l: number, t: number, w: number, h: number): CSSProperties {
  const u = (n: number) => `calc(var(--u) * ${n})`;
  return { left: u(l), top: u(t), width: u(w), height: u(h) };
}

// ─── Rostos (SVG vetorial, expressão mínima, um material de luz por agente) ──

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

/** NIX: dois pontos de tinta e uma linha curta na folha; dormindo, só dois traços leves. */
function RostoNix({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 90 60"
      className={a.tinta}
      acordado={
        <>
          {piscando ? (
            <path d="M31 29 h6 M53 29 h6" />
          ) : (
            <>
              <circle cx="34" cy="29" r="2.7" className={a.cheio} />
              <circle cx="56" cy="29" r="2.7" className={a.cheio} />
            </>
          )}
          <path d="M40 40 Q45 42.5 50 40" />
        </>
      }
      sono={<path d="M30 30 h8 M52 30 h8" className={a.apagado} />}
    />
  );
}

/** THAO: dois pontos de luz dentro do cristal. */
function RostoThao({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 40 40"
      className={a.luz}
      acordado={
        piscando ? (
          <path d="M13.5 19 h3 M23.5 19 h3" />
        ) : (
          <>
            <circle cx="15" cy="19" r="1.9" className={a.cheio} />
            <circle cx="25" cy="19" r="1.9" className={a.cheio} />
          </>
        )
      }
      sono={<path d="M13.5 20 h3 M23.5 20 h3" className={a.apagado} />}
    />
  );
}

/** TAY: dois LEDs mornos acima da fenda de cartas; dormindo, os LEDs apagam. */
function RostoTay({ piscando }: { piscando: boolean }) {
  const fenda = <rect x="19" y="36" width="26" height="3.4" rx="1.7" className={a.fenda} />;
  return (
    <Rosto
      viewBox="0 0 64 56"
      acordado={
        <>
          {fenda}
          {piscando ? null : (
            <g className={a.ledMorno}>
              <circle cx="25" cy="23" r="2.3" />
              <circle cx="39" cy="23" r="2.3" />
            </g>
          )}
        </>
      }
      sono={
        <>
          {fenda}
          <g className={a.ledApagado}>
            <circle cx="25" cy="23" r="2.1" />
            <circle cx="39" cy="23" r="2.1" />
          </g>
        </>
      }
    />
  );
}

/** ZED: dois olhos de LED ciano no visor; dormindo, a luz baixa para traços. */
function RostoZed({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 60 34"
      className={a.led}
      acordado={
        piscando ? (
          <path d="M18 17 h6 M36 17 h6" />
        ) : (
          <>
            <rect x="18" y="12" width="6" height="10" rx="3" className={a.cheio} />
            <rect x="36" y="12" width="6" height="10" rx="3" className={a.cheio} />
          </>
        )
      }
      sono={<path d="M18 18 h6 M36 18 h6" className={a.apagado} />}
    />
  );
}

/**
 * MIRA: na lente, a linha de leitura luminosa e dois pontos de luz; a
 * sobrancelha é um traço só, levemente arqueado sobre um deles.
 */
function RostoMira({ piscando }: { piscando: boolean }) {
  return (
    <Rosto
      viewBox="0 0 60 60"
      className={a.retina}
      acordado={
        <>
          <path d="M33 21 Q38.5 17.5 44 20.5" className={a.traco} />
          {piscando ? (
            <path d="M18.5 27 h5 M35.5 27 h5" />
          ) : (
            <>
              <circle cx="21" cy="27" r="1.8" className={a.cheio} />
              <circle cx="38" cy="27" r="1.8" className={a.cheio} />
            </>
          )}
          <g className={a.leitura}>
            <path d="M14 37 h32" className={a.linhaLeitura} />
          </g>
        </>
      }
      sono={<path d="M14 37 h32" className={`${a.linhaLeitura} ${a.apagado}`} />}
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
/** 4 casas: servidor e navegador concordam no style (sem aviso de hidratação). */
const r4 = (n: number) => Math.round(n * 1e4) / 1e4;
const L_TOPO = r4(Math.hypot(H_TOPO, S));
const L_BASE = r4(Math.hypot(H_BASE, S));
const INCL_TOPO = r4((Math.atan(S / H_TOPO) * 180) / Math.PI);
const INCL_BASE = r4((Math.atan(S / H_BASE) * 180) / Math.PI);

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

/** TAY: caixa de correio de desenho limpo, metal azul-petróleo fosco, poste grafite e bandeira fina de latão. */
const CaixaDeCorreio: Corpo = ({ piscando }) => (
  <>
    <Caixa w={3.8} h={0.45} d={3.8} y={7.3} className={a.grafite} />
    <Caixa w={1.3} h={4.4} d={1.3} y={4.9} className={a.grafite} />
    <Caixa w={3.2} h={0.45} d={6.4} y={2.85} className={a.grafite} />
    <Caixa w={8.4} h={3.6} d={9.4} y={0.8} className={a.correio} />
    <Tambor raio={4.2} comprimento={9.4} n={14} de={0} ate={180} espessura={0.35} y={-1} className={a.petroleo} />
    <Placa w={8.5} h={7.8} y={-1.3} z={-4.72} ry={180} className={a.portaTras} />
    <Placa w={8.5} h={7.8} y={-1.3} z={4.75} className={a.porta}>
      <span className={a.puxador} style={em(3.35, 0.7, 1.8, 0.28)} />
      <span className={a.areaRosto} style={em(0.9, 1.6, 6.7, 5.9)}>
        <RostoTay piscando={piscando} />
      </span>
    </Placa>
    <Grupo x={4.28} y={1} z={-2.4}>
      <div className={`${c.grupo} ${a.mastro}`}>
        <Caixa w={0.18} h={3.8} d={0.18} y={-1.9} className={a.cromo} />
        <Caixa w={0.14} h={1.05} d={1.9} y={-3.25} z={1.03} className={a.bandeira} />
      </div>
    </Grupo>
  </>
);

/** ZED: módulo industrial laranja, chapas e parafusos, visor ciano e chave cromada. */
const Robo: Corpo = ({ piscando }) => (
  <>
    <Caixa w={3.8} h={0.9} d={6.2} x={-3.1} y={5.25} className={a.esteira} />
    <Caixa w={3.8} h={0.9} d={6.2} x={3.1} y={5.25} className={a.esteira} />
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
    {/* alça de transporte cromada, como numa caixa de ferramentas de oficina */}
    <Caixa w={0.4} h={1.1} d={0.4} x={-2.6} y={-3.75} className={a.cromo} />
    <Caixa w={0.4} h={1.1} d={0.4} x={2.6} y={-3.75} className={a.cromo} />
    <Caixa w={5.6} h={0.4} d={0.6} y={-4.3} className={a.cromo} />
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

/** MIRA: lupa de latão escovado, cabo de nogueira escura; na lente, a linha de leitura. */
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
  acordado = false,
  className,
}: {
  slug: SlugDoAgente;
  ativo: boolean;
  /** Rosto sempre aceso (ficha viva), sem mudar o resto do estado (bandeira, brilho). */
  acordado?: boolean;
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
      data-acordado={acordado ? "" : undefined}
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
