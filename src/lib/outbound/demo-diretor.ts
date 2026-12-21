import { empresaDoDemo } from "./demo-nomes";
import type { SeatSlug } from "./team";

/**
 * DIRETOR DO DEMO: a encenação contínua do Aquário em `?demo=1`.
 *
 * O simulador (`demo-vivo.ts`) mexe nos NÚMEROS do store de demonstração; o
 * diretor cuida do PALCO: uma linha de montagem em que os seis trabalham ao
 * mesmo tempo. O THAO pesquisa e passa o dossiê, o NIX escreve, a MIRA dá nota
 * (ou devolve), o MORK aprova e o envelope sai; respostas entram, o TAY
 * classifica e, quando há interesse, o MORK marca a reunião. O ZED mantém a
 * casa. Quem está sem fila faz um serviço secundário: ninguém fica parado.
 *
 * PURO: sem DOM, sem relógio, sem Math.random. `avancar(estado, dt)` devolve o
 * estado novo. Vive só no navegador, nunca grava nada e só é ligado pelo modo
 * demonstração (o Aquário real continua mostrando apenas trabalho real).
 * Tudo é inventado: empresas "... Demo" (demo-nomes.ts) e primeiros nomes comuns.
 */

export const CADEIRAS: readonly SeatSlug[] = ["mork", "verbo", "garimpo", "trato", "forja", "mira"];

/** De onde e para onde as peças viajam: entre agentes ou pelas portas do palco. */
export type Porta = "entrada" | "acoes";
export type Lugar = SeatSlug | Porta;

export type TipoDePeca = "dossie" | "carta" | "nota" | "volta" | "resposta" | "reuniao" | "aviso";

export interface Item {
  empresa: string;
  pessoa: string;
  nota?: string;
  /** Carta que a MIRA já devolveu uma vez: na segunda leitura ela passa. */
  revista?: boolean;
  interessado?: boolean;
  /** Reunião que EXISTE no store do demo: o dia e a hora que a festa mostra. */
  quando?: string;
  tipo: "dossie" | "carta" | "resposta" | "reuniao";
}

/** Uma reunião marcada no store do demo (pelo simulador), para o palco encenar. */
export interface ReuniaoDoStore {
  empresa: string;
  quando: string;
}

export interface Viagem {
  id: number;
  peca: TipoDePeca;
  de: Lugar;
  para: Lugar;
  saiuEm: number;
  chegaEm: number;
  /** Texto curto desenhado na peça (a nota da MIRA). */
  rotulo?: string;
  item?: Item;
}

export interface Tarefa {
  id: number;
  /** O que o crachá mostra: "escrevendo", "pesquisando"... */
  verbo: string;
  inicio: number;
  fim: number;
  acao: "pesquisar" | "escrever" | "criticar" | "aprovar" | "marcar" | "classificar" | "servico";
  item?: Item;
}

export interface Fala {
  id: number;
  texto: string;
  ate: number;
}

export interface LinhaDoFeed {
  id: number;
  quem: SeatSlug;
  para?: SeatSlug;
  texto: string;
  em: number;
}

export interface Festa {
  id: number;
  empresa: string;
  quando: string;
  ate: number;
}

/**
 * Contas internas da encenação (ritmo da linha, para os testes do diretor). NÃO vão para a tela: os
 * números do painel são os do store do demo, que o simulador move. Antes o painel somava estas contas ao
 * número do servidor, e o palco e os números contavam histórias diferentes (o diretor "marcava" reuniões
 * que não existiam no Pipeline).
 */
export interface Contagem {
  contatos: number;
  respostas: number;
  enviados: number;
  reunioes: number;
  tarefas: number;
}

export interface EstadoDoDiretor {
  t: number;
  rng: number;
  seq: number;
  empresa: number;
  tarefas: Record<SeatSlug, Tarefa | null>;
  livreEm: Record<SeatSlug, number>;
  filas: Record<SeatSlug, Item[]>;
  viagens: Viagem[];
  falas: Partial<Record<SeatSlug, Fala>>;
  feed: LinhaDoFeed[];
  contagem: Contagem;
  festa: Festa | null;
  proximaRespostaEm: number;
  respostas: number;
  /**
   * Reuniões que o SIMULADOR marcou no store do demo e o palco ainda não encenou (`anunciarReuniao`). O
   * diretor só comemora o que está aqui: a empresa da festa existe no Pipeline do demo.
   */
  reunioesDoStore: ReuniaoDoStore[];
}

