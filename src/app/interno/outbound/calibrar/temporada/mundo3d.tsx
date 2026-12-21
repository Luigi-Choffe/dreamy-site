"use client";

import { useEffect, useRef, useState } from "react";
import { periodoDaHora, type DadosDoPalco } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { carregarPalco } from "./cinema";
import { FOCO } from "./comum";
import m from "./mundo.module.css";

/**
 * O DIORAMA 3D da janela grande do mundo (docs/TEMPORADAS.md): a vila em low
 * poly, para girar e aproximar. Arrastar gira, rolar ou pinçar aproxima, dois
 * cliques numa construção chegam perto e mostram o nome; no teclado, as setas
 * giram e inclinam, + e - aproximam, 0 volta para a vista geral. O motor 3D
 * (three) só é baixado quando esta janela abre. Se o contexto se perder, quem
 * chamou volta para a vista 2D.
 */

type Diorama = ReturnType<Awaited<ReturnType<typeof carregarPalco>>["criarDiorama"]>;

export function Diorama3D({
  dados,
  rotulo,
  parado,
  foco,
  aoFocar,
  aoFalhar,
}: {
  dados: DadosDoPalco;
  rotulo: string;
  /** Movimento reduzido: sem giro automático nem passeio; só redesenha quando ela mexe. */
  parado: boolean;
  /** A construção em foco (id), escolhida na lista ao lado ou com dois cliques. */
  foco: string | null;
  aoFocar: (id: string | null) => void;
  /** Sem motor ou sem contexto: a janela mostra a vista 2D. */
  aoFalhar: () => void;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const lonaRef = useRef<HTMLCanvasElement>(null);
  const dioramaRef = useRef<Diorama | null>(null);
  const [pronto, setPronto] = useState(false);
  const falharRef = useRef(aoFalhar);
  const focarRef = useRef(aoFocar);
  const dadosRef = useRef(dados);
  useEffect(() => {
    falharRef.current = aoFalhar;
    focarRef.current = aoFocar;
    dadosRef.current = dados;
  });
  /** Parado, o laço não roda: cada gesto pede um quadro. */
  const redesenhar = () => {
    if (parado) dioramaRef.current?.quadro(performance.now());
  };

  useEffect(() => {
    let vivo = true;
    let pararLaco: (() => void) | undefined;
    const inicio = performance.now();
    void carregarPalco()
      .then((motor) => {
        const lona = lonaRef.current;
        const area = areaRef.current;
        if (!vivo || !lona || !area) return;
        const { width, height } = area.getBoundingClientRect();
        const diorama = motor.criarDiorama(lona, dadosRef.current, {
          largura: Math.max(1, width),
          altura: Math.max(1, height),
          pixelRatio: window.devicePixelRatio,
          periodo: periodoDaHora(new Date().getHours()),
          sombras: width < 700 ? "nenhuma" : "media",
          parado,
          aoPerder: () => falharRef.current(),
        });
        dioramaRef.current = diorama;
        diorama.quadro(performance.now());
        lona.dataset.primeiroQuadroMs = String(Math.round(performance.now() - inicio));
        setPronto(true);
        if (parado) void diorama.pronto.then(() => vivo && diorama.quadro(performance.now()));
        else pararLaco = motor.criarLaco((ms) => diorama.quadro(ms));
      })
      .catch(() => falharRef.current());
    const medir = new ResizeObserver(() => {
      const area = areaRef.current;
      const diorama = dioramaRef.current;
      if (!area || !diorama) return;
      const { width, height } = area.getBoundingClientRect();
      diorama.redimensionar(Math.max(1, width), Math.max(1, height));
      diorama.quadro(performance.now());
    });
    if (areaRef.current) medir.observe(areaRef.current);
    return () => {
      vivo = false;
      medir.disconnect();
      pararLaco?.();
      dioramaRef.current?.descartar();
      dioramaRef.current = null;
    };
    // Monta uma vez por janela aberta: a vila não muda com a janela aberta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // O foco vem de fora (lista ao lado) ou daqui (dois cliques).
  useEffect(() => {
    if (!pronto) return;
    dioramaRef.current?.focar(foco ?? undefined);
    if (parado) dioramaRef.current?.quadro(performance.now());
  }, [foco, pronto, parado]);

  // Rolar aproxima (precisa de um ouvinte não passivo para segurar a rolagem da janela).
  useEffect(() => {
    const area = areaRef.current;
    if (!area) return;
    const rolar = (e: WheelEvent) => {
      if (!dioramaRef.current) return;
      e.preventDefault();
      dioramaRef.current.aproximar(Math.exp(e.deltaY * 0.0012));
      if (parado) dioramaRef.current.quadro(performance.now());
    };
    area.addEventListener("wheel", rolar, { passive: false });
    return () => area.removeEventListener("wheel", rolar);
  }, [parado]);

  // Arrastar gira; dois dedos pinçam.
  const dedos = useRef(new Map<number, { x: number; y: number }>());
  const pinca = useRef(0);
  const nomeEmFoco = foco ? dados.construcoes.find((x) => x.id === foco)?.nome : undefined;

  return (
    <div
      ref={areaRef}
      role="group"
      tabIndex={0}
      aria-label={rotulo}
      data-diorama-3d={pronto ? "pronto" : "carregando"}
      className={cn(m.palco3d, FOCO)}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        pinca.current = 0;
      }}
      onPointerMove={(e) => {
        const antes = dedos.current.get(e.pointerId);
        if (!antes || !dioramaRef.current) return;
        dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (dedos.current.size >= 2) {
          const [a, b] = [...dedos.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
          const distancia = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinca.current > 0 && distancia > 0) dioramaRef.current.aproximar(pinca.current / distancia);
          pinca.current = distancia;
        } else {
          dioramaRef.current.girar(-(e.clientX - antes.x) * 0.008, (e.clientY - antes.y) * 0.006);
        }
        redesenhar();
      }}
      onPointerUp={(e) => {
        dedos.current.delete(e.pointerId);
        pinca.current = 0;
      }}
      onPointerCancel={(e) => {
        dedos.current.delete(e.pointerId);
        pinca.current = 0;
      }}
      onDoubleClick={(e) => {
        const caixa = e.currentTarget.getBoundingClientRect();
        const id = dioramaRef.current?.apontar(
          ((e.clientX - caixa.left) / caixa.width) * 2 - 1,
          -(((e.clientY - caixa.top) / caixa.height) * 2 - 1),
        );
        focarRef.current(id ?? null);
      }}
      onKeyDown={(e) => {
        const d = dioramaRef.current;
        if (!d) return;
        const passos: Record<string, () => void> = {
          ArrowLeft: () => d.girar(-0.22, 0),
          ArrowRight: () => d.girar(0.22, 0),
          ArrowUp: () => d.girar(0, 0.1),
          ArrowDown: () => d.girar(0, -0.1),
          "+": () => d.aproximar(0.85),
          "=": () => d.aproximar(0.85),
          "-": () => d.aproximar(1.18),
          "0": () => focarRef.current(null),
          Home: () => focarRef.current(null),
        };
        const passo = passos[e.key];
        if (!passo) return;
        e.preventDefault();
        e.stopPropagation();
        passo();
        if (e.key === "0" || e.key === "Home") d.focar(undefined);
        redesenhar();
      }}
    >
      <canvas ref={lonaRef} aria-hidden className={cn(m.lona3d, pronto && m.lona3dPronta)} />
      <div aria-hidden className={m.vinheta3d} />
      {pronto ? null : (
        <p aria-hidden className={m.aviso3d}>
          Montando o mundo...
        </p>
      )}
      {nomeEmFoco ? (
        <p data-diorama-foco="" className={m.foco3d}>
          <span>{nomeEmFoco}</span>
          <button type="button" onClick={() => aoFocar(null)} className={cn(m.botao3d, FOCO)}>
            Ver tudo
          </button>
        </p>
      ) : null}
    </div>
  );
}
