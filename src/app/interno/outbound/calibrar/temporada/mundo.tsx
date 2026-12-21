"use client";

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type RefObject,
} from "react";
import {
  barrasDe,
  construcoesDoTema,
  construcoesFeitas,
  fraseDoCarinho,
  humorDe,
  humorDoMundo,
  MEDIDAS_DO_MUNDO,
  moradoresPresentes,
  nomeDoMorador,
  preencherSemSobra,
  proporcaoDoSvg,
  quemCome,
  quemTemFome,
  resumoDoMundo,
  terrenoDoMundo,
  valoresDaTemporada,
  CHAMADO_DA_ACUSACAO,
  temJogo,
  type Humor,
  type MoradorDoTema,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { temWebGL } from "./cinema";
import { FOCO, useMovimentoReduzido } from "./comum";
import { MorkVestido } from "./fase3";
import { JanelaDaTemporada } from "./janela";
import type { Temporada } from "./motor-cliente";
import m from "./mundo.module.css";
import { JanelaDaVila, situacaoDoCaso, type AbaDaVila } from "./vila";

/**
 * O MUNDO na tela (docs/TEMPORADAS.md): um diorama que cresce com o trabalho.
 * - FaixaDoMundo: sempre à vista (no desktop, no pé da coluna de apoio; no
 *   celular, compacta, dentro da barra fixa, e ela pode recolher);
 * - JanelaDoMundo: o mundo grande, para passear, com a lista do que já existe;
 * - MundoNaTelaFinal: o mundo completo, em festa quando o lote fecha.
 * O que existe vem de temporada/mundo.ts (derivado do documento da temporada).
 * Os moradores andam num laço só por diorama, que escreve `transform` direto
 * no nó (sem redesenhar a tela) e para com a aba oculta ou o mundo fora da tela.
 */

const COR_DO_HUMOR: Record<Humor, string> = { alto: "#2f9e5b", medio: "#d9a516", baixo: "#e8833a" };
const CEU_PADRAO = { dia: "#8ecbf0", tarde: "#f2a56b", noite: "#1c2547" } as const;
const CHAO_PADRAO = "#6fae5c";

type Periodo = keyof typeof CEU_PADRAO;
const periodoDe = (hora: number): Periodo =>
  hora >= 6 && hora < 16 ? "dia" : hora >= 16 && hora < 19 ? "tarde" : "noite";

/** O céu segue a hora real do navegador (no servidor, dia). */
function usePeriodo(): Periodo {
  return useSyncExternalStore(
    (cb) => {
      const t = window.setInterval(cb, 5 * 60_000);
      return () => window.clearInterval(t);
    },
    () => periodoDe(new Date().getHours()),
    () => "dia",
  );
}

/** Tela larga o bastante para o mundo grande (no servidor, não). */
function useLargo(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia("(min-width: 640px)");
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia("(min-width: 640px)").matches,
    () => false,
  );
}

/* ─── O modelo: o que existe agora (derivado, sem estado próprio) ─────────── */

function modeloDoMundo(temporada: Temporada, fechadas: number, total: number) {
  const { estado, carregado, nome } = temporada;
  const { tema, artes } = carregado;
  const base = { fechadas, total };
  const doTema = construcoesDoTema(estado, tema);
  const feitas = construcoesFeitas(estado, base, tema);
  const terreno = terrenoDoMundo(
    doTema,
    Object.fromEntries(doTema.map((c) => [c.id, proporcaoDoSvg(artes[c.arte]?.svg)])),
  );
  const presentes = moradoresPresentes(estado, base, tema);
  const prontas = new Set(feitas.map((c) => c.id));
  // Até onde o mundo já foi ocupado: é por onde os moradores andam.
  const ocupado = terreno.lotes.filter((l) => prontas.has(l.id)).reduce((fim, l) => Math.max(fim, l.x + l.largura), 0);
  return {
    doTema,
    feitas,
    prontas,
    terreno,
    presentes,
    alcance: Math.max(6, ocupado + 1.6),
    resumo: resumoDoMundo(estado, base, tema),
    valores: valoresDaTemporada(estado, tema, { nome, total }),
    comBarras: (morador: MoradorDoTema) => Boolean(tema.mundo?.necessidades && morador.necessidades),
  };
}
type Modelo = ReturnType<typeof modeloDoMundo>;

/* ─── A caminhada: um laço só, escrevendo transform direto no nó ──────────── */

interface Andante {
  x: number;
  y: number;
  alvo: number;
  vel: number;
  dir: 1 | -1;
  estado: "anda" | "para" | "senta" | "voa" | "fora";
  ate: number;
}

const sorteio = (min: number, max: number) => min + Math.random() * (max - min);
/** Onde cada um fica quando o mundo está parado (movimento reduzido): espalhados, sempre no mesmo lugar. */
const lugarParado = (i: number, n: number, alcance: number) => 0.4 + ((i + 1) / (n + 1)) * Math.max(1, alcance - 1.8);