export const FEED_MAX = 12;
/** Duração das viagens (ms): pela sinapse e pelos conectores laterais. */
export const VIAGEM_MS = 1500;
export const VIAGEM_PORTA_MS = 1900;
const FALA_MS = 3800;
const FESTA_MS = 6500;
const FILA_MAX = 3;
/** Tempo mínimo de um serviço antes de ceder à fila (o crachá não pisca). */
const SERVICO_MIN_MS = 1200;

const PESSOAS = ["Ana", "Bruno", "Camila", "Daniel", "Helena", "Igor", "Juliana", "Lucas", "Marina", "Otávio", "Sofia"];
const QUANDO = ["amanhã, 10h", "quinta, 14h", "sexta, 9h30", "segunda, 11h", "terça, 16h"];

const GANCHOS = ["abriu unidade nova", "lançou um produto", "está contratando", "dobrou a operação", "saiu no jornal"];
const DEVOLUCOES = ["Essa abre genérica", "Tem cara de anúncio", "O pedido veio cedo", "Falta quem escreve"];
const ELOGIOS = ["Essa parece gente", "Ideia forte, passa", "Curta e certeira", "Eu responderia"];

/** Serviço de quem está sem fila: verbo do crachá e, às vezes, o que conta ao terminar. */
const SERVICOS: Record<SeatSlug, Array<{ verbo: string; fala?: string; tarefa?: boolean }>> = {
  mork: [
    { verbo: "coordenando" },
    { verbo: "lendo o funil", fala: "Funil andando, segue o ritmo" },
    { verbo: "priorizando" },
  ],
  verbo: [{ verbo: "revisando" }, { verbo: "testando assuntos", fala: "Assunto curto ganhou de novo" }],
  garimpo: [{ verbo: "validando lista" }, { verbo: "filtrando cargos", fala: "Só decisor na lista" }],
  trato: [
    { verbo: "vigiando a caixa" },
    { verbo: "no LinkedIn", fala: "Toque feito no LinkedIn", tarefa: true },
    { verbo: "follow-ups", fala: "Follow-ups em dia", tarefa: true },
  ],
  forja: [
    { verbo: "rodando testes", fala: "Testes todos verdes", tarefa: true },
    { verbo: "checando entrega", fala: "Zero devolução na última hora" },
    { verbo: "afinando o painel", fala: "Painel no ar", tarefa: true },
    { verbo: "conferindo DNS", fala: "SPF, DKIM e DMARC ok", tarefa: true },
  ],
  mira: [{ verbo: "relendo o guia" }, { verbo: "comparando notas", fala: "Média do lote subiu" }],
};

class Sorteio {
  constructor(public estado: number) {}
  proximo(): number {
    this.estado = (Math.imul(this.estado, 1664525) + 1013904223) >>> 0;
    return this.estado / 4_294_967_296;
  }
  entre(min: number, max: number): number {
    return Math.round(min + this.proximo() * (max - min));
  }
  um<T>(lista: readonly T[]): T {
    return lista[Math.floor(this.proximo() * lista.length)] as T;
  }
  chance(p: number): boolean {
    return this.proximo() < p;
  }
}

function porCadeira<T>(valor: (slug: SeatSlug) => T): Record<SeatSlug, T> {
  return Object.fromEntries(CADEIRAS.map((s) => [s, valor(s)])) as Record<SeatSlug, T>;
}

/**
 * O palco já abre no meio do expediente: cada um com uma tarefa em curso e a
 * linha de montagem abastecida, para o primeiro quadro não mostrar ninguém parado.
 */
