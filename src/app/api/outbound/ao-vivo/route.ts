import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { demoDir } from "@/app/interno/outbound/data";
import { logger } from "@/lib/observability/logger";
import { derivarEventos, eventosDepois } from "@/lib/outbound/ao-vivo-core";
import { getSession } from "@/lib/outbound/auth";
import { openStore } from "@/lib/outbound/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/outbound/ao-vivo?desde=<cursor>[&demo=1]: o palco do Aquário ao vivo
 * (etapa 6). Sessão obrigatória; leitura sem lock; nada é gravado. Devolve os
 * eventos REAIS desde o cursor (ao-vivo-core.ts, puro e testado), sem PII, e
 * `quem`: um hash curto da sessão para o navegador guardar o layout do palco
 * por pessoa sem nunca gravar o e-mail. O cliente lê a cada ~10 s, pausa com a
 * aba oculta ou o palco fora da tela e recua em caso de erro.
 */

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return json(401, { ok: false, code: "unauthorized" });

  const params = request.nextUrl.searchParams;
  const isDemo = params.get("demo") === "1";
  const store = isDemo ? openStore(demoDir()) : openStore();
  try {
    const [letters, sends, inbox, demands, tasks, pesquisas, activities, state, ensinamentos] = await Promise.all([
      store.letters(),
      store.sends(),
      store.inbox(),
      store.demands(),
      store.tasks(),
      store.pesquisas(),
      store.agentActivities(),
      store.state(),
      store.ensinamentos(),
    ]);
    const eventos = derivarEventos({
      letters,
      sends,
      inbox,
      demands,
      tasks,
      pesquisas,
      activities,
      ajustes: state.ajustes,
      ensinamentos,
    });
    const resposta = eventosDepois(eventos, params.get("desde"));
    const quem = createHash("sha256").update(session.email.toLowerCase()).digest("hex").slice(0, 12);
    return json(200, { ok: true, quem, agora: new Date().toISOString(), ...resposta });
  } catch (err) {
    logger.error("outbound.ao-vivo.falhou", { isDemo, error: err instanceof Error ? err.message : String(err) });
    return json(500, { ok: false, code: "falhou", error: "Não deu para ler o store agora. O palco tenta de novo." });
  }
}
