import { z } from "zod";
import { REGRAS_CARTA, type PalavrasDoToque } from "./regras-carta";
import {
  LETTER_ATRIBUTOS,
  RUBRICA_CRITICA,
  type Contact,
  type CrmTask,
  type InboxItem,
  type ItemDaRubrica,
  type LetterToqueId,
} from "./types";

/**
 * AJUSTES DE CADA AGENTE (docs/AQUARIO-INTERATIVO.md, etapa 3): a camada que o
 * console grava por cima dos padrões de `REGRAS_CARTA` e do ritmo de envio. Fica
 * em `OutboundState.ajustes` (o singleton de estado, relido sob o lock por quem
 * grava). Módulo PURO.
 *
 * - `regrasEfetivas(ajustes)` devolve as regras que TODO consumidor usa
 *   (revisor, prompt da API, instruções da fila, crítica, plano das cartas,
 *   lembrete da TAY). Sem ajuste gravado, o resultado é idêntico ao padrão.
 * - Todo valor passa pelos limites (zod): fora do limite, o campo é ignorado e
 *   vale o padrão. Nada aqui liga envio desligado nem retoma pausa.
 * - Cada mudança entra no histórico ({em, por, agente, campo, antes, depois})
 *   e pode ser desfeita (voltar a um valor anterior ou restaurar o padrão).
 *
 * PROVISÓRIO até a calibragem final (Luigi e Alicia), como o próprio REGRAS_CARTA.
 */

export type AgenteAjustavel = "verbo" | "mira" | "garimpo" | "trato" | "mork";

/** Casos citáveis (tabela "Os casos, já sem nome de cliente" do GUIA-VOZ-V3; o v4 usa os mesmos). */
export const CASOS_CITAVEIS = [
  "galpão",
  "calculadora-fretes",
  "portal-compras",
  "loja-marcas",
  "ficha-medica",
  "rastreabilidade",
  "auditoria-documentos",
  "imobiliaria-propria",
] as const;
export type CasoCitavel = (typeof CASOS_CITAVEIS)[number];

export const FORMAS_DE_PEDIDO = LETTER_ATRIBUTOS.pedido;
export type FormaDePedido = (typeof FORMAS_DE_PEDIDO)[number];

export const TONS = ["caloroso", "direto", "misto"] as const;
export type Tom = (typeof TONS)[number];

export const ITENS_RUBRICA = Object.keys(RUBRICA_CRITICA) as ItemDaRubrica[];

/** Teto fixo de horário das cartas (08:00 a 18:00) e o máximo da caixa. */
export const HORARIO_MIN = 8 * 60;
export const HORARIO_MAX = 18 * 60;
export const TETO_MAXIMO_DA_CAIXA = 80;

/* ─── Valores gravados (todos opcionais: ausente = padrão) ─────────────────── */

/** 12:00 em minutos: janela que começa antes é "da manhã". */
export const MEIO_DIA = 12 * 60;

const minutos = z.number().int().min(HORARIO_MIN).max(HORARIO_MAX);
const janela = z
  .object({ ligada: z.boolean(), inicio: minutos, fim: minutos })
  .refine((j) => j.fim - j.inicio >= 30, { message: "a janela precisa de pelo menos 30 minutos" });

