import { z } from "zod";

/**
 * O ONBOARDING de uma temporada do Calibrador (docs/TEMPORADAS.md): a
 * apresentação em etapas curtas antes da primeira carta. O motor daqui é
 * GENÉRICO: a sequência dos passos, o que fica salvo, os alvos do tour na tela
 * e a carta de treino (que nunca grava nada). Todo texto pessoal (boas-vindas,
 * "você falou, a gente mudou", falas do tour, a carta fictícia do treino) vem
 * do tema local, fora do git. Sem tema, vale a versão neutra e curta: o tour
 * da tela e o cartão de atalhos.
 *
 * Módulo PURO (zod), seguro para o cliente. Não importa o tema nem o motor
 * (o tema importa o schema daqui).
 */

const texto = (max: number) => z.string().trim().min(1, "texto vazio").max(max, `até ${max} caracteres`);

/* ─── Os passos ───────────────────────────────────────────────────────────── */

/**
 * A ordem canônica. `abertura` é a carta de aceitação com a escolha da casa
 * (motor-cliente `AberturaDaTemporada`), que já existia e entra no meio.
 */
export const PASSOS_DO_ONBOARDING = ["boas-vindas", "antes-depois", "abertura", "tour", "treino", "atalhos"] as const;
export type PassoDoOnboarding = (typeof PASSOS_DO_ONBOARDING)[number];
/** O passo salvo: um dos passos ou `fim` (a apresentação acabou). */
export type PassoSalvo = PassoDoOnboarding | "fim";

/* ─── Os alvos do tour (marcados na tela com `data-tour="<alvo>"`) ────────── */

export const ALVOS_DO_TOUR = [
  "carta",
  "porque",
  "assunto",
  "ideias",
  "veredito",
  "reescrever",
  "toques",
  "cantinho",
  "como-usar",
] as const;
export type AlvoDoTour = (typeof ALVOS_DO_TOUR)[number];

/** O seletor estável de cada alvo (o motor só define a mecânica e os alvos). */
export function seletorDoAlvo(alvo: AlvoDoTour): string {
  return `[data-tour="${alvo}"]`;
}

export interface ParadaDoTour {
  alvo: AlvoDoTour;
  titulo: string;
  texto: string;
}

/**
 * O tour neutro: curto, sem nada pessoal, útil para qualquer avaliador novo
 * (e para o Luigi pelo "Como usar"). Sete paradas no máximo; as que não
 * existem na tela (sem temporada não há cantinho) caem sozinhas.
 */
export const TOUR_NEUTRO: Readonly<Partial<Record<AlvoDoTour, { titulo: string; texto: string }>>> = {
  carta: {
    titulo: "A carta, como o lead leria",
    texto: "Leia primeiro do jeito que chegaria na caixa de entrada. A pergunta é uma só: você enviaria?",
  },
  assunto: {
    titulo: "O assunto que você abriria",
    texto: "Um toque grava. Os assuntos mais escolhidos vão para o teste do primeiro envio.",
  },
  veredito: {
    titulo: "Enviaria ou não enviaria",
    texto: "Decida aqui. Depois aparecem os motivos e um comentário opcional, que grava sozinho.",
  },
  reescrever: {
    titulo: "Eu escreveria assim",
    texto: "Reescreva do seu jeito, com o original ao lado. É o sinal que mais ensina. O rascunho fica salvo.",
  },
  toques: {
    titulo: "Os toques seguintes",
    texto: "Depois do primeiro veredito, cada e-mail da sequência ganha um veredito rápido e a sua reescrita.",
  },
  cantinho: {
    titulo: "O progresso da rodada",
    texto: "Aqui ficam as cartas avaliadas e o álbum. Nada disso muda as suas notas.",
  },
  "como-usar": {
    titulo: "Para rever",
    texto: "Este botão reabre o tour ou o cartão de atalhos quando você quiser.",
  },
};

/* ─── O que o tema pode dizer (tudo opcional) ─────────────────────────────── */

const paradaSchema = z.object({ titulo: texto(70), texto: texto(320) });

