// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  CABECALHOS_DA_TRIAGEM,
  classificar,
  contatoParado,
  dataDeVolta,
  ehRelatorioDeEntrega,
  ehRespostaAutomatica,
  enderecoDe,
  esperaDeReconexao,
  idsCitados,
  indexarEstado,
  inicioDaReleitura,
  lerDescadastro,
  lerRelatorio,
  mascararContato,
  motivoDaParada,
  pedeRecarga,
  parsearCabecalhos,
  partesDoRelatorio,
  planoDeLeitura,
  relatorioDoFonte,
  resumoCaixa,
  sequenciaParada,
  textoEscrito,
  triar,
  type Cabecalhos,
  type Classificacao,
} from "../../src/lib/outbound/caixa-core";
import { parsearMensagem } from "../../src/lib/outbound/caixa-imap";
import type { InboxItem } from "../../src/lib/outbound/types";
import { CONTATOS, eml, ENVIOS, envio, idNosso, PROPRIO } from "../fixtures/caixa/base";

const indice = indexarEstado({ sends: ENVIOS, contatos: CONTATOS, supressoes: [], enderecoProprio: PROPRIO });
const RECEBIDA = "2026-12-08T11:00:00Z";

async function classificarEml(nome: string, pasta: "entrada" | "spam" = "entrada"): Promise<Classificacao> {
  const { mensagem } = await parsearMensagem(eml(nome), RECEBIDA);
  return classificar(mensagem, indice, { pasta });
}

function soTriagem(nome: string): Cabecalhos {
  const todos = parsearCabecalhos(eml(nome).toString("latin1"));
  const out: Record<string, string> = {};
  for (const k of CABECALHOS_DA_TRIAGEM) if (k in todos) out[k] = todos[k] as string;
  return out;
}

describe("cabeçalhos", () => {
  it("desdobra linhas, põe o nome em minúsculas e pára na linha em branco", () => {
    const h = parsearCabecalhos(
      "From: Ana <ana@example.com>\r\nReferences: <a@x>\r\n <b@x>\r\nX-Vazio:\r\n\r\nSubject: corpo",
    );
    expect(h.from).toBe("Ana <ana@example.com>");
    expect(h.references).toBe("<a@x> <b@x>");
    expect(h["x-vazio"]).toBe("");
    expect(h.subject).toBeUndefined();
  });

  it("extrai só o endereço do remetente, em minúsculas", () => {
    expect(enderecoDe('"Prado, Ana" <Ana.Prado@Example.COM>')).toBe("ana.prado@example.com");
    expect(enderecoDe("MAILER-DAEMON@mx.example.net (Mail Delivery System)")).toBe("mailer-daemon@mx.example.net");
    expect(enderecoDe("Sem Endereco")).toBe("");
    expect(enderecoDe(undefined)).toBe("");
  });

  it("lista os Message-ID citados, o de In-Reply-To primeiro e depois References do mais novo ao mais antigo", () => {
    expect(idsCitados({ "in-reply-to": "<C@x>", references: "<a@x> <b@x> <c@x>" })).toEqual([
      "<c@x>",
      "<b@x>",
      "<a@x>",
    ]);
    expect(idsCitados({})).toEqual([]);
  });

  it("reconhece relatório de entrega pelos cabeçalhos (Gmail, Microsoft, Postfix) e não confunde gente", () => {
    for (const nome of ["bounce-gmail", "bounce-microsoft", "bounce-postfix-sem-vinculo", "bounce-gmail-temporario"]) {
      const h = soTriagem(nome);
      expect(ehRelatorioDeEntrega(h, enderecoDe(h.from)), nome).toBe(true);
    }
    for (const nome of ["resposta-citacao-gmail", "ausencia-ferias", "pessoal-sem-relacao"]) {
      const h = soTriagem(nome);
      expect(ehRelatorioDeEntrega(h, enderecoDe(h.from)), nome).toBe(false);
    }
  });

  it("a triagem não pede assunto, destinatário nem data", () => {
    expect([...CABECALHOS_DA_TRIAGEM]).toEqual([
      "from",
      "in-reply-to",
      "references",
      "content-type",
      "x-failed-recipients",
      "x-ms-exchange-message-is-ndr",
    ]);
  });
});

