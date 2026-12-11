import { cleanDomain, PERSONAL_EMAIL_DOMAINS } from "./import-core";
import { normalizeEmpresa } from "./ops-core";
import type { Company, Contact, Pesquisa, PesquisaFato, PesquisaFonte } from "./types";

/**
 * Pesquisa da empresa (PRD-PROSPECT §14, melhoria 3). Módulo PURO: valida o
 * arquivo que o agente de pesquisa (THAO, em sessão) escreve, mescla com o que
 * já está guardado e diz quais empresas da base ainda não têm pesquisa.
 *
 * Quem coleta é gente ou agente lendo páginas, não código: aqui só entra fato
 * com fonte e link, em 1 a 2 frases, sem e-mail nem telefone. O fato é da
 * EMPRESA (um documento por domínio); vira fato do dossiê em `buildDossie`.
 */

export const FONTES_DE_PESQUISA: readonly PesquisaFonte[] = ["site", "noticia", "linkedin-empresa"];

/** Notícia com mais que isto não vale como "recente". */
export const MESES_NOTICIA_RECENTE = 12;

const MAX_CARACTERES_FATO = 400;
const MIN_PALAVRAS_FATO = 5;
const MAX_FRASES_FATO = 2;

/* ─── Domínio ─────────────────────────────────────────────────────────────── */

/** Domínio normalizado ("https://www.Acme.com.br/sobre" vira "acme.com.br"); vazio se não parece domínio. */
export function normalizarDominio(raw: string | undefined | null): string {
  const d = cleanDomain(String(raw ?? "")).replace(/:\d+$/, "");
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? d : "";
}

/**
 * Domínio da empresa de um contato: o do cadastro, o da empresa casada ou, por
 * último, o do e-mail corporativo (e-mail pessoal não diz qual é a empresa).
 * O e-mail só é lido para tirar o domínio; nunca sai daqui.
 */
export function dominioDoContato(contact: Contact, company: Company | undefined): string {
  const doCadastro = normalizarDominio(contact.dominio) || normalizarDominio(company?.dominio);
  if (doCadastro) return doCadastro;
  const doEmail = normalizarDominio(contact.email.split("@")[1]);
  return doEmail && !PERSONAL_EMAIL_DOMAINS.has(doEmail) ? doEmail : "";
}

/* ─── Datas ───────────────────────────────────────────────────────────────── */

/** "2026-03" ou "2026-03-14" em data (UTC); undefined se o formato não bate ou a data não existe. */
export function lerDataDeNoticia(data: string): Date | undefined {
  const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?$/.exec(data.trim());
  if (!m) return undefined;
  const [ano, mes, dia] = [Number(m[1]), Number(m[2]), m[3] === undefined ? 1 : Number(m[3])];
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  if (d.getUTCFullYear() !== ano || d.getUTCMonth() !== mes - 1 || d.getUTCDate() !== dia) return undefined;
  return d;
}

/** Notícia publicada nos últimos 12 meses. Data ausente ou ilegível nunca é recente. */
export function noticiaRecente(
  data: string | undefined,
  agora: Date = new Date(),
  meses: number = MESES_NOTICIA_RECENTE,
): boolean {
  if (!data) return false;
  const d = lerDataDeNoticia(data);
  if (!d) return false;
  const limite = new Date(agora);
  limite.setUTCMonth(limite.getUTCMonth() - meses);
  // "2025-12" (só mês) conta pelo último dia do mês, para não punir quem não sabe o dia.
  const fim = /^\d{4}-\d{2}$/.test(data.trim()) ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)) : d;
  return fim.getTime() >= limite.getTime();
}

/* ─── Validação do texto ──────────────────────────────────────────────────── */

const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const URL_RE = /(?:https?:\/\/|www\.)\S+/i;

