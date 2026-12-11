import { dossieDoContato, empresaDoContato } from "./cartas-core";
import { REGRAS_PADRAO, linhasDosAjustes, type RegrasEfetivas } from "./ajustes-core";
import { criticaEmDia, NOTA_MINIMA_CRITICA } from "./critica";
import { exemplosParaPrompt, type Ensinamento } from "./ensinar-core";
import { dossieFraco, type Dossie } from "./dossie";
import { INSTRUCAO_LINKEDIN } from "./linkedin-carta";
import { dominioDoContato, pesquisaDoContato } from "./pesquisa";
import { papeisDosToques, REGRA_DOS_CASOS, REGRAS_CARTA, resumoDaCadencia, resumoDosLimites } from "./regras-carta";
import type { Company, Contact, Enrollment, ImportBatch, InboxItem, Letter, LoteMeta, Pesquisa, Reply } from "./types";
import { RUBRICA_CRITICA } from "./types";

/**
 * Linha de montagem do lote (PRD-PROSPECT §12): núcleo PURO de
 * `pnpm outbound:lote`. Dado o nome do lote e as coleções do store, diz em que
 * etapa cada lead está e qual é o PRÓXIMO passo do lote, com o comando exato.
 *
 * Identidade do lote: as importações (`ImportBatch`) com `lote` igual ao nome;
 * os leads são os contatos dessas importações; as cartas são as de
 * `Letter.lote` igual ao nome. Nada aqui grava, envia ou lê e-mail para fora:
 * o que sai daqui (estado e pacotes de trabalho) não carrega e-mail de ninguém.
 */

/** Etapas em ordem de esteira. "fora" e "sem-gancho" são finais e honestos, não erros. */
export const ETAPAS = [
  "fora",
  "verificar",
  "risco",
  "pesquisar",
  "sem-gancho",
  "redigir",
  "reescrever",
  "reprovada-2x",
  "criticar",
  "aprovar",
  "enviar",
  "enviada",
  "respondeu",
] as const;

export type EtapaDoLead = (typeof ETAPAS)[number];

export const ROTULO_DA_ETAPA: Record<EtapaDoLead, string> = {
  fora: "fora do lote (excluído, suprimido ou já trabalhado)",
  verificar: "importado, falta verificar o e-mail",
  risco: "e-mail duvidoso (decisão do Luigi)",
  pesquisar: "verificado, empresa sem pesquisa",
  "sem-gancho": "sem gancho (dossiê fraco, não recebe carta)",
  redigir: "dossiê forte, falta a carta",
  reescrever: "reprovada pelo revisor, volta uma vez ao redator",
  "reprovada-2x": "reprovada de novo (vai para o Luigi)",
  criticar: "revisada, falta o leitor cético",
  aprovar: "criticada, aguardando aprovação do Luigi",
  enviar: "aprovada, aguardando envio",
  enviada: "enviada",
  respondeu: "respondeu",
};

/** Nome de lote: minúsculas, números e hífen. Vira nome de pasta e vai em comando sem aspas. */
export const NOME_DE_LOTE = /^[a-z0-9][a-z0-9-]{1,47}$/;

export function validarNomeDoLote(raw: string | undefined): string {
  const nome = (raw ?? "").trim();
  if (!NOME_DE_LOTE.test(nome)) {
    throw new Error(
      `Nome de lote inválido: "${nome}". Use 2 a 48 caracteres, só minúsculas, números e hífen (ex.: logistica-2026-12).`,
    );
  }
  return nome;
}

/** Importação de PESSOAS (a de empresas é gravada com o prefixo "[empresas]" no arquivo). */
export function ehImportacaoDePessoas(batch: Pick<ImportBatch, "file">): boolean {
  return !batch.file.startsWith("[empresas]");
}

export interface EntradaDoLote {
  lote: string;
  imports: readonly ImportBatch[];
  contacts: readonly Contact[];
  companies: readonly Company[];
  pesquisas: readonly Pesquisa[];
  letters: readonly Letter[];
  enrollments: readonly Enrollment[];
  replies: readonly Reply[];
  inbox?: readonly InboxItem[];
  /** Regras efetivas (ajustes do console). Ausente = REGRAS_CARTA e corte 7, como antes. */
  regras?: RegrasEfetivas;
  /** Ensinamentos do console (etapa 5): exemplos na fila de redação (NIX) e na crítica (MIRA). */
  ensinamentos?: readonly Ensinamento[];
}