export const ajustesSchema = z.object({
  verbo: z
    .object({
      t1Max: z.number().int().min(80).max(150).optional(),
      t1Aviso: z.number().int().min(80).max(150).optional(),
      pedidos: z.array(z.enum(FORMAS_DE_PEDIDO)).min(1).optional(),
      casosDesligados: z.array(z.enum(CASOS_CITAVEIS)).optional(),
      tom: z.enum(TONS).optional(),
    })
    .partial()
    .optional(),
  mira: z
    .object({
      corte: z.number().min(5).max(9).optional(),
      pesos: z
        .partialRecord(z.enum(ITENS_RUBRICA as [ItemDaRubrica, ...ItemDaRubrica[]]), z.number().min(0.5).max(2))
        .optional(),
    })
    .partial()
    .optional(),
  garimpo: z
    .object({ mesesNoticia: z.number().int().min(3).max(24).optional() })
    .partial()
    .optional(),
  trato: z
    .object({ prazoHoras: z.number().int().min(4).max(168).optional(), lembrete: z.boolean().optional() })
    .partial()
    .optional(),
  mork: z
    .object({
      teto: z.number().int().min(5).max(TETO_MAXIMO_DA_CAIXA).optional(),
      // Manhã termina até 12:00 e tarde começa a partir de 12:00 (logo, manhã.fim <= tarde.início): a regra
      // "sexta só de manhã" e a divisão da cota do dia dependem de saber qual janela é qual.
      manha: janela.refine((j) => j.fim <= MEIO_DIA, { message: "a janela da manhã termina até 12:00" }).optional(),
      tarde: janela
        .refine((j) => j.inicio >= MEIO_DIA, { message: "a janela da tarde começa a partir de 12:00" })
        .optional(),
      /** Dias da semana com envio (1 = segunda ... 5 = sexta). */
      dias: z.array(z.number().int().min(1).max(5)).min(1).optional(),
    })
    .partial()
    .optional(),
});

export type AjustesValores = z.infer<typeof ajustesSchema>;

export interface EntradaDoHistorico {
  em: string;
  por: string;
  agente: AgenteAjustavel;
  campo: string;
  /** undefined = padrão. */
  antes?: unknown;
  depois?: unknown;
}

export interface AjustesDoTime {
  versao: number;
  valores: AjustesValores;
  historico: EntradaDoHistorico[];
  atualizadoEm?: string;
}

export const AJUSTES_VAZIOS: AjustesDoTime = { versao: 0, valores: {}, historico: [] };

const MAX_HISTORICO = 40;

/* ─── Regras efetivas ─────────────────────────────────────────────────────── */

/** Uma janela como o console a grava (minutos do dia), com o interruptor. */
export interface JanelaAjustada {
  ligada: boolean;
  inicio: number;
  fim: number;
}

export interface JanelaEfetiva {
  startMin: number;
  endMin: number;
}

export interface RegrasEfetivas {
  palavras: Record<LetterToqueId, PalavrasDoToque>;
  /** Formas de pedido aceitas (atributo `pedido` da carta). */
  pedidosPermitidos: readonly FormaDePedido[];
  casosDesligados: readonly CasoCitavel[];
  /** Ausente = o prompt não fala de tom (comportamento padrão). */
  tom?: Tom;
  corteCritica: number;
  pesosRubrica: Record<ItemDaRubrica, number>;
  mesesNoticia: number;
  prazoClassificarHoras: number;
  lembreteClassificar: boolean;
  envio: {
    /** Teto do console; o efetivo é o menor entre ele, o do .env.local e a rampa. */
    teto?: number;
    /**
     * A janela da manhã e a da tarde gravadas no console (com `ligada`). Ausente = aquela janela vem do
     * .env.local (ou do padrão): ver `janelasComAjustes`. Antes, gravar UMA das duas trocava também a
     * outra por um horário fixo, sem mostrar em lugar nenhum.
     */
    manha?: JanelaAjustada;
    tarde?: JanelaAjustada;
    /** Dias com envio (1 = segunda ... 5 = sexta). */
    dias: readonly number[];
  };
  /** Algum ajuste valendo (para o selo "provisório" e os logs). */
  ajustado: boolean;
}

function palavrasPadrao(): Record<LetterToqueId, PalavrasDoToque> {
  const p = REGRAS_CARTA.palavras;
  return { t1: { ...p.t1 }, t2: { ...p.t2 }, t3: { ...p.t3 }, t4: { ...p.t4 } };
}

export const REGRAS_PADRAO: RegrasEfetivas = Object.freeze({
  palavras: palavrasPadrao(),
  pedidosPermitidos: [...FORMAS_DE_PEDIDO],
  casosDesligados: [],
  corteCritica: 7,
  pesosRubrica: Object.fromEntries(ITENS_RUBRICA.map((i) => [i, 1])) as Record<ItemDaRubrica, number>,
  mesesNoticia: 12,
  prazoClassificarHoras: 24,
  lembreteClassificar: false,
  envio: { dias: [1, 2, 3, 4, 5] },
  ajustado: false,
}) as RegrasEfetivas;

