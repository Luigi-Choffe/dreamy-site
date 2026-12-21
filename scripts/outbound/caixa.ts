/**
 * `pnpm outbound:caixa <check|watch|status>`: o vigia da caixa (ADR-029).
 *
 * Lê por IMAP, em modo SOMENTE LEITURA, a caixa de onde as cartas saem, e reconhece
 * o que tem relação com um envio nosso: resposta de gente, pedido de descadastro,
 * resposta automática de ausência e bounce. Nunca marca como lida, move, apaga ou
 * arquiva nada. Mensagem sem relação com envio nosso não é baixada, gravada nem
 * citada em log. O vigia não decide interesse: isso é do TAY em sessão ou do Luigi.
 *
 *   check [--dry-run]   uma passada (o que chegou desde o cursor) e sai. Idempotente.
 *                       --dry-run classifica e imprime contagens, sem gravar nada.
 *   watch               fica conectado (IMAP IDLE) e trata cada mensagem ao chegar;
 *                       reconecta sozinho; avisa no Mac a cada resposta de gente.
 *   status              cursor, última leitura, contagem por tipo e se o vigia roda.
 *
 * Credenciais: as mesmas do envio (`pnpm outbound:mailbox setup`).
 * A rede fica sempre FORA do lock; a gravação é curta e sob `runExclusive`.
 */
import { parseArgs } from "node:util";
import { logger } from "../../src/lib/observability/logger";
import {
  passada,
  gravarCursor,
  statusDaCaixa,
  type DepsDaPassada,
  type SessaoDaCaixa,
} from "../../src/lib/outbound/caixa";
import { assertCaixaPronta, conectarCaixa, ErroDaCaixaImap, getCaixaEnv } from "../../src/lib/outbound/caixa-imap";
import {
  dormirComSinal,
  gravarBatimento,
  lerBatimento,
  notificarNoMac,
  situacaoDoVigia,
  vigiar,
} from "../../src/lib/outbound/caixa-vigia";
import { getOutboundEnv } from "../../src/lib/outbound/config";
import { databaseUrl, openStore, outboundDir, runExclusive } from "../../src/lib/outbound/store";
import { abrirLeitura } from "../../src/lib/outbound/store-leitura";
import type { CaixaCursor } from "../../src/lib/outbound/types";

function uso(): never {
  console.error(["Uso: pnpm outbound:caixa <comando>", "  check [--dry-run]", "  watch", "  status"].join("\n"));
  process.exit(1);
}

function plural(n: number, um: string, varios: string): string {
  return `${n} ${n === 1 ? um : varios}`;
}

function linhaDoCursor(nome: string, cursor: CaixaCursor | undefined): string {
  return cursor
    ? `  ${nome.padEnd(8)} UID ${cursor.ultimoUid} (UIDVALIDITY ${cursor.uidValidity})`
    : `  ${nome.padEnd(8)} ainda não lida`;
}

function deps(enderecoProprio: string): DepsDaPassada {
  return {
    store: openStore(),
    exclusivo: (fn) => runExclusive("caixa", fn),
    agora: () => new Date(),
    enderecoProprio,
    utcOffset: getOutboundEnv().utcOffset,
  };
}

async function check(dryRun: boolean): Promise<void> {
  const env = getCaixaEnv();
  assertCaixaPronta(env);
  const d = deps(env.user);
  const sessao: SessaoDaCaixa = {};
  const cliente = await conectarCaixa(env);
  try {
    const r = await passada(cliente, d, sessao, { dryRun, gravarSempre: !dryRun });
    console.log(dryRun ? "Simulação (nada foi gravado, o cursor não andou):" : "Passada concluída:");
    console.log(`  mensagens novas vistas   ${r.vistas}`);
    console.log(`  sem relação (ignoradas)  ${r.contagem.ignorar}`);
    console.log(`  respostas de gente       ${r.contagem.resposta}`);
    console.log(`  descadastros             ${r.contagem.descadastro}`);
    console.log(`  respostas automáticas    ${r.contagem.ausencia}`);
    console.log(`  bounces                  ${r.contagem.bounce}`);
    if (!dryRun) {
      console.log(`  gravadas                 ${r.gravadas}`);
      console.log(`  já tratadas antes        ${r.duplicadas}`);
    }
    if (r.falhas > 0) {
      console.log(
        `  ⚠ ${plural(r.falhas, "mensagem deu", "mensagens deram")} erro ao ler. Veja: pnpm outbound:caixa status`,
      );
    }
    for (const recomeco of r.recomecos) {
      console.log(
        recomeco.motivo === "primeira-leitura"
          ? `  ${recomeco.pasta}: primeira leitura, a partir do primeiro envio pela caixa.`
          : `  ${recomeco.pasta}: o servidor renumerou a pasta (UIDVALIDITY novo). Releitura feita, sem duplicar nada.`,
      );
    }
    if (!dryRun && r.contagem.resposta > 0) {
      console.log("Próximo passo: classificar as respostas e rascunhar (TAY em sessão ou o Luigi).");
    }
    logger.info("outbound.caixa.check", {
      dryRun,
      vistas: r.vistas,
      gravadas: r.gravadas,
      falhas: r.falhas,
      ...r.contagem,
    });
  } finally {
    await cliente.fechar();
  }
}