export const onboardingSchema = z.object({
  /** Rótulo do botão discreto que reabre a apresentação. */
  comoUsar: texto(24).optional(),
  /**
   * Passo 1. Boas-vindas: a fala do MORK, um recado (bilhete) e os fatos da
   * rodada. Marcadores: {nome}, {total}, {kgAvaliacao}, {kgReescrita}.
   */
  boasVindas: z
    .object({
      eyebrow: texto(50),
      titulo: texto(120),
      fala: texto(240),
      recado: z.object({ texto: texto(600), assinatura: texto(60) }).optional(),
      fatos: z
        .array(z.object({ destaque: texto(30), texto: texto(110) }))
        .min(1)
        .max(5),
      botao: texto(40),
    })
    .optional(),
  /** Passo 2. "Você falou, a gente mudou": pares (o que a pessoa disse, o que mudou). */
  antesDepois: z
    .object({
      eyebrow: texto(50),
      titulo: texto(120),
      intro: texto(260),
      rotuloAntes: texto(30),
      rotuloDepois: texto(30),
      pares: z
        .array(z.object({ antes: texto(220), depois: texto(220) }))
        .min(2)
        .max(8),
      fecho: texto(220),
      botao: texto(40),
    })
    .optional(),
  /** Passo 4. As falas do tour, por alvo. Sem elas, vale o tour neutro. */
  tour: z.object({ paradas: z.partialRecord(z.enum(ALVOS_DO_TOUR), paradaSchema) }).optional(),
  /** Passo 5. A carta de treino: fictícia, embutida no tema, NUNCA grava nada nem conta ração. */
  treino: z
    .object({
      convite: z.object({ titulo: texto(80), texto: texto(260), aceitar: texto(40), recusar: texto(40) }),
      aviso: texto(160),
      carta: z.object({
        para: texto(80),
        assunto: texto(120),
        corpo: texto(1400),
        gatilho: texto(240),
        assuntos: z.array(texto(100)).length(3),
        ideias: z.array(texto(200)).min(2).max(3),
      }),
      retorno: z.object({
        assunto: texto(200),
        nenhum: texto(200),
        ideia: texto(200),
        enviaria: texto(200),
        nao_enviaria: texto(200),
        motivo: texto(200),
        comentario: texto(200),
        reescreveu: texto(200),
      }),
      fim: texto(220),
      botao: texto(40),
    })
    .optional(),
  /** Passo 6. O cartão de atalhos (a lista de teclas é do motor). */
  atalhos: z.object({ titulo: texto(70), nota: texto(220).optional(), botao: texto(40) }).optional(),
});
export type OnboardingDoTema = z.infer<typeof onboardingSchema>;

/** As paradas do tour: as do tema (na ordem canônica) ou as neutras; só os alvos que existem na tela. */
export function paradasDoTour(
  onboarding: Pick<OnboardingDoTema, "tour"> | undefined,
  existe: (alvo: AlvoDoTour) => boolean,
): ParadaDoTour[] {
  const doTema = onboarding?.tour?.paradas;
  const fonte = doTema && Object.keys(doTema).length > 0 ? doTema : TOUR_NEUTRO;
  const out: ParadaDoTour[] = [];
  for (const alvo of ALVOS_DO_TOUR) {
    const p = fonte[alvo];
    if (p && existe(alvo)) out.push({ alvo, titulo: p.titulo, texto: p.texto });
  }
  return out;
}

/* ─── Os atalhos (mecânica do Calibrador, iguais para todo mundo) ─────────── */

export interface AtalhoDoCalibrador {
  teclas: string[];
  /** Como ler as teclas juntas: "ou" (qualquer uma) ou "a" (faixa, de uma a outra). */
  junta: "ou" | "a";
  oQue: string;
}

export const ATALHOS_DO_CALIBRADOR: readonly AtalhoDoCalibrador[] = [
  { teclas: ["J", "←"], junta: "ou", oQue: "Não enviaria" },
  { teclas: ["K", "→"], junta: "ou", oQue: "Enviaria" },
  { teclas: ["1", "9"], junta: "a", oQue: "Marcam os motivos, depois do veredito" },
  { teclas: ["C"], junta: "ou", oQue: "Vai ao comentário" },
  { teclas: ["E"], junta: "ou", oQue: "Abre o Eu escreveria assim" },
  { teclas: ["I"], junta: "ou", oQue: "Mostra os fatos do dossiê" },
  { teclas: ["Enter"], junta: "ou", oQue: "Segue para a próxima carta" },
  { teclas: ["U"], junta: "ou", oQue: "Desfaz a última nota" },
];

export const ATALHOS_NEUTROS = {
  titulo: "Atalhos do teclado",
  nota: "Os atalhos não agem enquanto você digita. No celular, use os botões ou arraste a carta para o lado.",
  botao: "Abrir a primeira carta",
} as const;

/* ─── A sequência e o que fica salvo ──────────────────────────────────────── */

export interface EstadoDoOnboarding {
  /** Onde ela parou (volta daqui ao recarregar). */
  passo: PassoSalvo;
  concluido: boolean;
  /** Pulou a apresentação (a abertura, se ainda não vista, continua). */
  pulado: boolean;
  /** Praticou na carta de treino (só experiência). */
  treinou: boolean;
}

