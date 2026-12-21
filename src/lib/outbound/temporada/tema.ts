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

/** Um alvo da vila: id de construção, morador, personagem ou adereço; ou `enfeite:<id do modelo>`. */
export const ALVO_DA_VILA_RE = /^(enfeite:)?[a-z0-9-]{1,40}$/;
const alvoDaVila = z
  .string()
  .regex(ALVO_DA_VILA_RE, 'alvo da vila: um id (letras minúsculas, números e hífen) ou "enfeite:<id do modelo>"');
const contaOuTodas = (max: number) => z.union([z.number().int().min(1).max(max), z.literal("todas")]);

/**
 * Os gatilhos do JOGO da vila (temporada/jogo.ts): o que ela fez na vila, no
 * caso, nas missões e nos troféus. Valem em toda parte (roteiro, cinema,
 * mundo, interações, missões, troféus). Nenhum olha o veredito de uma carta.
 */
const GATILHOS_DO_JOGO = [
  /** Achou a pista (id de `caso.pistas`). */
  z.strictObject({ pista: idSimples }),
  /** Tem N pistas achadas, ou todas. */
  z.strictObject({ pistas: contaOuTodas(24) }),
  /** "aberto": abriu o caderno; "resolvido": acertou o culpado; "de-primeira": acertou sem errar. */
  z.strictObject({ caso: z.enum(["aberto", "resolvido", "de-primeira"]) }),
  /** Entregou a missão (id de `missoes.itens`). */
  z.strictObject({ missao: idSimples }),
  z.strictObject({ missoes: contaOuTodas(24) }),
  /** Viu ao menos uma interação do alvo (ou aquela interação). */
  z.strictObject({ viu: alvoDaVila, interacao: idSimples.optional() }),
  /** Interações vistas no total, ou todas as que ela pode alcançar. */
  z.strictObject({ interacoes: contaOuTodas(500) }),
  z.strictObject({ construcoes: z.literal("todas") }),
  /** Figurinhas diferentes no álbum. */
  z.strictObject({ figurinhas: z.number().int().min(1).max(200) }),
  z.strictObject({ carinhos: z.number().int().min(1).max(999) }),
  z.strictObject({ racoes: z.number().int().min(1).max(999) }),
  /** Ganhou o troféu (id de `trofeus.itens`). */
  z.strictObject({ trofeu: idSimples }),
  z.strictObject({ platina: z.literal(true) }),
] as const;
const NOMES_DO_JOGO =
  "pista, pistas, caso, missao, missoes, viu, interacoes, construcoes, figurinhas, carinhos, racoes, trofeu ou platina";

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
    ...GATILHOS_DO_JOGO,
  ],
  {
    error: `quando: exatamente um gatilho (cartas, evento, seguidas, charada, volta, fim; ou do jogo: ${NOMES_DO_JOGO}), sem campo a mais`,
  },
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
    ...GATILHOS_DO_JOGO,
  ],
  {
    error: `quando: exatamente um gatilho (cartas, evento, charada, figurinha, abertura, fim; ou do jogo: ${NOMES_DO_JOGO}), sem campo a mais`,
  },
);
export type QuandoDoMundo = z.infer<typeof quandoDoMundoSchema>;

/** Os eventos que NÃO são veredito de carta (os únicos que o jogo aceita). */
export const EVENTOS_NEUTROS = ["assunto", "ideia", "reescreveu", "alimentou"] as const;

/** O gatilho olha o veredito de uma carta? (enviaria, nao_enviaria, seguidas) */
export function gatilhoDeVeredito(quando: unknown): boolean {
  if (!quando || typeof quando !== "object") return false;
  const q = quando as Record<string, unknown>;
  return "seguidas" in q || "veredito" in q || q.evento === "enviaria" || q.evento === "nao_enviaria";
}

export const ERRO_DE_VEREDITO =
  "o jogo não pode depender do veredito das cartas (enviaria, nao_enviaria, seguidas): use cartas fechadas, reescritas, charadas, figurinhas ou as ações do próprio jogo";

/**
 * QUANDO do JOGO (interações, personagens, adereços, pistas, acusação,
 * missões e troféus): os gatilhos do mundo, MENOS tudo o que olha veredito.
 * A regra de ouro do jogo: ele nunca empurra a nota de uma carta.
 */
