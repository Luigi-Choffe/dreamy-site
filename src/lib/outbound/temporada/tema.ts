import { z } from "zod";
import { onboardingSchema } from "./onboarding";

/**
 * O TEMA de uma temporada do Calibrador (docs/TEMPORADAS.md). O motor
 * (motor.ts) é genérico e vive no git; o tema diz o que cada evento vira na
 * tela: efeito, arte, falas do MORK, figurinhas, marcos, pausa, bichinhos,
 * doação e recado final.
 *
 * Tema pessoal mora FORA do git, em `.outbound/temporadas/<avaliador>/`
 * (tema.json + arte/*.svg), lido no servidor por local.ts. Sem ele vale o
 * TEMA_NEUTRO daqui: elegante, sem referência a ninguém. Módulo PURO (zod),
 * seguro para o cliente.
 *
 * Textos aceitam marcadores: {nome} (quem avalia), {total} (cartas do lote),
 * {kg} (quilos da doação), {casa} (nome da casa escolhida), {n} (contagem).
 */

export const EFEITOS = ["voo", "carimbo", "traco", "varredura", "escrita", "chuva", "surge", "confete-forma"] as const;
export type Efeito = (typeof EFEITOS)[number];

export const EVENTOS = ["enviaria", "nao_enviaria", "assunto", "ideia", "reescreveu", "alimentou"] as const;
export type EventoDoTema = (typeof EVENTOS)[number];

const cor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "cor em hex de 6 dígitos, como #6b3fa0");
const texto = (max: number) => z.string().trim().min(1, "texto vazio").max(max, `até ${max} caracteres`);
/** Nome de arte: o arquivo `arte/<nome>.svg` do tema (ou uma arte neutra embutida). */
export const NOME_DE_ARTE_RE = /^[a-z0-9-]{1,40}$/;
const nomeDeArte = z.string().regex(NOME_DE_ARTE_RE, "nome de arte: letras minúsculas, números e hífen");
const idSimples = z.string().regex(/^[a-z0-9-]{1,40}$/, "id: letras minúsculas, números e hífen");
const frequencia = z.number().min(80).max(2400);

export const reacaoSchema = z.object({
  efeito: z.enum(EFEITOS),
  /** A arte principal (o alvo, no voo). */
  arte: nomeDeArte.optional(),
  /** Só no voo: o que voa até a arte. */
  objeto: nomeDeArte.optional(),
  /** Carimbo, varredura e surge: um texto curto junto do desenho. */
  texto: texto(48).optional(),
  /** Confete-forma: quantas cópias da arte. */
  copias: z.number().int().min(2).max(12).optional(),
  /** Surge: notinhas subindo junto. */
  notas: z.boolean().optional(),
  /** Duração do movimento (a regra da casa: de 0,6 a 1,5 s). */
  duracaoMs: z.number().int().min(600).max(1500).optional(),
  /** Falas do MORK, em rodízio (a primeira só na primeira vez). */
  falas: z.array(texto(180)).max(12).default([]),
  /** Figurinha que a ação dá (id de `figurinhas`). */
  figurinha: idSimples.optional(),
  /** Som opcional (só toca com o som ligado): notas em Hz. */
  som: z.array(frequencia).max(8).optional(),
});
export type ReacaoDoTema = z.infer<typeof reacaoSchema>;

/** Os dois vereditos, como eventos da avaliação. */
export const VEREDITOS = ["enviaria", "nao_enviaria"] as const;
/** Como uma charada pode ter terminado (para as cenas do roteiro). */
export const RESULTADOS_DA_CHARADA = ["certa", "errada", "pulada"] as const;

/**
 * QUANDO uma cena do roteiro acontece: um objeto com exatamente UM gatilho
 * (objetos estritos: dois gatilhos juntos não casam com nenhuma forma).
 */
export const quandoSchema = z.union(
  [
    /** Ao chegar a N cartas avaliadas, no "Próxima". */
    z.strictObject({ cartas: z.number().int().min(1).max(500) }),
    /** Na N-ésima vez que o evento acontece na temporada (padrão: a primeira). */
    z.strictObject({ evento: z.enum(EVENTOS), vez: z.number().int().min(1).max(500).optional() }),
    /** O mesmo veredito em N cartas seguidas. */
    z.strictObject({ seguidas: z.number().int().min(2).max(100), veredito: z.enum(VEREDITOS) }),
    /** Depois de fechar aquela charada (com aquele resultado, ou com qualquer um). */
    z.strictObject({ charada: idSimples, resultado: z.enum(RESULTADOS_DA_CHARADA).optional() }),
    /** Ao abrir a página com o lote começado e não terminado (no máximo uma vez por dia). */
    z.strictObject({ volta: z.literal(true) }),
    /** Quando todas as cartas têm nota. */
    z.strictObject({ fim: z.literal(true) }),
  ],
  { error: "quando: exatamente um gatilho (cartas, evento, seguidas, charada, volta ou fim), sem campo a mais" },
);
export type QuandoDaCena = z.infer<typeof quandoSchema>;

/**
 * QUANDO uma construção do mundo fica pronta (ou um morador chega ou vai
 * embora): os gatilhos de estado do roteiro, mais a figurinha e a abertura.
 * Também exatamente UM gatilho por objeto.
 */
export const quandoDoMundoSchema = z.union(
  [
    z.strictObject({ cartas: z.number().int().min(1).max(500) }),
    z.strictObject({ evento: z.enum(EVENTOS), vez: z.number().int().min(1).max(500).optional() }),
    z.strictObject({ charada: idSimples, resultado: z.enum(RESULTADOS_DA_CHARADA).optional() }),
    /** Ao ganhar a figurinha (id de `figurinhas`). */
    z.strictObject({ figurinha: idSimples }),
    /** Ao começar a temporada. */
    z.strictObject({ abertura: z.literal(true) }),
    z.strictObject({ fim: z.literal(true) }),
  ],
  { error: "quando: exatamente um gatilho (cartas, evento, charada, figurinha, abertura ou fim), sem campo a mais" },
);
export type QuandoDoMundo = z.infer<typeof quandoDoMundoSchema>;

/* ─── 3D low poly: modelos feitos de primitivas ───────────────────────────── */

/** Um ponto ou uma medida em 3D: [x, y, z], com y para cima. Unidade livre (pense em metros). */
const vetor3 = z.tuple([z.number().min(-500).max(500), z.number().min(-500).max(500), z.number().min(-500).max(500)]);
const medida3 = z.tuple([z.number().min(0).max(200), z.number().min(0).max(200), z.number().min(0).max(200)]);
const fracao = z.number().min(0).max(1);

export const FORMAS_3D = ["caixa", "cilindro", "cone", "esfera", "piramide", "prisma", "toro", "plano"] as const;
export type Forma3D = (typeof FORMAS_3D)[number];
export const ANIMACOES_DA_PECA = ["girar", "flutuar", "pulsar", "balancar"] as const;

