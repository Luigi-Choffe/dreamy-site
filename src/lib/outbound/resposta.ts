import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { logger } from "../observability/logger";
import { logAgentActivity } from "./agent-log";
import {
  bloqueioDoVigia,
  contatosDaMesmaEmpresa,
  comoErroDoCanal,
  envioDeCartasAtivo,
  gravarDesfechoDoEnvio,
  reagirARecusa,
  type DesfechoDoEnvio,
} from "./cartas-envio";
import { novoMessageId, type MailChannel, type MailMessage, type Remetente } from "./mailbox";
import {
  acharItem,
  aplicarClassificacao,
  aplicarRascunho,
  aplicarReuniaoMarcada,
  aplicarTratamento,
  bloqueioDaResposta,
  mensagemDaResposta,
  registroDaResposta,
  ROTULO_DA_CLASSE,
  validarCorpo,
  type ResultadoDaClassificacao,
} from "./resposta-core";
import { normalizeEmail } from "./store-common";
import type { OutboundStore } from "./store";
import type { OutboundState, AgentActivity, InboxItem, ReplyClass } from "./types";

/**
 * Resposta vira reunião (PRD-PROSPECT §6.6): os efeitos. Mesmo contrato do resto
 * da casa: tudo vem de fora (store, lock, relógio, canal), então roda inteiro em
 * teste com store temporário e canal falso.
 *
 * Envio da resposta em TRÊS tempos, para a rede nunca ficar dentro do lock:
 * 1. sob o lock: confere, monta a mensagem e grava o registro "pending" (write-ahead);
 * 2. fora do lock: UMA chamada ao SMTP;
 * 3. sob o lock: grava o desfecho (`gravarDesfechoDoEnvio`, o mesmo das cartas).
 * O "pending" do passo 1 impede um segundo clique de enviar de novo; se a conexão
 * cair no meio, ele fica e é resolvido como os das cartas (`pnpm outbound:cartas pendentes`).
 *
 * Nunca automático: só a tela (clique) e a CLI com `--confirm` chamam `enviarResposta`.
 * Log e atividade levam só ids e classe, nunca e-mail nem o texto do lead.
 */

/**
 * `OUTBOUND_CARTAS_ATIVO` lido AGORA do `.env.local` (não do ambiente carregado na
 * partida do processo): desligar a trava no arquivo vale para o próximo envio,
 * mesmo com o `pnpm dev` ou a CLI já rodando. Sem `.env.local`, vale o ambiente.
 */
export function travaDoEnvLocal(arquivo: string = path.join(process.cwd(), ".env.local")): boolean {
  let conteudo: string;
  try {
    conteudo = readFileSync(arquivo, "utf8");
  } catch {
    return envioDeCartasAtivo(process.env.OUTBOUND_CARTAS_ATIVO);
  }
  return envioDeCartasAtivo(parseEnv(conteudo).OUTBOUND_CARTAS_ATIVO);
}

export interface DepsDaResposta {
  store: OutboundStore;
  /** Lock do store: `(fn) => runExclusive("respostas", fn, dir)`. */
  exclusivo: <T>(fn: () => Promise<T>) => Promise<T>;
  agora: () => Date;
  utcOffset: string;
  novoId?: () => string;
}

function ator(por: string): AgentActivity["actor"] {
  return por === "tay" || por === "mork" ? "mork" : "console";
}

/** Classifica sob o lock e grava inbox, replies, deals e tasks. */
async function classificarDentro(
  deps: DepsDaResposta,
  input: { inboxId: string; classe: ReplyClass; por: string },
): Promise<ResultadoDaClassificacao> {
  const { store } = deps;
  const [inbox, replies, deals, tasks, contacts, sends] = await Promise.all([
    store.inbox(),
    store.replies(),
    store.deals(),
    store.tasks(),
    store.contacts(),
    store.sends(),
  ]);
  const item = acharItem(inbox, input.inboxId);
  const r = aplicarClassificacao(
    { inbox, replies, deals, tasks, contacts, sends },
    { inboxId: item.id, classe: input.classe, por: input.por, agora: deps.agora(), utcOffset: deps.utcOffset },
  );
  await store.saveInbox(r.inbox);
  await store.saveReplies(r.replies);
  if (r.negocioMudou) await store.saveDeals(r.deals);
  if (r.tarefas.length > 0) await store.saveTasks(r.tasks);
  await logAgentActivity(store, {
    actor: ator(input.por),
    kind: "crm",
    summary: `Resposta da caixa marcada como "${ROTULO_DA_CLASSE[input.classe]}" por ${input.por}.${r.tarefas.length > 0 ? ` Tarefa criada: ${r.tarefas.map((t) => t.titulo).join("; ")}.` : ""}`,
    refs: { contactId: r.item.contactId, replyId: r.reply.id, campaignSlug: r.reply.campaignSlug },
    at: deps.agora().toISOString(),
  });
  logger.info("outbound.respostas.classificada", {
    inboxId: r.item.id,
    contactId: r.item.contactId,
    classe: input.classe,
    tarefas: r.tarefas.length,
  });
  return r;
}

