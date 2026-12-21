import { campaigns } from "@/content/outbound";
import { databaseUrl, getSqlClient, openStore } from "@/lib/outbound/store";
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
  Pesquisa,
  Reply,
  SendRecord,
  Suppression,
  WorkspaceSettings,
} from "@/lib/outbound/types";
import { defaultWorkspaceSettings, demoDir, type DashboardData } from "../data";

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
  /** Quando o dado foi lido da fonte (ISO). */
  lidoEm: string;
  /** true = servido da memória, sem esperar o banco. */
  deCache: boolean;
  /** Quanto a leitura levou (ms), só quando foi à fonte. */
  leituraMs: number | null;
}

type Lido = Omit<CentralData, "lidoEm" | "deCache" | "leituraMs" | "isDemo">;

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

async function lerDoBanco(): Promise<Lido> {
  const sql = getSqlClient();
  // Três consultas em paralelo (envios, contatos, o resto): no Neon cada consulta
  // corre numa conexão HTTP própria, e as duas coleções maiores não esperam uma a outra.
  const resto = COLECOES.filter((c) => c !== "sends" && c !== "contacts");
  const [envios, contatos, outros, eventos, estado] = await Promise.all([
    sql.query<{ data: unknown }>("SELECT data FROM outbound_documents WHERE collection = 'sends' ORDER BY seq"),
    sql.query<{ data: unknown }>(
      `SELECT jsonb_set(data, '{custom}', COALESCE(data->'custom', '{}'::jsonb) - $1::text[]) AS data
         FROM outbound_documents WHERE collection = 'contacts' ORDER BY seq`,
      [CUSTOM_PESADO],
    ),
    sql.query<{ collection: Colecao; data: unknown }>(
      "SELECT collection, data FROM outbound_documents WHERE collection = ANY($1) ORDER BY collection, seq",
      [resto],
    ),
    sql.query<{ data: OutboundEvent }>(
      "SELECT data FROM (SELECT seq, data FROM outbound_events ORDER BY seq DESC LIMIT $1) e ORDER BY seq",
      [EVENTOS_RECENTES],
    ),
    openStore().state(),
  ]);
  const docs = [
    ...envios.map((d) => ({ collection: "sends" as const, data: d.data })),
    ...contatos.map((d) => ({ collection: "contacts" as const, data: d.data })),
    ...outros,
  ];
  const por = Object.fromEntries(COLECOES.map((c) => [c, [] as unknown[]])) as Record<Colecao, unknown[]>;
  for (const d of docs) por[d.collection]?.push(d.data);
  return montar({
    contacts: por.contacts as Contact[],
    enrollments: por.enrollments as Enrollment[],
    sends: por.sends as SendRecord[],
    suppressions: por.suppressions as Suppression[],
    replies: por.replies as Reply[],
    events: eventos.map((e) => e.data),
    runtimes: por.campaigns as CampaignRuntime[],
    imports: por.imports as ImportBatch[],
    state: estado,
    deals: por.deals as Deal[],
    agentActivities: por.agentActivities as AgentActivity[],
    settings: por.settings as WorkspaceSettings[],
    letters: por.letters as Letter[],
    inbox: por.inbox as InboxItem[],
    caixa: por.caixa as CaixaEstado[],
    pesquisas: por.pesquisas as Pesquisa[],
    companies: por.companies as Company[],
  });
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

interface Guardado {
  versao: number;
  lido: Lido;
  ms: number;
}

// No globalThis: o `next dev` recarrega módulos a cada edição e a memória sobrevive a isso.
const guardado = globalThis as typeof globalThis & {
  __centralLido?: Guardado | null;
  __centralLendo?: { versao: number; promessa: Promise<Guardado> } | null;
};

/** Do banco só quando a versão mudou; pedidos simultâneos da mesma versão dividem uma leitura. */
async function lerComMemoria(): Promise<{ lido: Lido; ms: number | null }> {
  const versao = await abrirLeitura().versao();
  const tem = guardado.__centralLido;
  if (tem?.versao === versao) return { lido: tem.lido, ms: null };
  if (guardado.__centralLendo?.versao !== versao) {
    const t0 = performance.now();
    const promessa = lerDoBanco()
      .then((lido) => {
        const novo = { versao, lido, ms: Math.round(performance.now() - t0) };
        // Invalidação no meio (gravação pela própria Central) descarta esta leitura.
        if (guardado.__centralLendo?.promessa === promessa) guardado.__centralLido = novo;
        return novo;
      })
      .finally(() => {
        if (guardado.__centralLendo?.promessa === promessa) guardado.__centralLendo = null;
      });
    guardado.__centralLendo = { versao, promessa };
  }
  const lido = await guardado.__centralLendo.promessa;
  return { lido: lido.lido, ms: lido.ms };
}

/** Dados da Central: da memória quando há banco e nada mudou, direto do arquivo na demo e sem banco. */
export async function carregarCentral(isDemo: boolean): Promise<CentralData> {
  if (isDemo || !databaseUrl()) {
    const t0 = performance.now();
    const lido = await lerCentralSemCache(isDemo);
    return {
      ...lido,
      isDemo,
      lidoEm: new Date().toISOString(),
      deCache: false,
      leituraMs: Math.round(performance.now() - t0),
    };
  }
  const r = await lerComMemoria();
  return {
    // Cópia: a página pode ordenar ou mexer sem estragar o que está guardado.
    ...structuredClone(r.lido),
    isDemo: false,
    // Conferido agora: a versão acabou de ser checada, então o dado está em dia.
    lidoEm: new Date().toISOString(),
    deCache: r.ms === null,
    leituraMs: r.ms,
  };
}

/** Depois de gravar pela Central: a próxima leitura vai ao banco. */
export function invalidarCentral(): void {
  guardado.__centralLido = null;
  guardado.__centralLendo = null;
}
