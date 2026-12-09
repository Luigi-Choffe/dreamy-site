import { Resolver } from "node:dns/promises";
import { cleanDomain, normalizeHeader, normalizeText, PERSONAL_EMAIL_DOMAINS } from "./import-core";
import type { Contact, Suppression, VerificationStatus } from "./types";

/**
 * Verificação de e-mail grátis e honesta (PRD-PROSPECT §14, melhoria 2).
 *
 * Motivo: 16 bounces em 1.444 envios com 100% marcados `ok` por `--assume-ok`.
 * Agora o envio sai da caixa pessoal do Luigi no Google (ADR-028) e bounce pesa
 * na conta dele. Sem verificador pago, o que dá para checar de graça e SEM
 * conversar com o servidor de ninguém:
 *
 *  (a) sintaxe;
 *  (b) domínio com MX (DNS, cache por domínio, tempo limite). Sem MX e sem A =
 *      invalid; sem MX mas com A = risky; null MX (RFC 7505) = invalid;
 *  (c) e-mail de função (contato@, comercial@, financeiro@...) = risky;
 *  (d) domínio pessoal (gmail, hotmail...) = sinal, não bloqueia;
 *  (e) domínio que já teve `hard_bounce` na supressão = risky;
 *  (f) domínio do e-mail diferente do domínio da empresa = sinal (caso
 *      rdstation/Impper);
 *  (g) status de e-mail vindo do Clay (coluna em `custom`): invalid = invalid,
 *      catch-all/unknown = risky.
 *
 * NUNCA faz conversa SMTP (RCPT TO): é o que verificador de spammer faz e
 * queima a reputação de quem pergunta.
 *
 * O resultado só REBAIXA: um contato já `risky`/`invalid` (ex.: verificador
 * externo) nunca volta a `ok` por esta verificação.
 */

// ─── Status do Clay ──────────────────────────────────────────────────────────

/**
 * Cabeçalhos de status de e-mail que o Clay costuma exportar. A coluna não é
 * campo de Contact: cai em `custom` com a chave normalizada (normalizeHeader),
 * e é lida daqui. Ao chegar planilha nova com outro nome de coluna, acrescentar
 * o alias aqui (re-exportado em scripts/outbound/import-map.ts).
 */
export const CLAY_EMAIL_STATUS_HEADERS: readonly string[] = [
  "email status",
  "e-mail status",
  "status do email",
  "status do e-mail",
  "work email status",
  "email validation",
  "email validation status",
  "validation",
  "validation status",
  "validation result",
  "email verification",
  "email verification status",
  "verification",
  "verification status",
  "email verified",
  "verified email status",
  "zerobounce status",
  "millionverifier result",
  "debounce result",
];

export type ClayEmailVerdict = "ok" | "risky" | "invalid";

/** Vocabulário dos validadores do Clay (ZeroBounce, Debounce, MillionVerifier...) → veredito. */
export function mapClayEmailStatus(raw: string): ClayEmailVerdict | null {
  const value = normalizeText(raw).replace(/[\s-]+/g, "_");
  if (value === "") return null;
  if (["valid", "ok", "deliverable", "verified", "safe", "good", "true", "yes", "sim", "valido"].includes(value)) {
    return "ok";
  }
  if (
    [
      "invalid",
      "undeliverable",
      "bad",
      "not_found",
      "do_not_mail",
      "disabled",
      "bounce",
      "bounced",
      "spamtrap",
      "abuse",
      "invalido",
    ].includes(value)
  ) {
    return "invalid";
  }
  if (
    [
      "catch_all",
      "catchall",
      "accept_all",
      "acceptall",
      "unknown",
      "risky",
      "role",
      "role_based",
      "unverifiable",
      "unverified",
      "inconclusive",
      "accept_all_unverifiable",
      // booleano "email verified = false" diz que NÃO foi verificado, não que é inválido
      "false",
      "no",
      "nao",
    ].includes(value)
  ) {
    return "risky";
  }
  return null;
}