/** O que cada forma precisa ter (o resto é ignorado). */
const CAMPOS_DA_FORMA: Record<Forma3D, ReadonlyArray<"tamanho" | "raio" | "altura" | "tubo">> = {
  caixa: ["tamanho"],
  plano: ["tamanho"],
  prisma: ["tamanho"],
  cilindro: ["raio", "altura"],
  cone: ["raio", "altura"],
  piramide: ["raio", "altura"],
  esfera: ["raio"],
  toro: ["raio", "tubo"],
};

export const pecaSchema = z
  .object({
    forma: z.enum(FORMAS_3D),
    /** Caixa, plano e prisma: [largura x, altura y, profundidade z] (o plano ignora y). */
    tamanho: medida3.optional(),
    /** Cilindro, cone, pirâmide, esfera e toro. */
    raio: z.number().positive().max(100).optional(),
    /** Cilindro: raio do topo (padrão: o mesmo da base). */
    raioTopo: z.number().min(0).max(100).optional(),
    /** Cilindro, cone e pirâmide. */
    altura: z.number().positive().max(200).optional(),
    /** Lados do cilindro, do cone e da pirâmide (pirâmide: 3 a 12, padrão 4); na esfera e no toro, o detalhe. */
    lados: z.number().int().min(3).max(24).optional(),
    /** Toro: raio do tubo. */
    tubo: z.number().positive().max(50).optional(),
    /** Prisma: fração da altura que é parede reta antes das duas águas (padrão 0 = só o telhado). */
    parede: z.number().min(0).max(0.95).optional(),
    /** O CENTRO da peça, a partir da origem do modelo (centro da base, no chão). */
    pos: vetor3.default([0, 0, 0]),
    /** Graus, na ordem X, Y, Z. */
    rot: vetor3.optional(),
    cor: cor,
    /** Brilho próprio: janela acesa, lampião (aparece de verdade à noite). */
    emissivo: cor.optional(),
    opacidade: z.number().min(0.05).max(1).optional(),
    /** Movimento leve e contínuo da peça. */
    anima: z
      .object({
        tipo: z.enum(ANIMACOES_DA_PECA),
        eixo: z.enum(["x", "y", "z"]).default("y"),
        /** flutuar: distância; pulsar: fração do tamanho; balancar: radianos. */
        amplitude: z.number().min(0).max(10).default(0.2),
        periodoMs: z.number().int().min(200).max(60_000).default(2400),
      })
      .optional(),
  })
  .superRefine((peca, ctx) => {
    for (const campo of CAMPOS_DA_FORMA[peca.forma]) {
      if (peca[campo] === undefined) {
        ctx.addIssue({ code: "custom", path: [campo], message: `a forma "${peca.forma}" precisa de "${campo}"` });
      }
    }
    if (peca.forma === "piramide" && peca.lados !== undefined && peca.lados > 12) {
      ctx.addIssue({ code: "custom", path: ["lados"], message: "pirâmide: de 3 a 12 lados" });
    }
  });
export type PecaDoModelo = z.infer<typeof pecaSchema>;

export const modeloSchema = z.object({
  /** Multiplica o modelo inteiro (padrão 1). */
  escala: z.number().min(0.05).max(20).optional(),
  pecas: z.array(pecaSchema).min(1).max(48),
});
export type ModeloDoTema = z.infer<typeof modeloSchema>;

export const CAMADAS_DO_MUNDO = ["fundo", "meio", "frente"] as const;
export const TIPOS_DE_MORADOR = ["anda", "voa", "parado"] as const;

export const construcaoSchema = z.object({
  id: idSimples,
  nome: texto(40),
  /** SVG do tema, ancorado embaixo (o pé do desenho fica no chão). */
  arte: nomeDeArte,
  /** Altura relativa, de 1 a 4. */
  tamanho: z.number().int().min(1).max(4).default(2),
  /** "frente" passa na frente dos moradores; "fundo" fica atrás e um pouco menor. */
  camada: z.enum(CAMADAS_DO_MUNDO).default("meio"),
  quando: quandoDoMundoSchema,
  /** Só existe se esta for a casa escolhida (id de `casas`). */
  casa: idSimples.optional(),
  /** 3D: id de `modelos`. Sem ele, a construção aparece no diorama como um totem com a arte 2D. */
  modelo: idSimples.optional(),
  /** 3D: onde ela fica, [x, z] a partir do centro da praça. Sem ele, o motor distribui. */
  lote: z.tuple([z.number().min(-200).max(200), z.number().min(-200).max(200)]).optional(),
  /** O que o MORK diz quando ela fica pronta (só se ele estiver livre). */
  fala: texto(160).optional(),
});
export type ConstrucaoDoTema = z.infer<typeof construcaoSchema>;

export const moradorSchema = z.object({
  id: idSimples,
  /** Aceita {bicho1}, {bicho2}, {bicho3} e {nome}. */
  nome: texto(30),
  arte: nomeDeArte,
  /** Por alguns segundos depois de carinho, comida ou festa. */
  arteFeliz: nomeDeArte.optional(),
  tipo: z.enum(TIPOS_DE_MORADOR).default("anda"),
  /** Quando chega ao mundo (ausente = desde o começo). */
  quando: quandoDoMundoSchema.optional(),
  /** Quando vai embora (para trocar um morador por outro). */
  ate: quandoDoMundoSchema.optional(),
  /** Tem as barras de fome e carinho e aceita carinho. */
  necessidades: z.boolean().optional(),
  /** Índice em `bichinhos.artes`: liga o morador ao bichinho (nome de batismo e a porção servida). */
  bichinho: z.number().int().min(0).max(2).optional(),
  /** Balõezinhos de pensamento, de vez em quando. */
  falas: z.array(texto(60)).max(6).optional(),
  /** 3D: id de `modelos`. Sem ele, o morador aparece no diorama como um totem com a arte 2D. */
  modelo: idSimples.optional(),
});
export type MoradorDoTema = z.infer<typeof moradorSchema>;

/** O ritual da escolha da casa, antes dos botões de sempre (abertura). */
export const seletorSchema = z.object({
  /** O objeto que escolhe: pousa no mascote e se mexe enquanto pensa. */
  arte: nomeDeArte,
  /** Fala antes das perguntas. */
  convite: texto(140),
  perguntas: z
    .array(
      z.object({
        pergunta: texto(140),
        opcoes: z
          .array(z.object({ texto: texto(80), casa: idSimples }))
          .min(2)
          .max(6),
      }),
    )
    .min(1)
    .max(4),
  /** Falas enquanto pensa, uma por vez. */
  pensando: z.array(texto(80)).min(1).max(6),
  /** O anúncio. Marcador: {casa}. */
  veredito: texto(80),
  /** Fica com a casa anunciada. */
  aceitar: texto(30),
  /** Abre os botões de sempre, para escolher à mão. */
  outra: texto(30),
  /** Quem ganha em empate (padrão: a primeira casa do tema entre as empatadas). */
  desempate: idSimples.optional(),
  /** Sempre visível: vai direto aos botões. */
  pular: texto(30),
});
export type SeletorDoTema = z.infer<typeof seletorSchema>;