export interface LeadDoLote {
  contactId: string;
  primeiroNome: string;
  empresa: string;
  segmento: string;
  etapa: EtapaDoLead;
  /** Por que está nesta etapa, em pt-BR curto (sem e-mail). */
  detalhe?: string;
  /** A carta que representa o lead no lote (a mais avançada). */
  letter?: Letter;
}

export interface PassoDoLote {
  etapa: EtapaDoLead | "vazio" | "concluido";
  titulo: string;
  comandos: string[];
}

export interface EstadoDoLote {
  lote: string;
  /** Importações do lote (pessoas e empresas). */
  batches: ImportBatch[];
  /** Importações de pessoas: as que têm leads e guardam `loteMeta`. */
  batchesDePessoas: ImportBatch[];
  meta: LoteMeta;
  leads: LeadDoLote[];
  contagem: Record<EtapaDoLead, number>;
  /** Cartas do lote sem lead importado por `lote novo` (ex.: calibragem). */
  cartasSemLead: number;
  critica: { criticadas: number; media?: number; abaixoDoCorte: number };
  proximo: PassoDoLote;
  /** O que espera decisão do Luigi, além do próximo passo. */
  pendenciasDoLuigi: string[];
}

function primeiroNome(nome: string): string {
  return nome.trim().split(/\s+/)[0] ?? "";
}

/** Segmento do lead para dividir a redação: o da GARIMPO, senão a indústria. */
export function segmentoDoLead(contact: Contact, company: Company | undefined): string {
  const bruto = contact.custom?.segmento || company?.custom?.segmento || contact.industria || company?.industria || "";
  const limpo = bruto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return limpo || "sem-segmento";
}

const PESO_DO_STATUS: Record<Letter["status"], number> = { enviada: 4, aprovada: 3, draft: 2, reprovada: 1 };

/** A carta mais avançada do lead no lote; empate fica com a mais nova. */
function cartaDoLead(cartas: readonly Letter[]): Letter | undefined {
  return [...cartas].sort(
    (a, b) => PESO_DO_STATUS[b.status] - PESO_DO_STATUS[a.status] || b.createdAt.localeCompare(a.createdAt),
  )[0];
}

export function metaDoLote(batchesDePessoas: readonly ImportBatch[]): LoteMeta {
  const meta: LoteMeta = {};
  for (const b of batchesDePessoas) {
    if (b.loteMeta?.pesquisaEncerradaEm) meta.pesquisaEncerradaEm = b.loteMeta.pesquisaEncerradaEm;
    if (b.loteMeta?.reescritas) meta.reescritas = { ...meta.reescritas, ...b.loteMeta.reescritas };
  }
  return meta;
}

function etapaDoLead(
  contact: Contact,
  input: EntradaDoLote,
  ctx: {
    company: Company | undefined;
    cartas: readonly Letter[];
    inscritos: ReadonlySet<string>;
    responderam: ReadonlySet<string>;
    comCartaFora: ReadonlySet<string>;
    meta: LoteMeta;
  },
): { etapa: EtapaDoLead; detalhe?: string; letter?: Letter } {
  const letter = cartaDoLead(ctx.cartas);
  if (ctx.responderam.has(contact.id)) return { etapa: "respondeu", letter };
  if (letter?.status === "enviada") return { etapa: "enviada", letter };
  if (contact.status !== "active") {
    return {
      etapa: "fora",
      detalhe: contact.status === "suppressed" ? "suprimido" : (contact.excludedReason ?? "excluído"),
      letter,
    };
  }
  if (ctx.inscritos.has(contact.id)) return { etapa: "fora", detalhe: "já está numa campanha do molde", letter };
  if (!letter && ctx.comCartaFora.has(contact.id))
    return { etapa: "fora", detalhe: "já tem carta aprovada ou enviada em outro lote" };
  if (contact.verification === "unverified") return { etapa: "verificar", letter };
  if (contact.verification === "risky") return { etapa: "risco", detalhe: contact.custom?.verificacao_motivo, letter };
  if (contact.verification === "invalid") return { etapa: "fora", detalhe: "e-mail inválido", letter };

  if (letter) {
    if (letter.status === "aprovada") return { etapa: "enviar", letter };
    if (letter.status === "draft") return { etapa: criticaEmDia(letter) ? "aprovar" : "criticar", letter };
    const marcada = ctx.meta.reescritas?.[contact.id];
    if (marcada !== undefined && marcada !== letter.createdAt) {
      return { etapa: "reprovada-2x", detalhe: "reprovada depois da reescrita", letter };
    }
    return { etapa: "reescrever", detalhe: marcada ? "já na fila de reescrita" : undefined, letter };
  }

  const dominio = dominioDoContato(contact, ctx.company);
  const pesquisa = pesquisaDoContato(contact, ctx.company, input.pesquisas);
  if (dominio && (pesquisa?.fatos.length ?? 0) === 0 && !ctx.meta.pesquisaEncerradaEm) {
    return { etapa: "pesquisar" };
  }
  const dossie = dossieDoContato(contact, input.contacts, input.companies, input.pesquisas, input.regras?.mesesNoticia);
  if (dossieFraco(dossie)) return { etapa: "sem-gancho", detalhe: "menos de 2 fatos fortes no dossiê" };
  return { etapa: "redigir" };
}