/** Lê o que veio do store campo a campo: valor fora do limite cai sozinho (vale o padrão). */
export function valoresValidos(cru: unknown): AjustesValores {
  if (!cru || typeof cru !== "object") return {};
  const out: Record<string, Record<string, unknown>> = {};
  const formas = ajustesSchema.shape;
  for (const agente of Object.keys(formas) as Array<keyof typeof formas>) {
    const bloco = (cru as Record<string, unknown>)[agente];
    if (!bloco || typeof bloco !== "object") continue;
    const forma = (formas[agente] as z.ZodOptional<z.ZodObject<z.ZodRawShape>>).unwrap();
    for (const [campo, valor] of Object.entries(bloco)) {
      const esquema = forma.shape[campo];
      if (!esquema) continue;
      const lido = (esquema as z.ZodType).safeParse(valor);
      if (lido.success && lido.data !== undefined) (out[agente] ??= {})[campo] = lido.data;
    }
  }
  return out as AjustesValores;
}

/** As regras que valem agora: o padrão com os ajustes válidos por cima. */
export function regrasEfetivas(ajustes?: Pick<AjustesDoTime, "valores"> | null): RegrasEfetivas {
  const v = valoresValidos(ajustes?.valores);
  const palavras = palavrasPadrao();
  const t1Max = v.verbo?.t1Max ?? palavras.t1.max;
  // Guia v4 (t1 de 80 a 130): um aviso salvo no v3 abaixo do mínimo novo deixa de valer (vale o padrão).
  const avisoSalvo = v.verbo?.t1Aviso;
  const avisoValido = avisoSalvo !== undefined && avisoSalvo >= palavras.t1.min ? avisoSalvo : undefined;
  const t1Aviso = Math.min(avisoValido ?? palavras.t1.aviso ?? t1Max, t1Max);
  palavras.t1 = { ...palavras.t1, max: t1Max, aviso: t1Aviso };

  const pesos = { ...REGRAS_PADRAO.pesosRubrica, ...(v.mira?.pesos ?? {}) } as Record<ItemDaRubrica, number>;
  return {
    palavras,
    pedidosPermitidos: v.verbo?.pedidos ?? [...FORMAS_DE_PEDIDO],
    casosDesligados: v.verbo?.casosDesligados ?? [],
    ...(v.verbo?.tom ? { tom: v.verbo.tom } : {}),
    corteCritica: v.mira?.corte ?? REGRAS_PADRAO.corteCritica,
    pesosRubrica: pesos,
    mesesNoticia: v.garimpo?.mesesNoticia ?? REGRAS_PADRAO.mesesNoticia,
    prazoClassificarHoras: v.trato?.prazoHoras ?? REGRAS_PADRAO.prazoClassificarHoras,
    lembreteClassificar: v.trato?.lembrete ?? false,
    envio: {
      ...(v.mork?.teto !== undefined ? { teto: v.mork.teto } : {}),
      ...(v.mork?.manha ? { manha: v.mork.manha } : {}),
      ...(v.mork?.tarde ? { tarde: v.mork.tarde } : {}),
      dias: v.mork?.dias ? [...new Set(v.mork.dias)].sort() : [1, 2, 3, 4, 5],
    },
    ajustado: Object.values(v).some((bloco) => bloco && Object.keys(bloco).length > 0),
  };
}

/**
 * As janelas que valem: as do ambiente (`base`) com SÓ a janela gravada no console por cima. Gravar a
 * manhã troca (ou desliga) as janelas do ambiente que começam antes de 12:00 e deixa as da tarde como
 * estão, e vice-versa. Se nada sobrar (as duas desligadas, ou a única que existia), valem as do ambiente:
 * desligar o envio não é por aqui, é na CLI.
 */
