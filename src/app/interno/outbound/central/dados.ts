import { campaigns } from "@/content/outbound";
import { databaseUrl, getSqlClient, openStore } from "@/lib/outbound/store";
import { DEFAULT_STATE } from "@/lib/outbound/store-common";
import { abrirLeitura } from "@/lib/outbound/store-leitura";
import type {
  AgentActivity,
  CaixaEstado,
  CampaignRuntime,
  Company,
  Contact,
  Deal,
  Enrollment,
  ImportBatch,
  InboxItem,
  Letter,
  OutboundEvent,
  OutboundState,
  Pesquisa,
  Reply,
  SendRecord,
  Suppression,
  WorkspaceSettings,
} from "@/lib/outbound/types";
import { campanhasDaTela, defaultWorkspaceSettings, demoDir, type DashboardData } from "../data";

/**
 * Leitura enxuta da Central (só leitura). Medido em 2026-12-09 no Neon: a
 * leitura de TODAS as coleções (`loadDashboardData`) levava de 2 a 2,6 s com rede
 * boa (e até 49 s com rede ruim), e o `custom` dos contatos (o "Sobre" e o perfil
 * do LinkedIn que o Clay manda) era quase metade dos bytes.
 *
 * Aqui:
 * 1. Só as coleções que a Central usa (sem notas, tarefas, demandas e briefings).
 * 2. Três consultas em paralelo, com o `custom` dos contatos sem os campos
 *    de perfil (a Central nunca mostra; a prévia do e-mail usa só abertura, gancho
 *    e colegas). Os eventos vêm só os mais recentes (a linha do tempo mostra 400 no máximo).
 * 3. No banco, o resultado fica em memória e só é lido de novo quando a versão
 *    da leitura muda (store-leitura.ts): a auto-atualização de 30 s confere um
 *    arquivo local e, sem novidade, não faz consulta nenhuma. Até 2026-12-16 ela
 *    relia o banco a cada 20 s com a tela aberta, o que ajudou a estourar a cota.
 *    No store em arquivo (demo, dev sem banco) a leitura é local e não tem memória.
 */

/** Campos do `custom` do contato que só servem para escrever carta, nunca para a Central. */
export const CUSTOM_PESADO = [
  "summary",
  "summarize linkedin profile",
  "headline",
  "notas_enriquecimento",
  "enrich person",
  "company table data",
] as const;

/** Eventos mais recentes lidos (a linha do tempo mostra no máximo 400 itens). */
export const EVENTOS_RECENTES = 1000;

const COLECOES = [
  "contacts",
  "enrollments",
  "sends",
  "suppressions",
  "replies",
  "campaigns",
  "imports",
  "deals",
  "agentActivities",
  "settings",
  "letters",
  "inbox",
  "caixa",
  "pesquisas",
  "companies",
] as const;

type Colecao = (typeof COLECOES)[number];

export interface CentralData extends DashboardData {
  companies: Company[];
  pesquisas: Pesquisa[];
  /** Quando a fonte foi conferida pela última vez (ISO): no banco, a última conferência das impressões. */
  lidoEm: string;
  /** O banco não respondeu na última conferência: o que está na tela é a memória, sem conferir desde `desde`. */
  semConferir?: { desde: string; erro: string };
  /** true = servido da memória, sem esperar o banco. */
  deCache: boolean;
  /** Quanto a leitura levou (ms), só quando foi à fonte. */
  leituraMs: number | null;
}

type Lido = Omit<CentralData, "lidoEm" | "deCache" | "leituraMs" | "isDemo" | "semConferir">;

function montar(p: {
  contacts: Contact[];
  enrollments: Enrollment[];
  sends: SendRecord[];
  suppressions: Suppression[];
  replies: Reply[];
  events: OutboundEvent[];
  runtimes: CampaignRuntime[];
  imports: ImportBatch[];
  state: DashboardData["state"];
  deals: Deal[];
  agentActivities: AgentActivity[];
  settings: WorkspaceSettings[];
  letters: Letter[];
  inbox: InboxItem[];
  caixa: CaixaEstado[];
  pesquisas: Pesquisa[];
  companies: Company[];
}): Lido {
  return {
    defs: [...campaigns].sort((a, b) => a.slug.localeCompare(b.slug)),
    contacts: p.contacts,
    enrollments: p.enrollments,
    sends: p.sends,
    suppressions: p.suppressions,
    replies: p.replies,
    events: p.events,
    runtimes: p.runtimes,
    imports: p.imports,
    state: p.state,
    deals: p.deals,
    // A Central não lê notas, tarefas, demandas nem briefings: ficam fora da leitura.
    notes: [],
    tasks: [],
    demands: [],
    briefings: [],
    // Nem os ensinamentos (etapa 5 do Aquário): a ficha do NIX e da MIRA mostra o resto.
    ensinamentos: [],
    temporadas: [],
    agentActivities: p.agentActivities,
    settings: p.settings[0] ?? defaultWorkspaceSettings(),
    letters: p.letters,
    inbox: p.inbox,
    caixa: p.caixa,
    pesquisas: p.pesquisas,
    companies: p.companies,
  };
}

