import { NextResponse, type NextRequest } from "next/server";
import { requireSession } from "@/lib/outbound/auth";
import { gravarTemporada } from "../../gravar-temporada";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /interno/outbound/calibrar/temporada/gravar: a gravação do progresso da
 * temporada. É uma rota, e não uma Server Action, por dois motivos:
 * - o Next despacha UMA action por vez por cliente: a da temporada na fila
 *   seguraria a gravação das notas das cartas, que é o que importa;
 * - um `fetch` com `keepalive` sobrevive à saída da página (recarregar, fechar
 *   a aba); uma action não.
 * Mesma regra de sempre: sessão antes de tudo, só a coleção `temporadas`, união
 * com o que já estava salvo (`gravar-temporada.ts`).
 */
export async function POST(request: NextRequest) {
  await requireSession();
  // A action já nasce conferindo a origem; a rota confere aqui: só a própria página grava.
  const origem = request.headers.get("origin");
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host");
  let mesma = request.headers.get("sec-fetch-site") === "same-origin";
  if (origem) {
    try {
      mesma = new URL(origem).host === host;
    } catch {
      mesma = false;
    }
  }
  if (!mesma) {
    return NextResponse.json({ ok: false, error: "Pedido de outra origem: nada foi gravado." }, { status: 403 });
  }
  let dados: FormData;
  try {
    dados = await request.formData();
  } catch {
    return NextResponse.json({ ok: false, error: "O progresso chegou fora do formato." }, { status: 400 });
  }
  const resultado = await gravarTemporada(dados);
  return NextResponse.json(resultado, {
    status: resultado.ok ? 200 : 400,
    headers: { "cache-control": "no-store" },
  });
}