function temTelefone(texto: string): boolean {
  for (const m of texto.matchAll(/[+(]?\d[\d\s().-]{6,}\d/g)) {
    const trecho = m[0];
    const blocos = trecho.match(/\d+/g) ?? [];
    if (blocos.length > 0 && blocos.every((b) => /^(19|20)\d{2}$/.test(b))) continue;
    if (/^\d{1,3}(\.\d{3})+$/.test(trecho.trim())) continue;
    const digitos = trecho.replace(/\D/g, "").length;
    if (digitos >= 10 && digitos <= 13) return true;
    if (/^\d{4,5}-\d{4}$/.test(trecho.trim())) return true;
  }
  return false;
}

function contarFrases(texto: string): number {
  // Abreviação comum e número com ponto não encerram frase.
  const limpo = texto
    .replace(/\b(?:S\.A|Ltda|Sr|Sra|Dr|Dra|Cia|Inc|Co|etc|nº|n)\./gi, "X")
    .replace(/(\d)\.(\d)/g, "$1$2");
  return limpo.split(/[.!?]+(?:\s+|$)/).filter((s) => /[\p{L}\p{N}]/u.test(s)).length;
}

const PALAVRAS_PT = new Set(["de", "da", "do", "das", "dos", "que", "em", "com", "para", "uma", "um", "e", "no", "na"]);
const PALAVRAS_EN = new Set(["the", "and", "of", "with", "is", "our", "we", "for", "to", "in", "its", "has"]);

function pareceIngles(texto: string): boolean {
  const tokens = texto.toLowerCase().match(/\p{L}+/gu) ?? [];
  const pt = tokens.filter((t) => PALAVRAS_PT.has(t)).length;
  const en = tokens.filter((t) => PALAVRAS_EN.has(t)).length;
  return en >= 3 && en > pt;
}

/** Problema do texto de um fato, ou undefined se está bom. Mensagens acionáveis para quem escreveu o JSON. */
export function problemaDoTexto(texto: string): string | undefined {
  const t = texto.trim();
  if (t === "") return "texto vazio";
  if (EMAIL_RE.test(t)) return "texto tem e-mail: tire o contato e deixe só o fato";
  if (temTelefone(t)) return "texto tem telefone: tire o contato e deixe só o fato";
  if (URL_RE.test(t)) return 'texto tem link: o link vai no campo "url", não no texto';
  if (t.length > MAX_CARACTERES_FATO) return `texto com ${t.length} caracteres (máx. ${MAX_CARACTERES_FATO}): resuma`;
  const palavras = t.split(/\s+/).filter(Boolean).length;
  if (palavras < MIN_PALAVRAS_FATO)
    return `texto com ${palavras} palavras (mín. ${MIN_PALAVRAS_FATO}): diga o fato inteiro`;
  const frases = contarFrases(t);
  if (frases > MAX_FRASES_FATO) return `texto com ${frases} frases (máx. ${MAX_FRASES_FATO}): um fato por item`;
  if (pareceIngles(t)) return "texto parece estar em inglês: escreva o fato em português";
  return undefined;
}

/* ─── Arquivo de pesquisa ─────────────────────────────────────────────────── */

export interface FatoDeEntrada {
  fonte: PesquisaFonte;
  texto: string;
  url: string;
  data?: string;
  /** Gancho principal da empresa (`"gancho": true` no arquivo). */
  gancho?: true;
}

export interface PesquisaDeEntrada {
  dominio: string;
  empresa: string;
  fatos: FatoDeEntrada[];
}

export interface RejeicaoDePesquisa {
  /** Posição da empresa no arquivo (0-based). */
  indice: number;
  dominio?: string;
  /** Posição do fato dentro da empresa (0-based); ausente quando a empresa inteira caiu. */
  fato?: number;
  erro: string;
}

export interface ArquivoDePesquisaLido {
  pesquisas: PesquisaDeEntrada[];
  rejeitados: RejeicaoDePesquisa[];
}

function hostDe(url: string): string | undefined {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    return u.hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

function ehDoDominio(host: string, dominio: string): boolean {
  return host === dominio || host.endsWith(`.${dominio}`);
}

function texto(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
}

function validarFato(raw: unknown, dominio: string, agora: Date): FatoDeEntrada | string {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "fato precisa ser um objeto";
  const r = raw as Record<string, unknown>;
  const fonte = texto(r.fonte) as PesquisaFonte;
  if (!FONTES_DE_PESQUISA.includes(fonte))
    return `fonte "${texto(r.fonte)}" inválida (use ${FONTES_DE_PESQUISA.join(", ")})`;
  const t = texto(r.texto);
  const problema = problemaDoTexto(t);
  if (problema) return problema;
  const url = texto(r.url);
  const host = hostDe(url);
  if (!host) return "url ausente ou inválida (precisa ser http ou https): fato sem página não entra";
  if (fonte === "site" && !ehDoDominio(host, dominio))
    return `fonte "site" com url fora de ${dominio}: se a página é de outro site, a fonte é "noticia"`;
  if (fonte === "linkedin-empresa" && !(ehDoDominio(host, "linkedin.com") && /\/company\//.test(url)))
    return 'fonte "linkedin-empresa" precisa de url linkedin.com/company/... (perfil de pessoa não entra)';
  const data = texto(r.data);
  if (fonte === "noticia" && data === "") return "notícia sem data: sem data não dá para saber se é recente";
  if (data !== "") {
    const d = lerDataDeNoticia(data);
    if (!d) return `data "${data}" inválida (use AAAA-MM-DD ou AAAA-MM)`;
    if (d.getTime() > agora.getTime() + 24 * 60 * 60 * 1000) return `data "${data}" está no futuro`;
  }
  if (r.gancho !== undefined && r.gancho !== null && typeof r.gancho !== "boolean")
    return 'gancho precisa ser true ou false ("gancho": true marca o fato principal)';
  return { fonte, texto: t, url, ...(data ? { data } : {}), ...(r.gancho === true ? { gancho: true as const } : {}) };
}

/**
 * O gancho principal da empresa: o fato marcado com `gancho`, ou, sem nenhum
 * marcado, o primeiro fato (convenção dos dados gravados antes do campo existir).
 */
export function ganchoDaPesquisa(pesquisa: Pick<Pesquisa, "fatos"> | undefined): PesquisaFato | undefined {
  if (!pesquisa) return undefined;
  return pesquisa.fatos.find((f) => f.gancho === true) ?? pesquisa.fatos[0];
}

/**
 * Lê o arquivo do agente de pesquisa. Aceita `{ "pesquisas": [...] }` ou a lista
 * direto. Fato ruim cai sozinho (com o motivo); empresa sem domínio, sem nome ou
 * sem nenhum fato bom cai inteira. Lança só quando o formato geral não é este.
 */
export function lerArquivoDePesquisa(json: unknown, agora: Date = new Date()): ArquivoDePesquisaLido {
  const lista = Array.isArray(json)
    ? json
    : json && typeof json === "object" && Array.isArray((json as { pesquisas?: unknown }).pesquisas)
      ? (json as { pesquisas: unknown[] }).pesquisas
      : undefined;
  if (!lista)
    throw new Error('Formato inválido: esperado { "pesquisas": [ { "dominio", "empresa", "fatos": [...] } ] }.');
  const out: ArquivoDePesquisaLido = { pesquisas: [], rejeitados: [] };
  const porDominio = new Map<string, PesquisaDeEntrada>();
  lista.forEach((item, indice) => {
    if (!item || typeof item !== "object") {
      out.rejeitados.push({ indice, erro: "item precisa ser um objeto com dominio, empresa e fatos" });
      return;
    }
    const r = item as Record<string, unknown>;
    const dominio = normalizarDominio(texto(r.dominio));
    if (!dominio) {
      out.rejeitados.push({ indice, erro: `domínio "${texto(r.dominio)}" inválido (ex.: acme.com.br)` });
      return;
    }
    const empresa = texto(r.empresa);
    if (empresa === "") {
      out.rejeitados.push({ indice, dominio, erro: "empresa sem nome" });
      return;
    }
    if (!Array.isArray(r.fatos) || r.fatos.length === 0) {
      out.rejeitados.push({ indice, dominio, erro: "sem fatos: empresa sem pesquisa não entra no arquivo" });
      return;
    }
    const fatos: FatoDeEntrada[] = [];
    r.fatos.forEach((raw, i) => {
      const fato = validarFato(raw, dominio, agora);
      if (typeof fato === "string") out.rejeitados.push({ indice, dominio, fato: i, erro: fato });
      else fatos.push(fato);
    });
    if (fatos.length === 0) return;
    const ja = porDominio.get(dominio);
    if (ja) ja.fatos.push(...fatos);
    else {
      const entrada = { dominio, empresa, fatos };
      porDominio.set(dominio, entrada);
      out.pesquisas.push(entrada);
    }
  });
  return out;
}

/* ─── Mescla ──────────────────────────────────────────────────────────────── */

function chaveDeTexto(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export interface ResultadoDaMescla {
  pesquisa: Pesquisa;
  novos: PesquisaFato[];
  /** Fatos do arquivo que já estavam guardados (mesmo texto). */
  repetidos: number;
}

/**
 * Junta o que veio no arquivo com o que já estava guardado para a empresa. Os
 * ids já guardados não mudam (a carta cita o id); fato novo ganha o próximo
 * número da sua fonte. `substituir` descarta o que estava guardado.
 */
export function mesclarPesquisa(
  existente: Pesquisa | undefined,
  entrada: PesquisaDeEntrada,
  agora: Date = new Date(),
  substituir = false,
): ResultadoDaMescla {
  // Gancho novo no arquivo troca o antigo: no máximo um por empresa.
  const ganchoNovo = entrada.fatos.some((f) => f.gancho === true);
  const base = substituir ? [] : (existente?.fatos ?? []);
  const fatos: PesquisaFato[] = ganchoNovo ? base.map(({ gancho: _gancho, ...f }) => f) : [...base];
  const vistos = new Set(fatos.map((f) => chaveDeTexto(f.texto)));
  const proximo = new Map<PesquisaFonte, number>();
  for (const f of fatos) {
    const n = Number(f.id.slice(f.fonte.length + 1));
    if (Number.isInteger(n)) proximo.set(f.fonte, Math.max(proximo.get(f.fonte) ?? 0, n));
  }
  const novos: PesquisaFato[] = [];
  let repetidos = 0;
  for (const f of entrada.fatos) {
    const k = chaveDeTexto(f.texto);
    if (vistos.has(k)) {
      repetidos += 1;
      // Fato já guardado que agora veio marcado como gancho: a marca passa para ele.
      if (f.gancho) {
        const i = fatos.findIndex((x) => chaveDeTexto(x.texto) === k);
        if (i >= 0) fatos[i] = { ...(fatos[i] as PesquisaFato), gancho: true };
      }
      continue;
    }
    vistos.add(k);
    const n = (proximo.get(f.fonte) ?? 0) + 1;
    proximo.set(f.fonte, n);
    const fato: PesquisaFato = { id: `${f.fonte}-${n}`, ...f, coletadoEm: agora.toISOString() };
    fatos.push(fato);
    novos.push(fato);
  }
  return {
    pesquisa: {
      id: entrada.dominio,
      dominio: entrada.dominio,
      empresa: entrada.empresa,
      fatos,
      atualizadoEm:
        novos.length > 0 || substituir ? agora.toISOString() : (existente?.atualizadoEm ?? agora.toISOString()),
    },
    novos,
    repetidos,
  };
}

/** Grava as mesclas na coleção inteira: substitui o documento das empresas tocadas, mantém o resto. */
export function aplicarMesclas(todas: readonly Pesquisa[], mescladas: readonly Pesquisa[]): Pesquisa[] {
  const porId = new Map(mescladas.map((p) => [p.id, p]));
  const out = todas.map((p) => porId.get(p.id) ?? p);
  for (const p of mescladas) if (!todas.some((t) => t.id === p.id)) out.push(p);
  return out;
}

/* ─── Quem falta pesquisar ────────────────────────────────────────────────── */

export interface EmpresaParaPesquisa {
  dominio: string;
  empresa: string;
  segmento: string;
  /** Contatos ativos com este domínio. */
  contatos: number;
  /** A empresa veio do Clay com descrição. */
  temDescricao: boolean;
  /** Fatos já guardados (0 = sem pesquisa). */
  fatos: number;
}

export interface MapaDePesquisa {
  empresas: EmpresaParaPesquisa[];
  /** Contatos ativos sem domínio de empresa (só e-mail pessoal, sem cadastro): não dá para pesquisar. */
  semDominio: number;
}

function chaveSegmento(s: string | undefined): string {
  return chaveDeTexto(s ?? "").replace(/\s+/g, " ");
}

/**
 * Empresas dos contatos ATIVOS, por domínio, com quantos fatos já têm. Ordem:
 * sem pesquisa primeiro, depois mais contatos. `segmento` filtra como o
 * `--segmento` do `gerar` (segmento ou indústria do contato ou da empresa).
 */
export function mapaDePesquisa(input: {
  contacts: readonly Contact[];
  companies: readonly Company[];
  pesquisas: readonly Pesquisa[];
  empresaDoContato: (contact: Contact) => Company | undefined;
  segmento?: string;
}): MapaDePesquisa {
  const pesquisaPorDominio = new Map(input.pesquisas.map((p) => [p.dominio, p]));
  const alvo = chaveSegmento(input.segmento);
  const porDominio = new Map<string, EmpresaParaPesquisa>();
  let semDominio = 0;
  for (const contact of input.contacts) {
    if (contact.status !== "active") continue;
    const company = input.empresaDoContato(contact);
    const segmento =
      contact.custom?.segmento || company?.custom?.segmento || company?.industria || contact.industria || "";
    if (
      alvo !== "" &&
      ![contact.custom?.segmento, contact.industria, company?.custom?.segmento, company?.industria].some(
        (v) => chaveSegmento(v) === alvo,
      )
    )
      continue;
    const dominio = dominioDoContato(contact, company);
    if (!dominio) {
      semDominio += 1;
      continue;
    }
    const ja = porDominio.get(dominio);
    if (ja) {
      ja.contatos += 1;
      continue;
    }
    porDominio.set(dominio, {
      dominio,
      empresa: (company?.nome || contact.empresa || "").trim() || dominio,
      segmento,
      contatos: 1,
      temDescricao: Boolean(company?.descricao?.trim()),
      fatos: pesquisaPorDominio.get(dominio)?.fatos.length ?? 0,
    });
  }
  const empresas = [...porDominio.values()].sort(
    (a, b) =>
      Number(a.fatos > 0) - Number(b.fatos > 0) ||
      b.contatos - a.contatos ||
      normalizeEmpresa(a.empresa).localeCompare(normalizeEmpresa(b.empresa)),
  );
  return { empresas, semDominio };
}

/** Pesquisa da empresa de um contato (por domínio), se houver. */
export function pesquisaDoContato(
  contact: Contact,
  company: Company | undefined,
  pesquisas: readonly Pesquisa[],
): Pesquisa | undefined {
  const dominio = dominioDoContato(contact, company);
  return dominio ? pesquisas.find((p) => p.dominio === dominio) : undefined;
}
