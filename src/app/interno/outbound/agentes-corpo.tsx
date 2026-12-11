"use client";

import type { CSSProperties, ReactNode } from "react";
import type { SeatSlug } from "@/lib/outbound/team";
import a from "./agentes-corpo.module.css";
import {
  bloco,
  Caixa,
  corpo3d as c,
  Grupo,
  linha,
  OLHOS_FECHADOS,
  Pixels,
  Placa,
  Tambor,
  usePiscada,
  useMovimentoReduzido,
  Zzz,
  type Px,
} from "./corpo-3d";

/**
 * O time do MORK em corpo de objeto retrô (pedido do Luigi, 2026-12-11): cada
 * agente é um objeto de plástico bege em CSS 3D de verdade, com uma telinha de
 * fósforo e rosto em pixel art verde, na mesma grade, cor e brilho do MORK
 * (corpo-3d.tsx). O objeto conta o cargo:
 *
 * - NIX (verbo, redator): máquina de escrever; o rosto é o visor na folha.
 * - THAO (garimpo, leads e ICP): carrinho de mina com uma gema verde em cima.
 * - TAY (trato, respostas e CRM): caixa de correio de poste; a bandeirinha
 *   verde sobe quando há trabalho real.
 * - ZED (forja, engenheiro): caixa de ferramentas com alça de metal e chave.
 * - MIRA (mira, leitora cética): lupa; a lente é a tela, sobrancelha arqueada.
 *
 * Estados como o MORK no Aquário: `ativo` (status.live) mostra o rosto de
 * trabalho; senão o agente dorme, com o rosto de descanso dele e os "z". No
 * hover/foco do nó (atributo `data-acorda` no ancestral) ele acorda para a
 * ficha, só no rosto: a bandeira do TAY e a gema do THAO seguem o estado real.
 * Movimento reduzido: sem piscada, sem respiração, sem brilho pulsando na gema
 * nem carro datilografando.
 */

export type SlugDoAgente = Exclude<SeatSlug, "mork">;

// ─── Rostos (grade 20 x 15 do MORK; a tela mostra a janela x 2..18, y 0..14) ─

interface RostoDoAgente {
  /** Traços fixos do rosto acordado (sobrancelhas). */
  tracos?: Px[];
  olhos: Px[];
  piscada: Px[];
  boca: Px[];
  /** Bochechas em meia-luz. */
  fraco?: Px[];
  /** Rosto de descanso (dormindo), sem os "z". */
  sono: Px[];
  /** Encaixe dos "z" na tela de cada um. */
  zzz: { dx: number; dy: number };
}

const ROSTOS: Record<SlugDoAgente, RostoDoAgente> = {
  // Concentrado na folha: pálpebra baixa, olhar para o teclado, pontinha da língua.
  verbo: {
    tracos: [...linha(3, 5, 8), ...linha(3, 11, 14)],
    olhos: [...bloco(5, 5, 6, 6), ...bloco(11, 5, 12, 6)],
    piscada: [...linha(6, 5, 7), ...linha(6, 11, 13)],
    boca: [...linha(11, 7, 11), ...bloco(10, 12, 11, 12)],
    sono: [...OLHOS_FECHADOS, ...linha(11, 8, 11)],
    zzz: { dx: -1, dy: 0 },
  },
  // Olhos de gema (losangos) e sorriso aberto de quem achou ouro.
  garimpo: {
    olhos: [
      [6, 2],
      ...linha(3, 5, 7),
      ...linha(4, 4, 8),
      ...linha(5, 5, 7),
      [6, 6],
      [13, 2],
      ...linha(3, 12, 14),
      ...linha(4, 11, 15),
      ...linha(5, 12, 14),
      [13, 6],
    ],
    piscada: [...linha(5, 4, 8), ...linha(5, 11, 15)],
    boca: [...linha(10, 7, 12), ...linha(11, 8, 11)],
    sono: [...OLHOS_FECHADOS, [7, 10], [12, 10], ...linha(11, 8, 11)],
    zzz: { dx: -1, dy: 0 },
  },
  // Acolhedor: olhar aberto, sorriso e bochechas.
  trato: {
    olhos: [...bloco(6, 4, 7, 6), ...bloco(12, 4, 13, 6)],
    piscada: [...linha(6, 5, 8), ...linha(6, 11, 14)],
    boca: [[6, 10], [13, 10], ...linha(11, 7, 12)],
    fraco: [...linha(8, 3, 4), ...linha(8, 15, 16)],
    sono: [...OLHOS_FECHADOS, ...linha(11, 8, 11)],
    zzz: { dx: -1, dy: 0 },
  },
  // Focado: um olho aberto, o outro apertado de quem mede a peça; meio sorriso.
  forja: {
    tracos: [...linha(2, 11, 14)],
    olhos: [...bloco(6, 4, 7, 6), ...linha(5, 11, 14)],
    piscada: [...linha(6, 5, 8), ...linha(5, 11, 14)],
    boca: [...linha(11, 7, 11), [12, 10]],
    sono: [...OLHOS_FECHADOS, ...linha(11, 7, 12)],
    zzz: { dx: -1, dy: 0 },
  },
  // Cética e simpática: uma sobrancelha arqueada, "hmm" no canto da boca.
  mira: {
    tracos: [...linha(3, 5, 8), [11, 2], [12, 1], [13, 1], [14, 2]],
    olhos: [...bloco(6, 5, 7, 6), ...bloco(12, 4, 13, 6)],
    piscada: [...linha(6, 5, 8), ...linha(6, 11, 14)],
    boca: [...linha(11, 8, 11), [12, 10]],
    sono: [...OLHOS_FECHADOS, ...linha(11, 8, 11), [12, 10]],
    zzz: { dx: -2, dy: 1 },
  },
};

