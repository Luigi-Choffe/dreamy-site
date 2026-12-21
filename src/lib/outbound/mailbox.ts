import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type { SendMailOptions } from "nodemailer";
import { textToMinimalHtml } from "./render";
import { SIGNATURE_TEXT, signatureHtml } from "./signature";

/**
 * Canal "caixa própria" (PRD-PROSPECT §13.1, ADR-028): o e-mail sai da caixa real
 * do remetente no Google Workspace, por SMTP autenticado com senha de app, e não
 * de um provedor de disparo. A mensagem é a de uma pessoa: texto puro mais a
 * alternativa HTML mínima da casa, sem pixel, sem link de rastreio e sem
 * cabeçalho de lista ou de campanha.
 *
 * O que o envio pelo Resend punha (scripts/outbound/send.ts) e aqui NÃO existe:
 * `List-Unsubscribe` (marca a mensagem como lista), `X-Entity-Ref-ID` (impede o
 * Gmail de agrupar a conversa, e aqui o follow-up tem de cair na mesma conversa),
 * as tags de campanha, contato e passo, e `Reply-To` (a resposta volta para a
 * própria caixa que enviou).
 *
 * Segredo: a senha de app só existe em `OUTBOUND_SMTP_APP_PASSWORD` e dentro do
 * transporte. Nenhuma mensagem de erro deste módulo carrega a senha, o texto cru
 * do servidor ou o endereço do destinatário.
 */

/** Formato básico de endereço (local@dominio.tld), sem nome de exibição nem lista. */
const EMAIL_RE = /^[^\s@<>,;:"]+@[^\s@<>,;:"]+\.[^\s@<>,;:"]+$/;

export function enderecoValido(endereco: string): boolean {
  return EMAIL_RE.test(endereco);
}

/** Domínio do endereço, em minúsculas ("" quando o endereço não tem formato de e-mail). */
export function dominioDoEndereco(endereco: string): string {
  const limpo = endereco.trim().toLowerCase();
  if (!enderecoValido(limpo)) return "";
  return limpo.slice(limpo.lastIndexOf("@") + 1);
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Gerado por nós no domínio do remetente, com os sinais de menor e maior, e gravado ANTES do envio. */
  messageId: string;
  /** Follow-up: `Message-ID` do primeiro toque da conversa. */
  inReplyTo?: string;
  /** Follow-up: os `Message-ID` anteriores da conversa, o primeiro toque na frente. */
  references?: string[];
}

export interface MailChannel {
  send(msg: MailMessage): Promise<{ messageId: string }>;
  /** Abre a conexão e faz o login, sem enviar nada. Lança `MailChannelError`. */
  verify(): Promise<void>;
}

export interface Remetente {
  nome: string;
  endereco: string;
}

/**
 * - "auth": o servidor recusou o login. Nada saiu.
 * - "rejeitado": o servidor respondeu que não aceita a mensagem. Nada saiu.
 * - "conexao": não deu para conectar. Nada saiu.
 * - "incerto": a conexão caiu depois de aberta. Não dá para saber se saiu.
 */
export type MailChannelErrorTipo = "auth" | "rejeitado" | "conexao" | "incerto";

export class MailChannelError extends Error {
  readonly tipo: MailChannelErrorTipo;
  /** Código curto para gravar no registro de envio ("SMTP 550 5.1.1", "ETIMEDOUT"). Sem PII. */
  readonly codigo: string;

  constructor(tipo: MailChannelErrorTipo, codigo: string, mensagem: string) {
    super(mensagem);
    this.name = "MailChannelError";
    this.tipo = tipo;
    this.codigo = codigo;
  }
}

/* ─── Configuração ─────────────────────────────────────────────────────────── */

export const SMTP_HOST_PADRAO = "smtp.gmail.com";
export const SMTP_PORT_PADRAO = 465;
export const FROM_NAME_PADRAO = "Luigi Choffe";

export interface MailboxEnv {
  user: string | null;
  appPassword: string | null;
  host: string;
  port: number;
  fromName: string;
}

export type MailboxEnvPronta = MailboxEnv & { user: string; appPassword: string };

/** Lê a configuração do canal. Lança com mensagem acionável se a porta for inválida. */
export function getMailboxEnv(env: Readonly<Record<string, string | undefined>> = process.env): MailboxEnv {
  const portRaw = env.OUTBOUND_SMTP_PORT?.trim();
  const port = portRaw ? Number(portRaw) : SMTP_PORT_PADRAO;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(
      `OUTBOUND_SMTP_PORT inválida: "${portRaw}". Use 465 (TLS direto, padrão) ou 587 (STARTTLS obrigatório).`,
    );
  }
  return {
    user: env.OUTBOUND_SMTP_USER?.trim().toLowerCase() || null,
    // A tela do Google mostra a senha de app em quatro blocos: os espaços não fazem parte dela.
    appPassword: env.OUTBOUND_SMTP_APP_PASSWORD?.replace(/\s+/g, "") || null,
    host: env.OUTBOUND_SMTP_HOST?.trim() || SMTP_HOST_PADRAO,
    port,
    fromName: env.OUTBOUND_MAILBOX_FROM_NAME?.trim() || FROM_NAME_PADRAO,
  };
}

