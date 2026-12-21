"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  cartaoDeTituloAte,
  ceuDaCena,
  cinemaVisto,
  construcoesFeitas,
  dadosDoPalco,
  gentesECoisas,
  formatarKg,
  kgDoados,
  legendaEm,
  moradoresPresentes,
  nomeDoMorador,
  preencherSemSobra,
  valoresDaTemporada,
  verCinema,
  type CenaDoCinema,
  type DadosDoPalco,
  type Periodo,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import c from "./cinema.module.css";
import { FOCO, useMovimentoReduzido } from "./comum";
import { prenderTab } from "./janela";
import type { Temporada } from "./motor-cliente";

/**
 * CINEMA (docs/TEMPORADAS.md): as cutscenes na tela. Um filme curto em 3D, em
 * tela cheia, com barras, cartão de título, legendas e "pular" sempre à vista.
 * O motor 3D (three) só é baixado aqui, por import dinâmico, e só quando o
 * tema tem `cinema` ou `modelos`. Sem WebGL ou com movimento reduzido, vira
 * uma sequência parada: um quadro por legenda e o botão "Continuar". Nunca
 * bloqueia nem altera nota; aberta (ou pulada), conta como vista.
 */

type Palco3D = typeof import("@/lib/outbound/temporada/tres/palco3d");
let palco: Promise<Palco3D> | undefined;
/** O motor 3D, baixado uma vez só (e só no cliente). */
export function carregarPalco(): Promise<Palco3D> {
  if (!palco) {
    const pedido = import("@/lib/outbound/temporada/tres/palco3d");
    palco = pedido;
    // Falhou (rede caiu no meio): a próxima tentativa baixa de novo, em vez de repetir o erro até recarregar.
    pedido.catch(() => {
      if (palco === pedido) palco = undefined;
    });
  }
  return palco;
}

let gl: boolean | undefined;
/** O navegador desenha WebGL 2? (Conferido uma vez; o contexto de teste é solto na hora.) */
export function temWebGL(): boolean {
  if (gl === undefined) {
    try {
      const contexto = document.createElement("canvas").getContext("webgl2");
      gl = Boolean(contexto);
      contexto?.getExtension("WEBGL_lose_context")?.loseContext();
    } catch {
      gl = false;
    }
  }
  return gl;
}

