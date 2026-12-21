"use server";

import { revalidatePath } from "next/cache";
import { logger } from "@/lib/observability/logger";
import { requireSession } from "@/lib/outbound/auth";
import { getOutboundEnv } from "@/lib/outbound/config";
import { assertMailboxReady, createSmtpChannel, getMailboxEnv, type MailChannel } from "@/lib/outbound/mailbox";
import {
  classificarResposta,
  enviarResposta,
  marcarReuniao,
  marcarTratada,
  salvarRascunhoDaResposta,
  travaDoEnvLocal,
  type DepsDaResposta,
} from "@/lib/outbound/resposta";
import { classeValida, ROTULO_DA_CLASSE } from "@/lib/outbound/resposta-core";
import { openStore, runExclusive } from "@/lib/outbound/store";
import { demoDir } from "../data";
import { invalidarCentral } from "./dados";
import type { EstadoForm } from "../stateful-actions";

/**
 * Server Action do bloco "Respostas esperando você" da Central (PRD-PROSPECT §6.6).
 * Sessão obrigatória ANTES do lock; a mutação é curta e sob `runExclusive`; no
 * envio, o SMTP fica FORA do lock (resposta.ts grava o "pending", envia e fecha).
 * Enviar só acontece com o clique no botão: nada aqui roda sozinho.
 * Em demo, opera em `.outbound-demo/` e nenhum e-mail sai (canal que não envia).
 * O erro volta no retorno (em produção, um throw de Server Action chega mascarado).
 */

function requiredString(formData: FormData, name: string): string {
  const value = formData.get(name);
  if (typeof value !== "string" || value.trim() === "") throw new Error(`Campo obrigatório ausente: ${name}.`);
  return value.trim();
}

function isNextControlFlow(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "digest" in err &&
    String((err as { digest: unknown }).digest).startsWith("NEXT_")
  );
}

/** Canal da demo: monta e registra, nada sai. */
const CANAL_DA_DEMO: MailChannel = {
  send: async (msg) => ({ messageId: msg.messageId }),
  verify: async () => undefined,
};

export async function responderAoLeadAction(_prev: EstadoForm | null, formData: FormData): Promise<EstadoForm> {
  const session = await requireSession();
  try {
    const inboxId = requiredString(formData, "inboxId");
    const op = requiredString(formData, "op");
    const isDemo = formData.get("demo") === "1";
    const dir = isDemo ? demoDir() : undefined;
    const env = getOutboundEnv();
    const deps: DepsDaResposta = {
      store: dir ? openStore(dir) : openStore(),
      exclusivo: (fn) => runExclusive("console-respostas", fn, dir),
      agora: () => new Date(),
      utcOffset: env.utcOffset,
    };
    const por = session.email;
    const classeBruta = formData.get("classe");
    const classe = typeof classeBruta === "string" && classeValida(classeBruta) ? classeBruta : undefined;
    const corpoBruto = formData.get("corpo");
    const corpo = typeof corpoBruto === "string" ? corpoBruto : undefined;
    let ok: string;

    if (op === "classificar") {
      if (!classe) throw new Error("Escolha a classe da resposta.");
      const r = await classificarResposta(deps, { inboxId, classe, por });
      ok = `Marcada como "${ROTULO_DA_CLASSE[classe]}".${r.tarefas.length > 0 ? ` Tarefa criada: ${r.tarefas[0]?.titulo}.` : ""}`;
    } else if (op === "salvar") {
      await salvarRascunhoDaResposta(deps, { inboxId, corpo: corpo ?? "", por });
      ok = "Rascunho salvo.";
    } else if (op === "enviar") {
      if (!classe) throw new Error("Escolha a classe da resposta antes de enviar.");
      let canal = CANAL_DA_DEMO;
      let remetente = { nome: "Demo", endereco: "demo@demo.invalid" };
      if (!isDemo) {
        const caixa = getMailboxEnv();
        assertMailboxReady(caixa);
        canal = createSmtpChannel(caixa);
        remetente = { nome: caixa.fromName, endereco: caixa.user };
      }
      const r = await enviarResposta(
        // Na demo nada sai: a trava do .env.local é do envio real.
        { ...deps, canal, remetente, travaAtiva: isDemo ? () => true : () => travaDoEnvLocal(), demo: isDemo },
        { inboxId, por, classe, ...(corpo !== undefined ? { corpo } : {}) },
      );
      if (r.status !== "sent") throw new Error(r.mensagem);
      ok = isDemo ? "Demo: resposta registrada como enviada. Nenhum e-mail saiu." : r.mensagem;
    } else if (op === "gmail" || op === "nada") {
      await marcarTratada(deps, { inboxId, como: op, por });
      ok = op === "gmail" ? "Marcada como respondida pelo Gmail." : "Encerrada sem resposta.";
    } else if (op === "reuniao") {
      const bruto = requiredString(formData, "reuniaoEm");
      // "YYYY-MM-DDTHH:MM" do datetime-local é hora de São Paulo (fuso de envio).
      const reuniaoEm = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(bruto) ? `${bruto}:00${env.utcOffset}` : bruto;
      await marcarReuniao(deps, { inboxId, reuniaoEm, por });
      ok = "Reunião marcada. O negócio foi para reunião marcada.";
    } else {
      throw new Error(`Ação desconhecida: ${op}. Recarregue a página.`);
    }
    // A Central lê do cache em memória: depois de gravar, a próxima leitura vai ao banco.
    invalidarCentral();
    revalidatePath("/interno/outbound", "layout");
    logger.info("outbound.console.respostas", { op, inboxId, isDemo });
    return { ok, ts: Date.now() };
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    return { error: err instanceof Error ? err.message : "Não deu certo agora. Tente de novo.", ts: Date.now() };
  }
}