export const quandoDoJogoSchema = z
  .unknown()
  .transform((v, ctx) => {
    if (gatilhoDeVeredito(v)) {
      ctx.addIssue({ code: "custom", message: ERRO_DE_VEREDITO });
      return z.NEVER;
    }
    return v;
  })
  .pipe(
    z.union(
      [
        z.strictObject({ cartas: z.number().int().min(1).max(500) }),
        z.strictObject({ evento: z.enum(EVENTOS_NEUTROS), vez: z.number().int().min(1).max(500).optional() }),
        z.strictObject({ charada: idSimples, resultado: z.enum(RESULTADOS_DA_CHARADA).optional() }),
        z.strictObject({ figurinha: idSimples }),
        z.strictObject({ abertura: z.literal(true) }),
        z.strictObject({ fim: z.literal(true) }),
        ...GATILHOS_DO_JOGO,
      ],
      {
        error: `quando: exatamente um gatilho (cartas, evento, charada, figurinha, abertura, fim; ou do jogo: ${NOMES_DO_JOGO}), sem campo a mais`,
      },
    ),
  );
export type QuandoDoJogo = z.infer<typeof quandoDoJogoSchema>;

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

/* ─── Jogo da vila: gente, coisas, interações, caso, missões e troféus ────── */

/** Gente que fica num posto e conversa. */
export const personagemSchema = z.object({
  id: idSimples,
  nome: texto(40),
  /** Vai na etiqueta, depois do nome. */
  papel: texto(60).optional(),
  modelo: idSimples,
  /** Id de construção: ele fica na frente dela. Sem posto, anda pela praça. */
  posto: idSimples.optional(),
  quando: quandoDoJogoSchema.optional(),
  ate: quandoDoJogoSchema.optional(),
});
export type PersonagemDoTema = z.infer<typeof personagemSchema>;

/** Uma coisa solta no chão. */
export const aderecoSchema = z
  .object({
    id: idSimples,
    nome: texto(40),
    modelo: idSimples,
    /** Id de construção: fica ao lado dela. */
    perto: idSimples.optional(),
    /** Lugar fixo, [x, z] a partir do centro da praça. */
    em: z.tuple([z.number().min(-200).max(200), z.number().min(-200).max(200)]).optional(),
    /** Sem `perto` nem `em`: o motor acha um lugar livre nesta faixa. */
    faixa: z.enum(["dentro", "borda", "fora"]).default("fora"),
    escala: z.number().min(0.1).max(10).optional(),
    quando: quandoDoJogoSchema.optional(),
    ate: quandoDoJogoSchema.optional(),
  })
  .refine((a) => !(a.perto && a.em), 'use "perto" ou "em", não os dois');
export type AderecoDoTema = z.infer<typeof aderecoSchema>;

export const GESTOS_DA_VILA = ["pular", "girar", "balancar", "tremer", "crescer", "acender", "dormir"] as const;
export const EFEITOS_DA_VILA = ["coracoes", "brilho", "confete", "folhas", "poeira", "estrelas", "fumaca"] as const;

/** Uma coisa que dá para fazer com um alvo da vila. */
export const interacaoSchema = z
  .object({
    /** Único dentro do alvo. */
    id: idSimples,
    /** O verbo do botão e da etiqueta: "Conversar", "Bater na porta". */
    rotulo: texto(28),
    quando: quandoDoJogoSchema.optional(),
    ate: quandoDoJogoSchema.optional(),
    /** Quem fala no balão (padrão: o nome do alvo). */
    quem: texto(40).optional(),
    /** Um clique, uma fala. Marcadores da temporada e {alvo}. */
    falas: z.array(texto(220)).min(1).max(6).optional(),
    /** Depois de vista: "roda" volta à primeira fala; "ultima" fica na última. */
    repete: z.enum(["roda", "ultima"]).default("ultima"),
    gesto: z.enum(GESTOS_DA_VILA).optional(),
    efeito: z.enum(EFEITOS_DA_VILA).optional(),
    /** Uma vez só, na primeira vez que ela vê a interação inteira. */
    da: z.object({ figurinha: idSimples.optional(), pista: idSimples.optional() }).optional(),
    /** Esta interação oferece (e depois recebe) a missão (id de `missoes.itens`). */
    missao: idSimples.optional(),
    /** Só morador com barras: fazem o que os botões da vista 2D fazem. */
    carinho: z.boolean().optional(),
    racao: z.boolean().optional(),
  })
  .superRefine((i, ctx) => {
    const tipos = [Boolean(i.missao), i.carinho === true, i.racao === true].filter(Boolean).length;
    if (tipos > 1) ctx.addIssue({ code: "custom", message: 'use só um entre "missao", "carinho" e "racao"' });
    if (tipos === 0 && !i.falas) {
      ctx.addIssue({ code: "custom", path: ["falas"], message: "a interação precisa de falas (1 a 6)" });
    }
  });
