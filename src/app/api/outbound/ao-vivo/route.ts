import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { demoDir } from "@/app/interno/outbound/data";
import { logger } from "@/lib/observability/logger";
import { derivarEventos, eventosDepois } from "@/lib/outbound/ao-vivo-core";
import { getSession } from "@/lib/outbound/auth";
import { conversasDoDemo, tickDoDemo } from "@/lib/outbound/demo-vivo-tick";
import { databaseUrl, openStore } from "@/lib/outbound/store";
import { abrirLeitura, storeDeLeitura, type LeituraDoStore } from "@/lib/outbound/store-leitura";
import type { EventoAoVivo } from "@/lib/outbound/ao-vivo-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/outbound/ao-vivo?desde=<cursor>[&demo=1]: o palco do Aquário ao vivo
 * (etapa 6). Sessão obrigatória; fora do demo, leitura sem lock e nada é gravado. Devolve os
 * eventos REAIS desde o cursor (ao-vivo-core.ts, puro e testado), sem PII, e
 * `quem`: um hash curto da sessão para o navegador guardar o layout do palco
 * por pessoa sem nunca gravar o e-mail. O cliente lê a cada ~10 s, pausa com a
 * aba oculta ou o palco fora da tela e recua em caso de erro.
 *
 * Com banco, o pedido NÃO vai ao banco quando nada mudou: os eventos derivados
 * ficam em memória e só são refeitos quando a versão da leitura muda
 * (store-leitura.ts). Antes eram nove coleções inteiras a cada pedido, o que
 * estourou a cota do Neon em 2026-12-16.
 *
 * Só com `demo=1` (e só no store de demo, fora de produção: demo-vivo.ts), a
 * leitura antes dá um pulso no simulador e junta as conversas entre agentes do
 * demo. O Aquário real continua só com eventos derivados do store real.
 */

// No globalThis: o `next dev` recarrega módulos a cada edição e a memória sobrevive a isso.
const processo = globalThis as typeof globalThis & { __aoVivoEventos?: { versao: number; eventos: EventoAoVivo[] } };

async function derivar(store: LeituraDoStore): Promise<EventoAoVivo[]> {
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
  return derivarEventos({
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
}

/** Eventos do store real: com banco, refeitos só quando a versão da leitura muda. */
async function eventosReais(): Promise<EventoAoVivo[]> {
  if (!databaseUrl()) return derivar(storeDeLeitura());
  const versao = await abrirLeitura().versao();
  const tem = processo.__aoVivoEventos;
  if (tem?.versao === versao) return tem.eventos;
  const eventos = await derivar(abrirLeitura());
  processo.__aoVivoEventos = { versao, eventos };
  return eventos;
}

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function GET(request: NextRequest) {
  const session = await getSession();
  if (!session) return json(401, { ok: false, code: "unauthorized" });

  const params = request.nextUrl.searchParams;
  const isDemo = params.get("demo") === "1";
  try {
    if (isDemo) await tickDoDemo({ isDemo, dir: demoDir() });
    // A lista do store real fica em memória e é compartilhada: no demo é sempre uma lista nova.
    const eventos = isDemo
      ? [...(await derivar(openStore(demoDir()))), ...(await conversasDoDemo({ isDemo, dir: demoDir() }))]
      : await eventosReais();
    const resposta = eventosDepois(eventos, params.get("desde"));
    const quem = createHash("sha256").update(session.email.toLowerCase()).digest("hex").slice(0, 12);
    return json(200, { ok: true, quem, agora: new Date().toISOString(), ...resposta });
  } catch (err) {
    logger.error("outbound.ao-vivo.falhou", { isDemo, error: err instanceof Error ? err.message : String(err) });
    return json(500, { ok: false, code: "falhou", error: "Não deu para ler o store agora. O palco tenta de novo." });
  }
}
