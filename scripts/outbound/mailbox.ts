/**
 * `pnpm outbound:mailbox <setup|test|status>`: a caixa própria de envio (ADR-028).
 *
 *   setup
 *       pergunta no TERMINAL o endereço da caixa e a senha de app (a senha não
 *       aparece na tela e nunca entra por argumento de linha de comando), testa o
 *       login e, se der certo, grava OUTBOUND_SMTP_USER e OUTBOUND_SMTP_APP_PASSWORD
 *       no .env.local: cria ou substitui só essas duas linhas (se já existirem, são
 *       trocadas no lugar), preserva o resto e deixa o arquivo com permissão 600.
 *       Imprime "login ok" ou o erro traduzido. Nada é enviado.
 *   test --to <endereço>
 *       envia UM e-mail de teste. O endereço precisa ser do próprio domínio do
 *       remetente: qualquer outro é recusado.
 *   status
 *       presença das variáveis (sem valores), servidor, teto configurado e um teste de
 *       login (abre a conexão e autentica; nenhuma mensagem é enviada).
 *
 * Segredo: a senha vive só na memória deste processo e no .env.local. Não vai
 * para log, para mensagem de erro nem para o store.
 */
import path from "node:path";
import { parseArgs } from "node:util";
import { MAILBOX_CAP_MAXIMO, tetoConfigurado } from "../../src/lib/outbound/cartas-envio";
import {
  assertMailboxReady,
  createSmtpChannel,
  enderecoValido,
  getMailboxEnv,
  MailChannelError,
  mensagemPessoal,
  novoMessageId,
} from "../../src/lib/outbound/mailbox";
import {
  gravarEnvLocal,
  mesmoDominio,
  normalizarSenhaDeApp,
  pareceSenhaDeApp,
} from "../../src/lib/outbound/mailbox-setup";
import { SIGNATURE } from "../../src/lib/outbound/signature";

const ENV_LOCAL = ".env.local";

function uso(): never {
  console.error(
    ["Uso: pnpm outbound:mailbox <comando>", "  setup", "  test --to <endereço do próprio domínio>", "  status"].join(
      "\n",
    ),
  );
  process.exit(1);
}

async function perguntar(pergunta: string): Promise<string> {
  const { createInterface } = await import("node:readline/promises");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const resposta = await rl.question(pergunta);
  rl.close();
  return resposta.trim();
}

/** Lê uma linha do terminal SEM eco: nada do que é digitado ou colado aparece na tela. */
function perguntarOculto(pergunta: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    let valor = "";
    const encerrar = () => {
      stdin.removeListener("data", aoDigitar);
      stdin.setRawMode(false);
      stdin.pause();
      process.stdout.write("\n");
    };
    const aoDigitar = (pedaco: string) => {
      // Seta, Home e afins chegam como sequência de escape: não fazem parte da senha.
      if (pedaco.startsWith("\u001b")) return;
      for (const ch of pedaco) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          encerrar();
          resolve(valor);
          return;
        }
        if (ch === "\u0003") {
          encerrar();
          reject(new Error("Cancelado. Nada foi gravado."));
          return;
        }
        if (ch === "\u007f" || ch === "\b") valor = valor.slice(0, -1);
        else if (ch >= " ") valor += ch;
      }
    };
    process.stdout.write(pergunta);
    stdin.setEncoding("utf8");
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", aoDigitar);
  });
}

async function cmdSetup(): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      "O setup precisa de um terminal interativo: a senha de app é digitada na hora, sem eco, e nunca passa por argumento, arquivo ou pipe.",
    );
  }
  const atual = getMailboxEnv();
  const sugestao = atual.user ?? SIGNATURE.email;
  console.log("Configuração da caixa própria de envio (nada é enviado neste passo).");
  console.log("  Antes: gere uma senha de app em https://myaccount.google.com/apppasswords");
  console.log("  (a conta precisa estar com a verificação em duas etapas ligada).\n");

  const digitado = await perguntar(`  Endereço da caixa [${sugestao}]: `);
  const user = (digitado || sugestao).toLowerCase();
  if (!enderecoValido(user)) throw new Error("Endereço inválido: use o endereço completo da caixa (nome@dominio).");

  const senha = normalizarSenhaDeApp(await perguntarOculto("  Senha de app (não aparece na tela): "));
  if (senha === "") throw new Error("Senha vazia. Nada foi gravado.");

  console.log(`  Testando o login em ${atual.host}:${atual.port}...`);
  try {
    await createSmtpChannel({ ...atual, user, appPassword: senha }).verify();
  } catch (err) {
    const mensagem = err instanceof MailChannelError ? err.message : "Erro inesperado ao testar o login.";
    console.error(`✖ ${mensagem}`);
    if (err instanceof MailChannelError && err.tipo === "auth" && !pareceSenhaDeApp(senha)) {
      console.error(
        "  Dica: o que foi digitado não tem o formato de senha de app do Google (16 letras, sem contar os espaços).",
      );
    }
    console.error("  Nada foi gravado no .env.local.");
    process.exitCode = 1;
    return;
  }

  await gravarEnvLocal(path.join(process.cwd(), ENV_LOCAL), {
    OUTBOUND_SMTP_USER: user,
    OUTBOUND_SMTP_APP_PASSWORD: senha,
  });
  console.log("login ok");
  console.log(`  OUTBOUND_SMTP_USER e OUTBOUND_SMTP_APP_PASSWORD gravadas em ${ENV_LOCAL} (permissão 600).`);
  console.log("  Próximo passo: pnpm outbound:mailbox test --to <um endereço seu no mesmo domínio>");
}

