"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/observability/logger";
import { logAgentActivity } from "@/lib/outbound/agent-log";
import { requireSession } from "@/lib/outbound/auth";
import { dirDoCalibradorLocal } from "@/lib/outbound/calibrador-local";
import { anonimizar, identidadesDe, validarAvaliador, type Identidade } from "@/lib/outbound/calibragem";
import { desativar, ensinar, type OrigemDoEnsinamento } from "@/lib/outbound/ensinar-core";
import { newId, openStore, outboundDir, runExclusive } from "@/lib/outbound/store";
import { storeDeLeitura, type LeituraDoStore } from "@/lib/outbound/store-leitura";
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

/**
 * Onde o ensinamento é gravado: a pasta do demo, a do Calibrador local (quando o modo está ligado) ou o
 * banco. É a mesma escolha das actions do Calibrador: sem ela, "Ensinar uma frase desta carta" no modo
 * local caía no banco (fora do ar) e não gravava. O `subir` leva os ensinamentos da pasta para o banco.
 */
function lugar(formData: FormData) {
  const dir = formData.get("demo") === "1" ? demoDir() : (dirDoCalibradorLocal(outboundDir()) ?? undefined);
  return { dir, store: dir ? openStore(dir) : openStore() };
}

/**
 * De quem é o texto ensinado: o contato da carta (ou da resposta) de origem. O ensinamento vai para o
 * prompt das cartas de OUTROS leads, então o nome e a empresa desta pessoa saem antes de gravar
 * (`anonimizar`). Só leitura, fora do lock; no banco, pela leitura com memória.
 */
async function identidadeDaOrigem(fonte: LeituraDoStore, origem: OrigemDoEnsinamento): Promise<Identidade | undefined> {
  let contactId: string | undefined;
  if (origem.tipo === "carta") {
    contactId = (await fonte.letters()).find((l) => l.id === origem.letterId)?.contactId;
  } else if (origem.tipo === "resposta") {
    contactId = (await fonte.inbox()).find((i) => i.id === origem.inboxId)?.contactId;
  }
  if (!contactId) return undefined;
  const contato = (await fonte.contacts()).find((c) => c.id === contactId);
  return contato ? identidadesDe([contato]).get(contato.id) : undefined;
}

export async function ensinarComEstado(formData: FormData): Promise<EstadoForm & { duplicado?: boolean }> {
  await requireSession();
  try {
    const por = validarAvaliador(texto(formData, "por") || undefined);
    const agente = texto(formData, "agente");
    const { store, dir } = lugar(formData);
    const origem = origemDe(formData);
    const identidade = await identidadeDaOrigem(dir ? store : storeDeLeitura(), origem);
    const semIdentidade = (t: string) => (identidade ? anonimizar(t, identidade) : t);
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
            texto: semIdentidade(texto(formData, "texto")),
            ...(texto(formData, "motivo") ? { motivo: semIdentidade(texto(formData, "motivo")) } : {}),
            origem,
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