function useCaminhada({
  moradores,
  u,
  alcance,
  ligado,
  raiz,
}: {
  moradores: readonly MoradorDoTema[];
  u: number;
  alcance: number;
  ligado: boolean;
  raiz: RefObject<HTMLDivElement | null>;
}) {
  const nos = useRef(new Map<string, HTMLDivElement>());
  const andantes = useRef(new Map<string, Andante>());
  const chave = moradores.map((x) => `${x.id}:${x.tipo}`).join(",");

  useEffect(() => {
    const rolo = raiz.current;
    if (!ligado || !rolo || chave === "") return;
    const lista = chave.split(",").map((par) => {
      const [id, tipo] = par.split(":") as [string, MoradorDoTema["tipo"]];
      return { id, tipo };
    });
    const max = Math.max(1.6, alcance - 1.5);
    const escrever = (el: HTMLElement, a: Andante) => {
      el.style.transform = `translate3d(${(a.x * u).toFixed(1)}px, ${(-a.y * u).toFixed(1)}px, 0)`;
    };
    const vestir = (el: HTMLElement, a: Andante) => {
      const corpo = el.firstElementChild as HTMLElement | null;
      if (corpo) {
        corpo.dataset.estado = a.estado;
        corpo.style.transform = a.dir < 0 ? "scaleX(-1)" : "";
      }
      el.style.opacity = a.estado === "fora" ? "0" : "";
    };
    const novoPasseio = (a: Andante) => {
      a.alvo = sorteio(0.3, max);
      a.dir = a.alvo >= a.x ? 1 : -1;
      a.vel = sorteio(0.7, 1.25);
      a.estado = "anda";
    };

    let quadro = 0;
    let rodando = false;
    let visivel = true;
    let ultimo = 0;
    const passo = (t: number) => {
      const dt = Math.min(0.05, (t - ultimo) / 1000);
      ultimo = t;
      lista.forEach(({ id, tipo }, i) => {
        const el = nos.current.get(id);
        if (!el) return;
        let a = andantes.current.get(id);
        if (!a) {
          a =
            tipo === "voa"
              ? { x: -3, y: 0, alvo: 0, vel: 2.1, dir: 1, estado: "fora", ate: t + sorteio(2500, 7000) }
              : {
                  x: tipo === "parado" ? lugarParado(i, lista.length, alcance) : sorteio(0.3, max),
                  y: 0,
                  alvo: 0,
                  vel: 1,
                  dir: 1,
                  estado: "para",
                  ate: tipo === "parado" ? Number.POSITIVE_INFINITY : t + sorteio(300, 2600),
                };
          andantes.current.set(id, a);
          escrever(el, a);
          vestir(el, a);
        }
        if (tipo === "voa") {
          if (a.estado === "fora") {
            if (t < a.ate) return;
            // Cruza o céu do pedaço do mundo que está à vista (uma leitura de layout por voo, não por quadro).
            const inicio = rolo.scrollLeft / u;
            const fim = inicio + rolo.clientWidth / u;
            a.dir = Math.random() < 0.5 ? 1 : -1;
            a.x = a.dir > 0 ? inicio - 2 : fim + 1;
            a.alvo = a.dir > 0 ? fim + 1 : inicio - 2;
            a.estado = "voa";
            vestir(el, a);
          }
          a.x += a.dir * a.vel * dt;
          a.y = 0.28 * Math.sin(t / 420);
          escrever(el, a);
          if ((a.dir > 0 && a.x >= a.alvo) || (a.dir < 0 && a.x <= a.alvo)) {
            a.estado = "fora";
            a.ate = t + sorteio(9000, 22_000);
            vestir(el, a);
          }
          return;
        }
        if (a.estado === "anda") {
          const falta = a.alvo - a.x;
          const andou = a.vel * dt;
          if (Math.abs(falta) <= andou) {
            a.x = a.alvo;
            // Chegou: para um pouco, senta ou dá uma olhada para o outro lado.
            const sorte = Math.random();
            a.estado = sorte < 0.3 ? "senta" : "para";
            if (sorte > 0.7) a.dir = a.dir > 0 ? -1 : 1;
            a.ate = t + (a.estado === "senta" ? sorteio(3000, 6500) : sorteio(900, 3200));
            vestir(el, a);
          } else a.x += Math.sign(falta) * andou;
          escrever(el, a);
        } else if (t >= a.ate) {
          novoPasseio(a);
          vestir(el, a);
        }
      });
      quadro = window.requestAnimationFrame(passo);
    };
    const ligar = () => {
      if (rodando || !visivel || document.hidden) return;
      rodando = true;
      ultimo = performance.now();
      quadro = window.requestAnimationFrame(passo);
    };
    const desligar = () => {
      rodando = false;
      window.cancelAnimationFrame(quadro);
    };
    const olho = new IntersectionObserver(([entrada]) => {
      visivel = Boolean(entrada?.isIntersecting);
      if (visivel) ligar();
      else desligar();
    });
    olho.observe(rolo);
    const aba = () => (document.hidden ? desligar() : ligar());
    document.addEventListener("visibilitychange", aba);
    ligar();
    const mapa = nos.current;
    return () => {
      desligar();
      olho.disconnect();
      document.removeEventListener("visibilitychange", aba);
      // Parado (movimento reduzido): some o que o laço escreveu; o lugar passa a ser o `left` do desenho.
      for (const el of mapa.values()) {
        el.style.transform = "";
        el.style.opacity = "";
      }
    };
  }, [chave, u, alcance, ligado, raiz]);

  return useCallback((id: string) => {
    return (el: HTMLDivElement | null) => {
      if (el) nos.current.set(id, el);
      else {
        nos.current.delete(id);
        andantes.current.delete(id);
      }
    };
  }, []);
}

/* ─── O afeto: carinho, comida e festa deixam quem recebe feliz por um instante ─ */

