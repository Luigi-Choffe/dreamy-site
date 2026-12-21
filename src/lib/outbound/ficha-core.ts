import { empresaDoContato } from "./cartas-core";
import type { PausaDasCartas } from "./cartas-envio";
import { localParts } from "./config";
import { mapaDePesquisa, noticiaRecente } from "./pesquisa";
import { cadeiraDaDemanda } from "./team-bi";
import type { SeatSlug } from "./team";
import type {
  AgentActivity,
  Company,
  Contact,
  CrmTask,
  Demand,
  InboxItem,
  Letter,
  LetterStatus,
  Pesquisa,
  Reply,
} from "./types";
import { TOQUE_PREVIO_KIND } from "./toque-previo";

/**
 * FICHA VIVA do Aquário (docs/AQUARIO-INTERATIVO.md, etapa 1): o que cada
 * cadeira tem nas mãos, calculado de dados REAIS do store. Módulo PURO e sem
 * PII: devolve contagens, médias, datas e textos curtos já limpos (nunca e-mail,
 * nunca nome de lead). Quem chama (o shell do console) junta com o env e manda
 * para o painel.
 */

const DIA_MS = 86_400_000;
const SEMANA_MS = 7 * DIA_MS;

const fmtNum = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const fmtInt = new Intl.NumberFormat("pt-BR");

export interface NumeroDaFicha {
  rotulo: string;
  /** Já formatado ("7,4", "12", "3 de 20", "nunca"). */
  valor: string;
  /** Linha fina embaixo (contexto, período). */
  detalhe?: string;
  /** Verde só para o que está vivo agora. */
  vivo?: boolean;
}

/* ─── Fila da cadeira ─────────────────────────────────────────────────────── */

export interface ItemDaFila {
  id: string;
  title: string;
  status: "pendente" | "em_andamento";
  priority: "normal" | "alta";
  /** Dias desde a criação (inteiro, 0 = hoje). */
  idadeDias: number;
}

/**
 * Demandas ABERTAS desta cadeira: a escolhida na atribuição do Aquário ou, sem
 * ela, a especialidade do kind (o mesmo mapa do BI, `cadeiraDaDemanda`). Ordem: alta primeiro, depois em andamento, depois a mais antiga.
 */
export function filaDaCadeira(slug: SeatSlug, demands: readonly Demand[], now: Date): ItemDaFila[] {
  return demands
    .filter((d) => (d.status === "pendente" || d.status === "em_andamento") && cadeiraDaDemanda(d) === slug)
    .map((d) => ({
      id: d.id,
      title: d.title,
      status: d.status as ItemDaFila["status"],
      priority: d.priority,
      idadeDias: Math.max(0, Math.floor((now.getTime() - Date.parse(d.createdAt)) / DIA_MS)),
    }))
    .sort(
      (a, b) =>
        Number(b.priority === "alta") - Number(a.priority === "alta") ||
        Number(b.status === "em_andamento") - Number(a.status === "em_andamento") ||
        b.idadeDias - a.idadeDias,
    );
}

/* ─── NIX: cartas ─────────────────────────────────────────────────────────── */

/** Lote real mais recente (pela carta mais nova), ignorando cartas simuladas de calibragem. */
export function ultimoLoteReal(letters: readonly Letter[]): string | undefined {
  let lote: string | undefined;
  let mais = "";
  for (const l of letters) {
    if (l.simulada === true) continue;
    if (l.createdAt > mais) {
      mais = l.createdAt;
      lote = l.lote;
    }
  }
  return lote;
}

export interface NumerosDoNix {
  numeros: NumeroDaFicha[];
  lote?: string;
  reprovadas: number;
}

export function numerosDoNix(letters: readonly Letter[]): NumerosDoNix {
  const reais = letters.filter((l) => l.simulada !== true);
  const porStatus: Record<LetterStatus, number> = { draft: 0, aprovada: 0, enviada: 0, reprovada: 0 };
  for (const l of reais) porStatus[l.status] += 1;
  const lote = ultimoLoteReal(reais);
  const notas = reais.filter((l) => l.lote === lote && typeof l.notaFinal === "number").map((l) => l.notaFinal!);
  const media = notas.length > 0 ? notas.reduce((s, n) => s + n, 0) / notas.length : undefined;
  return {
    lote,
    reprovadas: porStatus.reprovada,
    numeros: [
      {
        rotulo: "Cartas escritas",
        valor: fmtInt.format(reais.length),
        detalhe: `${porStatus.draft} em rascunho · ${porStatus.aprovada} aprovadas · ${porStatus.enviada} enviadas`,
      },
      {
        rotulo: "Nota do revisor",
        valor: media === undefined ? "sem nota" : fmtNum.format(media),
        detalhe: lote ? `média do lote ${lote}` : "nenhum lote real ainda",
      },
      {
        rotulo: "Reprovadas",
        valor: fmtInt.format(porStatus.reprovada),
        detalhe: porStatus.reprovada > 0 ? "esperando reescrita" : "nada para reescrever",
      },
    ],
  };
}