/** Lança com mensagem acionável se faltar o que o envio pela caixa exige. */
export function assertMailboxReady(env: MailboxEnv): asserts env is MailboxEnvPronta {
  const faltam: string[] = [];
  if (!env.user) faltam.push("OUTBOUND_SMTP_USER");
  if (!env.appPassword) faltam.push("OUTBOUND_SMTP_APP_PASSWORD");
  if (faltam.length > 0) {
    throw new Error(
      `A caixa de envio não está configurada (falta ${faltam.join(" e ")}). Rode: pnpm outbound:mailbox setup`,
    );
  }
  if (!enderecoValido(env.user as string)) {
    throw new Error(
      "OUTBOUND_SMTP_USER precisa ser o endereço completo da caixa (nome@dominio). Rode: pnpm outbound:mailbox setup",
    );
  }
}

/* ─── Mensagem ─────────────────────────────────────────────────────────────── */

/** `Message-ID` novo no domínio do remetente: `<uuid@dominio>`. */
export function novoMessageId(enderecoDoRemetente: string, uuid: string = randomUUID()): string {
  const dominio = dominioDoEndereco(enderecoDoRemetente);
  if (dominio === "") {
    throw new Error("Não dá para gerar o Message-ID: o endereço do remetente não tem formato de e-mail.");
  }
  return `<${uuid}@${dominio}>`;
}

const MESSAGE_ID_RE = /^<[^\s<>@]+@[^\s<>@]+>$/;

/** Prefixos de resposta e de encaminhamento que os programas de e-mail põem no assunto (o Outlook em português usa RES: e ENC:). */
const PREFIXO_DE_ASSUNTO_RE = /^(?:re|res|resp|enc|fw|fwd|aw|tr|rv)(?:\[\d+\])?\s*:\s*/i;

/** O assunto sem os prefixos de resposta e encaminhamento acumulados ("RES: Re: Fwd: x" vira "x"). */
export function assuntoSemPrefixo(assunto: string): string {
  let limpo = assunto.trim();
  while (PREFIXO_DE_ASSUNTO_RE.test(limpo)) limpo = limpo.replace(PREFIXO_DE_ASSUNTO_RE, "").trim();
  return limpo;
}

/**
 * "Re: <assunto>", sem dobrar o prefixo: "RES: uma ideia" (resposta vinda do Outlook em português) vira
 * "Re: uma ideia", e não "Re: RES: uma ideia". Reconhece RE, RES, ENC, FW e Fwd, em qualquer caixa.
 */
export function assuntoDeResposta(assuntoDoPrimeiroToque: string): string {
  const limpo = assuntoDoPrimeiroToque.trim();
  if (/^re:\s/i.test(limpo) && !PREFIXO_DE_ASSUNTO_RE.test(limpo.replace(/^re:\s*/i, ""))) return limpo;
  const semPrefixo = assuntoSemPrefixo(limpo);
  return semPrefixo === "" ? "Re:" : `Re: ${semPrefixo}`;
}

export interface MensagemPessoalInput {
  para: string;
  /** Assunto do toque. Em follow-up é ignorado: vale "Re: <assunto do primeiro toque>". */
  assunto: string;
  /** Texto puro, sem assinatura (a oficial de signature.ts é anexada aqui). */
  corpo: string;
  messageId: string;
  /** Presente em follow-up: a mensagem entra na MESMA conversa do primeiro toque. */
  conversa?: {
    assuntoDoPrimeiroToque: string;
    /** `Message-ID` do primeiro toque (vira `In-Reply-To`). */
    messageIdDoPrimeiroToque: string;
    /** `Message-ID` dos follow-ups já enviados, em ordem (entram em `References` depois do primeiro). */
    messageIdsSeguintes?: string[];
    /**
     * Resposta a uma mensagem do lead (PRD-PROSPECT §6.6): o `Message-ID` dela vira
     * `In-Reply-To` e entra no fim de `References`, e a resposta cai na conversa dele.
     */
    respondendoA?: string;
  };
}

/**
 * Monta a mensagem de uma pessoa: o texto, a assinatura oficial e o HTML mínimo
 * que a casa já usa (`textToMinimalHtml` + `signatureHtml`). Recusa o que quebraria
 * cabeçalho (quebra de linha no assunto, destinatário que não é UM endereço).
 */
