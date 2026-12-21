/**
 * Comandos de aprovação e envio da carta única, chamados por `scripts/outbound/cartas.ts`:
 *
 *   aprovar --lote <nome> --by "<nome>" [--confirm]
 *       aprovação por amostra (lei 1 do MORK): draft vira aprovada, com quem e quando.
 *       Sem --confirm é dry-run. Recusa lote com carta simulada, lote sem draft,
 *       contato que ficaria com duas cartas liberadas e contato da base antiga
 *       (descansa até 01/06/2027, descanso.ts). Carta reprovada fica de fora.
 *       --confirm exige terminal interativo e o nome do lote digitado (é do Luigi).
 *   enviar [--dry-run|--confirm] [--max n|auto] [--yes]
 *       envia cartas aprovadas pela CAIXA PRÓPRIA (SMTP, ADR-028), no máximo `--max`
 *       (padrão 6; `auto` = cota da janela atual dividida pelos gatilhos dela) por
 *       execução, com 90 a 240 segundos entre um e-mail e outro, só dentro das janelas
 *       de cartas e da cota de cada uma (PRD-PROSPECT §14). Sem --confirm é dry-run.
 *       O envio real exige automação armada, a caixa configurada (pnpm outbound:mailbox
 *       setup) E `OUTBOUND_CARTAS_ATIVO=1` no .env.local (trava extra: ausente, nada sai).
 *   agenda
 *       imprime os gatilhos sorteados para o LaunchAgent das cartas, uma linha
 *       "dia hora minuto" por gatilho (usado por install-cartas-mac.sh; não grava nada).
 *   pendentes [--resolver sent|failed]
 *       lista os envios "pending" da caixa (execução interrompida) e, depois da
 *       conferência na pasta Enviados, resolve.
 *   retomar [--confirm]
 *       solta a trava de pausa puxada no console (ficha do MORK no Aquário). Sem
 *       --confirm só mostra quem pausou e quando. Pelo console só se pausa.
 *
 * Um e-mail por seção crítica: plano, write-ahead, SMTP e registro final ficam sob
 * `runExclusive`; a espera do gotejamento fica FORA do lock (ele expira em 10 minutos
 * e uma execução de 6 e-mails pode levar 20).
 */
import { logger } from "../../src/lib/observability/logger";
import { logAgentActivity } from "../../src/lib/outbound/agent-log";
import {
  aprovarLote,
  exigirConfirmacaoDoLuigi,
  exigirTerminal,
  exigirTerminalDoDono,
  type HistoricoDeCampanhas,
} from "../../src/lib/outbound/cartas-aprovacao";
import {
  bloqueioDoVigia,
  conferirTetoDeHorario,
  descreverJanelas,
  executarEnvioDeCartas,
  gatilhosDaSemana,
  janelasConfiguradas,
  MAILBOX_CAP_MAXIMO,
  MAX_POR_EXECUCAO_PADRAO,
  maxDoGatilho,
  pausaDasCartas,
  planejarEnvioDeCartas,
  retomarCartas,
  ritmoDoEnvio,
  resolverPendentesDaCaixa,
  tetoConfigurado,
  type JanelaDeCartas,
  type MotivoDaParada,
  type PlanoDeCartas,
} from "../../src/lib/outbound/cartas-envio";
import { getOutboundEnv } from "../../src/lib/outbound/config";
import { assertMailboxReady, createSmtpChannel, getMailboxEnv } from "../../src/lib/outbound/mailbox";
import { travaDoEnvLocal } from "../../src/lib/outbound/resposta";
import { lerBatimento } from "../../src/lib/outbound/caixa-vigia";
import { openStore, outboundDir, runExclusive, type OutboundStore } from "../../src/lib/outbound/store";
import { gerarToquesPreviosNoStore } from "../../src/lib/outbound/toque-previo";
import type { Contact, Letter } from "../../src/lib/outbound/types";

