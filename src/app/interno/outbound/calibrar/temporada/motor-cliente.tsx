"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  abrirPresente,
  aplicarEvento,
  aposMudar,
  CHAMADO_DA_ACUSACAO,
  cinemaEsperando,
  duracaoDaLeitura,
  duracaoDe,
  entrarNaFila,
  formatarKg,
  guardarSelo,
  kgDoados,
  nivelDoPote,
  ONG_MAX,
  placarDasCharadas,
  porcoesNaBolsa,
  preencher,
  presenteDe,
  PRIORIDADE,
  prioridadeDe,
  progressoDoAlbum,
  restanteAoChegar,
  temporadaFechada,
  valoresDaTemporada,
  type CartaParaQuadro,
  type EstadoDaTemporada,
  type AcaoDoJogo,
  type EventoDaAvaliacao,
  type Resultado,
  type FigurinhaDoTema,
  type OrigemDoPresente,
  type Presente,
  type ReacaoDoTema,
  type TemaCarregado,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { CharadaNaTela } from "./charadas";
import { FOCO, lugarSeguro, useDigitando, useMovimentoReduzido, type LugarDaReacao } from "./comum";
import { Arte, DesenhoDoEfeito } from "./efeitos";
import {
  BastaoNaTela,
  BatizarBichinhos,
  Caneca,
  Canteiro,
  CertificadoDeAdocao,
  ClosetDoMork,
  ConquistaDaCaneca,
  EstrelasDaTemporada,
  MarCompleto,
  MorkVestido,
} from "./fase3";
import { useJanelasAbertas, prenderTab } from "./janela";
import { ConviteDoJornal, type NumerosDoLote } from "./jornal";
import { MapaDasCartas, type ItemDoMapa } from "./mapa";
import { CinemaNaTela, usePreCargaDoCinema } from "./cinema";
import { ParaquedasNaTela } from "./paraquedas";
import { MundoNaTelaFinal } from "./mundo";
import { QuadroDeInvestigacao } from "./quadro";
import { BotaoDoDiario, DiarioNaTelaFinal } from "./roteiro";
import { AlbumDeSelos, SeloDesenhadoNaTela } from "./selo";
import { SeletorDaCasa } from "./seletor";

/** O mínimo que uma reação fica na tela quando uma cutscene chega atrás dela. */
const MINIMO_DA_REACAO_MS = 600;

/** Onde o progresso da temporada é gravado (`temporada/gravar/route.ts`). */
const ROTA_DE_GRAVACAO = "/interno/outbound/calibrar/temporada/gravar";
import s from "./temporada.module.css";

const nadaParaOuvir = () => () => {};

/**
 * O MOTOR de temporadas na tela (docs/TEMPORADAS.md). Regra nº 1: toda reação
 * acontece NA HORA do clique, junto do botão tocado, e é curta. A tela nunca
 * recarrega: o estado muda no navegador e o progresso vai para o store em
 * segundo plano (coleção `temporadas`, só experiência). O conteúdo (textos,
 * artes, paleta) vem inteiro do tema; aqui não há referência a ninguém.
 */

/* ─── Som (opcional, desligado por padrão) ────────────────────────────────── */

let audio: AudioContext | null = null;
function tocar(notas: readonly number[], duracao = 0.12) {
  try {
    audio ??= new AudioContext();
    const ctx = audio;
    notas.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const ganho = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      const t = ctx.currentTime + i * duracao;
      ganho.gain.setValueAtTime(0.0001, t);
      ganho.gain.exponentialRampToValueAtTime(0.08, t + 0.02);
      ganho.gain.exponentialRampToValueAtTime(0.0001, t + duracao * 1.6);
      osc.connect(ganho).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + duracao * 1.8);
    });
  } catch {
    // Sem áudio no navegador: a temporada segue em silêncio.
  }
}

/* ─── Cores (a casa escolhida manda; sem casa, a paleta do tema) ──────────── */

export interface Cores {
  acento: string;
  suave: string;
  nomeDaCasa?: string;
}

/** A janela da vila está aberta agora? (quem dispara uma cutscene dali a vê por cima da janela) */
function vilaAberta(): boolean {
  return typeof document !== "undefined" && document.querySelector("[data-janela-da-vila]") !== null;
}

export function coresDe(carregado: TemaCarregado, estado: Pick<EstadoDaTemporada, "casa">): Cores {
  const casa = carregado.tema.casas?.find((c) => c.id === estado.casa);
  return casa
    ? { acento: casa.acento, suave: casa.suave, nomeDaCasa: casa.nome }
    : { acento: carregado.tema.paleta.acento, suave: carregado.tema.paleta.suave };
}

/* ─── O estado e as reações ───────────────────────────────────────────────── */

/** Quanto a charada espera depois do "Próxima" antes de abrir a janela. */
const ESPERA_DA_CHARADA_MS = 450;
/** Quanto a cena de volta espera depois de a página abrir. */
const ESPERA_DA_VOLTA_MS = 900;

/** Fase 2: o lote visto pela temporada (mapa e quadro). Só nomes de empresa; nunca e-mail. */
export interface LoteDaTemporada {
  itens: ItemDoMapa[];
  /** A carta da tela (ausente na tela final). */
  atualId?: string;
  cartas: CartaParaQuadro[];
  /** Ids avaliados, na ordem em que ela avaliou. */
  ordem: string[];
  aoRever: (id: string) => void;
}

export interface ReacaoNaTela {
  chave: number;
  prioridade: number;
  reacao?: ReacaoDoTema;
  /** Surge de marco com acessório: o MORK aparece usando a arte. */
  mork: boolean;
  lugar: LugarDaReacao;
  fala: string;
  novas: FigurinhaDoTema[];
  /** Roteiro: a reação carrega uma cena (id), com o capítulo acima da fala. */
  cena?: string;
  capitulo?: string;
  /** Cena: fica o tempo de ler e cede a vez a qualquer reação que chegar (temporada/fila.ts). */
  ms?: number;
  cede?: boolean;
}

/** As contagens do lote na hora do evento (para o {kg} e o {n} das cenas). */
export interface ContagemDoLote {
  avaliadas: number;
  /** Cartas com "eu escreveria assim" (a conta da doação). */
  reescritas: number;
  /** A carta em que ela está. */
  posicao?: number;
  /** Cartas já FECHADAS (nota dada e "Próxima" dado): o mundo é derivado delas. */
  fechadas?: number;
}

export interface Temporada {
  carregado: TemaCarregado;
  estado: EstadoDaTemporada;
  cores: Cores;
  nome: string;
  /**
   * O evento aconteceu: reação junto de `ancora`, figurinha, fala, anúncio. A
   * contagem é a de DEPOIS do evento; sem ela (ou só com as avaliadas), vale a
   * última que a tela informou em `contar`.
   */
  reagir: (evento: EventoDaAvaliacao, ancora: Element | null, contagem?: number | ContagemDoLote) => Resultado;
  /**
   * Jogo da vila: uma ação dela (viu uma interação, achou uma pista, acusou...). Devolve o que mexeu,
   * para a janela da vila comemorar na hora. Nunca lê nem muda nota.
   */
  jogar: (acao: AcaoDoJogo) => Resultado;
  /** A janela da vila abriu ou fechou: com ela aberta, as cenas do roteiro esperam (a página está coberta). */
  vilaAberta: (aberta: boolean) => void;
  /** O aviso discreto do jogo fora da janela ("Pista nova na vila"): o último da fila, some sozinho. */
  avisoDoJogo: string | null;
  fecharAviso: () => void;
  /** A tela informa as contagens do lote como estão agora (não redesenha nada). */
  contar: (contagem: ContagemDoLote) => void;
  pausa: boolean;
  fecharPausa: () => void;
  felizAte: number;
  /** Fase 2: muda o estado por fora dos eventos (quadro, selos, presentes) e grava em segundo plano. */
  mudar: (fn: (e: EstadoDaTemporada) => EstadoDaTemporada, anuncio?: string) => void;
  /** Fase 2: os paraquedas esperando um toque (o primeiro é o da tela). */
  presentes: OrigemDoPresente[];
  /** Muda a cada paraquedas novo na tela (chave de animação). */
  presenteChave: number;
  /** Abre o primeiro paraquedas: o presente é decidido AGORA, com o estado de agora. */
  abrirPresente: () => Presente | null;
  dispensarPresente: () => void;
  /** Fase 2: a carta reescrita que espera o selo desenhado (null = nenhuma). */
  seloPara: string | null;
  pedirSelo: (letterId: string) => void;
  /** `d` vazio = selou sem desenhar (vale a arte do tema). */
  selar: (d: string) => void;
  fecharSelo: () => void;
  /** Fase 3: o bastão de luz espera ser balançado (depois de um marco). */
  bastao: boolean;
  fecharBastao: () => void;
  /** Fase 3: anúncio para o leitor de tela, sem mudar o estado. */
  anunciar: (texto: string) => void;
  /** Charada (id) esperando a vez: depois da reação, do selo e do bastão (null = nenhuma). */
  charada: string | null;
  fecharCharada: () => void;
  /** Roteiro: há cena própria esperando a vez (depois da reação, do selo e do bastão). */
  cenaPendente: boolean;
  /** Cinema: a cutscene (id) da vez: depois da reação, antes do selo, do bastão e das cenas (null = nenhuma). */
  cinema: string | null;
  fecharCinema: () => void;
  /** A cutscene da vez nasceu de uma ação dentro da janela da vila: toca por cima dela. */
  cinemaDoJogo: boolean;
  /** Cartas do lote. */
  total: number;
  /** As contagens do lote como a tela informou por último (para ler em cliques e efeitos, não no desenho). */
  contagem: () => ContagemDoLote & { total: number };
}