export function mensagemPessoal(input: MensagemPessoalInput): MailMessage {
  const para = input.para.trim().toLowerCase();
  if (!enderecoValido(para)) throw new Error("Destinatário inválido: precisa ser um único endereço de e-mail.");
  const assunto = input.conversa ? assuntoDeResposta(input.conversa.assuntoDoPrimeiroToque) : input.assunto.trim();
  if (assunto === "" || assunto === "Re:") throw new Error("Assunto vazio: a mensagem não é enviada sem assunto.");
  if (/[\r\n]/.test(assunto)) throw new Error("O assunto tem quebra de linha: a mensagem não é enviada.");
  const corpo = input.corpo.trim();
  if (corpo === "") throw new Error("Corpo vazio: a mensagem não é enviada.");
  const ids = [
    input.messageId,
    ...(input.conversa ? [input.conversa.messageIdDoPrimeiroToque, ...(input.conversa.messageIdsSeguintes ?? [])] : []),
    ...(input.conversa?.respondendoA !== undefined ? [input.conversa.respondendoA] : []),
  ];
  if (ids.some((id) => !MESSAGE_ID_RE.test(id))) {
    throw new Error("Message-ID fora do formato <id@dominio>: a mensagem não é enviada.");
  }
  const msg: MailMessage = {
    to: para,
    subject: assunto,
    text: `${corpo}\n\n${SIGNATURE_TEXT}`,
    html: `${textToMinimalHtml(corpo)}\n${signatureHtml()}`,
    messageId: input.messageId,
  };
  if (input.conversa) {
    msg.inReplyTo = input.conversa.messageIdDoPrimeiroToque;
    msg.references = [input.conversa.messageIdDoPrimeiroToque, ...(input.conversa.messageIdsSeguintes ?? [])];
    const respondendoA = input.conversa.respondendoA;
    if (respondendoA !== undefined) {
      msg.inReplyTo = respondendoA;
      if (!msg.references.includes(respondendoA)) msg.references.push(respondendoA);
    }
  }
  return msg;
}

/**
 * O que é entregue ao nodemailer. Só o que um cliente de e-mail comum poria:
 * From, To, Subject, Message-ID e, em follow-up, In-Reply-To e References (Date,
 * MIME-Version e Content-Type o nodemailer acrescenta). Nenhum `headers`, `list`,
 * `priority` ou `replyTo`. Texto e HTML vão sempre como string, e o acesso a
 * arquivo e a URL fica desligado: conteúdo de carta nunca vira leitura de disco ou rede.
 */
