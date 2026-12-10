import type { Enrollment, Letter, SendRecord } from "./types";

/**
 * Descanso da base antiga. PURO: recebe o histórico e devolve quem não pode
 * receber carta agora.
 *
 * Decisão do Luigi (2026-12-08, PRD-PROSPECT §10, item 4): o molde antigo foi
 * encerrado (7 campanhas pausadas) e a base que já recebeu campanha dele
 * DESCANSA; volta a ser trabalhada a partir de junho de 2027, já em carta única.
 * Até este instante (meia-noite de 01/06/2027 em Brasília), contato com
 * enrollment ou envio de campanha antiga não recebe carta: a aprovação do lote
 * recusa (`aprovarLote`) e o plano de envio pula com motivo
 * (`separarContatosEmDescanso`). Mudar a data é decisão do Luigi, não de agente.
 */
export const BASE_ANTIGA_DESCANSA_ATE = "2027-06-01T00:00:00-03:00";

/**
 * Exceções ao descanso, lote a lote, sempre por decisão registrada do Luigi.
 * Só a carta deste lote passa; o resto da base antiga continua descansando.
 */
export const LOTES_FORA_DO_DESCANSO: Readonly<Record<string, string>> = {
  "reenvio-2026-12":
    'Luigi, 2026-12-10: recriar no formato novo (guia v3, 4 e-mails) cartas para 13 leads já trabalhados e enviar nos próximos dias, "por minha conta e risco".',
};

/** O lote tem exceção ao descanso? */
export function loteForaDoDescanso(lote: string | undefined): boolean {
  return lote !== undefined && Object.hasOwn(LOTES_FORA_DO_DESCANSO, lote);
}

/** Prefixo do `campaignSlug` dos lotes de carta (mesmo de `slugDoLote` em cartas-envio.ts). */
const PREFIXO_DE_CARTAS = "cartas:";

export interface HistoricoDeCampanhas {
  enrollments: readonly Enrollment[];
  sends: readonly SendRecord[];
}

/** Inscrição do molde antigo: todo enrollment que não é de lote de carta. */
export function inscricaoAntiga(e: Pick<Enrollment, "campaignSlug">): boolean {
  return !(e.campaignSlug ?? "").startsWith(PREFIXO_DE_CARTAS);
}

/**
 * Envio do molde antigo: saiu (ou tentou sair) pelo Resend, ou tem slug que não é
 * de lote de carta. `canal` ausente é Resend (todo registro anterior a 2026-12-08).
 * Qualquer status conta: tentativa falha também é a pessoa dentro do molde.
 */
export function envioAntigo(s: Pick<SendRecord, "campaignSlug" | "canal">): boolean {
  return s.canal !== "mailbox" || !(s.campaignSlug ?? "").startsWith(PREFIXO_DE_CARTAS);
}

/** O descanso ainda vale em `now`? */
export function descansoEmVigor(now: Date): boolean {
  return now.getTime() < Date.parse(BASE_ANTIGA_DESCANSA_ATE);
}

export const MOTIVO_DO_DESCANSO =
  "contato da base antiga (já recebeu campanha do molde): descansa até 01/06/2027 por decisão do Luigi (PRD-PROSPECT §10)";

/** Contatos em descanso agora, com o motivo legível. Depois de 01/06/2027 devolve vazio. */
export function contatosEmDescanso(historico: HistoricoDeCampanhas, now: Date): Map<string, string> {
  const out = new Map<string, string>();
  if (!descansoEmVigor(now)) return out;
  for (const e of historico.enrollments) if (inscricaoAntiga(e)) out.set(e.contactId, MOTIVO_DO_DESCANSO);
  for (const s of historico.sends) if (envioAntigo(s)) out.set(s.contactId, MOTIVO_DO_DESCANSO);
  return out;
}

export interface CartaEmDescanso {
  letterId: string;
  contactId: string;
  motivo: string;
}

/**
 * Para o plano de envio: separa as cartas cujo contato está em descanso. Formato
 * de `pulados` compatível com `CartaPulada` (cartas-envio.ts).
 */
export function separarContatosEmDescanso<L extends Pick<Letter, "id" | "contactId"> & { lote?: string }>(
  letters: readonly L[],
  historico: HistoricoDeCampanhas,
  now: Date,
): { seguem: L[]; pulados: CartaEmDescanso[] } {
  const descanso = contatosEmDescanso(historico, now);
  const seguem: L[] = [];
  const pulados: CartaEmDescanso[] = [];
  for (const l of letters) {
    const motivo = loteForaDoDescanso(l.lote) ? undefined : descanso.get(l.contactId);
    if (motivo === undefined) seguem.push(l);
    else pulados.push({ letterId: l.id, contactId: l.contactId, motivo });
  }
  return { seguem, pulados };
}