describe("triagem só com cabeçalhos", () => {
  const quando = new Date(RECEBIDA);
  const tri = (nome: string, pasta: "entrada" | "spam" = "entrada") =>
    triar(soTriagem(nome), indice, pasta, quando).acao;

  it("lê o que cita um Message-ID nosso ou vem de contato que recebeu carta", () => {
    expect(tri("resposta-citacao-gmail")).toBe("ler");
    expect(tri("resposta-outlook")).toBe("ler");
    expect(tri("resposta-conversa-nova")).toBe("ler");
    expect(tri("ausencia-ferias")).toBe("ler");
    expect(tri("bounce-gmail")).toBe("ler");
    expect(tri("bounce-microsoft")).toBe("ler");
  });

  it("ignora mensagem pessoal sem relação", () => {
    expect(tri("pessoal-sem-relacao")).toBe("ignorar");
  });

  it("relatório de entrega sem vínculo no cabeçalho só é sondado (partes de máquina), nunca lido direto", () => {
    expect(tri("bounce-postfix-sem-vinculo")).toBe("sondar");
    expect(tri("bounce-pessoal-sem-relacao")).toBe("sondar");
  });

  it("na pasta de spam interessa o relatório de entrega e a resposta que CITA um e-mail nosso; o resto não", () => {
    // O filtro do provedor errou: é uma resposta de verdade a uma carta nossa.
    expect(tri("resposta-citacao-gmail", "spam")).toBe("ler");
    // Conversa nova no spam (só casa pelo remetente): continua ignorada.
    expect(tri("resposta-conversa-nova", "spam")).toBe("ignorar");
    expect(tri("bounce-gmail", "spam")).toBe("ler");
  });

  it("mensagem da própria caixa nunca é resposta", () => {
    expect(triar({ from: `Dono <${PROPRIO}>`, "in-reply-to": idNosso(1) }, indice, "entrada", quando).acao).toBe(
      "ignorar",
    );
  });

  it("contato que recebeu carta há mais de 60 dias não é atribuído em conversa nova", () => {
    const velho = indexarEstado({
      sends: [envio("s-velho", "carla", idNosso(3), "2026-09-01T12:00:00Z")],
      contatos: CONTATOS,
      supressoes: [],
      enderecoProprio: PROPRIO,
    });
    expect(triar(soTriagem("resposta-conversa-nova"), velho, "entrada", quando).acao).toBe("ignorar");
    // mas a citação do Message-ID vale sempre
    expect(triar({ from: "x@example.com", "in-reply-to": idNosso(3) }, velho, "entrada", quando).acao).toBe("ler");
  });

  it("envio que falhou ou foi cancelado não torna o remetente um contato nosso", () => {
    const falho = indexarEstado({
      sends: [envio("s-falho", "carla", idNosso(3), "2026-12-01T12:00:00Z", { status: "failed" })],
      contatos: CONTATOS,
      supressoes: [],
    });
    expect(triar(soTriagem("resposta-conversa-nova"), falho, "entrada", quando).acao).toBe("ignorar");
  });
});