export function useTemporada({
  carregado,
  inicial,
  isDemo,
  avaliador,
  nome,
  total,
}: {
  carregado: TemaCarregado;
  inicial: EstadoDaTemporada;
  isDemo: boolean;
  avaliador: string;
  nome: string;
  total: number;
}) {
  const [estado, setEstado] = useState<EstadoDaTemporada>(inicial);
  // Uma reação por vez (temporada/fila.ts): a da tela e a fila por prioridade.
  const [atual, setAtual] = useState<ReacaoNaTela | null>(null);
  const atualRef = useRef<{ item: ReacaoNaTela; inicio: number } | null>(null);
  const fila = useRef<ReacaoNaTela[]>([]);
  const saida = useRef<number | null>(null);
  const [anuncio, setAnuncio] = useState("");
  const [pausa, setPausa] = useState(false);
  const [felizAte, setFelizAte] = useState(0);
  const estadoRef = useRef(estado);
  const chave = useRef(0);
  const relogio = useRef<number | null>(null);
  const reduzido = useMovimentoReduzido();
  const [presentes, setPresentes] = useState<Array<{ chave: number; origem: OrigemDoPresente }>>([]);
  const [seloPara, setSeloPara] = useState<string | null>(null);
  const [bastao, setBastao] = useState(false);
  const [charada, setCharada] = useState<string | null>(null);
  const relogioDaCharada = useRef<number | null>(null);
  // Roteiro: cenas próprias esperando a vez, e o que as faz esperar (lido fora do render, em cliques e relógios).
  const cenasPendentes = useRef<Array<{ item: ReacaoNaTela; anuncio: string }>>([]);
  const [cenaPendente, setCenaPendente] = useState(false);
  const espera = useRef({ selo: false, bastao: false, cinema: false, vila: false });
  // Jogo da vila: avisos curtos para fora da janela (pista liberada, troféu ganho com o trabalho).
  const [avisos, setAvisos] = useState<string[]>([]);
  // Cinema: as cutscenes disparadas, na ordem; uma por ação (a tela toca a da vez quando a reação sai).
  // A fila também mora no documento (`cinemaNaFila`): as que esperavam quando a página fechou voltam aqui.
  const [filaInicial] = useState(() => cinemaEsperando(inicial, carregado.tema));
  const cinemaFila = useRef<string[]>(filaInicial);
  const [cinema, setCinema] = useState<string | null>(null);
  // Disparada por uma ação DENTRO da janela da vila (caso resolvido, platina): toca por cima dela.
  const cinemaDaVila = useRef(new Set<string>());
  const [cinemaDoJogo, setCinemaDoJogo] = useState(false);
  // O que está na tela e segura uma cutscene nova (lido em cliques, fora do render).
  const ocupada = useRef({ charada: false, presente: false });
  const contagemRef = useRef<ContagemDoLote>({ avaliadas: 0, reescritas: 0 });

  /**
   * Gravação em segundo plano (nada recarrega). O que ainda não chegou ao servidor fica em `pendente`:
   * - vai por `fetch` numa rota própria (`temporada/gravar`), NUNCA por Server Action: o Next despacha uma
   *   action por vez por cliente, e a da temporada na frente seguraria a gravação das NOTAS;
   * - com `keepalive`, o pedido sobrevive à página (recarregar, fechar a aba), o que uma action não faz;
   * - cliques seguidos se agrupam (700 ms); uma ação do jogo (pista, missão, acusação) vai na hora;
   * - se a gravação falha, tenta de novo sozinha (até seis vezes, cada vez mais espaçado);
   * - na saída da página (pagehide, aba escondida), ao desmontar e ao fechar a janela da vila, o
   *   pendente vai JÁ.
   */
  const pendente = useRef<EstadoDaTemporada | null>(null);
  const tentativas = useRef(0);
  const enviarRef = useRef<() => void>(() => {});
  const enviar = useCallback(() => {
    if (relogio.current !== null) window.clearTimeout(relogio.current);
    relogio.current = null;
    const novo = pendente.current;
    if (!novo) return;
    const corpo = JSON.stringify(novo);
    const dados = new FormData();
    dados.set("avaliador", avaliador);
    dados.set("estado", corpo);
    if (isDemo) dados.set("demo", "1");
    const gravou = () => {
      if (pendente.current === novo) pendente.current = null;
      tentativas.current = 0;
    };
    const falhou = () => {
      // Já há um estado mais novo na fila (com o relógio dele): é ele que vai.
      if (pendente.current !== novo || relogio.current !== null) return;
      tentativas.current += 1;
      if (tentativas.current > 6) return;
      relogio.current = window.setTimeout(
        () => enviarRef.current(),
        Math.min(30_000, 1500 * 2 ** (tentativas.current - 1)),
      );
    };
    const pedir = (keepalive: boolean) =>
      fetch(ROTA_DE_GRAVACAO, { method: "POST", body: dados, keepalive, credentials: "same-origin" });
    // O navegador só deixa sobreviver à página um pedido pequeno (64 KB somando os que estão no ar).
    let pedido: Promise<Response>;
    try {
      pedido = pedir(corpo.length < 56_000);
    } catch {
      pedido = pedir(false);
    }
    void pedido.catch(() => pedir(false)).then((r) => (r.ok ? gravou() : falhou()), falhou);
  }, [avaliador, isDemo]);
  useEffect(() => {
    enviarRef.current = enviar;
  }, [enviar]);
  const salvar = useCallback((novo: EstadoDaTemporada, ja = false) => {
    pendente.current = novo;
    tentativas.current = 0;
    if (relogio.current !== null) window.clearTimeout(relogio.current);
    relogio.current = window.setTimeout(() => enviarRef.current(), ja ? 0 : 700);
  }, []);

  useEffect(() => {
    const sair = () => enviarRef.current();
    const esconder = () => {
      if (document.visibilityState === "hidden") sair();
    };
    window.addEventListener("pagehide", sair);
    document.addEventListener("visibilitychange", esconder);
    return () => {
      window.removeEventListener("pagehide", sair);
      document.removeEventListener("visibilitychange", esconder);
      // Ao desmontar (troca de lote, de avaliador): o que faltava gravar vai agora.
      sair();
      if (relogio.current !== null) window.clearTimeout(relogio.current);
      if (saida.current !== null) window.clearTimeout(saida.current);
      if (relogioDaCharada.current !== null) window.clearTimeout(relogioDaCharada.current);
    };
  }, []);

  /** Põe o próximo da fila na tela (ou esvazia) e agenda a saída dele (o reagendamento passa por ref). */
  const proximoRef = useRef<() => void>(() => {});
  const soltarRef = useRef<() => void>(() => {});
  const proximo = useCallback(() => {
    if (saida.current !== null) window.clearTimeout(saida.current);
    const item = fila.current.shift() ?? null;
    atualRef.current = item ? { item, inicio: Date.now() } : null;
    setAtual(item);
    if (item) saida.current = window.setTimeout(() => proximoRef.current(), duracaoDe(item));
    // A tela ficou livre: é a vez da cena que esperava (se o selo e o bastão já saíram).
    else soltarRef.current();
  }, []);
  useEffect(() => {
    proximoRef.current = proximo;
  }, [proximo]);

  /**
   * Põe na vez a próxima cutscene da fila (se nenhuma está). A reação que estiver na tela não segura a
   * cutscene: fica o mínimo para ser vista (600 ms) e sai, em vez de a cutscene entrar segundos depois.
   */
  const tocarCinema = useCallback(() => {
    if (espera.current.cinema) return;
    const daVez = cinemaFila.current.shift();
    if (!daVez) return;
    espera.current.cinema = true;
    setCinema(daVez);
    setCinemaDoJogo(cinemaDaVila.current.has(daVez));
    const agora = atualRef.current;
    if (agora) {
      if (saida.current !== null) window.clearTimeout(saida.current);
      saida.current = window.setTimeout(
        () => proximoRef.current(),
        Math.max(0, MINIMO_DA_REACAO_MS - (Date.now() - agora.inicio)),
      );
    }
  }, []);

  const mostrar = useCallback(
    (item: ReacaoNaTela) => {
      const agora = atualRef.current;
      if (!agora) {
        fila.current = entrarNaFila(fila.current, item);
        proximo();
        return;
      }
      fila.current = entrarNaFila(fila.current, item);
      const resta = restanteAoChegar(agora.item, agora.inicio, Date.now(), item);
      if (resta !== null) {
        if (saida.current !== null) window.clearTimeout(saida.current);
        saida.current = window.setTimeout(() => proximo(), resta);
      }
    },
    [proximo],
  );

  /** Solta a próxima cena própria, se nada mais estiver na vez (reação, selo, bastão). */
  const soltar = useCallback(() => {
    const e = espera.current;
    if (atualRef.current || e.selo || e.bastao || e.cinema || e.vila) return;
    const proxima = cenasPendentes.current.shift();
    setCenaPendente(cenasPendentes.current.length > 0);
    if (!proxima) return;
    if (proxima.anuncio) setAnuncio(proxima.anuncio);
    mostrar(proxima.item);
  }, [mostrar]);
  useEffect(() => {
    soltarRef.current = soltar;
  }, [soltar]);

  const reagir = useCallback(
    (evento: EventoDaAvaliacao, ancora: Element | null, contagem?: number | ContagemDoLote) => {
      // O bastão nunca segura a fila pelo resto da sessão: se ela seguiu (deu nota, foi para a próxima)
      // sem clicar em "pronto", ele sai sozinho e as cenas, a charada e o paraquedas voltam a andar.
      if (
        espera.current.bastao &&
        (evento.tipo === "enviaria" || evento.tipo === "nao_enviaria" || evento.tipo === "avancou")
      ) {
        espera.current.bastao = false;
        setBastao(false);
        window.setTimeout(() => soltarRef.current(), 0);
      }
      const ultima = contagemRef.current;
      const c: ContagemDoLote =
        contagem === undefined
          ? ultima
          : typeof contagem === "number"
            ? { ...ultima, avaliadas: contagem }
            : { ...ultima, ...contagem };
      const { avaliadas } = c;
      const r = aplicarEvento(
        estadoRef.current,
        evento,
        {
          avaliadas,
          total,
          nome,
          reescritas: c.reescritas,
          ...(c.posicao ? { posicao: c.posicao } : {}),
          ...(c.fechadas !== undefined ? { fechadas: c.fechadas } : {}),
          agora: new Date(),
        },
        carregado.tema,
      );
      // Evento que não mudou nada (a volta sem cena, por exemplo) não grava.
      if (r.estado !== estadoRef.current) {
        estadoRef.current = r.estado;
        setEstado(r.estado);
        // O que ela faz no jogo (achar pista, entregar missão, acusar) grava na hora.
        salvar(r.estado, evento.tipo === "jogo");
      }
      // Cinema: uma cutscene por ação. A de `casa` vem primeiro (toca logo depois da escolha); se duas casam,
      // a segunda espera a próxima ação.
      if (r.cinema) {
        const daCasa = (id: string) => {
          const c = carregado.tema.cinema?.cenas.find((x) => x.id === id);
          return Boolean(c && "casa" in c.quando);
        };
        cinemaFila.current.push(...r.cinema.filter(daCasa), ...r.cinema.filter((id) => !daCasa(id)));
        // Nasceu de algo feito DENTRO da vila (ação do jogo, ração ou carinho dados ali): toca por cima dela.
        // Sem isso a cutscene esperava a janela fechar enquanto a vila já tinha apagado o diorama para ela.
        if (evento.tipo === "jogo" || vilaAberta()) for (const id of r.cinema) cinemaDaVila.current.add(id);
      }
      tocarCinema();
      const cena = r.cena;
      const temReacao = Boolean(r.reacao || r.fala);
      // A cena própria que já aparece agora é anunciada junto; a que espera, quando chegar a vez dela.
      const cenaJa =
        Boolean(cena?.propria) &&
        !temReacao &&
        !espera.current.selo &&
        !espera.current.bastao &&
        !espera.current.cinema &&
        !espera.current.vila;
      const dito = [r.anuncio, cenaJa ? cena?.anuncio : ""].filter(Boolean).join(" ");
      if (dito) setAnuncio(dito);
      if (r.oferecerPausa) setPausa(true);
      if (evento.tipo === "alimentou" && r.reacao) setFelizAte(Date.now() + 1500);
      if (r.bastao) {
        espera.current.bastao = true;
        setBastao(true);
      }
      // Charada: entra um instante depois do "Próxima" (a carta nova assenta e recebe o foco primeiro).
      if (r.charada && relogioDaCharada.current === null) {
        const id = r.charada;
        relogioDaCharada.current = window.setTimeout(() => {
          relogioDaCharada.current = null;
          setCharada((c) => c ?? id);
        }, ESPERA_DA_CHARADA_MS);
      }
      // Momento forte: um paraquedas entra na espera (no máximo 3; o presente só é decidido ao abrir).
      if (r.presente && presenteDe(r.presente, r.estado, carregado.tema)) {
        const origem = r.presente;
        const n = (chave.current += 1);
        setPresentes((l) => (l.length >= 3 ? l : [...l, { chave: n, origem }]));
      }
      // A posição é lida NA HORA do clique, antes de a tela trocar de fase.
      // Cena sem botão tocado (a volta, a da charada): pousa junto dos botões do veredito, no pé da
      // margem, e não no meio da coluna de apoio que ela está lendo.
      const lugar = lugarSeguro(ancora ?? (cena ? document.querySelector("[data-veredito]") : null));
      if (temReacao) {
        if (r.estado.som && r.reacao?.som) tocar(r.reacao.som);
        // Cena de evento: a fala dela já veio no lugar da fala da reação (uma coisa só na fila).
        const carona = cena && !cena.propria ? cena : undefined;
        mostrar({
          chave: (chave.current += 1),
          prioridade: prioridadeDe(r),
          ...(r.reacao ? { reacao: r.reacao } : {}),
          mork: Boolean(r.marco?.acessorio && r.marco.acessorio === r.marco.reacao.arte),
          lugar,
          fala: r.fala,
          novas: r.novas,
          ...(carona
            ? {
                cena: carona.id,
                ...(carona.capitulo ? { capitulo: carona.capitulo } : {}),
                ms: duracaoDaLeitura(r.fala),
                cede: true,
              }
            : {}),
        });
      }
      if (cena?.propria) {
        const item: ReacaoNaTela = {
          chave: (chave.current += 1),
          prioridade: PRIORIDADE.rara,
          ...(cena.reacao ? { reacao: cena.reacao } : {}),
          mork: false,
          lugar,
          fala: cena.fala,
          novas: [],
          cena: cena.id,
          ...(cena.capitulo ? { capitulo: cena.capitulo } : {}),
          ms: duracaoDaLeitura(cena.fala),
          cede: true,
        };
        // Sem reação neste clique, a cena É a reação; com reação (um marco), ela espera a vez: depois do bastão.
        if (cenaJa) mostrar(item);
        else {
          cenasPendentes.current.push({ item, anuncio: cena.anuncio });
          setCenaPendente(true);
        }
      }
      // Mundo: a construção nasce na faixa JUNTO da reação, fora da fila. A fala dela só usa o balão do
      // MORK se ele estiver livre (sem reação, cena ou fila); ocupado, a fala é descartada, a construção não.
      // Jogo da vila: o que o trabalho liberou vira um aviso curto, o último da fila. O que ela faz DENTRO
      // da janela da vila é comemorado lá (aqui não).
      if (r.jogo && evento.tipo !== "jogo") {
        const tema = carregado.tema;
        const novos: string[] = [];
        if (r.jogo.naVila.length > 0) {
          novos.push((tema.caso?.aviso ?? "Pista nova na vila").replace(/\{n\}/g, String(r.jogo.naVila.length)));
        }
        for (const id of r.jogo.trofeus) {
          const t = tema.trofeus?.itens.find((x) => x.id === id);
          if (t) novos.push(`Troféu: ${t.titulo}`);
        }
        if (r.jogo.platina && tema.trofeus?.platina) novos.push(tema.trofeus.platina.titulo);
        // O clímax do jogo: quando a acusação libera, a tela chama ela de volta (e a faixa fica chamando).
        if (r.jogo.acusacaoLiberada) novos.push(tema.caso?.acusacao.chamado ?? CHAMADO_DA_ACUSACAO);
        if (novos.length > 0) setAvisos((l) => [...l, ...novos].slice(-4));
      }
      const dita = r.construiu?.findLast((c) => c.fala)?.fala;
      if (dita && !temReacao && !cena && !atualRef.current && fila.current.length === 0) {
        mostrar({
          chave: (chave.current += 1),
          prioridade: PRIORIDADE.fala,
          mork: false,
          lugar,
          fala: dita,
          novas: [],
        });
      }
      return r;
    },
    [salvar, total, nome, carregado.tema, mostrar, tocarCinema],
  );

  useEffect(() => {
    ocupada.current = { charada: charada !== null, presente: presentes.length > 0 };
  }, [charada, presentes]);

  const contar = useCallback((contagem: ContagemDoLote) => {
    contagemRef.current = contagem;
  }, []);

  // Roteiro, cena de VOLTA: um instante depois de abrir a página (o motor decide se é o caso: lote
  // começado e não terminado, no máximo uma vez por dia).
  const reagirRef = useRef(reagir);
  useEffect(() => {
    reagirRef.current = reagir;
  }, [reagir]);
  const temRoteiro = Boolean(carregado.tema.roteiro);
  useEffect(() => {
    const t = window.setTimeout(() => {
      if (!estadoRef.current.aberturaVista) return;
      // Cutscene que estava esperando quando a página fechou: toca agora (antes da cena de volta).
      tocarCinema();
      if (temRoteiro) reagirRef.current({ tipo: "voltou" }, null);
    }, ESPERA_DA_VOLTA_MS);
    return () => window.clearTimeout(t);
  }, [temRoteiro, tocarCinema]);

  const mudar = useCallback(
    (fn: (e: EstadoDaTemporada) => EstadoDaTemporada, aviso?: string) => {
      const antes = estadoRef.current;
      const mudado = fn(antes);
      if (mudado === antes) return;
      // A mudança não passa por um evento (a resposta da charada, o presente aberto): o motor confere o
      // que ela destravou (cutscene de {charada} ou {figurinha}, troféu) para nada ficar sem borda.
      const c = contagemRef.current;
      const r = aposMudar(
        antes,
        mudado,
        {
          total,
          reescritas: c.reescritas,
          ...(c.fechadas !== undefined ? { fechadas: c.fechadas } : {}),
          agora: new Date(),
        },
        carregado.tema,
      );
      estadoRef.current = r.estado;
      setEstado(r.estado);
      salvar(r.estado);
      if (aviso) setAnuncio(aviso);
      const tema = carregado.tema;
      const novos = r.trofeus.flatMap((id) => {
        const t = tema.trofeus?.itens.find((x) => x.id === id);
        return t ? [`Troféu: ${t.titulo}`] : [];
      });
      if (r.platina && tema.trofeus?.platina) novos.push(tema.trofeus.platina.titulo);
      if (novos.length > 0) setAvisos((l) => [...l, ...novos].slice(-4));
      if (r.cinema.length > 0) {
        cinemaFila.current.push(...r.cinema.filter((id) => !cinemaFila.current.includes(id)));
        if (vilaAberta()) for (const id of r.cinema) cinemaDaVila.current.add(id);
        // Com a charada ou o presente na tela, a cutscene espera ela fechar (senão a janela sumiria no meio).
        if (!ocupada.current.charada && !ocupada.current.presente) tocarCinema();
      }
    },
    [salvar, total, carregado.tema, tocarCinema],
  );

  const abrirOPresente = useCallback((): Presente | null => {
    const origem = presentes[0]?.origem;
    if (!origem) return null;
    const tema = carregado.tema;
    // Os bilhetes aceitam os marcadores da temporada: {casa}, {bichos}, {charadasCertas}, {charadasTotal}...
    const kg = tema.doacao ? formatarKg(kgDoados(contagemRef.current, tema)) : undefined;
    const valores = valoresDaTemporada(estadoRef.current, tema, { nome, total, ...(kg ? { kg } : {}) });
    const p = presenteDe(origem, estadoRef.current, tema, valores);
    if (!p) return null;
    mudar((e) => abrirPresente(e, p), `Presente aberto. ${p.texto}`);
    if (estadoRef.current.som) tocar([784, 988, 1175], 0.1);
    return p;
  }, [presentes, carregado.tema, nome, total, mudar]);

  const selar = useCallback(
    (d: string) => {
      const letterId = seloPara;
      if (!letterId) return;
      const selo = carregado.tema.selo;
      mudar(
        (e) => ({ ...e, selos: guardarSelo(e.selos, { letterId, d, em: new Date().toISOString() }) }),
        `Selo salvo${selo ? ` no ${selo.nomeDoAlbum}` : ""}.`,
      );
    },
    [seloPara, carregado.tema.selo, mudar],
  );

  const temporada: Temporada = {
    carregado,
    estado,
    cores: coresDe(carregado, estado),
    nome,
    reagir,
    contar,
    pausa,
    fecharPausa: () => setPausa(false),
    felizAte,
    mudar,
    presentes: presentes.map((p) => p.origem),
    presenteChave: presentes[0]?.chave ?? 0,
    abrirPresente: abrirOPresente,
    dispensarPresente: () => {
      setPresentes((l) => l.slice(1));
      // A cutscene que o presente destravou (uma figurinha) esperava ele sair da tela.
      tocarCinema();
    },
    seloPara,
    pedirSelo: (letterId) => {
      if (!carregado.tema.selo) return;
      espera.current.selo = true;
      setSeloPara(letterId);
    },
    selar,
    fecharSelo: () => {
      espera.current.selo = false;
      setSeloPara(null);
      soltar();
    },
    bastao,
    fecharBastao: () => {
      espera.current.bastao = false;
      setBastao(false);
      soltar();
    },
    anunciar: setAnuncio,
    charada,
    fecharCharada: () => {
      setCharada(null);
      // A cutscene que a resposta destravou esperava a charada fechar.
      ocupada.current.charada = false;
      tocarCinema();
    },
    cenaPendente,
    cinema,
    fecharCinema: () => {
      // Logo em seguida só a de abertura (ela mesma espera a apresentação acabar); as outras, a próxima ação.
      const proxima = cinemaFila.current[0];
      const cenaDaProxima = carregado.tema.cinema?.cenas.find((x) => x.id === proxima);
      if (proxima && cenaDaProxima && "abertura" in cenaDaProxima.quando) {
        cinemaFila.current.shift();
        setCinema(proxima);
        setCinemaDoJogo(false);
        return;
      }
      espera.current.cinema = false;
      setCinema(null);
      setCinemaDoJogo(false);
      soltar();
    },
    cinemaDoJogo,
    total,
    contagem: () => ({ ...contagemRef.current, total }),
    jogar: (acao) => reagir({ tipo: "jogo", acao }, null),
    vilaAberta: (aberta) => {
      espera.current.vila = aberta;
      if (!aberta) {
        // Fechou a vila: o que ela fez lá dentro vai para o servidor agora.
        enviar();
        soltar();
      }
    },
    avisoDoJogo: avisos[0] ?? null,
    fecharAviso: () => setAvisos((l) => l.slice(1)),
  };
  return { temporada, atual, anuncio, reduzido };
}