/* ─── Cinema: cutscenes em 3D ─────────────────────────────────────────────── */

/** Os gatilhos do mundo, mais `{ casa: true }`: logo depois de a casa ser confirmada. */
export const quandoDoCinemaSchema = z.union(
  [
    z.strictObject({ cartas: z.number().int().min(1).max(500) }),
    z.strictObject({ evento: z.enum(EVENTOS), vez: z.number().int().min(1).max(500).optional() }),
    z.strictObject({ charada: idSimples, resultado: z.enum(RESULTADOS_DA_CHARADA).optional() }),
    z.strictObject({ figurinha: idSimples }),
    z.strictObject({ abertura: z.literal(true) }),
    z.strictObject({ fim: z.literal(true) }),
    z.strictObject({ casa: z.literal(true) }),
  ],
  {
    error:
      "quando: exatamente um gatilho (cartas, evento, charada, figurinha, abertura, fim ou casa), sem campo a mais",
  },
);
export type QuandoDoCinema = z.infer<typeof quandoDoCinemaSchema>;

/** Um quadro-chave da câmera: posição e alvo livres, órbita em torno de um alvo, ou a vila inteira. */
export const quadroDaCameraSchema = z.union(
  [
    z.strictObject({ t: fracao, pos: vetor3, olha: vetor3 }),
    z.strictObject({
      t: fracao,
      /** Id de construção, morador ou elenco. Se não existir na hora, vale `geral`. */
      alvo: idSimples,
      distancia: z.number().min(0.5).max(300).optional(),
      altura: z.number().min(-50).max(200).optional(),
      /** Graus em volta do alvo: 0 = de frente (+z), 90 = pela direita (+x). */
      angulo: z.number().min(-1440).max(1440).optional(),
    }),
    z.strictObject({ t: fracao, geral: z.literal(true) }),
  ],
  { error: "quadro da câmera: use { t, pos, olha }, { t, alvo, distancia, altura, angulo } ou { t, geral: true }" },
);
export type QuadroDaCamera = z.infer<typeof quadroDaCameraSchema>;

export const ACOES_DO_CINEMA = [
  "mover",
  "girar",
  "escalar",
  "surgir",
  "sumir",
  "pular",
  "flutuar",
  "cair",
  "construir",
] as const;
export const EFEITOS_DO_CINEMA = ["confete", "fogos", "estrelas", "coracoes", "folhas", "brilho", "poeira"] as const;
export const SUAVIZACOES = ["entra", "sai", "ambos", "linear"] as const;
export const CEUS_DO_CINEMA = ["dia", "tarde", "noite", "agora"] as const;
export const TRILHAS_DO_CINEMA = ["calma", "tensa", "festa"] as const;

const janela = <T extends { de: number; ate: number }>(v: T, ctx: z.RefinementCtx) => {
  if (v.ate < v.de) ctx.addIssue({ code: "custom", path: ["ate"], message: "`ate` não pode vir antes de `de`" });
};

export const cenaDoCinemaSchema = z.object({
  id: idSimples,
  quando: quandoDoCinemaSchema,
  /** Só para quem escolheu esta casa (id de `casas`). */
  casa: idSimples.optional(),
  /** Cartão de título, no começo. */
  titulo: texto(60).optional(),
  subtitulo: texto(90).optional(),
  duracaoMs: z.number().int().min(3000).max(24_000).default(9000),
  /** "agora" = pela hora real do navegador. */
  ceu: z.enum(CEUS_DO_CINEMA).default("agora"),
  /** "mundo" = a vila com o que ela JÁ construiu naquele momento; "vazio" = só o chão e o elenco. */
  cenario: z.enum(["mundo", "vazio"]).default("mundo"),
  /** O balanço de "câmera na mão": 0 = trilho firme, 1 = bem solta. */
  mao: fracao.default(0.2),
  /** Dica de ritmo visual (sem áudio): muda a pressa das partículas e do balanço da câmera. */
  trilha: z.enum(TRILHAS_DO_CINEMA).optional(),
  /** Objetos extras da cena. */
  elenco: z
    .array(
      z.object({
        id: idSimples,
        modelo: idSimples,
        pos: vetor3.default([0, 0, 0]),
        rot: vetor3.optional(),
        escala: z.number().min(0.05).max(20).optional(),
        /** `false`: começa escondido (até um "surgir" ou "cair"). */
        visivel: z.boolean().default(true),
      }),
    )
    .max(24)
    .default([])
    .refine((l) => new Set(l.map((e) => e.id)).size === l.length, "ids repetidos"),
  camera: z
    .array(quadroDaCameraSchema)
    .min(2)
    .max(12)
    .refine(
      (q) => q.every((k, i) => i === 0 || k.t >= (q[i - 1]?.t ?? 0)),
      "os quadros precisam estar em ordem de `t`",
    ),
  acoes: z
    .array(
      z
        .object({
          /** Id de elenco, construção ou morador. */
          quem: idSimples,
          de: fracao,
          ate: fracao,
          tipo: z.enum(ACOES_DO_CINEMA),
          /** mover: para onde (posição no mundo). girar: giro em graus [x, y, z]. */
          para: vetor3.optional(),
          /** escalar: escala final; girar: graus em y; pular, flutuar e cair: altura. */
          valor: z.number().min(-1440).max(1440).optional(),
          suave: z.enum(SUAVIZACOES).default("ambos"),
        })
        .superRefine(janela),
    )
    .max(32)
    .default([]),
  efeitos: z
    .array(
      z
        .object({
          tipo: z.enum(EFEITOS_DO_CINEMA),
          de: fracao,
          ate: fracao,
          /** Onde: id de elenco, construção ou morador, ou um ponto [x, y, z]. Ausente: o centro da praça. */
          em: z.union([idSimples, vetor3]).optional(),
          cor: cor.optional(),
        })
        .superRefine(janela),
    )
    .max(8)
    .default([]),
  /** Marcadores do roteiro: {nome}, {casa}, {n}, {total}, {kg}, {bichos}, {construcoes}, {mundo}... */
  legendas: z
    .array(z.object({ de: fracao, ate: fracao, quem: texto(30).optional(), texto: texto(160) }).superRefine(janela))
    .max(8)
    .default([]),
});
export type CenaDoCinema = z.infer<typeof cenaDoCinemaSchema>;