/** Os pedaços que a Central lê do banco: cada coleção dela, os eventos recentes e o estado. */
const PEDACOS = [...COLECOES, "#events", "#state"] as const;
type Pedaco = (typeof PEDACOS)[number];

/**
 * Lê do banco SÓ os pedaços pedidos (os que mudaram). Três consultas em paralelo no pior caso (envios,
 * contatos, o resto): no Neon cada consulta corre numa conexão HTTP própria, e as duas coleções maiores
 * não esperam uma a outra.
 */
async function lerPedacos(quais: readonly Pedaco[]): Promise<Map<Pedaco, unknown>> {
  const sql = getSqlClient();
  const pedir = new Set(quais);
  const resto = COLECOES.filter((c) => c !== "sends" && c !== "contacts" && pedir.has(c));
  const [envios, contatos, outros, eventos, estado] = await Promise.all([
    pedir.has("sends")
      ? sql.query<{ data: unknown }>("SELECT data FROM outbound_documents WHERE collection = 'sends' ORDER BY seq")
      : null,
    pedir.has("contacts")
      ? sql.query<{ data: unknown }>(
          `SELECT jsonb_set(data, '{custom}', COALESCE(data->'custom', '{}'::jsonb) - $1::text[]) AS data
             FROM outbound_documents WHERE collection = 'contacts' ORDER BY seq`,
          [CUSTOM_PESADO],
        )
      : null,
    resto.length > 0
      ? sql.query<{ collection: Colecao; data: unknown }>(
          "SELECT collection, data FROM outbound_documents WHERE collection = ANY($1) ORDER BY collection, seq",
          [resto],
        )
      : null,
    pedir.has("#events")
      ? sql.query<{ data: OutboundEvent }>(
          "SELECT data FROM (SELECT seq, data FROM outbound_events ORDER BY seq DESC LIMIT $1) e ORDER BY seq",
          [EVENTOS_RECENTES],
        )
      : null,
    pedir.has("#state") ? openStore().state() : null,
  ]);
  const lidos = new Map<Pedaco, unknown>();
  if (envios)
    lidos.set(
      "sends",
      envios.map((d) => d.data),
    );
  if (contatos)
    lidos.set(
      "contacts",
      contatos.map((d) => d.data),
    );
  if (outros) {
    // Coleção pedida e sem linha nenhuma é uma coleção vazia, não uma que faltou ler.
    const por = new Map<Colecao, unknown[]>(resto.map((c) => [c, []]));
    for (const d of outros) por.get(d.collection)?.push(d.data);
    for (const [colecao, linhas] of por) lidos.set(colecao, linhas);
  }
  if (eventos)
    lidos.set(
      "#events",
      eventos.map((e) => e.data),
    );
  if (estado) lidos.set("#state", estado);
  return lidos;
}

function montarDosPedacos(por: ReadonlyMap<Pedaco, unknown>): Lido {
  const de = <T>(c: Pedaco) => (por.get(c) ?? []) as T[];
  return montar({
    contacts: de<Contact>("contacts"),
    enrollments: de<Enrollment>("enrollments"),
    sends: de<SendRecord>("sends"),
    suppressions: de<Suppression>("suppressions"),
    replies: de<Reply>("replies"),
    events: de<OutboundEvent>("#events"),
    runtimes: de<CampaignRuntime>("campaigns"),
    imports: de<ImportBatch>("imports"),
    state: (por.get("#state") as OutboundState | undefined) ?? DEFAULT_STATE,
    deals: de<Deal>("deals"),
    agentActivities: de<AgentActivity>("agentActivities"),
    settings: de<WorkspaceSettings>("settings"),
    letters: de<Letter>("letters"),
    inbox: de<InboxItem>("inbox"),
    caixa: de<CaixaEstado>("caixa"),
    pesquisas: de<Pesquisa>("pesquisas"),
    companies: de<Company>("companies"),
  });
}

async function lerDoBanco(): Promise<Lido> {
  return montarDosPedacos(await lerPedacos(PEDACOS));
}