export async function classificarResposta(
  deps: DepsDaResposta,
  input: { inboxId: string; classe: ReplyClass; por: string },
): Promise<ResultadoDaClassificacao> {
  return deps.exclusivo(() => classificarDentro(deps, input));
}

export async function salvarRascunhoDaResposta(
  deps: DepsDaResposta,
  input: { inboxId: string; corpo: string; por: string },
): Promise<InboxItem> {
  return deps.exclusivo(async () => {
    const inbox = await deps.store.inbox();
    const item = acharItem(inbox, input.inboxId);
    const novos = aplicarRascunho(inbox, { inboxId: item.id, corpo: input.corpo, por: input.por, agora: deps.agora() });
    await deps.store.saveInbox(novos);
    logger.info("outbound.respostas.rascunho", { inboxId: item.id, por: input.por });
    return novos.find((i) => i.id === item.id) as InboxItem;
  });
}

/** "Já respondi pelo Gmail" ("gmail") ou "Nada a responder" ("nada"). */
export async function marcarTratada(
  deps: DepsDaResposta,
  input: { inboxId: string; como: "gmail" | "nada"; por: string },
): Promise<void> {
  await deps.exclusivo(async () => {
    const inbox = await deps.store.inbox();
    const item = acharItem(inbox, input.inboxId);
    if (item.tratamento) throw new Error("Esta resposta já foi resolvida.");
    await deps.store.saveInbox(
      aplicarTratamento(inbox, {
        inboxId: item.id,
        tratamento: { como: input.como, em: deps.agora().toISOString(), por: input.por },
      }),
    );
    await logAgentActivity(deps.store, {
      actor: ator(input.por),
      kind: "crm",
      summary:
        input.como === "gmail"
          ? `Resposta ao lead feita direto no Gmail (marcado por ${input.por}).`
          : `Resposta da caixa encerrada sem envio (marcado por ${input.por}).`,
      refs: { contactId: item.contactId },
      at: deps.agora().toISOString(),
    });
    logger.info("outbound.respostas.tratada", { inboxId: item.id, como: input.como });
  });
}

/** "Reunião marcada": o negócio vai para `reuniao_marcada` com a data e a hora. */
export async function marcarReuniao(
  deps: DepsDaResposta,
  input: { inboxId: string; reuniaoEm: string; por: string },
): Promise<void> {
  await deps.exclusivo(async () => {
    const { store } = deps;
    const [inbox, deals, tasks, contacts, sends] = await Promise.all([
      store.inbox(),
      store.deals(),
      store.tasks(),
      store.contacts(),
      store.sends(),
    ]);
    const item = acharItem(inbox, input.inboxId);
    const campaignSlug = sends.find((s) => s.id === item.sendId)?.campaignSlug ?? "caixa";
    const r = aplicarReuniaoMarcada(
      { deals, tasks, contacts },
      { contactId: item.contactId, campaignSlug, reuniaoEm: input.reuniaoEm, por: input.por, agora: deps.agora() },
    );
    await store.saveDeals(r.deals);
    await store.saveTasks(r.tasks);
    const deal = r.deals.find((d) => d.contactId === item.contactId);
    await logAgentActivity(store, {
      actor: ator(input.por),
      kind: "crm",
      summary: `Reunião marcada a partir da resposta na caixa (por ${input.por}).`,
      refs: { contactId: item.contactId, ...(deal ? { dealId: deal.id } : {}), campaignSlug },
      at: deps.agora().toISOString(),
    });
    logger.info("outbound.respostas.reuniao", { inboxId: item.id, contactId: item.contactId });
  });
}

/* ─── Envio ────────────────────────────────────────────────────────────────── */

export interface DepsDoEnvioDaResposta extends DepsDaResposta {
  canal: MailChannel;
  remetente: Remetente;
  /** `OUTBOUND_CARTAS_ATIVO` relido a cada envio, dentro do lock (`travaDoEnvLocal` em produção). */
  travaAtiva: () => boolean;
  /**
   * Store do DEMO, com canal falso: nada sai. As travas da operação real que dependem de processos de
   * verdade (automação armada, breaker, vigia em dia) não entram; supressão, descadastro e resposta já
   * enviada continuam valendo. Só a action do console em modo demo passa isto.
   */
  demo?: boolean;
}