export const cenaSchema = z.object({
  id: idSimples,
  quando: quandoSchema,
  /** A cena só vale se esta for a casa escolhida (id de `casas`). */
  casa: idSimples.optional(),
  /** Rótulo curto acima da fala; agrupa as cenas no diário. */
  capitulo: texto(40).optional(),
  fala: texto(240),
  arte: nomeDeArte.optional(),
  /** Padrão "surge" quando a cena é a própria reação; numa cena de evento, o da reação do evento. */
  efeito: z.enum(EFEITOS).optional(),
});
export type CenaDoTema = z.infer<typeof cenaSchema>;

export const figurinhaSchema = z.object({
  id: idSimples,
  nome: texto(40),
  como: texto(80),
  arte: nomeDeArte,
  rara: z.boolean().optional(),
});
export type FigurinhaDoTema = z.infer<typeof figurinhaSchema>;

export const marcoSchema = z.object({
  /** Quantas cartas avaliadas disparam o marco. */
  cartas: z.number().int().min(1).max(500),
  titulo: texto(120),
  reacao: reacaoSchema,
  /** Depois do marco, o MORK passa a usar esta arte como acessório (no balão e no final). */
  acessorio: nomeDeArte.optional(),
});
export type MarcoDoTema = z.infer<typeof marcoSchema>;

export const casaSchema = z.object({
  id: idSimples,
  nome: texto(40),
  lema: texto(90),
  acento: cor,
  suave: cor,
});
export type CasaDoTema = z.infer<typeof casaSchema>;

/** Chaves das falas com piscadela do jogo por pares (calibragem-jogo.ts `falaDoMork`). */
export const CHAVES_DE_PISCADELA = [
  "inicio",
  "lote-ja-impresso",
  "fechou",
  "nenhuma",
  "venceu-sempre",
  "boa",
  "ruim",
  "comentou",
  "etapa",
  "combo",
  "combo-grande",
] as const;

const temporada1Schema = z
  .object({
    /** Boas-vindas do modo por pares. Marcador: {nome}. */
    boasVindas: z.object({ titulo: texto(80), texto: texto(600), botao: texto(40).optional() }).optional(),
    /** Nomes alternativos dos carimbos do jogo por pares (id do carimbo -> nome). */
    carimbos: z.record(z.string().regex(/^[a-z-]{1,40}$/), texto(40)).optional(),
    /**
     * Falas com piscadela (uma a cada três, no máximo; algumas valem sempre).
     * Marcadores: {nome}, {total}, {n}, {trecho}, {faltam}, {etapa}, {venceu}, {licao}.
     */
    falas: z.partialRecord(z.enum(CHAVES_DE_PISCADELA), z.array(texto(200)).min(1).max(8)).optional(),
    /** Colofão do fim do lote por pares. Marcador: {nome}. */
    colofao: z.object({ eyebrow: texto(40), titulo: texto(80) }).optional(),
    /** Bilhete no fim do colofão. Marcador: {nome}. */
    bilhete: z.object({ texto: texto(500), assinatura: texto(60), destaque: texto(30).optional() }).optional(),
    /** Recado do fim do lote por pares, uma linha por vez. */
    recado: z.array(texto(200)).min(1).max(12).optional(),
    /** Desenha o coração de pixel depois do recado. */
    coracaoNoFim: z.boolean().optional(),
    /** O MORK de pixel usa o laço no jogo por pares. */
    laco: z.boolean().optional(),
  })
  .optional();

