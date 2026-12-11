"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/observability/logger";
import { logAgentActivity } from "@/lib/outbound/agent-log";
import { requireSession } from "@/lib/outbound/auth";
import {
  aceita,
  demandaAbertaDaRef,
  demandaDaAtribuicao,
  fraseDaAtribuicao,
  itemDaRef,
  itensDaBandeja,
  nomeDaSessao,
} from "@/lib/outbound/bandeja-core";
import { applyDemandTransition, buildDemand, DEMAND_KINDS } from "@/lib/outbound/demands-core";
import { TEAM } from "@/lib/outbound/team";
import { openStore, runExclusive, type OutboundStore } from "@/lib/outbound/store";
import type { DemandKind, DemandStatus } from "@/lib/outbound/types";
import { demoDir } from "../data";

/**
 * Actions da fila de demandas (PRD §29): o time pede pelo console; o MORK consome
 * pela CLI `outbound:demandas` no MESMO store (banco compartilhado). Mesmo contrato
 * das demais actions: sessão antes do lock, demo em `.outbound-demo/`, mutação curta.
 */

interface DemandContext {
  store: OutboundStore;
  isDemo: boolean;
  email: string;
}

async function withDemandContext<T>(
  formData: FormData,
  label: string,
  fn: (ctx: DemandContext) => Promise<T>,
): Promise<T> {
  const session = await requireSession();
  const isDemo = formData.get("demo") === "1";
  const dir = isDemo ? demoDir() : undefined;
  return runExclusive(
    label,
    async () => {
      const store = dir ? openStore(dir) : openStore();
      const result = await fn({ store, isDemo, email: session.email });
      revalidatePath("/interno/outbound", "layout");
      return result;
    },
    dir,
  );
}

function requiredString(formData: FormData, name: string): string {
  const value = formData.get(name);
  if (typeof value !== "string" || value.trim() === "") throw new Error(`Campo obrigatório ausente: ${name}.`);
  return value.trim();
}