export type InteracaoDoTema = z.infer<typeof interacaoSchema>;

export const TIPOS_DE_PISTA = ["objeto", "testemunho", "documento", "foto", "pegada"] as const;

/** O mistério: pistas liberadas pelo trabalho, achadas na vila, e a acusação no fim. */
export const casoSchema = z.object({
  titulo: texto(60),
  chapeu: texto(30).optional(),
  /** Como o jogo chama ela. Marcadores valem. */
  detetive: texto(40).optional(),
  /** O que aconteceu: aparece ao abrir o caderno pela primeira vez. */
  abertura: texto(480),
  rotuloBotao: texto(28).optional(),
  /** O verbo de pegar uma pista num alvo da vila (padrão "Investigar"). */
  investigar: texto(28).optional(),
  /** O aviso discreto de pista liberada (padrão "Pista nova na vila"). Marcador: {n}. */
  aviso: texto(60).optional(),
  /** O botão do cartão da pista achada (padrão "Anotar no caderno"). */
  anotar: texto(28).optional(),
  /** A linha de contagem do quadro (padrão "{n} de {total} pistas no caderno"). Marcadores: {n}, {total}. */
  contagem: texto(60).optional(),
  vitima: z
    .object({ nome: texto(40), texto: texto(200), modelo: idSimples.optional(), arte: nomeDeArte.optional() })
    .optional(),
  suspeitos: z
    .array(
      z.object({
        id: idSimples,
        nome: texto(40),
        papel: texto(60).optional(),
        /** Liga ao boneco da vila (id de `mundo.personagens`). */
        personagem: idSimples.optional(),
        /** Retrato: o modelo fotografado (ou a arte); sem nenhum, a inicial. */
        modelo: idSimples.optional(),
        arte: nomeDeArte.optional(),
        ficha: texto(240).optional(),
        alibi: texto(200).optional(),
      }),
    )
    .min(3)
    .max(6)
    .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "ids repetidos"),
  pistas: z
    .array(
      z.object({
        id: idSimples,
        titulo: texto(50),
        texto: texto(320),
        /** Só muda o ícone. */
        tipo: z.enum(TIPOS_DE_PISTA).default("objeto"),
        /** Libera a pista. Ausente: liberada desde o começo. */
        quando: quandoDoJogoSchema.optional(),
        /** Onde ela acha (alvo da vila). Sem `onde`, entra direto no caderno quando libera. */
        onde: alvoDaVila.optional(),
        /** O objeto que aparece no lugar até ela pegar. */
        modelo: idSimples.optional(),
        /** O que quem está ali diz ao entregar. */
        fala: texto(220).optional(),
        /** Quem diz a `fala` no balão (padrão: o nome do alvo de `onde`). Marcadores valem. */
        quem: texto(40).optional(),
        /** Para o motor explicar um erro. Não aparece para ela. */
        inocenta: z.array(idSimples).max(6).optional(),
        aponta: z.array(idSimples).max(6).optional(),
      }),
    )
    .min(3)
    .max(24)
    .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "ids repetidos"),
  culpado: idSimples,
  acusacao: z.object({
    /** Quando o botão de acusar aparece (padrão: fim do lote). */
    quando: quandoDoJogoSchema.optional(),
    /** A frase que chama ela de volta quando a acusação libera (faixa, tela final, aviso). Padrão "A acusação está liberada". */
    chamado: texto(60).optional(),
    rotulo: texto(28).optional(),
    pergunta: texto(120).optional(),
    /** Marcador: {suspeito}. */
    confirmar: texto(60).optional(),
    /** Aviso se ainda há pista liberada e não achada (ela pode acusar assim mesmo). */
    faltam: texto(160).optional(),
    certo: z.object({ titulo: texto(60), texto: texto(400) }),
    errado: z.object({
      titulo: texto(60),
      /** Genérico. Marcador: {suspeito}. */
      texto: texto(240),
      porSuspeito: z.record(idSimples, texto(240)).optional(),
    }),
    /** O que acontece com o culpado: aparece no acerto. */
    pena: texto(200).optional(),
  }),
});
export type CasoDoTema = z.infer<typeof casoSchema>;

