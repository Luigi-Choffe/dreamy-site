"use client";

import type { CSSProperties } from "react";
import { Caixa, corpo3d as c, Grupo, Placa, Tambor } from "../corpo-3d";
import o from "./objetos-fluxo.module.css";

/**
 * Os ícones dos painéis do palco "Como o time trabalha", na mesma família dos
 * agentes do Aquário (corpo-3d.tsx): objeto em CSS 3D de verdade, luz de cima,
 * sombra de contato. Entrada = pilha de discos de dados em esmalte menta;
 * ações = envelope de papel com o selo de saída verde. Decorativos (o título
 * do painel já diz o que são).
 */

function Palco({ px, children, className }: { px: number; children: React.ReactNode; className?: string }) {
  return (
    <span aria-hidden className={`${o.raiz} ${className ?? ""}`} style={{ "--u": `${px / 15}px` } as CSSProperties}>
      <span className={c.palco}>
        <span className={c.sombra} />
        <span className={c.objeto}>
          <span className={c.corpo}>{children}</span>
        </span>
      </span>
    </span>
  );
}

/** Um disco da pilha: cilindro baixo de eixo vertical com tampo. */
function Disco({ y, claro }: { y: number; claro?: boolean }) {
  return (
    <>
      <Grupo y={y} rx={90}>
        <Tambor raio={5} comprimento={2.2} n={16} className={claro ? o.discoClaro : o.disco} />
      </Grupo>
      <Placa w={10} h={10} y={y - 1.1} rx={90} className={claro ? o.tampoClaro : o.tampo} />
    </>
  );
}

/** Entrada de dados: três discos empilhados (a base que alimenta o time). */
export function PilhaDeDados({ px = 44 }: { px?: number }) {
  return (
    <Palco px={px} className={o.pilha}>
      <Disco y={4} />
      <Disco y={1.2} />
      <Disco y={-1.6} claro />
    </Palco>
  );
}

/** Ações automatizadas: envelope de papel com o selo verde de saída. */
export function EnvelopeDeSaida({ px = 44 }: { px?: number }) {
  return (
    <Palco px={px} className={o.saida}>
      <Caixa w={11.6} h={7.6} d={1.2} y={0.6} className={o.envelope} frente={<span className={o.aba} />} />
      <Grupo x={4.6} y={-2.6} z={1.2}>
        <Placa w={4.6} h={4.6} className={o.selo}>
          <svg viewBox="0 0 24 24" aria-hidden focusable="false">
            <path d="M7 17 17 7M9.5 7H17v7.5" />
          </svg>
        </Placa>
      </Grupo>
    </Palco>
  );
}
