import {
  cadenceDue,
  isBusinessDay,
  isoAtLocalMinute,
  localParts,
  MOTOR_ANTIGO_DESLIGADO,
  rampCap,
  sendDateKey,
  type OutboundEnv,
} from "./config";
import { contatosEmDescanso } from "./descanso";
import { feriadoNacional } from "./feriados";
import { evaluateGuardRails } from "./guardrails";
import { normalizeEmpresa } from "./ops-core";
import { buildEmail, campaignContentHash, lintEmail, lintErrors, semEmail } from "./render";
import { normalizeEmail } from "./store";
import type {
  CampaignDefinition,
  CampaignRuntime,
  Contact,
  Enrollment,
  OutboundState,
  PlanItem,
  SendRecord,
  Suppression,
} from "./types";

/**
 * Motor de planejamento (PRD §7, §12, §17, §21) — funções puras: recebem o estado
 * completo e devolvem decisões. Nada de fs/fetch aqui (testável com dados fixos).
 */

/** Espaço mínimo entre envios dentro da janela (goteo, nunca rajada — PRD §17). */
export const MIN_GAP_MIN = 3;
/** Primeiro envio do dia nunca antes de agora + 10 min (margem para revisão/cancelamento). */
export const LEAD_TIME_MIN = 10;

export interface PlanInput {
  contacts: Contact[];
  enrollments: Enrollment[];
  sends: SendRecord[];
  suppressions: Suppression[];
  campaignDefs: CampaignDefinition[];
  runtimes: CampaignRuntime[];
  state: OutboundState;
  env: OutboundEnv;
  now: Date;
  /** Jitter do agendamento (injetável em teste). */
  rng?: () => number;
  /** Restringe o plano a uma campanha. */
  campaignFilter?: string;
  /**
   * Previsão sobre um store FICTÍCIO (demo do console, testes da cadência): as duas travas do mundo real
   * (a variável do motor antigo e o descanso da base antiga) não entram. NENHUM caminho de envio passa
   * este campo: `buildPlan` (scripts/outbound/plan.ts), que alimenta o `outbound:send`, monta a entrada
   * sem ele, e o resultado de uma simulação nunca é enviado.
   */
  simulacao?: boolean;
}

export interface PlanSkip {
  enrollmentId: string;
  reason: string;
}

/**
 * Campanha "ready" com inscritos ativos que o motor recusa por aprovação ausente
 * ou invalidada (copy editada depois do approve). Sem alerta, isso ficava
 * escondido entre os pulados: a campanha parecia rodando e nada saía.
 */
export interface PlanApprovalBlock {
  campaignSlug: string;
  /** Inscritos ativos que ficam presos até `outbound:campaign approve`. */
  inscritos: number;
  motivo: "ausente" | "invalidada";
}

export interface PlanResult {
  items: PlanItem[];
  skipped: PlanSkip[];
  capInfo: { cap: number; usedToday: number; available: number };
  /** Preenchido quando NADA pode ser planejado hoje (breaker, fim de semana, feriado, janela). */
  blockedReason?: string;
  /** Alerta agregado por campanha (preenchido mesmo em dia bloqueado, para o relatório avisar). */
  aprovacaoBloqueada: PlanApprovalBlock[];
}

/**
 * Agregado puro das campanhas travadas por aprovação: mesma regra que o loop do
 * plano aplica por inscrito (status "ready" + enrollment ativo + approvedAt
 * ausente ou approvedHash diferente do conteúdo atual). Usado pelo plano, pelo
 * `outbound:auto` e pelo fio de saúde do console (que não roda o plano inteiro).
 */