function zerado(): Record<EtapaDoLead, number> {
  return Object.fromEntries(ETAPAS.map((e) => [e, 0])) as Record<EtapaDoLead, number>;
}

/** Comandos de cada etapa, com o nome do lote já preenchido. */
export function comandosDaEtapa(etapa: EtapaDoLead, lote: string, batchIds: readonly string[]): string[] {
  switch (etapa) {
    case "verificar":
      return batchIds.flatMap((id) => [
        `pnpm outbound:verify --gratis --batch ${id}`,
        `pnpm outbound:verify --gratis --batch ${id} --confirm`,
      ]);
    case "pesquisar":
      return [
        `pnpm outbound:lote fila --lote ${lote} --etapa pesquisa`,
        `(THAO preenche os fatos) pnpm outbound:cartas pesquisa gravar --file <arquivo da fila>`,
        `pnpm outbound:cartas pesquisa gravar --file <arquivo da fila> --confirm`,
        `(nada verificável no resto) pnpm outbound:lote pesquisa-encerrada --lote ${lote} --confirm`,
      ];
    case "redigir":
    case "reescrever":
      return [
        `pnpm outbound:lote fila --lote ${lote} --etapa redacao`,
        `(NIX em paralelo, um por segmento) pnpm outbound:cartas importar --file <pasta da fila> --dry-run`,
        `pnpm outbound:cartas importar --file <pasta da fila>`,
      ];
    case "criticar":
      return [
        `pnpm outbound:lote fila --lote ${lote} --etapa critica`,
        `(leitor cético preenche as notas) pnpm outbound:cartas criticar --lote ${lote} --file <arquivo da fila> --dry-run`,
        `pnpm outbound:cartas criticar --lote ${lote} --file <arquivo da fila>`,
      ];
    case "aprovar":
      return [
        `/interno/outbound/calibrar?lote=${lote}`,
        `pnpm outbound:cartas aprovar --lote ${lote} --by "Luigi"`,
        `(só depois do "aprovo" dele) pnpm outbound:cartas aprovar --lote ${lote} --by "Luigi" --confirm`,
      ];
    case "enviar":
      return ["pnpm outbound:cartas enviar --dry-run", "(o agendamento envia sozinho quando armado)"];
    case "enviada":
    case "respondeu":
      return ["pnpm outbound:caixa status", "(TAY classifica e rascunha as respostas em sessão)"];
    default:
      return [];
  }
}

const TITULO_DO_PASSO: Partial<Record<EtapaDoLead, string>> = {
  verificar: "verificar os e-mails (grátis, DNS)",
  pesquisar: "pesquisar as empresas (THAO)",
  redigir: "escrever as cartas (NIX por segmento)",
  reescrever: "reescrever as reprovadas uma vez (NIX)",
  criticar: "passar pelo leitor cético",
  aprovar: "aguardando aprovação do Luigi",
  enviar: "aguardando envio pelo agendamento",
  enviada: "acompanhar respostas (TAY)",
  respondeu: "acompanhar respostas (TAY)",
};