function cortar(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

/** Primeiro nome e empresa: o que identifica o lead na tela sem mostrar o e-mail. */
function quem(contact: Contact | undefined): string {
  if (!contact) return "(fora da base)".padEnd(42);
  const nome = contact.nome.trim().split(/\s+/)[0] ?? "";
  return `${cortar(nome, 14).padEnd(14)}  ${cortar(contact.empresa ?? "", 26).padEnd(26)}`;
}

function fmtMin(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

/* ─── aprovar ──────────────────────────────────────────────────────────────── */

export async function cmdAprovar(values: { lote?: string; by?: string; confirm?: boolean }): Promise<void> {
  if (!values.lote) throw new Error('Uso: pnpm outbound:cartas aprovar --lote <nome> --by "<nome>" [--confirm]');
  const lote = values.lote;
  const por = values.by ?? "";
  // I1: aprovar de verdade é do Luigi, no terminal dele. Agente, script e cron não têm TTY.
  const tty = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  if (values.confirm) exigirTerminal(tty);
  const store = openStore();
  const contatos = new Map((await store.contacts()).map((c) => [c.id, c]));
  // Quem já recebeu o molde descansa até 01/06/2027 (descanso.ts): a aprovação recusa.
  const historicoDe = async (s: OutboundStore): Promise<HistoricoDeCampanhas> => {
    const [enrollments, sends] = await Promise.all([s.enrollments(), s.sends()]);
    return { enrollments, sends };
  };

  const imprimir = (aprovadas: Letter[]) => {
    console.log(`  ${"id".padEnd(8)}  ${"contato".padEnd(14)}  ${"empresa".padEnd(26)}  ${"estr.".padEnd(6)}  nota`);
    for (const l of aprovadas) {
      const nota = l.notaFinal === undefined ? "  - " : l.notaFinal.toFixed(1).padStart(4);
      console.log(
        `  ${l.id.slice(0, 8)}  ${quem(contatos.get(l.contactId))}  ${cortar(l.estrategia, 6).padEnd(6)}  ${nota}`,
      );
    }
  };

  const previa = aprovarLote(await store.letters(), lote, por, new Date(), await historicoDe(store));
  console.log(`Lote ${lote}: ${previa.aprovadas.length} carta(s) em draft seriam aprovadas por ${por.trim()}.`);
  imprimir(previa.aprovadas);
  if (previa.reprovadas > 0) console.log(`  ${previa.reprovadas} reprovada(s) ficam de fora (não são aprovadas).`);
  if (previa.jaDecididas > 0) console.log(`  ${previa.jaDecididas} já aprovada(s) ou enviada(s) não são mexidas.`);
  if (!values.confirm) {
    console.log(
      "\nDry-run: nada foi gravado. Para aprovar de verdade, repita o comando com --confirm no seu terminal.",
    );
    return;
  }

  // Pergunta FORA do lock: o lock expira e a pessoa pode demorar para digitar.
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await exigirConfirmacaoDoLuigi(lote, { tty, perguntar: (p) => rl.question(`\n${p}`) });
  } finally {
    rl.close();
  }

  const resultado = await runExclusive("cartas-aprovar", async () => {
    const dentro = openStore();
    // Relê tudo dentro do lock: a prévia acima pode ter ficado velha enquanto a pessoa digitava.
    const aprovacao = aprovarLote(await dentro.letters(), lote, por, new Date(), await historicoDe(dentro));
    await dentro.saveLetters(aprovacao.rows);
    await logAgentActivity(dentro, {
      actor: "mork",
      kind: "observacao",
      summary: `Lote ${lote} aprovado por ${por.trim()}: ${aprovacao.aprovadas.length} carta(s) liberadas para envio, ${aprovacao.reprovadas} reprovada(s) de fora.`,
    });
    return aprovacao;
  });
  logger.info("outbound.cartas.aprovar", {
    lote,
    aprovadas: resultado.aprovadas.length,
    reprovadas: resultado.reprovadas,
  });
  console.log(`✓ Lote ${lote}: ${resultado.aprovadas.length} carta(s) aprovadas por ${por.trim()}.`);
  imprimir(resultado.aprovadas);
  if (resultado.reprovadas > 0) console.log(`  ${resultado.reprovadas} reprovada(s) ficaram de fora.`);
  console.log("  Nada foi enviado. Ver o que sairia: pnpm outbound:cartas enviar --dry-run");
}

/* ─── enviar ───────────────────────────────────────────────────────────────── */

async function carregarPlano(
  store: OutboundStore,
  cfg: {
    utcOffset: string;
    window: { startMin: number; endMin: number };
    teto: number;
    max: number;
    janelas: readonly JanelaDeCartas[];
  },
) {
  const [letters, contacts, sends, suppressions, replies, inbox, state, enrollments, caixa] = await Promise.all([
    store.letters(),
    store.contacts(),
    store.sends(),
    store.suppressions(),
    store.replies(),
    store.inbox(),
    store.state(),
    store.enrollments(),
    store.caixaEstado(),
  ]);
  const now = new Date();
  const plano = planejarEnvioDeCartas({
    letters,
    contacts,
    sends,
    suppressions,
    replies,
    inbox,
    enrollments,
    state,
    now,
    utcOffset: cfg.utcOffset,
    window: cfg.window,
    tetoConfigurado: cfg.teto,
    max: cfg.max,
    janelas: cfg.janelas,
  });
  // C3: a execução real confere de novo dentro do lock, a cada e-mail; aqui é só para avisar cedo.
  const vigia = bloqueioDoVigia(caixa[0], sends, now);
  return { plano, state, contatos: new Map(contacts.map((c) => [c.id, c])), letters, vigia };
}

/**
 * `semPii`: no agendamento (`--confirm --yes`, saída no log do launchd) a lista mostra
 * só o id curto do contato, nunca nome nem empresa (M2).
 */
export function imprimirPlano(
  plano: PlanoDeCartas,
  contatos: Map<string, Contact>,
  tetoEnv: number,
  semPii = false,
): void {
  const t = plano.teto;
  console.log(
    `  teto de hoje: ${t.usadosHoje}/${t.teto} (semana ${t.semana} de envio pela caixa; teto configurado ${tetoEnv}, máximo ${MAILBOX_CAP_MAXIMO})`,
  );
  const r = plano.ritmo;
  const porJanela = r.janelas.map((j) => `${fmtMin(j.startMin)} ${j.usados}/${j.cota}`).join("  ·  ");
  console.log(
    `  ritmo de hoje: cota ${r.usadosHoje}/${r.cotaDoDia} (peso ${r.pesoDoDia})${porJanela ? `  ·  janelas: ${porJanela}` : ""}`,
  );
  console.log(
    `  prontas para sair: ${plano.elegiveis}   aguardando prazo: ${plano.aguardando.length}   puladas: ${plano.pulados.length}`,
  );
  if (plano.itens.length > 0) {
    console.log("\n  Esta execução enviaria, nesta ordem:");
    for (const item of plano.itens) {
      const contato = semPii ? `contato ${item.contactId.slice(0, 8)}` : quem(contatos.get(item.contactId));
      console.log(`    ${item.toqueId}  ${contato}  lote ${item.lote}`);
    }
  }
  if (plano.aguardando.length > 0) {
    const proximo = plano.aguardando.map((a) => a.venceEm).sort()[0];
    console.log(
      `\n  Follow-ups aguardando o prazo em dias úteis: ${plano.aguardando.length} (o próximo vence em ${proximo}).`,
    );
  }
  if (plano.pulados.length > 0) {
    const porMotivo = new Map<string, number>();
    for (const p of plano.pulados) porMotivo.set(p.motivo, (porMotivo.get(p.motivo) ?? 0) + 1);
    console.log("\n  Puladas:");
    for (const [motivo, n] of porMotivo) console.log(`    ${String(n).padStart(3)}  ${motivo}`);
  }
}

async function confirmarNoTerminal(): Promise<boolean> {
  // Sem terminal não há quem digite: recusa. (O gatilho agendado roda com --yes, depois de o lote ter sido
  // aprovado pelo dono no terminal, e não passa por aqui.) Antes devolvia `true` e enviava sem confirmação.
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    console.error("✖ Sem terminal interativo não há confirmação: nada foi enviado. (O gatilho agendado usa --yes.)");
    return false;
  }
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const resposta = await rl.question('  Digite "ENVIAR" para confirmar o envio real: ');
  rl.close();
  return resposta.trim() === "ENVIAR";
}