describe("classificação: resposta de gente", () => {
  it("resposta com citação longa do Gmail: fica só o que a pessoa escreveu e o vínculo é o toque citado", async () => {
    const c = await classificarEml("resposta-citacao-gmail");
    expect(c.tipo).toBe("resposta");
    if (c.tipo !== "resposta") return;
    expect(c).toMatchObject({
      sendId: "s-ana-2",
      contactId: "ana",
      letterId: "carta-ana",
      revisar: false,
      conversaNova: false,
    });
    expect(c.texto).toContain("Consegue me mostrar como funciona na quinta de manhã?");
    expect(c.texto.endsWith("Ana")).toBe(true);
    expect(c.texto).not.toContain("escreveu:");
    expect(c.texto).not.toContain("voltando ao assunto");
    expect(c.texto).not.toContain(">");
  });

  it("resposta do Outlook em quoted-printable: corta no bloco De/Enviada em e decodifica acentos", async () => {
    const c = await classificarEml("resposta-outlook");
    expect(c.tipo).toBe("resposta");
    if (c.tipo !== "resposta") return;
    expect(c.sendId).toBe("s-bruno-1");
    expect(c.texto).toContain("Quem cuida disso aqui é a Marta");
    expect(c.texto).not.toContain("Enviada em");
    expect(c.texto).not.toContain("controle de temperatura");
  });

  it("resposta em conversa nova: atribuída pelo remetente ao último envio e sem a assinatura", async () => {
    const c = await classificarEml("resposta-conversa-nova");
    expect(c).toMatchObject({ tipo: "resposta", sendId: "s-carla-1", contactId: "carla", conversaNova: true });
    if (c.tipo !== "resposta") return;
    expect(c.texto).toContain("Pode me ligar hoje depois das 15h?");
    expect(c.texto).not.toContain("Coordenadora de Logística");
  });

  it("resposta intercalada na citação: na dúvida guarda o texto inteiro", async () => {
    const c = await classificarEml("resposta-inline");
    expect(c.tipo).toBe("resposta");
    if (c.tipo !== "resposta") return;
    expect(c.texto).toContain("Sou eu mesma, toda manhã.");
    expect(c.texto).toContain("Planilha, e é o que mais me toma tempo.");
    expect(c.texto).toContain("> Lia, quem monta o roteiro de coleta hoje?");
  });

  it("sem vínculo com envio nosso é ignorar, mesmo com o corpo na mão", async () => {
    expect(await classificarEml("pessoal-sem-relacao")).toEqual({ tipo: "ignorar" });
    expect(await classificarEml("bounce-pessoal-sem-relacao")).toEqual({ tipo: "ignorar" });
  });
});

describe("texto escrito pela pessoa", () => {
  it("corta citação com cabeçalho em inglês e bloco só de linhas citadas", () => {
    expect(
      textoEscrito("Sounds good.\n\nOn Mon, Dec 7, 2026 at 9:12 AM Dono <d@example.com> wrote:\n> Oi\n> tudo bem")
        .texto,
    ).toBe("Sounds good.");
    expect(textoEscrito("Pode ser.\n\n> pergunta antiga\n> outra linha").texto).toBe("Pode ser.");
  });

  it("corta em Mensagem original e em rodapé de celular", () => {
    expect(textoEscrito("Ok, me liga.\n\n-----Mensagem original-----\nDe: Dono\nAssunto: x\n\ntexto").texto).toBe(
      "Ok, me liga.",
    );
    expect(textoEscrito("Fechado.\n\nEnviado do meu iPhone").texto).toBe("Fechado.");
  });

  it("não corta frase comum que começa com Em ou De", () => {
    const t = "Em 2025 trocamos de sistema e ele escreveu tudo do zero.\nDe: nada, obrigado.";
    expect(textoEscrito(t)).toEqual({ texto: t, cortou: false });
  });

  it("se o corte deixaria vazio (pessoa escreveu só dentro da citação), guarda tudo", () => {
    const t = "Em seg., 7 de dez. de 2026 às 09:12, Dono <d@example.com> escreveu:\n> pergunta";
    expect(textoEscrito(t)).toEqual({ texto: t, cortou: false });
  });
});