/** Lê o status de e-mail do Clay em `custom` (primeira coluna conhecida com valor). */
export function clayEmailStatus(
  custom: Record<string, string>,
  headers: readonly string[] = CLAY_EMAIL_STATUS_HEADERS,
): { verdict: ClayEmailVerdict | null; raw: string; header: string } | null {
  const keys = new Set(headers.map(normalizeHeader));
  for (const [key, value] of Object.entries(custom)) {
    if (!keys.has(normalizeHeader(key))) continue;
    if (value.trim() === "") continue;
    return { verdict: mapClayEmailStatus(value), raw: value.trim(), header: key };
  }
  return null;
}

// ─── Regras locais (sem rede) ────────────────────────────────────────────────

const EMAIL_SYNTAX =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Sintaxe prática (RFC 5322 sem aspas nem IP literal) + limites de tamanho. */
export function hasValidSyntax(email: string): boolean {
  const value = email.trim().toLowerCase();
  if (value.length > 254) return false;
  const at = value.lastIndexOf("@");
  if (at < 1 || value.slice(0, at).length > 64) return false;
  return EMAIL_SYNTAX.test(value);
}

export function emailDomain(email: string): string {
  return email
    .slice(email.lastIndexOf("@") + 1)
    .trim()
    .toLowerCase();
}

/** Prefixos de caixa de função (pt-BR e en). Comparados sem acento. */
export const ROLE_LOCAL_PARTS: ReadonlySet<string> = new Set([
  "contato",
  "contatos",
  "contact",
  "comercial",
  "financeiro",
  "finance",
  "rh",
  "hr",
  "info",
  "informacoes",
  "vendas",
  "sales",
  "atendimento",
  "adm",
  "admin",
  "administrativo",
  "administracao",
  "sac",
  "suporte",
  "support",
  "help",
  "ajuda",
  "faleconosco",
  "fale",
  "falecom",
  "hello",
  "ola",
  "oi",
  "marketing",
  "mkt",
  "compras",
  "juridico",
  "legal",
  "diretoria",
  "secretaria",
  "recepcao",
  "ouvidoria",
  "noreply",
  "no-reply",
  "naoresponda",
  "nao-responda",
  "webmaster",
  "postmaster",
  "hostmaster",
  "abuse",
  "office",
  "escritorio",
  "orcamento",
  "orcamentos",
  "projetos",
  "engenharia",
  "obras",
  "cadastro",
  "cobranca",
  "faturamento",
  "fiscal",
  "contabil",
  "contabilidade",
  "recrutamento",
  "vagas",
  "curriculo",
  "curriculos",
  "trabalheconosco",
  "imprensa",
  "parcerias",
  "geral",
  "newsletter",
  "billing",
  "careers",
  "jobs",
  "team",
  "equipe",
  "ti",
  "nfe",
  "relacionamento",
  "operacoes",
  "logistica",
  "expedicao",
  "loja",
  "pedidos",
]);

/**
 * E-mail de função: parte local (sem +tag e sem dígitos finais) está na lista,
 * ou o primeiro pedaço antes de `.`/`_`/`-` está (ex.: comercial.sp@, rh_2@).
 * O prefixo só conta com 3+ letras para não pegar nome curto (ti.silva@ fica).
 */
export function isRoleEmail(email: string): boolean {
  const local = normalizeText(email.slice(0, email.lastIndexOf("@"))).replace(/\+.*$/, "");
  if (local === "") return false;
  if (ROLE_LOCAL_PARTS.has(local) || ROLE_LOCAL_PARTS.has(local.replace(/\d+$/, ""))) return true;
  const first = (local.split(/[._-]/)[0] ?? "").replace(/\d+$/, "");
  return local !== first && first.length >= 3 && ROLE_LOCAL_PARTS.has(first);
}

const MULTI_PART_SUFFIXES = new Set([
  "com.br",
  "net.br",
  "org.br",
  "gov.br",
  "edu.br",
  "ind.br",
  "eng.br",
  "co.uk",
  "com.ar",
  "com.mx",
  "com.pt",
]);

/** Nome-base do domínio (acme.com.br → acme; mail.acme.com → acme). */
export function domainBase(domain: string): string {
  const labels = cleanDomain(domain).split(".").filter(Boolean);
  if (labels.length < 2) return labels[0] ?? "";
  const lastTwo = labels.slice(-2).join(".");
  const idx = MULTI_PART_SUFFIXES.has(lastTwo) ? labels.length - 3 : labels.length - 2;
  return labels[Math.max(0, idx)] ?? "";
}