function Visor({
  rosto,
  piscando,
  className,
  style,
}: {
  rosto: RostoDoAgente;
  piscando: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div className={`${a.visor} ${className ?? ""}`} style={style}>
      <div className={c.tela}>
        <svg viewBox="2 0 16 14" className={`${c.rosto} ${a.rosto}`} aria-hidden focusable="false">
          <g className={a.acordado}>
            {rosto.tracos ? <Pixels px={rosto.tracos} /> : null}
            <Pixels px={piscando ? rosto.piscada : rosto.olhos} />
            <Pixels px={rosto.boca} />
            {rosto.fraco ? <Pixels px={rosto.fraco} className={c.fraco} /> : null}
          </g>
          <g className={a.sono}>
            <Pixels px={rosto.sono} />
            <Zzz dx={rosto.zzz.dx} dy={rosto.zzz.dy} />
          </g>
        </svg>
      </div>
    </div>
  );
}

/** Retângulo em `--u` dentro de uma face (left, top, largura, altura). */
function em(l: number, t: number, w: number, h: number): CSSProperties {
  const u = (n: number) => `calc(var(--u) * ${n})`;
  return { left: u(l), top: u(t), width: u(w), height: u(h) };
}

function Led({ l, t }: { l: number; t: number }) {
  return <span className={a.led} style={{ left: `calc(var(--u) * ${l})`, top: `calc(var(--u) * ${t})` }} />;
}

// ─── Corpos ──────────────────────────────────────────────────────────────────

type Corpo = (p: { rosto: ReactNode }) => ReactNode;

/** NIX: máquina de escrever portátil; a folha no rolo leva o visor. */
const MaquinaDeEscrever: Corpo = ({ rosto }) => (
  <>
    <Caixa
      w={12.4}
      h={2.8}
      d={8}
      y={3.8}
      className={a.maquina}
      frente={
        <>
          <span className={a.marca} style={em(0.9, 0.95, 3, 1)}>
            NIX
          </span>
          <Led l={11} t={1.15} />
        </>
      }
    />
    {/* Teclado em rampa sobre a metade da frente. */}
    <Caixa w={11} h={0.8} d={4} y={2.3} z={1.8} rx={-12} className={a.teclado} />
    {/* Base do carro, atrás. */}
    <Caixa w={12.4} h={1.8} d={3.2} y={1.6} z={-2.4} className={a.carroBase} />
    <div className={a.carro}>
      <Grupo y={0.1} z={-2.4} ry={90}>
        <Tambor raio={0.85} comprimento={12.4} n={10} className={a.borracha} />
      </Grupo>
      <Caixa w={0.8} h={1.7} d={1.7} x={-6.6} y={0.1} z={-2.4} className={a.botaoRolo} />
      <Caixa w={0.8} h={1.7} d={1.7} x={6.6} y={0.1} z={-2.4} className={a.botaoRolo} />
      <Placa w={9.6} h={8} y={-3.6} z={-2.95} rx={6} className={a.folha}>
        {rosto}
        <span className={a.linhaTexto} style={em(0.8, 6.75, 6.4, 0.2)} />
        <span className={a.linhaTexto} style={em(0.8, 7.25, 4.2, 0.2)} />
      </Placa>
    </div>
  </>
);

