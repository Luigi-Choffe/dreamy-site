"use client";

import { AnimatePresence, domAnimation, LazyMotion, m } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { EventoAoVivo } from "@/lib/outbound/ao-vivo-core";
import {
  EVENTO_AO_VIVO,
  EVENTO_FOCO,
  EVENTO_POSICOES,
  type DetalheDasPosicoes,
  type DetalheDoEvento,
  type DetalheDoFoco,
} from "./aquario-ao-vivo";
import { lerDiretor } from "./palco-demo";
import type { TipoDePeca } from "@/lib/outbound/demo-diretor";

/**
 * Camada viva do Aquário v4: canvas 2D com a rede neural do time + o MOTOR DE
 * CONVERSAS (docs/AQUARIO-VIVO.md). A cada ~10s dois agentes conectados
 * conversam: partículas com rastro viajam pela sinapse nos dois sentidos, um
 * anel fino marca quem fala e a legenda no pé do palco (Motion, molas de
 * verdade; v5: nunca mais um balão sobre nome ou status) mostra micro-falas
 * VERDADEIRAS:
 * o último registro do ator ou a vigília fiel da cadeira. Regra de honestidade
 * intacta: luz FORTE continua exclusiva de trabalho real (link ativo); a
 * conversa ambiente é suave e nunca inventa entrega.
 *
 * Toda a camada é decorativa (aria-hidden): a informação acessível segue nas
 * fichas e nos nós HTML. rAF pausa com aba oculta e fora da viewport;
 * prefers-reduced-motion vira UM quadro estático, sem conversas.
 */

export interface RedeNode {
  slug: string;
  /** % do palco. */
  x: number;
  y: number;
  hired: boolean;
  live: boolean;
  big?: boolean;
  /** Nome curto da cadeira (legenda das conversas). */
  nome: string;
}

export interface RedeLink {
  from: string;
  to: string;
  kind: "comando" | "colaboracao" | "vaga";
  active: boolean;
}

interface Pt {
  x: number;
  y: number;
}

interface Bolha {
  key: number;
  slug: string;
  nome: string;
  texto: string;
}

/** Plâncton determinístico (posições fixas; nada de Math.random no render). */
const PLANKTON: Array<{ x: number; y: number; r: number; vx: number; vy: number }> = [
  { x: 8, y: 90, r: 1.6, vx: 0.004, vy: -0.011 },
  { x: 22, y: 70, r: 1.1, vx: -0.003, vy: -0.008 },
  { x: 38, y: 95, r: 2.0, vx: 0.002, vy: -0.014 },
  { x: 55, y: 60, r: 1.2, vx: 0.005, vy: -0.007 },
  { x: 66, y: 88, r: 1.5, vx: -0.004, vy: -0.01 },
  { x: 82, y: 75, r: 1.0, vx: 0.003, vy: -0.009 },
  { x: 90, y: 55, r: 1.4, vx: -0.002, vy: -0.012 },
  { x: 15, y: 40, r: 0.9, vx: 0.002, vy: -0.006 },
  { x: 74, y: 25, r: 1.0, vx: -0.003, vy: -0.007 },
  { x: 44, y: 35, r: 0.8, vx: 0.004, vy: -0.005 },
];

/** Verde do logo Dreamy (--brand-primary #46eb7e) — a única cor da rede. */
const GREEN = (alpha: number) => `rgba(70, 235, 126, ${alpha})`;

/** Ritmo da conversa ambiente (ms). */
const CONVERSA_DUR = 6400;
const CONVERSA_PAUSA_MIN = 8000;
const CONVERSA_PAUSA_VAR = 6000;
const PRIMEIRA_CONVERSA = 2600;

function quadPoint(a: Pt, c: Pt, b: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
  };
}

/** Quanto tempo um evento real manda na legenda antes das conversas voltarem (ms). */
const EVENTO_NA_LEGENDA_MS = 9000;

/** O último layout que cada palco aplicou (enquanto a página vive), para o canvas não voltar ao padrão ao ser refeito. */
const ultimoLayout = new Map<string, Record<string, { x: number; y: number }>>();