/** Ordem em que o lote anda junto: a etapa mais cedo com lead pendente é o próximo passo. */
const ORDEM_DO_PASSO: EtapaDoLead[] = [
  "verificar",
  "pesquisar",
  "redigir",
  "reescrever",
  "criticar",
  "aprovar",
  "enviar",
  "enviada",
  "respondeu",
];

export function estadoDoLote(input: EntradaDoLote): EstadoDoLote {
  const batches = input.imports.filter((b) => b.lote === input.lote);
  const batchesDePessoas = batches.filter(ehImportacaoDePessoas);
  const meta = metaDoLote(batchesDePessoas);
  const idsDosBatches = new Set(batchesDePessoas.map((b) => b.id));
  const contatosDoLote = input.contacts.filter((c) => idsDosBatches.has(c.importBatchId));
  const doLote = input.letters.filter((l) => l.lote === input.lote);
  const porContato = new Map<string, Letter[]>();
  for (const l of doLote) porContato.set(l.contactId, [...(porContato.get(l.contactId) ?? []), l]);
  const comCartaFora = new Set(
    input.letters
      .filter((l) => l.lote !== input.lote && (l.status === "aprovada" || l.status === "enviada"))
      .map((l) => l.contactId),
  );
  const responderam = new Set([
    ...input.replies.map((r) => r.contactId),
    ...(input.inbox ?? []).filter((i) => i.tipo === "resposta" || i.tipo === "descadastro").map((i) => i.contactId),
  ]);
  const inscritos = new Set(input.enrollments.map((e) => e.contactId));

  const leads: LeadDoLote[] = contatosDoLote.map((contact) => {
    const company = empresaDoContato(contact, input.companies);
    const r = etapaDoLead(contact, input, {
      company,
      cartas: porContato.get(contact.id) ?? [],
      inscritos,
      responderam,
      comCartaFora,
      meta,
    });
    return {
      contactId: contact.id,
      primeiroNome: primeiroNome(contact.nome),
      empresa: contact.empresa ?? company?.nome ?? "",
      segmento: segmentoDoLead(contact, company),
      etapa: r.etapa,
      ...(r.detalhe ? { detalhe: r.detalhe } : {}),
      ...(r.letter ? { letter: r.letter } : {}),
    };
  });

  const contagem = zerado();
  for (const l of leads) contagem[l.etapa] += 1;
  const idsDosLeads = new Set(contatosDoLote.map((c) => c.id));
  const cartasSemLead = doLote.filter((l) => !idsDosLeads.has(l.contactId)).length;

  const criticadas = leads.map((l) => l.letter).filter((l): l is Letter => !!l && criticaEmDia(l));
  const notas = criticadas.map((l) => l.critica?.nota ?? 0);
  const critica = {
    criticadas: criticadas.length,
    ...(notas.length > 0 ? { media: Math.round((notas.reduce((s, n) => s + n, 0) / notas.length) * 10) / 10 } : {}),
    abaixoDoCorte: notas.filter((n) => n < (input.regras?.corteCritica ?? NOTA_MINIMA_CRITICA)).length,
  };

  const pendenciasDoLuigi: string[] = [];
  if (contagem.risco > 0)
    pendenciasDoLuigi.push(`${contagem.risco} com e-mail duvidoso: ficam fora sem decisão do Luigi.`);
  if (contagem["reprovada-2x"] > 0)
    pendenciasDoLuigi.push(
      `${contagem["reprovada-2x"]} carta(s) reprovada(s) duas vezes: o Luigi decide (reescreve, descarta ou aprova à mão).`,
    );

  const batchIds = batchesDePessoas.map((b) => b.id);
  let proximo: PassoDoLote;
  if (batches.length === 0) {
    proximo = {
      etapa: "vazio",
      titulo: `lote "${input.lote}" não existe`,
      comandos: [`pnpm outbound:lote novo --file <planilha> --nome ${input.lote} --dry-run`],
    };
  } else {
    const etapa = ORDEM_DO_PASSO.find((e) => contagem[e] > 0);
    if (etapa === undefined) {
      proximo = {
        etapa: "concluido",
        titulo:
          leads.length === 0
            ? "nenhum lead ativo no lote (veja quem ficou fora)"
            : "nada pendente na máquina (só pendências do Luigi, se houver)",
        comandos: [],
      };
    } else {
      proximo = {
        etapa,
        titulo: TITULO_DO_PASSO[etapa] ?? etapa,
        comandos: comandosDaEtapa(etapa, input.lote, batchIds),
      };
    }
  }

  return {
    lote: input.lote,
    batches,
    batchesDePessoas,
    meta,
    leads,
    contagem,
    cartasSemLead,
    critica,
    proximo,
    pendenciasDoLuigi,
  };
}

