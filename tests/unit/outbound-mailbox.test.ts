// @vitest-environment node
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import nodemailer from "nodemailer";
import { describe, expect, it } from "vitest";
import {
  assertMailboxReady,
  assuntoDeResposta,
  createMailChannel,
  getMailboxEnv,
  MailChannelError,
  mensagemPessoal,
  novoMessageId,
  opcoesDeEnvio,
  traduzirErroSmtp,
  type MailMessage,
  type TransporteDeEmail,
} from "../../src/lib/outbound/mailbox";
import {
  gravarEnvLocal,
  mesmoDominio,
  normalizarSenhaDeApp,
  pareceSenhaDeApp,
  upsertEnvLines,
} from "../../src/lib/outbound/mailbox-setup";
import { SIGNATURE, SIGNATURE_TEXT, signatureHtml } from "../../src/lib/outbound/signature";

/** Dados INVENTADOS: nenhuma pessoa, empresa, caixa ou senha real. */
const DE = { nome: "Remetente Exemplo", endereco: "remetente@remetente-exemplo.com.br" };
const PARA = "marina@aurora-exemplo.com.br";
const ASSUNTO = "recebimento nos três armazéns";
const CORPO =
  "Marina, li que você centralizou o recebimento dos três armazéns.\n\nComo vocês conferem hoje o que chega contra o pedido?";
const ID_T1 = novoMessageId(DE.endereco, "11111111-1111-4111-8111-111111111111");
const ID_T2 = novoMessageId(DE.endereco, "22222222-2222-4222-8222-222222222222");
const ID_T3 = novoMessageId(DE.endereco, "33333333-3333-4333-8333-333333333333");

function t1(): MailMessage {
  return mensagemPessoal({ para: PARA, assunto: ASSUNTO, corpo: CORPO, messageId: ID_T1 });
}

/** Passa a mensagem pelo transporte falso do nodemailer e devolve o texto cru (RFC 5322), como sairia para o SMTP. */
async function cru(msg: MailMessage): Promise<string> {
  const transporte = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const info = await transporte.sendMail(opcoesDeEnvio(msg, DE));
  return String(info.message);
}

/** Cabeçalhos do bloco inicial, com as linhas dobradas reunidas. */
function cabecalhos(textoCru: string): Map<string, string> {
  const bloco = (textoCru.split("\n\n")[0] ?? "").replace(/\n[ \t]+/g, " ");
  const out = new Map<string, string>();
  for (const linha of bloco.split("\n")) {
    const i = linha.indexOf(":");
    out.set(linha.slice(0, i).toLowerCase(), linha.slice(i + 1).trim());
  }
  return out;
}

