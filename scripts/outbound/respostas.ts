/**
 * `pnpm outbound:respostas <comando>`: da resposta do lead à reunião (PRD-PROSPECT §6.6).
 *
 * Para o agente TAY em sessão (e para o Luigi no terminal). O vigia da caixa grava as
 * respostas de gente na coleção `inbox`; daqui se marca a classe, se grava o rascunho
 * e se envia a resposta NA MESMA CONVERSA, pela caixa própria.
 *
 *   listar [--todas]                         respostas que esperam alguém (--todas: inclui as encerradas)
 *   classificar --id <id> --classe <classe>  interested | not_now | referral | negative | ooo | other
 *   rascunho --id <id> --file <texto.txt>    grava o rascunho (texto puro, sem assinatura)
 *   rascunho --id <id> --modelo              grava o rascunho do modelo determinístico da classe
 *   enviar --id <id> [--confirm]             sem --confirm: mostra o que sairia. Com --confirm: envia,
 *                                            SÓ em terminal interativo e digitando ENVIAR
 *   gmail --id <id>                          "já respondi pelo Gmail": sai da fila sem enviar
 *   reuniao --id <id> --em <ISO>             reunião marcada (o negócio vai para reuniao_marcada)
 *
 * Opções comuns: --by <quem> (padrão "tay"), --demo (opera em .outbound-demo, sem SMTP).
 * O id aceita os 8 primeiros caracteres mostrados no `listar`.
 *
 * O envio passa pelas MESMAS travas das cartas, relidas dentro do lock: automação armada,
 * breaker, canal parado, OUTBOUND_CARTAS_ATIVO (relido do .env.local), nenhum pending,
 * contato fora da supressão e sem descadastro. Nada é enviado sozinho.
 * Nenhum e-mail de contato aparece na saída: só primeiro nome e empresa.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { getOutboundEnv } from "../../src/lib/outbound/config";
import { assertMailboxReady, createSmtpChannel, getMailboxEnv, type MailChannel } from "../../src/lib/outbound/mailbox";
import {
  classificarResposta,
  enviarResposta,
  marcarReuniao,
  marcarTratada,
  previaDaResposta,
  salvarRascunhoDaResposta,
  travaDoEnvLocal,
  type DepsDaResposta,
} from "../../src/lib/outbound/resposta";
import {
  acharItem,
  classeValida,
  CLASSES_DE_RESPOSTA,
  estadoDaResposta,
  filaDeRespostas,
  primeiroNomeDe,
  rascunhoDeResposta,
  ROTULO_DA_CLASSE,
  semEnderecos,
  sugerirClasse,
  tempoDesde,
} from "../../src/lib/outbound/resposta-core";
import { openStore, runExclusive, type OutboundStore } from "../../src/lib/outbound/store";
import type { Contact, InboxItem } from "../../src/lib/outbound/types";

const DEMO_DIR = path.join(process.cwd(), ".outbound-demo");

function uso(): never {
  console.error(
    [
      "Uso: pnpm outbound:respostas <comando> [--demo] [--by tay]",
      "  listar [--todas]",
      `  classificar --id <id> --classe <${CLASSES_DE_RESPOSTA.join("|")}>`,
      "  rascunho --id <id> --file <texto.txt>   |   rascunho --id <id> --modelo",
      "  enviar --id <id> [--confirm]",
      "  gmail --id <id>",
      "  reuniao --id <id> --em <2026-12-17T10:00-03:00>",
    ].join("\n"),
  );
  process.exit(1);
}

function quem(contato: Contact | undefined): string {
  if (!contato) return "(fora da base)";
  return [primeiroNomeDe(contato), contato.empresa].filter(Boolean).join(" · ");
}

function exigir(valor: string | undefined, nome: string): string {
  if (!valor || valor.trim() === "") throw new Error(`Falta --${nome}. Veja o uso: pnpm outbound:respostas`);
  return valor.trim();
}

async function confirmarNoTerminal(): Promise<boolean> {
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const resposta = await rl.question('  Digite "ENVIAR" para confirmar o envio real desta resposta: ');
  rl.close();
  return resposta.trim() === "ENVIAR";
}

function imprimirItem(item: InboxItem, contato: Contact | undefined, agora: Date, linhaExtra?: string): void {
  const minutos = Math.max(0, Math.floor((agora.getTime() - Date.parse(item.recebidaEm)) / 60_000));
  console.log(`\n  ${item.id.slice(0, 8)}  ${quem(contato)}  ·  chegou há ${tempoDesde(minutos)}`);
  if (linhaExtra) console.log(`  ${linhaExtra}`);
  const texto = semEnderecos(item.texto).trim() || "(sem texto legível)";
  for (const linha of texto.split("\n").slice(0, 12)) console.log(`    > ${linha}`);
  if (item.rascunho) {
    console.log(`  rascunho gravado por ${item.rascunho.por}:`);
    for (const linha of item.rascunho.corpo.split("\n")) console.log(`    | ${linha}`);
  }
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // sem .env.local: vale a env do shell
  }
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      id: { type: "string" },
      classe: { type: "string" },
      file: { type: "string" },
      modelo: { type: "boolean", default: false },
      confirm: { type: "boolean", default: false },
      todas: { type: "boolean", default: false },
      em: { type: "string" },
      by: { type: "string" },
      demo: { type: "boolean", default: false },
    },
    strict: true,
  });
  const comando = positionals[0];
  if (!comando) uso();

  const dir = values.demo ? DEMO_DIR : undefined;
  const store: OutboundStore = dir ? openStore(dir) : openStore();
  const env = getOutboundEnv();
  const por = values.by?.trim() || "tay";
  const deps: DepsDaResposta = {
    store,
    exclusivo: (fn) => runExclusive("respostas", fn, dir),
    agora: () => new Date(),
    utcOffset: env.utcOffset,
  };
  const agora = new Date();

  if (comando === "listar") {
    const [inbox, deals, contacts] = await Promise.all([store.inbox(), store.deals(), store.contacts()]);
    const contatos = new Map(contacts.map((c) => [c.id, c]));
    const fila = filaDeRespostas(inbox, deals, agora);
    if (values.todas) {
      const dealPorContato = new Map(deals.map((d) => [d.contactId, d]));
      const encerradas = inbox.filter(
        (i) => i.tipo === "resposta" && estadoDaResposta(i, dealPorContato.get(i.contactId)) === "encerrada",
      );
      for (const item of encerradas) {
        imprimirItem(
          item,
          contatos.get(item.contactId),
          agora,
          `encerrada · classe ${item.classificacao ?? "sem classe"}`,
        );
      }
    }
    if (fila.length === 0) {
      console.log(
        "Nenhuma resposta esperando alguém. O vigia grava as novas sozinho; confira se ele roda: pnpm outbound:caixa status",
      );
      return;
    }
    console.log(`${fila.length} resposta(s) esperando alguém (interessado primeiro):`);
    for (const f of fila) {
      const classe = f.item.classificacao
        ? `classe: ${ROTULO_DA_CLASSE[f.item.classificacao]}`
        : `sugestão: ${ROTULO_DA_CLASSE[f.sugestao.classe]}${f.sugestao.segura ? "" : " (confira)"} · ${f.sugestao.motivo}`;
      imprimirItem(f.item, contatos.get(f.item.contactId), agora, `${f.estado} · ${classe}`);
    }
    return;
  }

  const id = exigir(values.id, "id");

  if (comando === "classificar") {
    const classe = exigir(values.classe, "classe");
    if (!classeValida(classe))
      throw new Error(`--classe inválida: "${classe}". Válidas: ${CLASSES_DE_RESPOSTA.join(", ")}.`);
    const r = await classificarResposta(deps, { inboxId: id, classe, por });
    console.log(`✓ ${r.item.id.slice(0, 8)} marcada como "${ROTULO_DA_CLASSE[classe]}".`);
    for (const t of r.tarefas) console.log(`  tarefa criada: ${t.titulo} (vence ${t.dueDate})`);
    if (r.item.retomarEm) console.log(`  retomar em ${r.item.retomarEm}`);
    return;
  }

  if (comando === "rascunho") {
    let corpo: string;
    if (values.modelo) {
      const [inbox, contacts] = await Promise.all([store.inbox(), store.contacts()]);
      const item = acharItem(inbox, id);
      const classe = item.classificacao ?? sugerirClasse(item).classe;
      const r = rascunhoDeResposta({
        classe,
        texto: item.texto,
        primeiroNome: primeiroNomeDe(contacts.find((c) => c.id === item.contactId)),
        linkDaAgenda: process.env.OUTBOUND_BOOKING_URL?.trim() || null,
        retomarEm: item.retomarEm,
      });
      if (!r) throw new Error(`A classe "${ROTULO_DA_CLASSE[classe]}" não tem modelo: escreva o texto e use --file.`);
      corpo = r.corpo;
    } else {
      corpo = await readFile(exigir(values.file, "file"), "utf8");
    }
    const item = await salvarRascunhoDaResposta(deps, { inboxId: id, corpo, por });
    console.log(
      `✓ Rascunho gravado em ${item.id.slice(0, 8)}. Ver o que sairia: pnpm outbound:respostas enviar --id ${item.id.slice(0, 8)}`,
    );
    return;
  }

  if (comando === "gmail") {
    await marcarTratada(deps, { inboxId: id, como: "gmail", por });
    console.log("✓ Marcada como respondida pelo Gmail: saiu da fila sem enviar nada.");
    return;
  }

  if (comando === "reuniao") {
    await marcarReuniao(deps, { inboxId: id, reuniaoEm: exigir(values.em, "em"), por });
    console.log("✓ Reunião marcada: o negócio foi para reuniao_marcada.");
    return;
  }

  if (comando === "enviar") {
    const caixa = getMailboxEnv();
    const remetente = { nome: caixa.fromName, endereco: caixa.user ?? "remetente@caixa.invalid" };
    // Na demo nada sai: a trava do .env.local é só do envio real.
    const trava = values.demo ? true : travaDoEnvLocal();
    const contatos = new Map((await store.contacts()).map((c) => [c.id, c]));
    const previa = await previaDaResposta(store, {
      inboxId: id,
      remetente,
      travaAtiva: trava,
      agora,
      exigirLiberada: false,
    });
    console.log(`Resposta para ${quem(contatos.get(previa.item.contactId))}`);
    console.log(`  assunto: ${previa.msg.subject}`);
    console.log(`  na conversa: ${previa.msg.inReplyTo ? "sim (responde à mensagem do lead)" : "não (conversa nova)"}`);
    for (const linha of previa.msg.text.split("\n")) console.log(`    | ${linha}`);
    if (previa.bloqueio) console.log(`\n  Não sai agora: ${previa.bloqueio}`);
    if (!values.confirm) {
      console.log("\nDry-run: nada foi enviado. Para enviar, repita com --confirm num terminal interativo.");
      return;
    }
    if (previa.bloqueio) throw new Error(`Nada foi enviado: ${previa.bloqueio}`);
    // Clique humano: sem terminal interativo, recusa (nenhum agente envia sozinho por pipe).
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      throw new Error(
        "enviar --confirm exige terminal interativo e a confirmação digitada. Nada foi enviado. Para o Luigi enviar com um clique: /interno/outbound/central",
      );
    }
    if (!(await confirmarNoTerminal())) {
      console.log("Cancelado: nada foi enviado.");
      return;
    }
    let canal: MailChannel;
    let de = remetente;
    if (values.demo) {
      // Demo: nenhum SMTP. A mensagem é montada e registrada, e nada sai.
      canal = { send: async (msg) => ({ messageId: msg.messageId }), verify: async () => undefined };
    } else {
      assertMailboxReady(caixa);
      canal = createSmtpChannel(caixa);
      de = { nome: caixa.fromName, endereco: caixa.user };
    }
    const r = await enviarResposta(
      { ...deps, canal, remetente: de, travaAtiva: values.demo ? () => true : () => travaDoEnvLocal() },
      { inboxId: id, por },
    );
    console.log(`${r.status === "sent" ? "✓" : "✖"} ${r.mensagem}`);
    if (r.status !== "sent") process.exitCode = 1;
    return;
  }

  uso();
}

main().catch((err) => {
  console.error(`✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
