/**
 * `pnpm outbound:plan [--campaign <slug>] [--json]` — plano de envio do dia (PRD §12).
 * Só leitura: mostra o que `outbound:send` enviaria agora (cap, janela, cadência,
 * supressão, lint) e grava o snapshot em .outbound/plan-<YYYY-MM-DD>.json.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { logger } from "../../src/lib/observability/logger";
import { campaigns } from "../../src/content/outbound";
import { getOutboundEnv, sendDateKey } from "../../src/lib/outbound/config";
import { computePlan, type PlanResult } from "../../src/lib/outbound/engine";
import { semEmail } from "../../src/lib/outbound/render";
import { openStore } from "../../src/lib/outbound/store";
import type { Contact } from "../../src/lib/outbound/types";

function hora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

/**
 * Linhas de ALERTA (uma por campanha) para inscritos presos por aprovação ausente
 * ou invalidada. Vazio quando não há o que alertar. Usado pelo plano e pelo
 * `outbound:auto`, que repete o alerta no fim do ciclo para não passar batido.
 */
export function linhasAlertaAprovacao(plan: Pick<PlanResult, "aprovacaoBloqueada">): string[] {
  return plan.aprovacaoBloqueada.map((b) => {
    const motivo =
      b.motivo === "ausente" ? "aprovação ausente" : "aprovação invalidada (copy editada depois do approve)";
    return `⚠ campanha ${b.campaignSlug}: ${b.inscritos} inscrito(s) bloqueado(s): ${motivo}, rode pnpm outbound:campaign approve --slug ${b.campaignSlug} --confirm`;
  });
}

/** Loga um evento por campanha travada (contagens, sem PII); nada se a lista estiver vazia. */
export function logarBloqueiosDeAprovacao(plan: Pick<PlanResult, "aprovacaoBloqueada">): void {
  for (const b of plan.aprovacaoBloqueada) {
    logger.warn("outbound.plan.bloqueio_aprovacao", {
      campaign: b.campaignSlug,
      inscritos: b.inscritos,
      motivo: b.motivo,
    });
  }
}

export async function buildPlan(campaignFilter?: string): Promise<PlanResult> {
  const store = openStore();
  const [contacts, enrollments, sends, suppressions, runtimes, state] = await Promise.all([
    store.contacts(),
    store.enrollments(),
    store.sends(),
    store.suppressions(),
    store.campaignRuntimes(),
    store.state(),
  ]);
  return computePlan({
    contacts,
    enrollments,
    sends,
    suppressions,
    campaignDefs: campaigns,
    runtimes,
    state,
    env: getOutboundEnv(),
    now: new Date(),
    campaignFilter,
  });
}

async function main() {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // sem .env.local — vale a env do shell
  }
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      campaign: { type: "string" },
      json: { type: "boolean", default: false },
    },
    strict: true,
  });

  const env = getOutboundEnv();
  const store = openStore();
  const plan = await buildPlan(values.campaign);
  const contacts = await store.contacts();
  const byId = new Map<string, Contact>(contacts.map((c) => [c.id, c]));

  const snapshotFile = path.join(store.dir, `plan-${sendDateKey(new Date(), env.utcOffset)}.json`);
  await fs.mkdir(store.dir, { recursive: true });
  await fs.writeFile(
    snapshotFile,
    JSON.stringify({ generatedAt: new Date().toISOString(), ...plan }, null, 2) + "\n",
    "utf8",
  );

  if (values.json) {
    console.log(JSON.stringify(plan, null, 2));
    return;
  }

  console.log("Dreamy Outbound — plano do dia");
  console.log(
    `  cap: ${plan.capInfo.cap}/dia · usados hoje: ${plan.capInfo.usedToday} · disponíveis: ${plan.capInfo.available}`,
  );
  if (plan.blockedReason) {
    console.log(`  BLOQUEADO: ${plan.blockedReason}`);
  } else if (plan.items.length === 0) {
    console.log("  Nenhum envio elegível agora (veja os motivos abaixo).");
  } else {
    console.log(`  ${plan.items.length} envio(s) planejado(s):`);
    for (const item of plan.items) {
      const c = byId.get(item.contactId);
      const quem = c ? `${c.nome}${c.empresa ? ` · ${c.empresa}` : ""}` : item.contactId;
      console.log(`    ${hora(item.scheduledAt)}  ${item.campaignSlug} ${item.stepId}  ${quem}`);
    }
  }

  if (plan.skipped.length > 0) {
    const porMotivo = new Map<string, number>();
    // O motivo pode trazer o id do contato no fim ("(contato <id>)"): agrupa sem ele, e nunca com e-mail.
    const semContato = (motivo: string) => semEmail(motivo).replace(/\s*\(contato [^)]+\)$/, "");
    for (const s of plan.skipped) porMotivo.set(semContato(s.reason), (porMotivo.get(semContato(s.reason)) ?? 0) + 1);
    console.log(`  Pulados (${plan.skipped.length}):`);
    for (const [reason, count] of [...porMotivo.entries()].sort((a, b) => b[1] - a[1])) {
      console.log(`    ${String(count).padStart(4)}×  ${reason}`);
    }
  }
  // Campanha "ready" travada por aprovação não pode ficar escondida entre os pulados.
  for (const linha of linhasAlertaAprovacao(plan)) console.log(`  ${linha}`);
  console.log(`  Snapshot: ${snapshotFile}`);
  logger.info("outbound.plan", {
    items: plan.items.length,
    skipped: plan.skipped.length,
    blocked: plan.blockedReason ?? null,
    bloqueiosAprovacao: plan.aprovacaoBloqueada.length,
  });
  logarBloqueiosDeAprovacao(plan);
}

const isDirectRun = process.argv[1]?.replace(/\\/g, "/").endsWith("outbound/plan.ts");
if (isDirectRun) {
  main().catch((err) => {
    console.error(`✖ plan falhou: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