describe("descadastro (conservador)", () => {
  it.each([
    "Por favor, não me escreva mais.",
    "Não me envie mais e-mails",
    "remover",
    "Pare",
    "PARE.",
    "unsubscribe",
    "Unsubscribe please",
    "Favor remover meu e-mail da sua lista.",
    "Me tire dessa lista",
    "Sem interesse, favor não contatar.",
    "Não quero receber esse tipo de mensagem",
    "Please remove me from your list",
    "Stop emailing me.",
    "Do not contact me again",
    "Solicito meu descadastro",
  ])("pedido claro e curto suprime: %s", (texto) => {
    expect(lerDescadastro(texto)).toEqual({ descadastro: true, revisar: false });
  });

  it.each([
    "Não tenho interesse no momento.",
    "Sem interesse, obrigado.",
    "Not interested, thanks.",
    "Não sei se é o caso de me remover da lista, quem cuida disso é o Paulo. Você pode falar com ele?",
    "Pode me remover da lista? Ou melhor, me liga amanhã para conversar.",
    "Isso é spam?",
    "Não precisa me remover da lista, só mande para o e-mail certo.",
  ])("dúvida fica como resposta comum marcada para revisão: %s", (texto) => {
    expect(lerDescadastro(texto)).toEqual({ descadastro: false, revisar: true });
  });

  it.each([
    "Faz sentido, me liga na quinta.",
    "Hoje a conferência é em planilha.",
    "Não me mandaram a proposta ainda, pode reenviar?",
    "Não me incomoda receber, pode mandar.",
    "",
  ])("resposta comum não é descadastro nem revisão: %s", (texto) => {
    expect(lerDescadastro(texto)).toEqual({ descadastro: false, revisar: false });
  });

  it("pedido explícito em texto longo vai para revisão, não suprime sozinho", () => {
    const longo = `${"Trabalhamos com isso há muitos anos e já avaliamos várias ferramentas do mercado. ".repeat(4)} Favor remover meu e-mail da sua lista.`;
    expect(lerDescadastro(longo)).toEqual({ descadastro: false, revisar: true });
  });

  it("pedido pelo botão do programa de e-mail: corpo vazio e o descadastro no ASSUNTO", () => {
    expect(lerDescadastro("")).toEqual({ descadastro: false, revisar: false });
    for (const assunto of [
      "descadastro",
      "Unsubscribe",
      "RES: Descadastro",
      "remover",
      "Sair da lista",
      "Re: unsubscribe.",
    ]) {
      expect(lerDescadastro("", assunto), assunto).toEqual({ descadastro: true, revisar: false });
    }
    // assunto de conversa comum não suprime ninguém
    expect(lerDescadastro("", "Re: conferência no recebimento")).toEqual({ descadastro: false, revisar: false });
    expect(lerDescadastro("", "sair da lista de espera")).toEqual({ descadastro: false, revisar: false });
    // corpo que puxa para o outro lado: alguém revisa
    expect(lerDescadastro("Antes de sair, vocês atendem o Sul?", "descadastro")).toEqual({
      descadastro: false,
      revisar: true,
    });
    expect(lerDescadastro("Enviado do meu celular", "descadastro")).toEqual({ descadastro: true, revisar: false });
  });

  it("fixtures: claro vira descadastro, ambíguo vira resposta com revisar", async () => {
    const claro = await classificarEml("descadastro-claro");
    expect(claro).toMatchObject({ tipo: "descadastro", contactId: "elisa", sendId: "s-elisa-1", revisar: false });
    if (claro.tipo === "descadastro") expect(claro.texto).toBe("Por favor, não me escreva mais.");
    const ambiguo = await classificarEml("descadastro-ambiguo");
    expect(ambiguo).toMatchObject({ tipo: "resposta", contactId: "fabio", revisar: true });
  });
});