/* ─── Pacotes de trabalho para os agentes (sem e-mail de ninguém) ─────────── */

/** Dossiê como vai para o agente: já redigido (sem e-mail, telefone, URL nem sobrenome). */
function dossieParaAgente(d: Dossie) {
  return {
    primeiroNome: d.primeiroNome,
    cargo: d.cargo,
    empresa: d.empresa,
    colegasNaLista: d.colegas,
    fatos: d.fatos.map((f) => ({
      id: f.id,
      fonte: f.fonte,
      texto: f.texto,
      ...(f.data ? { data: f.data } : {}),
      ...(f.recente !== undefined ? { recente: f.recente } : {}),
    })),
  };
}

export interface PacoteDePesquisa {
  lote: string;
  instrucoes: string[];
  /** THAO preenche `fatos` de cada empresa; o arquivo volta inteiro em `cartas pesquisa gravar`. */
  pesquisas: Array<{ dominio: string; empresa: string; segmento: string; leads: number; fatos: unknown[] }>;
}

export function pacoteDePesquisa(estado: EstadoDoLote, input: EntradaDoLote): PacoteDePesquisa {
  const porDominio = new Map<string, PacoteDePesquisa["pesquisas"][number]>();
  const porId = new Map(input.contacts.map((c) => [c.id, c]));
  for (const lead of estado.leads) {
    if (lead.etapa !== "pesquisar") continue;
    const contact = porId.get(lead.contactId);
    if (!contact) continue;
    const company = empresaDoContato(contact, input.companies);
    const dominio = dominioDoContato(contact, company);
    if (!dominio) continue;
    const atual = porDominio.get(dominio);
    if (atual) atual.leads += 1;
    else
      porDominio.set(dominio, {
        dominio,
        empresa: company?.nome ?? contact.empresa ?? "",
        segmento: lead.segmento,
        leads: 1,
        fatos: [],
      });
  }
  return {
    lote: estado.lote,
    instrucoes: [
      "Para cada empresa: ler o site (home e sobre) e buscar notícias dos últimos 12 meses. Procedimento no PLAYBOOK, seção Pesquisa da empresa.",
      'Cada fato: { "fonte": "site|noticia|linkedin-empresa", "texto": "1 a 2 frases, sem e-mail, telefone nem link", "url": "https://...", "data": "AAAA-MM-DD (obrigatória em noticia)" }.',
      "Empresa sem nada verificável fica com fatos vazio: o gravar ignora, e isso é melhor que fato inventado.",
      `Depois: pnpm outbound:cartas pesquisa gravar --file <este arquivo> (dry-run) e com --confirm.`,
    ],
    pesquisas: [...porDominio.values()].sort((a, b) => b.leads - a.leads || a.dominio.localeCompare(b.dominio)),
  };
}

export interface LeadParaRedacao {
  contactId: string;
  dossie: ReturnType<typeof dossieParaAgente>;
  /** Só em reescrita: o que o revisor apontou e a carta anterior (manter a MESMA estratégia). */
  reescrever?: {
    estrategia: string;
    motivos: string[];
    toquesAnteriores: Array<{ id: string; assunto: string; corpo: string }>;
  };
}

export interface PacoteDeRedacao {
  lote: string;
  model: string;
  segmento: string;
  instrucoes: string[];
  leads: LeadParaRedacao[];
  /** O redator preenche; o arquivo volta inteiro em `cartas importar` (os outros campos são ignorados lá). */
  cartas: unknown[];
}

