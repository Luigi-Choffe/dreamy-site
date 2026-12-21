/**
 * Duas regras da tela de avaliação que protegem o dado da avaliadora, fora do componente para terem teste:
 * quando um ATALHO de teclado pode agir na carta, e o aviso de FECHAR A ABA com nota a caminho.
 */

/**
 * O atalho pode agir na carta? Não quando a tecla nasceu:
 * - dentro de uma janela (mapa, quadro, selo, álbum, vila) ou com uma janela modal aberta por cima;
 * - num campo de digitação (comentário, reescrita, seletor de lote, texto editável);
 * - dentro de OUTRO grupo de botões ou de um bloco que abre e fecha (a escolha de assunto, os toques
 *   seguintes, as ideias): as teclas são daquele grupo, e seta ou letra não dão veredito por engano. O
 *   Enter passa (a regra dele é de quem chama), e o grupo do veredito principal passa.
 */
export function atalhoPodeAgir(alvo: EventTarget | null, tecla: string, doc: Document = document): boolean {
  const el = alvo instanceof Element ? alvo : null;
  if (el?.closest('[role="dialog"]') || doc.querySelector('[role="dialog"][aria-modal="true"]')) return false;
  const digitando =
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    el instanceof HTMLSelectElement ||
    (el instanceof HTMLElement && (el.isContentEditable || el.getAttribute("contenteditable") === "true"));
  if (digitando) return false;
  const grupo = el?.closest('[role="radiogroup"], [role="group"], details');
  if (grupo && !grupo.hasAttribute("data-veredito-principal") && tecla.toLowerCase() !== "enter") return false;
  return true;
}

/**
 * O que ainda não chegou ao store, de QUALQUER Calibrador desta aba (uma marca por pendência). Mora fora
 * do componente de propósito: trocar de lote ou de avaliador desmonta o Calibrador, e o aviso de fechar
 * a aba sumia junto, com a nota ainda a caminho (ou esperando para tentar de novo).
 */
const pendenciasDaAba = new Set<object>();
let avisoDeSaidaLigado = false;

export function marcarPendencia(marca: object, pendente: boolean): void {
  if (pendente) pendenciasDaAba.add(marca);
  else pendenciasDaAba.delete(marca);
  if (avisoDeSaidaLigado || typeof window === "undefined") return;
  avisoDeSaidaLigado = true;
  window.addEventListener("beforeunload", (e) => {
    if (pendenciasDaAba.size > 0) e.preventDefault();
  });
}

/** Há nota ou texto a caminho nesta aba? (para o teste e para quem quiser avisar na tela) */
export function haPendenciaNaAba(): boolean {
  return pendenciasDaAba.size > 0;
}
