"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/observability/logger";
import { logAgentActivity } from "@/lib/outbound/agent-log";
import {
  aplicarAjuste,
  CAMPOS,
  fraseDoAjuste,
  valorAtual,
  valorPadrao,
  type AgenteAjustavel,
} from "@/lib/outbound/ajustes-core";
import { previaDoAjuste } from "@/lib/outbound/ajustes-previa";
import { requireSession } from "@/lib/outbound/auth";
import { nomeDaSessao } from "@/lib/outbound/bandeja-core";
import { janelasDoAmbienteOuPadrao, tetoDoAmbienteOuPadrao } from "@/lib/outbound/cartas-envio";
import { getOutboundEnv } from "@/lib/outbound/config";
import { openStore, runExclusive } from "@/lib/outbound/store";
import { storeDeLeitura } from "@/lib/outbound/store-leitura";
import { TEAM } from "@/lib/outbound/team";
import { demoDir } from "./data";
import type { EstadoForm } from "./stateful-actions";

/**
 * Ajustes de cada agente (ficha viva, etapa 3 de docs/AQUARIO-INTERATIVO.md).
 * Prévia: só leitura, sem lock. Salvar: sessão ANTES do lock, gravação curta sob
 * `runExclusive`, diário com quem, campo, antes e depois. Nunca liga envio
 * desligado nem retoma pausa (isso continua na CLI).
 */

function lerMudanca(formData: FormData): { agente: AgenteAjustavel; campo: string; valor: unknown } {
  const agente = String(formData.get("agente") ?? "") as AgenteAjustavel;
  const campo = String(formData.get("campo") ?? "");
  if (!CAMPOS[agente]?.includes(campo)) throw new Error("Ajuste desconhecido: recarregue a página.");
  const cru = formData.get("valor");
  if (typeof cru !== "string") throw new Error("Valor ausente.");
  // "" = restaurar o padrão; o resto vem em JSON (número, lista, objeto).
  if (cru.trim() === "") return { agente, campo, valor: undefined };
  try {
    return { agente, campo, valor: JSON.parse(cru) as unknown };
  } catch {
    throw new Error("Valor ilegível: recarregue a página.");
  }
}

function abrirStore(formData: FormData) {
  const dir = formData.get("demo") === "1" ? demoDir() : undefined;
  return { dir, store: dir ? openStore(dir) : openStore() };
}

/** O efeito de um ajuste com os dados reais, antes de salvar. */
export async function previaAjusteAction(formData: FormData): Promise<{ texto?: string; erro?: string }> {
  await requireSession();
  try {
    const mudanca = lerMudanca(formData);
    // A prévia é só leitura e dispara a cada mexida (250 ms): pela leitura com memória, nunca direto do banco.
    const store = formData.get("demo") === "1" ? openStore(demoDir()) : storeDeLeitura();
    const env = getOutboundEnv();
    const [state, letters, contacts, companies, pesquisas, inbox, sends] = await Promise.all([
      store.state(),
      store.letters(),
      store.contacts(),
      store.companies(),
      store.pesquisas(),
      store.inbox(),
      store.sends(),
    ]);
    const texto = previaDoAjuste(
      {
        ajustes: state.ajustes,
        letters,
        contacts,
        companies,
        pesquisas,
        inbox,
        sends,
        state,
        now: new Date(),
        utcOffset: env.utcOffset,
        tetoDoEnv: tetoDoAmbienteOuPadrao(process.env.OUTBOUND_MAILBOX_DAILY_CAP),
        janelasDoEnv: janelasDoAmbienteOuPadrao(process.env.OUTBOUND_CARTAS_JANELAS),
      },
      mudanca,
    );
    return { texto };
  } catch (err) {
    return { erro: err instanceof Error ? err.message : "Não deu para calcular a prévia agora." };
  }
}

/** Grava um ajuste (ou restaura o padrão, com valor vazio). Confirmação em dois passos no painel. */
export async function salvarAjusteComEstado(_prev: EstadoForm | null, formData: FormData): Promise<EstadoForm> {
  const session = await requireSession();
  try {
    const mudanca = lerMudanca(formData);
    const nome = TEAM.find((s) => s.slug === mudanca.agente)?.nome ?? mudanca.agente;
    const { store, dir } = abrirStore(formData);
    const mudou = await runExclusive(
      "console-ajuste",
      async () => {
        const state = await store.state();
        const antes = valorAtual(state.ajustes, mudanca.agente, mudanca.campo);
        const novo = aplicarAjuste(state.ajustes, { ...mudanca, por: session.email, agora: new Date() });
        if (novo.versao === (state.ajustes?.versao ?? 0)) return false;
        await store.saveState({ ...state, ajustes: novo });
        await logAgentActivity(store, {
          actor: "console",
          kind: "observacao",
          summary: `${fraseDoAjuste(
            nomeDaSessao(session.email),
            nome,
            mudanca.agente,
            mudanca.campo,
            antes,
            mudanca.valor,
            valorPadrao(mudanca.agente, mudanca.campo),
          )} (provisório até a calibragem final)`,
        });
        logger.info("outbound.console.ajuste", { agente: mudanca.agente, campo: mudanca.campo, demo: Boolean(dir) });
        revalidatePath("/interno/outbound", "layout");
        return true;
      },
      dir,
    );
    return { ok: mudou ? `Ajuste do ${nome} salvo.` : "Nada mudou: o valor já era este.", ts: Date.now() };
  } catch (err) {
    if (typeof err === "object" && err !== null && "digest" in err) throw err;
    return { error: err instanceof Error ? err.message : "Não deu certo agora. Tente de novo.", ts: Date.now() };
  }
}