/** Um pacote por segmento: redatores em paralelo, cada um com os leads de um segmento. */
export function pacotesDeRedacao(estado: EstadoDoLote, input: EntradaDoLote): PacoteDeRedacao[] {
  const porId = new Map(input.contacts.map((c) => [c.id, c]));
  const porSegmento = new Map<string, LeadParaRedacao[]>();
  for (const lead of estado.leads) {
    if (lead.etapa !== "redigir" && lead.etapa !== "reescrever") continue;
    const contact = porId.get(lead.contactId);
    if (!contact) continue;
    const dossie = dossieDoContato(
      contact,
      input.contacts,
      input.companies,
      input.pesquisas,
      input.regras?.mesesNoticia,
    );
    const item: LeadParaRedacao = { contactId: contact.id, dossie: dossieParaAgente(dossie) };
    if (lead.etapa === "reescrever" && lead.letter) {
      item.reescrever = {
        estrategia: lead.letter.estrategia,
        motivos: lead.letter.notas?.lint ?? [],
        toquesAnteriores: lead.letter.toques.map((t) => ({ id: t.id, assunto: t.assunto, corpo: t.corpo })),
      };
    }
    porSegmento.set(lead.segmento, [...(porSegmento.get(lead.segmento) ?? []), item]);
  }
  return [...porSegmento.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([segmento, leads]) => ({
      lote: estado.lote,
      model: "sessao",
      segmento,
      instrucoes: [
        `Uma carta por lead, até 4 toques, seguindo ${REGRAS_CARTA.guiaDeVoz} (regras provisórias até a calibragem final, PRD-PROSPECT §16).`,
        ...papeisDosToques().map((p) => `Papel do ${p}.`),
        resumoDaCadencia(),
        `${resumoDosLimites(input.regras?.palavras)} Português corrido, com conectivo; nada telegráfico.`,
        `Antes de escrever, invente três ideias candidatas para a empresa (oQue, paraQuem, porQueAgora, caramba de 0 a 10) e escolha a de maior "caramba" que a Dreamy constrói (mínimo ${REGRAS_CARTA.carambaMinimo}); estratégia "${REGRAS_CARTA.estrategiaDaIdeia}". Ideia genérica reprova.`,
        'No t1, na ordem: saudação, gatilho com uma reação curta, "Tive uma ideia" (ou "Vocês já pensaram em...") e a ideia, quem escreve nascendo da ideia, convite leve. Sem link de agenda no primeiro toque; sem travessão.',
        'Case direto é proibido no t1 ("Para um X, construímos Y"): o caso só entra no t3, contado de forma humana. Palavras simples, sem jargão (debênture, FP&A, M&A, pricing, property management, white label, microsserviço, KPI, dashboard).',
        `Assunto começa com letra maiúscula. Em "assuntosAlternativos", três opções nesta ordem de estilo: ${REGRAS_CARTA.estilosDeAssunto.join(", ")}.`,
        `Sem linguagem de anúncio: ${REGRAS_CARTA.frasesDeAnuncio.map((f) => `"${f}"`).join(", ")}.`,
        `Fato sobre o lead só do dossiê abaixo (é a única fonte); cite os ids em fatosUsados. ${REGRA_DOS_CASOS} Caso citado entra em fatosUsados como "caso: <rótulo curto>".`,
        "Colegas da mesma empresa: motivos e aberturas diferentes. Nenhuma frase igual a outra carta deste pacote.",
        'Em "reescrever": corrija os motivos do revisor e mantenha a MESMA estratégia (assim a carta nova substitui a anterior).',
        `Em "linkedin": ${INSTRUCAO_LINKEDIN} O Luigi envia à mão pelo Hoje, depois que o t1 sai.`,
        'Formato de cada item em "cartas": { "contactId", "estrategia": "S4", "motivo", "fatosUsados": [ids], "ideias": [{ "oQue", "paraQuem", "porQueAgora", "caramba", "escolhida": true }, ... 3 ideias, uma escolhida], "assuntosAlternativos": ["pessoal", "curioso", "gatilho"], "toques": [{ "id": "t1", "offsetDays": 0, "assunto", "corpo" }, ... até o t4], "linkedin": "...", "atributos": {...} }.',
        ...linhasDosAjustes(input.regras ?? REGRAS_PADRAO),
        ...exemplosParaPrompt(input.ensinamentos ?? [], ["verbo"]),
        "Depois: pnpm outbound:cartas importar --file <pasta da fila> --dry-run e sem --dry-run.",
      ],
      leads,
      cartas: [],
    }));
}

