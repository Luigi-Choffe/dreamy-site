// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Dossie } from "../../src/lib/outbound/dossie";
import {
  aberturaDe,
  ALERTA_SEM_GANCHO,
  aberturaRepetida,
  aplicarRevisao,
  checarFatos,
  humanidadeHeuristica,
  LIMITE_SEMELHANCA,
  revisar,
  semelhanca,
  semelhancaMaxNoLote,
  TETO_NOTA_REPROVADA,
} from "../../src/lib/outbound/revisor";
import type { Letter, LetterToque } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa ou empresa real. */
function dossie(over: Partial<Dossie> = {}): Dossie {
  return {
    contactId: "c-marina",
    primeiroNome: "Marina",
    cargo: "Gerente de logística",
    empresa: "Transportes Aurora",
    fatos: [
      { id: "headline", fonte: "custom.headline", texto: "Gerente de logística na Transportes Aurora" },
      {
        id: "sobre",
        fonte: "custom.summary",
        texto: "Lidera a operação de três armazéns e centralizou o recebimento, cortando o retrabalho de conferência.",
      },
      {
        id: "empresa-descricao",
        fonte: "company.descricao",
        texto: "Transportadora regional com armazéns próprios e carga fracionada no interior de São Paulo.",
      },
      { id: "local", fonte: "custom.city", texto: "Baseado em Campinas" },
    ],
    colegas: ["Rogério"],
    hash: "hash-marina",
    ...over,
  };
}

const DOSSIE_ROGERIO = dossie({
  contactId: "c-rogerio",
  primeiroNome: "Rogério",
  cargo: "Diretor de operações",
  colegas: ["Marina"],
  hash: "hash-rogerio",
});

const ABERTURA = "li que você centralizou o recebimento dos três armazéns e cortou o retrabalho de conferência.";

const CORPO_MARINA = [
  "Oi Marina,",
  `${ABERTURA} Fiquei curioso com uma coisa: a conferência hoje roda em sistema ou ainda depende de planilha passando de mão em mão?`,
  "Pergunto porque é o tipo de processo que a gente costuma tirar do papel aqui na Dreamy, construindo o sistema em volta da operação, do jeito que ela já funciona hoje.",
  "Consegue quinta às 10h ou sexta às 15h para eu te mostrar como?",
  "Abraço",
].join("\n\n");

/** Mesma abertura, palavra por palavra; o resto é outro e-mail. */
const CORPO_ROGERIO = [
  "Oi Rogério,",
  ABERTURA,
  "Queria entender outra ponta: quando um cliente liga pedindo posição de carga, quem responde e onde essa pessoa olha?",
  "Se fizer sentido, me diz um horário na terça e eu te ligo.",
  "Abraço",
].join("\n\n");

function toque(corpo: string, over: Partial<LetterToque> = {}): LetterToque {
  return { id: "t1", offsetDays: 0, assunto: "Recebimento nos três armazéns", corpo, ...over };
}

function carta(over: Partial<Letter> = {}): Letter {
  return {
    id: "l-marina",
    lote: "piloto-teste",
    contactId: "c-marina",
    estrategia: "S1",
    motivo: "Centralizou o recebimento de três armazéns.",
    fatosUsados: ["sobre"],
    toques: [toque(CORPO_MARINA)],
    status: "draft",
    model: "sessao",
    dossieHash: "hash-marina",
    createdAt: "2026-12-08T12:00:00Z",
    ...over,
  };
}

const CARTA_ROGERIO = carta({
  id: "l-rogerio",
  contactId: "c-rogerio",
  motivo: "Atendimento a cliente depende de alguém parar para responder.",
  toques: [toque(CORPO_ROGERIO, { assunto: "Posição de carga por telefone" })],
  dossieHash: "hash-rogerio",
});

