import { NextResponse, type NextRequest } from "next/server";
import { demoDir } from "@/app/interno/outbound/data";
import { getSession } from "@/lib/outbound/auth";
import { pedidoDaMesmaOrigem } from "@/lib/security/request";
import { tickDoDemo } from "@/lib/outbound/demo-vivo-tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/outbound/demo-vivo?demo=1: o pulso do modo demonstração. Sessão
 * obrigatória; só com `demo=1` e só no store de demo (`.outbound-demo`), nunca em
 * produção (demo-vivo.ts, `podeSimular`). Aplica no máximo um tick quando o prazo
 * sorteado venceu (5 a 9 s) e devolve a `versao` (ticks aplicados): o console
 * recarrega as partes do servidor quando ela muda. Sem rede, sem PII na resposta.
 */

function json(status: number, body: unknown) {
  return NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });
}

export async function POST(request: NextRequest) {
  const session = await getSession();
  if (!session) return json(401, { ok: false, code: "unauthorized" });
  // Só a própria página chama esta rota: pedido de outra origem (um site aberto em outra aba) é recusado.
  if (!pedidoDaMesmaOrigem(request.headers)) return json(403, { ok: false, code: "outra_origem" });
  if (request.nextUrl.searchParams.get("demo") !== "1") {
    return json(400, { ok: false, code: "so-demo", error: "O simulador só roda no modo demonstração (?demo=1)." });
  }
  const r = await tickDoDemo({ isDemo: true, dir: demoDir() });
  return json(200, { ok: r.ok, mudou: r.mudou, versao: r.versao, ...(r.motivo ? { motivo: r.motivo } : {}) });
}