/** O MORK pequeno, vestido pelo closet (ou com o acessório do último marco). */
function MorkComAcessorio({ temporada, px }: { temporada: Temporada; px: number }) {
  return <MorkVestido temporada={temporada} px={px} />;
}

/* ─── A camada das reações (fixa, decorativa) ─────────────────────────────── */

/**
 * Uma peça que abre sozinha (cutscene, selo, charada) espera a tela ficar livre para ABRIR; depois de
 * aberta, continua aberta enquanto for a mesma (`chave`), mesmo que a condição deixe de valer.
 */
function useAbertaQuandoLivre(chave: string | null, livre: boolean): boolean {
  const [aberta, setAberta] = useState<string | null>(null);
  if (chave === null) {
    if (aberta !== null) setAberta(null);
    return false;
  }
  if (aberta !== chave && livre) setAberta(chave);
  return aberta === chave || livre;
}

/** Por quanto tempo a janela recém-aberta ignora clique e tecla. */
export const ESCUDO_MS = 350;

/**
 * Escudo de abertura: nos primeiros instantes de uma janela que abriu sozinha, nenhum clique e nenhuma
 * tecla aciona nada. Mesmo com a espera da mão parada sobra o caso do clique (ou do Enter) que sai no
 * exato quadro em que a janela nasce: ele ia para o botão do veredito e cairia numa opção da charada,
 * no "pular" da cutscene ou no botão em foco. O escudo engole esse gesto; a janela continua aberta.
 */