async function watch(): Promise<void> {
  const env = getCaixaEnv();
  assertCaixaPronta(env);
  // Processo que fica dias no ar: a triagem usa a leitura com memória e só vai ao banco quando algo mudou.
  const d: DepsDaPassada = { ...deps(env.user), ...(databaseUrl() ? { leitura: abrirLeitura() } : {}) };
  const sessao: SessaoDaCaixa = {};
  const dir = outboundDir();
  const desde = new Date().toISOString();
  const controle = new AbortController();
  const parar = () => controle.abort();
  process.once("SIGINT", parar);
  process.once("SIGTERM", parar);

  logger.info("outbound.caixa.vigia_iniciado", { host: env.host, port: env.port });
  await vigiar({
    conectar: () => conectarCaixa(env),
    passar: (cliente, opts) => passada(cliente, d, sessao, opts),
    notificar: notificarNoMac,
    dormir: dormirComSinal,
    agora: () => new Date(),
    log: (nivel, evento, campos) => logger[nivel](evento, campos),
    batimento: ({ conectado }) =>
      gravarBatimento(dir, { pid: process.pid, desde, conectado, batimentoEm: new Date().toISOString() }),
    sinal: controle.signal,
  });
  try {
    await gravarCursor(d, sessao);
  } catch {
    // o cursor em memória se perde: a próxima execução relê os mesmos UIDs, sem duplicar nada
  }
  logger.info("outbound.caixa.vigia_encerrado", {});
}

async function status(): Promise<void> {
  const env = getCaixaEnv();
  const agora = new Date();
  const batimento = await lerBatimento(outboundDir());
  const situacao = situacaoDoVigia(batimento, agora);
  const { estado, resumo } = await statusDaCaixa(openStore(), {
    agora,
    utcOffset: getOutboundEnv().utcOffset,
    ...(batimento && situacao !== "parado" ? { batimentoLocalEm: batimento.batimentoEm } : {}),
  });

  console.log("Vigia da caixa (IMAP, somente leitura)");
  console.log(`  servidor  ${env.host}:${env.port}`);
  console.log(
    `  caixa     ${env.user && env.appPassword ? "configurada" : "NÃO configurada (rode: pnpm outbound:mailbox setup)"}`,
  );
  console.log(
    situacao === "rodando"
      ? `  vigia     rodando nesta máquina (pid ${batimento?.pid}, desde ${batimento?.desde})`
      : situacao === "reconectando"
        ? `  vigia     rodando, mas sem conexão agora: tentando reconectar (pid ${batimento?.pid})`
        : "  vigia     parado nesta máquina (ligue com: bash scripts/outbound/install-caixa-mac.sh)",
  );
  console.log("Cursor");
  console.log(linhaDoCursor("entrada", estado?.entrada));
  console.log(linhaDoCursor("spam", estado?.spam));
  console.log(
    resumo.minutosDesdeUltimaLeitura === null
      ? "  última leitura: nunca (rode: pnpm outbound:caixa check --dry-run)"
      : `  última leitura: ${resumo.ultimaLeituraEm} (há ${plural(resumo.minutosDesdeUltimaLeitura, "minuto", "minutos")})`,
  );
  console.log("Guardado na inbox");
  console.log(
    `  respostas de gente       ${resumo.porTipo.resposta} (${resumo.aguardandoClassificacao} aguardando classificação)`,
  );
  console.log(`  descadastros             ${resumo.porTipo.descadastro}`);
  console.log(`  respostas automáticas    ${resumo.porTipo.ausencia}`);
  console.log(`  bounces                  ${resumo.porTipo.bounce}`);
  console.log(`  marcadas para revisão    ${resumo.aRevisar}`);
  console.log(
    `  envios pela caixa        ${resumo.enviosPelaCaixa} para ${plural(resumo.contatosAlcancados, "contato", "contatos")}` +
      (resumo.taxaDeResposta === null ? "" : `, ${(resumo.taxaDeResposta * 100).toFixed(1)}% responderam`),
  );
  const falhas = estado?.falhas ?? [];
  if (falhas.length > 0) {
    console.log(
      `⚠ ${plural(falhas.length, "mensagem com erro de leitura", "mensagens com erro de leitura")} (pasta e UID):`,
    );
    for (const f of falhas.slice(-10)) console.log(`  ${f.pasta} UID ${f.uid} em ${f.em}`);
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
    options: { "dry-run": { type: "boolean", default: false } },
    strict: true,
  });
  const cmd = positionals[0];
  if (cmd === "check") return check(values["dry-run"] === true);
  if (cmd === "watch") {
    if (values["dry-run"]) {
      console.error("✖ --dry-run só existe no check. Para simular: pnpm outbound:caixa check --dry-run");
      process.exit(1);
    }
    return watch();
  }
  if (cmd === "status") return status();
  uso();
}

main().catch((err: unknown) => {
  // Erro de conexão já vem traduzido e sem texto do servidor. Qualquer outro: só a mensagem, nunca o objeto.
  const mensagem = err instanceof ErroDaCaixaImap || err instanceof Error ? err.message : String(err);
  console.error(`✖ ${mensagem}`);
  process.exitCode = 1;
});