function optionalString(formData: FormData, name: string): string | undefined {
  const value = formData.get(name);
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

export async function createDemandAction(formData: FormData): Promise<void> {
  const title = requiredString(formData, "title");
  const kind = requiredString(formData, "kind");
  if (!(DEMAND_KINDS as string[]).includes(kind)) throw new Error(`Tipo de demanda inválido: ${kind}.`);
  const details = optionalString(formData, "details");
  const priority = formData.get("priority") === "alta" ? ("alta" as const) : ("normal" as const);
  const campaignSlug = optionalString(formData, "campaignSlug");
  const contactId = optionalString(formData, "contactId");
  await withDemandContext(formData, "demand-create", async ({ store, isDemo, email }) => {
    if (contactId) {
      const contacts = await store.contacts();
      if (!contacts.some((c) => c.id === contactId)) {
        throw new Error("Contato não encontrado (o vínculo é pelo id do contato).");
      }
    }
    const demand = buildDemand({
      title,
      details,
      kind: kind as DemandKind,
      priority,
      createdBy: email,
      campaignSlug,
      contactId,
    });
    const demands = await store.demands();
    demands.push(demand);
    await store.saveDemands(demands);
    await logAgentActivity(store, {
      actor: "console",
      kind: "demanda",
      summary: `Demanda criada: ${demand.title}`,
      refs: { demandId: demand.id, campaignSlug, contactId },
    });
    logger.info("outbound.demand.create", { demandId: demand.id, kind, priority, isDemo });
  });
}

const CONSOLE_TRANSITIONS: DemandStatus[] = ["em_andamento", "concluida", "recusada"];

export async function updateDemandStatusAction(formData: FormData): Promise<void> {
  const demandId = requiredString(formData, "demandId");
  const to = requiredString(formData, "to") as DemandStatus;
  if (!CONSOLE_TRANSITIONS.includes(to)) throw new Error(`Transição não permitida pelo console: ${to}.`);
  const resolution = optionalString(formData, "resolution");
  await withDemandContext(formData, "demand-update", async ({ store, isDemo, email }) => {
    const demands = await store.demands();
    const demand = demands.find((d) => d.id === demandId);
    if (!demand) throw new Error("Demanda não encontrada.");
    applyDemandTransition(demand, { to, by: email, resolution });
    await store.saveDemands(demands);
    await logAgentActivity(store, {
      actor: "console",
      kind: "demanda",
      summary:
        to === "em_andamento"
          ? `Demanda assumida: ${demand.title}`
          : `Demanda ${to === "concluida" ? "concluída" : "recusada"}: ${demand.title}`,
      refs: { demandId: demand.id },
    });
    logger.info("outbound.demand.update", { demandId, to, isDemo });
  });
}

/** Cancelar: só o que ainda está pendente (o autor desistiu antes do MORK assumir). */
export async function cancelDemandAction(formData: FormData): Promise<void> {
  const demandId = requiredString(formData, "demandId");
  await withDemandContext(formData, "demand-cancel", async ({ store, isDemo, email }) => {
    const demands = await store.demands();
    const demand = demands.find((d) => d.id === demandId);
    if (!demand) throw new Error("Demanda não encontrada.");
    applyDemandTransition(demand, { to: "cancelada", by: email });
    await store.saveDemands(demands);
    await logAgentActivity(store, {
      actor: "console",
      kind: "demanda",
      summary: `Demanda cancelada: ${demand.title}`,
      refs: { demandId: demand.id },
    });
    logger.info("outbound.demand.cancel", { demandId, isDemo });
  });
}

/**
 * Atribuição pela bandeja "Esperando alguém" do Aquário (etapa 2): o item solto
 * num agente vira UMA demanda para a cadeira dele. O servidor recalcula a bandeja
 * DENTRO do lock (não confia no rótulo vindo do cliente), confere se o agente
 * aceita o tipo e recusa uma segunda atribuição da mesma referência. Registra no
 * diário quem atribuiu a quem. Devolve o nome do agente para o aviso.
 */
export async function atribuirItemAction(formData: FormData): Promise<{ nome: string; demandId: string }> {
  const ref = requiredString(formData, "ref");
  const slug = requiredString(formData, "seat");
  const priority = formData.get("priority") === "alta" ? ("alta" as const) : ("normal" as const);
  const seat = TEAM.find((s) => s.slug === slug && s.hired);
  if (!seat) throw new Error("Agente não encontrado.");
  return withDemandContext(formData, "demand-atribuir", async ({ store, isDemo, email }) => {
    const [contacts, companies, pesquisas, letters, inbox, demands] = await Promise.all([
      store.contacts(),
      store.companies(),
      store.pesquisas(),
      store.letters(),
      store.inbox(),
      store.demands(),
    ]);
    const ja = demandaAbertaDaRef(ref, demands);
    if (ja) {
      const dono = TEAM.find((s) => s.slug === ja.cadeira)?.nome ?? "outro agente";
      throw new Error(`Este item já está na fila do ${dono}. Uma atribuição por item.`);
    }
    const item = itemDaRef(itensDaBandeja({ contacts, companies, pesquisas, letters, inbox, demands }), ref);
    if (!item) throw new Error("Este item não está mais esperando ninguém (a bandeja mudou). Recarregue a página.");
    if (!aceita(item.tipo, seat.slug)) throw new Error(`O ${seat.nome} não aceita este tipo de item.`);
    const pedido = demandaDaAtribuicao(item, seat.slug, priority);
    const demand = buildDemand({ ...pedido, createdBy: email });
    demands.push(demand);
    await store.saveDemands(demands);
    await logAgentActivity(store, {
      actor: "console",
      kind: "demanda",
      summary: fraseDaAtribuicao(nomeDaSessao(email), seat.nome, item, priority),
      refs: { demandId: demand.id, ...(item.contactId ? { contactId: item.contactId } : {}) },
    });
    logger.info("outbound.demand.atribuir", {
      demandId: demand.id,
      tipo: item.tipo,
      seat: seat.slug,
      priority,
      isDemo,
    });
    return { nome: seat.nome, demandId: demand.id };
  });
}