describe("checarFatos", () => {
  it("carta que só cita fato do dossiê passa com nota 10", () => {
    expect(checarFatos(carta(), dossie())).toEqual({ ok: true, nota: 10, problemas: [] });
  });

  it("id de fato que não existe no dossiê reprova", () => {
    const r = checarFatos(carta({ fatosUsados: ["sobre", "premio-2025"] }), dossie());
    expect(r.ok).toBe(false);
    expect(r.problemas).toEqual(['fato "premio-2025" não existe no dossiê']);
    expect(r.nota).toBe(6);
  });

  it("carta sem nenhum fato citado reprova", () => {
    expect(checarFatos(carta({ fatosUsados: [] }), dossie()).problemas).toContain(
      "a carta não cita nenhum fato do dossiê",
    );
  });

  it("dossiê fraco reprova: lead sem gancho não recebe carta", () => {
    const fraco = dossie({ fatos: [{ id: "headline", fonte: "custom.headline", texto: "Gerente de logística" }] });
    const r = checarFatos(carta({ fatosUsados: ["headline"] }), fraco);
    expect(r.problemas[0]).toMatch(/dossiê fraco/);
  });

  it("citar a empresa de outro lead reprova, inclusive em início de frase", () => {
    const corpo = CORPO_MARINA.replace("aqui na Dreamy", "aqui na Dreamy. Grupo Boreal passou por isso");
    const r = checarFatos(carta({ toques: [toque(corpo)] }), dossie(), {
      empresasConhecidas: ["Transportes Aurora", "Grupo Boreal Ltda"],
    });
    expect(r.ok).toBe(false);
    expect(r.problemas).toEqual(['cita a empresa "Grupo Boreal Ltda", que não é a do dossiê']);
  });

  it("nome próprio que não está no dossiê reprova (ferramenta, cliente, cidade)", () => {
    const corpo = CORPO_MARINA.replace("roda em sistema", "roda no Protheus de Sorocaba");
    const r = checarFatos(carta({ toques: [toque(corpo)] }), dossie());
    expect(r.problemas).toEqual(["nome próprio fora do dossiê: Protheus, Sorocaba"]);
  });

  it("não acusa a casa, ferramenta genérica, sigla, nome do dossiê nem início de frase", () => {
    const corpo = [
      "Oi Marina,",
      "Vocês ainda fecham a conferência no Excel ou o ERP já cobre isso em Campinas? Pergunto porque a Transportes Aurora tem três armazéns.",
      "Me diz se vale uma conversa pelo WhatsApp com o Luigi, da Dreamy.",
      "Abraço",
    ].join("\n\n");
    expect(checarFatos(carta({ toques: [toque(corpo)] }), dossie()).problemas).toEqual([]);
  });
});

describe("semelhanca", () => {
  it("texto igual é 1, texto sem nada em comum é 0", () => {
    expect(semelhanca(CORPO_MARINA, CORPO_MARINA)).toBe(1);
    expect(
      semelhanca(
        "A doca de vocês abre cedo e fecha tarde, pelo que entendi do perfil.",
        "Quando o fechamento atrasa, quem avisa a diretoria e por qual canal isso chega?",
      ),
    ).toBe(0);
  });

  it("molde com nome e empresa trocados passa do limite pelos trechos de 5 palavras", () => {
    const molde = (nome: string, cargo: string, empresa: string) =>
      [
        `Oi ${nome},`,
        `vi que você é ${cargo} na ${empresa} e responde pela operação do dia a dia.`,
        "Tenho uma solução que tira a planilha do caminho e deixa o time livre para o que importa.",
        "Consegue alguns minutos nesta semana para eu te mostrar?",
      ].join("\n\n");
    const s = semelhanca(
      molde("Marina", "gerente", "Transportes Aurora"),
      molde("Otávio", "controller", "Grupo Boreal"),
    );
    expect(s).toBeGreaterThan(LIMITE_SEMELHANCA);
  });

  it("abertura: pula a saudação e reconhece a mesma frase com o nome trocado", () => {
    expect(aberturaDe(CORPO_MARINA)).toBe(aberturaDe(CORPO_ROGERIO));
    expect(aberturaDe("Oi Marina, tudo bem?\n\nA doca de vocês abre às seis, pelo que li.")).toBe(
      "a doca de voces abre as seis pelo que li",
    );
    expect(
      aberturaRepetida(
        "marina vi que voce cuida da logistica da transportes aurora",
        "otavio vi que voce cuida da logistica da boreal",
      ),
    ).toBe(true);
    expect(aberturaRepetida(aberturaDe(CORPO_MARINA), "quando o fechamento atrasa quem avisa a diretoria")).toBe(false);
  });

  it("semelhancaMaxNoLote ignora a própria carta e aponta a mais parecida", () => {
    const outra = carta({
      id: "l-outra",
      contactId: "c-outra",
      toques: [toque("Quando o fechamento atrasa, quem avisa a diretoria e por qual canal isso chega até vocês?")],
    });
    const copia = carta({ id: "l-copia", contactId: "c-copia" });
    const r = semelhancaMaxNoLote(carta(), [carta(), outra, copia]);
    expect(r.max).toBe(1);
    expect(r.comLetterId).toBe("l-copia");
    expect(r.comContactId).toBe("c-copia");
    expect(semelhancaMaxNoLote(carta(), [carta(), outra])).toEqual({ max: 0, aberturaRepetida: false });
  });
});