function EscudoDeAbertura() {
  const [ativo, setAtivo] = useState(true);
  useEffect(() => {
    const engolir = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const tipos = ["keydown", "keyup", "keypress"] as const;
    for (const t of tipos) document.addEventListener(t, engolir, true);
    const fim = window.setTimeout(() => setAtivo(false), ESCUDO_MS);
    const soltar = () => {
      for (const t of tipos) document.removeEventListener(t, engolir, true);
    };
    const fimDasTeclas = window.setTimeout(soltar, ESCUDO_MS);
    return () => {
      window.clearTimeout(fim);
      window.clearTimeout(fimDasTeclas);
      soltar();
    };
  }, []);
  if (!ativo) return null;
  const parar = (e: { preventDefault: () => void; stopPropagation: () => void }) => {
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div
      aria-hidden
      data-escudo-de-abertura
      className="fixed inset-0 z-[200]"
      onPointerDown={parar}
      onPointerUp={parar}
      onClick={parar}
    />
  );
}

export function CamadaDaTemporada({
  temporada,
  atual,
  anuncio,
  reduzido,
  semLateral = false,
  emEspera = false,
}: {
  temporada: Temporada;
  atual: ReacaoNaTela | null;
  anuncio: string;
  reduzido: boolean;
  /**
   * A apresentação (onboarding) cobre a tela: selo, bastão e paraquedas
   * esperam na fila e aparecem quando ela chegar à carta.
   */
  emEspera?: boolean;
  /**
   * A coluna da carta saiu da tela (tela final): o cartão lateral, medido ao lado
   * dela, cairia em cima do texto. Aí só o anúncio para leitor de tela fica.
   */
  semLateral?: boolean;
}) {
  const montado = useSyncExternalStore(
    nadaParaOuvir,
    () => true,
    () => false,
  );
  // A charada abre sozinha: se ela está escrevendo (comentário, reescrita), espera o campo perder o foco.
  const digitando = useDigitando();
  usePreCargaDoCinema(Boolean(temporada.carregado.tema.cinema));
  // Cinema: a cutscene da vez toca depois da reação e antes de tudo o mais. A de `casa` não espera a
  // apresentação acabar (toca logo depois da escolha); as outras, sim.
  const cenaDoCinema = temporada.cinema
    ? temporada.carregado.tema.cinema?.cenas.find((x) => x.id === temporada.cinema)
    : undefined;
  // Cutscene e charada abrem sozinhas: esperam enquanto houver uma janela que ELA abriu (mapa, diário,
  // quadro, a vila). Sem isso a cutscene caía por cima da janela e, ao sair, o foco ia para a carta
  // escondida atrás. A exceção é a cutscene que nasceu de uma ação dentro da vila: toca por cima dela.
  const janelas = useJanelasAbertas();
  const livre = janelas.outras === 0 && (!janelas.vila || temporada.cinemaDoJogo);
  const semJanela = janelas.outras === 0 && !janelas.vila;
  // "Esperar ela parar de escrever" (e o clique terminar) vale para ABRIR. Aberta, a peça fica: senão o
  // próprio clique dela dentro da charada, do selo ou no "Pular" a desmontaria no meio.
  const cinemaAberto = useAbertaQuandoLivre(cenaDoCinema?.id ?? null, !digitando && livre);
  const seloAberto = useAbertaQuandoLivre(temporada.seloPara, !digitando);
  const charadaAberta = useAbertaQuandoLivre(temporada.charada, !digitando && semJanela);
  const cinemaNaTela = Boolean(cenaDoCinema && !atual && cinemaAberto && (!emEspera || "casa" in cenaDoCinema.quando));
  // A PEÇA DA VEZ: a janela que apareceria agora, com TODAS as condições já contadas (a apresentação
  // acabou, a reação saiu, a peça anterior fechou). É ela que espera a mão parada. Antes só a chave de
  // cada peça esperava: a cutscene de abertura "abria" quieta por trás da apresentação e aparecia no
  // instante em que a apresentação acabava, debaixo do clique; bastão e paraquedas nem esperavam.
  const semFila = montado && !emEspera && !atual && !temporada.cinema;
  const pecaDaVez =
    montado && cinemaNaTela && cenaDoCinema
      ? `cinema:${cenaDoCinema.id}`
      : semFila && seloAberto && temporada.seloPara
        ? `selo:${String(temporada.seloPara)}`
        : semFila && !temporada.seloPara && temporada.bastao
          ? "bastao"
          : semFila &&
              !temporada.seloPara &&
              !temporada.bastao &&
              !temporada.cenaPendente &&
              charadaAberta &&
              temporada.charada
            ? `charada:${temporada.charada}`
            : semFila &&
                !temporada.seloPara &&
                !temporada.bastao &&
                !temporada.cenaPendente &&
                !temporada.charada &&
                temporada.presentes.length > 0
              ? `paraquedas:${String(temporada.presenteChave)}`
              : null;
  const naTela = useAbertaQuandoLivre(pecaDaVez, !digitando);
  return (
    <>
      <p aria-live="polite" className="sr-only">
        {anuncio}
      </p>
      {montado && atual ? (
        <ReacaoNaCamada atual={atual} temporada={temporada} reduzido={reduzido} semLateral={semLateral} />
      ) : null}
      {/* Uma coisa por vez: a reação, a cutscene, o selo, o bastão, a cena que esperava, a charada e, por fim, o paraquedas. */}
      {/* Recém-aberta, a janela não aceita clique nem tecla por um instante (EscudoDeAbertura). */}
      {naTela && pecaDaVez ? <EscudoDeAbertura key={pecaDaVez} /> : null}
      {montado && naTela && cinemaNaTela && cenaDoCinema ? (
        <CinemaNaTela
          key={cenaDoCinema.id}
          temporada={temporada}
          cena={cenaDoCinema}
          aoFechar={temporada.fecharCinema}
        />
      ) : null}
      {montado && naTela && !emEspera && !atual && !temporada.cinema && seloAberto && temporada.seloPara ? (
        <SeloDesenhadoNaTela temporada={temporada} />
      ) : null}
      {montado && naTela && !emEspera && !atual && !temporada.cinema && !temporada.seloPara && temporada.bastao ? (
        <BastaoNaTela temporada={temporada} />
      ) : null}
      {montado &&
      naTela &&
      !emEspera &&
      !atual &&
      !temporada.cinema &&
      !temporada.seloPara &&
      !temporada.bastao &&
      !temporada.cenaPendente &&
      charadaAberta &&
      temporada.charada ? (
        <CharadaNaTela
          key={temporada.charada}
          temporada={temporada}
          id={temporada.charada}
          aoFechar={temporada.fecharCharada}
        />
      ) : null}
      {montado &&
      naTela &&
      !emEspera &&
      !atual &&
      !temporada.cinema &&
      !temporada.seloPara &&
      !temporada.bastao &&
      !temporada.cenaPendente &&
      !temporada.charada &&
      temporada.presentes.length > 0 ? (
        <ParaquedasNaTela key={temporada.presenteChave} temporada={temporada} reduzido={reduzido} />
      ) : null}
      {/* O aviso do jogo da vila é o último da fila: curto, não modal, some sozinho. */}
      {montado &&
      !emEspera &&
      !atual &&
      !temporada.cinema &&
      !temporada.seloPara &&
      !temporada.bastao &&
      !temporada.cenaPendente &&
      !temporada.charada &&
      temporada.presentes.length === 0 &&
      temporada.avisoDoJogo ? (
        <AvisoDoJogo key={temporada.avisoDoJogo} temporada={temporada} texto={temporada.avisoDoJogo} />
      ) : null}
    </>
  );
}