export const temaSchema = z
  .object({
    versao: z.literal(1),
    /** Nome curto da temporada ("Temporada 2"). */
    nome: texto(40),
    paleta: z.object({ acento: cor, suave: cor }),
    casas: z.array(casaSchema).max(6).optional(),
    abertura: z.object({
      envelope: texto(60),
      /** Uma ou duas letras no selo de cera. */
      selo: z.string().trim().min(1).max(2),
      botaoSelo: texto(30),
      eyebrow: texto(50),
      titulo: texto(140),
      texto: texto(700),
      legendaCasas: texto(40).optional(),
      botao: texto(40),
      rodape: texto(140),
      /** Opcional: a casa escolhida por um ritual animado (precisa de `casas`). */
      seletor: seletorSchema.optional(),
    }),
    eventos: z.object({
      enviaria: reacaoSchema,
      nao_enviaria: reacaoSchema,
      assunto: reacaoSchema,
      ideia: reacaoSchema,
      reescreveu: reacaoSchema,
      alimentou: reacaoSchema.optional(),
    }),
    figurinhas: z.array(figurinhaSchema).max(30),
    marcos: z.array(marcoSchema).max(12).default([]),
    pausa: z
      .object({
        titulo: texto(60),
        texto: texto(200),
        aceitar: texto(30),
        recusar: texto(30),
        arte: nomeDeArte.optional(),
        reacao: reacaoSchema.optional(),
      })
      .optional(),
    bichinhos: z
      .object({
        artes: z
          .array(z.object({ arte: nomeDeArte, feliz: nomeDeArte.optional() }))
          .min(1)
          .max(3),
        botao: texto(24),
        porcao: z.object({ singular: texto(20), plural: texto(20) }),
        /** Figurinha ganha na N-ésima porção servida. */
        figurinhas: z
          .array(z.object({ servidas: z.number().int().min(1).max(99), figurinha: idSimples }))
          .max(6)
          .default([]),
        adotados: texto(80),
        rotuloAdotados: texto(24),
        /**
         * Fase 3. Batizar os bichinhos na primeira interação: um campo por arte,
         * com sugestões. Os nomes entram nas falas ({bicho1}, {bicho2}, {bichos})
         * e no certificado de adoção da tela final.
         */
        nomes: z
          .object({
            titulo: texto(60),
            texto: texto(160),
            botao: texto(24),
            depois: texto(24),
            /** Como chamar cada um enquanto não tem nome (na ordem das artes). */
            padrao: z.array(texto(30)).min(1).max(3),
            /** Rótulo do campo de cada um (na ordem das artes). */
            rotulos: z.array(texto(30)).min(1).max(3),
            sugestoes: z
              .array(z.array(texto(20)).max(6))
              .max(3)
              .default([]),
            certificado: z.object({
              titulo: texto(60),
              /** Marcadores: {nome}, {bichos}, {kg}, {ong}, {data}. */
              texto: texto(320),
              semOng: texto(60),
              assinatura: texto(80),
              botao: texto(40),
            }),
          })
          .optional(),
      })
      .optional(),
    doacao: z
      .object({
        kgPorAvaliacao: z.number().min(0).max(10),
        kgPorReescrita: z.number().min(0).max(10),
        rotuloContador: texto(40),
        comoFunciona: texto(400),
        fraseFinal: texto(200),
        campoOng: z.object({ rotulo: texto(30), placeholder: texto(60) }),
      })
      .optional(),
    /**
     * Fase 2. MAPA das cartas (efeito `mapa`): o lote como um pergaminho que se
     * desenha, pegadas até a carta atual. Frases de abrir e fechar do tema.
     */
    mapa: z
      .object({
        rotuloBotao: texto(24),
        titulo: texto(60),
        abrir: texto(120),
        fechar: texto(120),
        /** Rótulo do botão de rever uma carta já avaliada. */
        rever: texto(30).default("Rever esta carta"),
      })
      .optional(),
    /**
     * Fase 2. QUADRO de investigação (efeito `quadro`): uma ficha por carta
     * avaliada, pistas ligadas por fio, carimbo final. Marcadores do episódio:
     * {n} (ordem), {empresa}, {assunto}.
     */
    quadro: z
      .object({
        rotuloBotao: texto(24),
        titulo: texto(60),
        episodio: texto(80),
        pistas: z.object({ gatilho: texto(24), ideia: texto(24), assunto: texto(24) }),
        carimboFinal: texto(30),
        vazio: texto(140),
      })
      .optional(),
    /**
     * Fase 2. SELO desenhado (efeito `traco-livre`): depois de salvar uma
     * reescrita, um traço livre sela a edição e vira página do álbum de selos.
     */
    selo: z
      .object({
        titulo: texto(60),
        instrucao: texto(160),
        selar: texto(30),
        selarSemDesenhar: texto(40),
        pular: texto(30),
        nomeDoAlbum: texto(30),
        /** Arte usada quando ela sela sem desenhar. */
        arte: nomeDeArte.optional(),
        falas: z.array(texto(180)).max(8).default([]),
      })
      .optional(),
    /**
     * Fase 2. PARAQUEDAS (efeito `paraquedas`): nos momentos fortes, um presente
     * desce devagar e ela abre com um toque. O kg mostrado é o que JÁ conta pela
     * regra da doação, nunca bônus inventado.
     */
    paraquedas: z
      .object({
        rotulo: texto(40),
        abrir: texto(24),
        /** Bilhete da abertura da temporada (o primeiro paraquedas). */
        abertura: texto(160).optional(),
        /** Bilhetes do MORK, em rodízio. Marcadores: {nome}, {n}. */
        bilhetes: z.array(texto(180)).min(1).max(12),
        /** Bilhete do fim do lote. */
        fim: texto(180).optional(),
        /** Figurinha extra que o paraquedas pode trazer (id de `figurinhas`). */
        figurinha: idSimples.optional(),
        /** Texto do presente de kg, quando a origem é uma reescrita. Marcador: {kg}. */
        kg: texto(140).optional(),
        quando: z
          .object({ marco: z.boolean(), rara: z.boolean(), fim: z.boolean(), abertura: z.boolean() })
          .default({ marco: true, rara: true, fim: true, abertura: true }),
      })
      .optional(),
    /**
     * Fase 3. BASTÃO DE LUZ (efeito `bastao-de-luz`): nos marcos ela balança um
     * bastão e um mar de luzes acende; no fim, o mar completo com `fraseFinal`.
     * Estrelas colecionáveis: uma a cada `aCada` cartas, até `total`.
     */
    bastao: z
      .object({
        titulo: texto(60),
        instrucao: texto(140),
        pronto: texto(24),
        cor: cor,
        fraseFinal: texto(120),
        balancos: z.number().int().min(2).max(20).default(6),
        estrelas: z
          .object({ total: z.number().int().min(1).max(12), aCada: z.number().int().min(1).max(10), nome: texto(30) })
          .optional(),
      })
      .optional(),
    /**
     * Fase 3. CLOSET do MORK (efeito `closet`): cada item destrava com uma
     * figurinha; o escolhido aparece no MORK dos balões e da tela final.
     * `chibi`: o MORK pequeno com linhas de velocidade, e a `interjeicao` na reescrita.
     */
    closet: z
      .object({
        rotuloBotao: texto(24),
        titulo: texto(60),
        interjeicao: texto(20).optional(),
        itens: z
          .array(
            z.object({
              id: idSimples,
              nome: texto(30),
              figurinha: idSimples,
              arte: nomeDeArte.optional(),
              posicao: z.enum(["canto", "topo"]).default("canto"),
              chibi: z.boolean().default(false),
            }),
          )
          .min(1)
          .max(8),
      })
      .optional(),
    /**
     * Fase 3. CANTEIRO (efeito `canteiro`): cada carta avaliada planta uma muda
     * em pixel art; reescrita vira planta dourada; colheita no fim. Calendário de
     * estações com a `atual` destacada.
     */
    canteiro: z
      .object({
        titulo: texto(40),
        colheita: texto(140),
        estacoes: z
          .array(z.object({ nome: texto(20), texto: texto(60) }))
          .min(2)
          .max(6),
        atual: z.number().int().min(0).max(5).default(0),
      })
      .optional(),
    /**
     * Fase 3. CANECA (efeito `caneca`): enche a cada `aCada` cartas. A conquista
     * exige as figurinhas listadas e `canecasCheias` canecas; dá a `figurinha`.
     */
    caneca: z
      .object({
        rotulo: texto(30),
        aCada: z.number().int().min(1).max(10).default(4),
        conquista: z
          .object({
            titulo: texto(60),
            figurinha: idSimples,
            exige: z.object({
              figurinhas: z.array(idSimples).max(4).default([]),
              canecasCheias: z.number().int().min(0).max(10).default(1),
            }),
            /** Rótulo de cada exigência, para a lista de "falta". */
            itens: z.array(texto(40)).max(5).default([]),
          })
          .optional(),
      })
      .optional(),
    /**
     * Fase 3. CANETA VERMELHA (efeito `caneta-vermelha`): no editor, o modo
     * editora risca o que ela cortou do original (só visual). Palavras salvas
     * somam na temporada; passar do `limiar` dá a figurinha do selo.
     */
    caneta: z
      .object({
        rotulo: texto(30),
        contador: texto(30),
        limiar: z.number().int().min(1).max(2000).default(30),
        selo: z.object({ titulo: texto(60), figurinha: idSimples }),
      })
      .optional(),
    /**
     * CHARADAS (temporada/charadas.ts): uma pergunta rápida de múltipla escolha
     * em pontos do lote. Decoração: nunca bloqueia (pular está sempre à mão) e
     * não toca na calibragem. Textos aceitam {nome} e {casa}.
     */
    charadas: z
      .object({
        /** Título da janela. */
        rotulo: texto(60),
        /** Uma linha antes da pergunta. */
        convite: texto(160).optional(),
        /** Botão de confirmar (padrão "Responder"). */
        responder: texto(24).optional(),
        /** Botão de pular (padrão "Agora não"). */
        pular: texto(24).optional(),
        /** Botão que fecha depois da resposta (padrão "Continuar"). */
        continuar: texto(24).optional(),
        /** Fala quando acerta e quando erra (a certa é mostrada). */
        acertou: texto(140),
        errou: texto(140),
        /** Desenho no topo da janela. */
        arte: nomeDeArte.optional(),
        /** Figurinha do PRIMEIRO acerto (id de `figurinhas`). */
        figurinha: idSimples.optional(),
        /** Figurinha de quando TODAS foram respondidas certo. */
        figurinhaTodas: idSimples.optional(),
        itens: z
          .array(
            z
              .object({
                id: idSimples,
                /** Quantas cartas avaliadas trazem esta charada (no "Próxima"). */
                depoisDe: z.number().int().min(1).max(500),
                pergunta: texto(220),
                opcoes: z.array(texto(90)).min(2).max(4),
                /** Índice da opção certa. */
                certa: z.number().int().min(0),
                /** Mostrado depois da resposta. */
                comentario: texto(220).optional(),
              })
              .refine((c) => c.certa < c.opcoes.length, {
                path: ["certa"],
                message: "fora do intervalo: é o índice da opção certa, a partir de 0",
              }),
          )
          .min(1)
          .max(12)
          .refine((itens) => new Set(itens.map((c) => c.id)).size === itens.length, "ids repetidos"),
      })
      .optional(),
    /**
     * JORNAL (temporada/jornal.ts): a primeira página do fim do lote, um jornal
     * de mentira com os números reais da calibragem; abre numa janela e imprime
     * sozinho. Todos os textos aceitam {nome}, {casa}, {data}, {total},
     * {avaliadas}, {enviaria}, {naoEnviaria}, {reescritas}, {kg}, {figurinhas},
     * {bichos} e {ong}.
     */
    jornal: z
      .object({
        rotuloBotao: texto(40),
        /** O nome do jornal, no cabeçalho. */
        nome: texto(40),
        /** Linha sob o nome. */
        lema: texto(90).optional(),
        /** Linha de data e edição. */
        edicao: texto(80),
        manchete: texto(140),
        linhaFina: texto(240).optional(),
        materias: z
          .array(z.object({ chapeu: texto(30), titulo: texto(110), texto: texto(480) }))
          .min(1)
          .max(6),
        /** Coluna de notas curtas. */
        notas: z.array(texto(160)).max(8).optional(),
        /** Título da coluna de notas (padrão "Notas"). */
        rotuloNotas: texto(30).optional(),
        /** A faixa com os números do lote sob a linha de edição (padrão: aparece). */
        placar: z.boolean().optional(),
        /** Rodapé. */
        expediente: texto(120).optional(),
        /** Padrão "Imprimir ou salvar em PDF". */
        botaoImprimir: texto(40).optional(),
      })
      .optional(),
    /**
     * MUNDO (temporada/mundo.ts): um mini mundo simulado que cresce com o
     * trabalho. Cada construção fica pronta quando o `quando` dela acontece; os
     * moradores andam sozinhos e, com `necessidades`, têm fome e carinho (sem
     * castigo). Fica sempre à vista numa faixa, abre numa janela grande e
     * comemora no fim do lote. Decoração: não toca na calibragem.
     */
    mundo: z
      .object({
        /** Nome do mundo, na faixa e na janela. */
        nome: texto(40),
        /** Abre a janela grande (padrão "Ver o mundo"). */
        rotuloBotao: texto(24).optional(),
        /** Texto antes da primeira construção. */
        vazio: texto(140).optional(),
        /** O céu segue a hora real do navegador. */
        ceu: z.object({ dia: cor, tarde: cor, noite: cor }).optional(),
        chao: cor.optional(),
        /** Na ordem em que ocupam o terreno. */
        construcoes: z
          .array(construcaoSchema)
          .min(1)
          .max(48)
          .refine((l) => new Set(l.map((c) => c.id)).size === l.length, "ids repetidos"),
        moradores: z
          .array(moradorSchema)
          .max(10)
          .default([])
          .refine((l) => new Set(l.map((m) => m.id)).size === l.length, "ids repetidos"),
        /** Sem o bloco, ninguém tem barra. */
        necessidades: z
          .object({
            /** Rótulos das duas barras. */
            fome: texto(20),
            carinho: texto(20),
            /** Frases quando ela faz carinho. Marcador: {morador}. */
            carinhoFeito: z.array(texto(60)).max(6).default([]),
            /** Frase discreta quando a fome de alguém está baixa. Marcador: {morador}. */
            comFome: texto(80).optional(),
          })
          .optional(),
        /** O losango flutuante sobre o morador selecionado (e sobre o mascote), na cor do humor. */
        marcador: z.boolean().optional(),
        /** 3D: a forma da vila no diorama. "praca": em volta de uma praça; "rua": dos dois lados de uma rua. */
        terreno: z
          .object({
            forma: z.enum(["praca", "rua"]).default("praca"),
            /** Raio da praça e do chão em volta, em unidades. */
            raio: z.number().min(4).max(60).default(12),
          })
          .optional(),
        /**
         * 3D: enfeites espalhados pela ilha (árvore, arbusto, flor, banco, pedra), sempre no mesmo lugar e
         * nunca em cima de lote ou de caminho. "dentro": na beira da praça, do lado de dentro, de frente para o
         * meio (banco, poste); "fora": no gramado (árvore, arbusto, flor); "borda": na beirada da ilha. Sem o campo, só tufos e pedrinhas neutros.
         */
        decoracao: z
          .array(
            z.object({
              modelo: idSimples,
              quantidade: z.number().int().min(1).max(40).default(1),
              faixa: z.enum(["dentro", "borda", "fora"]).default("fora"),
            }),
          )
          .max(16)
          .optional(),
        /** Frase do fim do lote, quando o mundo inteiro comemora. */
        festa: texto(120).optional(),
      })
      .optional(),
    /**
     * MODELOS (temporada/modelos.ts): peças 3D low poly feitas de primitivas,
     * por id. Origem do modelo = centro da base, no chão (y = 0); y para cima;
     * a frente do modelo olha para +z. Usados pelo diorama do mundo e pelas
     * cutscenes. Sem o bloco (e sem `cinema`), nada de 3D é baixado.
     */
    modelos: z
      .record(idSimples, modeloSchema)
      .refine((m) => Object.keys(m).length <= 80, "até 80 modelos")
      .optional(),
    /**
     * CINEMA (temporada/cinema.ts): cutscenes, filmes curtos em 3D em tela
     * cheia, com barras, cartão de título, legendas e "pular" sempre visível.
     * Nunca bloqueiam nem alteram nota; pulada conta como vista.
     */
    cinema: z
      .object({
        /** Rótulo do botão de pular (padrão "Pular"). */
        pular: texto(24).optional(),
        /** Rótulo de "ver de novo" no diário (padrão "Ver de novo"). */
        rever: texto(24).optional(),
        cenas: z
          .array(cenaDoCinemaSchema)
          .min(1)
          .max(16)
          .refine((l) => new Set(l.map((c) => c.id)).size === l.length, "ids repetidos"),
      })
      .optional(),
    /**
     * ROTEIRO (temporada/roteiro.ts): cenas que contam uma história ao longo do
     * lote. Cada cena é uma fala do MORK que aparece uma vez, quando o `quando`
     * dela acontece, no mesmo lugar das reações; no máximo uma cena por ação. As
     * já vistas ficam no diário. Marcadores da fala: {nome}, {casa}, {n},
     * {total}, {kg}, {bichos}, {charadasCertas}, {charadasTotal}, {figurinhas}.
     */
    roteiro: z
      .object({
        /** Botão do cantinho que abre o diário (sem ele, o diário só aparece na tela final). */
        rotuloBotao: texto(24).optional(),
        /** Título do diário (janela) e da seção na tela final. */
        titulo: texto(60),
        /** Texto do diário ainda sem cena. */
        vazio: texto(140).optional(),
        cenas: z
          .array(cenaSchema)
          .min(1)
          .max(48)
          .refine((cenas) => new Set(cenas.map((c) => c.id)).size === cenas.length, "ids repetidos"),
      })
      .optional(),
    /**
     * O onboarding (temporada/onboarding.ts): boas-vindas, "você falou, a gente
     * mudou", falas do tour, carta de treino e atalhos. Tudo opcional; sem ele,
     * vale o tour neutro e o cartão de atalhos.
     */
    onboarding: onboardingSchema.optional(),
    final: z.object({
      eyebrow: texto(60),
      tituloFechou: texto(100),
      tituloAberto: texto(100),
      recadoTitulo: texto(60),
      recado: z.array(texto(240)).max(10),
    }),
    temporada1: temporada1Schema,
  })
  // Referências do roteiro a outros blocos: casa e charada citadas precisam existir.
  .superRefine((tema, ctx) => {
    const casas = new Set((tema.casas ?? []).map((c) => c.id));
    const charadas = new Set((tema.charadas?.itens ?? []).map((c) => c.id));
    const figurinhas = new Set(tema.figurinhas.map((f) => f.id));
    const erro = (path: Array<string | number>, message: string) => ctx.addIssue({ code: "custom", path, message });
    /** As referências de um `quando` do mundo: charada e figurinha citadas precisam existir. */
    const conferirQuando = (q: QuandoDoMundo | undefined, path: Array<string | number>) => {
      if (!q) return;
      if ("charada" in q && !charadas.has(q.charada)) {
        erro([...path, "charada"], `charada "${q.charada}" não existe em "charadas.itens"`);
      }
      if ("figurinha" in q && !figurinhas.has(q.figurinha)) {
        erro([...path, "figurinha"], `figurinha "${q.figurinha}" não existe em "figurinhas"`);
      }
    };
    (tema.mundo?.construcoes ?? []).forEach((c, i) => {
      if (c.casa && !casas.has(c.casa)) {
        erro(["mundo", "construcoes", i, "casa"], `casa "${c.casa}" não existe em "casas"`);
      }
      conferirQuando(c.quando, ["mundo", "construcoes", i, "quando"]);
    });
    const bichinhos = tema.bichinhos?.artes.length ?? 0;
    (tema.mundo?.moradores ?? []).forEach((m, i) => {
      conferirQuando(m.quando, ["mundo", "moradores", i, "quando"]);
      conferirQuando(m.ate, ["mundo", "moradores", i, "ate"]);
      if (m.bichinho !== undefined && m.bichinho >= bichinhos) {
        erro(["mundo", "moradores", i, "bichinho"], `não há bichinho ${m.bichinho} em "bichinhos.artes"`);
      }
    });
    // 3D: modelo citado precisa existir; no cinema, todo id citado precisa ser de alguém.
    const modelos = new Set(Object.keys(tema.modelos ?? {}));
    const semModelo = (id: string | undefined, path: Array<string | number>) => {
      if (id && !modelos.has(id)) erro(path, `modelo "${id}" não existe em "modelos"`);
    };
    (tema.mundo?.construcoes ?? []).forEach((c, i) => semModelo(c.modelo, ["mundo", "construcoes", i, "modelo"]));
    (tema.mundo?.moradores ?? []).forEach((m, i) => semModelo(m.modelo, ["mundo", "moradores", i, "modelo"]));
    (tema.mundo?.decoracao ?? []).forEach((d, i) => semModelo(d.modelo, ["mundo", "decoracao", i, "modelo"]));
    const construcoes = new Set((tema.mundo?.construcoes ?? []).map((c) => c.id));
    const moradores = new Set((tema.mundo?.moradores ?? []).map((m) => m.id));
    (tema.cinema?.cenas ?? []).forEach((cena, i) => {
      const base = ["cinema", "cenas", i];
      if (cena.casa && !casas.has(cena.casa)) erro([...base, "casa"], `casa "${cena.casa}" não existe em "casas"`);
      if ("casa" in cena.quando && casas.size === 0) {
        erro([...base, "quando", "casa"], 'o gatilho "casa" precisa de "casas" no tema');
      }
      if ("charada" in cena.quando && !charadas.has(cena.quando.charada)) {
        erro([...base, "quando", "charada"], `charada "${cena.quando.charada}" não existe em "charadas.itens"`);
      }
      if ("figurinha" in cena.quando && !figurinhas.has(cena.quando.figurinha)) {
        erro([...base, "quando", "figurinha"], `figurinha "${cena.quando.figurinha}" não existe em "figurinhas"`);
      }
      const elenco = new Set(cena.elenco.map((e) => e.id));
      const existe = (id: string) => elenco.has(id) || construcoes.has(id) || moradores.has(id);
      const ninguem = (id: string) => `"${id}" não é elenco desta cena, construção nem morador do mundo`;
      cena.elenco.forEach((e, j) => semModelo(e.modelo, [...base, "elenco", j, "modelo"]));
      cena.camera.forEach((q, j) => {
        if ("alvo" in q && !existe(q.alvo)) erro([...base, "camera", j, "alvo"], ninguem(q.alvo));
      });
      cena.acoes.forEach((a, j) => {
        if (!existe(a.quem)) erro([...base, "acoes", j, "quem"], ninguem(a.quem));
        else if (a.tipo === "construir" && !construcoes.has(a.quem)) {
          erro([...base, "acoes", j, "quem"], `"construir" só vale para construção do mundo ("${a.quem}" não é)`);
        }
      });
      cena.efeitos.forEach((e, j) => {
        if (typeof e.em === "string" && !existe(e.em)) erro([...base, "efeitos", j, "em"], ninguem(e.em));
      });
    });
    const seletor = tema.abertura.seletor;
    if (seletor) {
      if (casas.size === 0) erro(["abertura", "seletor"], 'o seletor precisa de "casas" no tema');
      seletor.perguntas.forEach((p, i) =>
        p.opcoes.forEach((o, j) => {
          if (casas.size > 0 && !casas.has(o.casa)) {
            erro(
              ["abertura", "seletor", "perguntas", i, "opcoes", j, "casa"],
              `casa "${o.casa}" não existe em "casas"`,
            );
          }
        }),
      );
      if (seletor.desempate && casas.size > 0 && !casas.has(seletor.desempate)) {
        erro(["abertura", "seletor", "desempate"], `casa "${seletor.desempate}" não existe em "casas"`);
      }
    }
    (tema.roteiro?.cenas ?? []).forEach((cena, i) => {
      if (cena.casa && !casas.has(cena.casa)) {
        ctx.addIssue({
          code: "custom",
          path: ["roteiro", "cenas", i, "casa"],
          message: `casa "${cena.casa}" não existe em "casas"`,
        });
      }
      if ("charada" in cena.quando && !charadas.has(cena.quando.charada)) {
        ctx.addIssue({
          code: "custom",
          path: ["roteiro", "cenas", i, "quando", "charada"],
          message: `charada "${cena.quando.charada}" não existe em "charadas.itens"`,
        });
      }
    });
  });