describe("resposta automática", () => {
  it("reconhece por cabeçalho e por assunto que COMEÇA com o aviso", () => {
    expect(ehRespostaAutomatica({ "auto-submitted": "auto-replied" }, "Re: oi")).toBe(true);
    expect(ehRespostaAutomatica({ "auto-submitted": "no" }, "Re: oi")).toBe(false);
    expect(ehRespostaAutomatica({ "x-autoreply": "yes" }, undefined)).toBe(true);
    expect(ehRespostaAutomatica({ precedence: "auto_reply" }, undefined)).toBe(true);
    expect(ehRespostaAutomatica({ precedence: "bulk" }, "Re: oi")).toBe(false);
    for (const assunto of [
      "Resposta automática: docas",
      "Automatic reply: x",
      "Out of Office: x",
      "Fora do escritório",
      "Férias até 10/01",
      "Ausência temporária",
    ]) {
      expect(ehRespostaAutomatica({}, assunto), assunto).toBe(true);
    }
    // gente respondendo a um assunto nosso que fala de férias não é resposta automática
    expect(ehRespostaAutomatica({}, "Re: férias coletivas e escala")).toBe(false);
  });

  it("férias do Exchange em português: ausência com a data de volta, sem parar nada", async () => {
    const c = await classificarEml("ausencia-ferias");
    expect(c).toMatchObject({
      tipo: "ausencia",
      contactId: "diego",
      sendId: "s-diego-1",
      voltaEm: "2027-01-05",
      revisar: false,
    });
  });

  it("resposta automática do Gmail em inglês: data sem ano vira a próxima ocorrência", async () => {
    const c = await classificarEml("ausencia-gmail-en");
    expect(c).toMatchObject({ tipo: "ausencia", contactId: "kleber", voltaEm: "2027-01-12" });
  });

  it("data de volta: só com gatilho, e 'até' vira o dia seguinte", () => {
    const quando = new Date("2026-12-08T12:00:00Z");
    expect(dataDeVolta("Estarei de volta em 15 de janeiro de 2027.", quando)).toBe("2027-01-15");
    expect(dataDeVolta("Retorno dia 4/1", quando)).toBe("2027-01-04");
    expect(dataDeVolta("Estou fora até 20/12.", quando)).toBe("2026-12-21");
    expect(dataDeVolta("I am away until 2027-01-10", quando)).toBe("2027-01-11");
    expect(dataDeVolta("Returning on 3 January", quando)).toBe("2027-01-03");
    expect(dataDeVolta("Reunião marcada para 15/01 com a diretoria.", quando)).toBeUndefined();
    expect(dataDeVolta("Volto em 31/02.", quando)).toBeUndefined();
    expect(dataDeVolta("Estou de férias.", quando)).toBeUndefined();
  });
});