describe("humanidadeHeuristica", () => {
  it("carta limpa tira 10", () => {
    expect(humanidadeHeuristica(carta())).toEqual({
      nota: 10,
      problemas: [],
      avisos: ["t1: não diz quem escreve antes do caso"],
    });
  });

  it("frase-carimbo da lista do lintEmail desconta", () => {
    const corpo = CORPO_MARINA.replace("Oi Marina,", "Oi Marina, espero que esteja bem.");
    const r = humanidadeHeuristica(carta({ toques: [toque(corpo)] }));
    expect(r.nota).toBe(7);
    expect(r.problemas[0]).toContain('frase-carimbo: "espero que esteja bem"');
  });

  it('abertura "vi que você é" desconta', () => {
    const corpo = CORPO_MARINA.replace(ABERTURA, "vi que você é gerente de logística na Transportes Aurora.");
    const r = humanidadeHeuristica(carta({ toques: [toque(corpo)] }));
    expect(r.nota).toBe(7);
    expect(r.problemas[0]).toMatch(/abertura de crachá/);
  });

  it('assunto no padrão "empresa e Dreamy" desconta', () => {
    const r = humanidadeHeuristica(
      carta({ toques: [toque(CORPO_MARINA, { assunto: "Transportes Aurora e Dreamy" })] }),
    );
    expect(r.nota).toBe(7);
    expect(r.problemas[0]).toMatch(/assunto no padrão/);
    expect(
      humanidadeHeuristica(carta({ toques: [toque(CORPO_MARINA, { assunto: "conferência e recebimento" })] })).nota,
    ).toBe(10);
  });

  it("mais de uma exclamação, corpo acima do teto do toque e falta de pergunta ou pedido descontam", () => {
    const exclamado = CORPO_MARINA.replace("Oi Marina,", "Oi Marina!").replace("Abraço", "Abraço!");
    expect(humanidadeHeuristica(carta({ toques: [toque(exclamado)] })).nota).toBe(8);

    const longo = `${CORPO_MARINA}\n\n${"Mais um detalhe da operação que eu queria comentar com você. ".repeat(8)}`;
    const rLongo = humanidadeHeuristica(carta({ toques: [toque(longo, { id: "t2", offsetDays: 3 })] }));
    expect(rLongo.nota).toBe(8);
    expect(rLongo.problemas[0]).toMatch(/palavras \(máx\. 60 no t2\)/);

    const semPedido =
      "Oi Marina,\n\nli que você centralizou o recebimento dos três armazéns. A gente constrói sistema em volta da operação.\n\nAbraço";
    const rSem = humanidadeHeuristica(carta({ toques: [toque(semPedido)] }));
    expect(rSem.nota).toBe(7);
    expect(rSem.problemas[0]).toMatch(/sem pergunta nem pedido/);
  });

  it("pedido sem ponto de interrogação conta como pedido", () => {
    expect(humanidadeHeuristica(CARTA_ROGERIO).problemas).toEqual([]);
  });
});