export type Tema = z.infer<typeof temaSchema>;
export type TemaDaTemporada1 = NonNullable<Tema["temporada1"]>;

/** O tema já pronto para a tela: dados validados + as artes (SVG sanitizado) por nome. */
export interface TemaCarregado {
  tema: Tema;
  /** Nome -> SVG. `estatica` é a mesma arte sem animação interna (movimento reduzido). */
  artes: Record<string, { svg: string; estatica: string }>;
  /** "local" quando veio de `.outbound/temporadas/<avaliador>/`; "neutro" quando não havia tema. */
  origem: "local" | "neutro";
}

/** Troca {chave} pelos valores; marcador sem valor fica como está. */
export function preencher(modelo: string, valores: Record<string, string | number | undefined>): string {
  return modelo.replace(/\{(\w+)\}/g, (inteiro, chave: string) => {
    const v = valores[chave];
    return v === undefined ? inteiro : String(v);
  });
}

/**
 * Como `preencher`, mas sem sobra: marcador desconhecido ou sem valor SOME, e o
 * que ficaria pendurado em volta dele é arrumado (espaço dobrado, parêntese
 * vazio, vírgula repetida, separador na ponta). Texto sem marcador vazio fica exatamente como o
 * tema escreveu. Nunca deixa "{chave}" cru na tela.
 */
