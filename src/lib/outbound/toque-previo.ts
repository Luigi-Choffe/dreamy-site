import { randomUUID } from "node:crypto";
import { getOutboundEnv, sendDateKey } from "./config";
import type { OutboundStore } from "./store";
import { chaveDeEmail } from "./store-common";
import type { Contact, CrmTask, Enrollment, Letter, Reply, SendRecord, Suppression } from "./types";

/**
 * TOQUE NO LINKEDIN DEPOIS DO E1 (regra do Luigi, 2026-10-15; até então era um dia
 * ANTES, pela previsão da Agenda): um pedido de conexão com uma mensagem curta
 * ("te mandei um e-mail..."), só depois de o E1 ter saído de verdade. Se a
 * mensagem chegasse antes do e-mail, a pessoa respondia "não recebi" (caso
 * GYLOG, 14/10). O motor descobre quem já teve o E1 processado pelo provedor
 * (sent/delivered), cria UMA tarefa por contato (idempotente) vencendo hoje, e o
 * Hoje vira uma fila de cliques: abrir perfil → conectar → feito. O resultado
 * fica no contato (`custom.toque_previo`, nome mantido pela compatibilidade do
 * relatório) para medirmos resposta com e sem toque. Sem PII fora do store;
 * nada aqui toca no envio.
 *
 * Desde 2026-12-11 a carta única com mensagem própria (`Letter.linkedin`) ganha
 * UMA tarefa POR CARTA (`candidatosToqueDeCarta`), mesmo para quem já teve o
 * convite de campanha antiga; o Hoje mostra a mensagem dela em vez do texto
 * genérico. Carta sem mensagem segue a regra antiga, por contato.
 */

export const TOQUE_PREVIO_KIND = "toque-previo" as const;
/** Chave em contact.custom: "enviado 2026-09-11" | "sem-perfil 2026-09-11" | "pulado 2026-09-11". */
export const TOQUE_PREVIO_CUSTOM = "toque_previo";
/**
 * Resultado do toque da CARTA (mensagem personalizada, 2026-12-11), no mesmo
 * formato. Chave separada para não apagar o carimbo do convite da campanha antiga.
 */
export const TOQUE_CARTA_CUSTOM = "toque_carta";
export type ToqueResultado = "enviado" | "sem-perfil" | "pulado";
export const TOQUE_RESULTADOS: readonly ToqueResultado[] = ["enviado", "sem-perfil", "pulado"];

