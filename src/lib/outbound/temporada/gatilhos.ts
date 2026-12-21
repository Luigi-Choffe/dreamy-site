import type { RespostaDaCharada } from "./charadas";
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
  | { fim: true };

export interface EstadoDosGatilhos {
  aberturaVista?: boolean;
  figurinhas?: Readonly<Record<string, number>>;
  /** Quantas vezes cada evento aconteceu na temporada. */
  vezes: Readonly<Partial<Record<EventoDoTema, number>>>;
  charadas: Readonly<Record<string, RespostaDaCharada>>;
}

export interface BaseDosGatilhos {
  /** Cartas já FECHADAS (com nota e com o "Próxima" dado). */
  cartas: number;
  /** Cartas do lote. */
  total: number;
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
  return estado.aberturaVista === true;
}