export function janelasComAjustes(
  base: ReadonlyArray<JanelaEfetiva>,
  envio: Pick<RegrasEfetivas["envio"], "manha" | "tarde">,
): JanelaEfetiva[] {
  if (!envio.manha && !envio.tarde) return [...base];
  const doConsole = (j: JanelaAjustada): JanelaEfetiva[] => (j.ligada ? [{ startMin: j.inicio, endMin: j.fim }] : []);
  const manha = envio.manha ? doConsole(envio.manha) : base.filter((j) => j.startMin < MEIO_DIA);
  const tarde = envio.tarde ? doConsole(envio.tarde) : base.filter((j) => j.startMin >= MEIO_DIA);
  const juntas = [...manha, ...tarde];
  return juntas.length === 0 ? [...base] : juntas;
}

/** Teto do dia que o plano usa: o menor entre o do .env.local e o do console (a rampa vem depois). */
export function tetoEfetivo(tetoDoEnv: number, regras: RegrasEfetivas): number {
  return regras.envio.teto === undefined ? tetoDoEnv : Math.min(tetoDoEnv, regras.envio.teto);
}

/* ─── Gravar, desfazer, restaurar ─────────────────────────────────────────── */

export const CAMPOS: Record<AgenteAjustavel, readonly string[]> = {
  verbo: ["t1Max", "t1Aviso", "pedidos", "casosDesligados", "tom"],
  mira: ["corte", "pesos"],
  garimpo: ["mesesNoticia"],
  trato: ["prazoHoras", "lembrete"],
  mork: ["teto", "manha", "tarde", "dias"],
};