describe("bounce", () => {
  it("DSN do Gmail (5.1.1): bounce definitivo ligado ao envio pelo Message-ID", async () => {
    const c = await classificarEml("bounce-gmail");
    expect(c).toEqual({
      tipo: "bounce",
      sendId: "s-gil-1",
      contactId: "gil",
      letterId: "carta-gil",
      definitivo: true,
      status: "5.1.1",
      revisar: false,
    });
  });

  it("NDR da Microsoft (5.1.10): bounce definitivo", async () => {
    const c = await classificarEml("bounce-microsoft");
    expect(c).toMatchObject({
      tipo: "bounce",
      sendId: "s-helena-1",
      contactId: "helena",
      definitivo: true,
      status: "5.1.10",
    });
  });

  it("aviso de atraso do Gmail (4.4.1): temporário, só registra", async () => {
    const c = await classificarEml("bounce-gmail-temporario");
    expect(c).toMatchObject({ tipo: "bounce", sendId: "s-igor-1", definitivo: false, status: "4.4.1", revisar: false });
  });

  it("Postfix sem vínculo no cabeçalho: ligado pelo Message-ID do original devolvido", async () => {
    const c = await classificarEml("bounce-postfix-sem-vinculo");
    expect(c).toMatchObject({
      tipo: "bounce",
      sendId: "s-joana-1",
      contactId: "joana",
      definitivo: true,
      status: "5.1.1",
    });
  });

  it("vale também na pasta de spam", async () => {
    expect((await classificarEml("bounce-gmail", "spam")).tipo).toBe("bounce");
    // Resposta no spam que cita o nosso Message-ID é resposta (antes era ignorada e o toque seguinte saía).
    expect((await classificarEml("resposta-citacao-gmail", "spam")).tipo).toBe("resposta");
    expect((await classificarEml("resposta-conversa-nova", "spam")).tipo).toBe("ignorar");
  });

  it("relatório sem código nem ação legível não suprime: vai para revisão", () => {
    const c = classificar(
      {
        cabecalhos: { from: "postmaster@mx.example.net", "in-reply-to": idNosso(7) },
        remetente: "postmaster@mx.example.net",
        recebidaEm: RECEBIDA,
        texto: "Mensagem devolvida.",
      },
      indice,
    );
    expect(c).toMatchObject({ tipo: "bounce", definitivo: false, revisar: true });
  });

  it("relatório de texto simples: o código sai do texto", () => {
    const c = classificar(
      {
        cabecalhos: { from: "mailer-daemon@mx.example.net", "x-failed-recipients": "gil@nao-existe.example.com" },
        remetente: "mailer-daemon@mx.example.net",
        recebidaEm: RECEBIDA,
        texto: "Delivery failed: 550 5.1.1 user unknown",
      },
      indice,
    );
    expect(c).toMatchObject({ tipo: "bounce", sendId: "s-gil-1", definitivo: true, status: "5.1.1" });
  });

  it("lê os campos de máquina dos três formatos", () => {
    expect(relatorioDoFonte(eml("bounce-gmail").toString("latin1"))).toEqual({
      status: "5.1.1",
      acao: "failed",
      destinatario: "gil@nao-existe.example.com",
      messageIdOriginal: idNosso(7),
    });
    expect(relatorioDoFonte(eml("bounce-microsoft").toString("latin1"))).toEqual({
      status: "5.1.10",
      acao: "failed",
      destinatario: "helena@grupo-oeste.example.com",
      messageIdOriginal: idNosso(8),
    });
    expect(relatorioDoFonte(eml("bounce-postfix-sem-vinculo").toString("latin1"))).toMatchObject({
      status: "5.1.1",
      messageIdOriginal: idNosso(10),
    });
    expect(relatorioDoFonte(eml("resposta-citacao-gmail").toString("latin1"))).toBeUndefined();
    expect(lerRelatorio({})).toBeUndefined();
  });

  it("escolhe só as partes de máquina da estrutura MIME", () => {
    expect(
      partesDoRelatorio({
        type: "multipart/report",
        childNodes: [
          { part: "1", type: "multipart/alternative", childNodes: [{ part: "1.1", type: "text/plain" }] },
          { part: "2", type: "message/delivery-status", encoding: "7bit" },
          { part: "3", type: "message/rfc822" },
        ],
      }),
    ).toEqual({ status: { parte: "2", codificacao: "7bit" }, original: { parte: "3.HEADER" } });
    expect(
      partesDoRelatorio({
        type: "multipart/report",
        childNodes: [{ part: "3", type: "text/rfc822-headers", encoding: "base64" }],
      }),
    ).toEqual({ original: { parte: "3", codificacao: "base64" } });
    // fora do padrão: nada é pedido, a mensagem fica como ignorar
    expect(
      partesDoRelatorio({ type: "multipart/mixed", childNodes: [{ part: "2", type: "message/delivery-status" }] }),
    ).toEqual({});
    expect(partesDoRelatorio({ part: "1", type: "text/plain" })).toEqual({});
    expect(partesDoRelatorio(undefined)).toEqual({});
  });
});

function item(parcial: Partial<InboxItem> & Pick<InboxItem, "tipo">): InboxItem {
  return {
    id: `i-${Math.random()}`,
    contactId: "ana",
    letterId: "carta-ana",
    sendId: "s-ana-1",
    recebidaEm: "2026-12-08T11:00:00Z",
    assunto: "Re: x",
    texto: "",
    messageId: `<${Math.random()}@example.com>`,
    revisar: false,
    registradaEm: "2026-12-08T11:00:05Z",
    ...parcial,
  };
}