export type ResultadoDoEnvioDaResposta =
  | { status: "sent"; sendId: string; mensagem: string }
  /** Recusado ou sem conexão: nada saiu, pode tentar de novo. */
  | { status: "failed"; sendId: string; mensagem: string }
  /** A conexão caiu no meio: não dá para saber se saiu. O registro fica "pending". */
  | { status: "pending"; sendId: string; mensagem: string };

export interface PreviaDaResposta {
  item: InboxItem;
  msg: MailMessage;
  /** Por que não sairia agora (só aparece com `exigirLiberada: false`). */
  bloqueio?: string;
}

/**
 * O estado como o DEMO o mostra: automação "ligada" e sem breaker nem canal parado. No demo nada sai (o
 * canal é falso), então mostrar "automação desarmada, rode pnpm outbound:arm" a quem assiste a uma
 * demonstração era um aviso interno fora de lugar, com o botão de responder travado.
 */
export function estadoDoDemo(state: OutboundState): OutboundState {
  const { breakerTrippedAt: _b, breakerReason: _r, caixaPausadaAte: _c, caixaPausadaMotivo: _m, ...resto } = state;
  return { ...resto, armed: true };
}

/**
 * Monta (sem gravar e sem enviar) a mensagem que sairia: a CLI usa no dry-run.
 * Lança com o motivo se a resposta não pode sair.
 */
export async function previaDaResposta(
  store: OutboundStore,
  input: {
    inboxId: string;
    corpo?: string;
    remetente: Remetente;
    travaAtiva: boolean;
    agora: Date;
    /** Falso só no dry-run da CLI: mostra a mensagem e devolve o bloqueio em vez de lançar. */
    exigirLiberada?: boolean;
    /** Ver `DepsDoEnvioDaResposta.demo`. */
    demo?: boolean;
  },
): Promise<PreviaDaResposta> {
  const [inbox, sends, contacts, suppressions, letters, state, caixa] = await Promise.all([
    store.inbox(),
    store.sends(),
    store.contacts(),
    store.suppressions(),
    store.letters(),
    store.state(),
    store.caixaEstado(),
  ]);
  const item = acharItem(inbox, input.inboxId);
  const contato = contacts.find((c) => c.id === item.contactId);
  const vigia = input.demo
    ? undefined
    : bloqueioDoVigia(caixa[0], sends, input.agora, contato ? contatosDaMesmaEmpresa(contato, contacts) : undefined);
  const bloqueio =
    bloqueioDaResposta(item, {
      sends,
      contato,
      suprimidos: new Set(suppressions.map((s) => normalizeEmail(s.email))),
      inbox,
      state: input.demo ? estadoDoDemo(state) : state,
      travaAtiva: input.travaAtiva,
      agora: input.agora,
    }) ??
    // C3: a resposta também espera o vigia estar em dia (outra mensagem do lead pode ter chegado).
    (vigia ? `Nada sai pela caixa agora: ${vigia.motivo}.` : undefined);
  if (bloqueio && input.exigirLiberada !== false) throw new Error(bloqueio);
  if (!contato) throw new Error("O contato desta resposta não está mais na base.");
  const corpo = input.corpo ?? item.rascunho?.corpo;
  if (!corpo) {
    throw new Error(
      "Esta resposta ainda não tem rascunho gravado. Grave um: pnpm outbound:respostas rascunho --id <id> --file texto.txt",
    );
  }
  const msg = mensagemDaResposta({
    item,
    contato,
    sends,
    letters,
    corpo,
    messageId: novoMessageId(input.remetente.endereco),
  });
  return { item, msg, ...(bloqueio ? { bloqueio } : {}) };
}

/**
 * Envia a resposta ao lead na mesma conversa. `classe`, quando vem (a tela manda
 * a classe do seletor junto com o clique), é marcada antes; `corpo`, quando vem,
 * vira o rascunho gravado (fica registrado o que saiu).
 */