describe("mensagem de uma pessoa (cabeçalhos)", () => {
  it("sai só com o que um cliente de e-mail comum põe", async () => {
    const h = cabecalhos(await cru(t1()));
    expect([...h.keys()].sort()).toEqual(
      ["content-type", "date", "from", "message-id", "mime-version", "subject", "to"].sort(),
    );
    expect(h.get("from")).toBe(`${DE.nome} <${DE.endereco}>`);
    expect(h.get("to")).toBe(PARA);
    expect(h.get("message-id")).toBe(ID_T1);
    expect(h.get("content-type")).toMatch(/^multipart\/alternative/);
  });

  it("não leva cabeçalho de lista, de campanha, de rastreio nem de ferramenta", async () => {
    const textoCru = await cru(t1());
    const nomes = [...cabecalhos(textoCru).keys()];
    const proibidos = /^(list-|x-|precedence|reply-to|feedback-id|auto-submitted|return-receipt|disposition-)/;
    expect(nomes.filter((n) => proibidos.test(n))).toEqual([]);
    expect(textoCru).not.toMatch(/list-unsubscribe|x-entity-ref-id|x-campaign|x-mailer|precedence:\s*bulk/i);
  });

  it("não leva pixel nem link de rastreio: sem imagem, e os únicos links são os da assinatura oficial", () => {
    const msg = t1();
    expect(msg.html).not.toMatch(/<img|background=|\.gif|\.png|width="1"/i);
    const hrefs = [...msg.html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(hrefs)).toEqual(new Set([SIGNATURE.siteUrl, `mailto:${SIGNATURE.email}`, SIGNATURE.whatsappUrl]));
  });

  it("texto puro com a assinatura oficial e HTML mínimo espelhando o texto, sem travessão", () => {
    const msg = t1();
    expect(msg.text).toBe(`${CORPO}\n\n${SIGNATURE_TEXT}`);
    expect(msg.html).toContain("<p>Marina, li que você centralizou o recebimento dos três armazéns.</p>");
    expect(`${msg.subject}\n${msg.text}`).not.toMatch(/[—–]/);
  });

  it("a assinatura traz a linha de saída antes da linha legal, no texto e no HTML (PRD-PROSPECT §16)", () => {
    const saida = "Se não fizer sentido para você, é só me avisar que eu não escrevo mais.";
    expect(SIGNATURE.saida).toBe(saida);
    const linhas = SIGNATURE_TEXT.split("\n");
    expect(linhas.at(-2)).toBe(saida);
    expect(linhas.at(-1)).toBe(SIGNATURE.legal);
    const html = signatureHtml();
    expect(html).toContain(saida);
    expect(html.indexOf(saida)).toBeLessThan(html.indexOf(SIGNATURE.legal));
    expect(`${SIGNATURE_TEXT}\n${html}`).not.toMatch(/[—–]/);
    const msg = t1();
    expect(msg.text).toContain(saida);
    expect(msg.html).toContain(saida);
  });

  it("o Message-ID é nosso, no domínio do remetente", () => {
    expect(novoMessageId(DE.endereco)).toMatch(/^<[0-9a-f-]{36}@remetente-exemplo\.com\.br>$/);
    expect(novoMessageId(DE.endereco)).not.toBe(novoMessageId(DE.endereco));
    expect(() => novoMessageId("sem-arroba")).toThrow(/Message-ID/);
  });
});

describe("follow-up na MESMA conversa", () => {
  it("t2 responde ao t1: In-Reply-To e References no t1, assunto Re: <assunto do t1>", async () => {
    const t2 = mensagemPessoal({
      para: PARA,
      assunto: "outro assunto que não vale",
      corpo: "Marina, volto no assunto com uma pergunta mais curta: a conferência ainda é feita em planilha?",
      messageId: ID_T2,
      conversa: { assuntoDoPrimeiroToque: ASSUNTO, messageIdDoPrimeiroToque: ID_T1 },
    });
    expect(t2.subject).toBe(`Re: ${ASSUNTO}`);
    expect(t2.inReplyTo).toBe(ID_T1);
    expect(t2.references).toEqual([ID_T1]);

    const h = cabecalhos(await cru(t2));
    expect(h.get("in-reply-to")).toBe(ID_T1);
    expect(h.get("references")).toBe(ID_T1);
    expect(h.get("message-id")).toBe(ID_T2);
    expect([...h.keys()].sort()).toEqual(
      [
        "content-type",
        "date",
        "from",
        "in-reply-to",
        "message-id",
        "mime-version",
        "references",
        "subject",
        "to",
      ].sort(),
    );
  });

  it("t3 continua apontando para o t1 e lista a conversa inteira em References", async () => {
    const t3 = mensagemPessoal({
      para: PARA,
      assunto: "x",
      corpo: "Marina, última mensagem minha sobre isso. Se não for assunto seu, me diga com quem falar.",
      messageId: ID_T3,
      conversa: { assuntoDoPrimeiroToque: ASSUNTO, messageIdDoPrimeiroToque: ID_T1, messageIdsSeguintes: [ID_T2] },
    });
    const h = cabecalhos(await cru(t3));
    expect(h.get("in-reply-to")).toBe(ID_T1);
    expect(h.get("references")).toBe(`${ID_T1} ${ID_T2}`);
    expect(t3.subject).toBe(`Re: ${ASSUNTO}`);
  });

  it("não dobra o prefixo Re:", () => {
    expect(assuntoDeResposta("Re: conferência")).toBe("Re: conferência");
    expect(assuntoDeResposta("  conferência ")).toBe("Re: conferência");
  });

  it("reconhece os prefixos dos programas de e-mail: RES:, ENC:, FW: e Fwd: (e os acumulados)", () => {
    expect(assuntoDeResposta("RES: conferência")).toBe("Re: conferência");
    expect(assuntoDeResposta("res: RE: conferência")).toBe("Re: conferência");
    expect(assuntoDeResposta("ENC: conferência")).toBe("Re: conferência");
    expect(assuntoDeResposta("FW: conferência")).toBe("Re: conferência");
    expect(assuntoDeResposta("Fwd: Re: conferência")).toBe("Re: conferência");
    expect(assuntoDeResposta("Re: RES: conferência")).toBe("Re: conferência");
    // palavra que só começa igual não é prefixo
    expect(assuntoDeResposta("Reserva de doca")).toBe("Re: Reserva de doca");
    expect(assuntoDeResposta("Encomenda: prazo")).toBe("Re: Encomenda: prazo");
  });
});

