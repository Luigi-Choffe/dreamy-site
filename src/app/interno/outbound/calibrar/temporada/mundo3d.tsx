"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { periodoDaHora, type DadosDoPalco } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { carregarPalco } from "./cinema";
import { FOCO } from "./comum";
import m from "./mundo.module.css";

/**
 * O DIORAMA 3D da janela grande do mundo (docs/TEMPORADAS.md): a vila em low
 * poly, para girar, aproximar e mexer. Arrastar gira, rolar ou pinçar
 * aproxima; o mouse em cima de qualquer coisa a realça e um clique a escolhe.
 * No teclado, as setas giram e inclinam, + e - aproximam, 0 volta para a vista
 * geral. O motor 3D (three) só é baixado quando esta janela abre. Se o
 * contexto se perder, quem chamou volta para a vista 2D.
 */

type Palco = Awaited<ReturnType<typeof carregarPalco>>;
export type Diorama = ReturnType<Palco["criarDiorama"]>;
export type RefDaVila = NonNullable<ReturnType<Diorama["apontar"]>>;
export type PresentesNaVila = Parameters<Diorama["atualizar"]>[0];

const mesma = (a: RefDaVila | undefined, b: RefDaVila | undefined) => a?.ref === b?.ref && a?.indice === b?.indice;