export function AquarioRede({
  nodes: nodesProp,
  links: linksProp,
  falas: falasProp,
  palco,
  demo = false,
}: {
  nodes: RedeNode[];
  links: RedeLink[];
  /** Pool de micro-falas verdadeiras por cadeira (seatFalas). */
  falas?: Record<string, string[]>;
  /** Id do palco: só ouve os eventos ao vivo deste palco (etapa 6). */
  palco?: string;
  /** Modo demonstração: quem anima é o diretor (palco-demo.tsx), sem conversas ambiente nem legenda. */
  demo?: boolean;
}) {
  // Assinatura estável: o refresh do servidor (auto-atualização, demo vivo) entrega
  // arrays novos com o mesmo conteúdo; sem isto o motor do canvas reiniciaria a
  // cada refresh e cortaria o envelope ou a conversa no meio.
  const assinatura = JSON.stringify([nodesProp, linksProp, falasProp ?? null]);
  const [nodes, links, falas] = useMemo(
    () => JSON.parse(assinatura) as [RedeNode[], RedeLink[], Record<string, string[]> | null],
    [assinatura],
  );
  const ref = useRef<HTMLCanvasElement>(null);
  const [bolhas, setBolhas] = useState<Bolha[]>([]);
  // Último evento REAL (etapa 6): a legenda do pé o mostra em texto; enquanto é
  // recente, as conversas ambiente esperam.
  const [ultimo, setUltimo] = useState<{ evento: EventoAoVivo; key: number; fresco: boolean } | null>(null);

  useEffect(() => {
    if (!palco) return;
    let key = 0;
    let timer = 0;
    const onEvento = (e: Event) => {
      const d = (e as CustomEvent<DetalheDoEvento>).detail;
      if (d?.palco !== palco) return;
      key += 1;
      const fresco = d.novo;
      setUltimo({ evento: d.evento, key, fresco });
      window.clearTimeout(timer);
      if (fresco) {
        setBolhas([]);
        timer = window.setTimeout(() => setUltimo((u) => (u ? { ...u, fresco: false } : u)), EVENTO_NA_LEGENDA_MS);
      }
    };
    window.addEventListener(EVENTO_AO_VIVO, onEvento);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(EVENTO_AO_VIVO, onEvento);
    };
  }, [palco]);

  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const byId = new Map(nodes.map((n) => [n.slug, n]));
    // Posições vivas (etapa 6): o modo "Editar palco" move os nós; o canvas acompanha.
    const pos = new Map(nodes.map((n) => [n.slug, { x: n.x, y: n.y }]));
    // O layout que o palco já aplicou (o personalizado) vale sobre o padrão: este efeito é refeito quando
    // as props mudam (no demo, a cada atualização), e as sinapses voltavam ao padrão com os corpos no lugar novo.
    for (const [slug, p] of Object.entries((palco && ultimoLayout.get(palco)) || {})) {
      if (pos.has(slug)) pos.set(slug, { x: p.x, y: p.y });
    }
    let foco: string | null = null;
    /** Coreografias de evento real em curso: envelope ou pulso numa sinapse. */
    const efeitos: Array<{ tipo: "envelope" | "pulso"; de: string; para: string; inicio: number; dur: number }> = [];
    let relogio = 0;
    let w = 0;
    let h = 0;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = rect.width;
      h = rect.height;
      canvas.width = Math.max(1, Math.round(w * dpr));
      canvas.height = Math.max(1, Math.round(h * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(() => {
      resize();
      if (reduce) draw(0);
    });
    observer.observe(canvas);

    const P = (slug: string): Pt => {
      const n = pos.get(slug);
      return n ? { x: (n.x / 100) * w, y: (n.y / 100) * h } : { x: 0, y: 0 };
    };
    /** Sinapse tocada pelo foco? Sem foco, todas valem. */
    const noFoco = (link: RedeLink) => !foco || link.from === foco || link.to === foco;

    /** Curva orgânica: barriga perpendicular fixa por índice + balanço lento. */
    const ctrlPoint = (a: Pt, b: Pt, i: number, time: number): Pt => {
      const mx = (a.x + b.x) / 2;
      const my = (a.y + b.y) / 2;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      // Barriga contida (v5): a curva respira sem invadir os nomes da grade.
      const bulge = (i % 2 === 0 ? 1 : -1) * 0.12 + 0.03 * Math.sin(time * 0.0006 + i * 1.7);
      return { x: mx + (-dy / len) * len * bulge, y: my + (dx / len) * len * bulge };
    };

    interface Pulse {
      linkIndex: number;
      t: number;
      speed: number;
    }
    const pulses: Pulse[] = [];
    links.forEach((link, i) => {
      const count = link.kind === "vaga" ? 0 : link.active ? 3 : 1;
      for (let k = 0; k < count; k += 1) {
        pulses.push({ linkIndex: i, t: (i * 0.19 + k / Math.max(count, 1)) % 1, speed: link.active ? 0.004 : 0.0011 });
      }
    });
    const plankton = PLANKTON.map((p) => ({ ...p }));

    /* ── Motor de conversas ────────────────────────────────────────────── */
    // Só pares contratados conversam; uma cadeira vaga fica em silêncio.
    const conversaveis = links
      .map((link, i) => ({ link, i }))
      .filter(({ link }) => link.kind !== "vaga" && byId.get(link.from)?.hired && byId.get(link.to)?.hired);
    let conv: { linkIndex: number; start: number; meiaVolta: boolean } | null = null;
    let proximaConversaEm = PRIMEIRA_CONVERSA;
    let ultimaConversa = -1;
    const falaCursor = new Map<string, number>();
    let bolhaKey = 0;

    const falaDe = (slug: string): string => {
      const pool = falas?.[slug] ?? [];
      if (pool.length === 0) return "…";
      const at = falaCursor.get(slug) ?? 0;
      falaCursor.set(slug, at + 1);
      return pool[at % pool.length] as string;
    };

    const bolhaDe = (slug: string): Bolha => ({
      key: (bolhaKey += 1),
      slug,
      nome: byId.get(slug)?.nome ?? slug,
      texto: falaDe(slug),
    });

    const passoConversa = (time: number) => {
      if (conversaveis.length === 0) return;
      if (!conv) {
        if (time >= proximaConversaEm) {
          // Sorteio simples, evitando repetir o mesmo par duas vezes seguidas.
          let pick = conversaveis[Math.floor(Math.random() * conversaveis.length)]!;
          if (conversaveis.length > 1 && pick.i === ultimaConversa) {
            pick = conversaveis[(conversaveis.findIndex((c) => c.i === pick.i) + 1) % conversaveis.length]!;
          }
          conv = { linkIndex: pick.i, start: time, meiaVolta: false };
          ultimaConversa = pick.i;
          setBolhas([bolhaDe(pick.link.from)]);
        }
        return;
      }
      const p = (time - conv.start) / CONVERSA_DUR;
      const link = links[conv.linkIndex];
      if (p >= 1 || !link) {
        conv = null;
        proximaConversaEm = time + CONVERSA_PAUSA_MIN + Math.random() * CONVERSA_PAUSA_VAR;
        setBolhas([]);
        return;
      }
      if (p >= 0.48 && !conv.meiaVolta) {
        conv.meiaVolta = true;
        const resposta = bolhaDe(link.to);
        setBolhas((prev) => [...prev.slice(-1), resposta]);
      }
    };

    /** Partículas da conversa: 3 mensageiras com rastro, ida e depois volta. */
    const drawConversa = (time: number) => {
      if (!conv) return;
      const link = links[conv.linkIndex];
      if (!link) return;
      const p = (time - conv.start) / CONVERSA_DUR;
      const a = P(link.from);
      const b = P(link.to);
      const c = ctrlPoint(a, b, conv.linkIndex, time);

      // A sinapse da conversa acende suave (bem abaixo do brilho de trabalho real).
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
      ctx.strokeStyle = GREEN(0.75);
      ctx.lineWidth = 1.4;
      ctx.shadowColor = GREEN(0.35);
      ctx.shadowBlur = 5;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Quem fala ganha um anel fino: liga a legenda de baixo ao corpo certo.
      const falando = p < 0.48 ? a : b;
      const raio = (byId.get(p < 0.48 ? link.from : link.to)?.big ? 40 : 37) + Math.sin(time * 0.006) * 1.2;
      ctx.beginPath();
      ctx.arc(falando.x, falando.y, raio, 0, Math.PI * 2);
      ctx.strokeStyle = GREEN(0.55);
      ctx.lineWidth = 1.2;
      ctx.stroke();

      const ida = p < 0.5;
      const local = ida ? p / 0.5 : (p - 0.5) / 0.5;
      for (let i = 0; i < 3; i += 1) {
        const head = Math.min(1, Math.max(0, local * 1.3 - i * 0.14));
        for (let k = 0; k < 5; k += 1) {
          const tt = head - k * 0.04;
          if (tt <= 0 || tt >= 1) continue;
          const q = quadPoint(a, c, b, ida ? tt : 1 - tt);
          const fade = Math.sin(Math.PI * tt) * (1 - k * 0.18);
          const r = (2.6 - k * 0.4) * (i === 0 ? 1 : 0.8);
          const glow = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r * 3);
          glow.addColorStop(0, GREEN(0.85 * fade));
          glow.addColorStop(1, GREEN(0));
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(q.x, q.y, r * 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    };

    /** Curva da sinapse entre dois nós (no sentido pedido), ou reta se não houver ligação. */
    const curva = (de: string, para: string, time: number): ((t: number) => Pt) => {
      const a = P(de);
      const b = P(para);
      const i = links.findIndex((l) => (l.from === de && l.to === para) || (l.from === para && l.to === de));
      if (i < 0) return (t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      const link = links[i]!;
      const fa = P(link.from);
      const fb = P(link.to);
      const c = ctrlPoint(fa, fb, i, time);
      const invertido = link.from !== de;
      return (t) => quadPoint(fa, c, fb, invertido ? 1 - t : t);
    };

    /** Envelope pequeno (retângulo com aba) ou pulso forte, viajando pela sinapse. */
    const drawEfeitos = (time: number) => {
      for (let k = efeitos.length - 1; k >= 0; k -= 1) {
        const ef = efeitos[k]!;
        if (ef.inicio === 0) ef.inicio = time;
        const bruto = (time - ef.inicio) / ef.dur;
        if (bruto >= 1) {
          efeitos.splice(k, 1);
          continue;
        }
        // Sai devagar, acelera, chega macio (easeInOutCubic).
        const t = bruto < 0.5 ? 4 * bruto ** 3 : 1 - (-2 * bruto + 2) ** 3 / 2;
        const ponto = curva(ef.de, ef.para, time);
        const q = ponto(t);
        const fade = Math.min(1, bruto * 6, (1 - bruto) * 6);
        if (ef.tipo === "pulso") {
          for (let j = 0; j < 6; j += 1) {
            const tt = t - j * 0.035;
            if (tt <= 0) continue;
            const r = ponto(tt);
            const raio = (4.2 - j * 0.55) * 3;
            const glow = ctx.createRadialGradient(r.x, r.y, 0, r.x, r.y, raio);
            glow.addColorStop(0, GREEN(0.95 * fade * (1 - j * 0.14)));
            glow.addColorStop(1, GREEN(0));
            ctx.fillStyle = glow;
            ctx.beginPath();
            ctx.arc(r.x, r.y, raio, 0, Math.PI * 2);
            ctx.fill();
          }
          continue;
        }
        // Rastro verde curto atrás do envelope.
        for (let j = 1; j < 6; j += 1) {
          const tt = t - j * 0.03;
          if (tt <= 0) continue;
          const r = ponto(tt);
          ctx.beginPath();
          ctx.arc(r.x, r.y, 2.2 - j * 0.3, 0, Math.PI * 2);
          ctx.fillStyle = GREEN(0.55 * fade * (1 - j * 0.17));
          ctx.fill();
        }
        const adiante = ponto(Math.min(1, t + 0.02));
        const ang = Math.atan2(adiante.y - q.y, adiante.x - q.x);
        const inclinacao = Math.max(-0.35, Math.min(0.35, ang * 0.15));
        ctx.save();
        ctx.globalAlpha = fade;
        ctx.translate(q.x, q.y);
        ctx.rotate(inclinacao);
        ctx.shadowColor = GREEN(0.7);
        ctx.shadowBlur = 10;
        ctx.fillStyle = "rgba(255, 255, 255, 0.98)";
        ctx.strokeStyle = "rgba(11, 11, 12, 0.18)";
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.roundRect(-8, -5.5, 16, 11, 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-7.2, -4.6);
        ctx.lineTo(0, 1);
        ctx.lineTo(7.2, -4.6);
        ctx.strokeStyle = "rgba(20, 140, 70, 0.85)";
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
      }
    };

    /* ── Demo: peças do diretor (dossiê, carta, nota, resposta) viajando juntas ── */
    const escala = palco === "sala" ? 0.8 : 1.12;
    /** Brilho de cada sinapse (0 a 1): acende com uma peça passando e apaga macio. */
    const brilho = links.map(() => 0);
    const indiceDo = (de: string, para: string) =>
      links.findIndex((l) => (l.from === de && l.to === para) || (l.from === para && l.to === de));

    const desenharPeca = (q: Pt, peca: TipoDePeca, rotulo: string | undefined, alfa: number, giro: number) => {
      ctx.save();
      ctx.globalAlpha = alfa;
      ctx.translate(q.x, q.y);
      ctx.scale(escala, escala);
      ctx.rotate(giro);
      ctx.shadowColor = "rgba(11, 11, 12, 0.28)";
      ctx.shadowBlur = 7;
      ctx.shadowOffsetY = 2;
      const semSombra = () => {
        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        ctx.shadowOffsetY = 0;
      };
      if (peca === "aviso") {
        semSombra();
        const luz = ctx.createRadialGradient(0, 0, 0, 0, 0, 11);
        luz.addColorStop(0, GREEN(0.95));
        luz.addColorStop(1, GREEN(0));
        ctx.fillStyle = luz;
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, Math.PI * 2);
        ctx.fill();
      } else if (peca === "dossie") {
        ctx.fillStyle = "#1f9d55";
        ctx.beginPath();
        ctx.roundRect(-9, -7, 8, 5, 1.6);
        ctx.roundRect(-9, -5, 18, 12, 2);
        ctx.fill();
        semSombra();
        ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
        ctx.fillRect(-6, -1.6, 12, 1.4);
        ctx.fillRect(-6, 1.6, 8, 1.4);
      } else if (peca === "resposta") {
        ctx.fillStyle = "#46eb7e";
        ctx.beginPath();
        ctx.roundRect(-10, -7.5, 20, 13, 4);
        ctx.moveTo(-5, 5);
        ctx.lineTo(-5, 9.5);
        ctx.lineTo(0, 5);
        ctx.fill();
        semSombra();
        ctx.fillStyle = "#0b0b0c";
        for (const dx of [-4.5, 0, 4.5]) {
          ctx.beginPath();
          ctx.arc(dx, -1, 1.35, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (peca === "nota" || peca === "volta" || peca === "reuniao") {
        const texto = peca === "reuniao" ? "reunião!" : (rotulo ?? "");
        ctx.font = "700 9.5px ui-sans-serif, system-ui, sans-serif";
        const larg = ctx.measureText(texto).width + 13;
        ctx.fillStyle = peca === "volta" ? "#f2b84b" : peca === "reuniao" ? "#46eb7e" : "#0b0b0c";
        ctx.beginPath();
        ctx.roundRect(-larg / 2, -8, larg, 16, 8);
        ctx.fill();
        semSombra();
        ctx.fillStyle = peca === "nota" ? "#46eb7e" : "#0b0b0c";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(texto, 0, 0.5);
      } else {
        ctx.fillStyle = "#fff";
        ctx.beginPath();
        ctx.roundRect(-10, -7, 20, 14, 2.4);
        ctx.fill();
        semSombra();
        ctx.strokeStyle = "rgba(11, 11, 12, 0.22)";
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-9, -5.8);
        ctx.lineTo(0, 1.2);
        ctx.lineTo(9, -5.8);
        ctx.strokeStyle = "rgba(20, 140, 70, 0.95)";
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.restore();
    };

    const acenderSinapses = () => {
      const { estado } = lerDiretor();
      const acesas = new Set(estado.viagens.map((v) => indiceDo(v.de, v.para)).filter((i) => i >= 0));
      for (let i = 0; i < brilho.length; i += 1) {
        const alvo = acesas.has(i) ? 1 : 0;
        brilho[i] = brilho[i]! + (alvo - brilho[i]!) * (alvo ? 0.14 : 0.035);
      }
    };

    const drawPecas = (time: number) => {
      const { estado, t } = lerDiretor();
      for (const v of estado.viagens) {
        if (!byId.has(v.de) || !byId.has(v.para)) continue;
        if (foco && v.de !== foco && v.para !== foco) continue;
        const bruto = Math.min(1, Math.max(0, (t - v.saiuEm) / (v.chegaEm - v.saiuEm)));
        const anda = bruto < 0.5 ? 4 * bruto ** 3 : 1 - (-2 * bruto + 2) ** 3 / 2;
        const ponto = curva(v.de, v.para, time);
        const alfa = Math.min(1, bruto * 7, (1 - bruto) * 7);
        for (let j = 1; j < 9; j += 1) {
          const tt = anda - j * 0.028;
          if (tt <= 0) break;
          const q = ponto(tt);
          ctx.beginPath();
          ctx.arc(q.x, q.y, Math.max(0.4, 3 - j * 0.32), 0, Math.PI * 2);
          ctx.fillStyle = GREEN(0.6 * alfa * (1 - j * 0.11));
          ctx.fill();
        }
        desenharPeca(ponto(anda), v.peca, v.rotulo, alfa, Math.sin(time * 0.006 + v.id) * 0.09);
      }
    };

    /** Reunião marcada: ondas saindo do MORK e confetes nos tons da marca. */
    const drawFesta = () => {
      const { estado, t } = lerDiretor();
      if (!estado.festa) return;
      const desde = t - (estado.festa.ate - 6500);
      const c = P("mork");
      for (let k = 0; k < 3; k += 1) {
        const f = (desde - k * 260) / 1500;
        if (f <= 0 || f >= 1) continue;
        ctx.beginPath();
        ctx.arc(c.x, c.y, 26 + f * w * 0.42, 0, Math.PI * 2);
        ctx.strokeStyle = GREEN(0.75 * (1 - f));
        ctx.lineWidth = 2.6 * (1 - f) + 0.4;
        ctx.stroke();
      }
      const s = desde / 1000;
      if (s > 3) return;
      const cores = ["#46eb7e", "#148c46", "#0b0b0c", "#f2b84b", "#bff5d1"];
      for (let k = 0; k < 46; k += 1) {
        const ang = (k * 2.399) % (Math.PI * 2);
        const v = 70 + ((k * 37) % 110);
        const x = c.x + Math.cos(ang) * v * s * (1 - s * 0.14);
        const y = c.y + Math.sin(ang) * v * s * 0.75 - 46 * s + 62 * s * s;
        ctx.save();
        ctx.globalAlpha = Math.min(1, Math.max(0, (3 - s) / 1.1));
        ctx.translate(x, y);
        ctx.rotate(s * (3 + (k % 5)) + k);
        ctx.fillStyle = cores[k % cores.length]!;
        ctx.fillRect(-2.6, -1.4, 5.2, 2.8);
        ctx.restore();
      }
    };

    const draw = (time: number) => {
      relogio = time;
      if (demo) acenderSinapses();
      ctx.clearRect(0, 0, w, h);

      // Plâncton (cenário, quase parado).
      for (const p of plankton) {
        if (!reduce) {
          p.x = (p.x + p.vx + 100) % 100;
          p.y = (p.y + p.vy + 100) % 100;
        }
        ctx.beginPath();
        ctx.arc((p.x / 100) * w, (p.y / 100) * h, p.r, 0, Math.PI * 2);
        ctx.fillStyle = GREEN(0.35);
        ctx.fill();
      }

      // Sinapses.
      links.forEach((link, i) => {
        const a = P(link.from);
        const b = P(link.to);
        const c = ctrlPoint(a, b, i, time);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(c.x, c.y, b.x, b.y);
        if (link.kind === "vaga") {
          ctx.setLineDash([3, 6]);
          ctx.strokeStyle = GREEN(0.4);
          ctx.lineWidth = 1;
        } else {
          ctx.setLineDash([]);
          ctx.strokeStyle = GREEN((link.active ? 0.9 : 0.5) * (noFoco(link) ? 1 : 0.18));
          ctx.lineWidth = link.active ? 1.6 : 1.1;
        }
        if (demo) {
          const luz = brilho[i] ?? 0;
          ctx.strokeStyle = GREEN((0.42 + 0.53 * luz) * (noFoco(link) ? 1 : 0.18));
          ctx.lineWidth = 1.1 + 1.1 * luz;
          if (luz > 0.05) {
            ctx.shadowColor = GREEN(0.6 * luz);
            ctx.shadowBlur = 9 * luz;
          }
        }
        if (foco && noFoco(link)) {
          ctx.strokeStyle = GREEN(0.95);
          ctx.lineWidth = 1.8;
        }
        if (link.active) {
          // Brilho só onde há trabalho real: a sinapse ativa emite luz.
          ctx.shadowColor = GREEN(0.5);
          ctx.shadowBlur = 6;
        }
        ctx.stroke();
        ctx.shadowBlur = 0;
        ctx.setLineDash([]);
      });

      // Pulsos viajando (só fora do modo reduzido).
      if (!reduce) {
        for (const pulse of pulses) {
          const link = links[pulse.linkIndex];
          if (!link || !noFoco(link)) continue;
          pulse.t += pulse.speed;
          if (pulse.t > 1) pulse.t -= 1;
          const a = P(link.from);
          const b = P(link.to);
          const c = ctrlPoint(a, b, pulse.linkIndex, time);
          const q = quadPoint(a, c, b, pulse.t);
          const r = link.active ? 3 : 1.6;
          const glow = ctx.createRadialGradient(q.x, q.y, 0, q.x, q.y, r * 4);
          glow.addColorStop(0, GREEN(link.active ? 0.95 : 0.4));
          glow.addColorStop(1, GREEN(0));
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(q.x, q.y, r * 4, 0, Math.PI * 2);
          ctx.fill();
        }
        if (demo) {
          drawFesta();
          drawPecas(time);
        } else if (!foco) {
          passoConversa(time);
          drawConversa(time);
        }
        drawEfeitos(time);
      }

      // Halos dos nós (respiram quando o agente está trabalhando).
      for (const n of nodes) {
        if (!n.hired || (foco && foco !== n.slug)) continue;
        const p = P(n.slug);
        const base = n.big ? 26 : 20;
        const breath = n.live && !reduce ? 3 + 3 * Math.sin(time * 0.0025 + p.x) : 0;
        const radius = (base + breath) * 1.9;
        const halo = ctx.createRadialGradient(p.x, p.y, 2, p.x, p.y, radius);
        halo.addColorStop(0, GREEN(n.live ? 0.22 : 0.08));
        halo.addColorStop(1, GREEN(0));
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    /* Ao vivo (etapa 6): posições do modo edição, foco e coreografias de evento real. */
    const onPosicoes = (e: Event) => {
      const d = (e as CustomEvent<DetalheDasPosicoes>).detail;
      if (!palco || d?.palco !== palco) return;
      ultimoLayout.set(palco, d.layout);
      for (const [slug, p] of Object.entries(d.layout)) pos.set(slug, { x: p.x, y: p.y });
      if (reduce || !running) draw(relogio);
    };
    const onFoco = (e: Event) => {
      const d = (e as CustomEvent<DetalheDoFoco>).detail;
      if (!palco || d?.palco !== palco) return;
      foco = d.slug;
      if (foco) {
        conv = null;
        setBolhas([]);
      }
      if (reduce || !running) draw(relogio);
    };
    const onEvento = (e: Event) => {
      const d = (e as CustomEvent<DetalheDoEvento>).detail;
      if (!palco || d?.palco !== palco || !d.animar || reduce) return;
      const ev = d.evento;
      if (ev.tipo === "carta_importada") {
        efeitos.push({ tipo: "envelope", de: "verbo", para: "mork", inicio: 0, dur: 1900 });
      } else if (ev.tipo === "demanda_criada" && ev.para && ev.para !== "acoes") {
        efeitos.push({ tipo: "pulso", de: "mork", para: ev.para, inicio: 0, dur: 1300 });
      } else if (ev.tipo === "demanda_concluida" && ev.agente !== "mork") {
        efeitos.push({ tipo: "pulso", de: ev.agente, para: "mork", inicio: 0, dur: 1300 });
      } else if (ev.tipo === "conversa" && ev.para && ev.para !== "acoes" && byId.has(ev.para)) {
        // Demo vivo: a fala viaja pela sinapse entre os dois agentes.
        efeitos.push({ tipo: "pulso", de: ev.agente, para: ev.para, inicio: 0, dur: 1500 });
      }
    };
    window.addEventListener(EVENTO_POSICOES, onPosicoes);
    window.addEventListener(EVENTO_FOCO, onFoco);
    window.addEventListener(EVENTO_AO_VIVO, onEvento);

    /* Pausa honesta: aba oculta ou palco fora da viewport param o motor. */
    let raf = 0;
    let running = false;
    const visivel = { pagina: !document.hidden, viewport: true };
    const loop = (ts: number) => {
      draw(ts);
      raf = requestAnimationFrame(loop);
    };
    const rega = () => {
      const deve = !reduce && visivel.pagina && visivel.viewport;
      if (deve && !running) {
        running = true;
        raf = requestAnimationFrame(loop);
      } else if (!deve && running) {
        running = false;
        cancelAnimationFrame(raf);
      }
    };
    const onVisibility = () => {
      visivel.pagina = !document.hidden;
      rega();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const io = new IntersectionObserver(([entry]) => {
      visivel.viewport = entry?.isIntersecting ?? true;
      rega();
    });
    io.observe(canvas);

    if (reduce) {
      draw(0);
    } else {
      rega();
    }
    return () => {
      running = false;
      cancelAnimationFrame(raf);
      observer.disconnect();
      io.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener(EVENTO_POSICOES, onPosicoes);
      window.removeEventListener(EVENTO_FOCO, onFoco);
      window.removeEventListener(EVENTO_AO_VIVO, onEvento);
    };
  }, [nodes, links, falas, palco, demo]);

  if (demo) return <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full" />;

  // Na sala lateral a faixa reservada é de UMA linha (aquario.tsx, POSICOES_DA_SALA).
  const naSala = palco === "sala";
  return (
    <>
      <canvas ref={ref} aria-hidden className="absolute inset-0 h-full w-full" />
      {/* Legenda das conversas (v5): faixa fixa no pé do palco, nunca sobre um
          nome ou status; só aparece quando há conversa (vazia, some). Decorativa:
          a informação acessível segue nas fichas. */}
      <div
        aria-hidden
        data-legenda=""
        className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex flex-col justify-end gap-1 overflow-hidden px-1"
        style={{ height: naSala ? "1.25rem" : "3.25rem" }}
      >
        <LazyMotion features={domAnimation}>
          <AnimatePresence initial={false}>
            {/* Último evento real (etapa 6): manda na legenda enquanto é fresco; depois
                fica como a linha de base, abaixo das conversas. */}
            {ultimo && (ultimo.fresco || bolhas.length === 0) ? (
              <m.p
                key={`ev-${ultimo.key}`}
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                transition={{ type: "spring", stiffness: 420, damping: 30 }}
                className="flex min-w-0 items-baseline gap-1.5 text-[0.68rem] leading-snug"
              >
                <span
                  className={`inline-block size-1.5 shrink-0 self-center rounded-full ${
                    ultimo.fresco ? "aqua-viva bg-[#46eb7e]" : "border border-border-strong"
                  }`}
                />
                <span className="shrink-0 font-display text-[0.6rem] font-bold tracking-[0.14em] text-brand-strong">
                  {nodes.find((n) => n.slug === ultimo.evento.agente)?.nome ?? "MORK"}
                  {ultimo.evento.tipo === "conversa" && ultimo.evento.para && ultimo.evento.para !== "acoes"
                    ? ` → ${nodes.find((n) => n.slug === ultimo.evento.para)?.nome ?? ultimo.evento.para}`
                    : null}
                </span>
                <span className={`min-w-0 truncate ${ultimo.fresco ? "text-foreground" : "text-foreground-muted"}`}>
                  {ultimo.evento.texto}
                </span>
              </m.p>
            ) : null}
            {(ultimo?.fresco ? [] : naSala ? bolhas.slice(-1) : bolhas).map((b) => (
              <m.p
                key={b.key}
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, transition: { duration: 0.15 } }}
                transition={{ type: "spring", stiffness: 420, damping: 30 }}
                className="flex min-w-0 items-baseline gap-1.5 text-[0.68rem] leading-snug"
              >
                <span className="shrink-0 font-display text-[0.6rem] font-bold tracking-[0.14em] text-brand-strong">
                  {b.nome}
                </span>
                <span className="min-w-0 truncate text-foreground-muted">{b.texto}</span>
              </m.p>
            ))}
          </AnimatePresence>
        </LazyMotion>
      </div>
    </>
  );
}