describe("mensagemPessoal recusa o que quebraria cabeçalho", () => {
  const base = { para: PARA, assunto: ASSUNTO, corpo: CORPO, messageId: ID_T1 };

  it("quebra de linha no assunto (injeção de cabeçalho)", () => {
    expect(() => mensagemPessoal({ ...base, assunto: "oi\nBcc: outro@exemplo.com.br" })).toThrow(/quebra de linha/);
  });

  it("mais de um destinatário ou endereço malformado", () => {
    expect(() => mensagemPessoal({ ...base, para: `${PARA}, outro@exemplo.com.br` })).toThrow(/único endereço/);
    expect(() => mensagemPessoal({ ...base, para: "Marina <marina@aurora-exemplo.com.br>" })).toThrow(/único endereço/);
    expect(() => mensagemPessoal({ ...base, para: "sem-arroba" })).toThrow(/único endereço/);
  });

  it("corpo ou assunto vazio e Message-ID fora do formato", () => {
    expect(() => mensagemPessoal({ ...base, corpo: "  " })).toThrow(/Corpo vazio/);
    expect(() => mensagemPessoal({ ...base, assunto: " " })).toThrow(/Assunto vazio/);
    expect(() => mensagemPessoal({ ...base, messageId: "sem-sinais@exemplo.com.br" })).toThrow(/Message-ID/);
    expect(() =>
      mensagemPessoal({ ...base, conversa: { assuntoDoPrimeiroToque: ASSUNTO, messageIdDoPrimeiroToque: "" } }),
    ).toThrow(/Message-ID/);
  });
});