/** Gema lapidada: placa virada para quem olha (desfaz a pose do palco), sempre nítida. */
function Gema() {
  return (
    <Grupo y={-4.75} ry={22}>
      <Placa w={3.4} h={3} rx={11} className={a.gema}>
        <svg viewBox="0 0 34 30" aria-hidden focusable="false">
          <polygon points="9,2 25,2 33,11 17,29 1,11" fill="#2fcf68" />
          <polygon points="9,2 25,2 28,11 6,11" fill="#9dffbf" />
          <polygon points="11,2 23,2 24,6 10,6" fill="#e9fff0" />
          <polygon points="1,11 6,11 17,29" fill="#5ff093" />
          <polygon points="6,11 17,11 17,29" fill="#46eb7e" />
          <polygon points="17,11 28,11 17,29" fill="#2fcf68" />
          <polygon points="28,11 33,11 17,29" fill="#17a54e" />
          <polygon points="25,2 33,11 28,11" fill="#46eb7e" />
          <polygon points="9,2 1,11 6,11" fill="#c8ffd9" />
        </svg>
      </Placa>
    </Grupo>
  );
}

/** THAO: carrinho de mina nos trilhos, com minério e a gema verde por cima. */
const CarrinhoDeMina: Corpo = ({ rosto }) => (
  <>
    {/* trilhos e dormentes */}
    {[-5, 0, 5].map((x) => (
      <Caixa key={x} w={1.1} h={0.35} d={6.8} x={x} y={6.75} className={a.dormente} />
    ))}
    <Caixa w={15} h={0.35} d={0.5} y={6.4} z={2.2} className={a.metal} />
    <Caixa w={15} h={0.35} d={0.5} y={6.4} z={-2.2} className={a.metal} />
    {/* chassi e rodas */}
    <Caixa w={9.6} h={0.7} d={5.4} y={4.5} className={a.borracha} />
    {[-3.5, 3.5].map((x) =>
      [-2.25, 2.25].map((z) => (
        <Caixa key={`${x}${z}`} w={0.6} h={3.1} d={3.1} x={x} y={4.7} z={z} className={a.roda} />
      )),
    )}
    {/* caçamba */}
    <Caixa
      w={11.6}
      h={7}
      d={7.6}
      y={0.6}
      className={a.cacamba}
      frente={
        <>
          {rosto}
          <Led l={10.35} t={6.1} />
        </>
      }
    />
    <Caixa w={12.2} h={0.8} d={8.2} y={-2.9} className={a.aro} />
    <Gema />
  </>
);

/** TAY: caixa de correio americana num poste curto, bandeirinha na lateral. */
const CaixaDeCorreio: Corpo = ({ rosto }) => (
  <>
    <Caixa w={3.8} h={0.45} d={3.8} y={7.3} className={a.base} />
    <Caixa w={1.4} h={4.4} d={1.4} y={4.9} className={a.poste} />
    <Caixa w={3.2} h={0.45} d={6.4} y={2.85} className={a.poste} />
    <Caixa w={8.4} h={3.6} d={9.4} y={0.8} className={a.correio} />
    <Tambor raio={4.2} comprimento={9.4} n={12} de={0} ate={180} espessura={0.35} y={-1} className={a.correioTeto} />
    <Placa w={8.5} h={7.8} y={-1.3} z={-4.72} ry={180} className={a.portaTras} />
    <Placa w={8.5} h={7.8} y={-1.3} z={4.75} className={a.porta}>
      <span className={a.trinco} style={em(3.65, 0.5, 1.2, 0.5)} />
      {rosto}
      <Led l={7.3} t={7} />
    </Placa>
    <Grupo x={4.28} y={1} z={-2.4}>
      <div className={`${c.grupo} ${a.mastro}`}>
        <Caixa w={0.3} h={3.8} d={0.3} y={-1.9} className={a.metal} />
        <Caixa w={0.22} h={1.4} d={2.2} y={-3.2} z={1.2} className={a.bandeira} />
      </div>
    </Grupo>
  </>
);