export function lerOnboarding(raw: unknown): EstadoDoOnboarding | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  const passo =
    r.passo === "fim" || (PASSOS_DO_ONBOARDING as readonly unknown[]).includes(r.passo)
      ? (r.passo as PassoSalvo)
      : undefined;
  if (!passo) return undefined;
  return { passo, concluido: r.concluido === true, pulado: r.pulado === true, treinou: r.treinou === true };
}

/**
 * Os passos que esta pessoa vê, na ordem: o que o tema tiver, a abertura se
 * ainda não foi vista, e sempre o tour e os atalhos. Fora da temporada (o
 * Luigi), não há passo automático: só o "Como usar".
 */
export function passosDoOnboarding(
  onboarding: OnboardingDoTema | undefined,
  ctx: { temporada: boolean; aberturaVista: boolean },
): PassoDoOnboarding[] {
  if (!ctx.temporada) return [];
  return PASSOS_DO_ONBOARDING.filter((p) => {
    switch (p) {
      case "boas-vindas":
        return Boolean(onboarding?.boasVindas);
      case "antes-depois":
        return Boolean(onboarding?.antesDepois);
      case "abertura":
        return !ctx.aberturaVista;
      case "treino":
        return Boolean(onboarding?.treino);
      default:
        return true;
    }
  });
}

/** O primeiro passo da lista que vem depois de `passo` na ordem canônica (ou `fim`). */
export function passoSeguinte(passo: PassoSalvo, lista: readonly PassoDoOnboarding[]): PassoSalvo {
  if (passo === "fim") return "fim";
  const i = PASSOS_DO_ONBOARDING.indexOf(passo);
  return PASSOS_DO_ONBOARDING.slice(i + 1).find((p) => lista.includes(p)) ?? "fim";
}

/** O passo a mostrar agora: o salvo (se ainda vale), o seguinte a ele, ou o primeiro. */
export function passoAtual(o: EstadoDoOnboarding | undefined, lista: readonly PassoDoOnboarding[]): PassoSalvo {
  if (!o) return lista[0] ?? "fim";
  if (o.concluido || o.passo === "fim") return "fim";
  if (lista.includes(o.passo)) return o.passo;
  // Ex.: parou na abertura, que entretanto foi vista. Depois de pular, só a abertura restava.
  return o.pulado ? "fim" : passoSeguinte(o.passo, lista);
}

const fim = (o: EstadoDoOnboarding | undefined, pulado: boolean): EstadoDoOnboarding => ({
  passo: "fim",
  concluido: true,
  pulado,
  treinou: o?.treinou ?? false,
});

/** Avança um passo e diz onde parou. */
export function avancarOnboarding(
  o: EstadoDoOnboarding | undefined,
  lista: readonly PassoDoOnboarding[],
  extra: { treinou?: boolean } = {},
): EstadoDoOnboarding {
  const atual = passoAtual(o, lista);
  const treinou = extra.treinou ?? o?.treinou ?? false;
  const pulado = o?.pulado ?? false;
  const proximo = pulado ? "fim" : passoSeguinte(atual, lista);
  if (proximo === "fim") return { ...fim(o, pulado), treinou };
  return { passo: proximo, concluido: false, pulado, treinou };
}

/** Volta um passo (a abertura já vista não volta: a casa está escolhida). */
export function voltarOnboarding(
  o: EstadoDoOnboarding | undefined,
  lista: readonly PassoDoOnboarding[],
): EstadoDoOnboarding {
  const atual = passoAtual(o, lista);
  const i = lista.indexOf(atual as PassoDoOnboarding);
  const anterior = i > 0 ? lista[i - 1] : undefined;
  return {
    passo: anterior ?? atual,
    concluido: false,
    pulado: o?.pulado ?? false,
    treinou: o?.treinou ?? false,
  };
}

/** Pula a apresentação. A abertura ainda não vista continua (é onde a casa é escolhida). */
export function pularOnboarding(
  o: EstadoDoOnboarding | undefined,
  lista: readonly PassoDoOnboarding[],
): EstadoDoOnboarding {
  const atual = passoAtual(o, lista);
  const faltaAbertura =
    lista.includes("abertura") &&
    atual !== "fim" &&
    PASSOS_DO_ONBOARDING.indexOf(atual) <= PASSOS_DO_ONBOARDING.indexOf("abertura");
  if (faltaAbertura) return { passo: "abertura", concluido: false, pulado: true, treinou: o?.treinou ?? false };
  return fim(o, true);
}

