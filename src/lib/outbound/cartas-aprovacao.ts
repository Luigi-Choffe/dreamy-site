import { contatosEmDescanso, loteForaDoDescanso, type HistoricoDeCampanhas } from "./descanso";
import { cartaEnviavel, type Letter } from "./types";

export type { HistoricoDeCampanhas } from "./descanso";

/**
 * Aprovação por amostra de um lote de cartas (PRD-PROSPECT §6.5, lei 1 do MORK).
 * PURO: recebe a coleção e devolve o que gravar. Só muda `draft` para `aprovada`;
 * `reprovada` fica como está e nunca é aprovada por aqui.
 */

/** Quem não pode assinar a aprovação: "MORK nunca se auto-aprova" (lei 1). */
const NAO_E_GENTE = /^(mork|claude|ia|agente|sistema|console|zed|forja|nix|verbo|thao|garimpo|tay|trato)$/i;

export class AprovacaoRecusada extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "AprovacaoRecusada";
  }
}

export interface AprovacaoDoLote {
  /** A coleção inteira, pronta para `saveLetters`. */
  rows: Letter[];
  aprovadas: Letter[];
  /** Cartas `reprovada` do lote: ficam de fora, não são aprovadas. */
  reprovadas: number;
  /** Já estavam `aprovada` ou `enviada`: não são mexidas. */
  jaDecididas: number;
}

/**
 * Recusa (lança `AprovacaoRecusada`, nada muda) quando:
 * - o lote não existe ou não tem nenhuma carta em `draft`;
 * - o lote tem carta `simulada` (carta de calibragem nunca é enviada);
 * - um contato ficaria com mais de uma carta liberada para envio (duas em draft
 *   no lote, ou uma em draft e outra já aprovada ou enviada em qualquer lote);
 * - um contato do lote é da base antiga (enrollment ou envio do molde) e o
 *   descanso até 01/06/2027 ainda vale (`descanso.ts`, decisão do Luigi).
 *
 * `historico` é obrigatório de propósito: aprovar sem olhar quem já recebeu o
 * molde foi a brecha que a auditoria de 2026-12-09 achou.
 */