/** O aviso do jogo da vila: uma pílula discreta no canto, que some em alguns segundos (ou no clique). */
function AvisoDoJogo({ temporada, texto }: { temporada: Temporada; texto: string }) {
  const fechar = temporada.fecharAviso;
  useEffect(() => {
    const t = window.setTimeout(fechar, 5200);
    return () => window.clearTimeout(t);
    // Um relógio por aviso (a chave troca o componente quando o texto muda).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <button
      type="button"
      data-aviso-do-jogo=""
      onClick={fechar}
      className={cn(
        "fixed bottom-4 left-4 z-40 inline-flex max-w-[min(22rem,calc(100vw-2rem))] items-center gap-2 rounded-full border bg-white px-3.5 py-2 text-left text-xs font-semibold text-foreground shadow-lg",
        s.entra,
        FOCO,
      )}
      style={{ borderColor: `${temporada.cores.acento}55` }}
    >
      <svg
        viewBox="0 0 20 20"
        className="size-4 shrink-0"
        aria-hidden
        focusable="false"
        style={{ color: temporada.cores.acento }}
      >
        <circle cx="8.5" cy="8.5" r="5" fill="none" stroke="currentColor" strokeWidth="1.8" />
        <path d="M12.4 12.4L17 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
      <span className="min-w-0">{texto}</span>
    </button>
  );
}

/**
 * Onde a reação da vez é desenhada: na margem lateral (desktop), na faixa da
 * barra fixa (estreito) ou, se for uma CENA e não houver nenhum dos dois (a
 * tela final, sem a coluna da carta nem a barra), num cartão fixo no canto de
 * baixo. Reação comum sem lugar continua só no anúncio do leitor de tela.
 */
function ReacaoNaCamada({
  atual,
  temporada,
  reduzido,
  semLateral,
}: {
  atual: ReacaoNaTela;
  temporada: Temporada;
  reduzido: boolean;
  semLateral: boolean;
}) {
  const { cores, carregado } = temporada;
  const lateral = atual.lugar.modo === "lateral";
  // Estreito: uma faixa DENTRO da barra fixa, acima dos botões (empurra a barra, não cobre a carta).
  const faixa = lateral ? null : document.querySelector("[data-faixa-temporada]");
  // Cena sem margem nem barra (a tela final): o cartão fixo no canto.
  const noCanto = Boolean(atual.cena) && (lateral ? semLateral : !faixa);
  if (lateral && semLateral && !noCanto) return null;
  const cartao = (
    <CartaoDaReacao
      key={atual.chave}
      r={atual}
      temporada={temporada}
      reduzido={reduzido}
      cores={cores}
      artes={carregado.artes}
      noCanto={noCanto}
    />
  );
  return createPortal(
    <div aria-hidden data-reacao="" className={noCanto ? s.cantoDaCena : lateral ? s.camada : undefined}>
      {cartao}
    </div>,
    noCanto ? document.body : (faixa ?? document.body),
  );
}

/**
 * O cartão de UMA reação: o desenho, a fala do MORK e a figurinha nova, juntos,
 * na zona segura (margem lateral ou acima da barra). Nunca sobre a carta.
 */
function CartaoDaReacao({
  r,
  temporada,
  reduzido,
  cores,
  artes,
  noCanto = false,
}: {
  r: ReacaoNaTela;
  temporada: Temporada;
  reduzido: boolean;
  cores: Cores;
  artes: TemaCarregado["artes"];
  /** Cena sem margem nem barra na tela: cartão fixo no canto de baixo, deitado como na faixa. */
  noCanto?: boolean;
}) {
  const compacto = r.lugar.modo === "lateral" && !noCanto && r.lugar.compacto === true;
  const lateral = r.lugar.modo === "lateral" && !noCanto && !compacto;
  // A cena tem fala longa e o cartão cresce: perto do pé da janela ele é preso por baixo (cresce para
  // cima) em vez de pelo topo, para nunca passar da borda.
  const topo = r.lugar.top ?? 16;
  const alturaLateral =
    r.cena && topo > window.innerHeight * 0.45
      ? { bottom: Math.max(16, window.innerHeight - topo - 280) }
      : { top: topo };
  const desenho = r.reacao ? (
    <DesenhoDoEfeito
      reacao={r.reacao}
      artes={artes}
      cor={cores.acento}
      suave={cores.suave}
      reduzido={reduzido}
      mork={r.mork}
    />
  ) : null;
  return (
    <div
      {...(r.cena ? { "data-cena": r.cena } : {})}
      className={cn(
        s.cartao,
        noCanto ? s.cartaoCanto : compacto ? s.cartaoCompacto : lateral ? s.cartaoLateral : s.cartaoFaixa,
      )}
      style={{
        ...(lateral ? { left: r.lugar.left, width: r.lugar.largura, ...alturaLateral } : {}),
        ...(compacto ? { left: r.lugar.left, width: r.lugar.largura, bottom: r.lugar.bottom } : {}),
        borderColor: `${cores.acento}33`,
        ["--vida" as string]: `${duracaoDe(r)}ms`,
      }}
    >
      {desenho ? (
        lateral ? (
          <div className="grid h-[132px] place-items-center">{desenho}</div>
        ) : (
          <div className="relative size-[66px] shrink-0 overflow-visible">
            <div className="absolute top-0 left-0 origin-top-left scale-50">{desenho}</div>
          </div>
        )
      ) : null}
      <div className={cn("flex min-w-0 flex-col gap-1.5", lateral ? "items-center text-center" : "flex-1")}>
        {r.capitulo ? (
          <span
            className="text-[0.62rem] leading-tight font-bold tracking-[0.16em] uppercase"
            style={{ color: cores.acento }}
          >
            {r.capitulo}
          </span>
        ) : null}
        {r.fala ? (
          <div
            className={cn(
              "flex items-center gap-2 leading-snug font-semibold text-foreground",
              lateral ? "justify-center text-[0.8rem]" : "text-[0.74rem]",
            )}
          >
            {r.mork ? null : <MorkComAcessorio temporada={temporada} px={28} />}
            <span className="min-w-0">{r.fala}</span>
          </div>
        ) : null}
        {r.novas.map((f) => (
          <span
            key={f.id}
            className="self-center rounded-full px-2.5 py-0.5 text-[0.68rem] font-bold whitespace-nowrap"
            style={{
              background: f.rara ? "#f6e7b8" : cores.suave,
              color: f.rara ? "#7a5a12" : cores.acento,
              alignSelf: lateral ? "center" : "flex-start",
            }}
          >
            {f.rara ? "Figurinha rara: " : "Figurinha nova: "}
            {f.nome}
          </span>
        ))}
      </div>
    </div>
  );
}

/* ─── Fase 2: os botões do mapa e do quadro, e as janelas deles ─────────── */

function BotoesDoLote({ temporada, lote, fechou }: { temporada: Temporada; lote: LoteDaTemporada; fechou: boolean }) {
  const [aberta, setAberta] = useState<"mapa" | "quadro" | null>(null);
  const { tema } = temporada.carregado;
  const { cores } = temporada;
  if (!tema.mapa && !tema.quadro) return null;
  const classe = cn(
    "inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold hover:bg-surface-hover",
    FOCO,
  );
  return (
    <>
      {tema.mapa ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setAberta("mapa")}
          className={classe}
          style={{ borderColor: `${cores.acento}55`, color: cores.acento }}
        >
          <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
            <path
              d="M2 5l5-2 6 2 5-2v12l-5 2-6-2-5 2z M7 3v12 M13 5v12"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinejoin="round"
            />
          </svg>
          {tema.mapa.rotuloBotao}
        </button>
      ) : null}
      {tema.quadro ? (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setAberta("quadro")}
          className={classe}
          style={{ borderColor: `${cores.acento}55`, color: cores.acento }}
        >
          <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
            <rect x="2" y="3" width="16" height="14" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M5 7l5 4 5-3" fill="none" stroke="#b3122a" strokeWidth="1.5" />
            <circle cx="5" cy="7" r="1.4" fill="currentColor" />
            <circle cx="10" cy="11" r="1.4" fill="currentColor" />
            <circle cx="15" cy="8" r="1.4" fill="currentColor" />
          </svg>
          {tema.quadro.rotuloBotao}
          <span className="text-foreground-muted tabular-nums">{lote.ordem.length}</span>
        </button>
      ) : null}
      {aberta === "mapa" ? (
        <MapaDasCartas
          temporada={temporada}
          itens={lote.itens}
          {...(lote.atualId ? { atualId: lote.atualId } : {})}
          aoRever={lote.aoRever}
          aoFechar={() => setAberta(null)}
        />
      ) : null}
      {aberta === "quadro" ? (
        <QuadroDeInvestigacao
          temporada={temporada}
          cartas={lote.cartas}
          ordem={lote.ordem}
          fechou={fechou}
          aoFechar={() => setAberta(null)}
        />
      ) : null}
    </>
  );
}

