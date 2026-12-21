import { ResendApiError } from "./resend";
import type { SendRecord } from "./types";

/**
 * Decisões puras do `outbound:send` (motor antigo), fora do script para terem teste. O script continua
 * sendo o único lugar que fala com o Resend e com o store.
 */

/**
 * Separa os "pending" por canal. O comando do motor antigo só resolve os DELE: o "pending" da caixa
 * (carta única, canal "mailbox") é de outro módulo. Resolvido aqui como "failed", o plano das cartas
 * reenviava o mesmo e-mail; como "sent", virava "scheduled" e o toque seguinte nunca vencia.
 */
export function pendentesPorCanal(sends: readonly SendRecord[]): { doMotorAntigo: SendRecord[]; daCaixa: number } {
  const pendentes = sends.filter((s) => s.status === "pending");
  const doMotorAntigo = pendentes.filter((s) => s.canal !== "mailbox");
  return { doMotorAntigo, daCaixa: pendentes.length - doMotorAntigo.length };
}

/**
 * O Resend RECUSOU o lote, com certeza? Só resposta 4xx que não seja 409. Erro do servidor (5xx) e
 * conflito (409) não provam que o lote ficou de fora (o servidor pode ter aceitado e falhado ao
 * responder): são INCERTOS, como queda de rede, e o registro fica "pending" até alguém conferir.
 */
export function recusaDefinitivaDoResend(err: unknown): err is ResendApiError {
  return err instanceof ResendApiError && err.status >= 400 && err.status < 500 && err.status !== 409;
}

/**
 * Pode disparar sem alguém digitar a confirmação? Só o caminho agendado, com `--yes`. Sem `--yes` e sem
 * terminal interativo não há quem confirme: recusa (antes, sem terminal, a confirmação valia como dada).
 */
export function confirmacaoDoDisparo(opts: { yes: boolean; tty: boolean }): "dispensada" | "perguntar" | "recusar" {
  if (opts.yes) return "dispensada";
  return opts.tty ? "perguntar" : "recusar";
}