describe("traduzirErroSmtp", () => {
  const SEGREDO = "segredoinventado";

  it("login recusado (535): erro de autenticação com as três causas, sem o texto cru", () => {
    const e = traduzirErroSmtp({
      code: "EAUTH",
      responseCode: 535,
      response:
        "535-5.7.8 Username and Password not accepted. For more information, go to\n535 5.7.8 https://support.exemplo/",
      message: `Invalid login: 535-5.7.8 ${SEGREDO}`,
    });
    expect(e).toBeInstanceOf(MailChannelError);
    expect(e.tipo).toBe("auth");
    expect(e.codigo).toBe("SMTP 535 5.7.8");
    expect(e.message).toMatch(/senha de app digitada errada/);
    expect(e.message).toMatch(/verificação em duas etapas desligada/);
    expect(e.message).toMatch(/bloqueada pelo administrador/);
    expect(e.message).not.toContain(SEGREDO);
    expect(e.message).not.toMatch(/[—–]/);
  });

  it("senha normal no lugar da senha de app (534 5.7.9)", () => {
    const e = traduzirErroSmtp({
      code: "EAUTH",
      responseCode: 534,
      response: "534-5.7.9 Application-specific password required.",
    });
    expect(e.tipo).toBe("auth");
    expect(e.message).toMatch(/pede uma senha de app/);
  });

  it("sem credenciais", () => {
    expect(traduzirErroSmtp({ code: "ENOAUTH" }).message).toMatch(/outbound:mailbox setup/);
  });

  it("recusa de destinatário: fica só o código, nunca o endereço que o servidor devolve", () => {
    const e = traduzirErroSmtp({
      code: "EENVELOPE",
      responseCode: 550,
      response: `550-5.1.1 <${PARA}> The email account that you tried to reach does not exist.`,
      message: `Can't send mail - all recipients were rejected: 550-5.1.1 <${PARA}>`,
    });
    expect(e.tipo).toBe("rejeitado");
    expect(e.codigo).toBe("SMTP 550 5.1.1");
    expect(`${e.message} ${e.codigo}`).not.toContain("@");
  });

  it("limite diário do provedor e recusa temporária", () => {
    const limite = traduzirErroSmtp({
      code: "EMESSAGE",
      responseCode: 550,
      response: "550 5.4.5 Daily user sending limit exceeded.",
    });
    expect(limite.tipo).toBe("rejeitado");
    expect(limite.message).toMatch(/limite diário/);
    const temporario = traduzirErroSmtp({
      code: "EENVELOPE",
      responseCode: 421,
      response: "421 4.7.0 Try again later",
    });
    expect(temporario.tipo).toBe("rejeitado");
    expect(temporario.message).toMatch(/por enquanto/);
  });

  it("sem conexão nada saiu; conexão que cai no meio é incerta", () => {
    expect(traduzirErroSmtp({ code: "EDNS" }, { host: "smtp.exemplo", port: 465 }).tipo).toBe("conexao");
    expect(traduzirErroSmtp({ code: "ESOCKET", syscall: "connect" }).tipo).toBe("conexao");
    const meio = traduzirErroSmtp({ code: "ETIMEDOUT", message: "Timeout" });
    expect(meio.tipo).toBe("incerto");
    expect(meio.message).toMatch(/Não dá para saber/);
    expect(traduzirErroSmtp("qualquer coisa").tipo).toBe("incerto");
  });
});

describe("createMailChannel", () => {
  function transporte(over: Partial<TransporteDeEmail> = {}): TransporteDeEmail & { enviadas: unknown[] } {
    const enviadas: unknown[] = [];
    return {
      enviadas,
      async sendMail(opcoes) {
        enviadas.push(opcoes);
        return { messageId: opcoes.messageId };
      },
      async verify() {
        return true;
      },
      ...over,
    };
  }

  it("envia exatamente as opções de uma mensagem pessoal e devolve o Message-ID", async () => {
    const t = transporte();
    const canal = createMailChannel(t, DE);
    await expect(canal.send(t1())).resolves.toEqual({ messageId: ID_T1 });
    expect(t.enviadas).toHaveLength(1);
    const opcoes = t.enviadas[0] as Record<string, unknown>;
    expect(Object.keys(opcoes).sort()).toEqual(
      ["disableFileAccess", "disableUrlAccess", "from", "html", "messageId", "subject", "text", "to"].sort(),
    );
    expect(opcoes.disableFileAccess).toBe(true);
    expect(opcoes.disableUrlAccess).toBe(true);
  });

  it("erro do transporte vira MailChannelError traduzido", async () => {
    const canal = createMailChannel(
      transporte({
        async sendMail() {
          throw Object.assign(new Error("Message failed"), {
            code: "EMESSAGE",
            responseCode: 552,
            response: "552 5.2.3",
          });
        },
      }),
      DE,
    );
    await expect(canal.send(t1())).rejects.toMatchObject({ tipo: "rejeitado", codigo: "SMTP 552 5.2.3" });
  });

  it("no verify, conexão que cai é falha de conexão (nada foi enviado) e login recusado é auth", async () => {
    const cai = createMailChannel(
      transporte({
        async verify() {
          throw Object.assign(new Error("Timeout"), { code: "ETIMEDOUT" });
        },
      }),
      DE,
    );
    await expect(cai.verify()).rejects.toMatchObject({ tipo: "conexao" });
    const recusa = createMailChannel(
      transporte({
        async verify() {
          throw Object.assign(new Error("Invalid login"), { code: "EAUTH", responseCode: 535, response: "535 5.7.8" });
        },
      }),
      DE,
    );
    await expect(recusa.verify()).rejects.toMatchObject({ tipo: "auth" });
  });
});