export function bloqueiosDeAprovacao(
  campaignDefs: CampaignDefinition[],
  runtimes: CampaignRuntime[],
  enrollments: Enrollment[],
  campaignFilter?: string,
): PlanApprovalBlock[] {
  const defsBySlug = new Map(campaignDefs.map((d) => [d.slug, d]));
  const runtimesBySlug = new Map(runtimes.map((r) => [r.slug, r]));
  const porCampanha = new Map<string, PlanApprovalBlock>();
  for (const enrollment of enrollments) {
    if (enrollment.status !== "active") continue;
    if (campaignFilter && enrollment.campaignSlug !== campaignFilter) continue;
    const def = defsBySlug.get(enrollment.campaignSlug);
    if (!def || def.status !== "ready") continue;
    const runtime = runtimesBySlug.get(def.slug);
    let motivo: PlanApprovalBlock["motivo"];
    if (!runtime?.approvedAt) motivo = "ausente";
    else if (runtime.approvedHash !== campaignContentHash(def)) motivo = "invalidada";
    else continue;
    const block = porCampanha.get(def.slug) ?? { campaignSlug: def.slug, inscritos: 0, motivo };
    block.inscritos += 1;
    porCampanha.set(def.slug, block);
  }
  return [...porCampanha.values()].sort((a, b) => a.campaignSlug.localeCompare(b.campaignSlug));
}

/** Envios que contam para o cap do dia (agendados/enviados hoje; canceled/failed não). */
export function usedTodayCount(sends: SendRecord[], now: Date, utcOffset: string): number {
  const today = sendDateKey(now, utcOffset);
  return sends.filter((s) => {
    if (s.status === "canceled" || s.status === "failed") return false;
    const ref = s.scheduledAt ?? s.sentAt;
    return ref !== undefined && sendDateKey(new Date(ref), utcOffset) === today;
  }).length;
}

export function dailyCap(state: OutboundState, env: OutboundEnv, now: Date): number {
  const candidates = [rampCap(state.firstSendAt, now)];
  if (state.dailyCapOverride !== undefined) candidates.push(state.dailyCapOverride);
  if (env.dailyCapEnv !== null) candidates.push(env.dailyCapEnv);
  return Math.max(0, Math.min(...candidates));
}

interface Candidate {
  enrollment: Enrollment;
  contact: Contact;
  def: CampaignDefinition;
  stepIndex: number;
}

/**
 * Agrupa candidatos já ordenados por (passo, empresa normalizada), mantendo a
 * ordem: o grupo fica na posição do seu primeiro membro. Contato sem empresa
 * vira grupo de um (chave única pelo enrollment).
 */
function groupByEmpresa(sorted: Candidate[]): Candidate[][] {
  const groups = new Map<string, Candidate[]>();
  for (const candidate of sorted) {
    const empresa = normalizeEmpresa(candidate.contact.empresa);
    const key = empresa === "" ? `solo:${candidate.enrollment.id}` : `${candidate.stepIndex}|${empresa}`;
    const group = groups.get(key);
    if (group) group.push(candidate);
    else groups.set(key, [candidate]);
  }
  return [...groups.values()];
}