describe("sequência parada (consulta do módulo de envio)", () => {
  it("resposta de gente, descadastro e bounce definitivo param; ausência e bounce temporário não", () => {
    expect(sequenciaParada("carta-ana", { inbox: [] })).toBe(false);
    expect(sequenciaParada("carta-ana", { inbox: [item({ tipo: "ausencia" })] })).toBe(false);
    expect(
      sequenciaParada("carta-ana", {
        inbox: [item({ tipo: "bounce", bounce: { definitivo: false, status: "4.4.1" } })],
      }),
    ).toBe(false);
    expect(motivoDaParada("carta-ana", { inbox: [item({ tipo: "resposta" })] })).toBe("resposta");
    expect(motivoDaParada("carta-ana", { inbox: [item({ tipo: "descadastro" })] })).toBe("descadastro");
    expect(
      motivoDaParada("carta-ana", { inbox: [item({ tipo: "bounce", bounce: { definitivo: true, status: "5.1.1" } })] }),
    ).toBe("bounce");
    expect(
      motivoDaParada("carta-ana", { inbox: [item({ tipo: "bounce", revisar: true, bounce: { definitivo: false } })] }),
    ).toBe("bounce-a-revisar");
  });

  it("é por carta, e o contato parado cobre qualquer carta da pessoa", () => {
    const inbox = [item({ tipo: "resposta", letterId: "carta-ana", contactId: "ana" })];
    expect(sequenciaParada("carta-bruno", { inbox })).toBe(false);
    expect(contatoParado("ana", { inbox })).toBe(true);
    expect(contatoParado("bruno", { inbox })).toBe(false);
    // devolve boolean de verdade: um objeto seria sempre verdadeiro no if de quem consulta
    expect(typeof sequenciaParada("carta-ana", { inbox })).toBe("boolean");
  });
});

describe("resumo para a Central", () => {
  const agora = new Date("2026-12-08T18:00:00Z");

  it("respostas de gente por dia, aguardando classificação e tempo desde a última leitura", () => {
    const inbox = [
      item({ tipo: "resposta", contactId: "ana", recebidaEm: "2026-12-08T13:00:00Z" }),
      item({ tipo: "resposta", contactId: "bruno", recebidaEm: "2026-12-08T01:00:00Z", classificacao: "interested" }),
      item({ tipo: "resposta", contactId: "carla", recebidaEm: "2026-12-06T15:00:00Z", revisar: true }),
      item({ tipo: "descadastro", contactId: "elisa", recebidaEm: "2026-12-08T14:02:00Z" }),
      item({ tipo: "ausencia", contactId: "diego" }),
      item({ tipo: "bounce", contactId: "gil", bounce: { definitivo: true, status: "5.1.1" } }),
    ];
    const r = resumoCaixa(inbox, ENVIOS, { agora, ultimaLeituraEm: "2026-12-08T17:48:00Z", dias: 3 });
    expect(r.porDia).toEqual([
      { dia: "2026-12-06", respostas: 1, descadastros: 0 },
      // 01:00Z do dia 08 ainda é dia 07 no fuso de envio
      { dia: "2026-12-07", respostas: 1, descadastros: 0 },
      { dia: "2026-12-08", respostas: 1, descadastros: 1 },
    ]);
    expect(r.respostasHoje).toBe(1);
    expect(r.aguardandoClassificacao).toBe(2);
    expect(r.aRevisar).toBe(1);
    expect(r.porTipo).toEqual({ resposta: 3, descadastro: 1, ausencia: 1, bounce: 1 });
    expect(r.enviosPelaCaixa).toBe(ENVIOS.length);
    expect(r.contatosAlcancados).toBe(12);
    expect(r.contatosQueResponderam).toBe(3);
    expect(r.taxaDeResposta).toBeCloseTo(0.25);
    expect(r.ultimaRespostaEm).toBe("2026-12-08T13:00:00Z");
    expect(r.minutosDesdeUltimaLeitura).toBe(12);
    expect(r.vigiaAtrasado).toBe(false);
  });

  it("caixa vazia e vigia que nunca leu: zeros honestos e alerta de atraso", () => {
    const r = resumoCaixa([], [], { agora });
    expect(r.porDia).toHaveLength(14);
    expect(r.porDia.every((d) => d.respostas === 0)).toBe(true);
    expect(r.taxaDeResposta).toBeNull();
    expect(r.minutosDesdeUltimaLeitura).toBeNull();
    expect(r.vigiaAtrasado).toBe(true);
    expect(resumoCaixa([], [], { agora, ultimaLeituraEm: "2026-12-08T16:00:00Z" }).vigiaAtrasado).toBe(true);
  });

  it("envio pelo Resend não entra na conta da caixa", () => {
    const resend = { ...envio("s-r", "ana", "", "2026-12-01T12:00:00Z"), canal: undefined, messageId: undefined };
    expect(resumoCaixa([], [resend], { agora }).enviosPelaCaixa).toBe(0);
  });
});

