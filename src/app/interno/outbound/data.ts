import path from "node:path";
import { campaigns } from "@/content/outbound";
import type { Ensinamento } from "@/lib/outbound/ensinar-core";
import type { TemporadaDoc } from "@/lib/outbound/temporada";
import { openStore } from "@/lib/outbound/store";
import { storeDeLeitura } from "@/lib/outbound/store-leitura";
import type {
  AgentActivity,
  AiBriefing,
  CampaignDefinition,
  CampaignRuntime,
  CaixaEstado,
  Company,
  Contact,
  CrmNote,
  CrmTask,
  Deal,
  Demand,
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

/**
 * Carregamento de dados do console (`/interno/outbound`).
 *
 * Modo demonstração: com `?demo=1`, o console lê `.outbound-demo/` (populado por
 * `pnpm outbound:demo`) em vez do store real — para ver a plataforma funcionando
 * antes da primeira lista. Os dados de demo são SIMULADOS e rotulados como tal
 * em toda página (selo DEMO no cabeçalho); nada ali é métrica real. Com o console
 * aberto, o simulador do demo vivo (src/lib/outbound/demo-vivo.ts) segue gerando
 * acontecimentos só neste store.
 */

export const DEMO_DIR_NAME = ".outbound-demo";

export function demoDir(): string {
  return path.join(process.cwd(), DEMO_DIR_NAME);
}

export type SearchParams = Record<string, string | string[] | undefined>;

export function demoRequested(searchParams: SearchParams): boolean {
  const value = searchParams.demo;
  return value === "1" || (Array.isArray(value) && value.includes("1"));
}

/** Preserva o modo demo na navegação interna do console. */
export function consoleHref(pathname: string, isDemo: boolean, extra?: Record<string, string>): string {
  const params = new URLSearchParams(extra);
  if (isDemo) params.set("demo", "1");
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/**
 * Para onde o chip de campanha leva. Slug que é campanha do registro abre a página dela; o que não é
 * (`cartas:<lote>` da carta única, `caixa` da resposta sem carta) não tem página: `/interno/outbound/<slug>`
 * caía no 404 do site. Esses levam às respostas da Central, que é onde a carta única aparece.
 */
export function hrefDaCampanha(slug: string, slugsDoRegistro: ReadonlySet<string>, isDemo: boolean): string {
  return slugsDoRegistro.has(slug)
    ? consoleHref(`/interno/outbound/${slug}`, isDemo)
    : `${consoleHref("/interno/outbound/central", isDemo)}#respostas`;
}

/** O nome que o chip mostra quando o slug não é campanha do registro ("cartas:piloto" vira "cartas · piloto"). */
export function rotuloDoSlug(slug: string): string {
  if (slug.startsWith("cartas:")) return `cartas · ${slug.slice("cartas:".length)}`;
  return slug === "caixa" ? "caixa de respostas" : slug;
}

/**
 * As campanhas que a tela mostra. No console real, o registro inteiro. No DEMO, só as que têm atividade no
 * store do demo (inscrição, envio ou aprovação): o registro traz as campanhas e a copy de verdade da
 * operação, e a demonstração, mostrada a clientes em potencial, as exibia inteiras em "Rascunhos".
 */
export function campanhasDaTela(
  isDemo: boolean,
  store: {
    enrollments: ReadonlyArray<{ campaignSlug: string }>;
    sends: ReadonlyArray<{ campaignSlug: string }>;
    runtimes: ReadonlyArray<{ slug: string }>;
  },
  registro: readonly CampaignDefinition[] = campaigns,
): CampaignDefinition[] {
  const ordenadas = [...registro].sort((a, b) => a.slug.localeCompare(b.slug));
  if (!isDemo) return ordenadas;
  const comAtividade = new Set([
    ...store.enrollments.map((e) => e.campaignSlug),
    ...store.sends.map((s) => s.campaignSlug),
    ...store.runtimes.map((r) => r.slug),
  ]);
  return ordenadas.filter((d) => comAtividade.has(d.slug));
}

/** Defaults de marca quando o documento singleton ainda não existe no store. */
export function defaultWorkspaceSettings(): WorkspaceSettings {
  return {
    id: "workspace",
    empresaNome: "Dreamy",
    operadorNome: "Luigi Choffe",
    ofertas: [
      {
        anchor: "nova-receita",
        titulo: "Nova Receita Digital",
        descricao: "Produto digital que cria uma linha de receita nova para a operação.",
      },
      {
        anchor: "sistema",
        titulo: "Sistemas Sob Medida",
        descricao: "Sistema feito para o processo da casa, no lugar de planilha e retrabalho.",
      },
      {
        anchor: "agente-ia",
        titulo: "Agentes de IA",
        descricao: "Agentes que tiram trabalho repetitivo do time, sempre com controle humano.",
      },
    ],
    atualizadoEm: new Date(0).toISOString(),
  };
}

export interface DashboardData {
  isDemo: boolean;
  defs: CampaignDefinition[];
  contacts: Contact[];
  enrollments: Enrollment[];
  sends: SendRecord[];
  suppressions: Suppression[];
  replies: Reply[];
  events: OutboundEvent[];
  runtimes: CampaignRuntime[];
  imports: ImportBatch[];
  state: OutboundState;
  deals: Deal[];
  notes: CrmNote[];
  tasks: CrmTask[];
  demands: Demand[];
  agentActivities: AgentActivity[];
  briefings: AiBriefing[];
  settings: WorkspaceSettings;
  /** Cartas únicas por lead (PRD-PROSPECT §6). Só leitura no console; o motor de envio não as lê. */
  letters: Letter[];
  /** Respostas lidas pelo vigia da caixa (ADR-029). Só leitura no console. */
  inbox: InboxItem[];
  /** Singleton (0 ou 1 documento) com cursores e a última leitura do vigia. */
  caixa: CaixaEstado[];
  /** Empresas do Clay (join por domínio). Só leitura: ficha do THAO no Aquário. */
  companies: Company[];
  /** Pesquisa por empresa (THAO). Só leitura: ficha do THAO no Aquário. */
  pesquisas: Pesquisa[];
  /** Ensinamentos do console ao NIX e à MIRA (etapa 5). */
  ensinamentos: Ensinamento[];
  /** Temporada da Alicia no Calibrador (só experiência; o Calibrador lê direto do store). */
  temporadas: TemporadaDoc[];
}

export async function loadDashboardData(isDemo: boolean): Promise<DashboardData> {
  // Só leitura, e com memória: o banco só é lido de novo quando algo mudou (store-leitura.ts).
  const store = isDemo ? openStore(demoDir()) : storeDeLeitura();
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
    notes,
    tasks,
    demands,
    agentActivities,
    briefings,
    settingsRows,
    letters,
    inbox,
    caixa,
    companies,
    pesquisas,
    ensinamentos,
    temporadas,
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
    store.notes(),
    store.tasks(),
    store.demands(),
    store.agentActivities(),
    store.briefings(),
    store.workspaceSettings(),
    store.letters(),
    store.inbox(),
    store.caixaEstado(),
    store.companies(),
    store.pesquisas(),
    store.ensinamentos(),
    store.temporadas(),
  ]);
  return {
    isDemo,
    defs: campanhasDaTela(isDemo, { enrollments, sends, runtimes }),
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
    notes,
    tasks,
    demands,
    agentActivities,
    briefings,
    settings: settingsRows[0] ?? defaultWorkspaceSettings(),
    letters,
    inbox,
    caixa,
    companies,
    pesquisas,
    ensinamentos,
    temporadas,
  };
}