export function computePlan(input: PlanInput): PlanResult {
  const { now, env, state, rng = Math.random } = input;
  const cap = dailyCap(state, env, now);
  const usedToday = usedTodayCount(input.sends, now, env.utcOffset);
  const capInfo = { cap, usedToday, available: Math.max(0, cap - usedToday) };
  const aprovacaoBloqueada = bloqueiosDeAprovacao(
    input.campaignDefs,
    input.runtimes,
    input.enrollments,
    input.campaignFilter,
  );
  const blocked = (reason: string): PlanResult => ({
    items: [],
    skipped: [],
    capInfo,
    blockedReason: reason,
    aprovacaoBloqueada,
  });

  // TRAVA DURA (falha 24): o motor antigo só planeja com a variável ligada pelo dono. A pausa das
  // campanhas era o único freio, e um clique ou um comando sem terminal a desfazia.
  if (!input.simulacao && env.resendAtivo !== true) return blocked(MOTOR_ANTIGO_DESLIGADO);

  if (state.breakerTrippedAt) {
    return blocked(
      `circuit breaker global disparado em ${state.breakerTrippedAt} (${state.breakerReason ?? "sem motivo registrado"}) — religar exige outbound:arm reset-breaker --confirm`,
    );
  }
  // "pending" do motor antigo e "pending" da caixa (carta única) são coisas diferentes: o da caixa NUNCA
  // se resolve pelo comando do Resend (marcar "failed" reenviava a carta; "sent" a deixava "scheduled").
  const pendings = input.sends.filter((s) => s.status === "pending");
  const pendentesDaCaixa = pendings.filter((s) => s.canal === "mailbox").length;
  const pendentesAntigos = pendings.length - pendentesDaCaixa;
  if (pendings.length > 0) {
    const partes = [
      pendentesAntigos > 0
        ? `${pendentesAntigos} envio(s) "pending" do motor antigo, de um run interrompido — confira o painel do Resend e resolva com outbound:send --resolve-pending <failed|sent>`
        : "",
      pendentesDaCaixa > 0
        ? `${pendentesDaCaixa} envio(s) "pending" da caixa (carta única) — confira a pasta Enviados da caixa e resolva com pnpm outbound:cartas pendentes (nunca com outbound:send)`
        : "",
    ].filter(Boolean);
    return blocked(`${partes.join("; ")}. Nada sai antes disso`);
  }
  if (!isBusinessDay(now, env.utcOffset)) return blocked("fora de dia útil (envios só de segunda a sexta)");
  // Feriado nacional = fim de semana (07/09/2026 saiu ciclo na Independência; nunca mais).
  const feriado = feriadoNacional(sendDateKey(now, env.utcOffset));
  if (feriado) return blocked(`feriado nacional: ${feriado} (envios só em dia útil)`);

  const { minutesOfDay, date: today } = localParts(now, env.utcOffset);
  const windowStart = Math.max(minutesOfDay + LEAD_TIME_MIN, env.window.startMin);
  if (windowStart >= env.window.endMin) {
    return blocked("janela de envio encerrada por hoje (PRD §7: janela comercial)");
  }
  if (capInfo.available === 0) return blocked(`cap diário atingido (${usedToday}/${cap})`);

  const defsBySlug = new Map(input.campaignDefs.map((d) => [d.slug, d]));
  const runtimesBySlug = new Map(input.runtimes.map((r) => [r.slug, r]));
  const contactsById = new Map(input.contacts.map((c) => [c.id, c]));
  const suppressed = new Set(input.suppressions.map((s) => normalizeEmail(s.email)));
  // Canceled/failed NÃO bloqueiam replanejamento: um passo cancelado pelo breaker
  // (com enrollment rebobinado pelo sync) precisa poder ser re-agendado.
  const sentKeys = new Set(
    input.sends.filter((s) => s.status !== "canceled" && s.status !== "failed").map((s) => s.idempotencyKey),
  );
  const contentHashCache = new Map<string, string>();
  const bounceTrippedCache = new Map<string, boolean>();

  const skipped: PlanSkip[] = [];
  const skip = (enrollmentId: string, reason: string) => skipped.push({ enrollmentId, reason });
  const byCampaign = new Map<string, Candidate[]>();
  // Quem descansa (descanso.ts) não recebe pelo motor antigo, mesmo com ele ligado.
  const emDescanso = input.simulacao
    ? new Map<string, string>()
    : contatosEmDescanso({ enrollments: input.enrollments, sends: input.sends }, now);

  for (const enrollment of input.enrollments) {
    if (enrollment.status !== "active") continue;
    if (input.campaignFilter && enrollment.campaignSlug !== input.campaignFilter) continue;
    const descansa = emDescanso.get(enrollment.contactId);
    if (descansa) {
      skip(enrollment.id, descansa);
      continue;
    }

    const def = defsBySlug.get(enrollment.campaignSlug);
    if (!def) {
      skip(enrollment.id, "campanha sem definição no registry (src/content/outbound)");
      continue;
    }
    if (def.status !== "ready") {
      skip(enrollment.id, `campanha "${def.slug}" em draft`);
      continue;
    }
    const runtime = runtimesBySlug.get(def.slug);
    if (!runtime?.approvedAt) {
      skip(enrollment.id, `campanha "${def.slug}" sem aprovação (outbound:campaign approve)`);
      continue;
    }
    if (runtime.pausedAt) {
      skip(enrollment.id, `campanha "${def.slug}" pausada (${runtime.pausedReason ?? "manual"})`);
      continue;
    }
    let contentHash = contentHashCache.get(def.slug);
    if (contentHash === undefined) {
      contentHash = campaignContentHash(def);
      contentHashCache.set(def.slug, contentHash);
    }
    if (runtime.approvedHash !== contentHash) {
      skip(
        enrollment.id,
        `copy de "${def.slug}" mudou depois da aprovação (ou aprovação antiga sem hash) — rode outbound:campaign approve novamente`,
      );
      continue;
    }
    let bounceTripped = bounceTrippedCache.get(def.slug);
    if (bounceTripped === undefined) {
      bounceTripped = evaluateGuardRails(input.sends, def.slug, runtime.bounceCheckpoint).bounceTripped;
      bounceTrippedCache.set(def.slug, bounceTripped);
    }
    if (bounceTripped) {
      skip(enrollment.id, `campanha "${def.slug}" com bounce acima do guard-rail (PRD §21)`);
      continue;
    }

    const contact = contactsById.get(enrollment.contactId);
    if (!contact) {
      skip(enrollment.id, "contato não encontrado no store");
      continue;
    }
    if (contact.status !== "active") {
      skip(enrollment.id, `contato ${contact.status} (${contact.excludedReason ?? "sem motivo"})`);
      continue;
    }
    if (contact.verification !== "ok") {
      skip(enrollment.id, `verificação "${contact.verification}" (só "ok" recebe e-mail — PRD §11)`);
      continue;
    }
    if (suppressed.has(contact.email)) {
      skip(enrollment.id, "e-mail na lista de supressão");
      continue;
    }

    if (enrollment.nextStep >= def.steps.length) {
      skip(enrollment.id, "sequência concluída (marcar finished no próximo send)");
      continue;
    }
    const step = def.steps[enrollment.nextStep];
    if (enrollment.nextStep > 0) {
      if (!enrollment.lastSendAt) {
        skip(enrollment.id, "sem lastSendAt registrado para calcular cadência");
        continue;
      }
      // Cadência por DATA-CALENDÁRIO (config.cadenceDue): contar horas atrasava
      // todo follow-up um dia, porque o goteo envia à tarde e o ciclo roda 09:05.
      if (!cadenceDue(enrollment.lastSendAt, step.offsetDays, now, env.utcOffset)) {
        skip(enrollment.id, `aguardando cadência do passo ${step.id} (+${step.offsetDays}d)`);
        continue;
      }
    }

    const idempotencyKey = `${def.slug}/${contact.id}/${step.id}`;
    if (sentKeys.has(idempotencyKey)) {
      skip(enrollment.id, `passo ${step.id} já enviado (idempotência)`);
      continue;
    }

    try {
      const built = buildEmail(contact, def, step, {
        replyTo: env.replyTo ?? "reply@pendente",
      });
      const errors = lintErrors(lintEmail(built.subject, built.text, { subjectTemplate: step.subject }));
      if (errors.length > 0) {
        skip(enrollment.id, `lint da copy: ${errors.map((e) => `${e.rule} (${e.detail})`).join("; ")}`);
        continue;
      }
    } catch (err) {
      // O motivo é gravado no plano e impresso no terminal: traz o id do contato, nunca um endereço.
      skip(enrollment.id, semEmail(err instanceof Error ? err.message : String(err)));
      continue;
    }

    const list = byCampaign.get(def.slug) ?? [];
    list.push({ enrollment, contact, def, stepIndex: enrollment.nextStep });
    byCampaign.set(def.slug, list);
  }

  // Prioridade: follow-ups antes de e1 (sequência aberta não envelhece); round-robin entre campanhas.
  for (const list of byCampaign.values()) {
    list.sort((a, b) => b.stepIndex - a.stepIndex || a.enrollment.createdAt.localeCompare(b.enrollment.createdAt));
  }
  // Agrupamento por empresa: campanhas que inscrevem várias pessoas da mesma
  // empresa citam os colegas no texto ("escrevo também para Fulano"), então os
  // contatos da MESMA empresa + campanha + passo precisam sair no MESMO dia. A
  // ordem de prioridade acima é preservada: o grupo entra na posição do seu
  // primeiro membro e os demais vêm logo em seguida. Empresa comparada por
  // normalizeEmpresa (sem fuzzy); contato sem empresa é grupo de um.
  const queues = [...byCampaign.keys()].sort().map((slug) => groupByEmpresa(byCampaign.get(slug) as Candidate[]));
  const windowSpan = env.window.endMin - windowStart;
  const windowCapacity = Math.floor(windowSpan / MIN_GAP_MIN) + 1;
  const target = Math.min(capInfo.available, windowCapacity);

  // Regra do cap: um grupo NUNCA é quebrado. Se o próximo grupo da fila não cabe
  // no cap restante, ele inteiro fica para o próximo dia útil e o cap que sobra
  // vai para o primeiro grupo seguinte (da mesma fila) que caiba. Grupos de um
  // (campanhas atuais) reproduzem exatamente o round-robin anterior. Determinístico:
  // filas ordenadas, grupos em ordem de primeiro membro, sem aleatoriedade.
  const chosen: Candidate[] = [];
  let qi = 0;
  let filasSemGrupoQueCaiba = 0;
  while (chosen.length < target && filasSemGrupoQueCaiba < queues.length) {
    const queue = queues[qi % queues.length];
    qi += 1;
    const restante = target - chosen.length;
    const gi = queue.findIndex((group) => group.length <= restante);
    if (gi === -1) {
      filasSemGrupoQueCaiba += 1;
      continue;
    }
    filasSemGrupoQueCaiba = 0;
    const [group] = queue.splice(gi, 1);
    chosen.push(...group);
  }
  for (const queue of queues) {
    for (const group of queue) {
      const reason =
        group.length > 1 && chosen.length < target
          ? `fora do cap de hoje: grupo de ${group.length} contatos da mesma empresa não cabe inteiro no cap restante (a empresa sai junta no próximo dia útil)`
          : "fora do cap/janela de hoje (fica para o próximo dia útil)";
      for (const left of group) skip(left.enrollment.id, reason);
    }
  }

  // Goteo com jitter: intervalo base uniforme na janela restante, ±40%, mínimo 3 min.
  const items: PlanItem[] = [];
  if (chosen.length > 0) {
    const base = windowSpan / chosen.length;
    let prev = -Infinity;
    for (let i = 0; i < chosen.length; i += 1) {
      const jitter = (rng() - 0.5) * 0.8 * base;
      let minute = windowStart + i * base + jitter;
      minute = Math.max(minute, prev + MIN_GAP_MIN, windowStart);
      minute = Math.min(minute, env.window.endMin - 1);
      prev = minute;
      const c = chosen[i];
      items.push({
        enrollmentId: c.enrollment.id,
        contactId: c.contact.id,
        email: c.contact.email,
        campaignSlug: c.def.slug,
        stepId: c.def.steps[c.stepIndex].id,
        stepIndex: c.stepIndex,
        scheduledAt: isoAtLocalMinute(today, Math.round(minute), env.utcOffset),
      });
    }
  }

  return { items, skipped, capInfo, aprovacaoBloqueada };
}