/** Em que posição da apresentação ela está ("2 de 6"), para os pontinhos do topo. */
export function posicaoNoOnboarding(
  passo: PassoSalvo,
  lista: readonly PassoDoOnboarding[],
): { n: number; de: number } | null {
  const i = lista.indexOf(passo as PassoDoOnboarding);
  return i < 0 ? null : { n: i + 1, de: lista.length };
}

/** O que dá para rever pelo "Como usar" (só o que existe no tema e na tela). */
export function revisaveis(onboarding: OnboardingDoTema | undefined, ctx: { temCarta: boolean }): PassoDoOnboarding[] {
  return PASSOS_DO_ONBOARDING.filter((p) => {
    switch (p) {
      case "boas-vindas":
        return Boolean(onboarding?.boasVindas);
      case "antes-depois":
        return Boolean(onboarding?.antesDepois);
      case "abertura":
        return false;
      case "tour":
        return ctx.temCarta;
      case "treino":
        return Boolean(onboarding?.treino);
      default:
        return true;
    }
  });
}

/* ─── A carta de treino (estado só da tela; nunca grava, nunca conta ração) ─ */

export type VereditoDoTreino = "enviaria" | "nao_enviaria";

export interface EstadoDoTreino {
  assunto?: number | "nenhum";
  ideia?: number;
  veredito?: VereditoDoTreino;
  motivos: string[];
  comentario: string;
  versao?: string;
}

export const TREINO_VAZIO: EstadoDoTreino = Object.freeze({ motivos: [], comentario: "" }) as EstadoDoTreino;

export type AcaoDoTreino =
  | { tipo: "assunto"; valor: number | "nenhum" }
  | { tipo: "ideia"; valor: number }
  | { tipo: "veredito"; valor: VereditoDoTreino }
  | { tipo: "motivo"; id: string }
  | { tipo: "comentario"; texto: string }
  | { tipo: "reescreveu"; corpo: string };

export type RetornoDoTreino = NonNullable<OnboardingDoTema["treino"]>["retorno"];

/**
 * Um passo do treino: o novo estado e o retorno curto daquela ação. Não há
 * saída de gravação: o treino não toca no banco nem na doação.
 */
export function noTreino(
  estado: EstadoDoTreino,
  acao: AcaoDoTreino,
  retorno: RetornoDoTreino,
): { estado: EstadoDoTreino; retorno: string } {
  switch (acao.tipo) {
    case "assunto": {
      const desfez = estado.assunto === acao.valor;
      const proximo = { ...estado };
      if (desfez) delete proximo.assunto;
      else proximo.assunto = acao.valor;
      return { estado: proximo, retorno: desfez ? "" : acao.valor === "nenhum" ? retorno.nenhum : retorno.assunto };
    }
    case "ideia": {
      const desfez = estado.ideia === acao.valor;
      const proximo = { ...estado };
      if (desfez) delete proximo.ideia;
      else proximo.ideia = acao.valor;
      return { estado: proximo, retorno: desfez ? "" : retorno.ideia };
    }
    case "veredito": {
      const mudou = estado.veredito !== acao.valor;
      return {
        estado: { ...estado, veredito: acao.valor, motivos: mudou ? [] : estado.motivos },
        retorno: retorno[acao.valor],
      };
    }
    case "motivo": {
      if (!estado.veredito) return { estado, retorno: "" };
      const tem = estado.motivos.includes(acao.id);
      return {
        estado: {
          ...estado,
          motivos: tem ? estado.motivos.filter((m) => m !== acao.id) : [...estado.motivos, acao.id],
        },
        retorno: tem ? "" : retorno.motivo,
      };
    }
    case "comentario": {
      const comentario = acao.texto.slice(0, 600);
      const primeiro = estado.comentario.trim() === "" && comentario.trim() !== "";
      return { estado: { ...estado, comentario }, retorno: primeiro ? retorno.comentario : "" };
    }
    case "reescreveu": {
      const corpo = acao.corpo.slice(0, 2000);
      if (corpo.trim() === "") {
        const proximo = { ...estado };
        delete proximo.versao;
        return { estado: proximo, retorno: "" };
      }
      return { estado: { ...estado, versao: corpo }, retorno: retorno.reescreveu };
    }
  }
}

/** O que ela já praticou, para o checklist do treino. */
export function feitosNoTreino(e: EstadoDoTreino): {
  assunto: boolean;
  ideia: boolean;
  veredito: boolean;
  porque: boolean;
  reescreveu: boolean;
} {
  return {
    assunto: e.assunto !== undefined,
    ideia: e.ideia !== undefined,
    veredito: e.veredito !== undefined,
    porque: e.motivos.length > 0 || e.comentario.trim() !== "",
    reescreveu: Boolean(e.versao),
  };
}