/** Paradas que são erro de verdade (saída 1): o resto é fim normal de execução. */
const PARADA_COM_ERRO: ReadonlySet<MotivoDaParada> = new Set(["erro-auth", "erro-envio", "incerto", "vigia-atrasado"]);

export async function cmdEnviar(values: {
  "dry-run"?: boolean;
  confirm?: boolean;
  max?: string;
  yes?: boolean;
}): Promise<void> {
  if (values["dry-run"] && values.confirm) throw new Error("Escolha um: --dry-run (só mostra) ou --confirm (envia).");
  const automatico = values.max?.trim().toLowerCase() === "auto";
  let max = values.max === undefined ? MAX_POR_EXECUCAO_PADRAO : automatico ? MAILBOX_CAP_MAXIMO : Number(values.max);
  if (!Number.isInteger(max) || max < 1 || max > MAILBOX_CAP_MAXIMO) {
    throw new Error(
      `--max inválido: "${values.max}". Use um inteiro de 1 a ${MAILBOX_CAP_MAXIMO} ou "auto" (padrão ${MAX_POR_EXECUCAO_PADRAO}).`,
    );
  }
  const env = getOutboundEnv();
  const teto = tetoConfigurado(process.env.OUTBOUND_MAILBOX_DAILY_CAP);
  const janelas = janelasConfiguradas(process.env.OUTBOUND_CARTAS_JANELAS);
  // M6: fora do teto fixo de 08:00 a 18:00 em São Paulo é erro de configuração, até no dry-run.
  conferirTetoDeHorario({ window: env.window, janelas, utcOffset: env.utcOffset });
  // I2: lido do .env.local agora; a execução relê a cada e-mail, dentro do lock.
  const ativo = travaDoEnvLocal();
  // M2: agendamento (launchd) grava a saída em log: só contagens e ids curtos.
  const semPii = Boolean(values.confirm && values.yes);
  const store = openStore();

  let carregado = await carregarPlano(store, { utcOffset: env.utcOffset, window: env.window, teto, max, janelas });
  if (automatico) {
    // A cota da janela atual dividida pelos gatilhos dela; fora de janela o plano já bloqueia.
    max = Math.max(1, maxDoGatilho(carregado.plano.ritmo));
    carregado = { ...carregado, plano: { ...carregado.plano, itens: carregado.plano.itens.slice(0, max) } };
  }
  const { plano, state, contatos, vigia } = carregado;
  console.log(
    `Cartas pela caixa própria · janela ${fmtMin(env.window.startMin)} a ${fmtMin(env.window.endMin)} (${env.utcOffset}) · janelas de cartas ${descreverJanelas(janelas)} · até ${max} por execução${automatico ? " (auto)" : ""}`,
  );
  imprimirPlano(plano, contatos, teto, semPii);
  const pausa = pausaDasCartas(state);
  // Trava do console: aparece no log do agendamento (só data e quem; sem PII de lead).
  if (pausa)
    logger.info("outbound.cartas.enviar.pausado", { em: pausa.em, por: pausa.por, confirm: Boolean(values.confirm) });
  if (plano.bloqueio) console.log(`\n  Nada sai agora: ${plano.bloqueio}.`);
  else if (vigia?.tipo === "atrasado" && plano.itens.length > 0) console.log(`\n  Nada sai agora: ${vigia.motivo}.`);
  else if (vigia && plano.itens.length > 0) {
    // "aguardando" aqui olha o último envio da caixa INTEIRA; a execução confere por empresa do destinatário.
    console.log(`\n  Pode esperar a leitura do vigia: ${vigia.motivo}. A execução confere por destinatário.`);
  }

  if (!values.confirm) {
    const caixa = getMailboxEnv();
    console.log("\nDry-run: nenhum e-mail enviado.");
    if (!state.armed)
      console.log("  Atenção: a automação está desarmada. O envio real recusa até: pnpm outbound:arm arm --confirm");
    if (!caixa.user || !caixa.appPassword) {
      console.log("  Atenção: a caixa de envio não está configurada. Rode: pnpm outbound:mailbox setup");
    }
    if (!ativo) {
      console.log(
        "  Atenção: OUTBOUND_CARTAS_ATIVO não está ligado. O envio real (manual ou agendado) não sai até OUTBOUND_CARTAS_ATIVO=1 no .env.local.",
      );
    }
    return;
  }

  // Trava extra (PRD-PROSPECT §14): instalar o agendamento ou armar a automação nunca basta.
  if (!ativo) {
    console.log(
      "\nEnvio de cartas desligado: OUTBOUND_CARTAS_ATIVO não está ligado no .env.local. Nada foi enviado. Ligar é decisão do Luigi: OUTBOUND_CARTAS_ATIVO=1",
    );
    logger.info("outbound.cartas.enviar.desligado", { planejados: plano.itens.length });
    return;
  }
  if (!state.armed) throw new Error("Automação desarmada. Arme explicitamente com: pnpm outbound:arm arm --confirm");
  const caixa = getMailboxEnv();
  assertMailboxReady(caixa);
  if (plano.bloqueio || plano.itens.length === 0) {
    console.log("\nNada a enviar nesta execução.");
    return;
  }
  // Só o vigia ATRASADO pára o gatilho aqui. O "aguardando" desta pré-checagem não sabe quem é o próximo
  // destinatário (olha o último envio da caixa inteira) e pulava gatilhos inteiros por um envio a OUTRA
  // empresa: quem decide é a execução, que confere dentro do lock, por empresa, a cada e-mail.
  if (vigia?.tipo === "atrasado") {
    console.log("\nNada a enviar nesta execução: o vigia da caixa não está em dia.");
    logger.error("outbound.cartas.enviar.vigia", { tipo: vigia.tipo });
    process.exitCode = 1;
    return;
  }
  if (!values.yes && !(await confirmarNoTerminal())) {
    console.log("Cancelado: nada foi enviado.");
    return;
  }

  logger.info("outbound.cartas.enviar.start", { max, planejados: plano.itens.length });
  const resultado = await executarEnvioDeCartas({
    store,
    canal: createSmtpChannel(caixa),
    remetente: { nome: caixa.fromName, endereco: caixa.user },
    utcOffset: env.utcOffset,
    window: env.window,
    tetoConfigurado: teto,
    max,
    janelas,
    agora: () => new Date(),
    sortear: Math.random,
    esperar: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    exclusivo: (fn) => runExclusive("cartas-enviar", fn),
    travaAtiva: () => travaDoEnvLocal(),
    // Batimento LOCAL do vigia: exigido para todo toque seguinte (arquivo desta máquina, sem custo de banco).
    batimentoDoVigia: () => lerBatimento(outboundDir()),
    aoAvancar: (linha) => console.log(`  ${new Date().toISOString().slice(11, 19)}Z  ${linha}`),
  });

  const { motivo, detalhe } = resultado.parada;
  const comErro = PARADA_COM_ERRO.has(motivo);
  console.log(
    `\n${comErro ? "✖" : "✓"} ${resultado.enviados.length} e-mail(s) enviados pela caixa. Parou por: ${detalhe}.`,
  );
  if (motivo === "incerto") {
    console.log('  Um envio ficou "pending" e bloqueia os próximos. Confira a pasta Enviados e resolva:');
    console.log("    pnpm outbound:cartas pendentes");
  }
  if (motivo === "erro-auth") console.log("  Refaça a configuração da caixa: pnpm outbound:mailbox setup");
  logger[comErro ? "error" : "info"]("outbound.cartas.enviar", { enviados: resultado.enviados.length, parada: motivo });
  if (comErro) process.exitCode = 1;

  // Toque no LinkedIn (2026-12-11): o t1 que acabou de sair vira tarefa no Hoje, com a
  // mensagem da carta. Só store, depois do envio; falha aqui não afeta o que já saiu.
  try {
    const toques = await runExclusive("toques-previos", () => gerarToquesPreviosNoStore(openStore()));
    console.log(
      `  Toques no LinkedIn: ${toques.criados} tarefa(s) nova(s) (${toques.deCarta} com mensagem da carta), ${toques.abertos} aberta(s) no Hoje.`,
    );
    logger.info("outbound.toques.gerados", { ...toques, cartas: true });
  } catch (err) {
    console.error(`✖ toques no LinkedIn falharam (o envio não foi afetado): ${String(err)}`);
  }
}