/** Tema com cinema: baixa o motor 3D quando o navegador estiver ocioso, para a primeira cena não engasgar. */
export function usePreCargaDoCinema(ativo: boolean) {
  useEffect(() => {
    if (!ativo || !temWebGL()) return;
    const baixar = () => void carregarPalco().catch(() => {});
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(baixar, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(baixar, 1500);
    return () => window.clearTimeout(id);
  }, [ativo]);
}

/** O que vai para o palco 3D agora: a vila com o que ela já construiu e quem mora nela. */
export function palcoDaTemporada(temporada: Temporada, fechadas: number, total: number): DadosDoPalco {
  const { estado, carregado, nome } = temporada;
  const { tema, artes } = carregado;
  const base = { fechadas, total, reescritas: temporada.contagem().reescritas };
  const valores = valoresDaTemporada(estado, tema, { nome, total });
  const presentes = moradoresPresentes(estado, base, tema);
  // Jogo: só quem está na vila AGORA (o `quando` e o `ate` de cada personagem e adereço valem na cutscene).
  const aqui = gentesECoisas(estado, base, tema);
  return dadosDoPalco({
    tema,
    artes,
    casa: estado.casa,
    feitas: new Set(construcoesFeitas(estado, base, tema).map((x) => x.id)),
    presentes: new Set(presentes.map((x) => x.id)),
    nomes: Object.fromEntries(presentes.map((x) => [x.id, nomeDoMorador(x, valores)])),
    // O confete sem cor própria sai nas cores da casa dela.
    festa: [temporada.cores.acento, temporada.cores.suave],
    personagens: aqui.personagens,
    aderecos: aqui.aderecos,
  });
}

const CEU_PARADO: Record<Periodo, [string, string]> = {
  dia: ["#3f93e2", "#cfe9f8"],
  tarde: ["#4a4c9f", "#ffb98a"],
  noite: ["#060a22", "#2a3a6e"],
};

const nadaParaOuvir = () => () => {};
const ESPERA_DO_MOTOR_MS = 1500;
const SAIDA_MS = 420;

export function CinemaNaTela({
  temporada,
  cena,
  aoFechar,
  rever = false,
}: {
  temporada: Temporada;
  cena: CenaDoCinema;
  aoFechar: () => void;
  /** Vista de novo pelo diário: não mexe no documento da temporada. */
  rever?: boolean;
}) {
  const montado = useSyncExternalStore(
    nadaParaOuvir,
    () => true,
    () => false,
  );
  if (!montado) return null;
  return createPortal(<Projecao temporada={temporada} cena={cena} aoFechar={aoFechar} rever={rever} />, document.body);
}

function Projecao({
  temporada,
  cena,
  aoFechar,
  rever,
}: {
  temporada: Temporada;
  cena: CenaDoCinema;
  aoFechar: () => void;
  rever: boolean;
}) {
  const tituloId = useId();
  const reduzido = useMovimentoReduzido();
  const { carregado, estado, nome, cores } = temporada;
  const { tema } = carregado;
  // Fixos enquanto a cena durar: o lote como estava ao abrir, a hora e se há WebGL.
  const [lote] = useState(() => temporada.contagem());
  const [periodo] = useState<Periodo>(() => ceuDaCena(cena, new Date().getHours()));
  const [semGl] = useState(() => !temWebGL());
  const parado = reduzido || semGl;

  const valores = {
    ...valoresDaTemporada(estado, tema, {
      nome,
      total: lote.total,
      ...(tema.doacao ? { kg: formatarKg(kgDoados(lote, tema)) } : {}),
    }),
    // {n}: as cartas do gatilho; no fim, o lote inteiro; nos outros, as já fechadas (pela conta do motor).
    n:
      "cartas" in cena.quando
        ? cena.quando.cartas
        : "fim" in cena.quando
          ? lote.total
          : Math.max(estado.avancadas, lote.fechadas ?? 0),
  };
  const titulo = cena.titulo ? preencherSemSobra(cena.titulo, valores) : "";
  const subtitulo = cena.subtitulo ? preencherSemSobra(cena.subtitulo, valores) : "";
  const falas = cena.legendas.map((l) => ({
    quem: l.quem ? preencherSemSobra(l.quem, valores) : "",
    texto: preencherSemSobra(l.texto, valores),
  }));
  const cartaoAte = titulo ? cartaoDeTituloAte(cena.duracaoMs) : 0;

  const [fase, setFase] = useState<"toca" | "sai">("toca");
  const [comImagem, setComImagem] = useState(false);
  const [noCartao, setNoCartao] = useState(Boolean(titulo));
  const [legenda, setLegenda] = useState(-1);
  // Versão parada: o cartão de título (se houver) e depois uma legenda por vez.
  const passos = [...(titulo ? [-1] : []), ...falas.map((_, i) => i)];
  const [passo, setPasso] = useState(0);

  const caixaRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const lonaRef = useRef<HTMLCanvasElement>(null);
  const andamentoRef = useRef<HTMLSpanElement>(null);
  const pularRef = useRef<HTMLButtonElement>(null);
  const continuarRef = useRef<HTMLButtonElement>(null);
  const filmeRef = useRef<Awaited<ReturnType<Palco3D["criarFilme"]>> | null>(null);
  /** A fração da cena que está na tela (o relógio escreve; o motor lê ao chegar). */
  const tempoRef = useRef(0);
  const fecharRef = useRef(aoFechar);
  const temporadaRef = useRef(temporada);
  useEffect(() => {
    fecharRef.current = aoFechar;
    temporadaRef.current = temporada;
  });

  const saindo = useRef(false);
  const sair = useCallback(() => {
    if (saindo.current) return;
    saindo.current = true;
    setFase("sai");
    window.setTimeout(() => fecharRef.current(), reduzido ? 0 : SAIDA_MS);
  }, [reduzido]);

  // Ao abrir: conta como vista, prende a rolagem e o foco; ao fechar, devolve o foco a quem o tinha.
  useEffect(() => {
    if (!rever) temporadaRef.current.mudar((e) => verCinema(e, cena.id, new Date()));
    let antes = document.activeElement as HTMLElement | null;
    const caixa = caixaRef.current;
    // O foco vai para a CENA, não para o "Pular": um Enter ou Espaço que já vinha a caminho (ela estava
    // clicando em "Próxima") não pula a cutscene sem querer. Tab chega aos botões; Esc pula.
    const meu = () => (continuarRef.current ?? caixaRef.current)?.focus({ preventScroll: true });
    meu();
    // Quem abrir por baixo (um passo da apresentação, a carta nova) e pedir o foco espera: ele fica
    // na cena, e quem pediu por último o recebe de volta quando ela sair.
    const segurar = (e: FocusEvent) => {
      const alvo = e.target instanceof HTMLElement ? e.target : null;
      if (!alvo || caixaRef.current?.contains(alvo)) return;
      antes = alvo;
      meu();
    };
    document.addEventListener("focusin", segurar);
    const rolagem = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.removeEventListener("focusin", segurar);
      document.documentElement.style.overflow = rolagem;
      // Quem tinha o foco o recebe de volta; se ele saiu da tela enquanto a cena tocava (o último passo da
      // apresentação, por exemplo), o foco vai para a carta (ou para o título da tela final), nunca para o nada.
      // Com outra janela aberta por baixo (a da vila, onde a cutscene do jogo toca), o foco volta para
      // DENTRO dela: nunca para a carta escondida atrás, onde Enter e Espaço marcariam um veredito.
      const janelas = [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].filter(
        (el) => el !== caixa,
      );
      const janela = janelas.at(-1);
      const destino =
        antes && antes !== document.body && document.contains(antes) && (!janela || janela.contains(antes))
          ? antes
          : janela
            ? (janela.querySelector<HTMLElement>('[role="tab"][aria-selected="true"], button:not([disabled])') ??
              janela)
            : document.querySelector<HTMLElement>("button[data-veredito], #fim-da-temporada");
      destino?.focus({ preventScroll: true });
    };
    // Só na montagem: a cena da tela não muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // O motor 3D: baixa (se ainda não baixou), monta o filme e desenha o primeiro quadro.
  useEffect(() => {
    if (semGl) return;
    let vivo = true;
    const inicio = performance.now();
    void carregarPalco()
      .then((motor) => {
        const lona = lonaRef.current;
        const area = areaRef.current;
        if (!vivo || !lona || !area) return;
        const { width, height } = area.getBoundingClientRect();
        const agora = temporadaRef.current;
        const filme = motor.criarFilme(
          lona,
          palcoDaTemporada(agora, lote.fechadas ?? 0, lote.total),
          agora.carregado.tema.modelos ?? {},
          cena,
          {
            largura: Math.max(1, width),
            altura: Math.max(1, height),
            pixelRatio: window.devicePixelRatio,
            periodo,
            sombras: width < 700 ? "media" : "alta",
            // Contexto perdido: o filme segue só com o cartão e as legendas.
            aoPerder: () => {
              filmeRef.current = null;
              setComImagem(false);
            },
          },
        );
        filmeRef.current = filme;
        filme.desenhar(tempoRef.current);
        lona.dataset.primeiroQuadroMs = String(Math.round(performance.now() - inicio));
        setComImagem(true);
        // As artes 2D dos totens chegam um instante depois: redesenha o quadro parado.
        void filme.pronto.then(() => {
          if (vivo && filmeRef.current === filme) filme.desenhar(tempoRef.current);
        });
      })
      .catch(() => {
        // Sem motor: a cena segue com o cartão e as legendas sobre o céu.
      });
    const medir = new ResizeObserver(() => {
      const area = areaRef.current;
      if (!area || !filmeRef.current) return;
      const { width, height } = area.getBoundingClientRect();
      filmeRef.current.redimensionar(Math.max(1, width), Math.max(1, height));
      filmeRef.current.desenhar(tempoRef.current);
    });
    if (areaRef.current) medir.observe(areaRef.current);
    return () => {
      vivo = false;
      medir.disconnect();
      filmeRef.current?.descartar();
      filmeRef.current = null;
    };
    // Só na montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // O relógio do filme: anda com os quadros (para com a aba oculta) e espera o motor até 1,5 s.
  useEffect(() => {
    if (parado) return;
    let vivo = true;
    let id = 0;
    const montadoEm = performance.now();
    let ultimo = montadoEm;
    let decorrido = 0;
    let fim = 0;
    let legendaDaVez = -1;
    let cartaoDaVez = Boolean(titulo);
    const quadro = (agora: number) => {
      if (!vivo) return;
      const dt = Math.min(100, agora - ultimo);
      ultimo = agora;
      const esperando = !filmeRef.current && !semGl && agora - montadoEm < ESPERA_DO_MOTOR_MS;
      if (!esperando && agora - montadoEm > 320) decorrido += dt;
      const t = Math.min(1, decorrido / cena.duracaoMs);
      tempoRef.current = t;
      filmeRef.current?.desenhar(t);
      const cartao = Boolean(titulo) && t < cartaoAte;
      const i = cartao ? -1 : legendaEm(cena.legendas, t);
      if (cartao !== cartaoDaVez) setNoCartao((cartaoDaVez = cartao));
      if (i !== legendaDaVez) setLegenda((legendaDaVez = i));
      if (andamentoRef.current) andamentoRef.current.style.transform = `scaleX(${t})`;
      if (t >= 1) {
        // Segura o último quadro um instante e sai.
        fim ||= agora;
        if (agora - fim > 700) return sair();
      }
      id = requestAnimationFrame(quadro);
    };
    id = requestAnimationFrame(quadro);
    return () => {
      vivo = false;
      cancelAnimationFrame(id);
    };
    // O relógio começa uma vez; `parado` só muda se ela trocar a preferência de movimento no meio.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parado]);

  // Versão parada: um quadro por passo (o do meio da cena no título; o do meio de cada legenda).
  const doPasso = passos[passo] ?? -1;
  const fracaoDoPasso =
    doPasso >= 0 ? ((cena.legendas[doPasso]?.de ?? 0) + (cena.legendas[doPasso]?.ate ?? 1)) / 2 : 0.5;
  useEffect(() => {
    if (!parado) return;
    tempoRef.current = fracaoDoPasso;
    filmeRef.current?.desenhar(fracaoDoPasso);
  }, [parado, fracaoDoPasso, comImagem]);

  const mostraCartao = parado ? doPasso < 0 && Boolean(titulo) : noCartao;
  const indice = parado ? doPasso : legenda;
  const fala = indice >= 0 ? falas[indice] : undefined;
  const ultimoPasso = passo >= passos.length - 1;
  const [topo, pe] = CEU_PARADO[periodo];
  const ceuDoTema = tema.mundo?.ceu?.[periodo];

  return (
    <div
      ref={caixaRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      {...(titulo ? { "aria-labelledby": tituloId } : { "aria-label": "Cena" })}
      data-cinema={cena.id}
      data-cinema-modo={parado ? "parado" : "filme"}
      data-cinema-imagem={comImagem ? "sim" : "nao"}
      className={cn(c.palco, fase === "sai" && c.sai)}
      onKeyDown={(e) => {
        // As teclas ficam na cena: nada de atalho do Calibrador por baixo.
        e.stopPropagation();
        if (e.key === "Escape") {
          e.preventDefault();
          sair();
          return;
        }
        if (e.key === "Tab" && caixaRef.current) prenderTab(e, caixaRef.current);
      }}
    >
      <div
        ref={areaRef}
        className={c.filme}
        style={{ background: `linear-gradient(to bottom, ${topo}, ${ceuDoTema ?? pe})` }}
      >
        <canvas ref={lonaRef} aria-hidden className={cn(c.lona, comImagem && c.lonaPronta)} />
        <div aria-hidden className={c.vinheta} />
        {titulo ? (
          <div className={cn(c.cartao, !mostraCartao && c.cartaoFora)} aria-hidden={!mostraCartao}>
            <div>
              <h2 id={tituloId} className={c.titulo}>
                {titulo}
              </h2>
              <div aria-hidden className={c.fio} style={{ background: cores.suave }} />
              {subtitulo ? <p className={c.subtitulo}>{subtitulo}</p> : null}
            </div>
          </div>
        ) : null}
      </div>
      <div aria-hidden className={cn(c.barra, c.barraDeCima)} />
      <div aria-hidden className={cn(c.barra, c.barraDeBaixo)}>
        {parado ? null : <span ref={andamentoRef} className={c.andamento} />}
      </div>
      <div aria-live="polite" data-cinema-legenda="" className={cn(c.legendas, fala && c.comFala)}>
        {fala ? (
          <div key={indice} className={c.fala}>
            {fala.quem ? (
              <p className={c.quem} style={{ color: cores.suave }}>
                {fala.quem}
              </p>
            ) : null}
            <p className={c.texto}>{fala.texto}</p>
          </div>
        ) : null}
      </div>
      <div className={c.controles}>
        <button ref={pularRef} type="button" data-cinema-pular="" onClick={sair} className={c.botao}>
          {tema.cinema?.pular ?? "Pular"}
        </button>
      </div>
      {parado ? (
        <div className={c.continuar}>
          <button
            ref={continuarRef}
            type="button"
            data-cinema-continuar=""
            onClick={() => (ultimoPasso ? sair() : setPasso((p) => p + 1))}
            className={cn(c.botao, c.principal)}
          >
            Continuar
          </button>
        </div>
      ) : null}
    </div>
  );
}

/* ─── No diário: as cutscenes já vistas, com "ver de novo" ────────────────── */

export function CinemaNoDiario({ temporada }: { temporada: Temporada }) {
  const [aberta, setAberta] = useState<string | null>(null);
  const { carregado, estado, cores, nome } = temporada;
  const { tema } = carregado;
  const vistas = cinemaVisto(estado, tema);
  if (!tema.cinema || vistas.length === 0) return null;
  // Os mesmos marcadores da cutscene: {kg} do lote e {n} pelo gatilho de cada cena.
  const lote = temporada.contagem();
  const valores = valoresDaTemporada(estado, tema, {
    nome,
    total: temporada.total,
    ...(tema.doacao ? { kg: formatarKg(kgDoados(lote, tema)) } : {}),
  });
  const nDe = (v: CenaDoCinema) =>
    "cartas" in v.quando
      ? v.quando.cartas
      : "fim" in v.quando
        ? temporada.total
        : Math.max(estado.avancadas, lote.fechadas ?? 0);
  // Uma cutscene por vez: com outra tocando (ou esperando a vez), "ver de novo" espera.
  const ocupado = temporada.cinema !== null;
  const cena = aberta && !ocupado ? vistas.find((v) => v.cena.id === aberta)?.cena : undefined;
  return (
    <section data-cinema-do-diario="" aria-label="Cenas de cinema já vistas">
      <ul className="flex flex-col gap-2">
        {vistas.map(({ cena: v }, i) => (
          <li
            key={v.id}
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-xl border px-3.5 py-2.5"
            style={{ borderColor: `${cores.acento}2e`, background: "#ffffff" }}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              <svg
                viewBox="0 0 20 20"
                className="size-4 shrink-0"
                aria-hidden
                focusable="false"
                style={{ color: cores.acento }}
              >
                <path
                  d="M3 5.5h14v10H3zM3 8.5h14M6 5.5l1.5 3M10 5.5l1.5 3M14 5.5l1.5 3"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="min-w-0 text-[0.9rem] font-semibold text-[#2b2416]">
                {v.titulo ? preencherSemSobra(v.titulo, { ...valores, n: nDe(v) }) : `Cena ${i + 1}`}
              </span>
            </span>
            <button
              type="button"
              aria-haspopup="dialog"
              data-cinema-rever={v.id}
              disabled={ocupado}
              onClick={() => setAberta(v.id)}
              className={cn(
                "inline-flex min-h-9 shrink-0 items-center rounded-full border px-3.5 text-xs font-semibold hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50",
                FOCO,
              )}
              style={{ borderColor: `${cores.acento}55`, color: cores.acento }}
            >
              {tema.cinema?.rever ?? "Ver de novo"}
            </button>
          </li>
        ))}
      </ul>
      {cena ? <CinemaNaTela temporada={temporada} cena={cena} rever aoFechar={() => setAberta(null)} /> : null}
    </section>
  );
}