async function cmdTest(para: string | undefined): Promise<void> {
  if (!para) uso();
  const env = getMailboxEnv();
  assertMailboxReady(env);
  const destino = para.trim().toLowerCase();
  if (!mesmoDominio(env.user, destino)) {
    throw new Error(
      "O e-mail de teste só vai para um endereço do próprio domínio do remetente. Este comando não escreve para fora.",
    );
  }
  const messageId = novoMessageId(env.user);
  const msg = mensagemPessoal({
    para: destino,
    assunto: "Teste da caixa de envio",
    corpo:
      "Este é um e-mail de teste do envio pela caixa própria.\n\n" +
      "Se ele chegou na caixa de entrada, com o remetente certo e sem aviso de spam, o canal está pronto.",
    messageId,
  });
  try {
    await createSmtpChannel(env).send(msg);
  } catch (err) {
    console.error(`✖ ${err instanceof MailChannelError ? err.message : "Erro inesperado no envio de teste."}`);
    process.exitCode = 1;
    return;
  }
  console.log("✓ E-mail de teste enviado (um só, para o próprio domínio).");
  console.log(`  Message-ID gravado por nós: ${messageId}`);
  console.log('  Confira na caixa de destino, em "Mostrar original": SPF, DKIM e DMARC com PASS,');
  console.log("  e o Message-ID igual ao de cima (é ele que mantém os follow-ups na mesma conversa).");
}

async function cmdStatus(): Promise<void> {
  const env = getMailboxEnv();
  const presenca = (nome: string) => (process.env[nome]?.trim() ? "presente" : "ausente");
  console.log("Caixa própria de envio (ADR-028)");
  console.log(
    `  servidor:         ${env.host}:${env.port} (${env.port === 465 ? "TLS direto" : "STARTTLS obrigatório"})`,
  );
  console.log(`  nome de exibição: ${env.fromName}`);
  console.log(
    `  teto configurado: ${tetoConfigurado(process.env.OUTBOUND_MAILBOX_DAILY_CAP)} por dia (máximo ${MAILBOX_CAP_MAXIMO}; o uso de hoje aparece em pnpm outbound:cartas enviar --dry-run)`,
  );
  console.log("  env (presença, sem valores):");
  for (const nome of ["OUTBOUND_SMTP_USER", "OUTBOUND_SMTP_APP_PASSWORD", "OUTBOUND_MAILBOX_DAILY_CAP"]) {
    console.log(`    ${nome}: ${presenca(nome)}`);
  }
  if (!env.user || !env.appPassword) {
    console.log("  login:            não testado (faltam credenciais). Rode: pnpm outbound:mailbox setup");
    process.exitCode = 1;
    return;
  }
  assertMailboxReady(env);
  // Só abre a conexão e autentica: nenhuma mensagem é enviada.
  try {
    await createSmtpChannel(env).verify();
    console.log("  login:            ok (conexão e autenticação conferidas; nada foi enviado)");
  } catch (err) {
    console.log(
      `  login:            FALHOU. ${err instanceof MailChannelError ? err.message : "Erro inesperado ao testar o login."}`,
    );
    process.exitCode = 1;
  }
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile(ENV_LOCAL);
  } catch {
    // sem .env.local: vale a env do shell
  }
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: { to: { type: "string" } },
    strict: true,
  });
  const cmd = positionals[0];
  if (cmd === "setup") return cmdSetup();
  if (cmd === "test") return cmdTest(values.to);
  if (cmd === "status") return cmdStatus();
  uso();
}

main().catch((err) => {
  console.error(`✖ mailbox falhou: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