export function preencherSemSobra(
  modelo: string,
  valores: Readonly<Record<string, string | number | undefined>>,
): string {
  let sumiu = false;
  const texto = modelo.replace(/\{(\w*)\}/g, (_, chave: string) => {
    const v = valores[chave];
    const t = v === undefined ? "" : String(v);
    if (t === "") sumiu = true;
    return t;
  });
  if (!sumiu) return texto.trim();
  return texto
    .replace(/\(\s*\)/g, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .replace(/,(\s*,)+/g, ",")
    .replace(/,\s*([.;:!?])/g, "$1")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/^[\s·•|–-]+|[\s·•|–-]+$/g, "");
}

/* ─── O tema neutro (vale para qualquer avaliador sem tema local) ─────────── */

export const TEMA_NEUTRO: Tema = temaSchema.parse({
  versao: 1,
  nome: "Rodada de calibragem",
  paleta: { acento: "#1f7a4d", suave: "#e6f4ec" },
  abertura: {
    envelope: "Para {nome}",
    selo: "D",
    botaoSelo: "Abrir o convite",
    eyebrow: "Calibrador",
    titulo: "{nome}, obrigado por ler estas cartas com a gente.",
    texto:
      "São {total} cartas. Em cada uma, diga se enviaria, toque no assunto que abriria e, se quiser, marque a ideia preferida ou reescreva do seu jeito. Nada é enviado daqui.",
    botao: "Começar",
    rodape: "Suas notas ficam com o seu nome, separadas das outras.",
  },
  eventos: {
    enviaria: {
      efeito: "voo",
      objeto: "envelope",
      arte: "alvo",
      falas: ["Anotado: essa você enviaria.", "Mais uma aprovada por você.", "Salvo. O redator vai gostar."],
      figurinha: "enviou",
    },
    nao_enviaria: {
      efeito: "carimbo",
      arte: "pasta",
      texto: "NÃO ENVIARIA",
      falas: ["Anotado: essa não sai.", "Boa leitura. Essa precisa mudar.", "Salvo com o motivo."],
      figurinha: "barrou",
    },
    assunto: {
      efeito: "traco",
      arte: "traco",
      falas: ["Assunto escolhido.", "Esse assunto ganhou um voto."],
      figurinha: "assunto",
    },
    ideia: {
      efeito: "varredura",
      arte: "lupa",
      texto: "ideia marcada",
      falas: ["Ideia preferida anotada.", "Boa escolha de ideia."],
      figurinha: "ideia",
    },
    reescreveu: {
      efeito: "escrita",
      arte: "lapis",
      falas: ["Sua versão foi salva. É o sinal que mais ensina."],
      figurinha: "versao",
    },
  },
  figurinhas: [
    { id: "enviou", nome: "Enviaria", como: "Dizer que enviaria uma carta", arte: "alvo" },
    { id: "barrou", nome: "Não enviaria", como: "Dizer que não enviaria", arte: "pasta" },
    { id: "assunto", nome: "Assunto", como: "Escolher o assunto que abriria", arte: "traco" },
    { id: "ideia", nome: "Ideia", como: "Marcar a ideia preferida", arte: "lupa" },
    { id: "versao", nome: "Sua versão", como: "Reescrever uma carta", arte: "lapis", rara: true },
    { id: "metade", nome: "Metade", como: "Chegar à metade do lote", arte: "estrela" },
  ],
  mapa: {
    rotuloBotao: "Mapa",
    titulo: "O caminho do lote",
    abrir: "Aqui está o caminho das cartas deste lote.",
    fechar: "Até a próxima rodada.",
    rever: "Rever esta carta",
  },
  quadro: {
    rotuloBotao: "Quadro",
    titulo: "O quadro do lote",
    episodio: "Carta {n}: {empresa}",
    pistas: { gatilho: "gatilho", ideia: "ideia", assunto: "assunto" },
    carimboFinal: "LOTE CONCLUÍDO",
    vazio: "Cada carta avaliada vira uma ficha aqui.",
  },
  marcos: [
    {
      cartas: 8,
      titulo: "Oito cartas avaliadas.",
      reacao: {
        efeito: "confete-forma",
        arte: "estrela",
        copias: 5,
        falas: ["Oito cartas. Obrigado, {nome}."],
        figurinha: "metade",
      },
    },
  ],
  final: {
    eyebrow: "Calibrador",
    tituloFechou: "Rodada encerrada. Obrigado, {nome}.",
    tituloAberto: "A rodada continua quando você quiser.",
    recadoTitulo: "Um recado do MORK",
    recado: ["Cada nota sua vira regra para o redator. Obrigado pelo tempo e pelo cuidado com cada carta."],
  },
});
