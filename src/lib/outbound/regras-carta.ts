import type { LetterToqueId } from "./types";

/**
 * Regras da carta única. Versão 4 desde 2026-12-11 (GUIA-VOZ-V4.md, a partir da
 * rodada do Luigi e da Alicia no calibragem-03); a 3 era de 2026-12-10 (PRD-PROSPECT §16).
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
export const REGRAS_CARTA = {
  /** Versão do guia (aparece nas instruções e no `aprender`). */
  versao: 4,
  /** Guia de voz que manda na redação (sem ele, carta.ts cai no V3, no V2 e depois no padrão embutido). */
  guiaDeVoz: "src/content/outbound/GUIA-VOZ-V4.md",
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
    t1: { min: 80, aviso: 120, max: 130 },
    t2: { min: 30, max: 60 },
    t3: { min: 30, max: 100 },
    t4: { min: 12, max: 45 },
  } as const satisfies Record<LetterToqueId, { min: number; aviso?: number; max: number }>,

  /** O papel de cada toque: vai para o prompt da API e para as instruções da fila de redação. */
  papeis: {
    t1: 'na ordem: saudação de gente ("Oi <primeiro nome>, tudo bem?"); o gatilho dizendo onde viu, com UMA reação humana curta; "Tive uma ideia" (ou "Vocês já pensaram em...") e a ideia contada com calma, em linguagem de dono, como possibilidade e nunca como diagnóstico; quem escreve em uma frase que nasce da ideia ("Sou o Luigi, cofundador da Dreamy, uma software house de São Paulo, e esse é o tipo de coisa que a gente constrói"); convite leve para um bate-papo. Nenhum caso citado de forma direta ("Para um X, construímos Y") no t1',
    t2: 'resposta curta na mesma conversa: um detalhe da ideia que ficou de fora e a deixa mais concreta; nada de "só passando" ou "subindo isso"',
    t3: "outro ângulo da mesma ideia, ou uma segunda das ideias candidatas; aqui pode entrar um caso, contado de forma humana e curta, sem nome e sem resultado inventado",
    t4: 'despedida curta, sem pressão ("se fizer mais sentido no próximo trimestre, me avisa que eu retomo?"), com saída fácil',
  } as const satisfies Record<LetterToqueId, string>,

  /** Estratégias com código aceitas no guia v4 (rótulo livre continua valendo para cartas antigas). */
  estrategias: ["S1", "S2", "S3", "S4"] as const,
  /** A estratégia do guia v4: uma ideia de verdade, com `ideias` e `assuntosAlternativos` na carta. */
  estrategiaDaIdeia: "S4",
  /** Ideia escolhida abaixo disto (fator "caramba", 0 a 10) gera aviso. */
  carambaMinimo: 7,
  /** Estilos dos três `assuntosAlternativos`, na ordem do array. */
  estilosDeAssunto: ["pessoal", "curioso", "gatilho"] as const,

  /** Linguagem de anúncio ou de IA: penalidade leve (`peso.anuncio`) por frase achada, citada no motivo. */
  frasesDeAnuncio: [
    "numa tela só",
    "em uma tela só",
    "tela única",
    "receita nova para a marca",
    // Guia v4: "tive uma ideia" é a voz do Luigi (ele pediu); "me veio uma ideia" e "me veio à cabeça" saíram junto.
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

  /**
   * Guia v4: caso citado de forma direta no t1 ("Para um operador de galpão, construímos...",
   * "fiz para um..."). O Luigi pediu o caso só no t3, de forma humana. Penalidade leve.
   */
  caseDiretoNoT1: [
    /\bpara (?:um|uma)\b(?: \S+){0,6}?,? (?:fiz|construimos|construi|estamos construindo|estamos desenhando)\b/,
    /\b(?:fiz|construi)\b para (?:um|uma)\b/,
  ] as readonly RegExp[],

  /** Guia v4, "Como soar": palavras de consultor que o Luigi não usa. Cada uma vira aviso. */
  jargaoV4: [
    { termo: "debênture", re: /\bdebentures?\b/ },
    { termo: "FP&A", re: /\bfp ?& ?a\b/ },
    { termo: "M&A", re: /\bm ?& ?a\b/ },
    { termo: "pricing", re: /\bpricing\b/ },
    { termo: "property management", re: /\bproperty management\b/ },
    { termo: "white label", re: /\bwhite[ -]label\b/ },
    { termo: "microsserviço", re: /\bmicro-?s?servicos?\b/ },
    { termo: "KPI", re: /\bkpis?\b/ },
    { termo: "dashboard", re: /\bdashboards?\b/ },
  ] as ReadonlyArray<{ termo: string; re: RegExp }>,

  /** Pontos tirados da nota de humanidade (10 = nada a apontar; abaixo de 8 reprova). */
  peso: {
    /** t1 acima de `palavras.t1.max`: reprova sozinho. */
    t1Longo: 3,
    /** t2 a t4 acima do teto: tira nota, reprova só junto com outra falha. */
    longo: 2,
    /** Cada frase de anúncio achada. */
    anuncio: 2,
    /** Guia v4: caso citado de forma direta no t1. */
    caseDireto: 1,
  },
} as const;

/** Nome antigo (guia v3). Mantido para quem ainda importa por ele; o conteúdo é o atual. */
export const REGRAS_V3 = REGRAS_CARTA;

export type PalavrasDoToque = { min: number; aviso?: number; max: number };

/** Limites de palavras de um toque (id desconhecido cai nos do t3). */
export function palavrasDoToque(id: string): PalavrasDoToque {
  const p = REGRAS_CARTA.palavras as Record<string, PalavrasDoToque>;
  return p[id] ?? REGRAS_CARTA.palavras.t3;
}

/** Dias úteis padrão depois do toque anterior (t1 = 0). */
export function cadenciaPadrao(id: LetterToqueId): number {
  return REGRAS_CARTA.cadencia[id];
}

/**
 * Os limites em uma linha, para prompt e instruções de fila. `palavras` vem das
 * regras efetivas (ajustes do console); ausente = REGRAS_CARTA.
 */
export function resumoDosLimites(palavras: Record<LetterToqueId, PalavrasDoToque> = REGRAS_CARTA.palavras): string {
  const { t1, t2, t3, t4 } = palavras;
  return `Corpo, em palavras: t1 de ${t1.min} a ${t1.aviso} (passar de ${t1.max} reprova), t2 até ${t2.max}, t3 até ${t3.max}, t4 de ${t4.min} a ${t4.max}; os outros toques com pelo menos ${t2.min}.`;
}

/** A cadência em uma linha. */
export function resumoDaCadencia(): string {
  const c = REGRAS_CARTA.cadencia;
  return `offsetDays em dias úteis depois do toque anterior: t1 ${c.t1}, t2 ${c.t2}, t3 ${c.t3}, t4 ${c.t4} (dia 0, ${c.t2}, ${c.t2 + c.t3}, ${c.t2 + c.t3 + c.t4}).`;
}

/** Os papéis em linhas "tN: papel". */
export function papeisDosToques(): string[] {
  return REGRAS_CARTA.toques.map((id) => `${id}: ${REGRAS_CARTA.papeis[id]}`);
}

export const REGRA_DOS_CASOS = `Todos os casos de ${REGRAS_CARTA.casos} podem ser citados sem nomear o cliente, só quando têm a ver com o lead e sem inventar resultado; proposta em andamento se escreve "estamos desenhando".`;
