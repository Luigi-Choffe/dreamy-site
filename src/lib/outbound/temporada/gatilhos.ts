import type { RespostaDaCharada } from "./charadas";
import type { EstadoDoJogo, TotaisDoJogo } from "./jogo";
import type { EventoDoTema } from "./tema";

/**
 * GATILHOS (docs/TEMPORADAS.md): o lugar ÚNICO que diz se a condição de um
 * `quando` já foi atingida. Vale para as cenas do roteiro e para o mundo
 * (construções e moradores). Só olha o documento da temporada e as contagens
 * do lote: nunca uma nota, um assunto, uma ideia ou uma edição. PURO.
 *
 * Todos são de "uma vez atingido, continua atingido": por isso o mundo pode
 * ser derivado do estado salvo ao recarregar, sem repetir nada.
 */

/** As formas de gatilho que dependem só do estado (o roteiro tem mais duas, só dele: `seguidas` e `volta`). */
export type GatilhoDeEstado =
  | { cartas: number }
  | { evento: EventoDoTema; vez?: number | undefined }
  | { charada: string; resultado?: "certa" | "errada" | "pulada" | undefined }
  | { figurinha: string }
  | { abertura: true }
  | { fim: true }
  | GatilhoDoJogo;

/** Os gatilhos do JOGO da vila (temporada/jogo.ts): o que ela fez na vila, no caso, nas missões e nos troféus. */
export type GatilhoDoJogo =
  | { pista: string }
  | { pistas: number | "todas" }
  | { caso: "aberto" | "resolvido" | "de-primeira" }
  | { missao: string }
  | { missoes: number | "todas" }
  | { viu: string; interacao?: string | undefined }
  | { interacoes: number | "todas" }
  | { construcoes: "todas" }
  | { figurinhas: number }
  | { carinhos: number }
  | { racoes: number }
  | { trofeu: string }
  | { platina: true };

export interface EstadoDosGatilhos {
  aberturaVista?: boolean;
  figurinhas?: Readonly<Record<string, number>>;
  /** Quantas vezes cada evento aconteceu na temporada. */
  vezes: Readonly<Partial<Record<EventoDoTema, number>>>;
  charadas: Readonly<Record<string, RespostaDaCharada>>;
  /** O jogo da vila (ausente em estado antigo: nada do jogo foi feito). */
  jogo?: EstadoDoJogo;
  /** Porções já servidas aos bichinhos na temporada (o gatilho `racoes` e a missão de ração contam daqui). */
  servidas?: number;
}

export interface BaseDosGatilhos {
  /** Cartas já FECHADAS (com nota e com o "Próxima" dado). */
  cartas: number;
  /** Cartas do lote. */
  total: number;
  /**
   * As contas do jogo que dependem do tema ("todas", pista que entra direto no caderno).
   * Sem elas, os gatilhos de conta olham só o documento e os de "todas" não valem.
   */
  jogo?: TotaisDoJogo | undefined;
}

export function resultadoDaCharada(r: RespostaDaCharada): "certa" | "errada" | "pulada" {
  return r.escolha === null ? "pulada" : r.certa ? "certa" : "errada";
}

export function gatilhoAtingido(quando: GatilhoDeEstado, estado: EstadoDosGatilhos, base: BaseDosGatilhos): boolean {
  if ("cartas" in quando) return quando.cartas <= base.cartas;
  if ("fim" in quando) return base.total > 0 && base.cartas >= base.total;
  if ("charada" in quando) {
    const r = estado.charadas[quando.charada];
    return Boolean(r) && (!quando.resultado || resultadoDaCharada(r as RespostaDaCharada) === quando.resultado);
  }
  if ("evento" in quando) return (estado.vezes[quando.evento] ?? 0) >= (quando.vez ?? 1);
  if ("figurinha" in quando) return (estado.figurinhas?.[quando.figurinha] ?? 0) > 0;
  if ("abertura" in quando) return estado.aberturaVista === true;
  return gatilhoDoJogoAtingido(quando, estado, base);
}

const contaOuTodas = (pedido: number | "todas", tem: number, total: number | undefined): boolean =>
  pedido === "todas" ? total !== undefined && total > 0 && tem >= total : tem >= pedido;

function gatilhoDoJogoAtingido(quando: GatilhoDoJogo, estado: EstadoDosGatilhos, base: BaseDosGatilhos): boolean {
  const jogo = estado.jogo;
  const totais = base.jogo;
  if ("figurinhas" in quando) {
    return Object.values(estado.figurinhas ?? {}).filter((n) => n > 0).length >= quando.figurinhas;
  }
  if ("construcoes" in quando) {
    return Boolean(totais && totais.construcoesTotal > 0 && totais.construcoesFeitas >= totais.construcoesTotal);
  }
  // Ração: as porções servidas na temporada inteira (uma por carta: não dá para "servir de novo" depois).
  if ("racoes" in quando) return (estado.servidas ?? 0) >= quando.racoes;
  if (!jogo) return false;
  if ("pista" in quando)
    return totais ? totais.pistasAchadas.has(quando.pista) : Boolean(jogo.caso.pistas[quando.pista]);
  if ("pistas" in quando) {
    const achadas = totais ? totais.pistasAchadas.size : Object.keys(jogo.caso.pistas).length;
    return contaOuTodas(quando.pistas, achadas, totais?.pistasTotal);
  }
  if ("caso" in quando) {
    if (quando.caso === "aberto") return Boolean(jogo.caso.aberto);
    if (quando.caso === "resolvido") return Boolean(jogo.caso.resolvido);
    return Boolean(jogo.caso.resolvido) && jogo.caso.acusacoes.length === 0;
  }
  if ("missao" in quando) return Boolean(jogo.missoes[quando.missao]?.entregue);
  if ("missoes" in quando) {
    const entregues = Object.values(jogo.missoes).filter((m) => m.entregue).length;
    return contaOuTodas(quando.missoes, entregues, totais?.missoesTotal);
  }
  if ("viu" in quando) {
    const vistas = jogo.vila.vistas[quando.viu] ?? [];
    return quando.interacao ? vistas.includes(quando.interacao) : vistas.length > 0;
  }
  if ("interacoes" in quando) {
    if (quando.interacoes === "todas") {
      return Boolean(totais && totais.interacoesTotal > 0 && totais.interacoesVistas >= totais.interacoesTotal);
    }
    return Object.values(jogo.vila.vistas).reduce((n, l) => n + l.length, 0) >= quando.interacoes;
  }
  if ("carinhos" in quando) return jogo.vila.carinhos >= quando.carinhos;
  if ("trofeu" in quando) return Boolean(jogo.trofeus[quando.trofeu]);
  return Boolean(jogo.platina);
}