export function estadoInicial(semente = 46): EstadoDoDiretor {
  const item = (n: number, tipo: Item["tipo"], mais: Partial<Item> = {}): Item => ({
    empresa: empresaDoDemo(n),
    pessoa: PESSOAS[n % PESSOAS.length] as string,
    tipo,
    ...mais,
  });
  const tarefa = (id: number, verbo: string, fim: number, acao: Tarefa["acao"], it?: Item): Tarefa => ({
    id,
    verbo,
    inicio: 0,
    fim,
    acao,
    ...(it ? { item: it } : {}),
  });
  return {
    t: 0,
    rng: semente >>> 0,
    seq: 20,
    empresa: 112,
    tarefas: {
      garimpo: tarefa(1, "pesquisando", 3200, "pesquisar", item(112, "dossie")),
      verbo: tarefa(2, "escrevendo", 2100, "escrever", item(110, "dossie")),
      mira: tarefa(3, "lendo a carta", 1200, "criticar", item(108, "carta", { revista: true })),
      mork: tarefa(4, "aprovando", 700, "aprovar", item(107, "carta", { nota: "8,9" })),
      trato: tarefa(5, "vigiando a caixa", 4200, "servico"),
      forja: tarefa(6, "rodando testes", 5200, "servico"),
    },
    livreEm: porCadeira(() => 0),
    filas: { ...porCadeira<Item[]>(() => []), verbo: [item(111, "dossie")], mira: [item(109, "carta")] },
    viagens: [],
    falas: {},
    feed: [],
    contagem: { contatos: 0, respostas: 0, enviados: 0, reunioes: 0, tarefas: 0 },
    reunioesDoStore: [],
    festa: null,
    proximaRespostaEm: 5200,
    respostas: 0,
  };
}

/** No máximo estas reuniões esperando o palco: aba que ficou fechada não despeja uma fila de festas. */
const REUNIOES_NA_FILA = 2;

/**
 * O simulador marcou uma reunião no store do demo: entra na fila do palco. A próxima resposta que chega é
 * a dessa empresa, o TAY a classifica como interesse e o MORK marca a reunião, com festa. Puro.
 */
export function anunciarReuniao(antes: EstadoDoDiretor, reuniao: ReuniaoDoStore): EstadoDoDiretor {
  return { ...antes, reunioesDoStore: [...antes.reunioesDoStore, reuniao].slice(-REUNIOES_NA_FILA) };
}