/* ─── THAO: pesquisa de empresas ──────────────────────────────────────────── */

export interface NumerosDoThao {
  numeros: NumeroDaFicha[];
  /** Até 6 empresas de contatos ativos ainda sem pesquisa (nome da empresa, nunca de pessoa). */
  semPesquisa: Array<{ empresa: string; contatos: number }>;
}

export function numerosDoThao(input: {
  contacts: readonly Contact[];
  companies: readonly Company[];
  pesquisas: readonly Pesquisa[];
  now: Date;
  /** Meses que contam como "notícia recente": o ajuste salvo na ficha (padrão 12). */
  mesesNoticia?: number;
}): NumerosDoThao {
  const meses = input.mesesNoticia ?? 12;
  const mapa = mapaDePesquisa({
    contacts: input.contacts,
    companies: input.companies,
    pesquisas: input.pesquisas,
    empresaDoContato: (c) => empresaDoContato(c, input.companies),
  });
  const com = mapa.empresas.filter((e) => e.fatos > 0);
  const sem = mapa.empresas.filter((e) => e.fatos === 0);
  const dominios = new Set(com.map((e) => e.dominio));
  const comNoticia = input.pesquisas.filter(
    (p) =>
      dominios.has(p.dominio) && p.fatos.some((f) => f.fonte === "noticia" && noticiaRecente(f.data, input.now, meses)),
  ).length;
  const ultima = input.pesquisas.reduce((m, p) => (p.atualizadoEm > m ? p.atualizadoEm : m), "");
  return {
    semPesquisa: sem.slice(0, 6).map((e) => ({ empresa: e.empresa, contatos: e.contatos })),
    numeros: [
      {
        rotulo: "Empresas pesquisadas",
        valor: fmtInt.format(com.length),
        detalhe: `de ${fmtInt.format(mapa.empresas.length)} com contato ativo`,
      },
      { rotulo: "Sem pesquisa", valor: fmtInt.format(sem.length), detalhe: "sem fato para o gancho" },
      { rotulo: "Com notícia recente", valor: fmtInt.format(comNoticia), detalhe: `gancho dos últimos ${meses} meses` },
      {
        rotulo: "Última pesquisa",
        valor: ultima ? diasAtras(ultima, input.now) : "nunca",
        detalhe: ultima ? ultima.slice(0, 10) : "nenhuma gravada",
      },
    ],
  };
}

/* ─── TAY: respostas e toques ─────────────────────────────────────────────── */

export function numerosDaTay(input: {
  inbox: readonly InboxItem[];
  replies: readonly Reply[];
  tasks: readonly CrmTask[];
  now: Date;
  utcOffset: string;
}): NumeroDaFicha[] {
  const { now } = input;
  const respostas = input.inbox.filter((i) => i.tipo === "resposta");
  const semClasse = respostas.filter((i) => !i.classificacao).length;
  const desde = now.getTime() - SEMANA_MS;
  // Respostas da semana: o que o vigia leu + o que foi registrado à mão (sem a origem na caixa).
  const daSemana =
    respostas.filter((i) => Date.parse(i.recebidaEm) >= desde).length +
    input.replies.filter((r) => !r.inboxId && r.classification !== "ooo" && Date.parse(r.receivedAt) >= desde).length;
  const tempos = respostas
    .filter((i) => i.classificadaEm)
    .map((i) => (Date.parse(i.classificadaEm!) - Date.parse(i.recebidaEm)) / 3_600_000)
    .filter((h) => Number.isFinite(h) && h >= 0);
  const media = tempos.length > 0 ? tempos.reduce((s, h) => s + h, 0) / tempos.length : undefined;
  const hoje = localParts(now, input.utcOffset).date;
  const toques = input.tasks.filter(
    (t) => t.kind === TOQUE_PREVIO_KIND && t.status === "aberta" && t.dueDate <= hoje,
  ).length;
  return [
    {
      rotulo: "Sem classificação",
      valor: fmtInt.format(semClasse),
      detalhe: semClasse > 0 ? "lidas pelo vigia, esperando a TAY" : "caixa em dia",
      vivo: semClasse > 0,
    },
    { rotulo: "Respostas da semana", valor: fmtInt.format(daSemana), detalhe: "últimos 7 dias" },
    {
      rotulo: "Tempo até classificar",
      valor:
        media === undefined
          ? "sem dado"
          : media < 1
            ? "< 1 h"
            : media < 48
              ? `${fmtInt.format(Math.round(media))} h`
              : `${fmtNum.format(media / 24)} dias`,
      detalhe: media === undefined ? "nenhuma classificada pela caixa" : `média de ${tempos.length}`,
    },
    { rotulo: "Toques do LinkedIn", valor: fmtInt.format(toques), detalhe: "abertos para hoje" },
  ];
}