/** O que uma missão pede (um por missão). Nenhum olha veredito. */
export const objetivoSchema = z.union(
  [
    /** Fechar N cartas DEPOIS de aceitar. */
    z.strictObject({ cartas: z.number().int().min(1).max(500) }),
    z.strictObject({ reescritas: z.number().int().min(1).max(500) }),
    /** Ver uma interação de cada alvo depois de aceitar. */
    z.strictObject({ visitar: z.array(alvoDaVila).min(1).max(8) }),
    /** Clicar em N enfeites DIFERENTES daquele modelo. */
    z.strictObject({ enfeites: idSimples, quantos: z.number().int().min(1).max(40) }),
    z.strictObject({ carinho: z.number().int().min(1).max(99) }),
    z.strictObject({ racao: z.number().int().min(1).max(99) }),
    /** Ter N pistas achadas. */
    z.strictObject({ pistas: z.number().int().min(1).max(24) }),
    /** N charadas respondidas (certas ou erradas). */
    z.strictObject({ charadas: z.number().int().min(1).max(24) }),
  ],
  {
    error:
      "objetivo: exatamente um (cartas, reescritas, visitar, enfeites + quantos, carinho, racao, pistas ou charadas); nada de veredito",
  },
);
export type ObjetivoDaMissao = z.infer<typeof objetivoSchema>;

export const missoesSchema = z.object({
  rotulo: texto(24).optional(),
  itens: z
    .array(
      z.object({
        id: idSimples,
        titulo: texto(50),
        /** O alvo da vila que dá (e recebe) a missão. */
        de: alvoDaVila,
        quando: quandoDoJogoSchema.optional(),
        pedido: z.array(texto(220)).min(1).max(4),
        aceitar: texto(28).optional(),
        objetivo: objetivoSchema,
        /** Marcadores: {feito}, {total}. */
        andamento: texto(80).optional(),
        feita: z.array(texto(220)).min(1).max(4),
        premio: z.object({ figurinha: idSimples.optional(), pista: idSimples.optional() }).optional(),
      }),
    )
    .min(1)
    .max(24)
    .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "ids repetidos"),
});
export type MissaoDoTema = z.infer<typeof missoesSchema>["itens"][number];