/** Um passo da encenação. Puro: o estado recebido não é alterado. */
export function avancar(antes: EstadoDoDiretor, dt: number): EstadoDoDiretor {
  // Aba que dormiu volta de onde parou, sem despejar tudo o que teria acontecido.
  const t = antes.t + Math.max(0, Math.min(dt, 1000));
  const r = new Sorteio(antes.rng);
  const e: EstadoDoDiretor = {
    ...antes,
    t,
    tarefas: { ...antes.tarefas },
    livreEm: { ...antes.livreEm },
    filas: { ...antes.filas },
    viagens: antes.viagens,
    falas: antes.falas,
    feed: antes.feed,
    contagem: antes.contagem,
  };

  const id = () => (e.seq += 1);
  const enfileirar = (slug: SeatSlug, item: Item) => {
    // Reunião fura a fila: é a melhor notícia do dia.
    e.filas[slug] = item.tipo === "reuniao" ? [item, ...e.filas[slug]] : [...e.filas[slug], item];
  };
  const contar = (k: keyof Contagem) => {
    e.contagem = { ...e.contagem, [k]: e.contagem[k] + 1 };
  };
  const falar = (quem: SeatSlug, texto: string, para?: SeatSlug) => {
    e.falas = { ...e.falas, [quem]: { id: id(), texto, ate: t + FALA_MS } };
    e.feed = [...e.feed, { id: id(), quem, ...(para ? { para } : {}), texto, em: t }].slice(-FEED_MAX);
  };
  const registrar = (quem: SeatSlug, texto: string) => {
    e.feed = [...e.feed, { id: id(), quem, texto, em: t }].slice(-FEED_MAX);
  };
  const viajar = (peca: TipoDePeca, de: Lugar, para: Lugar, item?: Item, rotulo?: string) => {
    const dur = de === "entrada" || para === "acoes" ? VIAGEM_PORTA_MS : VIAGEM_MS;
    e.viagens = [
      ...e.viagens,
      {
        id: id(),
        peca,
        de,
        para,
        saiuEm: t,
        chegaEm: t + dur,
        ...(item ? { item } : {}),
        ...(rotulo ? { rotulo } : {}),
      },
    ];
  };

  /* 1. Chegadas. */
  const chegaram = e.viagens.filter((v) => v.chegaEm <= t);
  if (chegaram.length > 0) {
    e.viagens = e.viagens.filter((v) => v.chegaEm > t);
    for (const v of chegaram) {
      if (v.para === "acoes") {
        contar("enviados");
      } else if (v.de === "entrada" && v.item) {
        // A resposta entra pelo conector, passa pelo MORK e segue para o TAY.
        contar("respostas");
        viajar("resposta", "mork", "trato", v.item);
      } else if (v.item && v.para !== "entrada") {
        enfileirar(v.para, v.item);
      }
    }
  }

  /* 2. Tarefas que terminaram. */
  for (const slug of CADEIRAS) {
    const tarefa = e.tarefas[slug];
    if (!tarefa || tarefa.fim > t) continue;
    e.tarefas[slug] = null;
    e.livreEm[slug] = t + r.entre(250, 600);
    const item = tarefa.item;
    switch (tarefa.acao) {
      case "pesquisar": {
        if (!item) break;
        contar("contatos");
        viajar("dossie", "garimpo", "verbo", item);
        if (r.chance(0.6)) falar("garimpo", `${item.empresa} ${r.um(GANCHOS)}`, "verbo");
        break;
      }
      case "escrever": {
        if (!item) break;
        const refeita = item.tipo === "carta";
        viajar("carta", "verbo", "mira", { ...item, tipo: "carta" });
        if (refeita) falar("verbo", "Refiz a abertura, vê agora", "mira");
        else if (r.chance(0.5)) falar("verbo", `Carta para ${item.pessoa} pronta`, "mira");
        break;
      }
      case "criticar": {
        if (!item) break;
        if (!item.revista && r.chance(0.28)) {
          const nota = (5.4 + r.proximo() * 1.4).toFixed(1).replace(".", ",");
          viajar("volta", "mira", "verbo", { ...item, revista: true, nota }, nota);
          falar("mira", r.um(DEVOLUCOES), "verbo");
        } else {
          const nota = (8 + r.proximo() * 1.7).toFixed(1).replace(".", ",");
          viajar("nota", "mira", "mork", { ...item, nota }, nota);
          if (r.chance(0.55)) falar("mira", `${nota}. ${r.um(ELOGIOS)}`, "mork");
        }
        break;
      }
      case "aprovar": {
        if (!item) break;
        viajar("carta", "mork", "acoes", item);
        if (r.chance(0.35)) falar("mork", `Aprovada, saindo para ${item.pessoa}`);
        else registrar("mork", `E-mail enviado: ${item.empresa}`);
        break;
      }
      case "classificar": {
        if (!item) break;
        if (item.interessado) {
          falar("trato", `${item.empresa} quer conversar!`, "mork");
          viajar("reuniao", "trato", "mork", { ...item, tipo: "reuniao" });
        } else {
          falar("trato", r.um([`${item.pessoa} pediu para março`, `${item.pessoa} indicou a sócia`]), "mork");
          viajar("aviso", "trato", "mork");
          contar("tarefas");
        }
        break;
      }
      case "marcar": {
        if (!item) break;
        contar("reunioes");
        const quando = item.quando ?? r.um(QUANDO);
        e.festa = { id: id(), empresa: item.empresa, quando, ate: t + FESTA_MS };
        falar("mork", "Reunião marcada. Boa, time!");
        break;
      }
      case "servico": {
        const servico = SERVICOS[slug].find((s) => s.verbo === tarefa.verbo);
        if (servico?.tarefa) contar("tarefas");
        if (servico?.fala && r.chance(0.6)) falar(slug, servico.fala, slug === "mork" ? undefined : "mork");
        if (slug === "forja") viajar("aviso", "forja", "mork");
        break;
      }
    }
  }

  /* 3. Respostas chegando pela porta de entrada. */
  // Reunião esperando no store: a resposta dela não fica para depois.
  if (e.reunioesDoStore.length > 0 && e.proximaRespostaEm > t + 1200) e.proximaRespostaEm = t + 1200;
  if (t >= e.proximaRespostaEm) {
    e.respostas += 1;
    const n = 60 + ((e.respostas * 7) % 40);
    // Interesse (e reunião, e festa) só para o que o simulador marcou no store do demo: o que o palco
    // comemora existe no Pipeline. Sem reunião na fila, a resposta é das que viram tarefa.
    const [doStore, ...resto] = e.reunioesDoStore;
    if (doStore) e.reunioesDoStore = resto;
    viajar("resposta", "entrada", "mork", {
      empresa: doStore?.empresa ?? empresaDoDemo(n),
      pessoa: r.um(PESSOAS),
      tipo: "resposta",
      interessado: doStore !== undefined,
      ...(doStore ? { quando: doStore.quando } : {}),
    });
    e.proximaRespostaEm = t + r.entre(11_000, 19_000);
  }

  /* 4. Quem está livre pega o próximo da fila ou um serviço. */
  for (const slug of CADEIRAS) {
    // Chegou trabalho de verdade: o serviço secundário cede o lugar.
    const atual = e.tarefas[slug];
    if (atual?.acao === "servico" && e.filas[slug].length > 0 && t - atual.inicio >= SERVICO_MIN_MS) {
      e.tarefas[slug] = null;
    }
    if (e.tarefas[slug] || e.livreEm[slug] > t) continue;
    const comecar = (verbo: string, acao: Tarefa["acao"], dur: number, item?: Item) => {
      e.tarefas[slug] = { id: id(), verbo, inicio: t, fim: t + dur, acao, ...(item ? { item } : {}) };
    };
    const [proximo, ...resto] = e.filas[slug];
    if (proximo) {
      e.filas[slug] = resto;
      if (slug === "verbo") {
        if (proximo.tipo === "carta") comecar("reescrevendo", "escrever", r.entre(2600, 3600), proximo);
        else comecar("escrevendo", "escrever", r.entre(3600, 5200), proximo);
      } else if (slug === "mira") comecar("lendo a carta", "criticar", r.entre(2600, 4000), proximo);
      else if (slug === "trato") comecar("classificando", "classificar", r.entre(2400, 3200), proximo);
      else if (slug === "mork" && proximo.tipo === "reuniao")
        comecar("marcando reunião", "marcar", r.entre(1800, 2400), proximo);
      else if (slug === "mork") comecar("aprovando", "aprovar", r.entre(1300, 2100), proximo);
      continue;
    }
    if (slug === "garimpo" && e.filas.verbo.length < FILA_MAX) {
      e.empresa += 1;
      comecar("pesquisando", "pesquisar", r.entre(3200, 5000), {
        empresa: empresaDoDemo(e.empresa),
        pessoa: r.um(PESSOAS),
        tipo: "dossie",
      });
      continue;
    }
    // Serviço curto nas cadeiras da linha (a fila chega logo); mais longo no ZED e no TAY.
    const longo = slug === "forja" || slug === "trato";
    comecar(r.um(SERVICOS[slug]).verbo, "servico", longo ? r.entre(3800, 6000) : r.entre(1500, 2500));
  }

  /* 5. Vence o que tinha prazo. */
  const vivas = Object.entries(e.falas).filter(([, f]) => f.ate > t);
  if (vivas.length !== Object.keys(e.falas).length) e.falas = Object.fromEntries(vivas);
  if (e.festa && e.festa.ate <= t) e.festa = null;

  e.rng = r.estado;
  return e;
}

/** Quantos estão trabalhando (o cabeçalho do palco): o respiro curto entre duas tarefas conta. */
export function trabalhando(e: EstadoDoDiretor): number {
  return CADEIRAS.filter((s) => e.tarefas[s] !== null || e.livreEm[s] > e.t).length;
}