/* ─── MIRA: crítica ───────────────────────────────────────────────────────── */

/** Lote com a crítica mais recente (cartas reais). */
export function ultimoLoteCriticado(letters: readonly Letter[]): string | undefined {
  let lote: string | undefined;
  let mais = "";
  for (const l of letters) {
    if (l.simulada === true || !l.critica) continue;
    if (l.critica.em > mais) {
      mais = l.critica.em;
      lote = l.lote;
    }
  }
  return lote;
}

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Palavras de ramo que aparecem em nome de empresa e em qualquer frase: sozinhas, não identificam ninguém. */
const PALAVRA_DE_RAMO = new Set(
  "grupo holding brasil nacional industria industrias comercio servicos solucoes sistemas tecnologia consultoria engenharia construtora construcoes incorporadora transportes transportadora logistica distribuidora alimentos hotel hoteis saude energia ltda".split(
    " ",
  ),
);

/**
 * Tira do texto o nome e o sobrenome do contato e o nome da empresa (o "apagaria"
 * é frase livre do crítico e pode citar a pessoa). Troca por reticências.
 */
export function semNomes(texto: string, contato: Pick<Contact, "nome" | "sobrenome" | "empresa"> | undefined): string {
  if (!contato) return texto.trim();
  // Nome e sobrenome: toda parte com 3 letras ou mais. Empresa: só as partes que a identificam (palavra de
  // ramo como "construtora" ou "transportes" é texto comum, e sumia de frases que não citavam ninguém).
  const pessoa = [contato.nome, contato.sobrenome].flatMap((p) => (p ?? "").split(/\s+/));
  const empresa = (contato.empresa ?? "").split(/\s+/).filter((p) => !PALAVRA_DE_RAMO.has(semAcento(p).toLowerCase()));
  const partes = [...pessoa, ...empresa].map((p) => p.replace(/[^\p{L}\p{N}'-]/gu, "")).filter((p) => p.length >= 3);
  let out = texto;
  for (const p of partes) {
    // Limite de palavra que entende acento: o `\b` do JavaScript só conhece ASCII, e "José" ou "Ângela"
    // (letra acentuada na ponta) passavam inteiros.
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");
    out = out.replace(re, "…");
  }
  return out
    .replace(/(…\s*)+/g, "… ")
    .replace(/\s+/g, " ")
    .trim();
}

const CORTE_DA_MIRA = 7;

export interface NotaDoLote {
  letterId: string;
  empresa: string;
  nota: number;
  apagaria?: string;
}

export interface NumerosDaMira {
  numeros: NumeroDaFicha[];
  lote?: string;
  /** Notas do lote, da menor para a maior (empresa, nunca pessoa), para a lista curta do painel. */
  notas: NotaDoLote[];
}

/** Traço mais comum: a frase que mais se repete (normalizada); sem repetição, a da pior nota. */
export function tracoMaisComum(itens: ReadonlyArray<{ nota: number; apagaria?: string }>): string | undefined {
  const com = itens.filter((i) => (i.apagaria ?? "").trim() !== "");
  if (com.length === 0) return undefined;
  const chave = (s: string) =>
    semAcento(s.toLowerCase())
      .replace(/[^a-z0-9 ]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const contagem = new Map<string, { n: number; texto: string }>();
  for (const i of com) {
    const k = chave(i.apagaria!);
    const atual = contagem.get(k);
    if (atual) atual.n += 1;
    else contagem.set(k, { n: 1, texto: i.apagaria!.trim() });
  }
  const top = [...contagem.values()].sort((a, b) => b.n - a.n)[0]!;
  if (top.n > 1) return top.texto;
  return [...com].sort((a, b) => a.nota - b.nota)[0]!.apagaria!.trim();
}

function cortar(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`;
}

export function numerosDaMira(input: {
  letters: readonly Letter[];
  contacts: readonly Contact[];
  /** O corte da crítica: o ajuste salvo na ficha (padrão 7). */
  corte?: number;
}): NumerosDaMira {
  // Os números da ficha seguem o ajuste salvo NELA: antes o corte era fixo em 7 mesmo com outro gravado.
  const corte = input.corte ?? CORTE_DA_MIRA;
  const lote = ultimoLoteCriticado(input.letters);
  const contatos = new Map(input.contacts.map((c) => [c.id, c]));
  const doLote = input.letters.filter((l) => l.lote === lote && l.simulada !== true && l.critica);
  const notas: NotaDoLote[] = doLote
    .map((l) => {
      const contato = contatos.get(l.contactId);
      const apagaria = l.critica!.apagaria?.trim();
      return {
        letterId: l.id,
        empresa: (contato?.empresa ?? "").trim() || "empresa sem nome",
        nota: l.critica!.nota,
        apagaria: apagaria ? cortar(semNomes(apagaria, contato), 120) : undefined,
      };
    })
    .sort((a, b) => a.nota - b.nota);
  const media = notas.length > 0 ? notas.reduce((s, n) => s + n.nota, 0) / notas.length : undefined;
  const abaixo = notas.filter((n) => n.nota < corte).length;
  const traco = tracoMaisComum(notas);
  return {
    lote,
    notas,
    numeros: [
      {
        rotulo: "Nota média",
        valor: media === undefined ? "sem crítica" : fmtNum.format(media),
        detalhe: lote ? `lote ${lote}, ${notas.length} cartas` : "nenhum lote criticado",
      },
      {
        rotulo: `Abaixo de ${String(corte).replace(".", ",")}`,
        valor: fmtInt.format(abaixo),
        detalhe: abaixo > 0 ? "com sugestão de reescrita" : "nada para reescrever",
      },
      {
        rotulo: "O que mais faria apagar",
        valor: traco ? cortar(traco, 90) : "nada registrado",
      },
    ],
  };
}

/* ─── ZED: plataforma ─────────────────────────────────────────────────────── */

export function numerosDoZed(demands: readonly Demand[], now: Date): NumeroDaFicha[] {
  const daCadeira = demands.filter((d) => cadeiraDaDemanda(d) === "forja");
  const abertas = daCadeira.filter((d) => d.status === "pendente" || d.status === "em_andamento").length;
  const concluidas = daCadeira.filter(
    (d) => d.status === "concluida" && d.doneAt && now.getTime() - Date.parse(d.doneAt) <= SEMANA_MS,
  ).length;
  return [
    { rotulo: "Demandas abertas", valor: fmtInt.format(abertas), detalhe: "plataforma e operação", vivo: abertas > 0 },
    { rotulo: "Concluídas na semana", valor: fmtInt.format(concluidas), detalhe: "últimos 7 dias" },
  ];
}

/* ─── MORK: ritmo das cartas e a trava de pausa ───────────────────────────── */

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/**
 * Próxima janela de cartas: "agora, até 11:30", "hoje às 14:00" ou "próximo dia
 * útil às 09:00". `hoje` são as janelas que valem HOJE (já com a regra do dia, ex.:
 * sexta só de manhã; vazio em fim de semana); `padrao`, as configuradas.
 */
export function proximaJanela(
  hoje: ReadonlyArray<{ startMin: number; endMin: number }>,
  now: Date,
  utcOffset: string,
  padrao: ReadonlyArray<{ startMin: number; endMin: number }> = hoje,
): string {
  const { minutesOfDay } = localParts(now, utcOffset);
  const ordenadas = [...hoje].sort((a, b) => a.startMin - b.startMin);
  const atual = ordenadas.find((j) => minutesOfDay >= j.startMin && minutesOfDay < j.endMin);
  if (atual) return `agora, até ${hhmm(atual.endMin)}`;
  const depois = ordenadas.find((j) => j.startMin > minutesOfDay);
  if (depois) return `hoje às ${hhmm(depois.startMin)}`;
  const primeira = [...padrao].sort((a, b) => a.startMin - b.startMin)[0];
  return primeira ? `próximo dia útil às ${hhmm(primeira.startMin)}` : "sem janela configurada";
}

/** O motivo do plano em uma linha curta (sem o comando e os parênteses longos). */
export function bloqueioCurto(bloqueio: string | undefined): string | undefined {
  if (!bloqueio) return undefined;
  const curto = bloqueio.split(/[:(]/)[0]!.trim();
  return cortar(curto, 70);
}

export function numerosDoMork(input: {
  usadosHoje: number;
  teto: number;
  janela: string;
  /** `OUTBOUND_CARTAS_ATIVO` ligado no .env.local. */
  ativo: boolean;
  armada: boolean;
  pausa?: PausaDasCartas;
  /** Motivo de nada sair agora (o mesmo do dry-run), se houver. */
  bloqueio?: string;
}): NumeroDaFicha[] {
  const envio = input.pausa ? "pausado" : input.ativo ? "ligado" : "desligado";
  return [
    {
      rotulo: "Cartas hoje",
      valor: `${fmtInt.format(input.usadosHoje)} de ${fmtInt.format(input.teto)}`,
      detalhe: "enviadas pela caixa / teto do dia",
    },
    {
      rotulo: "Próxima janela",
      valor: input.janela,
      // A pausa tem bloco próprio na ficha; aqui só os outros motivos, em uma linha.
      detalhe: input.pausa ? undefined : bloqueioCurto(input.bloqueio),
    },
    {
      rotulo: "Envio de cartas",
      valor: envio,
      detalhe: input.pausa ? `por ${input.pausa.por}` : input.ativo ? "OUTBOUND_CARTAS_ATIVO=1" : "trava do .env.local",
      vivo: envio === "ligado",
    },
    { rotulo: "Automação", valor: input.armada ? "armada" : "desarmada", vivo: input.armada },
  ];
}

/* ─── Últimas entregas: diário por cadeira ────────────────────────────────── */

/** Pistas do texto, na ordem: a primeira que bate decide (crítica e resposta antes de carta; carta antes de lista). */
const PISTAS: Array<[RegExp, SeatSlug]> = [
  [/cr[ií]tic|leitor c[eé]tic|abaixo de 7|rubrica/i, "mira"],
  [/respost|classific|follow|linkedin|toque|caixa/i, "trato"],
  [/carta|lote|revisor|reda[cç]|copy|calibr/i, "verbo"],
  [/pesquis|gancho|not[ií]cia|\bICP\b|lista|clay|import/i, "garimpo"],
  [/console|plataforma|teste|deploy|cli\b/i, "forja"],
];

/** De que cadeira é um registro do diário: pela demanda ligada, pela resposta, pelas pistas do texto; senão, MORK. */
export function cadeiraDaAtividade(a: AgentActivity, demands: readonly Demand[]): SeatSlug {
  if (a.refs?.demandId) {
    const d = demands.find((x) => x.id === a.refs!.demandId);
    if (d) return cadeiraDaDemanda(d);
  }
  if (a.refs?.replyId) return "trato";
  for (const [re, slug] of PISTAS) if (re.test(a.summary)) return slug;
  return "mork";
}

export interface EntregaDaFicha {
  id: string;
  summary: string;
  at: string;
  /** Caminho no console onde o trabalho está (sem o "?demo=1"; quem desenha acrescenta). */
  href: string;
}

const CASA_DA_CADEIRA: Record<SeatSlug, string> = {
  mork: "/interno/outbound/mork",
  verbo: "/interno/outbound/calibrar",
  garimpo: "/interno/outbound/contatos",
  trato: "/interno/outbound/respostas",
  forja: "/interno/outbound/demandas",
  mira: "/interno/outbound/calibrar",
};

function hrefDaAtividade(a: AgentActivity, slug: SeatSlug): string {
  if (a.refs?.demandId) return "/interno/outbound/demandas";
  if (a.refs?.replyId) return "/interno/outbound/respostas";
  if (a.refs?.contactId) return `/interno/outbound/contatos/${a.refs.contactId}`;
  if (a.refs?.campaignSlug) return `/interno/outbound/${a.refs.campaignSlug}`;
  return CASA_DA_CADEIRA[slug];
}

/** As últimas entregas da cadeira no diário (até `limite`), mais recente primeiro. */
export function entregasDaCadeira(
  slug: SeatSlug,
  activities: readonly AgentActivity[],
  demands: readonly Demand[],
  limite = 4,
): EntregaDaFicha[] {
  return [...activities]
    .filter((a) => cadeiraDaAtividade(a, demands) === slug)
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, limite)
    .map((a) => ({ id: a.id, summary: a.summary, at: a.at, href: hrefDaAtividade(a, slug) }));
}

/* ─── Util ────────────────────────────────────────────────────────────────── */

function diasAtras(iso: string, now: Date): string {
  const dias = Math.floor((now.getTime() - Date.parse(iso)) / DIA_MS);
  if (!Number.isFinite(dias) || dias < 0) return "hoje";
  if (dias === 0) return "hoje";
  if (dias === 1) return "ontem";
  return `há ${dias} dias`;
}