/** URL de perfil normalizada (https, host linkedin.com) ou null quando não há perfil utilizável. */
export function linkedinUrl(contact: Pick<Contact, "linkedin">): string | null {
  const raw = contact.linkedin?.trim();
  if (!raw) return null;
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (!/(^|\.)linkedin\.com$/i.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Mensagem do convite no LinkedIn, já com o nome (texto do Luigi, 2026-10-26). O
 * Hoje copia isto para a área de transferência e abre o perfil num clique só.
 * Primeiro nome apenas, com a inicial maiúscula (o Clay às vezes manda tudo em
 * caixa alta). Cabe no limite do LinkedIn (≈175 caracteres + nome).
 */
export function mensagemConvite(contact: Pick<Contact, "nome">): string {
  const bruto = contact.nome.trim().split(/\s+/)[0] ?? "";
  const nome = bruto ? bruto.charAt(0).toLocaleUpperCase("pt-BR") + bruto.slice(1).toLocaleLowerCase("pt-BR") : "";
  const saudacao = nome ? `Olá, ${nome}!` : "Olá!";
  return `${saudacao} Vi seu perfil e te mandei um e-mail sobre uma solução que eu tenho em minha empresa. Achei que valia conectar por aqui também. Prazer, sou o Luigi, da Dreamy.`;
}

export interface CandidatoToque {
  contact: Contact;
  campaignSlug: string;
  /** Dia em que o E1 saiu (YYYY-MM-DD). */
  e1Em: string;
}

/** E1 que o provedor já processou: o e-mail existe na caixa (bounce não gera toque). */
const E1_SAIU: ReadonlySet<SendRecord["status"]> = new Set(["sent", "delivered"]);

/**
 * O primeiro e-mail da sequência: o `e1` das campanhas e, desde a carta única
 * (PRD-PROSPECT §14, melhoria 5), o `t1` de uma carta que saiu pela caixa própria.
 * Um `pending` da caixa nunca conta: pode não ter saído (envio incerto).
 */
export function ehPrimeiroEmail(send: Pick<SendRecord, "stepId" | "canal" | "letterId">): boolean {
  if (send.stepId === "e1") return true;
  return send.stepId === "t1" && send.canal === "mailbox" && Boolean(send.letterId);
}

/**
 * Quem JÁ RECEBEU o E1 ou o t1 da carta (processado pelo provedor ou aceito pelo
 * SMTP da caixa), está ativo, tem perfil no
 * LinkedIn e ainda não teve toque. Um contato conta uma vez, pelo E1 mais antigo.
 */
export function candidatosToquePrevio(input: {
  contacts: Contact[];
  sends: SendRecord[];
  hojeKey: string;
  /** Com as cartas, o t1 de carta COM mensagem do LinkedIn sai daqui: vira toque da carta. */
  letters?: Letter[];
}): CandidatoToque[] {
  const byId = new Map(input.contacts.map((c) => [c.id, c]));
  const comMensagem = new Set((input.letters ?? []).filter(temMensagem).map((l) => l.id));
  const vistos = new Set<string>();
  const out: CandidatoToque[] = [];
  const quando = (s: SendRecord): string => s.sentAt ?? s.scheduledAt ?? "";
  const e1s = input.sends
    .filter((s) => ehPrimeiroEmail(s) && E1_SAIU.has(s.status) && !(s.letterId && comMensagem.has(s.letterId)))
    .sort((a, b) => quando(a).localeCompare(quando(b)));
  for (const send of e1s) {
    const contact = byId.get(send.contactId);
    if (!contact || contact.status !== "active" || vistos.has(contact.id)) continue;
    if ((contact.custom[TOQUE_PREVIO_CUSTOM] ?? "").trim() !== "") continue;
    if (!linkedinUrl(contact)) continue;
    vistos.add(contact.id);
    out.push({ contact, campaignSlug: send.campaignSlug, e1Em: quando(send).slice(0, 10) });
  }
  return out.sort(
    (a, b) =>
      a.e1Em.localeCompare(b.e1Em) ||
      (a.contact.empresa ?? "").localeCompare(b.contact.empresa ?? "") ||
      a.contact.nome.localeCompare(b.contact.nome),
  );
}

/**
 * Tarefas NOVAS (uma por contato que ainda não tem tarefa de toque aberta ou
 * concluída; uma CANCELADA não conta, porque foi cancelada justamente para ser
 * refeita no momento certo).
 */
export function planejarToquesPrevios(input: {
  candidatos: CandidatoToque[];
  tasks: CrmTask[];
  hojeKey: string;
  now?: Date;
}): CrmTask[] {
  const now = input.now ?? new Date();
  const jaTem = new Set(
    input.tasks
      .filter((t) => t.kind === TOQUE_PREVIO_KIND && t.contactId && t.status !== "cancelada")
      .map((t) => t.contactId as string),
  );
  return input.candidatos
    .filter((c) => !jaTem.has(c.contact.id))
    .map((c) => ({
      id: randomUUID(),
      kind: TOQUE_PREVIO_KIND,
      titulo: `Conectar no LinkedIn: ${[c.contact.nome, c.contact.sobrenome].filter(Boolean).join(" ")} · ${c.contact.empresa ?? "sem empresa"}`,
      contactId: c.contact.id,
      dueDate: input.hojeKey,
      status: "aberta" as const,
      origin: "regra" as const,
      createdBy: "sistema",
      createdAt: now.toISOString(),
    }));
}

/* ─── Toque da carta (mensagem personalizada, pedido do Luigi em 2026-12-11) ── */

function temMensagem(letter: Pick<Letter, "linkedin">): boolean {
  return (letter.linkedin ?? "").trim() !== "";
}

export interface CandidatoToqueDeCarta {
  contact: Contact;
  letter: Letter;
  /** Dia em que o t1 saiu (YYYY-MM-DD, no fuso de envio): a tarefa vence nele. */
  t1Em: string;
}

/**
 * Cartas cujo t1 JÁ saiu pela caixa (sent/delivered, nunca pending) e que têm a
 * mensagem do LinkedIn. Diferente do toque antigo, NÃO olha `custom.toque_previo`:
 * quem teve convite da campanha antiga ganha a mensagem da carta mesmo assim
 * (muitos já são conexões). Fica de fora quem está inativo ou suprimido, quem
 * já respondeu (qualquer resposta) e quem não tem perfil utilizável.
 */
export function candidatosToqueDeCarta(input: {
  contacts: Contact[];
  sends: SendRecord[];
  letters: Letter[];
  replies: Reply[];
  suppressions: Suppression[];
  utcOffset: string;
}): CandidatoToqueDeCarta[] {
  const byId = new Map(input.contacts.map((c) => [c.id, c]));
  const cartas = new Map(input.letters.filter(temMensagem).map((l) => [l.id, l]));
  const suprimidos = new Set(input.suppressions.map((s) => chaveDeEmail(s.email)));
  const responderam = new Set(input.replies.map((r) => r.contactId));
  const vistas = new Set<string>();
  const out: CandidatoToqueDeCarta[] = [];
  for (const send of input.sends) {
    if (send.stepId !== "t1" || send.canal !== "mailbox" || !send.letterId || !E1_SAIU.has(send.status)) continue;
    const letter = cartas.get(send.letterId);
    if (!letter || letter.simulada === true || vistas.has(letter.id)) continue;
    const contact = byId.get(send.contactId);
    if (!contact || contact.status !== "active") continue;
    if (suprimidos.has(chaveDeEmail(contact.email)) || responderam.has(contact.id)) continue;
    if (!linkedinUrl(contact)) continue;
    const quando = send.sentAt ?? send.scheduledAt;
    if (!quando) continue;
    vistas.add(letter.id);
    out.push({ contact, letter, t1Em: sendDateKey(new Date(quando), input.utcOffset) });
  }
  return out.sort(
    (a, b) =>
      a.t1Em.localeCompare(b.t1Em) ||
      (a.contact.empresa ?? "").localeCompare(b.contact.empresa ?? "") ||
      a.contact.nome.localeCompare(b.contact.nome),
  );
}

export interface PlanoDeToquesDeCarta {
  novas: CrmTask[];
  /** Tarefas antigas (por contato, sem carta) abertas que passaram a apontar para a carta. */
  adotadas: CrmTask[];
}

/**
 * Uma tarefa por carta (idempotente por `letterId`; cancelada não conta). Se o
 * contato já tem uma tarefa de toque SEM carta criada no dia do t1 ou depois, ela
 * nasceu deste mesmo e-mail (o toque genérico, antes de a mensagem existir):
 * aberta, é adotada (ganha o `letterId` e passa a mostrar a mensagem da carta);
 * concluída, o toque já foi feito e nada nasce. MUTA as tarefas adotadas.
 */
export function planejarToquesDeCarta(input: {
  candidatos: CandidatoToqueDeCarta[];
  tasks: CrmTask[];
  now?: Date;
}): PlanoDeToquesDeCarta {
  const now = input.now ?? new Date();
  const vivas = input.tasks.filter((t) => t.kind === TOQUE_PREVIO_KIND && t.status !== "cancelada");
  const porCarta = new Set(vivas.filter((t) => t.letterId).map((t) => t.letterId as string));
  const novas: CrmTask[] = [];
  const adotadas: CrmTask[] = [];
  for (const c of input.candidatos) {
    if (porCarta.has(c.letter.id)) continue;
    const generica = vivas.find(
      (t) => !t.letterId && t.contactId === c.contact.id && t.createdAt.slice(0, 10) >= c.t1Em,
    );
    if (generica) {
      if (generica.status === "aberta") {
        generica.letterId = c.letter.id;
        generica.titulo = tituloDaCarta(c.contact);
        adotadas.push(generica);
      }
      porCarta.add(c.letter.id);
      continue;
    }
    porCarta.add(c.letter.id);
    novas.push({
      id: randomUUID(),
      kind: TOQUE_PREVIO_KIND,
      titulo: tituloDaCarta(c.contact),
      contactId: c.contact.id,
      letterId: c.letter.id,
      dueDate: c.t1Em,
      status: "aberta" as const,
      origin: "regra" as const,
      createdBy: "sistema",
      createdAt: now.toISOString(),
    });
  }
  return { novas, adotadas };
}

function tituloDaCarta(contact: Contact): string {
  return `Mensagem no LinkedIn: ${[contact.nome, contact.sobrenome].filter(Boolean).join(" ")} · ${contact.empresa ?? "sem empresa"}`;
}

export interface ToqueAberto {
  task: CrmTask;
  contact: Contact;
  /** null = perfil sumiu/inválido desde a criação: a linha oferece "sem perfil". */
  url: string | null;
  campaignSlug?: string;
  /** Toque da carta: a mensagem personalizada (lida da carta agora, então reflete a última gravação). */
  mensagem?: string;
  /** Toque da carta: quando o t1 saiu pela caixa (ISO). Base da janela ideal do LinkedIn (janela-linkedin.ts). */
  emailEm?: string;
}

/** Fila do Hoje: tarefas de toque abertas com o contato e a campanha ativa dele. */
export function toquesAbertos(
  tasks: CrmTask[],
  contacts: Contact[],
  enrollments: Enrollment[],
  letters: Letter[] = [],
  sends: SendRecord[] = [],
): ToqueAberto[] {
  const t1DaCarta = new Map<string, string>();
  for (const s of sends) {
    if (s.letterId && ehPrimeiroEmail(s) && E1_SAIU.has(s.status) && s.sentAt) t1DaCarta.set(s.letterId, s.sentAt);
  }
  const byId = new Map(contacts.map((c) => [c.id, c]));
  const cartas = new Map(letters.map((l) => [l.id, l]));
  const campanhaDo = new Map<string, string>();
  for (const e of enrollments) if (e.status === "active") campanhaDo.set(e.contactId, e.campaignSlug);
  const out: ToqueAberto[] = [];
  for (const task of tasks) {
    if (task.kind !== TOQUE_PREVIO_KIND || task.status !== "aberta" || !task.contactId) continue;
    const contact = byId.get(task.contactId);
    if (!contact) continue;
    const letter = task.letterId ? cartas.get(task.letterId) : undefined;
    const mensagem = letter?.linkedin?.trim();
    out.push({
      task,
      contact,
      url: linkedinUrl(contact),
      campaignSlug: campanhaDo.get(contact.id) ?? (letter ? `carta ${letter.lote}` : undefined),
      ...(mensagem ? { mensagem } : {}),
      ...(task.letterId && t1DaCarta.has(task.letterId) ? { emailEm: t1DaCarta.get(task.letterId) } : {}),
    });
  }
  return out.sort(
    (a, b) =>
      (a.contact.empresa ?? "").localeCompare(b.contact.empresa ?? "") || a.contact.nome.localeCompare(b.contact.nome),
  );
}

/** Progresso do dia para a barra do Hoje: feitos hoje vs. ainda abertos. */
export function progressoToques(
  tasks: CrmTask[],
  hojeKey: string,
  utcOffset = "-03:00",
): { feitos: number; abertos: number } {
  let feitos = 0;
  let abertos = 0;
  for (const t of tasks) {
    if (t.kind !== TOQUE_PREVIO_KIND) continue;
    if (t.status === "aberta" && t.dueDate <= hojeKey) abertos += 1;
    else if (t.status === "concluida") {
      // Feito HOJE é pelo dia em que foi concluído (no fuso local), e não pelo vencimento: o toque vencido
      // ontem e feito hoje sumia da barra. Sem `doneAt` (registro antigo), vale o vencimento.
      const feitoEm =
        t.doneAt && !Number.isNaN(Date.parse(t.doneAt)) ? sendDateKey(new Date(t.doneAt), utcOffset) : t.dueDate;
      if (feitoEm === hojeKey) feitos += 1;
    }
  }
  return { feitos, abertos };
}

/** Conclui a tarefa e carimba o resultado no contato (é o que o relatório lê depois). Muta os objetos. */
export function registrarToque(
  contact: Contact,
  task: CrmTask,
  resultado: ToqueResultado,
  hojeKey: string,
  now: Date,
): void {
  task.status = "concluida";
  task.doneAt = now.toISOString();
  const carimbo = `${resultado} ${hojeKey}`;
  if (task.letterId) {
    // Toque da carta: carimbo próprio; o do convite antigo só nasce se ainda não existia.
    contact.custom[TOQUE_CARTA_CUSTOM] = carimbo;
    if ((contact.custom[TOQUE_PREVIO_CUSTOM] ?? "").trim() === "") contact.custom[TOQUE_PREVIO_CUSTOM] = carimbo;
    return;
  }
  contact.custom[TOQUE_PREVIO_CUSTOM] = carimbo;
}

/**
 * Gera as tarefas no store (idempotente): roda no ciclo (`outbound:auto`, depois do
 * envio e do sync), na CLI (`outbound:crm toques`) e no botão do Hoje. Lê os envios
 * reais e grava só o que for novo.
 */
export async function gerarToquesPreviosNoStore(
  store: OutboundStore,
  now: Date = new Date(),
): Promise<{ criados: number; abertos: number; candidatos: number; deCarta: number }> {
  const env = getOutboundEnv();
  const hojeKey = sendDateKey(now, env.utcOffset);
  const [contacts, sends, tasks, letters, replies, suppressions] = await Promise.all([
    store.contacts(),
    store.sends(),
    store.tasks(),
    store.letters(),
    store.replies(),
    store.suppressions(),
  ]);
  // Primeiro o toque da carta (pode adotar uma tarefa genérica aberta), depois o antigo.
  const daCarta = candidatosToqueDeCarta({ contacts, sends, letters, replies, suppressions, utcOffset: env.utcOffset });
  const planoCarta = planejarToquesDeCarta({ candidatos: daCarta, tasks, now });
  const candidatos = candidatosToquePrevio({ contacts, sends, hojeKey, letters });
  const novas = [
    ...planoCarta.novas,
    ...planejarToquesPrevios({ candidatos, tasks: [...tasks, ...planoCarta.novas], hojeKey, now }),
  ];
  if (novas.length > 0 || planoCarta.adotadas.length > 0) {
    tasks.push(...novas);
    await store.saveTasks(tasks);
  }
  const abertos = tasks.filter((t) => t.kind === TOQUE_PREVIO_KIND && t.status === "aberta").length;
  return {
    criados: novas.length,
    abertos,
    candidatos: candidatos.length + daCarta.length,
    deCarta: planoCarta.novas.length + planoCarta.adotadas.length,
  };
}