function useAfeto(temporada: Temporada, modelo: Modelo) {
  const [felizes, setFelizes] = useState<Record<string, number>>({});
  const [frase, setFrase] = useState("");
  const relogios = useRef(new Map<string, number>());
  const vez = useRef(0);
  const [agora, setAgora] = useState(0);
  useEffect(() => {
    const mapa = relogios.current;
    return () => {
      for (const t of mapa.values()) window.clearTimeout(t);
    };
  }, []);
  // A porção servida (o `felizAte` do cantinho): quem come fica feliz até a hora marcada.
  useEffect(() => {
    if (temporada.felizAte <= Date.now()) return;
    const t = window.setTimeout(() => setAgora(Date.now()), temporada.felizAte - Date.now() + 20);
    return () => window.clearTimeout(t);
  }, [temporada.felizAte]);
  const comendo = temporada.felizAte > agora;

  const carinho = (morador: MoradorDoTema) => {
    const id = morador.id;
    setFelizes((f) => ({ ...f, [id]: (f[id] ?? 0) + 1 }));
    const antes = relogios.current.get(id);
    if (antes) window.clearTimeout(antes);
    relogios.current.set(
      id,
      window.setTimeout(() => {
        relogios.current.delete(id);
        setFelizes((f) => Object.fromEntries(Object.entries(f).filter(([k]) => k !== id)));
      }, 2600),
    );
    if (!modelo.comBarras(morador)) return;
    temporada.reagir({ tipo: "carinho", morador: id }, null);
    const dita = fraseDoCarinho(temporada.carregado.tema, nomeDoMorador(morador, modelo.valores), vez.current);
    vez.current += 1;
    setFrase(dita);
    if (dita) temporada.anunciar(dita);
  };

  const comem = comendo ? new Set(quemCome(modelo.presentes, temporada.carregado.tema).map((x) => x.id)) : null;
  return {
    carinho,
    frase,
    /** Feliz agora (carinho ou comida); o número muda a cada carinho, para o coração subir de novo. */
    feliz: (id: string): number | undefined => felizes[id] ?? (comem?.has(id) ? 1 : undefined),
  };
}
type Afeto = ReturnType<typeof useAfeto>;

/* ─── O diorama ───────────────────────────────────────────────────────────── */

function Coracao() {
  return (
    <svg viewBox="0 0 24 24" className={m.coracao} aria-hidden focusable="false">
      <path
        d="M12 21C7 17 3 13.5 3 9.2 3 6.6 5 4.5 7.5 4.5c1.8 0 3.400 1 4.500 2.600C13.100 5.500 14.700 4.500 16.500 4.500 19 4.500 21 6.600 21 9.200 21 13.500 17 17 12 21z"
        fill="#e5484d"
      />
    </svg>
  );
}