export interface CartaParaCritica {
  letterId: string;
  segmento: string;
  dossie: ReturnType<typeof dossieParaAgente>;
  motivo: string;
  fatosUsados: string[];
  notaDoRevisor?: number;
  toques: Array<{ id: string; assunto: string; corpo: string }>;
  /** Guia v4: as ideias que o NIX considerou (a escolhida é a que a carta conta). */
  ideias?: Letter["ideias"];
}

export interface PacoteDeCritica {
  lote: string;
  por: string;
  rubrica: typeof RUBRICA_CRITICA;
  instrucoes: string[];
  cartas: CartaParaCritica[];
  /** O crítico preenche; o arquivo volta inteiro em `cartas criticar`. */
  notas: unknown[];
}

export function pacoteDeCritica(estado: EstadoDoLote, input: EntradaDoLote): PacoteDeCritica {
  const porId = new Map(input.contacts.map((c) => [c.id, c]));
  const cartas: CartaParaCritica[] = [];
  for (const lead of estado.leads) {
    if (lead.etapa !== "criticar" || !lead.letter) continue;
    const contact = porId.get(lead.contactId);
    if (!contact) continue;
    const dossie = dossieDoContato(
      contact,
      input.contacts,
      input.companies,
      input.pesquisas,
      input.regras?.mesesNoticia,
    );
    cartas.push({
      letterId: lead.letter.id,
      segmento: lead.segmento,
      dossie: dossieParaAgente(dossie),
      motivo: lead.letter.motivo,
      fatosUsados: lead.letter.fatosUsados,
      ...(lead.letter.notaFinal !== undefined ? { notaDoRevisor: lead.letter.notaFinal } : {}),
      toques: lead.letter.toques.map((t) => ({ id: t.id, assunto: t.assunto, corpo: t.corpo })),
      ...(lead.letter.ideias ? { ideias: lead.letter.ideias } : {}),
    });
  }
  return {
    lote: estado.lote,
    por: "critico",
    rubrica: RUBRICA_CRITICA,
    instrucoes: [
      "Leia cada carta como a pessoa leria, sozinha, sem comparar com as outras. Nota ABSOLUTA de 0 a 10 em cada item da rubrica.",
      `A nota da carta é a média (o código calcula). Abaixo de ${input.regras?.corteCritica ?? NOTA_MINIMA_CRITICA}, reescreva os toques fracos em "reescrita"; a partir de ${input.regras?.corteCritica ?? NOTA_MINIMA_CRITICA}, não reescreva.`,
      'Formato de cada item em "notas": { "letterId", "rubrica": { "gente", "especifico", "fato", "pedido", "apagaria", "corrido", "ideia" }, "apagaria": "o que a faria apagar", "comentario": "...", "reescrita": [{ "id": "t1", "assunto", "corpo" }] }.',
      "Fato fora do dossiê derruba a nota de fato. Você não aprova nada: só dá nota.",
      'Em "corrido": nota baixa para texto telegráfico, sem conectivo, ou t1 que conta o caso antes de dizer quem escreve.',
      `Em "ideia" (guia v4): ${RUBRICA_CRITICA.ideia} Ideia genérica, que serviria para qualquer empresa, tira nota baixa; carta sem ideia nenhuma pode deixar o item de fora. Case citado de forma direta no t1 também derruba "gente".`,
      ...exemplosParaPrompt(input.ensinamentos ?? [], ["mira", "verbo"]),
      `Depois: pnpm outbound:cartas criticar --lote ${estado.lote} --file <este arquivo> --dry-run e sem --dry-run.`,
    ],
    cartas,
    notas: [],
  };
}

/** Marca as reprovadas que foram para a fila de reescrita (contactId -> createdAt da carta). */
export function marcarReescritas(estado: EstadoDoLote): Record<string, string> {
  const marcas: Record<string, string> = { ...estado.meta.reescritas };
  for (const lead of estado.leads) {
    if (lead.etapa === "reescrever" && lead.letter && marcas[lead.contactId] === undefined) {
      marcas[lead.contactId] = lead.letter.createdAt;
    }
  }
  return marcas;
}