describe("getMailboxEnv e assertMailboxReady", () => {
  it("padrões: smtp.gmail.com, 465, nome do remetente", () => {
    expect(getMailboxEnv({})).toEqual({
      user: null,
      appPassword: null,
      host: "smtp.gmail.com",
      port: 465,
      fromName: "Luigi Choffe",
    });
  });

  it("lê as variáveis, tira os espaços da senha de app e recusa porta inválida", () => {
    const env = getMailboxEnv({
      OUTBOUND_SMTP_USER: " Remetente@Remetente-Exemplo.com.br ",
      OUTBOUND_SMTP_APP_PASSWORD: "abcd efgh ijkl mnop",
      OUTBOUND_SMTP_HOST: "smtp.exemplo.com.br",
      OUTBOUND_SMTP_PORT: "587",
      OUTBOUND_MAILBOX_FROM_NAME: "Remetente Exemplo",
    });
    expect(env).toEqual({
      user: "remetente@remetente-exemplo.com.br",
      appPassword: "abcdefghijklmnop",
      host: "smtp.exemplo.com.br",
      port: 587,
      fromName: "Remetente Exemplo",
    });
    expect(() => getMailboxEnv({ OUTBOUND_SMTP_PORT: "abc" })).toThrow(/OUTBOUND_SMTP_PORT inválida/);
  });

  it("sem configuração, o erro manda rodar o setup e não mostra valor nenhum", () => {
    expect(() => assertMailboxReady(getMailboxEnv({}))).toThrow(/pnpm outbound:mailbox setup/);
    expect(() => assertMailboxReady(getMailboxEnv({ OUTBOUND_SMTP_USER: "x@exemplo.com.br" }))).toThrow(
      /falta OUTBOUND_SMTP_APP_PASSWORD/,
    );
    expect(() =>
      assertMailboxReady(
        getMailboxEnv({ OUTBOUND_SMTP_USER: "sem-arroba", OUTBOUND_SMTP_APP_PASSWORD: "abcdefghijklmnop" }),
      ),
    ).toThrow(/endereço completo/);
  });
});