function igual(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Grava (ou, com `valor` undefined, tira) um ajuste. Valida pelo limite: fora
 * dele, lança com a mensagem do zod. Mudança de verdade entra no histórico.
 */
export function aplicarAjuste(
  atual: AjustesDoTime | undefined,
  mudanca: { agente: AgenteAjustavel; campo: string; valor: unknown; por: string; agora: Date },
): AjustesDoTime {
  const base = atual ?? AJUSTES_VAZIOS;
  const { agente, campo } = mudanca;
  if (!CAMPOS[agente]?.includes(campo)) throw new Error(`Ajuste desconhecido: ${agente}.${campo}.`);
  const forma = (ajustesSchema.shape[agente] as z.ZodOptional<z.ZodObject<z.ZodRawShape>>).unwrap();
  if (mudanca.valor !== undefined) {
    const lido = (forma.shape[campo] as z.ZodType).safeParse(mudanca.valor);
    if (!lido.success || lido.data === undefined) {
      throw new Error(`Valor fora do limite para ${campo}: ${lido.success ? "vazio" : lido.error.issues[0]?.message}.`);
    }
  }
  const valores = valoresValidos(base.valores) as Record<string, Record<string, unknown>>;
  const antes = valores[agente]?.[campo];
  if (igual(antes, mudanca.valor)) return base;
  const bloco = { ...(valores[agente] ?? {}) };
  if (mudanca.valor === undefined) delete bloco[campo];
  else bloco[campo] = mudanca.valor;
  const novos = { ...valores, [agente]: bloco };
  if (Object.keys(bloco).length === 0) delete novos[agente];
  const em = mudanca.agora.toISOString();
  return {
    versao: base.versao + 1,
    valores: novos as AjustesValores,
    historico: [
      ...base.historico,
      {
        em,
        por: mudanca.por,
        agente,
        campo,
        ...(antes !== undefined ? { antes } : {}),
        ...(mudanca.valor !== undefined ? { depois: mudanca.valor } : {}),
      },
    ].slice(-MAX_HISTORICO),
    atualizadoEm: em,
  };
}

/** O valor atual de um campo (undefined = padrão). */
export function valorAtual(ajustes: AjustesDoTime | undefined, agente: AgenteAjustavel, campo: string): unknown {
  return (valoresValidos(ajustes?.valores) as Record<string, Record<string, unknown>>)[agente]?.[campo];
}

/* ─── Rótulos ─────────────────────────────────────────────────────────────── */

export const ROTULO_DO_CAMPO: Record<string, string> = {
  "verbo.t1Max": "teto do t1",
  "verbo.t1Aviso": "alvo do t1",
  "verbo.pedidos": "formas de pedido",
  "verbo.casosDesligados": "casos desligados",
  "verbo.tom": "tom",
  "mira.corte": "nota de corte",
  "mira.pesos": "pesos da rubrica",
  "garimpo.mesesNoticia": "notícia recente",
  "trato.prazoHoras": "prazo para classificar",
  "trato.lembrete": "lembrete no Hoje",
  "mork.teto": "teto diário",
  "mork.manha": "janela da manhã",
  "mork.tarde": "janela da tarde",
  "mork.dias": "dias de envio",
};

export function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

const DIAS = ["", "seg", "ter", "qua", "qui", "sex"];

/** Um valor em texto curto, para o diário e o histórico ("120", "09:00 a 11:30", "padrão"). */
export function descreverValor(agente: AgenteAjustavel, campo: string, valor: unknown): string {
  if (valor === undefined) return "padrão";
  const chave = `${agente}.${campo}`;
  if (chave === "mork.manha" || chave === "mork.tarde") {
    const j = valor as { ligada: boolean; inicio: number; fim: number };
    return j.ligada ? `${hhmm(j.inicio)} a ${hhmm(j.fim)}` : "desligada";
  }
  if (chave === "mork.dias") return (valor as number[]).map((d) => DIAS[d]).join(", ");
  if (chave === "trato.prazoHoras") return `${valor} h`;
  if (chave === "garimpo.mesesNoticia") return `${valor} meses`;
  if (chave === "trato.lembrete") return valor ? "ligado" : "desligado";
  if (chave === "mira.pesos") {
    return Object.entries(valor as Record<string, number>)
      .map(([k, n]) => `${k} ${String(n).replace(".", ",")}`)
      .join(", ");
  }
  if (Array.isArray(valor)) return valor.length === 0 ? "nenhum" : valor.join(", ");
  if (typeof valor === "number") return String(valor).replace(".", ",");
  return String(valor);
}

/** Frase do diário: "Luigi ajustou NIX: teto do t1 120 → 110". */
export function fraseDoAjuste(
  quem: string,
  nomeDoAgente: string,
  agente: AgenteAjustavel,
  campo: string,
  antes: unknown,
  depois: unknown,
  padrao?: unknown,
): string {
  const rotulo = ROTULO_DO_CAMPO[`${agente}.${campo}`] ?? campo;
  const de =
    antes === undefined && padrao !== undefined
      ? descreverValor(agente, campo, padrao)
      : descreverValor(agente, campo, antes);
  const para =
    depois === undefined && padrao !== undefined
      ? `${descreverValor(agente, campo, padrao)} (padrão)`
      : descreverValor(agente, campo, depois);
  return `${quem} ajustou ${nomeDoAgente}: ${rotulo} ${de} → ${para}`;
}

/** O valor padrão de um campo (para mostrar "120 (padrão)" e para o diário). */
export function valorPadrao(agente: AgenteAjustavel, campo: string): unknown {
  const p = REGRAS_PADRAO;
  switch (`${agente}.${campo}`) {
    case "verbo.t1Max":
      return p.palavras.t1.max;
    case "verbo.t1Aviso":
      return p.palavras.t1.aviso;
    case "verbo.pedidos":
      return [...p.pedidosPermitidos];
    case "verbo.casosDesligados":
      return [];
    case "verbo.tom":
      return undefined;
    case "mira.corte":
      return p.corteCritica;
    case "mira.pesos":
      return { ...p.pesosRubrica };
    case "garimpo.mesesNoticia":
      return p.mesesNoticia;
    case "trato.prazoHoras":
      return p.prazoClassificarHoras;
    case "trato.lembrete":
      return false;
    case "mork.manha":
      return { ligada: true, inicio: 9 * 60, fim: 11 * 60 + 30 };
    case "mork.tarde":
      return { ligada: true, inicio: 14 * 60, fim: 16 * 60 + 30 };
    case "mork.dias":
      return [1, 2, 3, 4, 5];
    default:
      return undefined;
  }
}

/* ─── Para os consumidores ────────────────────────────────────────────────── */

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

/** O caso citado numa referência de `fatosUsados` ("caso: galpão" → "galpão"), se for um dos citáveis. */
export function casoDaReferencia(ref: string): CasoCitavel | undefined {
  const m = /^\s*caso\s*:\s*(.+)$/i.exec(ref);
  const rotulo = semAcento(m ? m[1]! : /galp[aã]o/i.test(ref) ? "galpao" : "");
  if (!rotulo) return undefined;
  return CASOS_CITAVEIS.find((c) => semAcento(c) === rotulo || rotulo.startsWith(semAcento(c)));
}

/** Problemas da carta frente aos ajustes do NIX (caso desligado citado, forma de pedido desligada). */
export function problemasDosAjustes(
  letter: { fatosUsados?: readonly string[]; atributos?: Record<string, string> },
  regras: RegrasEfetivas,
): string[] {
  const out: string[] = [];
  const desligados = new Set(regras.casosDesligados);
  for (const ref of letter.fatosUsados ?? []) {
    const caso = casoDaReferencia(ref);
    if (caso && desligados.has(caso)) out.push(`cita o caso "${caso}", desligado nos ajustes do NIX`);
  }
  const pedido = letter.atributos?.pedido;
  if (pedido && !(regras.pedidosPermitidos as readonly string[]).includes(pedido)) {
    out.push(`pedido "${pedido}" está desligado nos ajustes do NIX`);
  }
  return out;
}

/** Linhas extras para o prompt e para as instruções da fila (vazio sem ajuste: o texto padrão não muda). */
export function linhasDosAjustes(regras: RegrasEfetivas): string[] {
  const out: string[] = [];
  if (regras.casosDesligados.length > 0) {
    out.push(`Não cite estes casos (desligados nos ajustes): ${regras.casosDesligados.join(", ")}.`);
  }
  if (regras.pedidosPermitidos.length < FORMAS_DE_PEDIDO.length) {
    out.push(`Formas de pedido aceitas (atributo "pedido"): ${regras.pedidosPermitidos.join(", ")}.`);
  }
  if (regras.tom) {
    const tom: Record<Tom, string> = {
      caloroso: "Tom preferido: caloroso, próximo, sem perder a objetividade.",
      direto: "Tom preferido: direto, sem rodeio, frases curtas.",
      misto: "Tom preferido: misto, direto na abertura e caloroso no pedido.",
    };
    out.push(tom[regras.tom]);
  }
  return out;
}

/* ─── Lembrete da TAY ─────────────────────────────────────────────────────── */

/**
 * Lembrete no Hoje para resposta que passou do prazo sem classificação (ajuste
 * da TAY). Uma tarefa por resposta (`ref` "classificar:<inboxId>"): se já existe,
 * aberta ou feita, não cria de novo. Sem e-mail no título.
 */
export function lembretesDeClassificacao(input: {
  inbox: readonly InboxItem[];
  tasks: readonly CrmTask[];
  contacts: readonly Contact[];
  regras: Pick<RegrasEfetivas, "lembreteClassificar" | "prazoClassificarHoras">;
  agora: Date;
  hojeKey: string;
  novoId: () => string;
}): CrmTask[] {
  if (!input.regras.lembreteClassificar) return [];
  const refs = new Set(input.tasks.map((t) => t.ref).filter(Boolean));
  const contatos = new Map(input.contacts.map((c) => [c.id, c]));
  const prazoMs = input.regras.prazoClassificarHoras * 3_600_000;
  const out: CrmTask[] = [];
  for (const item of input.inbox) {
    if (item.tipo !== "resposta" || item.classificacao) continue;
    if (input.agora.getTime() - Date.parse(item.recebidaEm) < prazoMs) continue;
    const ref = `classificar:${item.id}`;
    if (refs.has(ref)) continue;
    refs.add(ref);
    const contato = contatos.get(item.contactId);
    const nome = contato?.nome.trim().split(/\s+/)[0] || "contato";
    const empresa = contato?.empresa?.trim();
    out.push({
      id: input.novoId(),
      titulo: `Classificar a resposta de ${nome}${empresa ? ` (${empresa})` : ""}: passou de ${input.regras.prazoClassificarHoras} h`,
      contactId: item.contactId,
      dueDate: input.hojeKey,
      status: "aberta",
      origin: "regra",
      createdBy: "sistema",
      createdAt: input.agora.toISOString(),
      ref,
    });
  }
  return out;
}