/** Lições da rodada 1 de calibragem (GUIA-VOZ-V2.md). Textos inventados. */
describe("humanidadeHeuristica: lições da rodada 1", () => {
  const CURTA =
    "Fala Marina, tudo bem?\n\nSou o Luigi, da Dreamy. Vi no seu LinkedIn que você centralizou o recebimento dos três armazéns. Aí pensei que dá para o cliente acompanhar a carga sozinho. Quando a operação cresce desse jeito, a conferência costuma pedir mais gente, e um aplicativo simples para o próprio cliente ver onde está a carga pode tirar boa parte das ligações do caminho da equipe. Isso também costuma deixar o atendimento mais tranquilo nos dias de pico, quando todo mundo quer saber da entrega ao mesmo tempo.\n\nPodemos falar uns 30 minutos sobre isso?";
  const com = (trecho: string, over: Partial<LetterToque> = {}) =>
    humanidadeHeuristica(carta({ toques: [toque(CURTA.replace("Aí pensei", `${trecho} Aí pensei`), over)] }), dossie());
  const reprova = (r: ReturnType<typeof humanidadeHeuristica>, motivo: RegExp) => {
    expect(r.nota).toBeLessThan(8);
    expect(r.problemas.some((p) => motivo.test(p))).toBe(true);
  };

  it("a forma de referência do guia passa limpa, sem aviso", () => {
    expect(humanidadeHeuristica(carta({ toques: [toque(CURTA)] }), dossie())).toEqual({
      nota: 10,
      problemas: [],
      avisos: [],
    });
  });

  it.each([
    "Seu perfil diz que você cuida de três armazéns.",
    "Seu perfil junta armazém e transporte.",
    "Seu perfil também conta que você cortou retrabalho.",
    "Pelo seu perfil, a conferência é sua.",
    "Pelo que li do seu perfil, a conferência é sua.",
    "Você escreve que conferência é tudo.",
    "Vocês se apresentam como a transportadora do interior.",
    "Uma linha do seu perfil me chamou a atenção.",
    "A conferência que você cita no perfil me chamou a atenção.",
  ])('afirmar leitura de perfil reprova: "%s"', (frase) => {
    reprova(com(frase), /afirma o que leu no perfil/);
  });

  it('"vi no seu perfil que" e "vi no seu LinkedIn que" passam: contam onde viu', () => {
    expect(com("Eu vi no seu perfil que a conferência é sua.").problemas).toEqual([]);
  });

  it('"vi um post seu" sem fato de post no dossiê reprova; com o fato, passa', () => {
    reprova(com("Vi um post seu sobre conferência."), /post ou notícia/);
    reprova(com("Vi uma notícia sobre vocês."), /post ou notícia/);
    const comPost = dossie({
      fatos: [
        ...dossie().fatos,
        { id: "post-1", fonte: "linkedin.post", texto: "Escreveu sobre o fim da conferência manual nos armazéns." },
      ],
    });
    const letter = carta({
      fatosUsados: ["sobre", "post-1"],
      toques: [toque(CURTA.replace("Aí pensei", "Vi um post seu sobre conferência. Aí pensei"))],
    });
    expect(humanidadeHeuristica(letter, comPost).problemas).toEqual([]);
  });

  it.each([
    ["Posso te mandar três linhas sobre como eu começaria?", "posso te mandar"],
    ["Não quero tomar seu tempo no escuro.", "tempo no escuro"],
    ["Escrevo sem pressa nenhuma.", "sem pressa nenhuma"],
    ["Tenho uma ideia para a sua mesa.", "ideia para a sua mesa"],
    ["Se quiser, te mando um resumo de uma página.", "oferecer material antes da conversa"],
    ["Quer que eu te mande dois exemplos?", "quer que eu te mande"],
  ])('pedido reprovado: "%s"', (frase, rotulo) => {
    const r = com(frase);
    reprova(r, /pedido reprovado na calibragem/);
    expect(r.problemas.join(" ")).toContain(rotulo);
  });

  it.each([
    "O agente faz o seu trabalho enquanto você descansa.",
    "A IA fica no seu lugar na conferência.",
    "Um agente que substitui a equipe de conferência.",
    "Roda sem precisar de ninguém olhando.",
    "Construo agentes de IA que assumem essa etapa.",
  ])('IA que substitui a pessoa reprova: "%s"', (frase) => {
    reprova(com(frase), /substituindo pessoas/);
  });

  it("IA que ajuda o time passa", () => {
    expect(com("Um agente de IA ajuda o seu time a conferir mais rápido.").problemas).toEqual([]);
  });

  it("hipótese declarada sobre a rotina reprova; suposição leve só avisa", () => {
    reprova(com("Meu palpite é que a conferência ainda é manual."), /hipótese sobre a rotina/);
    reprova(com("Minha hipótese sobre o seu mês: tudo fecha tarde."), /hipótese sobre a rotina/);
    const leve = com("Aposto que cada armazém tenha o próprio controle.");
    expect(leve.problemas).toEqual([]);
    expect(leve.avisos).toEqual(['t1: suposição sobre a rotina do leitor ("Aposto que cada armazém tenha")']);
    // Guia v4: "imagino" é linguagem de possibilidade, a forma recomendada ("Imagino o tamanho desse passo").
    expect(com("Imagino que cada armazém tenha o próprio controle.").avisos).toEqual([]);
  });

  it("termo técnico avisa um a um e reprova a partir de três", () => {
    const dois = com("Hoje o ERP e a conciliação moram longe.");
    expect(dois.problemas).toEqual([]);
    expect(dois.avisos).toEqual(['t1: termo técnico "ERP"', 't1: termo técnico "conciliação"']);
    reprova(
      com("Hoje o ERP, o S&OP e a conciliação moram longe."),
      /termos técnicos demais \(S&OP, ERP, conciliação\)/,
    );
  });

  it("t1 sem cumprimento humano só avisa", () => {
    const r = humanidadeHeuristica(
      carta({ toques: [toque(CURTA.replace("Fala Marina, tudo bem?", "Marina,"))] }),
      dossie(),
    );
    expect(r.problemas).toEqual([]);
    expect(r.avisos).toEqual(['t1: abertura sem cumprimento ("Fala Thiago, tudo bem?", "Oi Marina")']);
    for (const abertura of [
      "Oi Marina,",
      "Olá Marina!",
      "Marina, tudo bem?",
      "Marina, tudo certo?",
      "Bom dia, Marina.",
    ]) {
      const ok = humanidadeHeuristica(carta({ toques: [toque(CURTA.replace("Fala Marina, tudo bem?", abertura))] }));
      expect(ok.avisos).toEqual([]);
    }
  });

  it("guia v4: t1 de 80 a 130; acima de 120 avisa, acima de 130 reprova, abaixo de 80 avisa (provisório)", () => {
    const extra = (n: number) => " palavra".repeat(n);
    const base = contar(CURTA);
    expect(base).toBeGreaterThanOrEqual(80);
    const r120 = humanidadeHeuristica(carta({ toques: [toque(`${CURTA}${extra(120 - base)}`)] }));
    expect(r120.avisos).toEqual([]);
    const r121 = humanidadeHeuristica(carta({ toques: [toque(`${CURTA}${extra(121 - base)}`)] }));
    expect(r121.problemas).toEqual([]);
    expect(r121.avisos).toEqual(["t1: primeiro e-mail com 121 palavras (ideal até 120)"]);
    const r131 = humanidadeHeuristica(carta({ toques: [toque(`${CURTA}${extra(131 - base)}`)] }));
    reprova(r131, /primeiro e-mail com 131 palavras \(máx\. 130\)/);
    const curto = humanidadeHeuristica(
      carta({ toques: [toque("Oi Marina, tudo bem? Topa conversar sobre a conferência dos armazéns?")] }),
    );
    expect(curto.avisos.some((a) => /mínimo 80 no t1/.test(a))).toBe(true);
    // cada toque tem o seu teto: no t2, 60
    const T2 = "Marina, um detalhe que ficou de fora: o cliente veria a carga pelo celular. Faz sentido?";
    const t2 = (n: number) =>
      humanidadeHeuristica(
        carta({ toques: [toque(CURTA), toque(`${T2}${extra(n - contar(T2))}`, { id: "t2", offsetDays: 3 })] }),
      );
    expect(t2(60).problemas).toEqual([]);
    expect(t2(61).problemas).toEqual(["t2: corpo com 61 palavras (máx. 60 no t2)"]);
    expect(t2(61).nota).toBe(8);
  });

  it("revisar leva os avisos para notas.lint e não reprova por eles", () => {
    const letter = carta({ toques: [toque(CURTA.replace("Fala Marina, tudo bem?", "Marina,"))] });
    const r = revisar(letter, dossie(), [letter]);
    expect(r.aprovado).toBe(true);
    expect(r.notas.lint).toContain(
      't1 aviso humanidade: abertura sem cumprimento ("Fala Thiago, tudo bem?", "Oi Marina")',
    );
  });
});