export const trofeusSchema = z.object({
  rotulo: texto(24).optional(),
  itens: z
    .array(
      z.object({
        id: idSimples,
        titulo: texto(50),
        texto: texto(140),
        /** Título e texto escondidos até ganhar. */
        secreto: z.boolean().optional(),
        arte: nomeDeArte.optional(),
        quando: quandoDoJogoSchema,
      }),
    )
    .min(1)
    .max(40)
    .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "ids repetidos"),
  /** Ganha quando TODOS os itens estiverem ganhos. */
  platina: z
    .object({ titulo: texto(50), texto: texto(200), figurinha: idSimples.optional(), arte: nomeDeArte.optional() })
    .optional(),
});
export type TrofeuDoTema = z.infer<typeof trofeusSchema>["itens"][number];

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
    ...GATILHOS_DO_JOGO,
  ],
  {
    error: `quando: exatamente um gatilho (cartas, evento, charada, figurinha, abertura, fim, casa; ou do jogo: ${NOMES_DO_JOGO}), sem campo a mais`,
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
              /** Jogo: como a etiqueta chama este enfeite (sem ele, o id do modelo). */
              nome: texto(40).optional(),
            }),
          )
          .max(16)
          .optional(),
        /** Jogo: gente que fica num posto (ou anda pela praça) e conversa. */
        personagens: z
          .array(personagemSchema)
          .max(16)
          .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "ids repetidos")
          .optional(),
        /** Jogo: coisas soltas no chão. */
        aderecos: z
          .array(aderecoSchema)
          .max(24)
          .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "ids repetidos")
          .optional(),
        /**
         * Jogo: o que dá para fazer com cada coisa da vila. A chave é o id de construção, morador,
         * personagem ou adereço; ou "enfeite:<id do modelo>" para todos os enfeites daquele modelo.
         */
        interacoes: z
          .record(
            alvoDaVila,
            z
              .array(interacaoSchema)
              .min(1)
              .max(8)
              .refine((l) => new Set(l.map((x) => x.id)).size === l.length, "ids repetidos"),
          )
          .refine((r) => Object.keys(r).length <= 120, "até 120 alvos com interação")
          .optional(),
        /** Jogo: a interação de quem não tem nenhuma (nada na vila fica mudo). Marcador: {alvo}. */
        interacaoPadrao: z.object({ rotulo: texto(28), falas: z.array(texto(220)).min(1).max(3) }).optional(),
        /** Frase do fim do lote, quando o mundo inteiro comemora. */
        festa: texto(120).optional(),
      })
      .optional(),
    /** CASO (temporada/jogo.ts): um mistério de detetive, com pistas achadas na vila e a acusação no fim. */
    caso: casoSchema.optional(),
    /** MISSÕES (temporada/jogo.ts): quem mora na vila pede coisas. */
    missoes: missoesSchema.optional(),
    /** TROFÉUS (temporada/jogo.ts): conquistas do jogo, com platina. */
    trofeus: trofeusSchema.optional(),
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
    // Jogo da vila: quem existe (para as referências) e o que só existe por causa de um veredito.
    const mundoDoJogo = tema.mundo;
    const alvos = new Set<string>([
      ...(mundoDoJogo?.construcoes ?? []).map((c) => c.id),
      ...(mundoDoJogo?.moradores ?? []).map((m) => m.id),
      ...(mundoDoJogo?.personagens ?? []).map((x) => x.id),
      ...(mundoDoJogo?.aderecos ?? []).map((x) => x.id),
      ...(mundoDoJogo?.decoracao ?? []).map((d) => `enfeite:${d.modelo}`),
    ]);
    const porVeredito = new Set<string>([
      ...(mundoDoJogo?.construcoes ?? []).filter((c) => gatilhoDeVeredito(c.quando)).map((c) => c.id),
      ...(mundoDoJogo?.moradores ?? []).filter((m) => gatilhoDeVeredito(m.quando)).map((m) => m.id),
    ]);
    const figurinhasDeVeredito = new Set(
      [tema.eventos.enviaria?.figurinha, tema.eventos.nao_enviaria?.figurinha].filter((f): f is string => Boolean(f)),
    );
    const pistasDoCaso = new Set((tema.caso?.pistas ?? []).map((p) => p.id));
    const suspeitos = new Set((tema.caso?.suspeitos ?? []).map((x) => x.id));
    const missoes = new Set((tema.missoes?.itens ?? []).map((x) => x.id));
    const trofeus = new Set((tema.trofeus?.itens ?? []).map((x) => x.id));
    /** Um alvo que o JOGO exige: precisa existir e não pode depender de veredito. */
    const conferirAlvo = (alvo: string, path: Array<string | number>) => {
      if (!alvos.has(alvo)) {
        erro(path, `"${alvo}" não é construção, morador, personagem, adereço nem "enfeite:<modelo>" da vila`);
      } else if (porVeredito.has(alvo)) {
        erro(path, `"${alvo}" só existe com um gatilho de veredito: ${ERRO_DE_VEREDITO}`);
      }
    };
    /**
     * As referências de um `quando`: charada, figurinha e, nos gatilhos do jogo, pista, missão, troféu e
     * alvo citados precisam existir. Com `doJogo`, nada pode depender de veredito, nem por tabela.
     */
    const conferirQuando = (
      q: QuandoDoMundo | QuandoDaCena | undefined,
      path: Array<string | number>,
      doJogo = false,
    ) => {
      if (!q) return;
      if ("charada" in q && !charadas.has(q.charada)) {
        erro([...path, "charada"], `charada "${q.charada}" não existe em "charadas.itens"`);
      }
      if ("figurinha" in q) {
        if (!figurinhas.has(q.figurinha)) {
          erro([...path, "figurinha"], `figurinha "${q.figurinha}" não existe em "figurinhas"`);
        } else if (doJogo && figurinhasDeVeredito.has(q.figurinha)) {
          erro([...path, "figurinha"], `a figurinha "${q.figurinha}" vem de um veredito: ${ERRO_DE_VEREDITO}`);
        }
      }
      if ("pista" in q && !pistasDoCaso.has(q.pista)) {
        erro([...path, "pista"], `pista "${q.pista}" não existe em "caso.pistas"`);
      }
      if (("pistas" in q || "caso" in q) && !tema.caso) erro(path, 'este gatilho precisa do bloco "caso"');
      if ("missao" in q && !missoes.has(q.missao)) {
        erro([...path, "missao"], `missão "${q.missao}" não existe em "missoes.itens"`);
      }
      if ("missoes" in q && !tema.missoes) erro(path, 'este gatilho precisa do bloco "missoes"');
      if ("trofeu" in q && !trofeus.has(q.trofeu)) {
        erro([...path, "trofeu"], `troféu "${q.trofeu}" não existe em "trofeus.itens"`);
      }
      if ("platina" in q && !tema.trofeus?.platina) erro(path, 'este gatilho precisa de "trofeus.platina"');
      if ("viu" in q) {
        if (!alvos.has(q.viu)) {
          erro(
            [...path, "viu"],
            `"${q.viu}" não é construção, morador, personagem, adereço nem "enfeite:<modelo>" da vila`,
          );
        } else if (doJogo && porVeredito.has(q.viu)) {
          erro([...path, "viu"], `"${q.viu}" só existe com um gatilho de veredito: ${ERRO_DE_VEREDITO}`);
        } else if (q.interacao && !mundoDoJogo?.interacoes?.[q.viu]?.some((i) => i.id === q.interacao)) {
          erro([...path, "interacao"], `"${q.viu}" não tem a interação "${q.interacao}"`);
        }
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

    // Jogo da vila: gente, coisas e interações.
    const idsDaVila = new Map<string, string>();
    const semRepetir = (id: string, onde: string, path: Array<string | number>) => {
      const antes = idsDaVila.get(id);
      if (antes)
        erro(
          path,
          `id "${id}" repetido na vila (já é ${antes}): construção, morador, personagem e adereço não repetem id`,
        );
      else idsDaVila.set(id, onde);
    };
    (mundoDoJogo?.construcoes ?? []).forEach((c) => idsDaVila.set(c.id, "construção"));
    (mundoDoJogo?.moradores ?? []).forEach((m, i) => semRepetir(m.id, "morador", ["mundo", "moradores", i, "id"]));
    const idsDeAdereco = new Set((mundoDoJogo?.aderecos ?? []).map((x) => x.id));
    const idsDeConstrucao = new Set((mundoDoJogo?.construcoes ?? []).map((c) => c.id));
    (mundoDoJogo?.personagens ?? []).forEach((x, i) => {
      const base = ["mundo", "personagens", i];
      semRepetir(x.id, "personagem", [...base, "id"]);
      semModelo(x.modelo, [...base, "modelo"]);
      if (x.posto && !idsDeConstrucao.has(x.posto) && !idsDeAdereco.has(x.posto)) {
        erro([...base, "posto"], `posto "${x.posto}" não é construção nem adereço do mundo`);
      }
      conferirQuando(x.quando, [...base, "quando"], true);
      conferirQuando(x.ate, [...base, "ate"], true);
    });
    (mundoDoJogo?.aderecos ?? []).forEach((x, i) => {
      const base = ["mundo", "aderecos", i];
      semRepetir(x.id, "adereço", [...base, "id"]);
      semModelo(x.modelo, [...base, "modelo"]);
      if (x.perto && !idsDeConstrucao.has(x.perto)) {
        erro([...base, "perto"], `construção "${x.perto}" não existe em "mundo.construcoes"`);
      }
      conferirQuando(x.quando, [...base, "quando"], true);
      conferirQuando(x.ate, [...base, "ate"], true);
    });
    const comBarras = new Set(
      (mundoDoJogo?.moradores ?? []).filter((m) => m.necessidades && mundoDoJogo?.necessidades).map((m) => m.id),
    );
    for (const [alvo, interacoes] of Object.entries(mundoDoJogo?.interacoes ?? {})) {
      const base = ["mundo", "interacoes", alvo];
      if (!alvos.has(alvo)) {
        erro(base, `"${alvo}" não é construção, morador, personagem, adereço nem "enfeite:<modelo>" da vila`);
      }
      interacoes.forEach((x, i) => {
        conferirQuando(x.quando, [...base, i, "quando"], true);
        conferirQuando(x.ate, [...base, i, "ate"], true);
        if (x.da?.figurinha && !figurinhas.has(x.da.figurinha)) {
          erro([...base, i, "da", "figurinha"], `figurinha "${x.da.figurinha}" não existe em "figurinhas"`);
        }
        if (x.da?.pista && !pistasDoCaso.has(x.da.pista)) {
          erro([...base, i, "da", "pista"], `pista "${x.da.pista}" não existe em "caso.pistas"`);
        }
        if (x.missao && !missoes.has(x.missao)) {
          erro([...base, i, "missao"], `missão "${x.missao}" não existe em "missoes.itens"`);
        }
        if ((x.carinho || x.racao) && !comBarras.has(alvo)) {
          erro(
            [...base, i],
            '"carinho" e "racao" só valem para morador com "necessidades" (e com o bloco "mundo.necessidades")',
          );
        }
      });
    }

    // Jogo da vila: o caso.
    const caso = tema.caso;
    if (caso) {
      if (!suspeitos.has(caso.culpado)) erro(["caso", "culpado"], `"${caso.culpado}" não está em "caso.suspeitos"`);
      const personagens = new Set((mundoDoJogo?.personagens ?? []).map((x) => x.id));
      semModelo(caso.vitima?.modelo, ["caso", "vitima", "modelo"]);
      caso.suspeitos.forEach((x, i) => {
        semModelo(x.modelo, ["caso", "suspeitos", i, "modelo"]);
        if (x.personagem && !personagens.has(x.personagem)) {
          erro(
            ["caso", "suspeitos", i, "personagem"],
            `personagem "${x.personagem}" não existe em "mundo.personagens"`,
          );
        }
      });
      caso.pistas.forEach((x, i) => {
        const base = ["caso", "pistas", i];
        conferirQuando(x.quando, [...base, "quando"], true);
        if (x.onde) conferirAlvo(x.onde, [...base, "onde"]);
        semModelo(x.modelo, [...base, "modelo"]);
        for (const campo of ["inocenta", "aponta"] as const) {
          (x[campo] ?? []).forEach((id, j) => {
            if (!suspeitos.has(id)) erro([...base, campo, j], `"${id}" não está em "caso.suspeitos"`);
          });
        }
      });
      conferirQuando(caso.acusacao.quando, ["caso", "acusacao", "quando"], true);
      for (const id of Object.keys(caso.acusacao.errado.porSuspeito ?? {})) {
        if (!suspeitos.has(id))
          erro(["caso", "acusacao", "errado", "porSuspeito", id], `"${id}" não está em "caso.suspeitos"`);
      }
    }

    // Jogo da vila: missões e troféus.
    const enfeitesPorModelo = new Map<string, number>();
    for (const d of mundoDoJogo?.decoracao ?? []) {
      enfeitesPorModelo.set(d.modelo, (enfeitesPorModelo.get(d.modelo) ?? 0) + d.quantidade);
    }
    (tema.missoes?.itens ?? []).forEach((x, i) => {
      const base = ["missoes", "itens", i];
      conferirAlvo(x.de, [...base, "de"]);
      conferirQuando(x.quando, [...base, "quando"], true);
      const o = x.objetivo;
      if ("visitar" in o) o.visitar.forEach((alvo, j) => conferirAlvo(alvo, [...base, "objetivo", "visitar", j]));
      if ("enfeites" in o) {
        const quantos = enfeitesPorModelo.get(o.enfeites);
        if (quantos === undefined) {
          erro([...base, "objetivo", "enfeites"], `o modelo "${o.enfeites}" não está em "mundo.decoracao"`);
        } else if (o.quantos > quantos) {
          erro(
            [...base, "objetivo", "quantos"],
            `só há ${quantos} enfeites "${o.enfeites}" na decoração (pediu ${o.quantos})`,
          );
        }
      }
      if (("carinho" in o || "racao" in o) && comBarras.size === 0) {
        erro([...base, "objetivo"], "este objetivo precisa de morador com barras (necessidades)");
      }
      if ("pistas" in o && o.pistas > pistasDoCaso.size) {
        erro([...base, "objetivo", "pistas"], `o caso só tem ${pistasDoCaso.size} pistas (pediu ${o.pistas})`);
      }
      if ("charadas" in o && o.charadas > charadas.size) {
        erro([...base, "objetivo", "charadas"], `o tema só tem ${charadas.size} charadas (pediu ${o.charadas})`);
      }
      if (x.premio?.figurinha && !figurinhas.has(x.premio.figurinha)) {
        erro([...base, "premio", "figurinha"], `figurinha "${x.premio.figurinha}" não existe em "figurinhas"`);
      }
      if (x.premio?.pista && !pistasDoCaso.has(x.premio.pista)) {
        erro([...base, "premio", "pista"], `pista "${x.premio.pista}" não existe em "caso.pistas"`);
      }
    });
    (tema.trofeus?.itens ?? []).forEach((x, i) => {
      conferirQuando(x.quando, ["trofeus", "itens", i, "quando"], true);
      if ("trofeu" in x.quando && x.quando.trofeu === x.id) {
        erro(["trofeus", "itens", i, "quando", "trofeu"], "o troféu não pode depender dele mesmo");
      }
    });
    const figurinhaDaPlatina = tema.trofeus?.platina?.figurinha;
    if (figurinhaDaPlatina && !figurinhas.has(figurinhaDaPlatina)) {
      erro(["trofeus", "platina", "figurinha"], `figurinha "${figurinhaDaPlatina}" não existe em "figurinhas"`);
    }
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
      const existe = (id: string) =>
        elenco.has(id) || construcoes.has(id) || moradores.has(id) || (alvos.has(id) && !id.startsWith("enfeite:"));
      const ninguem = (id: string) =>
        `"${id}" não é elenco desta cena, construção, morador, personagem nem adereço do mundo`;
      if (!("casa" in cena.quando)) conferirQuando(cena.quando, [...base, "quando"]);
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
      // Gatilho do jogo numa cena: a pista, a missão, o troféu e o alvo citados precisam existir.
      if (!("charada" in cena.quando)) conferirQuando(cena.quando, ["roteiro", "cenas", i, "quando"]);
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

/**
 * O valor de um marcador que ABRE a frase ganha maiúscula ("o gatinho se
 * enroscou" vira "O gatinho se enroscou"): começo do texto, depois de ponto,
 * exclamação, interrogação ou quebra de linha. No meio da frase fica como veio,
 * e texto que é só o marcador também.
 */
const ABRE_A_FRASE = /(^|[.!?…]\s+|\n)[\s"“‘'(¡¿]*$/;
function valorNoLugar(valor: string, modelo: string, posicao: number): string {
  const primeira = valor.charAt(0);
  if (primeira === primeira.toUpperCase() || !ABRE_A_FRASE.test(modelo.slice(0, posicao))) return valor;
  // Texto que é SÓ o marcador ("{bicho1}") é um apelido, não uma frase: quem o usar no meio de outra
  // frase recebe como veio.
  if (/^\s*\{\w*\}\s*$/.test(modelo)) return valor;
  return primeira.toUpperCase() + valor.slice(1);
}

/** Troca {chave} pelos valores; marcador sem valor fica como está. */
export function preencher(modelo: string, valores: Record<string, string | number | undefined>): string {
  return modelo.replace(/\{(\w+)\}/g, (inteiro, chave: string, posicao: number) => {
    const v = valores[chave];
    return v === undefined ? inteiro : valorNoLugar(String(v), modelo, posicao);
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
  const texto = modelo.replace(/\{(\w*)\}/g, (_, chave: string, posicao: number) => {
    const v = valores[chave];
    const t = v === undefined ? "" : String(v);
    if (t === "") sumiu = true;
    return valorNoLugar(t, modelo, posicao);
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