describe("setup: edição do .env.local", () => {
  const NOVOS = {
    OUTBOUND_SMTP_USER: "remetente@remetente-exemplo.com.br",
    OUTBOUND_SMTP_APP_PASSWORD: "abcdefghijklmnop",
  };

  it("substitui só as linhas pedidas e preserva comentários, ordem e o resto", () => {
    const antes = [
      "# banco",
      "OUTBOUND_DATABASE_URL=postgres://exemplo",
      "",
      "OUTBOUND_SMTP_USER=antigo@remetente-exemplo.com.br",
      'OUTBOUND_REPLY_TO="a@exemplo.com.br, b@exemplo.com.br"',
      "OUTBOUND_SMTP_APP_PASSWORD=velhavelhavelhav",
      "# fim",
      "",
    ].join("\n");
    expect(upsertEnvLines(antes, NOVOS)).toBe(
      [
        "# banco",
        "OUTBOUND_DATABASE_URL=postgres://exemplo",
        "",
        "OUTBOUND_SMTP_USER=remetente@remetente-exemplo.com.br",
        'OUTBOUND_REPLY_TO="a@exemplo.com.br, b@exemplo.com.br"',
        "OUTBOUND_SMTP_APP_PASSWORD=abcdefghijklmnop",
        "# fim",
        "",
      ].join("\n"),
    );
  });

  it("acrescenta no fim quando a variável não existe, cria do zero e tira linha repetida", () => {
    expect(upsertEnvLines("A=1", NOVOS)).toBe(
      "A=1\nOUTBOUND_SMTP_USER=remetente@remetente-exemplo.com.br\nOUTBOUND_SMTP_APP_PASSWORD=abcdefghijklmnop\n",
    );
    expect(upsertEnvLines("", { X: "1" })).toBe("X=1\n");
    expect(upsertEnvLines("X=1\nY=2\nexport X=3\n", { X: "9" })).toBe("X=9\nY=2\n");
  });

  it("mantém a quebra de linha do arquivo e põe aspas no valor que precisa", () => {
    expect(upsertEnvLines("A=1\r\nB=2\r\n", { B: "3" })).toBe("A=1\r\nB=3\r\n");
    const comEspaco = upsertEnvLines("", { SENHA: "tem espaço # e cerquilha" });
    expect(parseEnv(comEspaco).SENHA).toBe("tem espaço # e cerquilha");
    expect(parseEnv(upsertEnvLines("", { SENHA: "com'aspas" })).SENHA).toBe("com'aspas");
    expect(() => upsertEnvLines("", { SENHA: "duas\nlinhas" })).toThrow(/quebra de linha/);
  });

  it("gravarEnvLocal: cria o arquivo com permissão 600 e o Node lê de volta os mesmos valores", async () => {
    const arquivo = path.join(mkdtempSync(path.join(tmpdir(), "mailbox-env-")), ".env.local");
    await gravarEnvLocal(arquivo, NOVOS);
    expect(statSync(arquivo).mode & 0o777).toBe(0o600);
    expect(parseEnv(readFileSync(arquivo, "utf8"))).toEqual(NOVOS);
  });

  it("gravarEnvLocal: arquivo que já existe fica com o resto intacto e passa a 600", async () => {
    const arquivo = path.join(mkdtempSync(path.join(tmpdir(), "mailbox-env-")), ".env.local");
    writeFileSync(arquivo, "# comentário\nOUTRA=valor\nOUTBOUND_SMTP_USER=antigo@remetente-exemplo.com.br\n", {
      mode: 0o644,
    });
    await gravarEnvLocal(arquivo, NOVOS);
    expect(statSync(arquivo).mode & 0o777).toBe(0o600);
    expect(readFileSync(arquivo, "utf8")).toBe(
      "# comentário\nOUTRA=valor\nOUTBOUND_SMTP_USER=remetente@remetente-exemplo.com.br\nOUTBOUND_SMTP_APP_PASSWORD=abcdefghijklmnop\n",
    );
  });
});

describe("setup: senha de app e e-mail de teste", () => {
  it("a senha de app é digitada em blocos e gravada sem espaços", () => {
    expect(normalizarSenhaDeApp(" abcd efgh ijkl mnop ")).toBe("abcdefghijklmnop");
    expect(pareceSenhaDeApp("abcdefghijklmnop")).toBe(true);
    expect(pareceSenhaDeApp("SenhaNormal123!")).toBe(false);
  });

  it("o teste só vai para o próprio domínio do remetente", () => {
    expect(mesmoDominio(DE.endereco, "outra.caixa@remetente-exemplo.com.br")).toBe(true);
    expect(mesmoDominio(DE.endereco, "OUTRA@Remetente-Exemplo.com.br")).toBe(true);
    expect(mesmoDominio(DE.endereco, PARA)).toBe(false);
    expect(mesmoDominio(DE.endereco, "x@sub.remetente-exemplo.com.br")).toBe(false);
    expect(mesmoDominio(DE.endereco, "sem-arroba")).toBe(false);
  });
});