/**
 * Domínio do e-mail confere com o da empresa? Igual, subdomínio de um no outro,
 * ou mesmo nome-base com outro TLD (acme.com x acme.com.br) contam como iguais.
 */
export function domainsMatch(emailDom: string, companyDom: string): boolean {
  const a = cleanDomain(emailDom);
  const b = cleanDomain(companyDom);
  if (a === "" || b === "") return true;
  if (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)) return true;
  const baseA = domainBase(a);
  return baseA !== "" && baseA === domainBase(b);
}

// ─── DNS (injetável) ─────────────────────────────────────────────────────────

export interface DnsLike {
  resolveMx(domain: string): Promise<Array<{ exchange: string; priority: number }>>;
  resolve4(domain: string): Promise<string[]>;
  resolve6(domain: string): Promise<string[]>;
}

/**
 * - `mx`: tem MX utilizável;
 * - `so-a`: sem MX mas com A/AAAA (entrega cai no fallback do RFC 5321; risco);
 * - `null-mx`: MX "." (RFC 7505: o domínio declara que não recebe e-mail);
 * - `inexistente`: domínio não existe (NXDOMAIN) ou não tem MX nem A;
 * - `sem-resposta`: tempo limite ou erro de servidor; não dá para afirmar nada.
 */
export type DomainDnsStatus = "mx" | "so-a" | "null-mx" | "inexistente" | "sem-resposta";

const NOT_FOUND_CODES = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

function errCode(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error("tempo limite de DNS"), { code: "ETIMEOUT" })), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** Resolver do sistema com tempo limite por consulta e poucas tentativas. */
export function systemDns(timeoutMs = 4000): DnsLike {
  const resolver = new Resolver({ timeout: timeoutMs, tries: 2 });
  return {
    resolveMx: (d) => resolver.resolveMx(d),
    resolve4: (d) => resolver.resolve4(d),
    resolve6: (d) => resolver.resolve6(d),
  };
}

async function hasAddress(dns: DnsLike, domain: string, timeoutMs: number): Promise<boolean | "erro"> {
  let sawError = false;
  for (const lookup of [dns.resolve4, dns.resolve6]) {
    try {
      const addrs = await withTimeout(lookup.call(dns, domain), timeoutMs);
      if (addrs.length > 0) return true;
    } catch (err) {
      if (!NOT_FOUND_CODES.has(errCode(err))) sawError = true;
    }
  }
  return sawError ? "erro" : false;
}

export async function checkDomainDns(dns: DnsLike, domain: string, timeoutMs = 5000): Promise<DomainDnsStatus> {
  let mxNotFound: "nxdomain" | "nodata" | null = null;
  try {
    const records = await withTimeout(dns.resolveMx(domain), timeoutMs);
    const usable = records.filter((r) => r.exchange.trim() !== "" && r.exchange.trim() !== ".");
    if (usable.length > 0) return "mx";
    if (records.length > 0) return "null-mx";
    mxNotFound = "nodata";
  } catch (err) {
    const code = errCode(err);
    if (code === "ENOTFOUND" || code === "NXDOMAIN") mxNotFound = "nxdomain";
    else if (code === "ENODATA") mxNotFound = "nodata";
    else return "sem-resposta";
  }
  if (mxNotFound === "nxdomain") return "inexistente";
  const address = await hasAddress(dns, domain, timeoutMs);
  if (address === true) return "so-a";
  if (address === "erro") return "sem-resposta";
  return "inexistente";
}

/** Cache por domínio: cada domínio é consultado uma vez por execução. */
export function createDomainChecker(
  dns: DnsLike,
  timeoutMs = 5000,
): { check: (domain: string) => Promise<DomainDnsStatus>; lookups: () => number } {
  const cache = new Map<string, Promise<DomainDnsStatus>>();
  return {
    check(domain) {
      const key = domain.toLowerCase();
      let hit = cache.get(key);
      if (!hit) {
        hit = checkDomainDns(dns, key, timeoutMs);
        cache.set(key, hit);
      }
      return hit;
    },
    lookups: () => cache.size,
  };
}

// ─── Veredito ────────────────────────────────────────────────────────────────

/** Códigos estáveis dos motivos (gravados em `custom.verificacao_motivo`). */
export type MotivoVerificacao =
  | "sintaxe-invalida"
  | "dominio-inexistente"
  | "dominio-null-mx"
  | "dominio-sem-mx-so-a"
  | "dns-sem-resposta"
  | "email-de-funcao"
  | "dominio-com-bounce"
  | "clay-invalid"
  | "clay-risky";