describe("cursor e reconexão", () => {
  it("continua do cursor no mesmo UIDVALIDITY e recomeça quando não há cursor ou o servidor renumerou", () => {
    expect(planoDeLeitura({ uidValidity: "7", ultimoUid: 40 }, { uidValidity: "7" })).toEqual({
      modo: "continuar",
      depoisDoUid: 40,
    });
    expect(planoDeLeitura(undefined, { uidValidity: "7" })).toEqual({ modo: "recomecar", motivo: "primeira-leitura" });
    expect(planoDeLeitura({ uidValidity: "7", ultimoUid: 40 }, { uidValidity: "8" })).toEqual({
      modo: "recomecar",
      motivo: "uidvalidity-mudou",
    });
  });

  it("a releitura começa no primeiro envio pela caixa, nunca antes da janela de 60 dias", () => {
    const agora = new Date("2026-12-08T12:00:00Z");
    expect(inicioDaReleitura([], agora)).toBeNull();
    expect(inicioDaReleitura(ENVIOS, agora)?.toISOString()).toBe("2026-12-01T12:30:00.000Z");
    const antigo = [envio("s-a", "ana", idNosso(1), "2026-06-01T12:00:00Z")];
    expect(inicioDaReleitura(antigo, agora)?.toISOString()).toBe("2026-10-09T12:00:00.000Z");
  });

  it("espera de reconexão cresce até o teto, e login recusado espera 15 minutos", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 50].map((n) => esperaDeReconexao(n) / 1000)).toEqual([
      5, 15, 30, 60, 120, 300, 300, 300,
    ]);
    expect(esperaDeReconexao(0, true)).toBe(900_000);
  });
});

describe("auditoria: recarga antes de ignorar e máscara de contato", () => {
  it("pedeRecarga: chegou depois da carga, relatório de entrega ou domínio de contato; própria caixa e spam comum não", () => {
    const pessoal: Cabecalhos = { from: "Fulana <fulana@familia-fixture.example.net>" };
    expect(pedeRecarga(pessoal, indice, "entrada", false)).toBe(false);
    expect(pedeRecarga(pessoal, indice, "entrada", true)).toBe(true);
    expect(pedeRecarga(pessoal, indice, "spam", true)).toBe(false);
    expect(pedeRecarga({ from: "outra.pessoa@armazens-sol.example.org" }, indice, "entrada", false)).toBe(true);
    expect(pedeRecarga({ from: "MAILER-DAEMON@mx.relay.example.net" }, indice, "spam", false)).toBe(true);
    expect(pedeRecarga({ from: PROPRIO }, indice, "entrada", true)).toBe(false);
  });

  it("mascararContato: e-mail e telefone viram marcador; datas, valores e anos ficam", () => {
    expect(mascararContato("Em seg., Dono <dono@remetente.example.com> escreveu:")).toBe(
      "Em seg., Dono <[e-mail]> escreveu:",
    );
    expect(mascararContato("mailto:x.y@z.example.com")).toBe("[e-mail]");
    for (const tel of [
      "+55 11 98765-4321",
      "(11) 3456-7890",
      "11987654321",
      "98765-4321",
      "+5511987654321",
      "555-123-4567",
    ]) {
      expect(mascararContato(`ligue ${tel} hoje`), tel).toBe("ligue [telefone] hoje");
    }
    for (const fica of [
      "2026-12-08",
      "05/01/2027",
      "R$ 10.000.000",
      "2025-2026",
      "CNPJ 12.345.678/0001-90",
      "às 15h30",
    ]) {
      expect(mascararContato(fica), fica).toBe(fica);
    }
  });
});