export function Diorama3D({
  dados,
  rotulo,
  parado,
  cor,
  presentes,
  aoNaoCaber,
  aoPronto,
  aoApontar,
  aoClicar,
  aoDesenhar,
  aoFalhar,
  children,
}: {
  dados: DadosDoPalco;
  rotulo: string;
  /** Movimento reduzido: sem giro automático, passeio, gesto nem aproximação; só redesenha quando ela mexe. */
  parado: boolean;
  /** A cor da casa dela: o aro de quem está sob o mouse. */
  cor?: string;
  /** Jogo: quem está na vila agora (personagens e adereços entram e saem sem remontar a cena). */
  presentes?: PresentesNaVila;
  /** Nasceu uma coisa que não cabe na ilha montada: quem usa remonta a cena com os dados de agora. */
  aoNaoCaber?: () => void;
  /** A cena ficou pronta (ou foi desmontada, com `null`). */
  aoPronto?: (diorama: Diorama | null) => void;
  /** O mouse entrou numa coisa da vila (ou saiu de todas). */
  aoApontar?: (ref: RefDaVila | undefined) => void;
  /** Clique (sem arrastar) numa coisa da vila, ou no vazio. */
  aoClicar?: (ref: RefDaVila | undefined) => void;
  /** Depois de cada quadro: a hora de reposicionar o HTML ancorado na vila. */
  aoDesenhar?: () => void;
  /** Sem motor ou sem contexto: a janela mostra a vista 2D. */
  aoFalhar: () => void;
  /** O que fica por cima do canvas (etiqueta, marcadores, balão). */
  children?: ReactNode;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const lonaRef = useRef<HTMLCanvasElement>(null);
  const dioramaRef = useRef<Diorama | null>(null);
  const [pronto, setPronto] = useState(false);
  const [sobre, setSobre] = useState(false);
  const refs = useRef({ aoFalhar, aoPronto, aoApontar, aoClicar, aoDesenhar, aoNaoCaber, dados, presentes });
  useEffect(() => {
    refs.current = { aoFalhar, aoPronto, aoApontar, aoClicar, aoDesenhar, aoNaoCaber, dados, presentes };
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
        const diorama = motor.criarDiorama(lona, refs.current.dados, {
          largura: Math.max(1, width),
          altura: Math.max(1, height),
          pixelRatio: window.devicePixelRatio,
          periodo: periodoDaHora(new Date().getHours()),
          sombras: width < 700 ? "nenhuma" : "media",
          parado,
          ...(cor ? { corDoRealce: cor } : {}),
          aoDesenhar: () => refs.current.aoDesenhar?.(),
          aoPerder: () => refs.current.aoFalhar(),
        });
        dioramaRef.current = diorama;
        // Recém-montada com os dados de agora: tudo cabe.
        if (refs.current.presentes) diorama.atualizar(refs.current.presentes);
        diorama.quadro(performance.now());
        lona.dataset.primeiroQuadroMs = String(Math.round(performance.now() - inicio));
        setPronto(true);
        refs.current.aoPronto?.(diorama);
        if (parado) void diorama.pronto.then(() => vivo && diorama.quadro(performance.now()));
        else pararLaco = motor.criarLaco((ms) => diorama.quadro(ms));
      })
      .catch(() => refs.current.aoFalhar());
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
      refs.current.aoPronto?.(null);
      dioramaRef.current?.descartar();
      dioramaRef.current = null;
    };
    // Monta uma vez por janela aberta: quem entra e sai da vila chega por `presentes`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Quem está na vila mudou (achou uma pista, um personagem chegou, uma construção nasceu): a cena
  // acompanha sem remontar, a não ser que a novidade não caiba na ilha montada.
  useEffect(() => {
    if (!pronto || !presentes) return;
    const cabe = dioramaRef.current?.atualizar(presentes) ?? true;
    if (parado) dioramaRef.current?.quadro(performance.now());
    if (!cabe) refs.current.aoNaoCaber?.();
  }, [presentes, pronto, parado]);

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

  // Arrastar gira; dois dedos pinçam; o mouse parado em cima de algo o realça; clique sem arrastar escolhe.
  const dedos = useRef(new Map<number, { x: number; y: number }>());
  const pinca = useRef(0);
  const toque = useRef<{ x: number; y: number; andou: number } | null>(null);
  const apontada = useRef<RefDaVila | undefined>(undefined);
  const naVila = (e: { clientX: number; clientY: number; currentTarget: Element }) => {
    const caixa = e.currentTarget.getBoundingClientRect();
    return dioramaRef.current?.apontar(
      ((e.clientX - caixa.left) / caixa.width) * 2 - 1,
      -(((e.clientY - caixa.top) / caixa.height) * 2 - 1),
    );
  };
  const apontar = (ref: RefDaVila | undefined) => {
    if (mesma(ref, apontada.current)) return;
    apontada.current = ref;
    dioramaRef.current?.realcar(ref);
    setSobre(Boolean(ref));
    refs.current.aoApontar?.(ref);
    redesenhar();
  };

  return (
    <div
      ref={areaRef}
      role="group"
      tabIndex={0}
      aria-label={rotulo}
      data-diorama-3d={pronto ? "pronto" : "carregando"}
      className={cn(m.palco3d, sobre && m.palco3dSobre, FOCO)}
      onPointerDown={(e) => {
        // O clique num balão ou num botão por cima da vila é dele, não da vila.
        if (e.target !== lonaRef.current && e.target !== e.currentTarget) return;
        // Só o botão principal do mouse arrasta (o direito abre o menu do navegador e nunca "solta").
        if (e.pointerType === "mouse" && e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        pinca.current = 0;
        toque.current = { x: e.clientX, y: e.clientY, andou: 0 };
      }}
      onPointerMove={(e) => {
        let antes = dedos.current.get(e.pointerId);
        if (!dioramaRef.current) return;
        // O botão foi solto fora da janela (ou num menu): o arrasto acabou, mesmo sem o pointerup chegar.
        if (antes && e.pointerType === "mouse" && e.buttons === 0) {
          dedos.current.delete(e.pointerId);
          toque.current = null;
          pinca.current = 0;
          antes = undefined;
        }
        if (!antes) {
          // Sem botão apertado: só o mouse passeando. O que está embaixo dele responde.
          if (e.target === lonaRef.current || e.target === e.currentTarget) apontar(naVila(e));
          return;
        }
        dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (toque.current) toque.current.andou += Math.abs(e.clientX - antes.x) + Math.abs(e.clientY - antes.y);
        if (dedos.current.size >= 2) {
          const [a, b] = [...dedos.current.values()] as [{ x: number; y: number }, { x: number; y: number }];
          const distancia = Math.hypot(a.x - b.x, a.y - b.y);
          if (pinca.current > 0 && distancia > 0) dioramaRef.current.aproximar(pinca.current / distancia);
          pinca.current = distancia;
        } else if ((toque.current?.andou ?? 0) > 4) {
          dioramaRef.current.girar(-(e.clientX - antes.x) * 0.008, (e.clientY - antes.y) * 0.006);
        }
        redesenhar();
      }}
      onPointerUp={(e) => {
        const solto = dedos.current.delete(e.pointerId);
        pinca.current = 0;
        const t = toque.current;
        toque.current = null;
        // Clique de verdade (quase sem andar): escolhe o que está embaixo, ou nada.
        if (solto && t && t.andou <= 4 && dedos.current.size === 0) {
          const ref = naVila(e);
          apontar(ref);
          refs.current.aoClicar?.(ref);
        }
      }}
      onPointerCancel={(e) => {
        dedos.current.delete(e.pointerId);
        pinca.current = 0;
        toque.current = null;
      }}
      onPointerLeave={() => {
        if (dedos.current.size === 0) apontar(undefined);
      }}
      onKeyDown={(e) => {
        const d = dioramaRef.current;
        if (!d || e.target !== e.currentTarget) return;
        const passos: Record<string, () => void> = {
          ArrowLeft: () => d.girar(-0.22, 0),
          ArrowRight: () => d.girar(0.22, 0),
          ArrowUp: () => d.girar(0, 0.1),
          ArrowDown: () => d.girar(0, -0.1),
          "+": () => d.aproximar(0.85),
          "=": () => d.aproximar(0.85),
          "-": () => d.aproximar(1.18),
          "0": () => d.focar(undefined),
          Home: () => d.focar(undefined),
        };
        const passo = passos[e.key];
        if (!passo) return;
        e.preventDefault();
        e.stopPropagation();
        passo();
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
      {pronto ? children : null}
    </div>
  );
}
