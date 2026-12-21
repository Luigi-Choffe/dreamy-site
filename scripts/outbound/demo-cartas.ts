/**
 * Parte "carta única" do `pnpm outbound:demo`: cartas, envios pela caixa própria,
 * respostas lidas pelo vigia, rodadas de calibragem e pesquisa das empresas, para
 * o placar da Central (`/interno/outbound/central?demo=1`) aparecer cheio.
 * Tudo SIMULADO: nomes "Lead Carta NN", domínios `.example`, textos genéricos.
 * Determinístico (LCG com seed fixa). Só acrescenta ao que o demo.ts já gravou.
 */
import { cadenciaPadrao } from "../../src/lib/outbound/regras-carta";
import type { OutboundStore } from "../../src/lib/outbound/store";
import type {
  CaixaEstado,
  Company,
  Contact,
  Deal,
  InboxItem,
  Letter,
  LetterAvaliacao,
  LetterStatus,
  Pesquisa,
  SendRecord,
} from "../../src/lib/outbound/types";

const DIA = 86_400_000;

let estado = 20261209 >>> 0;
function rand(): number {
  estado = (Math.imul(estado, 1664525) + 1013904223) >>> 0;
  return estado / 4_294_967_296;
}

const NOMES = [
  "Aurora",
  "Bento",
  "Cecília",
  "Davi",
  "Eva",
  "Felipe",
  "Glória",
  "Hugo",
  "Inês",
  "Jonas",
  "Lara",
  "Mauro",
];
const CARGOS = ["Diretor de Operações", "Controller", "Gerente Financeira", "CFO", "Diretora de Suprimentos", "COO"];
const pad2 = (n: number) => String(n).padStart(2, "0");

/** Dia útil (seg a sex) às `hora` de São Paulo, `dias` atrás. */
function diaUtil(agora: Date, dias: number, hora: number): string {
  const d = new Date(agora.getTime() - dias * DIA);
  const dow = new Date(d.getTime() - 3 * 3_600_000).getUTCDay();
  const recuo = dow === 0 ? 2 : dow === 6 ? 1 : 0;
  const chave = new Date(d.getTime() - recuo * DIA - 3 * 3_600_000).toISOString().slice(0, 10);
  // Meia-noite de São Paulo (03:00 UTC) mais a hora do dia.
  const iso = new Date(Date.parse(`${chave}T03:00:00Z`) + Math.round(hora * 60) * 60_000);
  // Nunca no futuro: o envio "de hoje" fica no máximo uma hora atrás.
  return new Date(Math.min(iso.getTime(), agora.getTime() - 3_600_000)).toISOString();
}

function toques(i: number): Letter["toques"] {
  return [
    { id: "t1", offsetDays: 0, assunto: `pergunta rápida ${i}`, corpo: "Texto de demonstração do primeiro toque." },
    {
      id: "t2",
      offsetDays: cadenciaPadrao("t2"),
      assunto: `re: pergunta rápida ${i}`,
      corpo: "Texto de demonstração do segundo toque.",
    },
    {
      id: "t3",
      offsetDays: cadenciaPadrao("t3"),
      assunto: `re: pergunta rápida ${i}`,
      corpo: "Texto de demonstração do terceiro toque.",
    },
    {
      id: "t4",
      offsetDays: cadenciaPadrao("t4"),
      assunto: `re: pergunta rápida ${i}`,
      corpo: "Texto de demonstração do quarto toque.",
    },
  ];
}

function carta(id: string, lote: string, contactId: string, status: LetterStatus, criadaEm: string, i: number): Letter {
  return {
    id,
    lote,
    contactId,
    estrategia: ["S1", "S3"][i % 2] as string,
    motivo: "Motivo de demonstração tirado do dossiê.",
    fatosUsados: [],
    toques: toques(i),
    notaFinal: 8 + (i % 3) * 0.5,
    status,
    model: "sessao",
    dossieHash: `demo-${i}`,
    createdAt: criadaEm,
  };
}