export async function enviarResposta(
  deps: DepsDoEnvioDaResposta,
  input: { inboxId: string; por: string; corpo?: string; classe?: ReplyClass },
): Promise<ResultadoDoEnvioDaResposta> {
  const { store } = deps;

  // 1. Sob o lock: confere, monta e grava o "pending".
  const preparo = await deps.exclusivo(async () => {
    let inbox = await store.inbox();
    let item = acharItem(inbox, input.inboxId);
    if (input.classe && input.classe !== item.classificacao) {
      await classificarDentro(deps, { inboxId: item.id, classe: input.classe, por: input.por });
      inbox = await store.inbox();
      item = acharItem(inbox, item.id);
    }
    if (input.corpo !== undefined) {
      const corpo = validarCorpo(input.corpo);
      if (corpo !== item.rascunho?.corpo) {
        inbox = aplicarRascunho(inbox, { inboxId: item.id, corpo, por: input.por, agora: deps.agora() });
        await store.saveInbox(inbox);
        item = acharItem(inbox, item.id);
      }
    }
    // Todas as travas, relidas AQUI (dentro do lock, logo antes do write-ahead e do SMTP).
    const { msg } = await previaDaResposta(store, {
      inboxId: item.id,
      remetente: deps.remetente,
      travaAtiva: deps.travaAtiva(),
      agora: deps.agora(),
      ...(deps.demo ? { demo: true } : {}),
    });
    const sends = await store.sends();
    const registro = registroDaResposta({
      id: (deps.novoId ?? randomUUID)(),
      item,
      sends,
      messageId: msg.messageId,
      agora: deps.agora(),
    });
    // Só este registro (I5): nunca regrava a coleção a partir de uma foto.
    await store.upsertSend(registro);
    return { item, msg, registroId: registro.id };
  });

  // 2. Fora do lock: a rede.
  let desfecho: DesfechoDoEnvio;
  try {
    await deps.canal.send(preparo.msg);
    desfecho = { ok: true };
  } catch (err) {
    desfecho = { ok: false, erro: comoErroDoCanal(err) };
  }

  // 3. Sob o lock: o desfecho.
  return deps.exclusivo(async () => {
    const sends = await store.sends();
    const registro = sends.find((s) => s.id === preparo.registroId);
    if (!registro) throw new Error("O registro do envio sumiu do store no meio do envio. Confira a pasta Enviados.");
    const status = await gravarDesfechoDoEnvio(store, registro, desfecho, deps.agora());
    const refs = { contactId: preparo.item.contactId, campaignSlug: registro.campaignSlug };
    logger.info("outbound.respostas.envio", { inboxId: preparo.item.id, sendId: registro.id, status });

    if (status === "sent") {
      const [inbox, tasks] = await Promise.all([store.inbox(), store.tasks()]);
      const em = deps.agora().toISOString();
      await store.saveInbox(
        aplicarTratamento(inbox, {
          inboxId: preparo.item.id,
          tratamento: { como: "enviada", em, por: input.por, sendId: registro.id },
        }),
      );
      // A tarefa "Responder e propor reunião" está feita: a proposta saiu com o link da agenda.
      let concluiu = false;
      const novas = tasks.map((t) => {
        if (
          t.status !== "aberta" ||
          t.contactId !== preparo.item.contactId ||
          t.titulo !== "Responder e propor reunião"
        ) {
          return t;
        }
        concluiu = true;
        return { ...t, status: "concluida" as const, doneAt: em };
      });
      if (concluiu) await store.saveTasks(novas);
      await logAgentActivity(store, {
        actor: ator(input.por),
        kind: "crm",
        summary: `Resposta ao lead enviada pela caixa na mesma conversa (por ${input.por}).`,
        refs,
        at: em,
      });
      return { status, sendId: registro.id, mensagem: "Resposta enviada na mesma conversa do lead." };
    }
    const erro = desfecho.ok ? undefined : desfecho.erro;
    let consequencia = "";
    if (status === "failed" && erro) {
      // 5.1.x suprime (hard_bounce); 5.4.5 e 4.x param a caixa até amanhã. A mesma reação das cartas.
      consequencia = await reagirARecusa(store, erro, preparo.item.contactId, deps.agora(), deps.utcOffset, "resposta");
    }
    await logAgentActivity(store, {
      actor: ator(input.por),
      kind: "observacao",
      summary:
        status === "pending"
          ? `Envio incerto da resposta ao lead (${erro?.codigo ?? "erro"}): o registro ficou pending e bloqueia novos envios da caixa até a conferência na pasta Enviados.`
          : `Envio da resposta ao lead falhou (${erro?.codigo ?? "erro"}). Nada saiu.${consequencia}`,
      refs,
      at: deps.agora().toISOString(),
    });
    if (status === "pending") {
      return {
        status,
        sendId: registro.id,
        mensagem: `${erro?.message ?? "Não dá para saber se a resposta saiu."} Confira a pasta Enviados do Gmail e resolva com: pnpm outbound:cartas pendentes`,
      };
    }
    return {
      status: "failed",
      sendId: registro.id,
      mensagem: `${erro?.message ?? "O envio falhou."}${consequencia || " Nada saiu: pode tentar de novo."}`,
    };
  });
}
