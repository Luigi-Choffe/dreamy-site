import { NextResponse, type NextRequest } from "next/server";
import { campaigns } from "@/content/outbound";
import { logger } from "@/lib/observability/logger";
import { aiAvailable, aiModelLabel, responderComoAgente } from "@/lib/outbound/ai";
import { getSession } from "@/lib/outbound/auth";
import { pedidoDaMesmaOrigem } from "@/lib/security/request";
import { janelasDoAmbienteOuPadrao, tetoDoAmbienteOuPadrao } from "@/lib/outbound/cartas-envio";
import {
  buildAgentChatPrompt,
  contextoDoAgente,
  lerRespostaDoAgente,
  respostaDeDemo,
  type DadosDoChat,
  type TurnoDoChat,
} from "@/lib/outbound/chat-agentes";
import { getOutboundEnv, sendDateKey } from "@/lib/outbound/config";
import { dailyCap, usedTodayCount } from "@/lib/outbound/engine";
import { evaluateGuardRails } from "@/lib/outbound/guardrails";
import { meetingStats, wasSent } from "@/lib/outbound/metrics";
import { openStore } from "@/lib/outbound/store";
import { storeDeLeitura, type LeituraDoStore } from "@/lib/outbound/store-leitura";
import { TEAM, type SeatSlug } from "@/lib/outbound/team";
import { demoDir } from "@/app/interno/outbound/data";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/outbound/chat: conversar com um agente do time (etapa 4 do Aquário;
 * antes, só "Pergunte ao MORK"). Sessão obrigatória; leitura sem lock; nada é
 * gravado (consulta não vira atividade). Cada agente responde na primeira
 * pessoa com o contexto REAL da cadeira (chat-agentes.ts), SEM PII: e-mail,
 * telefone e link redigidos; contato só por primeiro nome e empresa. A resposta
 * pode trazer UMA proposta de demanda (validada por zod); ela só vira demanda
 * com clique e confirmação no console. Em demo: resposta montada dos dados de
 * demo, rotulada, sem tocar API externa. Gate humano absoluto.
 */

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

const PERGUNTA_MAX = 500;
const HISTORICO_MAX = 8;
const TURNO_MAX = 2000;

interface ChatBody {
  demo?: boolean;
  agente?: string;
  pergunta?: string;
  historico?: Array<{ papel?: string; texto?: string }>;
}

function parseHistorico(raw: ChatBody["historico"]): TurnoDoChat[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t) => (t?.papel === "voce" || t?.papel === "agente" || t?.papel === "mork") && typeof t.texto === "string")
    .slice(-HISTORICO_MAX)
    .map((t) => ({
      papel: t.papel === "voce" ? ("voce" as const) : ("agente" as const),
      texto: (t.texto as string).slice(0, TURNO_MAX),
    }));
}