export type SinalVerificacao = "dominio-pessoal" | "dominio-diferente-da-empresa" | "clay-status-desconhecido";

export interface VerificacaoGratis {
  status: Exclude<VerificationStatus, "unverified">;
  motivos: MotivoVerificacao[];
  sinais: SinalVerificacao[];
  dominio: string;
  dns?: DomainDnsStatus;
}

export interface VerificaContext {
  domains: { check: (domain: string) => Promise<DomainDnsStatus> };
  /** Domínios (minúsculos) com `hard_bounce` na supressão. */
  bounceDomains: ReadonlySet<string>;
}

/** Domínios de e-mail com hard_bounce, sem os pessoais (um bounce no gmail não condena o gmail). */
export function hardBounceDomains(suppressions: readonly Suppression[]): Set<string> {
  const out = new Set<string>();
  for (const s of suppressions) {
    if (s.reason !== "hard_bounce") continue;
    const dom = emailDomain(s.email);
    if (dom !== "" && !PERSONAL_EMAIL_DOMAINS.has(dom)) out.add(dom);
  }
  return out;
}

type ContactInput = Pick<Contact, "email" | "custom"> & { dominio?: string };

export async function verificaGratis(contact: ContactInput, ctx: VerificaContext): Promise<VerificacaoGratis> {
  const email = contact.email.trim().toLowerCase();
  const dominio = emailDomain(email);
  const motivos: MotivoVerificacao[] = [];
  const sinais: SinalVerificacao[] = [];

  if (!hasValidSyntax(email)) {
    return { status: "invalid", motivos: ["sintaxe-invalida"], sinais, dominio };
  }

  const clay = clayEmailStatus(contact.custom ?? {});
  if (clay?.verdict === "invalid") motivos.push("clay-invalid");
  else if (clay?.verdict === "risky") motivos.push("clay-risky");
  else if (clay && clay.verdict === null) sinais.push("clay-status-desconhecido");

  const dns = await ctx.domains.check(dominio);
  if (dns === "inexistente") motivos.push("dominio-inexistente");
  else if (dns === "null-mx") motivos.push("dominio-null-mx");
  else if (dns === "so-a") motivos.push("dominio-sem-mx-so-a");
  else if (dns === "sem-resposta") motivos.push("dns-sem-resposta");

  if (isRoleEmail(email)) motivos.push("email-de-funcao");
  if (ctx.bounceDomains.has(dominio)) motivos.push("dominio-com-bounce");

  if (PERSONAL_EMAIL_DOMAINS.has(dominio)) sinais.push("dominio-pessoal");
  else if (contact.dominio && !domainsMatch(dominio, contact.dominio)) sinais.push("dominio-diferente-da-empresa");

  const invalid: MotivoVerificacao[] = ["clay-invalid", "dominio-inexistente", "dominio-null-mx"];
  const status = motivos.some((m) => invalid.includes(m)) ? "invalid" : motivos.length > 0 ? "risky" : "ok";
  return { status, motivos, sinais, dominio, dns };
}

const SEVERITY: Record<VerificationStatus, number> = { unverified: -1, ok: 0, risky: 1, invalid: 2 };

/**
 * Só rebaixa: o status final é o mais severo entre o atual e o da verificação
 * grátis. `ok` atual (que hoje veio de --assume-ok) não protege de nada.
 */
export function combineVerification(
  current: VerificationStatus,
  gratis: VerificacaoGratis["status"],
): VerificationStatus {
  return SEVERITY[current] > SEVERITY[gratis] ? current : gratis;
}

/** Texto curto para `custom.verificacao_motivo` (sem e-mail, só códigos). */
export function formatMotivo(result: VerificacaoGratis, date: Date): string {
  const parts = [...result.motivos, ...result.sinais.map((s) => `sinal:${s}`)];
  const detalhe = parts.length > 0 ? parts.join(", ") : "mx ok";
  return `gratis ${date.toISOString().slice(0, 10)}: ${result.status} (${detalhe})`;
}

/** Executa `fn` sobre `items` com no máximo `limit` em paralelo, preservando a ordem. */
export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}