/** Nome da empresa por carta (legenda das páginas do álbum de selos). */
function rotulosDo(lote: LoteDaTemporada | undefined): Record<string, string> | undefined {
  return lote ? Object.fromEntries(lote.itens.map((c) => [c.id, c.rotulo])) : undefined;
}

/* ─── O cantinho junto da carta (bichinhos, pote, doação, álbum, som) ─────── */

function Pote({ nivel, cor }: { nivel: number; cor: string }) {
  const h = Math.round(14 * Math.max(0, Math.min(1, nivel)));
  const id = useId();
  return (
    <svg viewBox="0 0 44 30" width={44} height={30} aria-hidden focusable="false">
      <defs>
        <clipPath id={id}>
          <path d="M5 10h34l-4 16H9z" />
        </clipPath>
      </defs>
      <path d="M5 10h34l-4 16H9z" fill="#f3efe9" stroke="#9b8f80" strokeWidth="1.6" />
      <g clipPath={`url(#${id})`}>
        <rect x="0" y={26 - h} width="44" height={h} fill="#a8692c" />
        {h > 2
          ? [8, 14, 20, 26, 32].map((x, i) => (
              <circle key={x} cx={x + (i % 2)} cy={26 - h + 1.5} r="2.2" fill="#c9873e" />
            ))
          : null}
      </g>
      <path d="M3 10h38" stroke={cor} strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

export function CantinhoDaTemporada({
  temporada,
  avaliadas,
  total,
  kg,
  lote,
}: {
  temporada: Temporada;
  avaliadas: number;
  total: number;
  /** Quilos da doação, a partir das notas reais (motor `kgDoados`). */
  kg: number;
  /** Fase 2: o lote para o mapa e o quadro. */
  lote?: LoteDaTemporada;
}) {
  const id = useId();
  const [albumAberto, setAlbumAberto] = useState(false);
  const [closetAberto, setClosetAberto] = useState(false);
  const [batizando, setBatizando] = useState(false);
  const [agora, setAgora] = useState(0);
  const { estado, cores, carregado } = temporada;
  const { tema, artes } = carregado;
  const bolsa = porcoesNaBolsa(estado, avaliadas);
  const album = progressoDoAlbum(estado, tema);
  const feliz = temporada.felizAte > agora;
  const b = tema.bichinhos;
  const d = tema.doacao;
  // Com o mundo, os bichinhos ligados a um morador moram na faixa viva (não ficam parados aqui).
  const moramNoMundo = Boolean(tema.mundo?.moradores.some((x) => x.bichinho !== undefined));

  useEffect(() => {
    if (temporada.felizAte <= Date.now()) return;
    const t = window.setTimeout(() => setAgora(Date.now()), temporada.felizAte - Date.now() + 20);
    return () => window.clearTimeout(t);
  }, [temporada.felizAte]);

  return (
    <section
      data-tour="cantinho"
      aria-label={`${tema.nome}: progresso e álbum`}
      className={cn("mt-4 overflow-hidden rounded-2xl border bg-white shadow-sm", s.entra)}
      style={{ borderColor: `${cores.acento}33` }}
    >
      {temporada.pausa && tema.pausa ? (
        <div
          className="flex flex-wrap items-center gap-3 border-b px-4 py-3"
          style={{ background: cores.suave, borderColor: `${cores.acento}22` }}
        >
          {tema.pausa.arte ? <Arte nome={tema.pausa.arte} artes={artes} tamanho={44} /> : null}
          <p className="min-w-0 flex-1 basis-56 text-small text-foreground">
            <strong className="font-semibold">{tema.pausa.titulo}</strong>{" "}
            <span className="text-foreground-muted">{tema.pausa.texto}</span>
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={(e) => {
                temporada.reagir({ tipo: "pausa", aceitou: true }, e.currentTarget, avaliadas);
                temporada.fecharPausa();
              }}
              className={cn(
                "inline-flex min-h-9 items-center rounded-full px-3.5 text-xs font-semibold text-white",
                FOCO,
              )}
              style={{ background: cores.acento }}
            >
              {tema.pausa.aceitar}
            </button>
            <button
              type="button"
              onClick={(e) => {
                temporada.reagir({ tipo: "pausa", aceitou: false }, e.currentTarget, avaliadas);
                temporada.fecharPausa();
              }}
              className={cn(
                "inline-flex min-h-9 items-center rounded-full border border-border-strong bg-white px-3.5 text-xs font-semibold text-foreground hover:bg-surface-hover",
                FOCO,
              )}
            >
              {tema.pausa.recusar}
            </button>
          </div>
        </div>
      ) : null}

      {batizando ? <BatizarBichinhos temporada={temporada} aoFechar={() => setBatizando(false)} /> : null}

      <div className="flex flex-wrap items-end gap-x-5 gap-y-3 px-4 pt-3 pb-3 sm:px-5">
        {b && !moramNoMundo ? (
          <div className={cn("flex shrink-0 items-end gap-1", feliz && s.pula)}>
            {b.artes.map((a, i) => (
              <span key={a.arte} className="flex flex-col items-center">
                <span aria-hidden className={feliz ? undefined : s.respira} style={{ animationDelay: `${i * -1.3}s` }}>
                  <Arte nome={feliz && a.feliz ? a.feliz : a.arte} artes={artes} tamanho={58} />
                </span>
                {estado.bichos[i] ? (
                  <span className="max-w-16 truncate text-[0.62rem] font-semibold" style={{ color: cores.acento }}>
                    {estado.bichos[i]}
                  </span>
                ) : null}
              </span>
            ))}
          </div>
        ) : null}

        <div className="min-w-0 flex-1 basis-48">
          <div className="flex items-center gap-2.5">
            <Pote nivel={nivelDoPote(avaliadas, total)} cor={cores.acento} />
            {tema.caneca ? <Caneca temporada={temporada} avaliadas={avaliadas} /> : null}
            <div className="min-w-0 flex-1">
              {d ? (
                <p className="font-display text-body leading-none font-bold text-foreground tabular-nums">
                  {formatarKg(kg)}
                  <span className="ml-1.5 text-xs font-semibold text-foreground-muted">{d.rotuloContador}</span>
                </p>
              ) : null}
              <p className="mt-1 text-xs text-foreground-muted tabular-nums">
                {avaliadas} de {total} cartas
                {b ? ` · ${bolsa} ${bolsa === 1 ? b.porcao.singular : b.porcao.plural} na bolsa` : ""}
              </p>
            </div>
            <button
              type="button"
              aria-pressed={estado.som}
              onClick={(e) => temporada.reagir({ tipo: "som", ligado: !estado.som }, e.currentTarget, avaliadas)}
              className={cn(
                "-mt-1 ml-auto grid size-10 shrink-0 place-items-center self-start rounded-full text-foreground-subtle hover:bg-surface-hover hover:text-foreground",
                FOCO,
              )}
              title={estado.som ? "Desligar o som" : "Ligar o som"}
            >
              <span className="sr-only">{estado.som ? "Desligar o som" : "Ligar o som"}</span>
              <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
                <path d="M3 8h3l4-3v10l-4-3H3z" fill="currentColor" />
                {estado.som ? (
                  <path
                    d="M13 7q2 3 0 6M15 5q4 5 0 10"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    fill="none"
                    strokeLinecap="round"
                  />
                ) : (
                  <path d="M13 8l4 4M17 8l-4 4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                )}
              </svg>
            </button>
          </div>
          {d ? (
            <details className="mt-1.5 text-[0.7rem] text-foreground-subtle">
              <summary className={cn("cursor-pointer rounded-sm", FOCO)}>Como a doação é calculada</summary>
              <p className="mt-1 max-w-[60ch] leading-relaxed">
                {preencher(d.comoFunciona, {
                  kgAvaliacao: formatarKg(d.kgPorAvaliacao),
                  kgReescrita: formatarKg(d.kgPorReescrita),
                })}
              </p>
            </details>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {lote ? <BotoesDoLote temporada={temporada} lote={lote} fechou={temporadaFechada(avaliadas, total)} /> : null}
          {b ? (
            <button
              type="button"
              disabled={bolsa === 0}
              onClick={(e) => {
                temporada.reagir({ tipo: "alimentou" }, e.currentTarget, avaliadas);
                // Fase 3: na primeira interação com os bichinhos sem nome, ela pode batizá-los.
                if (b.nomes && estado.bichos.every((n) => !n)) setBatizando(true);
              }}
              className={cn(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50",
                FOCO,
              )}
              style={{ background: cores.suave, color: cores.acento }}
              title={bolsa === 0 ? "Avalie uma carta para ganhar uma porção" : "Servir uma porção da bolsa"}
            >
              {b.botao}
            </button>
          ) : null}
          {tema.closet ? (
            <button
              type="button"
              aria-expanded={closetAberto}
              aria-controls={`${id}-closet`}
              onClick={() => setClosetAberto((v) => !v)}
              className={cn(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-strong px-2.5 pr-3.5 text-xs font-semibold text-foreground hover:bg-surface-hover",
                FOCO,
              )}
            >
              <MorkVestido temporada={temporada} px={22} />
              {tema.closet.rotuloBotao}
            </button>
          ) : null}
          {tema.roteiro?.rotuloBotao ? <BotaoDoDiario temporada={temporada} total={total} kg={kg} /> : null}
          {tema.figurinhas.length > 0 ? (
            <button
              type="button"
              aria-expanded={albumAberto}
              aria-controls={`${id}-album`}
              onClick={() => setAlbumAberto((v) => !v)}
              className={cn(
                "inline-flex min-h-10 items-center gap-1.5 rounded-full border border-border-strong px-3.5 text-xs font-semibold text-foreground hover:bg-surface-hover",
                FOCO,
              )}
            >
              Álbum{" "}
              <span className="text-foreground-muted tabular-nums">
                {album.tem}/{album.total}
              </span>
            </button>
          ) : null}
        </div>
      </div>

      {tema.canteiro && lote ? (
        <div className="border-t px-4 py-2.5 sm:px-5" style={{ borderColor: `${cores.acento}22` }}>
          <Canteiro temporada={temporada} itens={lote.itens} />
        </div>
      ) : null}

      {closetAberto && tema.closet ? (
        <div id={`${id}-closet`} className="border-t px-4 py-3 sm:px-5" style={{ borderColor: `${cores.acento}22` }}>
          <ClosetDoMork temporada={temporada} />
        </div>
      ) : null}

      {albumAberto ? (
        <div id={`${id}-album`} className="border-t px-4 py-3 sm:px-5" style={{ borderColor: `${cores.acento}22` }}>
          <Album temporada={temporada} />
          {tema.bastao?.estrelas || tema.caneca?.conquista ? (
            <div
              className="mt-3 flex flex-wrap gap-x-8 gap-y-3 border-t pt-3"
              style={{ borderColor: `${cores.acento}22` }}
            >
              <EstrelasDaTemporada temporada={temporada} />
              <ConquistaDaCaneca temporada={temporada} avaliadas={avaliadas} />
            </div>
          ) : null}
          {tema.selo ? (
            <div className="mt-3 border-t pt-3" style={{ borderColor: `${cores.acento}22` }}>
              <AlbumDeSelos temporada={temporada} {...(lote ? { rotulos: rotulosDo(lote) } : {})} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/* ─── O álbum ─────────────────────────────────────────────────────────────── */

export function Album({ temporada, grande = false }: { temporada: Temporada; grande?: boolean }) {
  const { estado, cores, carregado } = temporada;
  return (
    <ul
      aria-label="Álbum de figurinhas"
      className={cn("grid gap-2", grande ? "grid-cols-3 sm:grid-cols-4 lg:grid-cols-6" : "grid-cols-3 sm:grid-cols-6")}
    >
      {carregado.tema.figurinhas.map((f) => {
        const n = estado.figurinhas[f.id] ?? 0;
        const tem = n > 0;
        return (
          <li
            key={f.id}
            className={cn(
              "flex flex-col items-center gap-1 rounded-xl border px-1.5 pt-2 pb-1.5 text-center",
              tem ? "bg-white" : "border-dashed bg-surface",
            )}
            style={tem ? { borderColor: f.rara ? "#d9b75a" : `${cores.acento}44` } : undefined}
          >
            <span className={cn("grid h-12 place-items-center", !tem && "opacity-25 grayscale")}>
              <Arte nome={f.arte} artes={carregado.artes} tamanho={44} />
            </span>
            <span
              className={cn(
                "text-[0.66rem] leading-tight font-semibold",
                tem ? "text-foreground" : "text-foreground-subtle",
              )}
            >
              {tem ? f.nome : "?"}
              {f.rara && tem ? <span className="block text-[0.58rem] font-bold text-[#8a6b1f]">rara</span> : null}
            </span>
            <span className="sr-only">
              {tem ? `${f.nome}, ganha ${n} ${n === 1 ? "vez" : "vezes"}.` : `Falta: ${f.como}.`}
            </span>
            {!tem ? (
              <span aria-hidden className="text-[0.58rem] leading-tight text-foreground-subtle">
                {f.como}
              </span>
            ) : n > 1 ? (
              <span aria-hidden className="text-[0.58rem] text-foreground-subtle tabular-nums">
                ×{n}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/* ─── A abertura (uma vez por temporada) ──────────────────────────────────── */

export function AberturaDaTemporada({
  carregado,
  nome,
  total,
  aoComecar,
}: {
  carregado: TemaCarregado;
  nome: string;
  total: number;
  aoComecar: (casa: string | undefined, ancora: Element | null) => void;
}) {
  const reduzido = useMovimentoReduzido();
  const { tema } = carregado;
  const casas = tema.casas ?? [];
  const [fase, setFase] = useState<"envelope" | "carta">("envelope");
  const [casa, setCasa] = useState<string | null>(null);
  // Com `abertura.seletor`, a casa sai de um ritual; os botões de sempre ficam para "escolher outra" e "pular".
  const temSeletor = Boolean(tema.abertura.seletor) && casas.length > 0;
  const [ritual, setRitual] = useState(temSeletor);
  const abrirRef = useRef<HTMLButtonElement>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null);
  const comecarRef = useRef<HTMLButtonElement>(null);
  const casasRef = useRef<HTMLDivElement>(null);
  const caixaRef = useRef<HTMLDivElement>(null);
  const valores = { nome, total };

  useEffect(() => {
    if (fase === "envelope") abrirRef.current?.focus({ preventScroll: true });
    else tituloRef.current?.focus({ preventScroll: true });
  }, [fase]);

  // Saiu do ritual: com a casa aceita, o foco vai para o botão de começar; sem ela, para as casas.
  const saiuDoRitual = temSeletor && !ritual;
  useEffect(() => {
    if (!saiuDoRitual) return;
    if (casa) comecarRef.current?.focus({ preventScroll: true });
    else casasRef.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    // Só na saída do ritual: escolher outra casa depois não rouba o foco.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saiuDoRitual]);

  const escolhida = casas.find((c) => c.id === casa);
  const acento = escolhida?.acento ?? tema.paleta.acento;
  const pronto = casas.length === 0 || Boolean(escolhida);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="temporada-titulo"
      ref={caixaRef}
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-[rgb(20_16_28/0.55)] px-4 py-8 backdrop-blur-sm"
      onKeyDown={(e) => {
        // As teclas ficam na abertura (nada de atalho do Calibrador por baixo) e o Tab dá a volta aqui dentro.
        e.stopPropagation();
        if (e.key === "Tab" && caixaRef.current) prenderTab(e, caixaRef.current);
      }}
    >
      {fase === "envelope" ? (
        <div className={cn("flex flex-col items-center gap-6 text-center", s.entra)}>
          <h2 id="temporada-titulo" className="sr-only">
            {preencher(tema.abertura.envelope, valores)}
          </h2>
          <div aria-hidden className="relative">
            <svg viewBox="0 0 300 200" width={300} height={200} className="drop-shadow-2xl" focusable="false">
              <rect x="4" y="4" width="292" height="192" rx="10" fill="#fbf3df" stroke="#e2d3ad" strokeWidth="2" />
              <path d="M6 8l144 104L294 8" fill="#f4e7c4" stroke="#e2d3ad" strokeWidth="2" />
              <text x="150" y="176" textAnchor="middle" fontSize="13" fontFamily="Georgia, serif" fill="#6f5a2e">
                {preencher(tema.abertura.envelope, valores)}
              </text>
            </svg>
            <svg
              viewBox="0 0 60 60"
              width={60}
              height={60}
              className="absolute top-[86px] left-[120px]"
              focusable="false"
            >
              <circle cx="30" cy="30" r="24" fill="#a3242f" />
              <circle cx="30" cy="30" r="17" fill="none" stroke="#7d1a23" strokeWidth="2" />
              <text x="30" y="37" textAnchor="middle" fontSize="20" fontFamily="Georgia, serif" fill="#f3c9a8">
                {tema.abertura.selo}
              </text>
            </svg>
          </div>
          <button
            ref={abrirRef}
            type="button"
            onClick={() => setFase("carta")}
            className={cn(
              "inline-flex min-h-12 items-center rounded-2xl bg-white px-6 font-display text-body font-bold text-foreground shadow-lg hover:bg-[#fffaf0]",
              FOCO,
            )}
          >
            {tema.abertura.botaoSelo}
          </button>
        </div>
      ) : (
        <div className="w-full max-w-[34rem]">
          <article
            className={cn(
              "rounded-2xl border border-[#e2d3ad] bg-[#fffbf2] px-6 py-6 text-[#2b2416] shadow-2xl sm:px-8",
              !reduzido && s.cartaSai,
            )}
          >
            <p className="text-center text-[0.7rem] font-bold tracking-[0.3em] uppercase" style={{ color: acento }}>
              {preencher(tema.abertura.eyebrow, valores)}
            </p>
            <h2
              id="temporada-titulo"
              ref={tituloRef}
              tabIndex={-1}
              className="mt-3 text-center font-[Georgia,serif] text-2xl leading-snug outline-none"
            >
              {preencher(tema.abertura.titulo, valores)}
            </h2>
            <p className="mt-4 text-small leading-relaxed text-[#4a3f2a]">{preencher(tema.abertura.texto, valores)}</p>
            {ritual ? (
              <SeletorDaCasa
                carregado={carregado}
                nome={nome}
                aoAceitar={(id) => {
                  setCasa(id);
                  setRitual(false);
                }}
                aoEscolherAMao={() => {
                  setCasa(null);
                  setRitual(false);
                }}
              />
            ) : casas.length > 0 ? (
              <fieldset className="mt-5">
                <legend className="text-xs font-bold tracking-wide text-[#6f5a2e] uppercase">
                  {tema.abertura.legendaCasas ?? "Escolha"}
                </legend>
                <div ref={casasRef} className="mt-2 grid grid-cols-2 gap-2">
                  {casas.map((c) => {
                    const ativa = casa === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        aria-pressed={ativa}
                        onClick={() => setCasa(c.id)}
                        className={cn(
                          "rounded-xl border-2 px-3 py-2.5 text-left transition-transform active:scale-[0.98] motion-reduce:transition-none",
                          FOCO,
                        )}
                        style={{ borderColor: ativa ? c.acento : "#eadfc3", background: ativa ? c.suave : "#fffdf7" }}
                      >
                        <span className="flex items-center gap-2">
                          <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: c.acento }} />
                          <span className="text-small font-bold" style={{ color: c.acento }}>
                            {c.nome}
                          </span>
                        </span>
                        <span className="mt-0.5 block text-[0.7rem] leading-snug text-[#6f5a2e]">{c.lema}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            ) : null}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[0.7rem] text-[#8a7a58]">{preencher(tema.abertura.rodape, valores)}</p>
              <button
                ref={comecarRef}
                type="button"
                disabled={!pronto}
                onClick={(e) => pronto && aoComecar(escolhida?.id, e.currentTarget)}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-2xl px-5 font-display text-body font-bold text-white disabled:cursor-not-allowed disabled:opacity-40",
                  FOCO,
                )}
                style={{ background: acento }}
              >
                {tema.abertura.botao}
              </button>
            </div>
          </article>
        </div>
      )}
    </div>
  );
}

/* ─── O final da temporada ────────────────────────────────────────────────── */

export function FinalDaTemporada({
  temporada,
  avaliadas,
  total,
  kg,
  lote,
  numeros,
}: {
  temporada: Temporada;
  avaliadas: number;
  total: number;
  kg: number;
  /** Fase 2: o lote para o mapa e o quadro. */
  lote?: LoteDaTemporada;
  /** As contagens do lote para o jornal (sem elas, o jornal não aparece). */
  numeros?: NumerosDoLote;
}) {
  const { estado, cores, carregado, nome } = temporada;
  const { tema, artes } = carregado;
  const fechou = temporadaFechada(avaliadas, total);
  const charadas = tema.charadas ? placarDasCharadas(estado, tema) : null;
  // Charada que ficou para trás (pulada ou que não chegou a aparecer): ela pode responder daqui.
  const [charadaAberta, setCharadaAberta] = useState<string | null>(null);
  const d = tema.doacao;
  const b = tema.bichinhos;
  // Os marcadores da temporada: {nome}, {total}, {kg}, {casa}, {bichos}, {charadasCertas}, {charadasTotal}...
  const valores = valoresDaTemporada(estado, tema, { nome, total, kg: formatarKg(kg) });
  const [ong, setOng] = useState(estado.ong ?? "");
  const [verAlbum, setVerAlbum] = useState(true);
  const album = progressoDoAlbum(estado, tema);
  // Ao chegar na tela final, o foco vai para o título da temporada (nunca para o "pular para o conteúdo").
  const tituloRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    tituloRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section
      aria-labelledby="fim-da-temporada"
      className={cn("overflow-hidden rounded-2xl border bg-white shadow-sm", s.entra)}
      style={{ borderColor: `${cores.acento}44` }}
    >
      <div
        className="px-5 pt-5 pb-4 sm:px-7"
        style={{ background: `linear-gradient(180deg, ${cores.suave}, #ffffff)` }}
      >
        <p className="text-[0.66rem] font-bold tracking-[0.24em] uppercase" style={{ color: cores.acento }}>
          {preencher(tema.final.eyebrow, valores)}
          {cores.nomeDaCasa ? ` · ${cores.nomeDaCasa}` : ""}
        </p>
        <h2
          id="fim-da-temporada"
          ref={tituloRef}
          tabIndex={-1}
          className="mt-1 font-display text-h3 font-bold text-foreground outline-none"
        >
          {preencher(fechou ? tema.final.tituloFechou : tema.final.tituloAberto, valores)}
        </h2>
        {charadas ? (
          <p
            data-placar-das-charadas=""
            className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-muted tabular-nums"
          >
            <span>
              Charadas: {charadas.certas} de {charadas.total} {charadas.certas === 1 ? "certa" : "certas"}
            </span>
            {charadas.faltam.length > 0 ? (
              <button
                type="button"
                aria-haspopup="dialog"
                onClick={() => setCharadaAberta(charadas.faltam[0]?.id ?? null)}
                className={cn("rounded-full px-2 py-1 font-semibold underline-offset-2 hover:underline", FOCO)}
                style={{ color: cores.acento }}
              >
                {charadas.faltam.length === 1
                  ? "Responder a que faltou"
                  : `Responder as ${charadas.faltam.length} que faltaram`}
              </button>
            ) : null}
          </p>
        ) : null}
        {charadaAberta ? (
          <CharadaNaTela
            key={charadaAberta}
            temporada={temporada}
            id={charadaAberta}
            aoFechar={() => setCharadaAberta(null)}
          />
        ) : null}
        {lote && (tema.mapa || tema.quadro) ? (
          <div className="mt-3 flex flex-wrap gap-2">
            <BotoesDoLote temporada={temporada} lote={lote} fechou={fechou} />
          </div>
        ) : null}
        {b || d ? (
          <div className="mt-4 flex flex-wrap items-end gap-5">
            {b ? (
              <div aria-hidden className="flex items-end gap-2">
                {b.artes.map((a) => (
                  <Arte key={a.arte} nome={a.feliz ?? a.arte} artes={artes} tamanho={76} />
                ))}
                {fechou ? (
                  <span
                    className="mb-1 inline-flex items-center gap-1 rounded-full bg-white px-2 py-0.5 text-[0.66rem] font-bold shadow-sm"
                    style={{ color: cores.acento }}
                  >
                    {b.rotuloAdotados}
                  </span>
                ) : null}
              </div>
            ) : null}
            {d ? (
              <div className="min-w-0 flex-1 basis-60">
                <p className="font-display text-h2 leading-none font-bold text-foreground tabular-nums">
                  {formatarKg(kg)}
                </p>
                <p className="mt-1 text-small text-foreground-muted">
                  {preencher(d.fraseFinal, valores)} Foram {avaliadas} de {total} cartas.
                </p>
                <form
                  className="mt-3 flex flex-wrap items-center gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    temporada.reagir({ tipo: "ong", nome: ong }, e.currentTarget.querySelector("button"), avaliadas);
                  }}
                >
                  <label htmlFor="ong-da-temporada" className="text-xs font-semibold text-foreground">
                    {d.campoOng.rotulo}
                  </label>
                  <input
                    id="ong-da-temporada"
                    value={ong}
                    maxLength={ONG_MAX}
                    onChange={(e) => setOng(e.target.value)}
                    placeholder={d.campoOng.placeholder}
                    className={cn(
                      "min-h-10 min-w-0 flex-1 basis-48 rounded-xl border border-border-strong bg-white px-3 text-small text-foreground placeholder:text-foreground-subtle",
                      FOCO,
                    )}
                  />
                  <button
                    type="submit"
                    className={cn(
                      "inline-flex min-h-10 items-center rounded-full px-4 text-xs font-semibold text-white",
                      FOCO,
                    )}
                    style={{ background: cores.acento }}
                  >
                    {estado.ong && estado.ong === ong.trim() ? "Salva" : "Salvar"}
                  </button>
                </form>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {tema.bastao && fechou ? <MarCompleto temporada={temporada} /> : null}
      {fechou && tema.bichinhos?.nomes ? <CertificadoDeAdocao temporada={temporada} kg={kg} /> : null}
      {tema.mundo ? <MundoNaTelaFinal temporada={temporada} fechadas={avaliadas} total={total} /> : null}
      {tema.roteiro ? <DiarioNaTelaFinal temporada={temporada} total={total} kg={kg} /> : null}
      {fechou && tema.jornal && numeros ? (
        <ConviteDoJornal temporada={temporada} avaliadas={avaliadas} total={total} kg={kg} numeros={numeros} />
      ) : null}

      {tema.final.recado.length > 0 ? (
        <div className="border-t px-5 py-4 sm:px-7" style={{ borderColor: `${cores.acento}22` }}>
          <div className="flex items-start gap-3">
            <span className="mt-0.5">
              <MorkComAcessorio temporada={temporada} px={40} />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-xs font-bold tracking-wide text-foreground-muted uppercase">
                {preencher(tema.final.recadoTitulo, valores)}
              </p>
              {tema.final.recado.map((linha) => (
                <p key={linha} className="text-small leading-relaxed text-foreground">
                  {preencher(linha, valores)}
                </p>
              ))}
            </div>
          </div>
        </div>
      ) : null}

      {tema.canteiro && lote ? (
        <div className="border-t px-5 py-4 sm:px-7" style={{ borderColor: `${cores.acento}22` }}>
          <Canteiro temporada={temporada} itens={lote.itens} colher={fechou} />
        </div>
      ) : null}

      {tema.figurinhas.length > 0 ? (
        <div className="border-t px-5 py-4 sm:px-7" style={{ borderColor: `${cores.acento}22` }}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="font-display text-body font-bold text-foreground">
              Álbum{" "}
              <span className="text-small text-foreground-muted tabular-nums">
                {album.tem} de {album.total}
              </span>
            </h3>
            <button
              type="button"
              aria-expanded={verAlbum}
              onClick={() => setVerAlbum((v) => !v)}
              className={cn("rounded-full px-3 py-1 text-xs font-semibold hover:bg-surface-hover", FOCO)}
              style={{ color: cores.acento }}
            >
              {verAlbum ? "Esconder o álbum" : "Ver o álbum de novo"}
            </button>
          </div>
          {verAlbum ? (
            <div className="mt-3">
              <Album temporada={temporada} grande />
              {tema.bastao?.estrelas || tema.caneca?.conquista ? (
                <div className="mt-4 flex flex-wrap gap-x-8 gap-y-3">
                  <EstrelasDaTemporada temporada={temporada} />
                  <ConquistaDaCaneca temporada={temporada} avaliadas={avaliadas} />
                </div>
              ) : null}
              {tema.selo ? (
                <div className="mt-4">
                  <AlbumDeSelos temporada={temporada} {...(lote ? { rotulos: rotulosDo(lote) } : {})} />
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