/* ─── agenda ──────────────────────────────────────────────────────────────── */

/**
 * Gatilhos sorteados do LaunchAgent das cartas, uma linha "dia hora minuto" por
 * gatilho (dia do launchd: 1 = segunda). Só imprime: quem grava o plist é o
 * install-cartas-mac.sh, e só quando o Luigi rodar.
 */
export async function cmdAgenda(): Promise<void> {
  // Janelas e dias com os ajustes do MORK (console) por cima do .env.local.
  const { janelas, dias } = ritmoDoEnvio({
    state: await openStore().state(),
    tetoConfigurado: tetoConfigurado(process.env.OUTBOUND_MAILBOX_DAILY_CAP),
    janelas: janelasConfiguradas(process.env.OUTBOUND_CARTAS_JANELAS),
  });
  for (const g of gatilhosDaSemana(janelas, Math.random, undefined, dias)) {
    console.log(`${g.weekday} ${g.hour} ${g.minute}`);
  }
}

/* ─── pendentes ────────────────────────────────────────────────────────────── */

export async function cmdPendentes(values: { resolver?: string }): Promise<void> {
  const modo = values.resolver;
  if (modo !== undefined && modo !== "sent" && modo !== "failed") {
    throw new Error('--resolver aceita "sent" (a mensagem ESTÁ na pasta Enviados) ou "failed" (NÃO está).');
  }
  const store = openStore();
  const pendentes = (await store.sends()).filter((s) => s.status === "pending" && s.canal === "mailbox");
  if (pendentes.length === 0) {
    console.log("Nenhum envio pending da caixa própria: nada a resolver.");
    return;
  }

  // Resolver pendente decide se um e-mail saiu ou volta a ser elegível: é do dono, no terminal.
  if (modo !== undefined) {
    exigirTerminalDoDono(Boolean(process.stdin.isTTY && process.stdout.isTTY), "Resolver envios pendentes");
  }
  if (modo === undefined) {
    const contatos = new Map((await store.contacts()).map((c) => [c.id, c]));
    console.log(`${pendentes.length} envio(s) pending da caixa própria (execução interrompida no meio de um envio):`);
    for (const s of pendentes) {
      console.log(`  ${s.id.slice(0, 8)}  ${s.stepId}  ${quem(contatos.get(s.contactId))}  ${s.scheduledAt ?? ""}`);
      // No Gmail, a busca por rfc822msgid acha a mensagem exata na pasta Enviados.
      if (s.messageId) console.log(`            busque no Gmail: rfc822msgid:${s.messageId.replace(/^<|>$/g, "")}`);
    }
    console.log("\nConfira cada um na pasta Enviados da caixa e resolva TODOS de uma vez:");
    console.log("  pnpm outbound:cartas pendentes --resolver sent     (as mensagens ESTÃO em Enviados)");
    console.log("  pnpm outbound:cartas pendentes --resolver failed   (NÃO estão: o toque volta a ser elegível)");
    return;
  }

  const resolvidos = await runExclusive("cartas-pendentes", async () => {
    const dentro = openStore();
    const [sends, letters] = await Promise.all([dentro.sends(), dentro.letters()]);
    const r = resolverPendentesDaCaixa(sends, letters, modo);
    if (r.resolvidos.length === 0) return 0;
    await dentro.saveSends(r.sends);
    await dentro.saveLetters(r.letters);
    await logAgentActivity(dentro, {
      actor: "mork",
      kind: "observacao",
      summary: `${r.resolvidos.length} envio(s) pending da caixa própria resolvidos à mão como ${modo}.`,
    });
    return r.resolvidos.length;
  });
  logger.info("outbound.cartas.pendentes", { modo, resolvidos });
  console.log(
    modo === "sent"
      ? `✓ ${resolvidos} pending(s) marcados como enviados (o Message-ID já estava gravado).`
      : `✓ ${resolvidos} pending(s) marcados como failed: o toque volta a ser elegível.`,
  );
}

