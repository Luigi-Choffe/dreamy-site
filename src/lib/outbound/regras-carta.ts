import type { LetterToqueId } from "./types";

/**
 * Regras da carta única, versão 3 (PRD-PROSPECT §16, decisão do Luigi em 2026-12-10).
 *
 * PROVISÓRIO até a calibragem final (PRD-PROSPECT §16): tetos de palavras,
 * cadência, frases de anúncio e padrões de apresentação ainda vão passar pela
 * avaliação do Luigi e da Alicia. Mudou um número? Muda AQUI: o prompt da API
 * (carta.ts), as instruções da fila (lote-core.ts) e o revisor (revisor.ts) leem
 * deste objeto, então as três pontas andam juntas.
 *
 * Padrões em `RegExp` rodam no texto em minúsculas e sem acento (como o revisor
 * normaliza), então escreva "e" para "é", "construi" para "construí".
 */
export const REGRAS_V3 = {
  /** Guia de voz que manda na redação (escrito em paralelo; sem ele, carta.ts cai no V2 e depois no padrão embutido). */
  guiaDeVoz: "src/content/outbound/GUIA-VOZ-V3.md",
  /** Casos reais que a carta pode citar, sempre sem nomear o cliente. */
  casos: ".outbound/casos/casos.md",

  /** A sequência: até 4 toques, em ordem. Carta antiga com 3 toques continua válida. */
  toques: ["t1", "t2", "t3", "t4"] as const satisfies readonly LetterToqueId[],

  /** Cadência padrão em dias ÚTEIS depois do toque anterior (dia 0, 3, 8, 15). */
  cadencia: { t1: 0, t2: 3, t3: 5, t4: 7 } as const satisfies Record<LetterToqueId, number>,

  /**
   * Palavras do corpo por toque. Acima de `aviso`: aviso. Acima de `max`: penalidade
   * (`peso.t1Longo` no t1, que reprova sozinha; `peso.longo` nos outros). Abaixo de `min`: aviso.
   */
  palavras: {
    t1: { min: 30, aviso: 100, max: 120 },
    t2: { min: 30, max: 60 },
    t3: { min: 30, max: 100 },
    t4: { min: 12, max: 45 },
  } as const satisfies Record<LetterToqueId, { min: number; aviso?: number; max: number }>,

  /** O papel de cada toque: vai para o prompt da API e para as instruções da fila de redação. */
  papeis: {
    t1: "gatilho, depois o que isso costuma trazer para a empresa (a dor), depois quem escreve (Luigi, cofundador da Dreamy, uma software house) ANTES do caso, um caso parecido e uma pergunta de interesse",
    t2: 'resposta curta na mesma conversa, 2 a 3 frases, com um detalhe novo do caso ou um fato novo; nada de "só passando" ou "subindo isso"',
    t3: "o melhor e-mail da sequência: outro ângulo ou outro caso, escrito como se fosse o primeiro",
    t4: 'despedida de duas linhas, sem pressão ("faz sentido retomar no próximo trimestre?"), com saída fácil',
  } as const satisfies Record<LetterToqueId, string>,

  /** Linguagem de anúncio ou de IA: penalidade leve (`peso.anuncio`) por frase achada, citada no motivo. */
  frasesDeAnuncio: [
    "numa tela só",
    "em uma tela só",
    "tela única",
    "receita nova para a marca",
    "me veio uma ideia",
    "me veio à cabeça",
    "tive uma ideia",
    "só passando",
    "subindo isso",
    "passando para lembrar",
  ],

  /**
   * Quem escreve se apresenta no t1 ("Sou o Luigi, cofundador da Dreamy"). "Meu nome é"
   * fica de fora de propósito: é frase-carimbo no lint da casa.
   */
  apresentacao: [
    /\bsou o luigi\b/,
    /\baqui (?:e|quem fala e) o luigi\b/,
    /\b(?:co-?fundador|fundador|socio(?: fundador)?)(?: e \S+)? da dreamy\b/,
    /\bda dreamy\b/,
  ] as readonly RegExp[],

  /** Menção a caso da casa no t1: a apresentação precisa vir antes dela. */
  mencaoDeCaso: [
    /\b(?:fiz|fizemos|construi|construimos|desenvolvi|desenvolvemos|montei|montamos)\b(?: \S+){0,6}? para\b/,
    /\bestamos (?:desenhando|construindo)\b/,
    /\bpara (?:um|uma)\b(?: \S+){0,6}? (?:fiz|fizemos|construi|construimos|desenvolvi|desenvolvemos)\b/,
    /\b(?:um|uma) (?:cliente|clientes) (?:meu|minha|nosso|nossa|meus|nossos)\b/,
  ] as readonly RegExp[],

  /** Pontos tirados da nota de humanidade (10 = nada a apontar; abaixo de 8 reprova). */
  peso: {
    /** t1 acima de `palavras.t1.max`: reprova sozinho. */
    t1Longo: 3,
    /** t2 a t4 acima do teto: tira nota, reprova só junto com outra falha. */
    longo: 2,
    /** Cada frase de anúncio achada. */
    anuncio: 2,
  },
} as const;

export type PalavrasDoToque = { min: number; aviso?: number; max: number };

/** Limites de palavras de um toque (id desconhecido cai nos do t3). */
export function palavrasDoToque(id: string): PalavrasDoToque {
  const p = REGRAS_V3.palavras as Record<string, PalavrasDoToque>;
  return p[id] ?? REGRAS_V3.palavras.t3;
}

/** Dias úteis padrão depois do toque anterior (t1 = 0). */
export function cadenciaPadrao(id: LetterToqueId): number {
  return REGRAS_V3.cadencia[id];
}

/**
 * Os limites em uma linha, para prompt e instruções de fila. `palavras` vem das
 * regras efetivas (ajustes do console); ausente = REGRAS_V3.
 */
export function resumoDosLimites(palavras: Record<LetterToqueId, PalavrasDoToque> = REGRAS_V3.palavras): string {
  const { t1, t2, t3, t4 } = palavras;
  return `Corpo, em palavras: t1 de ${t1.min} a ${t1.aviso} (passar de ${t1.max} reprova), t2 até ${t2.max}, t3 até ${t3.max}, t4 de ${t4.min} a ${t4.max}; os outros toques com pelo menos ${t2.min}.`;
}

/** A cadência em uma linha. */
export function resumoDaCadencia(): string {
  const c = REGRAS_V3.cadencia;
  return `offsetDays em dias úteis depois do toque anterior: t1 ${c.t1}, t2 ${c.t2}, t3 ${c.t3}, t4 ${c.t4} (dia 0, ${c.t2}, ${c.t2 + c.t3}, ${c.t2 + c.t3 + c.t4}).`;
}

/** Os papéis em linhas "tN: papel". */
export function papeisDosToques(): string[] {
  return REGRAS_V3.toques.map((id) => `${id}: ${REGRAS_V3.papeis[id]}`);
}

export const REGRA_DOS_CASOS = `Todos os casos de ${REGRAS_V3.casos} podem ser citados sem nomear o cliente, só quando têm a ver com o lead e sem inventar resultado; proposta em andamento se escreve "estamos desenhando".`;
