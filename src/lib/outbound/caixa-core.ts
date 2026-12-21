import { addDaysToDateKey, sendDateKey } from "./config";
import { normalizeEmail } from "./store-common";
import type { CaixaCursor, Contact, InboxItem, InboxTipo, SendRecord, Suppression } from "./types";

/**
 * Vigia da caixa (PRD-PROSPECT §6.6, ADR-029): núcleo PURO. Recebe uma mensagem já
 * parseada e o estado do store e devolve UMA classificação técnica, sem IA e sem
 * I/O. Quem lê a caixa é `caixa-imap.ts`; quem grava é `caixa.ts`.
 *
 * A caixa é pessoal. A regra que este arquivo sustenta:
 * 1. `triar` decide só com seis cabeçalhos (`CABECALHOS_DA_TRIAGEM`) se a mensagem
 *    tem relação com um envio nosso. Sem relação: "ignorar", e o corpo nunca é baixado.
 * 2. `classificar` repete o vínculo antes de olhar o texto: mensagem sem vínculo sai
 *    como "ignorar" mesmo que alguém entregue o corpo por engano.
 * 3. Nenhuma função daqui escreve em log.
 *
 * O vigia NUNCA decide se a pessoa tem interesse: isso é do agente TAY em sessão
 * ou do Luigi (campo `classificacao` do documento, que nasce vazio).
 */

const DAY_MS = 86_400_000;
const FUSO_PADRAO = "-03:00";

/** Resposta em conversa nova só é atribuída a quem recebeu carta nesta janela. */
export const JANELA_DE_RESPOSTA_DIAS = 60;

/**
 * Os únicos cabeçalhos pedidos ao servidor na primeira leitura de TODA mensagem.
 * Assunto, destinatários e data ficam de fora: não são necessários para decidir
 * se a mensagem é nossa.
 */
export const CABECALHOS_DA_TRIAGEM = [
  "from",
  "in-reply-to",
  "references",
  "content-type",
  "x-failed-recipients",
  "x-ms-exchange-message-is-ndr",
] as const;

export type Pasta = "entrada" | "spam";

/* ─── Cabeçalhos ───────────────────────────────────────────────────────────── */

/** Nomes em minúsculas, valores desdobrados (uma linha só). */
export type Cabecalhos = Readonly<Record<string, string>>;

/**
 * Lê um bloco de cabeçalhos RFC 5322 (até a primeira linha em branco). Cabeçalho
 * repetido tem os valores unidos por espaço. Não decodifica palavras codificadas:
 * aqui só interessam endereços e identificadores, que são ASCII.
 */
export function parsearCabecalhos(bruto: string): Record<string, string> {
  const out: Record<string, string> = {};
  let atual: string | null = null;
  for (const linha of bruto.replace(/\r\n/g, "\n").split("\n")) {
    if (linha === "") break;
    if (/^[ \t]/.test(linha)) {
      if (atual !== null) out[atual] = `${out[atual]} ${linha.trim()}`.trim();
      continue;
    }
    const sep = linha.indexOf(":");
    if (sep <= 0) {
      atual = null;
      continue;
    }
    atual = linha.slice(0, sep).trim().toLowerCase();
    const valor = linha.slice(sep + 1).trim();
    out[atual] = atual in out ? `${out[atual]} ${valor}`.trim() : valor;
  }
  return out;
}