function Diorama({
  temporada,
  modelo,
  u,
  afeto,
  rotulo,
  nascer = false,
  festa = false,
  explorar = false,
  selecionado = null,
  aoTocar,
}: {
  temporada: Temporada;
  modelo: Modelo;
  /** Quantos pixels vale uma unidade do mundo. */
  u: number;
  afeto: Afeto;
  /** Nome da região, para o leitor de tela. */
  rotulo: string;
  /** O que não estava aqui quando o diorama abriu nasce com animação. */
  nascer?: boolean;
  /** Fim do lote: confete, luzes e todo mundo feliz. */
  festa?: boolean;
  /** Mundo grande: construções focáveis e arrastar para os lados. */
  explorar?: boolean;
  selecionado?: string | null;
  aoTocar: (morador: MoradorDoTema, peloTeclado: boolean) => void;
}) {
  const id = useId();
  const reduzido = useMovimentoReduzido();
  const periodo = usePeriodo();
  const { carregado, cores, estado } = temporada;
  const { tema, artes } = carregado;
  const mundo = tema.mundo;
  const rolo = useRef<HTMLDivElement>(null);
  const arrasto = useRef<{ x: number; inicio: number } | null>(null);
  // As construções que já existiam ao abrir não se animam de novo (recarregar não repete nada).
  const [iniciais] = useState(() => new Set(modelo.feitas.map((c) => c.id)));
  const [pensamento, setPensamento] = useState<{ id: string; texto: string; chave: number } | null>(null);

  const registrar = useCaminhada({
    moradores: modelo.presentes,
    u,
    alcance: modelo.alcance,
    ligado: !reduzido,
    raiz: rolo,
  });

  // A faixa desliza até a construção mais nova (ao abrir, já começa nela).
  const maisNova = modelo.feitas.at(-1);
  const loteDaMaisNova = maisNova ? modelo.terreno.lotes.find((l) => l.id === maisNova.id) : undefined;
  const centro = loteDaMaisNova ? loteDaMaisNova.x + loteDaMaisNova.largura / 2 : 0;
  const primeira = useRef(true);
  useEffect(() => {
    const el = rolo.current;
    if (!el) return;
    el.scrollTo({
      left: Math.max(0, centro * u - el.clientWidth / 2),
      behavior: primeira.current || reduzido ? "auto" : "smooth",
    });
    primeira.current = false;
  }, [centro, u, reduzido]);

  // Balões de pensamento: raros e curtos, só de quem tem `falas`.
  const comFalas = modelo.presentes.filter((x) => (x.falas?.length ?? 0) > 0);
  const chaveDasFalas = comFalas.map((x) => x.id).join(",");
  useEffect(() => {
    if (reduzido || chaveDasFalas === "") return;
    const ids = chaveDasFalas.split(",");
    let n = 0;
    const t = window.setInterval(() => {
      if (document.hidden) return;
      const quem = ids[Math.floor(Math.random() * ids.length)] as string;
      const falas = temporada.carregado.tema.mundo?.moradores.find((x) => x.id === quem)?.falas ?? [];
      const texto = falas[Math.floor(Math.random() * falas.length)];
      n += 1;
      if (texto) setPensamento({ id: quem, texto, chave: n });
    }, 19_000);
    return () => window.clearInterval(t);
  }, [reduzido, chaveDasFalas, temporada.carregado.tema.mundo]);

  if (!mundo) return null;
  const comprimento = modelo.terreno.comprimento;
  const fimDoVaral = Math.max(
    ...modelo.terreno.lotes.filter((l) => modelo.prontas.has(l.id)).map((l) => l.x + l.largura),
    0,
  );
  const bandeira = 0.5 * u;
  const alturaDoVaral = 0.5 * u;
  const mascoteEm = loteDaMaisNova ? loteDaMaisNova.x + loteDaMaisNova.largura + 0.1 : 1;
  const humorGeral = COR_DO_HUMOR[humorDoMundo(estado, modelo.presentes, tema)];

  return (
    <div
      className={m.diorama}
      data-diorama=""
      style={
        {
          "--u": `${u}px`,
          "--ceu": mundo.ceu?.[periodo] ?? CEU_PADRAO[periodo],
          "--chao": mundo.chao ?? CHAO_PADRAO,
          "--acento": cores.acento,
          "--suave": cores.suave,
        } as CSSProperties
      }
    >
      <span
        aria-hidden
        className={cn(m.astro, periodo === "tarde" && m.astroDaTarde, periodo === "noite" && m.astroDaNoite)}
      />
      {periodo === "noite" ? <span aria-hidden className={m.estrelas} /> : null}
      {periodo === "noite" ? null : (
        <>
          <span aria-hidden className={m.nuvem} />
          <span aria-hidden className={m.nuvem} />
        </>
      )}
      <div
        ref={rolo}
        tabIndex={0}
        role="region"
        aria-label={rotulo}
        className={cn(m.rolo, explorar && m.arrastavel)}
        onKeyDown={(e) => {
          // Só na janela grande as setas andam pelo mundo (e ficam aqui, sem virar veredito por baixo). Na
          // faixa ao lado da carta, as setas continuam sendo o veredito: depois de clicar num morador o foco
          // ficava aqui e a seta rolava a faixa em vez de dar a nota.
          if (!explorar && (e.key === "ArrowLeft" || e.key === "ArrowRight")) return;
          const passos: Record<string, number> = { ArrowLeft: -3 * u, ArrowRight: 3 * u, Home: -1e6, End: 1e6 };
          const passoDaTecla = passos[e.key];
          if (passoDaTecla === undefined) return;
          e.preventDefault();
          e.stopPropagation();
          e.currentTarget.scrollBy({ left: passoDaTecla, behavior: reduzido ? "auto" : "smooth" });
        }}
        onPointerDown={(e) => {
          if (!explorar || e.pointerType !== "mouse" || (e.target as Element).closest("button")) return;
          arrasto.current = { x: e.clientX, inicio: e.currentTarget.scrollLeft };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (arrasto.current) e.currentTarget.scrollLeft = arrasto.current.inicio - (e.clientX - arrasto.current.x);
        }}
        onPointerUp={() => {
          arrasto.current = null;
        }}
        onPointerCancel={() => {
          arrasto.current = null;
        }}
      >
        {/* Uma folga no fim do terreno: é onde o mascote fica ao lado da última construção. */}
        <div className={m.mundo} style={{ width: (comprimento + 1.5) * u }}>
          {fimDoVaral > 0 ? (
            <svg
              className={cn(m.varal, festa && m.varalEmFesta)}
              width={(fimDoVaral + 0.6) * u}
              height={alturaDoVaral}
              aria-hidden
              focusable="false"
            >
              <defs>
                <pattern id={`${id}-varal`} width={bandeira * 2} height={alturaDoVaral} patternUnits="userSpaceOnUse">
                  <path d={`M0 1H${bandeira}L${bandeira / 2} ${alturaDoVaral}Z`} fill={cores.acento} />
                  <path
                    d={`M${bandeira} 1H${bandeira * 2}L${bandeira * 1.5} ${alturaDoVaral}Z`}
                    fill={cores.suave}
                    stroke={cores.acento}
                    strokeWidth="0.6"
                  />
                </pattern>
              </defs>
              <rect width="100%" height="100%" fill={`url(#${id}-varal)`} />
              <path d="M0 1H100000" stroke="#1b181377" strokeWidth="1" />
            </svg>
          ) : null}

          <div aria-hidden className={m.chao} />

          {modelo.terreno.lotes.map((lote) => {
            const c = modelo.doTema.find((x) => x.id === lote.id);
            if (!c) return null;
            if (!modelo.prontas.has(c.id)) {
              return (
                <span
                  key={c.id}
                  aria-hidden
                  className={m.lote}
                  style={{ left: (lote.x + 0.1) * u, width: Math.max(0, lote.largura - 0.2) * u }}
                />
              );
            }
            const nova = nascer && !iniciais.has(c.id);
            const porDentro = (lote.altura + 0.5) * u + 24 > MEDIDAS_DO_MUNDO.altura * u;
            const conteudo = (
              <>
                <span aria-hidden className={m.poeira} />
                <span
                  aria-hidden
                  className={m.arte}
                  // SVG saneado no servidor (temporada/svg.ts): sem script, evento, estilo ou link externo.
                  dangerouslySetInnerHTML={{ __html: (reduzido ? artes[c.arte]?.estatica : artes[c.arte]?.svg) ?? "" }}
                />
                <span aria-hidden className={m.andaime} />
                <span aria-hidden className={m.brilho} />
                <span aria-hidden className={cn(m.placa, porDentro && m.placaPorDentro)}>
                  {c.nome}
                </span>
              </>
            );
            const comum = {
              "data-construcao": c.id,
              ...(nova ? { "data-nasceu": "" } : {}),
              className: cn(m.construcao, m[c.camada], nova && m.nasce),
              style: { left: lote.x * u, width: lote.largura * u, height: lote.altura * u },
            };
            return explorar ? (
              <button key={c.id} type="button" aria-label={c.nome} {...comum}>
                {conteudo}
              </button>
            ) : (
              <div key={c.id} role="img" aria-label={c.nome} {...comum}>
                {conteudo}
              </div>
            );
          })}

          <span className={m.mascote} style={{ left: mascoteEm * u }} aria-hidden data-mascote="">
            <MorkVestido temporada={temporada} px={Math.max(14, Math.round(1.2 * u))} />
            {mundo.marcador ? <span className={m.losango} style={{ "--humor": humorGeral } as CSSProperties} /> : null}
          </span>

          {modelo.presentes.map((morador, i) => {
            const feliz = festa ? 1 : afeto.feliz(morador.id);
            const nome = nomeDoMorador(morador, modelo.valores);
            const arte = feliz !== undefined && morador.arteFeliz ? morador.arteFeliz : morador.arte;
            const barras = modelo.comBarras(morador) ? barrasDe(estado, morador.id) : undefined;
            return (
              <div
                key={morador.id}
                ref={registrar(morador.id)}
                data-morador={morador.id}
                className={cn(m.morador, morador.tipo === "voa" && m.voador)}
                style={reduzido ? { left: lugarParado(i, modelo.presentes.length, modelo.alcance) * u } : undefined}
              >
                <div className={cn(m.corpo, feliz !== undefined && m.feliz)} data-estado="para">
                  <button
                    type="button"
                    className={m.toque}
                    aria-label={barras ? `${nome}: fazer carinho` : nome}
                    aria-pressed={selecionado === morador.id}
                    onClick={(e) => aoTocar(morador, e.detail === 0)}
                  >
                    <span
                      aria-hidden
                      className={m.figura}
                      // SVG saneado no servidor (temporada/svg.ts).
                      dangerouslySetInnerHTML={{ __html: (reduzido ? artes[arte]?.estatica : artes[arte]?.svg) ?? "" }}
                    />
                  </button>
                </div>
                {mundo.marcador && selecionado === morador.id ? (
                  <span
                    aria-hidden
                    className={m.losango}
                    style={{ "--humor": COR_DO_HUMOR[humorDe(barras)] } as CSSProperties}
                  />
                ) : null}
                {feliz !== undefined && !festa ? <Coracao key={`coracao-${feliz}`} /> : null}
                {pensamento?.id === morador.id && !reduzido ? (
                  <span key={`pensamento-${pensamento.chave}`} aria-hidden className={m.pensamento}>
                    {pensamento.texto}
                  </span>
                ) : null}
              </div>
            );
          })}
        </div>
      </div>

      {festa ? (
        <>
          <span aria-hidden className={m.luzes} />
          {Array.from({ length: 22 }, (_, i) => (
            <span
              key={i}
              aria-hidden
              className={m.confete}
              style={
                {
                  left: `${((i * 37) % 97) + 1.5}%`,
                  background: [cores.acento, "#ffd766", cores.suave, "#ffffff"][i % 4],
                  "--queda": `${2.2 + ((i * 13) % 9) / 6}s`,
                  "--espera": `${((i * 29) % 17) / 8}s`,
                  "--giro": `${200 + ((i * 53) % 300)}deg`,
                  "--pouso": `${8 + ((i * 41) % 60)}%`,
                } as CSSProperties
              }
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

/* ─── O cartãozinho do morador (nome, barras, carinho) ────────────────────── */

function Barra({ rotulo, valor }: { rotulo: string; valor: number }) {
  const cor = COR_DO_HUMOR[valor >= 60 ? "alto" : valor >= 30 ? "medio" : "baixo"];
  return (
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline justify-between gap-2 text-[0.62rem] font-semibold text-foreground-muted">
        <span className="truncate">{rotulo}</span>
        <span className="tabular-nums">{valor}</span>
      </div>
      <div
        className={m.barra}
        role="meter"
        aria-label={rotulo}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={valor}
        style={{ "--humor": cor } as CSSProperties}
      >
        <span style={{ width: `${valor}%` }} />
      </div>
    </div>
  );
}

function CartaoDoMorador({
  temporada,
  modelo,
  morador,
  afeto,
  aoFechar,
}: {
  temporada: Temporada;
  modelo: Modelo;
  morador: MoradorDoTema;
  afeto: Afeto;
  aoFechar: () => void;
}) {
  const { cores, carregado, estado } = temporada;
  const textos = carregado.tema.mundo?.necessidades;
  const barras = modelo.comBarras(morador) && textos ? barrasDe(estado, morador.id) : undefined;
  return (
    <div data-cartao-do-morador={morador.id} className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <p className="min-w-0 truncate text-small font-bold text-foreground">
          {nomeDoMorador(morador, modelo.valores)}
        </p>
        <button
          type="button"
          onClick={aoFechar}
          className={cn(
            "grid size-7 shrink-0 place-items-center rounded-full text-foreground-muted hover:bg-surface-hover",
            FOCO,
          )}
        >
          <span className="sr-only">Fechar o cartão do morador</span>
          <svg viewBox="0 0 12 12" className="size-3" aria-hidden focusable="false">
            <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      </div>
      {barras && textos ? (
        <div className="flex items-end gap-3">
          <Barra rotulo={textos.fome} valor={barras.fome} />
          <Barra rotulo={textos.carinho} valor={barras.carinho} />
          <button
            type="button"
            data-carinho=""
            onClick={() => afeto.carinho(morador)}
            className={cn(
              "inline-flex min-h-9 shrink-0 items-center rounded-full px-3 text-xs font-semibold text-white",
              FOCO,
            )}
            style={{ background: cores.acento }}
          >
            Carinho
          </button>
        </div>
      ) : null}
      {afeto.frase ? <p className="text-[0.7rem] leading-snug text-foreground-muted">{afeto.frase}</p> : null}
    </div>
  );
}

/** A linha discreta da faixa: só o texto do mundo vazio ou a frase de quem está com fome. */
function linhaDoMundo(temporada: Temporada, modelo: Modelo): string {
  const { tema } = temporada.carregado;
  const mundo = tema.mundo;
  if (!mundo) return "";
  if (modelo.feitas.length === 0) return mundo.vazio ? preencherSemSobra(mundo.vazio, modelo.valores) : "";
  const comFome = quemTemFome(temporada.estado, modelo.presentes, tema)[0];
  if (comFome && mundo.necessidades?.comFome) {
    return preencherSemSobra(mundo.necessidades.comFome, { morador: nomeDoMorador(comFome, modelo.valores) });
  }
  return "";
}

interface PropsDoMundo {
  temporada: Temporada;
  /** Cartas já FECHADAS (com nota e com o "Próxima" dado), pela conta real da tela. */
  fechadas: number;
  total: number;
}

/* ─── O caso, visto de fora da janela ─────────────────────────────────────── */

/**
 * Jogo: o botão do caderno, o selo das pistas que esperam na vila e, quando a
 * acusação libera, o chamado (o botão do caderno vira o da acusação, cheio).
 * Vale na faixa e na tela final. Sem `caso` no tema, nada.
 */
function LinhaDoCaso({
  temporada,
  fechadas,
  total,
  aoAbrir,
  larga = false,
}: PropsDoMundo & {
  aoAbrir: (aba: AbaDaVila) => void;
  /** Tela final: há espaço para a frase do chamado ao lado do botão. */
  larga?: boolean;
}) {
  const { cores, carregado } = temporada;
  const caso = carregado.tema.caso;
  if (!caso) return null;
  const { esperando, podeAcusar } = situacaoDoCaso(temporada, fechadas, total);
  const chamado = caso.acusacao.chamado ?? CHAMADO_DA_ACUSACAO;
  return (
    <div
      data-linha-do-caso=""
      className={cn("flex flex-wrap items-center gap-2 pt-0.5 pb-1", larga ? "justify-start" : "justify-between")}
    >
      {podeAcusar ? (
        <button
          type="button"
          aria-haspopup="dialog"
          data-botao-do-caderno=""
          data-chamado-da-acusacao=""
          title={chamado}
          onClick={() => aoAbrir("caderno")}
          className={cn(
            "inline-flex min-h-7 items-center gap-1.5 rounded-full bg-[#b3261e] px-3 text-[0.7rem] font-bold text-white",
            FOCO,
          )}
        >
          <span aria-hidden className="size-1.5 rounded-full bg-[#ffd54a]" />
          {caso.acusacao.rotulo ?? "Fazer a acusação"}
        </button>
      ) : (
        <button
          type="button"
          aria-haspopup="dialog"
          data-botao-do-caderno=""
          onClick={() => aoAbrir("caderno")}
          className={cn(
            "-ml-1.5 inline-flex min-h-7 items-center gap-1 rounded-full px-2 text-[0.7rem] font-bold hover:bg-surface-hover",
            FOCO,
          )}
          style={{ color: cores.acento }}
        >
          <svg viewBox="0 0 20 20" className="size-3.5" aria-hidden focusable="false">
            <path
              d="M5 3h9a2 2 0 012 2v12H7a2 2 0 01-2-2zM5 15a2 2 0 012-2h9M8 6.5h5M8 9.5h3"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {caso.rotuloBotao ?? "Caderno do caso"}
        </button>
      )}
      {podeAcusar && larga ? <p className="text-xs font-semibold text-foreground">{chamado}</p> : null}
      {esperando > 0 ? (
        <button
          type="button"
          aria-haspopup="dialog"
          data-selo-do-caso={esperando}
          onClick={() => aoAbrir("vila")}
          className={cn(
            "inline-flex min-h-7 items-center gap-1 rounded-full bg-[#1f2a44] px-2.5 text-[0.66rem] font-bold text-white tabular-nums",
            FOCO,
          )}
        >
          <svg viewBox="0 0 20 20" className="size-3" aria-hidden focusable="false">
            <circle cx="8.5" cy="8.5" r="5" fill="none" stroke="currentColor" strokeWidth="2.2" />
            <path d="M12.4 12.4L17 17" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          </svg>
          {esperando === 1 ? "1 pista na vila" : `${esperando} pistas na vila`}
        </button>
      ) : null}
    </div>
  );
}

/* ─── A faixa viva ────────────────────────────────────────────────────────── */

export function FaixaDoMundo({
  temporada,
  fechadas,
  total,
  compacta = false,
}: PropsDoMundo & {
  /** Celular: baixa, dentro da barra fixa, e ela pode recolher. */
  compacta?: boolean;
}) {
  const modelo = modeloDoMundo(temporada, fechadas, total);
  const afeto = useAfeto(temporada, modelo);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [janela, setJanela] = useState<AbaDaVila | null>(null);
  const { cores, carregado, estado } = temporada;
  const mundo = carregado.tema.mundo;
  if (!mundo) return null;
  const nome = preencherSemSobra(mundo.nome, modelo.valores);
  const rotuloDoBotao = mundo.rotuloBotao ? preencherSemSobra(mundo.rotuloBotao, modelo.valores) : "Ver o mundo";
  const contagem = `${modelo.resumo.feitas} de ${modelo.resumo.total}`;
  const morador = modelo.presentes.find((x) => x.id === selecionado);
  const janelaAberta = janela ? (
    <JanelaDoMundo
      temporada={temporada}
      fechadas={fechadas}
      total={total}
      aba={janela}
      aoFechar={() => setJanela(null)}
    />
  ) : null;

  if (compacta) {
    const recolhida = estado.mundo.recolhida === true;
    const recolher = (sim: boolean) =>
      temporada.mudar((e) => {
        const { recolhida: _antes, ...resto } = e.mundo;
        return { ...e, mundo: sim ? { ...resto, recolhida: true } : resto };
      });
    const BOTAO = cn("grid size-8 place-items-center rounded-full bg-white/90 text-[#1b1813] shadow-sm", FOCO);
    return (
      <section
        data-faixa-do-mundo="compacta"
        aria-label={nome}
        className="relative mb-2 overflow-hidden rounded-xl border lg:hidden"
        style={{ borderColor: `${cores.acento}33` }}
      >
        <p className="sr-only">{modelo.resumo.texto}</p>
        {recolhida ? (
          <button
            type="button"
            aria-expanded={false}
            onClick={() => recolher(false)}
            className={cn("flex min-h-9 w-full items-center justify-between gap-2 px-3 text-xs font-semibold", FOCO)}
            style={{ background: cores.suave, color: cores.acento }}
          >
            <span className="truncate">
              {nome} <span className="tabular-nums opacity-80">· {contagem}</span>
            </span>
            <span>Mostrar</span>
          </button>
        ) : (
          <>
            <Diorama
              temporada={temporada}
              modelo={modelo}
              u={13}
              afeto={afeto}
              rotulo={`${nome}: role para os lados`}
              nascer
              aoTocar={(x) => afeto.carinho(x)}
            />
            <div className="absolute top-1 right-1 flex items-center gap-1">
              <span className="pointer-events-none rounded-full bg-white/90 px-2 py-0.5 text-[0.62rem] font-bold text-[#1b1813] tabular-nums shadow-sm">
                {contagem}
              </span>
              <button type="button" aria-haspopup="dialog" onClick={() => setJanela("vila")} className={BOTAO}>
                <span className="sr-only">{rotuloDoBotao}</span>
                <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden focusable="false">
                  <path
                    d="M9.500 2.500h4v4M6.500 13.500h-4v-4M13.500 2.500L9 7M2.500 13.500L7 9"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
              <button type="button" aria-expanded onClick={() => recolher(true)} className={BOTAO}>
                <span className="sr-only">Recolher o mundo</span>
                <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden focusable="false">
                  <path
                    d="M3.500 6l4.500 4.500L12.500 6"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.8"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            </div>
          </>
        )}
        {janelaAberta}
      </section>
    );
  }

  const linha = linhaDoMundo(temporada, modelo);
  return (
    <section
      data-faixa-do-mundo="lateral"
      aria-label={nome}
      className="z-10 mt-auto hidden overflow-hidden rounded-2xl border bg-white shadow-lg lg:sticky lg:bottom-4 lg:block"
      style={{ borderColor: `${cores.acento}44` }}
    >
      <p className="sr-only">{modelo.resumo.texto}</p>
      <div className="px-3.5 py-1.5">
        {morador ? (
          <CartaoDoMorador
            temporada={temporada}
            modelo={modelo}
            morador={morador}
            afeto={afeto}
            aoFechar={() => setSelecionado(null)}
          />
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-small leading-tight font-bold text-foreground">
                {nome} <span className="text-xs font-semibold text-foreground-muted tabular-nums">· {contagem}</span>
              </p>
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setJanela("vila")}
                className={cn(
                  "-mr-1.5 inline-flex min-h-8 shrink-0 items-center rounded-full px-2.5 text-xs font-semibold hover:bg-surface-hover",
                  FOCO,
                )}
                style={{ color: cores.acento }}
              >
                {rotuloDoBotao}
              </button>
            </div>
            {linha ? <p className="truncate pb-0.5 text-[0.7rem] leading-snug text-foreground-muted">{linha}</p> : null}
            <LinhaDoCaso temporada={temporada} fechadas={fechadas} total={total} aoAbrir={setJanela} />
          </>
        )}
      </div>
      <Diorama
        temporada={temporada}
        modelo={modelo}
        u={24}
        afeto={afeto}
        rotulo={`${nome}: role para os lados`}
        nascer
        selecionado={selecionado}
        aoTocar={(x, peloTeclado) => {
          setSelecionado(x.id);
          if (peloTeclado) afeto.carinho(x);
        }}
      />
      {janelaAberta}
    </section>
  );
}

/* ─── A janela grande ─────────────────────────────────────────────────────── */

export function JanelaDoMundo({
  temporada,
  fechadas,
  total,
  aoFechar,
  aba,
}: PropsDoMundo & { aoFechar: () => void; /** Jogo: a aba em que a janela abre (padrão: a vila). */ aba?: AbaDaVila }) {
  const tituloId = useId();
  const largo = useLargo();
  const modelo = modeloDoMundo(temporada, fechadas, total);
  const afeto = useAfeto(temporada, modelo);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  // Com `modelos` e WebGL, ou com qualquer peça do jogo, vale a janela da vila (3D, abas, interações).
  const [daVila] = useState(
    () => temJogo(temporada.carregado.tema) || (Boolean(temporada.carregado.tema.modelos) && temWebGL()),
  );
  const { cores, carregado } = temporada;
  const mundo = carregado.tema.mundo;
  if (!mundo) return null;
  const nome = preencherSemSobra(mundo.nome, modelo.valores);
  const morador = modelo.presentes.find((x) => x.id === selecionado);
  const { feitas, total: todas, faltam } = modelo.resumo;
  const fechou = total > 0 && fechadas >= total;
  const resumo = `${feitas} de ${todas} ${todas === 1 ? "construção" : "construções"}${
    faltam > 0 ? ` · ${faltam === 1 ? "falta 1" : `faltam ${faltam}`}` : " · mundo completo"
  }`;
  // A vista 2D de sempre: o mundo para andar com as setas, o cartão do morador e o que já foi construído.
  const corpo = (
    <>
      <Diorama
        temporada={temporada}
        modelo={modelo}
        u={largo ? 44 : 26}
        afeto={afeto}
        rotulo={`${nome}: use as setas ou arraste para andar pelo mundo`}
        explorar
        festa={fechou}
        selecionado={selecionado}
        aoTocar={(x, peloTeclado) => {
          setSelecionado(x.id);
          if (peloTeclado) afeto.carinho(x);
        }}
      />
      <div className="grid gap-x-8 gap-y-4 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] sm:px-6">
        <div className="min-w-0">
          {morador ? (
            <div className="rounded-xl border px-3.5 py-3" style={{ borderColor: `${cores.acento}33` }}>
              <CartaoDoMorador
                temporada={temporada}
                modelo={modelo}
                morador={morador}
                afeto={afeto}
                aoFechar={() => setSelecionado(null)}
              />
            </div>
          ) : (
            <p className="text-xs leading-relaxed text-foreground-muted">
              Arraste ou use as setas para andar pelo mundo.
              {modelo.presentes.length > 0 ? " Toque num morador para ver como ele está." : ""}
            </p>
          )}
          {fechou && mundo.festa ? (
            <p className="mt-3 text-small font-semibold text-foreground">
              {preencherSemSobra(mundo.festa, modelo.valores)}
            </p>
          ) : null}
        </div>
        <div className="min-w-0">
          <h3 className="text-xs font-bold tracking-wide text-foreground-muted uppercase">Já construído</h3>
          {modelo.feitas.length === 0 ? (
            <p className="mt-1.5 text-xs text-foreground-muted">
              {mundo.vazio
                ? preencherSemSobra(mundo.vazio, modelo.valores)
                : "Ainda nada. A primeira construção vem com o trabalho."}
            </p>
          ) : (
            <ol data-lista-do-mundo="" className="mt-1.5 flex flex-wrap gap-1.5">
              {modelo.feitas.map((c) => (
                <li
                  key={c.id}
                  className="rounded-full px-2.5 py-0.5 text-[0.7rem] font-semibold"
                  style={{ background: cores.suave, color: cores.acento }}
                >
                  {c.nome}
                </li>
              ))}
            </ol>
          )}
          {/* Sem spoiler: só quantas faltam, nunca o que são. */}
          {faltam > 0 ? (
            <p className="mt-2 text-xs text-foreground-subtle tabular-nums">
              {faltam === 1 ? "Falta 1 construção." : `Faltam ${faltam} construções.`}
            </p>
          ) : null}
        </div>
      </div>
    </>
  );
  if (daVila) {
    return (
      <JanelaDaVila
        temporada={temporada}
        fechadas={fechadas}
        total={total}
        aoFechar={aoFechar}
        {...(aba ? { aba } : {})}
        nome={nome}
        resumo={resumo}
        corpoEm2D={corpo}
      />
    );
  }
  return (
    <JanelaDaTemporada rotuloId={tituloId} aoFechar={aoFechar} className="max-w-[70rem]">
      <div data-janela-do-mundo="" className="overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 pt-4 pb-3 sm:px-6">
          <div className="min-w-0">
            <h2 id={tituloId} className="font-display text-h4 leading-tight font-bold text-foreground">
              {nome}
            </h2>
            <p className="mt-0.5 text-xs text-foreground-muted tabular-nums">{resumo}</p>
          </div>
          <button
            type="button"
            onClick={aoFechar}
            className={cn(
              "inline-flex min-h-9 shrink-0 items-center rounded-full border border-border-strong px-3.5 text-xs font-semibold text-foreground hover:bg-surface-hover",
              FOCO,
            )}
          >
            Fechar
          </button>
        </div>
        {corpo}
      </div>
    </JanelaDaTemporada>
  );
}

/* ─── A tela final ────────────────────────────────────────────────────────── */

export function MundoNaTelaFinal({ temporada, fechadas, total }: PropsDoMundo) {
  const largo = useLargo();
  const modelo = modeloDoMundo(temporada, fechadas, total);
  const afeto = useAfeto(temporada, modelo);
  const [janela, setJanela] = useState<AbaDaVila | null>(null);
  const { cores, carregado } = temporada;
  const mundo = carregado.tema.mundo;
  if (!mundo) return null;
  const nome = preencherSemSobra(mundo.nome, modelo.valores);
  const fechou = total > 0 && fechadas >= total;
  return (
    <div data-mundo-final="" className="border-t" style={{ borderColor: `${cores.acento}22` }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 pt-4 pb-3 sm:px-7">
        <h3 className="font-display text-body font-bold text-foreground">
          {nome}{" "}
          <span className="text-small text-foreground-muted tabular-nums">
            {modelo.resumo.feitas} de {modelo.resumo.total}
          </span>
        </h3>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setJanela("vila")}
          className={cn("rounded-full px-3 py-1 text-xs font-semibold hover:bg-surface-hover", FOCO)}
          style={{ color: cores.acento }}
        >
          {mundo.rotuloBotao ? preencherSemSobra(mundo.rotuloBotao, modelo.valores) : "Ver o mundo"}
        </button>
      </div>
      {/* Jogo: o caderno, as pistas que esperam e o chamado da acusação continuam à mão no fim do lote. */}
      {carregado.tema.caso ? (
        <div className="px-5 pb-2 sm:px-7">
          <LinhaDoCaso temporada={temporada} fechadas={fechadas} total={total} aoAbrir={setJanela} larga />
        </div>
      ) : null}
      <p className="sr-only">{modelo.resumo.texto}</p>
      <Diorama
        temporada={temporada}
        modelo={modelo}
        u={largo ? 34 : 20}
        afeto={afeto}
        rotulo={`${nome}: role para os lados`}
        festa={fechou}
        aoTocar={(x) => afeto.carinho(x)}
      />
      {fechou && mundo.festa ? (
        <p
          data-festa-do-mundo=""
          className="px-5 pt-3 pb-4 text-center font-display text-body font-bold text-foreground sm:px-7"
        >
          {preencherSemSobra(mundo.festa, modelo.valores)}
        </p>
      ) : (
        <div className="pb-1" />
      )}
      {janela ? (
        <JanelaDoMundo
          temporada={temporada}
          fechadas={fechadas}
          total={total}
          aba={janela}
          aoFechar={() => setJanela(null)}
        />
      ) : null}
    </div>
  );
}