function contar(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

describe("revisar", () => {
  it("carta boa e única no lote é aprovada com nota alta", () => {
    const r = revisar(carta(), dossie(), [carta()]);
    expect(r.aprovado).toBe(true);
    expect(r.motivos).toEqual([]);
    expect(r.notas).toEqual({
      fato: 10,
      humanidade: 10,
      semelhanca: 10,
      lint: [
        "t1 aviso humanidade: não diz quem escreve antes do caso",
        "linkedin aviso: sem mensagem para o LinkedIn (grave com pnpm outbound:cartas linkedin)",
        ALERTA_SEM_GANCHO,
      ],
    });
    expect(r.avisos).toEqual(["t1: não diz quem escreve antes do caso"]);
    expect(r.alertas).toEqual([ALERTA_SEM_GANCHO]);
    // Aprovada, mas a nota separa: 0,5 pelo aviso de apresentação e 1,5 por não ter gancho com fonte.
    expect(r.notaFinal).toBe(8);
  });

  it("caso real: a mesma abertura para dois colegas da mesma empresa reprova as DUAS por semelhança", () => {
    const lote = [carta(), CARTA_ROGERIO];
    const marina = revisar(carta(), dossie(), lote);
    const rogerio = revisar(CARTA_ROGERIO, DOSSIE_ROGERIO, lote);

    // o resto do e-mail é diferente: a fração em comum fica abaixo do limite, quem pega é a abertura
    expect(marina.semelhancaMax).toBeLessThanOrEqual(LIMITE_SEMELHANCA);
    for (const r of [marina, rogerio]) {
      expect(r.aprovado).toBe(false);
      expect(r.motivos.some((m) => m.startsWith("semelhança: abertura repetida"))).toBe(true);
      expect(r.notas.fato).toBe(10);
      expect(r.notas.semelhanca).toBeLessThanOrEqual(3);
      expect(r.notaFinal).toBeLessThanOrEqual(TETO_NOTA_REPROVADA);
    }
    expect(marina.motivos[0]).toContain("c-rogerio");
    expect(rogerio.motivos[0]).toContain("c-marina");
    expect(aplicarRevisao(carta(), marina).status).toBe("reprovada");
    expect(aplicarRevisao(CARTA_ROGERIO, rogerio).status).toBe("reprovada");
  });

  it("carta copiada com o nome trocado reprova pelo limite de 35%", () => {
    const copia = carta({
      id: "l-rogerio",
      contactId: "c-rogerio",
      toques: [toque(CORPO_MARINA.replace("Oi Marina,", "Oi Rogério,"))],
    });
    const r = revisar(copia, DOSSIE_ROGERIO, [carta(), copia]);
    expect(r.aprovado).toBe(false);
    expect(r.semelhancaMax).toBeGreaterThan(LIMITE_SEMELHANCA);
    expect(
      r.motivos.some((m) => /semelhança: \d+% em comum com a carta do contato c-marina \(máx\. 35%\)/.test(m)),
    ).toBe(true);
  });

  it("lintEmail roda em cada toque: travessão no t2 reprova e fica gravado em notas.lint", () => {
    const t2 = toque(
      "Marina, uma coisa que ficou de fora — quem confere a nota quando a carga chega fora do horário? Me diz e eu ajusto a conversa.",
      {
        id: "t2",
        offsetDays: 4,
        assunto: "carga fora do horário",
      },
    );
    const r = revisar(carta({ toques: [toque(CORPO_MARINA), t2] }), dossie(), []);
    expect(r.aprovado).toBe(false);
    expect(r.notas.lint.some((l) => l.startsWith("t2 erro cara-de-ia:"))).toBe(true);
    expect(r.notas.lint.some((l) => l.startsWith("t1 erro"))).toBe(false);
    expect(r.motivos.some((m) => m.startsWith("lint: t2 cara-de-ia"))).toBe(true);
    expect(r.notaFinal).toBeLessThanOrEqual(TETO_NOTA_REPROVADA);
  });

  it("fato inventado reprova mesmo com texto impecável", () => {
    const r = revisar(carta({ fatosUsados: ["sobre", "case-cliente"] }), dossie(), []);
    expect(r.aprovado).toBe(false);
    expect(r.motivos).toEqual(['fato: fato "case-cliente" não existe no dossiê']);
  });

  it("aplicarRevisao não rebaixa carta que o Luigi já aprovou ou que já saiu", () => {
    const reprovacao = revisar(carta({ fatosUsados: [] }), dossie(), []);
    expect(aplicarRevisao(carta({ status: "aprovada" }), reprovacao).status).toBe("aprovada");
    expect(aplicarRevisao(carta({ status: "enviada" }), reprovacao).status).toBe("enviada");
    const volta = aplicarRevisao(carta({ status: "reprovada" }), revisar(carta(), dossie(), []));
    expect(volta.status).toBe("draft");
    expect(volta.notaFinal).toBe(8);
  });
});

describe("referências em fatosUsados", () => {
  it("aceita o campo de origem no lugar do id, como as cartas escritas em sessão citam", () => {
    const r = checarFatos(carta({ fatosUsados: ["summary", "empresa.descricao", "headline"] }), dossie());
    expect(r).toEqual({ ok: true, nota: 10, problemas: [] });
  });

  it("o case do galpão é a prova aprovada da casa: pode ser citado, mas sozinho não sustenta a carta", () => {
    expect(checarFatos(carta({ fatosUsados: ["sobre", "case do galpão (GUIA-COPY.md)"] }), dossie()).ok).toBe(true);
    const soProva = checarFatos(carta({ fatosUsados: ["case do galpão (GUIA-COPY.md)"] }), dossie());
    expect(soProva.problemas).toEqual(["a carta não cita nenhum fato do dossiê"]);
    expect(checarFatos(carta({ fatosUsados: ["sobre", "case da padaria"] }), dossie()).problemas).toEqual([
      'fato "case da padaria" não existe no dossiê',
    ]);
  });

  it('todo caso da casa vale desde 2026-12-09, registrado como "caso: <rótulo>" (PRD-PROSPECT §16)', () => {
    expect(checarFatos(carta({ fatosUsados: ["sobre", "caso: calculadora de frete"] }), dossie()).ok).toBe(true);
    expect(checarFatos(carta({ fatosUsados: ["caso: calculadora de frete"] }), dossie()).problemas).toEqual([
      "a carta não cita nenhum fato do dossiê",
    ]);
    expect(checarFatos(carta({ fatosUsados: ["sobre", "caso:"] }), dossie()).ok).toBe(false);
  });

  it("o local do case aprovado (São Paulo) não é acusado como nome fora do dossiê", () => {
    const corpo = CORPO_MARINA.replace(
      "Pergunto porque",
      "Fiz para um operador de galpão em São Paulo um aplicativo em que o cliente vê o estoque. Pergunto porque",
    );
    const semSaoPaulo = dossie({
      fatos: dossie()
        .fatos.filter((f) => f.id !== "empresa-descricao")
        .concat([
          {
            id: "perfil-1",
            fonte: "custom.summarize linkedin profile",
            texto: "Coordena o recebimento e a expedição de três armazéns no interior.",
          },
        ]),
    });
    expect(checarFatos(carta({ toques: [toque(corpo)] }), semSaoPaulo).problemas).toEqual([]);
  });
});

describe("lote com versões e colegas", () => {
  it("versões do MESMO lead (uma por estratégia) não contam como semelhança entre si", () => {
    const s1 = carta({ id: "l-s1", estrategia: "S1" });
    const s2 = carta({ id: "l-s2", estrategia: "S2" });
    expect(semelhancaMaxNoLote(s1, [s1, s2])).toEqual({ max: 0, aberturaRepetida: false });
    expect(revisar(s1, dossie(), [s1, s2]).aprovado).toBe(true);
  });

  it("a mesma apresentação em leads de empresas diferentes passa; entre colegas, reprova", () => {
    const corpo = (nome: string, motivo: string) =>
      [`${nome}, quem escreve é o Luigi, da Dreamy.`, motivo, "Terça ou quinta que vem, você escolhe a hora."].join(
        "\n\n",
      );
    const a = carta({
      id: "l-a",
      contactId: "c-marina",
      toques: [
        toque(
          corpo(
            "Marina",
            "Você centralizou o recebimento dos três armazéns, e acho que consigo tirar a conferência da planilha.",
          ),
        ),
      ],
    });
    const b = carta({
      id: "l-b",
      contactId: "c-rogerio",
      toques: [
        toque(
          corpo(
            "Rogério",
            "Com armazéns próprios e carga fracionada, imagino que posição de carga ainda saia por telefone.",
          ),
        ),
      ],
    });
    const lote = [a, b];
    // empresas diferentes: nenhum dos dois é colega do outro
    expect(revisar(a, dossie(), lote, { colegas: new Set() }).aprovado).toBe(true);
    expect(revisar(b, DOSSIE_ROGERIO, lote, { colegas: new Set() }).aprovado).toBe(true);
    // colegas da mesma empresa: a mesma primeira linha reprova os dois
    const comoColegaA = revisar(a, dossie(), lote, { colegas: new Set(["c-rogerio"]) });
    const comoColegaB = revisar(b, DOSSIE_ROGERIO, lote, { colegas: new Set(["c-marina"]) });
    expect(comoColegaA.aprovado).toBe(false);
    expect(comoColegaB.aprovado).toBe(false);
    expect(comoColegaA.motivos).toEqual(["semelhança: abertura repetida em relação à carta do contato c-rogerio"]);
    // sem saber quem é colega, o revisor cobra do lote todo
    expect(revisar(a, dossie(), lote).aprovado).toBe(false);
  });
});

describe("pedido sem ponto de interrogação", () => {
  const fecho = (texto: string) =>
    humanidadeHeuristica(
      carta({ toques: [toque(`Marina, li que você centralizou o recebimento dos três armazéns.\n\n${texto}`)] }),
    ).problemas;

  it("oferta com dias da semana e imperativos de resposta contam como pedido", () => {
    for (const texto of [
      "Se quiser ver como, tenho quinta e sexta livres para uma conversa de 15 minutos.",
      "Quarta, 15 minutos, no horário que for melhor para você.",
      "Se a ideia merecer 15 minutos, responde com um dia. Eu me encaixo no seu horário.",
      "E se quiser conversar agora, escolhe: no horário que você preferir.",
      "Se interessar, me diz um dia.",
      "Me dá 15 minutos que eu mostro o caminho.",
    ]) {
      expect(fecho(texto), texto).toEqual([]);
    }
  });

  it("fecho que não pede nada continua acusado", () => {
    expect(
      fecho("Se esse controle hoje vive em planilha, eu consigo ajudar. Se já está resolvido, não escrevo mais.")[0],
    ).toMatch(/sem pergunta nem pedido/);
  });
});

describe("exemplos do guia de voz v2 (fictícios)", () => {
  /** Os três t1/t2/t3 do exemplo "Fato raro do perfil" de src/content/outbound/GUIA-VOZ-V2.md. */
  const exemplo = carta({
    id: "l-rafael",
    contactId: "c-rafael",
    fatosUsados: ["sobre"],
    toques: [
      toque(
        "Rafael, quem escreve é o Luigi, da Dreamy. Construo agentes de IA sob medida, que executam etapas de um processo.\n\nComo você já implantou automação com IA no financeiro e hoje controla custo de obra, acho que em 15 minutos a gente descobre se tem algo para fazer junto. Terça ou quinta que vem, você escolhe a hora.",
        { assunto: "agente de IA para custo de obra" },
      ),
      toque(
        "Rafael, direto ao ponto: comparar orçado com realizado por obra é conferência repetitiva, e conferência repetitiva é serviço para agente de IA. Controller tem coisa melhor para fazer.\n\nQuinta ou sexta, 15 minutos? Você me diz onde dói e eu te digo se consigo resolver. Abraço!",
        { id: "t2", offsetDays: 4, assunto: "orçado contra realizado" },
      ),
      toque(
        "Rafael, não vou insistir além deste. Se em algum momento a Montec precisar tirar uma etapa manual do controle das obras, guarda meu contato. E se quiser conversar agora, escolhe: segunda ou quarta, 15 minutos, no horário que você preferir.",
        { id: "t3", offsetDays: 7, assunto: "último recado" },
      ),
    ],
  });
  const dossieRafael = dossie({
    contactId: "c-rafael",
    primeiroNome: "Rafael",
    cargo: "Coordenador de custos",
    empresa: "Montec",
    colegas: [],
    fatos: [
      {
        id: "sobre",
        fonte: "custom.summary",
        texto: "Implantou automação com IA no financeiro e hoje controla custo de obra por projeto.",
      },
      {
        id: "perfil-1",
        fonte: "custom.summarize linkedin profile",
        texto: "Compara orçado e realizado por obra em uma empresa de montagem industrial.",
      },
    ],
  });

  it("o formato Recado do guia passa no revisor sem motivo de reprovação", () => {
    const r = revisar(exemplo, dossieRafael, [exemplo]);
    expect(r.motivos).toEqual([]);
    expect(r.aprovado).toBe(true);
    expect(r.notas.lint.filter((l) => l.includes(" erro "))).toEqual([]);
  });
});

/** Regras v3 (PRD-PROSPECT §16, 2026-12-10), provisórias até a calibragem final. Textos inventados. */
describe("revisor v3: apresentação, anúncio e o t4", () => {
  // Guia v4: t1 com 80 palavras ou mais e sem caso direto ("Para um X, construímos Y").
  const SOU = "Sou o Luigi, cofundador da Dreamy, uma software house de São Paulo.";
  const CASO =
    "Já fizemos para um cliente parecido um sistema em que a conferência nasce na própria doca, sem papel indo e voltando entre as equipes.";
  const APRESENTA =
    "Oi Marina, tudo bem?\n\nLi que você centralizou o recebimento dos três armazéns. Imagino o trabalho que isso deu para a equipe inteira. Quando a operação cresce assim, a conferência costuma virar o gargalo, e por isso pensei numa coisa que pode ajudar vocês no dia a dia. Sou o Luigi, cofundador da Dreamy, uma software house de São Paulo. Já fizemos para um cliente parecido um sistema em que a conferência nasce na própria doca, sem papel indo e voltando entre as equipes. Ficou simples para quem confere e para quem cobra o prazo.\n\nFaz sentido conversar sobre isso?";

  it("t1 que se apresenta antes do caso passa sem aviso de apresentação", () => {
    const r = humanidadeHeuristica(carta({ toques: [toque(APRESENTA)] }), dossie());
    expect(r.problemas).toEqual([]);
    expect(r.avisos).toEqual([]);
  });

  it("apresentação depois do caso avisa, sem reprovar", () => {
    const depois = APRESENTA.replace(`${SOU} ${CASO}`, `${CASO} ${SOU}`);
    const r = humanidadeHeuristica(carta({ toques: [toque(depois)] }), dossie());
    expect(r.problemas).toEqual([]);
    expect(r.avisos).toEqual(["t1: apresentação depois do caso"]);
  });

  it("t1 sem dizer quem escreve avisa; os outros toques não são cobrados", () => {
    const sem = APRESENTA.replace(`${SOU} `, "");
    const r = humanidadeHeuristica(
      carta({
        toques: [
          toque(sem),
          toque(
            "Marina, um detalhe que ficou de fora do primeiro e-mail: no galpão, a conferência passou a sair na própria doca, sem papel indo e voltando entre as equipes. Como isso funciona aí hoje?",
            { id: "t2", offsetDays: 3 },
          ),
        ],
      }),
      dossie(),
    );
    expect(r.avisos).toEqual(["t1: não diz quem escreve antes do caso"]);
  });

  it.each([
    ["Dá para ver tudo numa tela só.", "numa tela só"],
    ["Só passando para retomar o assunto.", "Só passando"],
    ["Vira receita nova para a marca.", "receita nova para a marca"],
  ])('linguagem de anúncio desconta e cita o achado: "%s"', (frase, achado) => {
    const corpo = APRESENTA.replace("Faz sentido", `${frase} Faz sentido`);
    const r = humanidadeHeuristica(carta({ toques: [toque(corpo)] }), dossie());
    expect(r.nota).toBe(8);
    expect(r.problemas).toHaveLength(1);
    expect(r.problemas[0]).toMatch(/linguagem de anúncio ou de IA/);
    expect(r.problemas[0]).toContain(achado);
  });

  it('guia v4: "tive uma ideia" e "me veio uma ideia" não descontam mais (o Luigi pediu)', () => {
    for (const frase of [
      "Tive uma ideia lendo isso.",
      "Me veio uma ideia lendo isso.",
      "Me veio à cabeça uma coisa.",
    ]) {
      const corpo = APRESENTA.replace("Faz sentido", `${frase} Faz sentido`);
      const r = humanidadeHeuristica(carta({ toques: [toque(corpo)] }), dossie());
      expect(r.nota).toBe(10);
      expect(r.problemas).toEqual([]);
    }
  });

  it("duas frases de anúncio reprovam", () => {
    const corpo = APRESENTA.replace(
      "Faz sentido",
      "Dá para ver numa tela só e vira receita nova para a marca. Faz sentido",
    );
    expect(humanidadeHeuristica(carta({ toques: [toque(corpo)] }), dossie()).nota).toBeLessThan(8);
  });

  it("t4: despedida curta com pergunta passa; sem pergunta avisa; acima de 45 palavras desconta; abaixo de 12 avisa", () => {
    const t4 = (corpo: string) =>
      humanidadeHeuristica(
        carta({ toques: [toque(APRESENTA), toque(corpo, { id: "t4", offsetDays: 7, assunto: "Re: x" })] }),
        dossie(),
      );
    const ok = t4(
      "Marina, o fim de ano costuma ser corrido e não quero insistir. Faz sentido retomar no próximo trimestre?",
    );
    expect(ok.problemas).toEqual([]);
    expect(ok.avisos).toEqual([]);

    const semPergunta = t4("Marina, fico por aqui. Se um dia fizer sentido retomar, me avisa que eu volto ao assunto.");
    expect(semPergunta.problemas).toEqual([]);
    expect(semPergunta.avisos).toEqual([
      't4: despedida sem pergunta (ex.: "faz sentido retomar no próximo trimestre?")',
    ]);

    const longo = t4(`Marina, ${"mais uma frase longa sobre a operação ".repeat(8)}faz sentido retomar?`);
    expect(longo.problemas[0]).toMatch(/t4: corpo com \d+ palavras \(máx\. 45 no t4\)/);

    const curto = t4("Retomamos em março?");
    expect(curto.avisos).toEqual(["t4: corpo com 3 palavras (mínimo 12 no t4): curto demais para soar corrido"]);
  });
});