const ENDERECO_RE = /[^\s<>()",;:]+@[^\s<>()",;:]+\.[^\s<>()",;:]+/;

/** Endereço de um cabeçalho como `From` ("Nome <a@b.com>" ou "a@b.com (Nome)"), em minúsculas. "" se não houver. */
export function enderecoDe(valor: string | undefined): string {
  if (!valor) return "";
  const entreSinais = [...valor.matchAll(/<([^<>]*)>/g)].map((m) => m[1] ?? "").find((v) => ENDERECO_RE.test(v));
  const achado = (entreSinais ?? valor).match(ENDERECO_RE)?.[0] ?? "";
  return normalizeEmail(achado);
}

/** Forma canônica de um `Message-ID` para comparação: com os sinais, sem espaços, minúsculas. */
export function normalizarMessageId(id: string | undefined): string {
  const limpo = (id ?? "")
    .trim()
    .replace(/^<+|>+$/g, "")
    .trim()
    .toLowerCase();
  return limpo === "" ? "" : `<${limpo}>`;
}

/**
 * O `Message-ID` como a pessoa o mandou (com os sinais, sem mexer na caixa das letras), para os cabeçalhos
 * `In-Reply-To` e `References` da NOSSA resposta: o id é sensível a maiúsculas, e a forma normalizada
 * (minúsculas, boa para comparar) fazia a resposta cair fora da conversa dela em alguns programas de e-mail.
 */
export function messageIdComoVeio(id: string | undefined): string {
  const limpo = (id ?? "").match(/<[^<>\s]+>/)?.[0] ?? "";
  return limpo;
}

function idsEm(valor: string | undefined): string[] {
  if (!valor) return [];
  return [...valor.matchAll(/<[^<>\s]+>/g)].map((m) => normalizarMessageId(m[0]));
}

/** `Message-ID` citados, o de `In-Reply-To` na frente e depois os de `References` do mais novo ao mais antigo. */
export function idsCitados(cabecalhos: Cabecalhos): string[] {
  const vistos = new Set<string>();
  const out: string[] = [];
  for (const id of [...idsEm(cabecalhos["in-reply-to"]), ...idsEm(cabecalhos.references).reverse()]) {
    if (id !== "" && !vistos.has(id)) {
      vistos.add(id);
      out.push(id);
    }
  }
  return out;
}

/** Endereços de `X-Failed-Recipients` (o Gmail põe aqui quem não recebeu). */
export function destinatariosComFalha(cabecalhos: Cabecalhos): string[] {
  return (cabecalhos["x-failed-recipients"] ?? "")
    .split(",")
    .map((p) => enderecoDe(p))
    .filter((e) => e !== "");
}

/**
 * Tem cara de relatório de entrega (DSN) só pelos cabeçalhos: `multipart/report`
 * de `delivery-status`, remetente mailer-daemon ou postmaster, `X-Failed-Recipients`
 * ou a marca de NDR do Exchange.
 */
export function ehRelatorioDeEntrega(cabecalhos: Cabecalhos, remetente: string): boolean {
  const tipo = (cabecalhos["content-type"] ?? "").toLowerCase();
  if (tipo.includes("multipart/report") && tipo.includes("delivery-status")) return true;
  if ("x-failed-recipients" in cabecalhos) return true;
  if ("x-ms-exchange-message-is-ndr" in cabecalhos) return true;
  const local = remetente.split("@")[0] ?? "";
  return /^(mailer-daemon|postmaster)$/.test(local) || /^microsoftexchange[0-9a-f]{20,}$/.test(local);
}

/* ─── Estado e índice ──────────────────────────────────────────────────────── */

export interface EstadoDaCaixa {
  /** Todos os envios do store: só os do canal "mailbox" entram no índice. */
  sends: readonly SendRecord[];
  contatos: readonly Contact[];
  supressoes: readonly Suppression[];
  /** Endereço da própria caixa: mensagem dela mesma nunca é resposta. */
  enderecoProprio?: string;
}

export interface IndiceDaCaixa {
  porMessageId: ReadonlyMap<string, SendRecord>;
  contatoPorEmail: ReadonlyMap<string, Contact>;
  contatoPorId: ReadonlyMap<string, Contact>;
  /** Envios do canal "mailbox" que saíram (nem falha nem cancelado), por contato, do mais antigo ao mais novo. */
  enviosPorContato: ReadonlyMap<string, SendRecord[]>;
  suprimidos: ReadonlySet<string>;
  enderecoProprio: string;
  /** Domínio dos `Message-ID` que nós geramos (o da própria caixa). "" quando não se sabe. */
  dominioProprio: string;
  /** Domínios dos endereços de contato: mensagem vinda de um deles pode ser resposta a envio que a memória ainda não conhece. */
  dominiosDeContato: ReadonlySet<string>;
}

function quandoSaiu(send: SendRecord): number {
  const ref = send.sentAt ?? send.scheduledAt;
  return ref ? Date.parse(ref) : NaN;
}

export function indexarEstado(estado: EstadoDaCaixa): IndiceDaCaixa {
  const porMessageId = new Map<string, SendRecord>();
  const enviosPorContato = new Map<string, SendRecord[]>();
  for (const send of estado.sends) {
    if (send.canal !== "mailbox") continue;
    const id = normalizarMessageId(send.messageId);
    // Citação do Message-ID prova que a mensagem existiu, qualquer que seja o status gravado.
    if (id !== "") porMessageId.set(id, send);
    if (send.status === "failed" || send.status === "canceled") continue;
    const lista = enviosPorContato.get(send.contactId);
    if (lista) lista.push(send);
    else enviosPorContato.set(send.contactId, [send]);
  }
  for (const lista of enviosPorContato.values()) lista.sort((a, b) => (quandoSaiu(a) || 0) - (quandoSaiu(b) || 0));
  const proprio = normalizeEmail(estado.enderecoProprio ?? "");
  return {
    porMessageId,
    contatoPorEmail: new Map(estado.contatos.map((c) => [normalizeEmail(c.email), c])),
    contatoPorId: new Map(estado.contatos.map((c) => [c.id, c])),
    enviosPorContato,
    suprimidos: new Set(estado.supressoes.map((s) => normalizeEmail(s.email))),
    enderecoProprio: proprio,
    dominioProprio: dominioDe(proprio),
    dominiosDeContato: new Set(estado.contatos.map((c) => dominioDe(normalizeEmail(c.email))).filter((d) => d !== "")),
  };
}

function dominioDe(email: string): string {
  return email.includes("@") ? email.slice(email.lastIndexOf("@") + 1) : "";
}

/** Último envio pela caixa ao contato dentro da janela, até o momento da mensagem. */
function ultimoEnvioNaJanela(indice: IndiceDaCaixa, contactId: string, quando: Date): SendRecord | undefined {
  const limite = quando.getTime() - JANELA_DE_RESPOSTA_DIAS * DAY_MS;
  const lista = indice.enviosPorContato.get(contactId) ?? [];
  for (let i = lista.length - 1; i >= 0; i--) {
    const send = lista[i] as SendRecord;
    const saiu = quandoSaiu(send);
    if (Number.isNaN(saiu)) continue;
    // Um minuto de folga para relógio de servidor adiantado.
    if (saiu <= quando.getTime() + 60_000 && saiu >= limite) return send;
  }
  return undefined;
}

/* ─── Triagem (só cabeçalhos) ──────────────────────────────────────────────── */

export type Triagem =
  /** Sem relação com envio nosso: o corpo NÃO é baixado, nada é gravado, nada vai para log. */
  | { acao: "ignorar" }
  /** Os cabeçalhos provam relação: pode baixar a mensagem. */
  | { acao: "ler" }
  /**
   * Relatório de entrega de máquina sem vínculo no cabeçalho: baixar SÓ a parte de
   * status e os cabeçalhos do original devolvido, para saber se é de um envio nosso.
   */
  | { acao: "sondar" };

/**
 * Decide com os cabeçalhos de `CABECALHOS_DA_TRIAGEM`. Na pasta de spam só
 * relatório de entrega interessa.
 */
export function triar(cabecalhos: Cabecalhos, indice: IndiceDaCaixa, pasta: Pasta, quando: Date): Triagem {
  const remetente = enderecoDe(cabecalhos.from);
  if (remetente !== "" && remetente === indice.enderecoProprio) return { acao: "ignorar" };
  const relatorio = ehRelatorioDeEntrega(cabecalhos, remetente);
  const citaNosso = idsCitados(cabecalhos).some((id) => indice.porMessageId.has(id));
  if (relatorio) {
    if (citaNosso) return { acao: "ler" };
    const falhou = destinatariosComFalha(cabecalhos).some((email) => {
      const contato = indice.contatoPorEmail.get(email);
      return contato !== undefined && ultimoEnvioNaJanela(indice, contato.id, quando) !== undefined;
    });
    return falhou ? { acao: "ler" } : { acao: "sondar" };
  }
  // No spam, quem RESPONDE a um e-mail nosso (cita o nosso Message-ID) é lido como na entrada: a regra de
  // privacidade (não ler o spam) protege quem nunca falou com a gente, não quem está respondendo. O que só
  // casa pelo remetente continua ignorado.
  if (pasta === "spam") return citaNosso ? { acao: "ler" } : { acao: "ignorar" };
  if (citaNosso) return { acao: "ler" };
  const contato = indice.contatoPorEmail.get(remetente);
  if (contato && ultimoEnvioNaJanela(indice, contato.id, quando)) return { acao: "ler" };
  return { acao: "ignorar" };
}

/**
 * Algum `Message-ID` citado é do nosso domínio mas não está no índice? Sinal de
 * que o estado em memória está velho (envio feito depois da última carga): quem
 * chama recarrega o estado e tria de novo.
 */
export function citaIdProprioDesconhecido(cabecalhos: Cabecalhos, indice: IndiceDaCaixa): boolean {
  if (indice.dominioProprio === "") return false;
  const sufixo = `@${indice.dominioProprio}>`;
  return idsCitados(cabecalhos).some((id) => id.endsWith(sufixo) && !indice.porMessageId.has(id));
}

/**
 * Uma mensagem que a triagem mandou ignorar pede nova carga do estado antes de o
 * cursor passar por ela? Sim quando o estado em memória pode estar velho para ela:
 * chegou depois da última carga (`chegouDepoisDaBase`, com folga de relógio),
 * cita um `Message-ID` nosso desconhecido, é relatório de entrega, ou vem do
 * domínio de um contato conhecido. Só olha cabeçalhos da triagem; nada é baixado.
 */
export function pedeRecarga(
  cabecalhos: Cabecalhos,
  indice: IndiceDaCaixa,
  pasta: Pasta,
  chegouDepoisDaBase: boolean,
): boolean {
  const remetente = enderecoDe(cabecalhos.from);
  // Mensagem da própria caixa é ignorada com qualquer estado.
  if (remetente !== "" && remetente === indice.enderecoProprio) return false;
  const relatorio = ehRelatorioDeEntrega(cabecalhos, remetente);
  // No spam só relatório de entrega interessa: o resto é ignorado com qualquer estado.
  if (pasta === "spam" && !relatorio) return false;
  if (chegouDepoisDaBase || relatorio) return true;
  if (citaIdProprioDesconhecido(cabecalhos, indice)) return true;
  const dominio = dominioDe(remetente);
  return dominio !== "" && indice.dominiosDeContato.has(dominio);
}

/* ─── Relatório de entrega (campos de máquina) ─────────────────────────────── */

export interface RelatorioDeEntrega {
  /** Código de status estendido ("5.1.1"). */
  status?: string;
  /** "failed", "delayed"... */
  acao?: string;
  /** Endereço que não recebeu. Usado só para achar o envio; nunca é gravado. */
  destinatario?: string;
  /** `Message-ID` da mensagem original devolvida. */
  messageIdOriginal?: string;
}

function decodificarParte(corpo: string, codificacao: string | undefined): string {
  const tipo = (codificacao ?? "").trim().toLowerCase();
  if (tipo === "base64") return Buffer.from(corpo.replace(/\s+/g, ""), "base64").toString("utf8");
  if (tipo === "quoted-printable") {
    const bytes = corpo
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    return Buffer.from(bytes, "latin1").toString("utf8");
  }
  return corpo;
}

/**
 * Lê os campos de máquina de um relatório: a parte `message/delivery-status` e os
 * cabeçalhos do original (`message/rfc822` ou `text/rfc822-headers`). O texto
 * para gente do relatório não entra aqui.
 */
export function lerRelatorio(partes: { status?: string; original?: string }): RelatorioDeEntrega | undefined {
  const out: RelatorioDeEntrega = {};
  if (partes.status) {
    const texto = partes.status.replace(/\r\n/g, "\n");
    const campo = (nome: string) => texto.match(new RegExp(`^${nome}:[ \\t]*(.+)$`, "im"))?.[1]?.trim();
    const status = campo("Status")?.match(/\b[245]\.\d{1,3}\.\d{1,3}\b/)?.[0];
    if (status) out.status = status;
    const acao = campo("Action")
      ?.toLowerCase()
      .match(/^[a-z]+/)?.[0];
    if (acao) out.acao = acao;
    const destinatario = enderecoDe(campo("Final-Recipient") ?? campo("Original-Recipient"));
    if (destinatario !== "") out.destinatario = destinatario;
    const original = normalizarMessageId(idsEm(campo("X-Original-Message-ID"))[0]);
    if (original !== "") out.messageIdOriginal = original;
  }
  if (partes.original) {
    const id = normalizarMessageId(idsEm(parsearCabecalhos(partes.original.replace(/^\s+/, ""))["message-id"])[0]);
    if (id !== "") out.messageIdOriginal = id;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Extrai o relatório de uma mensagem inteira já baixada (`multipart/report`):
 * separa as partes de primeiro nível e lê só as de máquina.
 */
export function relatorioDoFonte(fonte: string): RelatorioDeEntrega | undefined {
  const texto = fonte.replace(/\r\n/g, "\n");
  const fim = texto.indexOf("\n\n");
  if (fim < 0) return undefined;
  const cabecalhos = parsearCabecalhos(texto.slice(0, fim));
  const tipo = cabecalhos["content-type"] ?? "";
  if (!/multipart\/report/i.test(tipo)) return undefined;
  const limite = tipo.match(/boundary\s*=\s*(?:"([^"]+)"|([^\s;]+))/i);
  const marca = limite?.[1] ?? limite?.[2];
  if (!marca) return undefined;
  const partes: { status?: string; original?: string } = {};
  // O limite só vale quando a linha termina nele (ou em "--", o fecho): um limite não pode casar com o prefixo de outro.
  const separador = new RegExp(`\\n--${marca.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=--|[ \\t]*\\n|[ \\t]*$)`);
  for (const bloco of `\n${texto.slice(fim + 2)}`.split(separador).slice(1)) {
    if (bloco.startsWith("--")) break;
    const parte = bloco.replace(/^[ \t]*\n/, "");
    const corte = parte.startsWith("\n") ? 0 : parte.indexOf("\n\n");
    if (corte < 0) continue;
    const cab = parsearCabecalhos(parte.slice(0, corte));
    const tipoDaParte = (cab["content-type"] ?? "").toLowerCase();
    const corpo = decodificarParte(parte.slice(corte + 2), cab["content-transfer-encoding"]);
    if (tipoDaParte.startsWith("message/delivery-status")) partes.status ??= corpo;
    else if (tipoDaParte.startsWith("message/rfc822") || tipoDaParte.startsWith("text/rfc822-headers")) {
      partes.original ??= corpo;
    }
  }
  return lerRelatorio(partes);
}

/** Nó da estrutura MIME como o servidor IMAP devolve (BODYSTRUCTURE). */
export interface EstruturaMime {
  part?: string;
  type: string;
  encoding?: string;
  childNodes?: EstruturaMime[];
}

export interface PartesDoRelatorio {
  /** Parte `message/delivery-status`. */
  status?: { parte: string; codificacao?: string };
  /** Cabeçalhos do original: "<n>.HEADER" de `message/rfc822`, ou a parte `text/rfc822-headers` inteira. */
  original?: { parte: string; codificacao?: string };
}

/**
 * Quais partes pedir ao servidor para sondar um relatório de entrega: só as de
 * máquina, filhas diretas de um `multipart/report`. Estrutura fora desse padrão
 * devolve vazio, e a mensagem fica como "ignorar" (não se baixa o corpo às cegas).
 */
export function partesDoRelatorio(estrutura: EstruturaMime | undefined): PartesDoRelatorio {
  const out: PartesDoRelatorio = {};
  if (!estrutura || !/^multipart\/report$/i.test(estrutura.type)) return out;
  for (const filho of estrutura.childNodes ?? []) {
    if (!filho.part) continue;
    const tipo = filho.type.toLowerCase();
    if (tipo === "message/delivery-status") out.status ??= { parte: filho.part, codificacao: filho.encoding };
    else if (tipo === "message/rfc822") out.original ??= { parte: `${filho.part}.HEADER` };
    else if (tipo === "text/rfc822-headers") out.original ??= { parte: filho.part, codificacao: filho.encoding };
  }
  return out;
}

/** Decodifica o conteúdo cru de uma parte pedida ao servidor. */
export function decodificarParteMime(conteudo: string, codificacao: string | undefined): string {
  return decodificarParte(conteudo, codificacao);
}

/* ─── Texto escrito pela pessoa ────────────────────────────────────────────── */

const MARCA_ORIGINAL = /^-{2,}\s*(mensagem original|original message|mensagem encaminhada|forwarded message)\s*-{2,}$/i;
const CABECALHO_OUTLOOK = /^(de|from):\s+\S/i;
const SEGUNDA_LINHA_OUTLOOK = /^(enviad[ao]( em)?|sent|data|date|para|to):\s/i;
const CITACAO_COM_DATA = /^(em|on)\b.{4,400}\b(escreveu|wrote):$/i;
const RODAPE_DE_CELULAR =
  /^(enviado d[oe] meu |sent from my |obter o outlook para |get outlook for |enviado pelo meu |enviado do yahoo|sent from yahoo)/i;

function inicioDaCitacao(linhas: string[]): { indice: number; exigeSoCitacao: boolean } | null {
  for (let i = 0; i < linhas.length; i++) {
    const linha = (linhas[i] as string).trim();
    if (linha === "") continue;
    if (MARCA_ORIGINAL.test(linha)) return { indice: i, exigeSoCitacao: false };
    if (/^_{10,}$/.test(linha)) {
      const adiante = linhas.slice(i + 1, i + 4).map((l) => l.trim());
      if (adiante.some((l) => CABECALHO_OUTLOOK.test(l))) return { indice: i, exigeSoCitacao: false };
    }
    if (CABECALHO_OUTLOOK.test(linha)) {
      const adiante = linhas.slice(i + 1, i + 5).map((l) => l.trim());
      if (adiante.some((l) => SEGUNDA_LINHA_OUTLOOK.test(l))) return { indice: i, exigeSoCitacao: false };
    }
    // "Em <data>, Fulano <endereço> escreveu:" que o cliente quebra em até três linhas.
    if (/^(em|on)\s/i.test(linha) && !linha.startsWith(">")) {
      for (let n = 1; n <= 3 && i + n <= linhas.length; n++) {
        const junto = linhas
          .slice(i, i + n)
          .map((l) => l.trim())
          .join(" ");
        if (CITACAO_COM_DATA.test(junto) && /\d/.test(junto)) return { indice: i, exigeSoCitacao: true };
        if ((linhas[i + n] ?? "").trim() === "") break;
      }
    }
    if (linha.startsWith(">")) {
      const resto = linhas.slice(i).filter((l) => l.trim() !== "");
      if (resto.every((l) => l.trim().startsWith(">"))) return { indice: i, exigeSoCitacao: false };
    }
  }
  return null;
}

/**
 * Só o que a pessoa escreveu: corta a citação do nosso e-mail e a assinatura
 * quando dá para reconhecer com segurança. Na dúvida (resposta intercalada na
 * citação, corte que deixaria o texto vazio) devolve o texto inteiro.
 */
export function textoEscrito(texto: string): { texto: string; cortou: boolean } {
  const inteiro = texto.replace(/\r\n/g, "\n").trim();
  let linhas = inteiro.split("\n").map((l) => l.replace(/\s+$/, ""));
  let cortou = false;

  const citacao = inicioDaCitacao(linhas);
  if (citacao) {
    let seguro = true;
    if (citacao.exigeSoCitacao) {
      // Depois do "escreveu:" só pode haver citação. Linha solta = resposta intercalada: não corta.
      let fimDoCabecalho = citacao.indice;
      while (fimDoCabecalho < linhas.length && !/(escreveu|wrote):$/i.test((linhas[fimDoCabecalho] as string).trim())) {
        fimDoCabecalho++;
      }
      seguro = linhas.slice(fimDoCabecalho + 1).every((l) => l.trim() === "" || l.trim().startsWith(">"));
    }
    if (seguro) {
      linhas = linhas.slice(0, citacao.indice);
      cortou = true;
    }
  }

  const assinatura = linhas.findIndex((l) => l === "--" || l === "-- " || RODAPE_DE_CELULAR.test(l.trim()));
  if (assinatura > 0 && linhas.slice(0, assinatura).some((l) => l.trim() !== "")) {
    linhas = linhas.slice(0, assinatura);
    cortou = true;
  }

  const escrito = linhas.join("\n").trim();
  if (escrito === "") return { texto: inteiro, cortou: false };
  return { texto: escrito, cortou };
}

/* ─── Dado de contato no texto guardado ────────────────────────────────────── */

const EMAIL_NO_TEXTO = /(?:mailto:)?[^\s<>()\[\]",;:]+@[^\s<>()\[\]",;:]+\.[^\s<>()\[\]",;:]+/gi;
/**
 * Telefone: "+55 11 98765-4321", "(11) 3456-7890", "11987654321", "555-123-4567".
 * Datas (2026-12-08, 05/01/2027), valores (10.000.000) e anos (2025-2026) não casam.
 */
const TELEFONE_NO_TEXTO =
  /(?<![\w+])(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,3}\)[\s.-]?|\d{2,3}[\s.-]?)?(?:\d{4,5}[\s.-]?\d{4}|\d{3}[\s.-]\d{4})(?!\w)/g;

function pareceTelefone(trecho: string): boolean {
  const digitos = trecho.replace(/\D/g, "").length;
  if (digitos >= 10 && digitos <= 15) return true;
  // Sem DDD: só o formato de celular (9xxxx-xxxx) ou com marca de telefone ("+", parênteses).
  if (digitos >= 8 && digitos <= 9) return /^[+(]/.test(trecho) || /^9\d{4}[\s.-]?\d{4}$/.test(trecho);
  return false;
}

/**
 * Mascara endereço de e-mail e telefone antes de guardar texto de mensagem
 * (citação do nosso e-mail com o endereço de quem escreveu, assinatura com
 * telefone). O documento da `inbox` nunca guarda e-mail de ninguém (ADR-029).
 */
export function mascararContato(texto: string): string {
  return texto
    .replace(EMAIL_NO_TEXTO, "[e-mail]")
    .replace(TELEFONE_NO_TEXTO, (trecho) => (pareceTelefone(trecho) ? "[telefone]" : trecho));
}

/* ─── Descadastro ──────────────────────────────────────────────────────────── */

/** Minúsculas, sem acento, espaços colapsados. */
function normalizarTexto(texto: string): string {
  return texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[“”"]/g, "").replace(/\s+/g, " ").trim();
}

/** Mensagem inteira que é só a palavra de ordem ("remover", "pare", "unsubscribe"). */
const SO_A_ORDEM =
  /^(por favor[, ]*|favor[, ]*|please[, ]*)?(remover|remova|remove|pare|parem|parar|stop|sair|descadastrar|descadastre|unsubscribe|cancelar|cancele)( por favor| please| obrigad[oa])?[ .!]*$/;

/** Pedido explícito para parar de receber. Lista conservadora, em português e inglês. */
const PEDIDO_EXPLICITO: readonly RegExp[] = [
  /\bnao me (escreva|escrevam|escrever|envie|enviem|enviar|mande|mandem|mandar|contate|contatem|contatar|contacte|contactem|contactar|procure|procurem|procurar)\b/,
  /\bnao (quero|desejo|gostaria de|queremos|desejamos) (mais )?(receber|ser contatad\w+)/,
  /\b(remov|retir|exclu|tir|apag|delet)\w* (o |os )?(meu|meus|nosso|nossos) (e-?mails?|contatos?|nome|endereco|cadastro|dados)\b/,
  /\b(me |nos )?(remov|retir|exclu|tir)\w*( me| nos)? (da|de|do|dessa|desta|de sua|da sua|da tua) (lista|base|mailing|cadastro|listagem)\b/,
  /\b(me |nos )?descadastr\w*/,
  /\bsair (da|de|do|dessa|desta) (sua )?(lista|base|mailing)\b/,
  /\bparem? de (me |nos )?(enviar|mandar|escrever|contatar|contactar|encaminhar)\b/,
  /\bfavor nao (me |nos )?(contatar|contactar|enviar|escrever|mandar|entrar em contato|encaminhar)\b/,
  /\bnao (entre|entrem|entrar) (mais )?em contato\b/,
  /\bnao (me |nos )?(contate|contatem|contacte|contactem|contatar|contactar)\b/,
  /\bunsubscribe\b/,
  /\bremove me\b/,
  /\btake me off\b/,
  /\bopt[- ]?out\b/,
  /\bstop (emailing|e-mailing|contacting|sending|writing|messaging)\b/,
  /\b(do not|don'?t) (contact|e-?mail|write|message) (me|us)\b/,
];

/** Sinal fraco: sozinho não basta para suprimir, mas pede olho humano. */
const SINAL_FRACO: readonly RegExp[] = [
  /\bsem interesse\b/,
  /\bnao (tenho|temos|ha|possuo|possuimos) (nenhum )?interesse\b/,
  /\bnao (me |nos )?interessa\b/,
  /\bnot interested\b/,
  /\bno interest\b/,
  /\bremov\w*\b/,
  /\bparem?\b/,
  /\bstop\b/,
  /\bspam\b/,
  /\blgpd\b/,
];

/** Sinal de que a mensagem não é só um pedido para parar: pergunta, ressalva ou convite a continuar. */
const CONTRA_SINAL: readonly RegExp[] = [
  /\?/,
  /\bnao (sei|precisa|e o caso|e necessario|quero que)\b/,
  /\b(reuniao|conversar|agendar|agenda|proposta|orcamento|me liga|me ligue|ligar|whatsapp|demonstracao|apresentacao|quanto custa|preco)\b/,
  /\b(fale|falar|procure|procurar|converse|conversar) com\b/,
];

const DESCADASTRO_MAX_PALAVRAS = 40;

export interface LeituraDeDescadastro {
  /** Pedido claro e curto: suprime na hora. */
  descadastro: boolean;
  /** Dúvida entre descadastro e resposta comum: fica como resposta e alguém revisa. */
  revisar: boolean;
}

/**
 * O ASSUNTO inteiro é o pedido para sair ("descadastro", "unsubscribe", "remover", "sair da lista"),
 * descontados os prefixos de resposta. É como chega o pedido feito pelo botão do programa de e-mail
 * (`List-Unsubscribe` por mailto): corpo vazio e o assunto que o nosso cabeçalho propõe.
 */
const ASSUNTO_DE_DESCADASTRO =
  /^(por favor[, ]*|favor[, ]*|please[, ]*)?(unsubscribe|descadastr\w*|remover|remova|remove|me remova( da lista)?|(quero )?sair da lista|cancelar (a )?inscricao|opt[- ]?out)[ .!]*$/;

function assuntoPedeDescadastro(assunto: string | undefined): boolean {
  let t = normalizarTexto(assunto ?? "");
  const prefixo = /^(re|res|resp|enc|fw|fwd)\s*:\s*/;
  while (prefixo.test(t)) t = t.replace(prefixo, "");
  return ASSUNTO_DE_DESCADASTRO.test(t);
}

/**
 * Lê SÓ o texto escrito pela pessoa (sem a citação) e, quando dado, o assunto: pedido de descadastro no
 * assunto vale mesmo com o corpo vazio. Com texto no corpo que puxa para o outro lado (pergunta,
 * ressalva), o assunto sozinho não suprime: alguém revisa.
 */
export function lerDescadastro(textoDaPessoa: string, assunto?: string): LeituraDeDescadastro {
  const t = normalizarTexto(textoDaPessoa);
  if (assuntoPedeDescadastro(assunto)) {
    const contra = t !== "" && CONTRA_SINAL.some((re) => re.test(t));
    return contra ? { descadastro: false, revisar: true } : { descadastro: true, revisar: false };
  }
  if (t === "") return { descadastro: false, revisar: false };
  if (SO_A_ORDEM.test(t)) return { descadastro: true, revisar: false };
  const explicito = PEDIDO_EXPLICITO.some((re) => re.test(t));
  const fraco = SINAL_FRACO.some((re) => re.test(t));
  if (!explicito) return { descadastro: false, revisar: fraco };
  const curta = t.split(" ").length <= DESCADASTRO_MAX_PALAVRAS;
  const contra = CONTRA_SINAL.some((re) => re.test(t));
  if (curta && !contra) return { descadastro: true, revisar: false };
  return { descadastro: false, revisar: true };
}

/* ─── Resposta automática ──────────────────────────────────────────────────── */

const ASSUNTO_AUTOMATICO =
  /^\s*(resposta autom[aá]tica|automatic reply|auto[- ]?reply|autoreply|auto[- ]?response|out of (the )?office|fora do escrit[oó]rio|aus[eê]ncia|ausente|estou de f[eé]rias|f[eé]rias|em f[eé]rias|on vacation|on leave|licen[cç]a|oof)\b/i;

/** Cabeçalhos de resposta automática lidos na mensagem já baixada. */
export const CABECALHOS_DE_AUTOMATICA = [
  "auto-submitted",
  "x-autoreply",
  "x-autorespond",
  "x-autoresponder",
  "precedence",
] as const;

/**
 * Resposta automática: `Auto-Submitted` diferente de "no", `X-Autoreply`,
 * `X-Autorespond`, `Precedence: auto_reply` ou assunto que COMEÇA com o aviso
 * típico (um "Re: férias..." de gente não casa).
 */
export function ehRespostaAutomatica(cabecalhos: Cabecalhos, assunto: string | undefined): boolean {
  const auto = (cabecalhos["auto-submitted"] ?? "").trim().toLowerCase();
  if (auto !== "" && auto !== "no") return true;
  if ("x-autoreply" in cabecalhos || "x-autorespond" in cabecalhos || "x-autoresponder" in cabecalhos) return true;
  if (/^auto[_-]reply$/i.test((cabecalhos.precedence ?? "").trim())) return true;
  return ASSUNTO_AUTOMATICO.test(assunto ?? "");
}

const MESES: Record<string, number> = {
  janeiro: 1,
  fevereiro: 2,
  marco: 3,
  abril: 4,
  maio: 5,
  junho: 6,
  julho: 7,
  agosto: 8,
  setembro: 9,
  outubro: 10,
  novembro: 11,
  dezembro: 12,
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
  jan: 1,
  fev: 2,
  feb: 2,
  mar: 3,
  abr: 4,
  apr: 4,
  mai: 5,
  jun: 6,
  jul: 7,
  ago: 8,
  aug: 8,
  set: 9,
  sep: 9,
  sept: 9,
  out: 10,
  oct: 10,
  nov: 11,
  dez: 12,
  dec: 12,
};

const NOMES_DE_MES = Object.keys(MESES)
  .sort((a, b) => b.length - a.length)
  .join("|");

/** "volta em": a data é o dia da volta. "até": a data é o último dia fora, a volta é no dia seguinte. */
const GATILHO_VOLTA =
  "(?:retorn\\w+|volt\\w+|de volta|regress\\w+|back|return\\w*)(?:\\s+(?:ao trabalho|ao escritorio|as atividades|to the office|to work|in the office))?";
const GATILHO_ATE = "(?:ate|until|till|through|thru)";
const ENTRE = "(?:\\s+(?:no|em|on|o|the|dia|day|de|of|,))*\\s+";
const DATA = `(?:(\\d{4})-(\\d{2})-(\\d{2})|(\\d{1,2})[/.](\\d{1,2})(?:[/.](\\d{2,4}))?|(\\d{1,2})(?:st|nd|rd|th|o)?(?:\\s+de|\\s+of)?\\s+(${NOMES_DE_MES})\\b\\.?(?:(?:\\s+de|,)?\\s+(\\d{4}))?|(${NOMES_DE_MES})\\b\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?)`;

function montarData(
  dia: number,
  mes: number,
  ano: number | undefined,
  recebidaEm: Date,
  utcOffset: string,
): string | undefined {
  if (!(mes >= 1 && mes <= 12 && dia >= 1 && dia <= 31)) return undefined;
  const hoje = sendDateKey(recebidaEm, utcOffset);
  const fmt = (a: number) =>
    `${String(a).padStart(4, "0")}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
  let chave: string;
  if (ano !== undefined) chave = fmt(ano < 100 ? 2000 + ano : ano);
  else {
    // Sem ano: a próxima ocorrência a partir da data em que a mensagem chegou.
    const anoAtual = Number(hoje.slice(0, 4));
    chave = fmt(anoAtual) >= hoje ? fmt(anoAtual) : fmt(anoAtual + 1);
  }
  // Data que não existe (31/02) não vira data.
  return new Date(`${chave}T00:00:00Z`).toISOString().slice(0, 10) === chave ? chave : undefined;
}

/**
 * Data de volta (YYYY-MM-DD) quando a resposta automática diz. Só vale data
 * precedida de "retorno", "volto", "back", "até", "until" e parecidos; data
 * solta no texto não é lida como volta.
 */
export function dataDeVolta(texto: string, recebidaEm: Date, utcOffset: string = FUSO_PADRAO): string | undefined {
  const t = normalizarTexto(texto);
  const tentar = (gatilho: string, somaDias: number): string | undefined => {
    const m = t.match(new RegExp(`\\b${gatilho}${ENTRE}${DATA}`));
    if (!m) return undefined;
    let data: string | undefined;
    if (m[1]) data = montarData(Number(m[3]), Number(m[2]), Number(m[1]), recebidaEm, utcOffset);
    else if (m[4])
      data = montarData(Number(m[4]), Number(m[5]), m[6] ? Number(m[6]) : undefined, recebidaEm, utcOffset);
    else if (m[7]) {
      data = montarData(
        Number(m[7]),
        MESES[m[8] as string] ?? 0,
        m[9] ? Number(m[9]) : undefined,
        recebidaEm,
        utcOffset,
      );
    } else if (m[10]) {
      data = montarData(Number(m[11]), MESES[m[10]] ?? 0, m[12] ? Number(m[12]) : undefined, recebidaEm, utcOffset);
    }
    return data ? addDaysToDateKey(data, somaDias) : undefined;
  };
  return tentar(GATILHO_VOLTA, 0) ?? tentar(GATILHO_ATE, 1);
}

/* ─── Classificação ────────────────────────────────────────────────────────── */

export interface MensagemDaCaixa {
  /** Cabeçalhos de primeiro nível (nomes em minúsculas). */
  cabecalhos: Cabecalhos;
  /** Endereço de quem mandou, em minúsculas. */
  remetente: string;
  /** Data de chegada na caixa, ISO. */
  recebidaEm: string;
  assunto?: string;
  texto?: string;
  /** Campos de máquina do relatório de entrega, quando a mensagem é um. */
  relatorio?: RelatorioDeEntrega;
}

interface Vinculo {
  sendId: string;
  contactId: string;
  letterId?: string;
}

export type Classificacao =
  | { tipo: "ignorar" }
  | (Vinculo & {
      tipo: "resposta";
      /** Só o que a pessoa escreveu. */
      texto: string;
      revisar: boolean;
      /** Não citou mensagem nossa: foi atribuída pelo remetente. */
      conversaNova: boolean;
    })
  | (Vinculo & { tipo: "descadastro"; texto: string; revisar: false; conversaNova: boolean })
  | (Vinculo & { tipo: "ausencia"; texto: string; revisar: false; voltaEm?: string })
  | (Vinculo & {
      tipo: "bounce";
      /** 5.x.x: suprime e pára a sequência. */
      definitivo: boolean;
      status?: string;
      /** Relatório sem código legível: não suprime sozinho, alguém confere. */
      revisar: boolean;
    });

export type TipoDeClassificacao = Classificacao["tipo"];

const IGNORAR: Classificacao = { tipo: "ignorar" };

function vinculoDe(send: SendRecord): Vinculo {
  return { sendId: send.id, contactId: send.contactId, ...(send.letterId ? { letterId: send.letterId } : {}) };
}

/**
 * UMA classificação técnica por mensagem. Sem vínculo com envio nosso, devolve
 * "ignorar" antes de olhar assunto ou texto.
 */
export function classificar(
  mensagem: MensagemDaCaixa,
  indice: IndiceDaCaixa,
  opts: { pasta?: Pasta; utcOffset?: string } = {},
): Classificacao {
  const remetente = normalizeEmail(mensagem.remetente);
  if (remetente !== "" && remetente === indice.enderecoProprio) return IGNORAR;
  const quando = new Date(mensagem.recebidaEm);
  const relatorio = mensagem.relatorio !== undefined || ehRelatorioDeEntrega(mensagem.cabecalhos, remetente);

  const citado = idsCitados(mensagem.cabecalhos)
    .map((id) => indice.porMessageId.get(id))
    .find((s) => s !== undefined);

  if (relatorio) {
    let send = citado;
    if (!send && mensagem.relatorio?.messageIdOriginal) {
      send = indice.porMessageId.get(normalizarMessageId(mensagem.relatorio.messageIdOriginal));
    }
    if (!send) {
      const enderecos = [...destinatariosComFalha(mensagem.cabecalhos), mensagem.relatorio?.destinatario ?? ""];
      for (const email of enderecos) {
        const contato = indice.contatoPorEmail.get(normalizeEmail(email));
        send = contato ? ultimoEnvioNaJanela(indice, contato.id, quando) : undefined;
        if (send) break;
      }
    }
    if (!send) return IGNORAR;
    const status =
      mensagem.relatorio?.status ?? (mensagem.texto ?? "").match(/\b[45]\.\d{1,3}\.\d{1,3}\b/)?.[0] ?? undefined;
    const acao = mensagem.relatorio?.acao;
    const definitivo = status ? status.startsWith("5") : acao === "failed";
    const temporario = status ? status.startsWith("4") : acao === "delayed";
    return {
      tipo: "bounce",
      ...vinculoDe(send),
      definitivo,
      ...(status ? { status } : {}),
      revisar: !definitivo && !temporario,
    };
  }

  // Na pasta de spam só é lido o relatório de entrega e a resposta que cita um e-mail NOSSO (o filtro do
  // provedor errou: é uma resposta de verdade, e ignorá-la deixava o próximo toque sair para quem respondeu).
  if (opts.pasta === "spam" && citado === undefined) return IGNORAR;

  let send = citado;
  const conversaNova = send === undefined;
  if (!send) {
    const contato = indice.contatoPorEmail.get(remetente);
    send = contato ? ultimoEnvioNaJanela(indice, contato.id, quando) : undefined;
  }
  if (!send) return IGNORAR;
  const vinculo = vinculoDe(send);
  const bruto = (mensagem.texto ?? "").replace(/\r\n/g, "\n").trim();

  if (ehRespostaAutomatica(mensagem.cabecalhos, mensagem.assunto)) {
    const voltaEm = dataDeVolta(`${mensagem.assunto ?? ""}\n${bruto}`, quando, opts.utcOffset ?? FUSO_PADRAO);
    return { tipo: "ausencia", ...vinculo, texto: bruto, revisar: false, ...(voltaEm ? { voltaEm } : {}) };
  }

  const escrito = textoEscrito(bruto).texto;
  const leitura = lerDescadastro(escrito, mensagem.assunto);
  if (leitura.descadastro) return { tipo: "descadastro", ...vinculo, texto: escrito, revisar: false, conversaNova };
  return { tipo: "resposta", ...vinculo, texto: escrito, revisar: leitura.revisar, conversaNova };
}

/**
 * O vínculo que os cabeçalhos da triagem provam, SEM o corpo: para a mensagem que o vigia não conseguiu
 * ler. Cita um e-mail nosso, ou (fora do spam) vem de quem recebeu carta na janela. Sem vínculo, undefined.
 */
export function vinculoPelosCabecalhos(
  cabecalhos: Cabecalhos,
  indice: IndiceDaCaixa,
  pasta: Pasta,
  quando: Date,
): (Vinculo & { conversaNova: boolean }) | undefined {
  const remetente = enderecoDe(cabecalhos.from);
  if (remetente !== "" && remetente === indice.enderecoProprio) return undefined;
  const citado = idsCitados(cabecalhos)
    .map((id) => indice.porMessageId.get(id))
    .find((s) => s !== undefined);
  if (citado) return { ...vinculoDe(citado), conversaNova: false };
  if (pasta === "spam") return undefined;
  const contato = indice.contatoPorEmail.get(remetente);
  const send = contato ? ultimoEnvioNaJanela(indice, contato.id, quando) : undefined;
  return send ? { ...vinculoDe(send), conversaNova: true } : undefined;
}

/** O que fica no lugar do texto quando a mensagem não pôde ser lida (o conteúdo nunca foi baixado). */
export const TEXTO_DE_MENSAGEM_ILEGIVEL =
  "O vigia não conseguiu ler esta mensagem. Abra a caixa de e-mail, veja o que a pessoa escreveu e classifique aqui. Enquanto isso, nenhum toque novo sai para este contato.";

/* ─── Sequência parada (consulta do módulo de envio) ───────────────────────── */

export type MotivoDaParada = "resposta" | "descadastro" | "bounce" | "bounce-a-revisar";

function paraASequencia(item: InboxItem): MotivoDaParada | null {
  if (item.tipo === "resposta") return "resposta";
  if (item.tipo === "descadastro") return "descadastro";
  if (item.tipo === "bounce") {
    if (item.bounce?.definitivo) return "bounce";
    // Relatório de entrega que ninguém conseguiu ler: não manda o próximo toque até alguém conferir.
    if (item.revisar) return "bounce-a-revisar";
  }
  // "ausencia" e bounce temporário não param nada.
  return null;
}

/** Por que a sequência desta carta parou, ou null se ela continua. */
export function motivoDaParada(letterId: string, estado: { inbox: readonly InboxItem[] }): MotivoDaParada | null {
  for (const item of estado.inbox) {
    if (item.letterId !== letterId) continue;
    const motivo = paraASequencia(item);
    if (motivo) return motivo;
  }
  return null;
}

/**
 * O módulo de envio consulta ANTES de cada toque seguinte (t2 a t4): true = nenhum toque a mais
 * desta carta (resposta de gente, descadastro, bounce definitivo ou bounce a
 * revisar). Resposta automática de ausência e bounce temporário não param.
 */
export function sequenciaParada(letterId: string, estado: { inbox: readonly InboxItem[] }): boolean {
  return motivoDaParada(letterId, estado) !== null;
}

/** O mesmo, por contato (cobre resposta em conversa nova e mais de uma carta para a pessoa). */
export function contatoParado(contactId: string, estado: { inbox: readonly InboxItem[] }): boolean {
  return estado.inbox.some((item) => item.contactId === contactId && paraASequencia(item) !== null);
}

/* ─── Resumo para a Central ────────────────────────────────────────────────── */

export const RESUMO_DIAS_PADRAO = 14;
/** Sem leitura há mais tempo que isto, a Central avisa que o vigia pode estar parado. */
export const VIGIA_ATRASADO_MIN = 45;

export interface ResumoCaixaOpts {
  agora: Date;
  /** `CaixaEstado.ultimaLeituraEm` (ou o batimento local do vigia, se for mais novo). */
  ultimaLeituraEm?: string;
  utcOffset?: string;
  /** Quantos dias no gráfico, contando hoje. */
  dias?: number;
}

export interface ResumoCaixa {
  /** Do mais antigo para hoje, dias sem nada preenchidos com zero. Só resposta de GENTE. */
  porDia: Array<{ dia: string; respostas: number; descadastros: number }>;
  respostasHoje: number;
  /** Respostas de gente ainda sem `classificacao` (fila do TAY ou do Luigi). */
  aguardandoClassificacao: number;
  /** Itens marcados para revisão humana. */
  aRevisar: number;
  porTipo: Record<InboxTipo, number>;
  /** Envios que saíram pela caixa e contatos distintos alcançados. */
  enviosPelaCaixa: number;
  contatosAlcancados: number;
  /** Contatos distintos com resposta de gente. */
  contatosQueResponderam: number;
  /** contatosQueResponderam / contatosAlcancados, de 0 a 1. null sem envio. */
  taxaDeResposta: number | null;
  ultimaRespostaEm?: string;
  ultimaLeituraEm?: string;
  /** null quando o vigia nunca leu a caixa. */
  minutosDesdeUltimaLeitura: number | null;
  /** Nunca leu, ou a última leitura passou de `VIGIA_ATRASADO_MIN`. */
  vigiaAtrasado: boolean;
}

/** Números da caixa para a Central. Puro: quem chama passa o relógio e a última leitura. */
export function resumoCaixa(
  inbox: readonly InboxItem[],
  sends: readonly SendRecord[],
  opts: ResumoCaixaOpts,
): ResumoCaixa {
  const utcOffset = opts.utcOffset ?? FUSO_PADRAO;
  const dias = Math.max(1, opts.dias ?? RESUMO_DIAS_PADRAO);
  const hoje = sendDateKey(opts.agora, utcOffset);
  const porDia = Array.from({ length: dias }, (_, i) => ({
    dia: addDaysToDateKey(hoje, i - (dias - 1)),
    respostas: 0,
    descadastros: 0,
  }));
  const linhaDoDia = new Map(porDia.map((d) => [d.dia, d]));
  const porTipo: Record<InboxTipo, number> = { resposta: 0, descadastro: 0, ausencia: 0, bounce: 0 };
  const responderam = new Set<string>();
  let aguardandoClassificacao = 0;
  let aRevisar = 0;
  let ultimaRespostaEm: string | undefined;

  for (const item of inbox) {
    porTipo[item.tipo] += 1;
    if (item.revisar) aRevisar += 1;
    if (item.tipo !== "resposta" && item.tipo !== "descadastro") continue;
    const linha = linhaDoDia.get(sendDateKey(new Date(item.recebidaEm), utcOffset));
    if (item.tipo === "resposta") {
      responderam.add(item.contactId);
      if (!item.classificacao) aguardandoClassificacao += 1;
      if (linha) linha.respostas += 1;
      if (!ultimaRespostaEm || item.recebidaEm > ultimaRespostaEm) ultimaRespostaEm = item.recebidaEm;
    } else if (linha) linha.descadastros += 1;
  }

  const saiu = sends.filter(
    (s) => s.canal === "mailbox" && s.status !== "failed" && s.status !== "canceled" && s.status !== "pending",
  );
  const alcancados = new Set(saiu.map((s) => s.contactId));
  const lida = opts.ultimaLeituraEm ? Date.parse(opts.ultimaLeituraEm) : NaN;
  const minutos = Number.isNaN(lida) ? null : Math.max(0, Math.floor((opts.agora.getTime() - lida) / 60_000));

  return {
    porDia,
    respostasHoje: linhaDoDia.get(hoje)?.respostas ?? 0,
    aguardandoClassificacao,
    aRevisar,
    porTipo,
    enviosPelaCaixa: saiu.length,
    contatosAlcancados: alcancados.size,
    contatosQueResponderam: [...responderam].filter((id) => alcancados.has(id)).length,
    taxaDeResposta:
      alcancados.size === 0 ? null : [...responderam].filter((id) => alcancados.has(id)).length / alcancados.size,
    ...(ultimaRespostaEm ? { ultimaRespostaEm } : {}),
    ...(opts.ultimaLeituraEm ? { ultimaLeituraEm: opts.ultimaLeituraEm } : {}),
    minutosDesdeUltimaLeitura: minutos,
    vigiaAtrasado: minutos === null || minutos > VIGIA_ATRASADO_MIN,
  };
}

/* ─── Cursor e reconexão ───────────────────────────────────────────────────── */

export type PlanoDeLeitura =
  /** Mesmo UIDVALIDITY: lê só o que tem UID maior que o cursor. */
  | { modo: "continuar"; depoisDoUid: number }
  /**
   * Sem cursor, ou o servidor trocou o UIDVALIDITY (os UID antigos não valem mais):
   * recomeça a partir da data do primeiro envio pela caixa. Reler é seguro, o
   * dedupe é por `Message-ID`.
   */
  | { modo: "recomecar"; motivo: "primeira-leitura" | "uidvalidity-mudou" };

export function planoDeLeitura(cursor: CaixaCursor | undefined, pasta: { uidValidity: string }): PlanoDeLeitura {
  if (!cursor) return { modo: "recomecar", motivo: "primeira-leitura" };
  if (cursor.uidValidity !== pasta.uidValidity) return { modo: "recomecar", motivo: "uidvalidity-mudou" };
  return { modo: "continuar", depoisDoUid: cursor.ultimoUid };
}

/**
 * De que data reler quando não há cursor válido: o primeiro envio pela caixa,
 * nunca antes da janela de resposta. Sem envio nenhum não há o que reler (null).
 */
export function inicioDaReleitura(sends: readonly SendRecord[], agora: Date): Date | null {
  let primeiro = Infinity;
  for (const s of sends) {
    if (s.canal !== "mailbox") continue;
    const saiu = quandoSaiu(s);
    if (!Number.isNaN(saiu)) primeiro = Math.min(primeiro, saiu);
  }
  if (primeiro === Infinity) return null;
  return new Date(Math.max(primeiro, agora.getTime() - JANELA_DE_RESPOSTA_DIAS * DAY_MS));
}

const ESPERAS_DE_RECONEXAO_S: readonly number[] = [5, 15, 30, 60, 120, 300];
/** Login recusado não se resolve tentando de novo em seguida, e o provedor bloqueia quem insiste. */
const ESPERA_DE_LOGIN_RECUSADO_S = 900;

/** Espera crescente antes de reconectar (ms): 5 s, 15 s, 30 s, 1 min, 2 min e depois 5 min. Login recusado: 15 min. */
export function esperaDeReconexao(tentativa: number, loginRecusado = false): number {
  if (loginRecusado) return ESPERA_DE_LOGIN_RECUSADO_S * 1000;
  const i = Math.min(Math.max(0, tentativa), ESPERAS_DE_RECONEXAO_S.length - 1);
  return (ESPERAS_DE_RECONEXAO_S[i] as number) * 1000;
}