async function lerDeArquivos(dir?: string): Promise<Lido> {
  const store = openStore(dir);
  const [
    contacts,
    enrollments,
    sends,
    suppressions,
    replies,
    events,
    runtimes,
    imports,
    state,
    deals,
    agentActivities,
    settings,
    letters,
    inbox,
    caixa,
    pesquisas,
    companies,
  ] = await Promise.all([
    store.contacts(),
    store.enrollments(),
    store.sends(),
    store.suppressions(),
    store.replies(),
    store.events(),
    store.campaignRuntimes(),
    store.imports(),
    store.state(),
    store.deals(),
    store.agentActivities(),
    store.workspaceSettings(),
    store.letters(),
    store.inbox(),
    store.caixaEstado(),
    store.pesquisas(),
    store.companies(),
  ]);
  return montar({
    contacts,
    enrollments,
    sends,
    suppressions,
    replies,
    events: events.slice(-EVENTOS_RECENTES),
    runtimes,
    imports,
    state,
    deals,
    agentActivities,
    settings,
    letters,
    inbox,
    caixa,
    pesquisas,
    companies,
  });
}

/** Leitura direta, sem cache (o script de medição usa esta). */
export async function lerCentralSemCache(isDemo: boolean): Promise<Lido> {
  if (isDemo) return lerDeArquivos(demoDir());
  return databaseUrl() ? lerDoBanco() : lerDeArquivos();
}

// No globalThis: o `next dev` recarrega módulos a cada edição e a memória sobrevive a isso.
const guardado = globalThis as typeof globalThis & {
  /** Cada pedaço com a impressão digital do banco de quando foi lido. */
  __centralPedacos?: Map<Pedaco, { impressao: string; dados: unknown }>;
  __centralLido?: Lido | null;
  __centralLendo?: Promise<number> | null;
};

/**
 * Do banco só o PEDAÇO que mudou. Antes, qualquer mudança (o batimento do vigia regrava `caixa` a cada
 * 30 min) fazia a Central reler as 15 coleções. Agora cada pedaço guarda a impressão digital dele e só
 * é lido de novo quando ela muda. Uma leitura por vez: quem chega no meio espera e confere de novo.
 */
async function lerComMemoria(): Promise<{ lido: Lido; ms: number | null }> {
  const leitura = abrirLeitura();
  const pedacos = (guardado.__centralPedacos ??= new Map());
  for (let volta = 0; ; volta += 1) {
    if (guardado.__centralLendo) await guardado.__centralLendo.catch(() => undefined);
    const impressoes = await leitura.impressoes();
    const mudaram = PEDACOS.filter((p) => pedacos.get(p)?.impressao !== (impressoes.get(p) ?? ""));
    if (mudaram.length === 0 && guardado.__centralLido) return { lido: guardado.__centralLido, ms: null };
    // Outro pedido começou a ler enquanto este conferia: espera por ele e confere de novo.
    if (guardado.__centralLendo && volta < 3) continue;
    const t0 = performance.now();
    const promessa: Promise<number> = lerPedacos(mudaram)
      .then((lidos) => {
        for (const p of mudaram) pedacos.set(p, { impressao: impressoes.get(p) ?? "", dados: lidos.get(p) ?? [] });
        guardado.__centralLido = montarDosPedacos(new Map(PEDACOS.map((p) => [p, pedacos.get(p)?.dados])));
        return Math.round(performance.now() - t0);
      })
      .finally(() => {
        if (guardado.__centralLendo === promessa) guardado.__centralLendo = null;
      });
    guardado.__centralLendo = promessa;
    const ms = await promessa;
    return { lido: guardado.__centralLido as Lido, ms };
  }
}

/** Dados da Central: da memória quando há banco e nada mudou, direto do arquivo na demo e sem banco. */
export async function carregarCentral(isDemo: boolean): Promise<CentralData> {
  if (isDemo || !databaseUrl()) {
    const t0 = performance.now();
    const bruto = await lerCentralSemCache(isDemo);
    // Demo: só as campanhas com atividade no store do demo (o registro traz a copy real da operação).
    const lido = isDemo ? { ...bruto, defs: campanhasDaTela(true, bruto) } : bruto;
    return {
      ...lido,
      isDemo,
      lidoEm: new Date().toISOString(),
      deCache: false,
      leituraMs: Math.round(performance.now() - t0),
    };
  }
  const r = await lerComMemoria();
  const situacao = abrirLeitura().situacao();
  return {
    // Cópia: a página pode ordenar ou mexer sem estragar o que está guardado.
    ...structuredClone(r.lido),
    isDemo: false,
    // A hora em que o BANCO foi conferido pela última vez, não a hora do pedido: em modo econômico (ou com
    // o banco fora) a tela precisa dizer desde quando o que ela mostra não é conferido.
    lidoEm: new Date(situacao.conferidoEm || Date.now()).toISOString(),
    ...(situacao.falha
      ? { semConferir: { desde: new Date(situacao.falha.desde).toISOString(), erro: situacao.falha.erro } }
      : {}),
    deCache: r.ms === null,
    leituraMs: r.ms,
  };
}

/**
 * Depois de gravar pela Central: a próxima leitura confere o banco de qualquer jeito. Os pedaços ficam:
 * só o que a gravação mudou é lido de novo.
 */
export function invalidarCentral(): void {
  if (databaseUrl()) abrirLeitura().forcar();
}