/** Tudo que os contextos dos agentes leem, de uma vez (leitura sem lock). */
async function dadosDoChat(store: LeituraDoStore, now: Date): Promise<DadosDoChat> {
  const env = getOutboundEnv();
  const [
    contacts,
    companies,
    pesquisas,
    letters,
    inbox,
    replies,
    tasks,
    demands,
    activities,
    sends,
    suppressions,
    enrollments,
    deals,
    state,
  ] = await Promise.all([
    store.contacts(),
    store.companies(),
    store.pesquisas(),
    store.letters(),
    store.inbox(),
    store.replies(),
    store.tasks(),
    store.demands(),
    store.agentActivities(),
    store.sends(),
    store.suppressions(),
    store.enrollments(),
    store.deals(),
    store.state(),
  ]);
  return {
    contacts,
    companies,
    pesquisas,
    letters,
    inbox,
    replies,
    tasks,
    demands,
    activities,
    sends,
    suppressions,
    enrollments,
    deals,
    state,
    now,
    utcOffset: env.utcOffset,
    window: env.window,
    tetoDoEnv: tetoDoAmbienteOuPadrao(process.env.OUTBOUND_MAILBOX_DAILY_CAP),
    janelasDoEnv: janelasDoAmbienteOuPadrao(process.env.OUTBOUND_CARTAS_JANELAS),
  };
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return json(401, { ok: false, code: "unauthorized" });
  // Só a própria página chama esta rota: pedido de outra origem (um site aberto em outra aba) é recusado.
  if (!pedidoDaMesmaOrigem(request.headers)) return json(403, { ok: false, code: "outra_origem" });

  const body = (await request.json().catch(() => null)) as ChatBody | null;
  const pergunta = typeof body?.pergunta === "string" ? body.pergunta.trim().slice(0, PERGUNTA_MAX) : "";
  if (!pergunta) return json(400, { ok: false, code: "pergunta_vazia", error: "Escreva a pergunta." });
  const isDemo = body?.demo === true;
  const historico = parseHistorico(body?.historico);
  const agente = (TEAM.find((t) => t.slug === body?.agente && t.hired)?.slug ?? "mork") as SeatSlug;

  if (isDemo) {
    const demo = respostaDeDemo(agente, await dadosDoChat(openStore(demoDir()), new Date()));
    return json(200, { ok: true, agente, ...demo, model: "exemplo" });
  }

  if (!aiAvailable()) {
    return json(503, {
      ok: false,
      code: "sem_chave",
      error:
        "A conversa com o time está desligada: defina OUTBOUND_ANTHROPIC_API_KEY ou OUTBOUND_OPENAI_API_KEY no .env.local.",
    });
  }

  const env = getOutboundEnv();
  const now = new Date();
  const dateKey = sendDateKey(now, env.utcOffset);
  // Só leitura: pela leitura com memória (store-leitura.ts). Uma pergunta relia 22 coleções inteiras do
  // banco, 8 delas duas vezes; agora sai da memória e só vai ao banco o que mudou.
  const store = storeDeLeitura();
  const [sends, replies, deals, tasks, demands, suppressions, activities, state] = await Promise.all([
    store.sends(),
    store.replies(),
    store.deals(),
    store.tasks(),
    store.demands(),
    store.suppressions(),
    store.agentActivities(),
    store.state(),
  ]);

  const rails = evaluateGuardRails(sends);
  const meetings = meetingStats(deals, replies);
  const fmtBRL = (n: number) => `R$ ${Math.round(n).toLocaleString("pt-BR")}`;

  const porEstagio = new Map<string, { qtd: number; valor: number; empresas: string[] }>();
  for (const deal of deals) {
    const bucket = porEstagio.get(deal.stage) ?? { qtd: 0, valor: 0, empresas: [] };
    bucket.qtd += 1;
    bucket.valor += deal.valorEstimado ?? 0;
    if (bucket.empresas.length < 6 && deal.empresa) bucket.empresas.push(deal.empresa);
    porEstagio.set(deal.stage, bucket);
  }

  const tarefasAbertas = tasks
    .filter((t) => t.status === "aberta")
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
    .slice(0, 15);
  const demandasView = demands.filter((d) => d.status === "pendente" || d.status === "em_andamento").slice(0, 10);
  const atividadesRecentes = [...activities].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12);

  // Contexto compacto e SEM PII: agregados, empresas, títulos e resumos.
  const contexto = [
    `Data de hoje: ${dateKey}. Automação: ${state.armed ? "armada" : "desarmada"}${state.breakerTrippedAt ? " · circuit breaker DISPARADO" : ""}.`,
    `Envios: hoje ${usedTodayCount(sends, now, env.utcOffset)}/${dailyCap(state, env, now)} do cap · total enviados ${rails.sent} · entregues ${sends.filter((s) => s.status === "delivered").length} · na fila do Resend ${sends.filter((s) => s.status === "scheduled").length} · bounce ${Math.round(rails.bounceRate * 1000) / 10}%.`,
    `Respostas: ${replies.length} no total · reais (sem fora do escritório) ${replies.filter((r) => r.classification !== "ooo").length} · interessados ${replies.filter((r) => r.classification === "interested").length}.`,
    `Reuniões: ${meetings.geradas} marcadas · ${meetings.realizadas} realizadas. Supressões: ${suppressions.length}.`,
    `Pipeline (${deals.length} negócios): ` +
      [...porEstagio.entries()]
        .map(
          ([estagio, b]) =>
            `${estagio}: ${b.qtd}${b.valor > 0 ? ` (${fmtBRL(b.valor)})` : ""}${b.empresas.length > 0 ? ` [${b.empresas.join(", ")}]` : ""}`,
        )
        .join(" · "),
    `Campanhas: ` +
      campaigns
        .map((def) => {
          const cs = sends.filter((s) => s.campaignSlug === def.slug);
          const cr = replies.filter((r) => r.campaignSlug === def.slug);
          return `${def.industria} (${def.slug}): enviados ${cs.filter(wasSent).length}, respostas ${cr.length}, interessados ${cr.filter((r) => r.classification === "interested").length}`;
        })
        .join(" · "),
    `Tarefas abertas (${tasks.filter((t) => t.status === "aberta").length}): ` +
      (tarefasAbertas.map((t) => `${t.dueDate} ${t.titulo}${t.dueDate < dateKey ? " (VENCIDA)" : ""}`).join(" · ") ||
        "nenhuma"),
    `Demandas do time: ` +
      (demandasView.map((d) => `[${d.status}] ${d.title}`).join(" · ") || "nenhuma pendente ou em andamento"),
    `Últimas ações registradas: ` +
      (atividadesRecentes.map((a) => `${a.at.slice(0, 16)} ${a.actor}: ${a.summary}`).join(" · ") || "nenhuma"),
  ].join("\n");

  try {
    // O MORK mantém o panorama de antes e ganha o plano de hoje, a pausa e os ajustes.
    const dados = await dadosDoChat(store, now);
    const contextoFinal =
      agente === "mork" ? `${contexto}\n${contextoDoAgente("mork", dados)}` : contextoDoAgente(agente, dados);
    const bruto = await responderComoAgente(buildAgentChatPrompt(agente, contextoFinal, historico, pergunta));
    const lida = lerRespostaDoAgente(bruto);
    logger.info("outbound.ai.chat", { agente, chars: pergunta.length, proposta: Boolean(lida.demanda) });
    return json(200, { ok: true, agente, ...lida, model: aiModelLabel() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Falha ao responder.";
    logger.warn("outbound.ai.chat_falhou", { agente, message });
    return json(502, { ok: false, code: "ia_falhou", error: message });
  }
}