export function opcoesDeEnvio(msg: MailMessage, de: Remetente): SendMailOptions {
  const opcoes: SendMailOptions = {
    from: { name: de.nome, address: de.endereco },
    to: msg.to,
    subject: msg.subject,
    text: msg.text,
    html: msg.html,
    messageId: msg.messageId,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  if (msg.inReplyTo) opcoes.inReplyTo = msg.inReplyTo;
  if (msg.references && msg.references.length > 0) opcoes.references = msg.references;
  return opcoes;
}

/* ─── Erros ────────────────────────────────────────────────────────────────── */

interface ErroCru {
  code?: unknown;
  responseCode?: unknown;
  response?: unknown;
  syscall?: unknown;
  message?: unknown;
}

const CODIGOS_DE_AUTH = new Set(["EAUTH", "ENOAUTH", "EOAUTH2"]);
const RESPOSTAS_DE_AUTH = new Set([530, 534, 535]);
/** Falhas em que a conexão nem chegou a existir: nada pode ter saído. */
const CODIGOS_SEM_CONEXAO = new Set(["EDNS", "ETLS", "ENOTFOUND", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH"]);

const AUTH_GENERICA =
  "Login recusado pelo servidor. Causas possíveis, nesta ordem: (1) senha de app digitada errada ou revogada: " +
  "ela tem 16 letras, gere outra em myaccount.google.com/apppasswords; (2) verificação em duas etapas desligada " +
  "na conta: sem ela o Google não cria nem aceita senha de app; (3) senha de app bloqueada pelo administrador do " +
  "Workspace: no Admin Console, em Segurança, Autenticação, Verificação em duas etapas, os usuários precisam " +
  "poder ativar a verificação. Confira também se o endereço é o da própria caixa.";

/**
 * Traduz o erro do nodemailer para o domínio. O texto cru do servidor NÃO passa
 * adiante (uma recusa de destinatário traz o endereço dele): fica só o código.
 */
export function traduzirErroSmtp(err: unknown, onde?: { host: string; port: number }): MailChannelError {
  if (err instanceof MailChannelError) return err;
  const cru = (typeof err === "object" && err !== null ? err : {}) as ErroCru;
  const code = typeof cru.code === "string" ? cru.code : "";
  const responseCode = typeof cru.responseCode === "number" ? cru.responseCode : 0;
  const response = typeof cru.response === "string" ? cru.response : "";
  const status = response.match(/\b[245]\.\d{1,3}\.\d{1,3}\b/)?.[0] ?? "";
  const codigo = responseCode ? `SMTP ${responseCode}${status ? ` ${status}` : ""}` : code || "erro desconhecido";
  const servidor = onde ? `${onde.host}:${onde.port}` : "o servidor de e-mail";

  if (CODIGOS_DE_AUTH.has(code) || RESPOSTAS_DE_AUTH.has(responseCode)) {
    if (code === "ENOAUTH" || /missing credentials/i.test(String(cru.message ?? ""))) {
      return new MailChannelError("auth", codigo, "Faltam as credenciais da caixa. Rode: pnpm outbound:mailbox setup");
    }
    if (status === "5.7.9" || /application-specific password required/i.test(response)) {
      return new MailChannelError(
        "auth",
        codigo,
        "O Google recusou a senha normal da conta e pede uma senha de app. Gere uma em myaccount.google.com/apppasswords e rode o setup de novo.",
      );
    }
    if (status === "5.7.14" || /web browser|webloginrequired/i.test(response)) {
      return new MailChannelError(
        "auth",
        codigo,
        "O Google bloqueou este login por segurança. Entre na conta pelo navegador, confirme que foi você e tente de novo.",
      );
    }
    if (responseCode === 454 || /too many login attempts/i.test(response)) {
      return new MailChannelError(
        "auth",
        codigo,
        "Muitas tentativas de login seguidas. Espere alguns minutos antes de tentar de novo.",
      );
    }
    return new MailChannelError("auth", codigo, `${AUTH_GENERICA} (${codigo})`);
  }

  if (responseCode >= 400) {
    if (status === "5.4.5" || /daily (user )?sending (limit|quota)/i.test(response)) {
      return new MailChannelError(
        "rejeitado",
        codigo,
        `A caixa atingiu o limite diário de envio do provedor (${codigo}). Nada mais sai hoje.`,
      );
    }
    const quando = responseCode < 500 ? "recusou por enquanto" : "recusou";
    return new MailChannelError(
      "rejeitado",
      codigo,
      `O servidor ${quando} a mensagem (${codigo}). Ela não foi enviada.`,
    );
  }

  if (CODIGOS_SEM_CONEXAO.has(code) || cru.syscall === "connect" || cru.syscall === "getaddrinfo") {
    return new MailChannelError(
      "conexao",
      codigo,
      `Não deu para conectar a ${servidor} (${codigo}). Confira a internet e tente de novo. Nada foi enviado.`,
    );
  }

  return new MailChannelError(
    "incerto",
    codigo,
    `A conexão com ${servidor} caiu no meio da operação (${codigo}). Não dá para saber se a mensagem saiu.`,
  );
}

/* ─── Implementação ────────────────────────────────────────────────────────── */

/** O pedaço do transporte do nodemailer que o canal usa (o transporte falso dos testes também serve). */
export interface TransporteDeEmail {
  sendMail(opcoes: SendMailOptions): Promise<{ messageId?: string }>;
  verify(): Promise<unknown>;
}

/** Canal sobre qualquer transporte. O de produção é `createSmtpChannel`. */
export function createMailChannel(
  transporte: TransporteDeEmail,
  de: Remetente,
  onde?: { host: string; port: number },
): MailChannel {
  return {
    async send(msg) {
      try {
        const info = await transporte.sendMail(opcoesDeEnvio(msg, de));
        return { messageId: info.messageId || msg.messageId };
      } catch (err) {
        throw traduzirErroSmtp(err, onde);
      }
    },
    async verify() {
      try {
        await transporte.verify();
      } catch (err) {
        const traduzido = traduzirErroSmtp(err, onde);
        // No login nada é enviado: conexão que cai aqui é falha de conexão, não envio incerto.
        if (traduzido.tipo === "incerto") {
          throw new MailChannelError(
            "conexao",
            traduzido.codigo,
            `A conexão com ${onde ? `${onde.host}:${onde.port}` : "o servidor de e-mail"} caiu antes do login (${traduzido.codigo}). Nada foi enviado.`,
          );
        }
        throw traduzido;
      }
    },
  };
}

/**
 * Canal SMTP da caixa própria. Porta 465 = TLS desde o primeiro byte; qualquer
 * outra porta exige STARTTLS (nunca conversa em claro). Uma conexão por mensagem:
 * o gotejamento deixa minutos entre um e-mail e outro.
 */
export function createSmtpChannel(env: MailboxEnvPronta): MailChannel {
  const transporte = nodemailer.createTransport({
    host: env.host,
    port: env.port,
    secure: env.port === 465,
    requireTLS: env.port !== 465,
    auth: { user: env.user, pass: env.appPassword },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  return createMailChannel(transporte, { nome: env.fromName, endereco: env.user }, { host: env.host, port: env.port });
}
