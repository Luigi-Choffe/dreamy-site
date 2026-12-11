"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/observability/logger";
import { logAgentActivity } from "@/lib/outbound/agent-log";
import { requireSession } from "@/lib/outbound/auth";
import { validarAvaliador } from "@/lib/outbound/calibragem";
import { desativar, ensinar, type OrigemDoEnsinamento } from "@/lib/outbound/ensinar-core";
import { newId, openStore, runExclusive } from "@/lib/outbound/store";
import { demoDir } from "./data";
import type { EstadoForm } from "./stateful-actions";

/**
 * Ensinar o NIX e a MIRA (etapa 5 de docs/AQUARIO-INTERATIVO.md). Sessão ANTES
 * do lock; gravação curta sob `runExclusive`; diário com quem (o avaliador da
 * calibragem) ensinou o quê. Desfazer = desativar.
 */

function texto(formData: FormData, nome: string): string {
  const v = formData.get(nome);
  return typeof v === "string" ? v.trim() : "";
}

function origemDe(formData: FormData): OrigemDoEnsinamento {
  const tipo = texto(formData, "origem");
  if (tipo === "carta" && texto(formData, "letterId")) {
    return {
      tipo: "carta",
      letterId: texto(formData, "letterId"),
      ...(texto(formData, "toque") ? { toque: texto(formData, "toque") } : {}),
    };
  }
  if (tipo === "resposta" && texto(formData, "inboxId"))
    return { tipo: "resposta", inboxId: texto(formData, "inboxId") };
  if (tipo === "chat") return { tipo: "chat" };
  return { tipo: "digitado" };
}

function lugar(formData: FormData) {
  const dir = formData.get("demo") === "1" ? demoDir() : undefined;
  return { dir, store: dir ? openStore(dir) : openStore() };
}

export async function ensinarComEstado(formData: FormData): Promise<EstadoForm & { duplicado?: boolean }> {
  await requireSession();
  try {
    const por = validarAvaliador(texto(formData, "por") || undefined);
    const agente = texto(formData, "agente");
    const { store, dir } = lugar(formData);
    const r = await runExclusive(
      "console-ensinar",
      async () => {
        const lista = await store.ensinamentos();
        const res = ensinar(
          lista,
          {
            por,
            agente: agente as "verbo" | "mira",
            tipo: texto(formData, "tipo") as "boa" | "ruim" | "regra",
            texto: texto(formData, "texto"),
            ...(texto(formData, "motivo") ? { motivo: texto(formData, "motivo") } : {}),
            origem: origemDe(formData),
          },
          new Date(),
          newId,
        );
        if (res.duplicado) return res;
        await store.saveEnsinamentos(res.lista);
        const nome = res.ensinamento.agente === "verbo" ? "ao NIX" : "à MIRA";
        await logAgentActivity(store, {
          actor: "console",
          kind: "observacao",
          summary: `${por.charAt(0).toUpperCase() + por.slice(1)} ensinou ${nome} (${res.ensinamento.tipo}): "${res.ensinamento.texto.slice(0, 120)}" (provisório até a calibragem final)`,
        });
        logger.info("outbound.console.ensinar", { agente, tipo: res.ensinamento.tipo, demo: Boolean(dir) });
        revalidatePath("/interno/outbound", "layout");
        return res;
      },
      dir,
    );
    return r.duplicado
      ? { ok: "Isto já estava ensinado: nada duplicou.", duplicado: true, ts: Date.now() }
      : {
          ok: `Ensinado ${r.ensinamento.agente === "verbo" ? "ao NIX" : "à MIRA"}. Entra no próximo lote.`,
          ts: Date.now(),
        };
  } catch (err) {
    if (typeof err === "object" && err !== null && "digest" in err) throw err;
    return { error: err instanceof Error ? err.message : "Não deu certo agora. Tente de novo.", ts: Date.now() };
  }
}

export async function desativarEnsinamentoComEstado(formData: FormData): Promise<EstadoForm> {
  const session = await requireSession();
  try {
    const id = texto(formData, "id");
    if (!id) throw new Error("Ensinamento não informado.");
    const { store, dir } = lugar(formData);
    await runExclusive(
      "console-ensinar",
      async () => {
        const lista = await store.ensinamentos();
        const nova = desativar(lista, id, session.email, new Date());
        await store.saveEnsinamentos(nova);
        const alvo = lista.find((x) => x.id === id);
        await logAgentActivity(store, {
          actor: "console",
          kind: "observacao",
          summary: `Ensinamento desativado (${alvo?.agente === "mira" ? "MIRA" : "NIX"}, ${alvo?.tipo}): "${(alvo?.texto ?? "").slice(0, 80)}"`,
        });
        revalidatePath("/interno/outbound", "layout");
      },
      dir,
    );
    return { ok: "Desativado: não entra mais nos prompts.", ts: Date.now() };
  } catch (err) {
    if (typeof err === "object" && err !== null && "digest" in err) throw err;
    return { error: err instanceof Error ? err.message : "Não deu certo agora. Tente de novo.", ts: Date.now() };
  }
}