/** ZED: caixa de ferramentas com alça de metal; a chave inglesa encostada. */
const CaixaDeFerramentas: Corpo = ({ rosto }) => (
  <>
    <Caixa
      w={12.4}
      h={6.4}
      d={6}
      y={1.8}
      className={a.ferramentas}
      frente={
        <>
          {rosto}
          <Led l={11.1} t={5.6} />
        </>
      }
    />
    <Caixa
      w={12.8}
      h={1.5}
      d={6.4}
      y={-2.15}
      className={a.tampa}
      frente={
        <>
          <span className={a.trava} style={em(1.3, 0.75, 1.2, 1.15)} />
          <span className={a.trava} style={em(10.3, 0.75, 1.2, 1.15)} />
        </>
      }
    />
    <Caixa w={0.55} h={1.6} d={0.55} x={-3.4} y={-3.7} className={a.metal} />
    <Caixa w={0.55} h={1.6} d={0.55} x={3.4} y={-3.7} className={a.metal} />
    <Caixa w={7.4} h={0.6} d={0.9} y={-4.6} className={a.metal} />
    <Caixa w={4.2} h={0.8} d={1.1} y={-4.6} className={a.borracha} />
    <Grupo x={6.5} y={1.7} z={0.8} ry={90}>
      <Placa w={2.4} h={7.6} rz={-16} className={a.chave}>
        <svg viewBox="0 0 24 76" aria-hidden focusable="false">
          <defs>
            <linearGradient id="aco" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0" stopColor="#f3f5f3" />
              <stop offset="0.55" stopColor="#bcc2be" />
              <stop offset="1" stopColor="#848c87" />
            </linearGradient>
          </defs>
          <path
            fill="url(#aco)"
            stroke="#6f7772"
            strokeWidth="0.8"
            d="M8 2h8v9l4 3v9l-4 3v8l-1 34a3.5 3.5 0 0 1-7 0L9 34v-8l-4-3v-9l3-3V2zm2 14v7h4v-7z"
          />
        </svg>
      </Placa>
    </Grupo>
  </>
);

/** MIRA: lupa de cabo bege; a lente é a tela. */
const Lupa: Corpo = ({ rosto }) => (
  <Grupo x={-1.4} y={-1.3} rz={-10}>
    <Grupo rz={-45}>
      <Caixa w={1.8} h={1.4} d={1.6} y={5.1} className={a.colar} frente={<Led l={0.69} t={0.45} />} />
      <Caixa w={1.4} h={4.6} d={1.4} y={8.1} className={a.cabo} />
      <Caixa w={1.6} h={0.6} d={1.6} y={10.6} className={a.colar} />
    </Grupo>
    <Tambor raio={4.5} comprimento={1.3} n={28} espessura={0.5} className={a.aroLupa} />
    <Placa w={9.1} h={9.1} z={-0.66} ry={180} className={a.anel} />
    <Placa w={7.4} h={7.4} z={0.05} className={a.lente}>
      {rosto}
    </Placa>
    <Placa w={9.1} h={9.1} z={0.67} className={a.anel} />
  </Grupo>
);

const CORPOS: Record<SlugDoAgente, { Corpo: Corpo; visor: CSSProperties; className: string }> = {
  verbo: { Corpo: MaquinaDeEscrever, visor: em(0.6, 0.6, 8.4, 6), className: a.nix },
  garimpo: { Corpo: CarrinhoDeMina, visor: em(1.5, 0.85, 8.6, 5.5), className: a.thao },
  trato: { Corpo: CaixaDeCorreio, visor: em(1.05, 2.3, 6.4, 4.7), className: a.tay },
  forja: { Corpo: CaixaDeFerramentas, visor: em(2, 0.6, 8.4, 5.2), className: a.zed },
  mira: { Corpo: Lupa, visor: em(0, 0, 7.4, 7.4), className: `${a.mira} ${a.lenteNua}` },
};

/**
 * Avatar 3D de um agente do time. `px`: lado do palco (o objeto inteiro escala
 * junto). `fase`: desencontra respiração e piscada entre os nós do Aquário.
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
  const { Corpo, visor, className: corpoClasse } = CORPOS[slug];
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
            <Corpo rosto={<Visor rosto={ROSTOS[slug]} piscando={piscando} style={visor} />} />
          </span>
        </span>
      </span>
    </span>
  );
}