/** `retomar [--confirm]`: solta a trava de pausa do console. Gravação curta, sob o lock. */
export async function cmdRetomar(values: { confirm?: boolean }): Promise<void> {
  const store = openStore();
  const atual = pausaDasCartas(await store.state());
  if (!atual) {
    console.log("O envio de cartas não está pausado: nada a retomar.");
    return;
  }
  console.log(`Envio de cartas pausado em ${atual.em} por ${atual.por} (${atual.motivo}).`);
  if (!values.confirm) {
    console.log("Dry-run: nada mudou. Para soltar a trava: pnpm outbound:cartas retomar --confirm");
    return;
  }
  exigirTerminalDoDono(Boolean(process.stdin.isTTY && process.stdout.isTTY), "Retomar o envio de cartas");
  await runExclusive("cartas-retomar", async () => {
    const state = await store.state();
    const pausa = pausaDasCartas(state);
    if (!pausa) return;
    await store.saveState(retomarCartas(state));
    await logAgentActivity(store, {
      actor: "mork",
      kind: "observacao",
      summary: `Envio de cartas retomado pela CLI (estava pausado desde ${pausa.em.slice(0, 16).replace("T", " ")} por ${pausa.por}).`,
    });
    logger.info("outbound.cartas.retomar", { pausadoEm: pausa.em });
  });
  console.log("✓ Trava solta: o próximo gatilho das cartas volta a seguir o plano (teto, janelas, vigia).");
}