export function aprovarLote(
  letters: readonly Letter[],
  lote: string,
  por: string,
  now: Date,
  historico: HistoricoDeCampanhas,
): AprovacaoDoLote {
  const quem = por.trim();
  if (quem === "") throw new AprovacaoRecusada('Informe --by "nome de quem aprovou": a aprovação fica registrada.');
  if (quem.length > 80)
    throw new AprovacaoRecusada("--by longo demais (até 80 caracteres): é só o nome de quem aprovou.");
  if (NAO_E_GENTE.test(quem)) {
    throw new AprovacaoRecusada(
      `"${quem}" não pode aprovar: a aprovação do lote é do Luigi (lei 1 do MORK). Use --by com o nome de quem deu o "aprovo".`,
    );
  }
  const doLote = letters.filter((l) => l.lote === lote);
  if (doLote.length === 0) {
    throw new AprovacaoRecusada(`Lote "${lote}" não tem cartas. Veja os lotes com: pnpm outbound:cartas listar`);
  }
  const simuladas = doLote.filter((l) => l.simulada === true).length;
  if (simuladas > 0) {
    throw new AprovacaoRecusada(
      `Lote "${lote}" tem ${simuladas} ${simuladas === 1 ? "carta simulada" : "cartas simuladas"} (calibragem). Carta simulada nunca é enviada, então o lote não pode ser aprovado. Importe as cartas de envio em outro lote, sem --simulada.`,
    );
  }
  const drafts = doLote.filter((l) => l.status === "draft");
  if (drafts.length === 0) {
    throw new AprovacaoRecusada(
      `Lote "${lote}" não tem nenhuma carta em draft para aprovar. Confira com: pnpm outbound:cartas listar --lote ${lote}`,
    );
  }

  // Base antiga descansa até 01/06/2027 (PRD-PROSPECT §10): nem a importação nem a
  // seleção barram quem já recebeu o molde, então a aprovação barra.
  // Exceção por lote (LOTES_FORA_DO_DESCANSO), só por decisão registrada do Luigi.
  const descanso = loteForaDoDescanso(lote) ? new Map<string, string>() : contatosEmDescanso(historico, now);
  const emDescanso = [...new Set(drafts.map((l) => l.contactId))].filter((id) => descanso.has(id));
  if (emDescanso.length > 0) {
    throw new AprovacaoRecusada(
      `${emDescanso.length} ${emDescanso.length === 1 ? "contato do lote é" : "contatos do lote são"} da base antiga (já ${emDescanso.length === 1 ? "recebeu" : "receberam"} campanha do molde) e ${emDescanso.length === 1 ? "descansa" : "descansam"} até 01/06/2027 por decisão do Luigi (PRD-PROSPECT §10): ${emDescanso
        .slice(0, 8)
        .map((id) => id.slice(0, 8))
        .join(
          ", ",
        )}${emDescanso.length > 8 ? ", ..." : ""}. Nada foi aprovado. Monte o lote sem esses leads (pnpm outbound:cartas gerar já os deixa de fora).`,
    );
  }

  // Um contato, uma carta: aprovar duas liberaria dois primeiros toques para a mesma pessoa.
  const idsDosDrafts = new Set(drafts.map((l) => l.id));
  const liberadasPorContato = new Map<string, number>();
  for (const l of letters) {
    if (l.simulada === true) continue;
    const conta = idsDosDrafts.has(l.id) || l.status === "aprovada" || l.status === "enviada";
    if (conta) liberadasPorContato.set(l.contactId, (liberadasPorContato.get(l.contactId) ?? 0) + 1);
  }
  const repetidos = [...new Set(drafts.map((l) => l.contactId))].filter((id) => (liberadasPorContato.get(id) ?? 0) > 1);
  if (repetidos.length > 0) {
    throw new AprovacaoRecusada(
      `${repetidos.length} ${repetidos.length === 1 ? "contato ficaria" : "contatos ficariam"} com mais de uma carta liberada para envio (${repetidos
        .slice(0, 8)
        .map((id) => id.slice(0, 8))
        .join(
          ", ",
        )}${repetidos.length > 8 ? ", ..." : ""}). Deixe uma carta por contato (reimportar substitui) e aprove de novo.`,
    );
  }

  const aprovadaEm = now.toISOString();
  const aprovadas: Letter[] = [];
  const rows = letters.map((l) => {
    if (!idsDosDrafts.has(l.id)) return l;
    const aprovada: Letter = { ...l, status: "aprovada", aprovadaEm, aprovadaPor: quem };
    // A trava de envio decide: o que ela não deixaria sair não vira "aprovada".
    if (!cartaEnviavel(aprovada)) {
      throw new AprovacaoRecusada(
        `A carta ${l.id.slice(0, 8)} não pode ser enviada (trava cartaEnviavel). Nada foi aprovado.`,
      );
    }
    aprovadas.push(aprovada);
    return aprovada;
  });
  return {
    rows,
    aprovadas,
    reprovadas: doLote.filter((l) => l.status === "reprovada").length,
    jaDecididas: doLote.filter((l) => l.status === "aprovada" || l.status === "enviada").length,
  };
}

/**
 * Comando que LIGA ou RETOMA envio (armar, religar o breaker, retomar campanha ou cartas, resolver
 * pendentes) é do dono, no terminal dele: sem terminal interativo (agente, script, cron) recusa. O
 * `--confirm` sozinho não basta: quem roda os comandos no dia a dia é um agente.
 */
export function exigirTerminalDoDono(tty: boolean, acao: string): void {
  if (!tty) {
    throw new AprovacaoRecusada(
      `${acao} é do dono, no terminal dele: este comando exige terminal interativo. Nada mudou.`,
    );
  }
}

/** Primeira metade de `exigirConfirmacaoDoLuigi`: a CLI chama antes de ler o banco, para recusar sem barulho. */
export function exigirTerminal(tty: boolean): void {
  if (!tty) {
    throw new AprovacaoRecusada(
      "aprovar é do Luigi, rode no terminal: aprovar --confirm exige terminal interativo e o nome do lote digitado. Nada foi aprovado.",
    );
  }
}

/**
 * `aprovar --confirm` é do Luigi, no terminal dele (achado I1 da auditoria de
 * 2026-12-09): sem terminal interativo (agente, script, cron) recusa sem
 * perguntar; com terminal, só segue quem digita o nome exato do lote.
 */
export async function exigirConfirmacaoDoLuigi(
  lote: string,
  terminal: { tty: boolean; perguntar: (pergunta: string) => Promise<string> },
): Promise<void> {
  exigirTerminal(terminal.tty);
  const resposta = await terminal.perguntar(`  Digite o nome do lote (${lote}) para aprovar: `);
  if (resposta.trim() !== lote) {
    throw new AprovacaoRecusada(`O nome digitado não é "${lote}". Nada foi aprovado.`);
  }
}
