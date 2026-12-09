import { cartaEnviavel, type Letter } from "./types";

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
 *   no lote, ou uma em draft e outra já aprovada ou enviada em qualquer lote).
 */
export function aprovarLote(letters: readonly Letter[], lote: string, por: string, now: Date): AprovacaoDoLote {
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