function nota(veredito: "enviaria" | "nao_enviaria", por: string, em: string): LetterAvaliacao {
  return {
    veredito,
    motivos:
      veredito === "enviaria" ? [] : [["generico", "parece-ia", "oferta-vaga"][Math.floor(rand() * 3)] as string],
    em,
    por,
  };
}

export async function semearCartaUnica(store: OutboundStore, agora: Date): Promise<string> {
  const contacts = await store.contacts();
  const deals = await store.deals();
  const sends = await store.sends();
  const importBatchId = "demo-import-cartas";
  const criado = new Date(agora.getTime() - 40 * DIA).toISOString();

  // Empresas e leads novos: 60 empresas, até 2 pessoas por empresa.
  const companies: Company[] = [];
  const novos: Contact[] = [];
  for (let e = 1; e <= 60; e += 1) {
    const dominio = `carta-demo-${pad2(e)}.example`;
    companies.push({
      id: `demo-co-carta-${pad2(e)}`,
      nome: `Indústria Carta Demo ${pad2(e)}`,
      dominio,
      descricao: "Empresa simulada para a demonstração.",
      industria: "Indústria",
      custom: {},
      importBatchId,
      createdAt: criado,
    });
  }
  for (let n = 1; n <= 132; n += 1) {
    const e = ((n - 1) % 60) + 1;
    novos.push({
      id: `demo-carta-${String(n).padStart(3, "0")}`,
      email: `lead${n}@carta-demo-${pad2(e)}.example`,
      nome: NOMES[n % NOMES.length] as string,
      sobrenome: `Carta ${String(n).padStart(3, "0")}`,
      cargo: CARGOS[n % CARGOS.length] as string,
      empresa: `Indústria Carta Demo ${pad2(e)}`,
      dominio: `carta-demo-${pad2(e)}.example`,
      industria: "Indústria",
      custom: {},
      importBatchId,
      verification: "ok",
      status: "active",
      createdAt: criado,
    });
  }

  // Lotes reais: a (50, enviado há 5 semanas), b (40, enviado há 2 semanas), c (30, esperando aprovo).
  const letters: Letter[] = [];
  const novosEnvios: SendRecord[] = [];
  const enviarLote = (lote: string, de: number, ate: number, diasAtras: number) => {
    for (let n = de; n <= ate; n += 1) {
      const contato = novos[n - 1] as Contact;
      const id = `demo-letter-${lote}-${n}`;
      // Gotejamento: o lote sai em 8 dias úteis, poucos por dia.
      const inicio = diasAtras - ((n - de) % 8);
      letters.push(
        carta(id, lote, contato.id, "enviada", new Date(agora.getTime() - (diasAtras + 3) * DIA).toISOString(), n),
      );
      // Dia 0, 3, 8 e 15 em dias úteis (REGRAS_CARTA.cadencia), aproximados em dias corridos.
      const passos: Array<[string, number]> = [
        ["t1", inicio],
        ["t2", inicio - 4],
        ["t3", inicio - 11],
        ["t4", inicio - 21],
      ];
      for (const [toque, dias] of passos) {
        if (dias < 0) continue;
        const bounce = toque === "t1" && n % 29 === 0;
        novosEnvios.push({
          id: `demo-send-${id}-${toque}`,
          enrollmentId: `carta:${id}`,
          contactId: contato.id,
          campaignSlug: `cartas:${lote}`,
          stepId: toque,
          idempotencyKey: `carta/${id}/${toque}`,
          sentAt: diaUtil(agora, dias, 9.5 + rand() * 6),
          status: bounce ? "bounced" : "delivered",
          canal: "mailbox",
          messageId: `<demo-${id}-${toque}@carta.example>`,
          letterId: id,
        });
        if (bounce) break;
      }
    }
  };
  enviarLote("lote-2026-11-a", 1, 50, 36);
  enviarLote("lote-2026-12-b", 51, 90, 13);
  // Nota do leitor cético (MIRA) no lote mais novo: texto inventado, sem nome de lead.
  const APAGARIA = [
    "abertura genérica, parece mala direta",
    "pede reunião cedo demais",
    "abertura genérica, parece mala direta",
    "não fica claro quem escreve antes do caso",
    "",
  ];
  for (let n = 91; n <= 120; n += 1) {
    const status: LetterStatus = n <= 112 ? "draft" : n <= 117 ? "reprovada" : "aprovada";
    const base = carta(
      `demo-letter-lote-2026-12-c-${n}`,
      "lote-2026-12-c",
      (novos[n - 1] as Contact).id,
      status,
      agora.toISOString(),
      n,
    );
    const g = 6 + (n % 4);
    const rubrica = { gente: g, especifico: g + (n % 2), fato: 9, pedido: 7 + (n % 3), apagaria: g - 1, corrido: 8 };
    const media = Math.round((Object.values(rubrica).reduce((a, b) => a + b, 0) / 6) * 10) / 10;
    const apagaria = APAGARIA[n % APAGARIA.length] as string;
    // Cinco rascunhos ainda sem a nota da MIRA: o lote aparece na bandeja do Aquário.
    if (n >= 108 && n <= 112) {
      letters.push(base);
      continue;
    }
    letters.push({
      ...base,
      critica: {
        nota: media,
        rubrica,
        ...(apagaria ? { apagaria } : {}),
        textoHash: `demo-critica-${n}`,
        por: "critico",
        em: new Date(agora.getTime() - 2 * 3_600_000).toISOString(),
      },
    });
  }
  // Leads 121 a 132: sem carta ainda (base que sobra para o próximo lote).

  // Rodadas de calibragem (cartas simuladas para leads antigos do demo).
  const antigos = contacts.slice(0, 50);
  const rodada = (lote: string, total: number, dias: number, notas: (i: number) => Record<string, LetterAvaliacao>) => {
    for (let i = 0; i < total; i += 1) {
      const c = carta(
        `demo-letter-${lote}-${i}`,
        lote,
        (antigos[i % antigos.length] as Contact).id,
        "draft",
        new Date(agora.getTime() - dias * DIA + i * 1000).toISOString(),
        i,
      );
      const avaliacoes = notas(i);
      letters.push({
        ...c,
        simulada: true,
        ...(Object.keys(avaliacoes).length > 0 ? { avaliacoes } : {}),
        ...(avaliacoes.luigi ? { avaliacao: avaliacoes.luigi } : {}),
      });
    }
  };
  const em = (dias: number) => new Date(agora.getTime() - dias * DIA).toISOString();
  rodada("calibragem-01", 50, 44, (i) => ({ luigi: nota(i % 50 < 11 ? "enviaria" : "nao_enviaria", "luigi", em(43)) }));
  rodada("calibragem-02", 50, 41, (i) => ({ luigi: nota(i < 29 ? "enviaria" : "nao_enviaria", "luigi", em(40)) }));
  // A MIRA também deu nota a 18 cartas da rodada 1 (já avaliadas pelo Luigi): o
  // "Onde eu discordo" da ficha dela compara as duas leituras (etapa 5 do Aquário).
  for (const l of letters) {
    const m = /^demo-letter-calibragem-01-(\d+)$/.exec(l.id);
    if (!m || Number(m[1]) >= 18) continue;
    const i = Number(m[1]);
    const n = [8.4, 6.2, 7.4][i % 3] as number;
    l.critica = {
      nota: n,
      rubrica: { gente: n, especifico: n, fato: 9, pedido: n, apagaria: n - 0.5, corrido: n },
      ...(n < 7 ? { apagaria: "pede reunião antes de mostrar por que vale a pena" } : {}),
      textoHash: `demo-critica-calib-${i}`,
      por: "critico",
      em: em(30),
    };
  }
  rodada("calibragem-03", 25, 3, (i) => {
    const notas: Record<string, LetterAvaliacao> = {};
    if (i < 9) notas.alicia = nota(i < 6 ? "enviaria" : "nao_enviaria", "alicia", em(1));
    return notas;
  });

  // Lote por pares (docs/CALIBRAGEM-PARES.md): 16 pares, ninguém avaliou ainda. Texto inventado.
  const EIXOS: Array<{
    variantes: [string, string];
    atributos: [Record<string, string>, Record<string, string>];
    corpo: (nome: string, empresa: string) => [string, string];
    assunto: [string, string];
  }> = [
    {
      variantes: ["curtissima", "curta"],
      atributos: [{ tamanho: "curto" }, { tamanho: "medio" }],
      assunto: ["o galpão novo", "o galpão novo de vocês"],
      corpo: (n, e) => [
        `Oi ${n}, tudo bem?\n\nVi que a ${e} abriu um galpão novo. Faz sentido conversar sobre a conferência?\n\nAbraço`,
        `Oi ${n}, tudo bem?\n\nVi que a ${e} abriu um galpão novo este mês. Quando a operação cresce assim, a conferência costuma ser o primeiro gargalo. Enxerguei uma oportunidade de organizar isso num sistema só.\n\nFaz sentido conversar?\n\nAbraço`,
      ],
    },
    {
      variantes: ["sem-caso", "com-caso-galpao"],
      atributos: [{ prova: "sem" }, { prova: "case-galpao" }],
      assunto: ["a expansão da operação", "a expansão da operação"],
      corpo: (n, e) => [
        `Oi ${n}, tudo bem?\n\nLi sobre a expansão da ${e}. Imagino que o controle de estoque esteja pedindo mais braço do que antes.\n\nTopa uma conversa curta?\n\nAbraço`,
        `Oi ${n}, tudo bem?\n\nLi sobre a expansão da ${e}. Fiz um sistema de conferência para um galpão em São Paulo que passou pela mesma virada. Enxerguei algo parecido aí.\n\nTopa uma conversa curta?\n\nAbraço`,
      ],
    },
    {
      variantes: ["abre-pelo-fato", "abre-pelo-caso"],
      atributos: [{ abertura: "observacao" }, { abertura: "prova" }],
      assunto: ["a vaga de analista", "um caso parecido"],
      corpo: (n, e) => [
        `${n}, vi a vaga de analista de planejamento na ${e}. Quando a equipe cresce, a planilha costuma não acompanhar. Construí sistemas para resolver justamente isso.\n\nQuer ver como ficou?`,
        `${n}, construí um sistema de planejamento para uma indústria do mesmo porte da ${e}. Vi agora a vaga de analista aí e lembrei do caso. A planilha parou de travar a equipe.\n\nQuer ver como ficou?`,
      ],
    },
    {
      variantes: ["pedido-30-minutos", "pedido-interesse"],
      atributos: [{ pedido: "dois-dias" }, { pedido: "interesse" }],
      assunto: ["relatórios da diretoria", "relatórios da diretoria"],
      corpo: (n, e) => [
        `Oi ${n}, tudo bem?\n\nVi seu post sobre os relatórios mensais da ${e}. Montar isso na mão toma dias de quem devia estar analisando.\n\nTem 30 minutos na quinta ou na sexta?`,
        `Oi ${n}, tudo bem?\n\nVi seu post sobre os relatórios mensais da ${e}. Montar isso na mão toma dias de quem devia estar analisando.\n\nÉ um assunto que te interessa?`,
      ],
    },
    {
      variantes: ["caloroso", "direto"],
      atributos: [{ tom: "caloroso" }, { tom: "direto" }],
      assunto: ["parabéns pelos 20 anos", "os 20 anos da empresa"],
      corpo: (n, e) => [
        `Oi ${n}, que bom ver os 20 anos da ${e}!\n\nHistória assim costuma carregar processo antigo junto. Adoraria entender como vocês controlam as ordens de serviço hoje.\n\nUm abraço`,
        `${n}, a ${e} fez 20 anos. Empresa com essa idade costuma ter ordem de serviço em papel.\n\nÉ o caso de vocês?`,
      ],
    },
  ];
  for (let i = 0; i < 16; i += 1) {
    const contato = antigos[(i * 3) % antigos.length] as Contact;
    const eixo = EIXOS[i % EIXOS.length] as (typeof EIXOS)[number];
    const corpos = eixo.corpo(contato.nome, contato.empresa ?? "empresa");
    const parId = `p${String(i + 1).padStart(2, "0")}`;
    for (const k of [0, 1] as const) {
      const base = carta(
        `demo-letter-pares-${parId}-${k + 1}`,
        "calibragem-pares",
        contato.id,
        "draft",
        new Date(agora.getTime() - DIA + i * 1000).toISOString(),
        i,
      );
      letters.push({
        ...base,
        simulada: true,
        par: parId,
        variante: eixo.variantes[k],
        atributos: eixo.atributos[k],
        toques: [{ id: "t1", offsetDays: 0, assunto: eixo.assunto[k], corpo: corpos[k] }],
      });
    }
  }

  // Rodada 04 (guia v4, GUIA-VOZ-V4.md): carta única S4 com as ideias candidatas e
  // três assuntos alternativos. 16 cartas, como o lote real: o Luigi avaliou todas; a
  // Alicia, nenhuma (a Temporada 2 dela começa do zero no demo). Texto inventado.
  const V4: Array<{
    assuntos: (n: string, e: string) => [string, string, string];
    ideias: Array<{ oQue: string; paraQuem: string; porQueAgora: string; caramba: number }>;
    corpo: (n: string, e: string) => string;
  }> = [
    {
      assuntos: (n, e) => [
        "Bate-papo com Luigi Choffe",
        `Uma ideia para os clientes da ${e}`,
        "O novo centro de distribuição",
      ],
      ideias: [
        {
          oQue: "um aplicativo da própria empresa em que cada cliente vê o estoque dele e pede a entrega pelo celular",
          paraQuem: "os clientes que guardam mercadoria no centro de distribuição",
          porQueAgora: "a abertura do centro novo dobra o número de clientes atendidos",
          caramba: 8,
        },
        {
          oQue: "um painel simples para a equipe ver os pedidos atrasados do dia",
          paraQuem: "a equipe de expedição",
          porQueAgora: "mais um centro aumenta o volume de pedidos",
          caramba: 5,
        },
        {
          oQue: "um agente que responde no WhatsApp onde está cada entrega",
          paraQuem: "o atendimento ao cliente",
          porQueAgora: "com dois centros, a pergunta sobre a entrega aumenta",
          caramba: 6,
        },
      ],
      corpo: (n, e) =>
        `Oi ${n}, tudo bem?\n\nVi a notícia de que a ${e} abriu um centro de distribuição novo. Imagino o tamanho desse passo para vocês.\n\nTive uma ideia: um aplicativo da própria ${e} em que cada cliente vê o estoque dele em tempo real e pede a entrega pelo celular. Com mais um centro, é comum o cliente querer acompanhar tudo de perto, e um aplicativo assim ainda pode virar uma receita nova, porque o cliente paga pelo acesso.\n\nSou o Luigi, cofundador da Dreamy, uma software house de São Paulo, e esse é o tipo de coisa que a gente constrói.\n\nSe fizer sentido para você, vamos marcar um bate-papo?\n\nAbraços!`,
    },
    {
      assuntos: (n) => [`Uma conversa rápida, ${n}?`, "Pensei em algo para a obra nova", "A obra de Campinas"],
      ideias: [
        {
          oQue: "um aplicativo em que cada comprador acompanha a obra do próprio apartamento com fotos da semana",
          paraQuem: "quem comprou na planta",
          porQueAgora: "o lançamento novo vai vender na planta durante a obra inteira",
          caramba: 9,
        },
        {
          oQue: "um sistema para o engenheiro registrar o diário de obra pelo celular",
          paraQuem: "os engenheiros de campo",
          porQueAgora: "mais uma obra ao mesmo tempo",
          caramba: 5,
        },
        {
          oQue: "um agente que separa as dúvidas dos compradores por assunto",
          paraQuem: "o relacionamento com o cliente",
          porQueAgora: "o lançamento aumenta o volume de perguntas",
          caramba: 6,
        },
      ],
      corpo: (n, e) =>
        `Fala ${n}, como vai?\n\nVi que a ${e} lançou a obra nova em Campinas. Imagino a correria desse começo.\n\nVocês já pensaram em um aplicativo em que cada comprador acompanha a obra do próprio apartamento, com as fotos da semana e o andamento de cada etapa? Quem compra na planta costuma querer ver de perto, e isso pode virar um diferencial na hora de vender as próximas unidades.\n\nSou o Luigi, cofundador da Dreamy, uma software house de São Paulo, e estamos desenhando algo parecido para um cliente agora.\n\nPosso te contar mais sobre essa ideia?`,
    },
    {
      assuntos: () => ["Bate-papo com Luigi Choffe", "Uma ideia para as franquias", "As 12 lojas novas"],
      ideias: [
        {
          oQue: "um aplicativo em que cada franqueado faz o pedido de reposição e vê quando chega",
          paraQuem: "os franqueados",
          porQueAgora: "a rede anunciou 12 lojas novas no ano",
          caramba: 6,
        },
        {
          oQue: "um programa de pontos próprio da rede, em que o cliente de qualquer loja junta e troca",
          paraQuem: "os clientes das lojas",
          porQueAgora: "com mais lojas, o cliente passa a encontrar a marca em mais lugares",
          caramba: 8,
        },
      ],
      corpo: (n, e) =>
        `Oi ${n}, tudo bem?\n\nVi que a ${e} anunciou doze lojas novas para este ano. Que fase boa para vocês.\n\nTive uma ideia: um programa de pontos da própria rede, em que o cliente junta em qualquer loja e troca onde quiser, tudo pelo celular. Com mais lojas, o cliente encontra a marca em mais lugares, e um programa assim costuma fazer ele voltar.\n\nSou o Luigi, cofundador da Dreamy, uma software house de São Paulo, e esse é o tipo de coisa que a gente constrói.\n\nTopa conversar sobre isso?`,
    },
    {
      assuntos: (n) => [`Uma conversa rápida, ${n}?`, "Uma ideia para os seus pacientes", "A clínica nova"],
      ideias: [
        {
          oQue: "um aplicativo em que o paciente marca o retorno, recebe o lembrete e vê as orientações do médico",
          paraQuem: "os pacientes das clínicas",
          porQueAgora: "a clínica nova vai receber pacientes de outra cidade",
          caramba: 6,
        },
        {
          oQue: "um sistema para a recepção confirmar as consultas do dia seguinte",
          paraQuem: "a recepção",
          porQueAgora: "mais uma unidade",
          caramba: 4,
        },
        {
          oQue: "uma central para o paciente ver todos os exames num lugar",
          paraQuem: "os pacientes",
          porQueAgora: "a unidade nova faz exames que a antiga não fazia",
          caramba: 5,
        },
      ],
      corpo: (n, e) =>
        `Oi ${n}, tudo bem?\n\nVi que a ${e} abriu uma clínica nova no interior. Imagino que esteja sendo um ano cheio.\n\nTive uma ideia: um aplicativo em que o paciente marca o retorno, recebe o lembrete e vê as orientações do médico depois da consulta. Com uma unidade em outra cidade, é comum o paciente precisar de mais apoio entre uma consulta e outra.\n\nSou o Luigi, cofundador da Dreamy, uma software house de São Paulo, e esse é o tipo de coisa que a gente constrói.\n\nSe fizer sentido para você, vamos marcar um bate-papo?`,
    },
  ];
  for (let i = 0; i < 16; i += 1) {
    const contato = antigos[(i * 3 + 1) % antigos.length] as Contact;
    const modelo = V4[i % V4.length] as (typeof V4)[number];
    const nome = contato.nome;
    const empresa = contato.empresa ?? "empresa";
    const base = carta(
      `demo-letter-calibragem-04-${i}`,
      "calibragem-04",
      contato.id,
      "draft",
      new Date(agora.getTime() - 2 * 3_600_000 + i * 1000).toISOString(),
      i,
    );
    const assuntos = modelo.assuntos(nome, empresa);
    const escolhida = modelo.ideias.reduce((m, x, k, a) => (x.caramba > (a[m] as typeof x).caramba ? k : m), 0);
    const avaliacoes: Record<string, LetterAvaliacao> = {
      luigi: nota(i % 4 === 3 ? "nao_enviaria" : "enviaria", "luigi", em(0.05)),
    };
    letters.push({
      ...base,
      estrategia: "S4",
      simulada: true,
      motivo: "O gatilho da notícia e a ideia escolhida, em uma frase (demonstração).",
      toques: [
        { id: "t1", offsetDays: 0, assunto: assuntos[1], corpo: modelo.corpo(nome, empresa) },
        ...toques(i).slice(1),
      ],
      ideias: modelo.ideias.map((x, k) => ({ ...x, escolhida: k === escolhida })),
      assuntosAlternativos: [...assuntos],
      linkedin: `Oi ${nome}, te mandei um e-mail com uma ideia para a ${empresa}. Se fizer sentido, adoraria conversar.`,
      avaliacoes,
      avaliacao: avaliacoes.luigi,
      escolhasRapidas: {
        luigi: { assunto: ([1, 0, 1, 2] as const)[i % 4], ideia: escolhida, em: em(0.05), por: "luigi" },
      },
    });
  }

  // Respostas lidas pelo vigia (texto genérico, sem e-mail de ninguém).
  const envioDe = (n: number, toque = "t1") =>
    novosEnvios.find((s) => s.contactId === (novos[n - 1] as Contact).id && s.stepId === toque) ??
    novosEnvios.find((s) => s.contactId === (novos[n - 1] as Contact).id);
  const inbox: InboxItem[] = [];
  const TEXTO_AUTOMATICO: Record<Exclude<InboxItem["tipo"], "resposta" | "bounce">, string> = {
    descadastro: "Por favor, me tire da lista.",
    ausencia: "Estou fora do escritório e volto na segunda-feira.",
  };
  const responder = (
    n: number,
    tipo: InboxItem["tipo"],
    diasDepois: number,
    extra: Partial<InboxItem> = {},
    toque = "t1",
  ) => {
    const s = envioDe(n, toque);
    if (!s?.sentAt) return;
    const recebidaEm = new Date(
      Math.min(Date.parse(s.sentAt) + diasDepois * DIA, agora.getTime() - 3_600_000),
    ).toISOString();
    inbox.push({
      id: `demo-inbox-${n}-${tipo}`,
      contactId: s.contactId,
      letterId: s.letterId,
      sendId: s.id,
      recebidaEm,
      assunto: "re: pergunta rápida",
      texto: tipo === "bounce" ? "" : tipo === "resposta" ? "Recebido, obrigado." : TEXTO_AUTOMATICO[tipo],
      messageId: `<demo-in-${n}-${tipo}@lead.example>`,
      tipo,
      revisar: false,
      registradaEm: recebidaEm,
      ...extra,
    });
  };
  const tratada = { tratamento: { como: "enviada" as const, em: em(2), por: "luigi" } };
  responder(3, "resposta", 2, {
    texto: "Gostei da ideia, vamos conversar. Quinta à tarde funciona para você?",
    classificacao: "interested",
    classificadaPor: "tay",
    classificadaEm: em(30),
    ...tratada,
  });
  responder(17, "resposta", 1, {
    texto: "Boa ideia, mas agora estamos no fechamento do ano. Me procura mês que vem?",
    classificacao: "not_now",
    classificadaPor: "tay",
    classificadaEm: em(25),
    ...tratada,
  });
  responder(22, "resposta", 3, {
    texto: "Obrigado pelo contato, mas não temos interesse.",
    classificacao: "negative",
    classificadaPor: "tay",
    classificadaEm: em(24),
  });
  responder(
    41,
    "resposta",
    1,
    {
      texto: "Quem cuida disso aqui é a nossa diretora de operações. Vou te passar o contato dela.",
      classificacao: "referral",
      classificadaPor: "tay",
      classificadaEm: em(20),
      ...tratada,
    },
    "t2",
  );
  responder(
    55,
    "resposta",
    1,
    {
      texto: "Faz sentido sim. Me manda dois horários que eu chamo meu sócio.",
      classificacao: "interested",
      classificadaPor: "tay",
      classificadaEm: em(0.1),
      rascunho: {
        corpo:
          "Que bom! Consigo na quinta às 10h ou na sexta às 15h. Em 30 minutos dá para eu entender o cenário de vocês e mostrar um exemplo funcionando. Qual fica melhor para vocês dois?",
        criadoEm: em(0.1),
        por: "tay",
      },
    },
    "t2",
  );
  responder(63, "resposta", 2, {
    texto: "Gostei da ideia, vamos conversar? Quero entender como funcionaria aqui.",
  });
  responder(8, "descadastro", 1);
  responder(70, "descadastro", 2);
  responder(29, "bounce", 0);
  responder(58, "bounce", 0);
  responder(87, "bounce", 0);
  responder(12, "ausencia", 0);

  // Reunião marcada com o interessado do lote a.
  const marcado = novos[2] as Contact;
  const marcadaEm = em(26);
  deals.push({
    id: "demo-deal-carta-01",
    contactId: marcado.id,
    campaignSlug: "cartas:lote-2026-11-a",
    empresa: marcado.empresa,
    stage: "reuniao_marcada",
    reuniaoEm: em(22),
    stageHistory: [
      { stage: "respondeu", at: em(30), by: "sistema" },
      { stage: "reuniao_marcada", at: marcadaEm, by: "demo" },
    ],
    stageChangedAt: marcadaEm,
    stageChangedBy: "demo",
    createdAt: em(30),
  } satisfies Deal);

  // Pesquisa: 34 empresas com fato, 20 delas com notícia recente.
  const pesquisas: Pesquisa[] = companies.slice(0, 34).map((c, i) => ({
    id: `demo-pesq-${i}`,
    dominio: c.dominio,
    empresa: c.nome,
    atualizadoEm: em(5),
    fatos: [
      i < 20
        ? {
            id: "noticia-1",
            fonte: "noticia",
            texto: "Notícia de demonstração sobre a empresa.",
            url: "https://noticia.example/demo",
            data: new Date(agora.getTime() - (20 + i * 4) * DIA).toISOString().slice(0, 7),
            coletadoEm: em(5),
          }
        : {
            id: "site-1",
            fonte: "site",
            texto: "Fato de demonstração do site da empresa.",
            url: "https://site.example/demo",
            coletadoEm: em(5),
          },
    ],
  }));

  const caixa: CaixaEstado[] = [{ id: "caixa", ultimaLeituraEm: new Date(agora.getTime() - 4 * 60_000).toISOString() }];

  await store.saveContacts([...contacts, ...novos]);
  await store.saveCompanies(companies);
  await store.saveSends([...sends, ...novosEnvios]);
  await store.saveLetters(letters);
  await store.saveInbox(inbox);
  await store.saveCaixaEstado(caixa);
  await store.savePesquisas(pesquisas);
  await store.saveDeals(deals);

  const enviadas = letters.filter((l) => l.status === "enviada").length;
  return `  carta única: ${letters.length} cartas (${enviadas} enviadas), ${novosEnvios.length} envios pela caixa, ${inbox.length} itens na caixa, 3 rodadas de calibragem`;
}
