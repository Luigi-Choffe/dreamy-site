/**
 * Meta do placar da Central (PRD-PROSPECT §4 e §9). Para mudar a meta, edite os
 * números de `META_DO_PILOTO` abaixo: a Central lê este arquivo a cada
 * atualização e não há tela de administração.
 *
 * A estrela-guia é reunião marcada. A meta vale para o piloto da carta única: os
 * primeiros `leads` contatos que recebem carta. O ritmo esperado cresce com os
 * leads alcançados e com o tempo que cada um teve para responder: um lead conta
 * inteiro depois de `diasDeMaturacao` dias (PRD-PROSPECT §13.2, leitura aos 21 dias).
 */

export interface MetaDoPiloto {
  /** Tamanho do piloto: leads (pessoas) que recebem carta única. */
  leads: number;
  /** Reuniões marcadas no piloto (PRD §4: 3). */
  reunioes: number;
  /** Leads interessados, resposta positiva (PRD §4: 2% de 200 = 4). */
  interessados: number;
  /** Leads que responderam (gente, sem aviso de ausência). */
  respostas: number;
  /** Dias para um lead contar inteiro no ritmo esperado. */
  diasDeMaturacao: number;
  /** Teto de bounce (PRD §4: abaixo de 3%, o guard-rail atual). */
  bounceMaximo: number;
}

export const META_DO_PILOTO: MetaDoPiloto = {
  leads: 200,
  reunioes: 3,
  interessados: 4,
  // Confirmada pelo Luigi em 2026-12-09: 10 respostas em 200 leads (5%), um pouco mais
  // que o dobro das positivas (nem toda resposta é interesse).
  respostas: 10,
  diasDeMaturacao: 21,
  bounceMaximo: 0.03,
};

/**
 * Referência externa de mercado (PRD-PROSPECT §13.2). Dado de fornecedor,
 * correlacional: serve de régua, não de promessa. Só taxa de resposta tem número
 * publicado no PRD; positivas e reuniões ficam sem referência.
 */
export const MERCADO_TAXA_DE_RESPOSTA = {
  minima: 0.0045,
  maxima: 0.0074,
  fonte: "Mediana de resposta em e-mail frio B2B: Belkins (7,5 milhões de e-mails) e Smartlead (mais de 850 milhões)",
  ondeLer: "PRD-PROSPECT §13.2",
} as const;
