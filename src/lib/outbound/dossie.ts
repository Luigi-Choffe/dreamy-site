import { createHash } from "node:crypto";
import { normalizeEmpresa } from "./ops-core";
import { ganchoDaPesquisa, noticiaRecente } from "./pesquisa";
import type { Company, Contact, Pesquisa } from "./types";

/**
 * Dossiê por lead (PRD-PROSPECT §6.2). Módulo PURO: junta o que o Clay trouxe
 * sobre a pessoa e a empresa em fatos curtos, cada um com o campo de origem
 * (`fonte`), que é o que deixa o revisor conferir a carta.
 *
 * Regra dura de privacidade (ADR-026): o dossiê é o ÚNICO material que segue
 * para a redação da carta, então nenhum fato sai daqui com e-mail, telefone,
 * URL ou sobrenome do contato. A redação roda em todo texto livre antes de o
 * fato existir; não há caminho que devolva o valor cru.
 *
 * Fora dos fatos, de propósito:
 * - `abertura`, `gancho`, `frase_colegas`: copy de campanhas antigas (hipótese de
 *   dor ou interpretação escrita por redator), não dado da pessoa. Como fato,
 *   deixariam a carta afirmar um palpite e repetir a mesma abertura entre colegas;
 * - `connections`, `jobs count`: números sem conteúdo para uma carta;
 * - `full name`, `country`, `cesta`, `toque_previo` e afins: identificação ou
 *   controle interno.
 */

export interface DossieFato {
  /** Estável e legível ("sobre", "perfil-2", "empresa-descricao"): é o que a carta cita em `fatosUsados`. */
  id: string;
  /** Campo de origem ("custom.summary", "company.descricao"). */
  fonte: string;
  /** Texto já redigido. */
  texto: string;
  /** Só fato de pesquisa: data do fato (AAAA-MM-DD ou AAAA-MM), de qualquer fonte que tenha data. */
  data?: string;
  /** Fato datado (notícia, post da página, site): dos últimos 12 meses. Fato antigo não é "recente". */
  recente?: boolean;
  /** O gancho principal da pesquisa da empresa (`ganchoDaPesquisa`): o fato que a carta deve usar. */
  gancho?: true;
}

export interface Dossie {
  contactId: string;
  primeiroNome: string;
  cargo: string;
  empresa: string;
  fatos: DossieFato[];
  /** Primeiros nomes dos colegas da mesma empresa na lista. */
  colegas: string[];
  /** Hash do conteúdo: mudou o dado, muda o hash (a carta guarda o que usou). */
  hash: string;
}

/** Um fato só conta como material de carta com este tanto de palavras. */
export const PALAVRAS_FATO_FORTE = 8;
/** Abaixo disto o lead vai para a fila "sem gancho". */
export const MIN_FATOS_FORTES = 2;
/** Teto de fatos extraídos de um único campo JSON (enrich person, company table data). */
const MAX_FATOS_POR_JSON = 8;

/* ─── Texto ───────────────────────────────────────────────────────────────── */

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "");
}

function chave(s: string): string {
  return semAcento(s).toLowerCase().trim();
}

export function contarPalavras(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

/** Palavras com letra ou número: separador solto ("-", "|") de headline não conta como conteúdo. */
function palavrasDeConteudo(s: string): number {
  return s.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t)).length;
}

const LIXO = new Set([
  "n/a",
  "na",
  "n.a",
  "null",
  "none",
  "nil",
  "undefined",
  "nan",
  "response",
  "unknown",
  "not found",
  "not available",
  "no data",
  "no results",
  "error",
  "sem informacao",
  "sem dados",
  "nao informado",
  "nao encontrado",
  "nao disponivel",
  "true",
  "false",
]);

/** Vazio, marcador de ausência ("N/A", "null", "Response") ou texto sem nenhuma letra. */
export function ehLixo(valor: string | undefined | null): boolean {
  if (valor === undefined || valor === null) return true;
  const t = chave(String(valor)).replace(/[.!?:;,]+$/g, "");
  if (t === "") return true;
  if (!/\p{L}/u.test(t)) return true;
  return LIXO.has(t);
}

/** HTML e entidades fora, chaves de embrulho fora, tudo em uma linha. */
function limparTexto(raw: string): string {
  let s = raw
    .replace(/<[^>]{0,80}>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
  // O Clay às vezes devolve o valor embrulhado: "{Diretora de controladoria na X}".
  const embrulho = s.match(/^\{([^{}]*)\}$/);
  if (embrulho) s = (embrulho[1] ?? "").trim();
  return s;
}

/**
 * Vida pessoal fora (Lei de PII do MORK): headline e "Sobre" às vezes trazem filho,
 * cônjuge, religião. Corta o trecho (separado por "|", "•", ponto ou quebra) que
 * menciona família ou vida pessoal; o resto do texto profissional fica.
 */
const VIDA_PESSOAL =
  /\b(filh[oa]s?|esposa|esposo|marido|noiv[oa]|casad[oa]|pai d[eao]s?|m[aã]e d[eao]s?|fam[ií]lia|netos?|deus|f[eé] em|crist[aã]o?|evang[eé]lic[oa]|cat[oó]lic[oa]|father of|mother of|husband|wife|son of|daughter|dad of|mom of|proud (dad|mom|father|mother)|married)\b/iu;

export function semVidaPessoal(texto: string): string {
  if (!VIDA_PESSOAL.test(texto)) return texto;
  return texto
    .split(/(?<=[.!?])\s+|\s*[|•·]\s*|\n+/u)
    .filter((trecho) => trecho.trim() !== "" && !VIDA_PESSOAL.test(trecho))
    .join(" | ")
    .trim();
}

/** Item cortado na origem ou com resto de JSON (`{"1":"...`, `Expertise in c...`) não é fato. */
export function itemTruncadoOuQuebrado(texto: string): boolean {
  const t = texto.trim();
  return /[{}]|"\s*:|\\"/.test(t) || /(\.\.\.|…)$/.test(t);
}

/** Nomes de coluna aceitos para cada dado (planilha do Clay; ver docs/CLAY-PLANILHA.md). */
export const ALIASES_SOBRE = ["summary", "about", "sobre", "linkedin about", "linkedin summary", "bio"] as const;
export const ALIASES_ESTADO = ["state or province", "state", "estado", "uf", "region"] as const;
export const ALIASES_INICIO_CARGO = [
  "current job start date",
  "job start date",
  "start date",
  "tempo de casa",
] as const;
export const ALIASES_POST = ["person recent post", "recent post", "post recente"] as const;
export const ALIASES_NOTICIA = ["company news", "recent news", "noticia", "noticia recente"] as const;

/* ─── Redação (PII) ───────────────────────────────────────────────────────── */

const PARTICULAS = new Set(["de", "da", "do", "dos", "das", "e", "di", "del", "della", "la", "van", "von"]);

interface NomeDoContato {
  primeiro: string;
  /** Tokens de sobrenome normalizados (sem acento, minúsculos), sem partículas. */
  sobrenomes: Set<string>;
}

function tokensDeNome(s: string | undefined): string[] {
  return (s ?? "").match(/[\p{L}\p{M}]+/gu) ?? [];
}

function nomeDoContato(contact: Contact): NomeDoContato {
  const nomeTokens = tokensDeNome(contact.nome);
  const primeiro = nomeTokens[0] ?? "";
  const primeiroKey = chave(primeiro);
  const candidatos = [
    ...nomeTokens.slice(1),
    ...tokensDeNome(contact.sobrenome),
    ...tokensDeNome(contact.custom?.["full name"]),
  ];
  const sobrenomes = new Set<string>();
  for (const token of candidatos) {
    const k = chave(token);
    if (k.length < 3 || PARTICULAS.has(k) || k === primeiroKey) continue;
    sobrenomes.add(k);
  }
  return { primeiro, sobrenomes };
}

function ehAno(bloco: string): boolean {
  return /^(19|20)\d{2}$/.test(bloco);
}

/** Sequência de dígitos com cara de telefone (e não de intervalo de anos). */
function pareceTelefone(trecho: string): boolean {
  const digitos = trecho.replace(/\D/g, "");
  const blocos = trecho.match(/\d+/g) ?? [];
  if (blocos.length > 0 && blocos.every(ehAno)) return false;
  // Número com separador de milhar ("1.200.000.000") não é telefone.
  if (/^\d{1,3}(\.\d{3})+$/.test(trecho.trim())) return false;
  if (digitos.length >= 10 && digitos.length <= 13) return true;
  return /^\d{4,5}-\d{4}$/.test(trecho.trim());
}

function redigirContatos(texto: string): string {
  return texto
    .replace(/\S*@\S*/g, " ")
    .replace(/(?:https?:\/\/|www\.)\S+/gi, " ")
    .replace(/\b(?:[a-z0-9-]+\.)*(?:linkedin\.com|lnkd\.in)(?:\/\S*)?/gi, " ")
    .replace(/[+(]?\d[\d\s().-]{6,}\d/g, (m) => (pareceTelefone(m) ? " " : m));
}

/**
 * Tira o sobrenome do contato. Ocorrência com inicial maiúscula sai em qualquer
 * lugar; em minúscula só sai quando está colada ao nome ("joão vieira de
 * oliveira"), para não comer palavra comum que coincide com sobrenome ("costa
 * leste", "campos de atuação").
 */
function redigirSobrenome(texto: string, nome: NomeDoContato): string {
  if (nome.sobrenomes.size === 0) return texto;
  const partes = texto.split(/([\p{L}\p{M}]+)/u);
  const primeiroKey = chave(nome.primeiro);
  let emNome = false;
  let particulasPendentes: number[] = [];
  for (let i = 1; i < partes.length; i += 2) {
    const token = partes[i] as string;
    const separador = partes[i - 1] ?? "";
    if (i > 1 && !/^\s+$/.test(separador)) {
      emNome = false;
      particulasPendentes = [];
    }
    const k = chave(token);
    const maiuscula = token[0] !== token[0]?.toLowerCase();
    if (nome.sobrenomes.has(k) && (maiuscula || emNome)) {
      for (const j of particulasPendentes) partes[j] = "";
      partes[i] = "";
      particulasPendentes = [];
      emNome = true;
    } else if (emNome && PARTICULAS.has(k)) {
      particulasPendentes.push(i);
    } else {
      emNome = primeiroKey !== "" && k === primeiroKey;
      particulasPendentes = [];
    }
  }
  return partes.join("");
}

function arrumar(texto: string): string {
  return texto
    .replace(/\(\s*\)|\[\s*\]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/^[\s,;:|·\-]+|[\s,;:|·\-]+$/g, "")
    .trim();
}

/** Redação completa de um texto livre: contatos, URLs e sobrenome fora. */
export function redigirTexto(raw: string, contact: Contact): string {
  return arrumar(redigirSobrenome(redigirContatos(limparTexto(raw)), nomeDoContato(contact)));
}

/** Para campo estruturado (cidade, porte, setor): só contatos e URLs. O valor não é nome de pessoa. */
function redigirEstruturado(raw: string): string {
  return arrumar(redigirContatos(limparTexto(raw)));
}

/* ─── JSON vindo do Clay ──────────────────────────────────────────────────── */

/** Aceita JSON válido e a forma solta `{"1":"..."}, {"2":"..."}` que o Clay exporta. */
function parseJsonSolto(raw: string): unknown {
  const t = raw.trim();
  if (!t.startsWith("{") && !t.startsWith("[")) return undefined;
  for (const candidato of [t, `[${t}]`]) {
    try {
      return JSON.parse(candidato) as unknown;
    } catch {
      // tenta a próxima forma
    }
  }
  return undefined;
}

function folhasDeTexto(valor: unknown, saida: string[] = []): string[] {
  if (typeof valor === "string") saida.push(valor);
  else if (Array.isArray(valor)) for (const item of valor) folhasDeTexto(item, saida);
  else if (valor && typeof valor === "object") for (const item of Object.values(valor)) folhasDeTexto(item, saida);
  return saida;
}

/** Campos textuais que valem como fato, com o rótulo em português. Nome, URL e contato nunca entram. */
const CAMPOS_UTEIS: Record<string, string> = {
  headline: "Headline",
  summary: "Sobre",
  about: "Sobre",
  bio: "Sobre",
  description: "Descrição",
  title: "Cargo",
  job_title: "Cargo",
  position: "Cargo",
  occupation: "Cargo",
  current_title: "Cargo",
  industry: "Setor",
  specialties: "Especialidades",
  specialities: "Especialidades",
  tagline: "Slogan",
  skills: "Competências",
  degree: "Formação",
  field_of_study: "Formação",
  school: "Formação",
  founded: "Fundada em",
  founded_year: "Fundada em",
  size: "Porte",
  company_size: "Porte",
  employee_count: "Porte",
  headquarters: "Sede",
  locality: "Local",
};

function camposUteis(valor: unknown, saida: Array<{ rotulo: string; texto: string }> = []) {
  if (Array.isArray(valor)) {
    for (const item of valor) camposUteis(item, saida);
  } else if (valor && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor)) {
      const rotulo = CAMPOS_UTEIS[k.toLowerCase().replace(/[\s-]+/g, "_")];
      if (rotulo) {
        const texto =
          typeof v === "string" || typeof v === "number"
            ? String(v)
            : Array.isArray(v) && v.every((x) => typeof x === "string")
              ? v.join(", ")
              : "";
        if (texto.trim()) saida.push({ rotulo, texto });
        else camposUteis(v, saida);
      } else {
        camposUteis(v, saida);
      }
    }
  }
  return saida;
}

/** Lista numerada ("1. ...\n2. ...") vira itens; texto corrido vira um item só. */
function itensNumerados(raw: string): string[] {
  const itens = raw
    .split(/(?:^|\n)\s*\d{1,2}[.)]\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return itens.length > 0 ? itens : [raw];
}

/* ─── Montagem ────────────────────────────────────────────────────────────── */

function primeiroNomeDe(contact: Contact): string {
  return tokensDeNome(contact.nome)[0] ?? "";
}

function traduzirPorte(porte: string): string {
  return porte.replace(/\bemployees?\b/gi, "funcionários");
}

function hashDoDossie(d: Omit<Dossie, "hash">): string {
  return createHash("sha256").update(JSON.stringify(d), "utf8").digest("hex").slice(0, 16);
}

/**
 * Monta o dossiê redigido de um contato. `company` é a empresa casada por
 * domínio ou nome (muitos contatos não têm); `colegas` são os outros contatos
 * da mesma empresa na lista (só o primeiro nome sai); `pesquisa` é o que o
 * agente de pesquisa guardou sobre a empresa (site, notícias, página no
 * LinkedIn), que entra com o id do fato ("site-1", "noticia-2") e a fonte
 * `pesquisa.<fonte>`. O link fica no banco: não entra no dossiê.
 */
export function buildDossie(
  contact: Contact,
  company: Company | undefined,
  colegas: Contact[],
  pesquisa?: Pesquisa,
  agora: Date = new Date(),
  /** Meses para a notícia contar como recente (ajuste do THAO; padrão 12). */
  mesesNoticia?: number,
): Dossie {
  const custom = contact.custom ?? {};
  const fatos: DossieFato[] = [];
  const vistos = new Set<string>();

  const add = (id: string, fonte: string, texto: string): boolean => {
    if (ehLixo(texto)) return false;
    const k = chave(texto);
    if (vistos.has(k)) return false;
    vistos.add(k);
    fatos.push({ id, fonte, texto });
    return true;
  };
  const livre = (raw: string | undefined) => (raw === undefined || ehLixo(raw) ? "" : redigirTexto(raw, contact));
  const estruturado = (raw: string | undefined) => (raw === undefined || ehLixo(raw) ? "" : redigirEstruturado(raw));

  const empresa = estruturado(contact.empresa) || estruturado(company?.nome);
  const nomeTokens = new Set(
    [...tokensDeNome(contact.nome), ...tokensDeNome(contact.sobrenome), ...tokensDeNome(custom["full name"])].map(
      chave,
    ),
  );
  /** Texto que é só o nome da pessoa ou da empresa não é fato. */
  const soIdentificacao = (texto: string): boolean => {
    const tokens = tokensDeNome(texto).map(chave);
    if (tokens.length === 0) return true;
    if (tokens.every((t) => nomeTokens.has(t) || PARTICULAS.has(t))) return true;
    return normalizeEmpresa(texto) !== "" && normalizeEmpresa(texto) === normalizeEmpresa(empresa);
  };
  /** Texto curto que começa como o nome da empresa é só outra grafia dele ("Acme Cargo - Soluções" para "Acme"). */
  const outraGrafiaDaEmpresa = (texto: string): boolean => {
    if (contarPalavras(texto) >= PALAVRAS_FATO_FORTE) return false;
    const a = tokensDeNome(normalizeEmpresa(texto));
    const b = tokensDeNome(normalizeEmpresa(empresa));
    const n = Math.min(2, a.length, b.length);
    return n > 0 && a.slice(0, n).join(" ") === b.slice(0, n).join(" ");
  };

  // Cadastro: cargo e empresa também são fatos, para a carta poder dizer que os usou.
  const cargo = livre(contact.cargo);
  if (cargo) add("cargo", "contact.cargo", `Cargo: ${cargo}`);
  if (empresa) add("empresa", estruturado(contact.empresa) ? "contact.empresa" : "company.nome", `Empresa: ${empresa}`);

  // Pessoa
  // Primeira coluna presente entre os nomes que o Clay usa (docs/CLAY-PLANILHA.md §6).
  const primeiro = (chaves: readonly string[]): { chave: string; raw: string } | undefined => {
    for (const k of chaves) {
      const raw = custom[k];
      if (raw !== undefined && !ehLixo(raw)) return { chave: k, raw };
    }
    return undefined;
  };

  add("headline", "custom.headline", semVidaPessoal(livre(custom.headline)));
  const sobre = primeiro(ALIASES_SOBRE);
  if (sobre) add("sobre", `custom.${sobre.chave}`, semVidaPessoal(livre(sobre.raw)));

  // Tempo no cargo atual: ajuda a não confundir carreira com o emprego de hoje.
  const inicio = primeiro(ALIASES_INICIO_CARGO);
  if (inicio) add("inicio-cargo", `custom.${inicio.chave}`, `No cargo atual desde ${livre(inicio.raw)}`);

  // Post da pessoa e notícia da empresa vindos do Clay: fonte marcada para o revisor
  // aceitar "vi um post seu" e "vi uma notícia" só quando existirem de verdade.
  const post = primeiro(ALIASES_POST);
  if (post) add("post-1", `custom.post:${post.chave}`, semVidaPessoal(livre(post.raw)));
  const noticia = primeiro(ALIASES_NOTICIA);
  if (noticia) add("noticia-clay-1", `custom.noticia:${noticia.chave}`, livre(noticia.raw));

  const resumo = custom["summarize linkedin profile"];
  if (resumo !== undefined && !ehLixo(resumo)) {
    const json = parseJsonSolto(resumo);
    const itens = json !== undefined ? folhasDeTexto(json) : itensNumerados(resumo);
    let n = 0;
    for (const item of itens) {
      const texto = semVidaPessoal(livre(item));
      // Item cortado na origem ("Expertise i...") ou com resto de JSON não diz nada.
      if (palavrasDeConteudo(texto) < 3 || itemTruncadoOuQuebrado(item)) continue;
      if (add(`perfil-${n + 1}`, "custom.summarize linkedin profile", texto)) n += 1;
    }
  }

  const jsonOuTexto = (campo: "enrich person" | "company table data", prefixo: string) => {
    const raw = custom[campo];
    if (raw === undefined || ehLixo(raw)) return;
    const json = parseJsonSolto(raw);
    let n = 0;
    if (json !== undefined) {
      for (const { rotulo, texto } of camposUteis(json)) {
        if (n >= MAX_FATOS_POR_JSON) break;
        // Valor só numérico (ano de fundação, número de funcionários) vale aqui porque o rótulo dá o sentido.
        const numero = /^\d[\d.,\s-]*$/.test(texto.trim());
        const limpo = numero ? texto.trim() : livre(texto);
        if (limpo === "" || (!numero && soIdentificacao(limpo))) continue;
        if (add(`${prefixo}-${n + 1}`, `custom.${campo}`, `${rotulo}: ${limpo}`)) n += 1;
      }
      return;
    }
    // JSON quebrado é lixo; texto corrido só vale se disser algo além do nome.
    if (/^\s*[{[]/.test(raw)) return;
    const limpo = livre(raw);
    if (contarPalavras(limpo) < 4 || soIdentificacao(limpo) || soIdentificacao(limparTexto(raw))) return;
    if (outraGrafiaDaEmpresa(limpo)) return;
    add(`${prefixo}-1`, `custom.${campo}`, limpo);
  };
  jsonOuTexto("enrich person", "pessoa");

  const cidade = estruturado(custom.city);
  const chaveEstado = ALIASES_ESTADO.find((k) => custom[k] !== undefined && !ehLixo(custom[k]));
  const estado = chaveEstado ? estruturado(custom[chaveEstado]) : "";
  const onde = [cidade, estado].filter((p, i, all) => p !== "" && all.indexOf(p) === i);
  if (onde.length > 0) {
    const fonte = [cidade ? "custom.city" : "", estado ? `custom.${chaveEstado}` : ""].filter(Boolean).join(", ");
    add("local", fonte, `Baseado em ${onde.join(", ")}`);
  }

  // Empresa
  add("empresa-descricao", "company.descricao", livre(company?.descricao));
  const setor = estruturado(company?.industria);
  if (setor) add("empresa-setor", "company.industria", `Setor: ${setor}`);
  else if (estruturado(contact.industria))
    add("empresa-setor", "contact.industria", `Setor: ${estruturado(contact.industria)}`);
  const porte = estruturado(company?.porte);
  if (porte) add("empresa-porte", "company.porte", `Porte: ${traduzirPorte(porte)}`);
  else if (estruturado(contact.porte))
    add("empresa-porte", "contact.porte", `Porte: ${traduzirPorte(estruturado(contact.porte))}`);
  const local = estruturado(company?.local);
  if (local) add("empresa-local", "company.local", `Local da empresa: ${local}`);

  const doContatoOuEmpresa = (campo: string): { fonte: string; raw: string } | undefined => {
    if (custom[campo] !== undefined && !ehLixo(custom[campo]))
      return { fonte: `custom.${campo}`, raw: custom[campo] as string };
    const daEmpresa = company?.custom?.[campo];
    if (daEmpresa !== undefined && !ehLixo(daEmpresa)) return { fonte: `company.custom.${campo}`, raw: daEmpresa };
    return undefined;
  };
  const segmento = doContatoOuEmpresa("segmento");
  if (segmento) add("empresa-segmento", segmento.fonte, `Segmento: ${redigirEstruturado(segmento.raw)}`);
  const contexto = doContatoOuEmpresa("segmento_motivo");
  if (contexto) add("empresa-contexto", contexto.fonte, livre(contexto.raw));
  const notas = doContatoOuEmpresa("notas_enriquecimento");
  if (notas) add("empresa-notas", notas.fonte, livre(notas.raw));
  jsonOuTexto("company table data", "empresa-dados");

  // Pesquisa da empresa: mesma redação de PII de todo texto livre, link fora. A fonte
  // fica ("pesquisa.site", "pesquisa.linkedin-empresa") para a carta dizer "vi no site
  // de vocês" e não "vi uma notícia"; a data vale para qualquer fonte que tenha.
  const gancho = ganchoDaPesquisa(pesquisa);
  for (const fato of pesquisa?.fatos ?? []) {
    const texto = livre(fato.texto);
    if (texto === "" || soIdentificacao(texto)) continue;
    if (ehLixo(texto) || vistos.has(chave(texto))) continue;
    vistos.add(chave(texto));
    fatos.push({
      id: fato.id,
      fonte: `pesquisa.${fato.fonte}`,
      texto,
      ...(fato.data ? { data: fato.data, recente: noticiaRecente(fato.data, agora, mesesNoticia) } : {}),
      ...(gancho && fato.id === gancho.id ? { gancho: true as const } : {}),
    });
  }

  const colegasNomes: string[] = [];
  for (const colega of colegas) {
    if (colega.id === contact.id) continue;
    const nome = primeiroNomeDe(colega);
    if (nome !== "" && !colegasNomes.includes(nome)) colegasNomes.push(nome);
  }

  const base = {
    contactId: contact.id,
    primeiroNome: primeiroNomeDe(contact),
    cargo,
    empresa,
    fatos,
    colegas: colegasNomes,
  };
  return { ...base, hash: hashDoDossie(base) };
}

/**
 * Fatos de cadastro (cargo, empresa, cidade, setor, porte, segmento): o rótulo
 * infla a contagem de palavras ("Local da empresa: São Paulo, São Paulo, Brazil")
 * e nenhum deles é motivo para escrever. Nunca contam como fato forte.
 */
const FATOS_DE_CADASTRO: ReadonlySet<string> = new Set([
  "cargo",
  "empresa",
  "local",
  "empresa-setor",
  "empresa-porte",
  "empresa-local",
  "empresa-segmento",
]);

export function ehFatoForte(fato: DossieFato): boolean {
  return !FATOS_DE_CADASTRO.has(fato.id) && palavrasDeConteudo(fato.texto) >= PALAVRAS_FATO_FORTE;
}

/** Fatos com corpo suficiente para sustentar uma carta. */
export function fatosFortes(dossie: Dossie): DossieFato[] {
  return dossie.fatos.filter(ehFatoForte);
}

/** Sem ao menos 2 fatos com 8+ palavras não há motivo real: o lead vai para a fila "sem gancho". */
export function dossieFraco(dossie: Dossie): boolean {
  return fatosFortes(dossie).length < MIN_FATOS_FORTES;
}

/**
 * Acha os fatos a que uma referência de `fatosUsados` aponta. Aceita o id do
 * fato ("sobre") e também o campo de origem, que é como uma carta escrita em
 * sessão costuma citar: "summary", "custom.summary", "empresa.descricao",
 * "empresa.custom.notas_enriquecimento". Um campo pode render vários fatos
 * (o resumo do perfil rende um por item). Vazio quando nada casa.
 */
export function resolverFato(ref: string, dossie: Dossie): string[] {
  const r = ref.trim();
  if (dossie.fatos.some((f) => f.id === r)) return [r];
  const alvo = r
    .toLowerCase()
    .replace(/^empresa\./, "company.")
    .replace(/^contato\./, "contact.");
  if (alvo === "") return [];
  const cauda = alvo.split(".").pop() ?? alvo;
  const ids: string[] = [];
  for (const f of dossie.fatos) {
    const fontes = f.fonte.toLowerCase().split(", ");
    if (fontes.some((fonte) => fonte === alvo || fonte.endsWith(`.${cauda}`))) ids.push(f.id);
  }
  return ids;
}

/** `fatosUsados` em forma canônica: ids do dossiê, sem repetir. O que não casa com fato nenhum fica como veio, para o revisor acusar. */
export function normalizarFatosUsados(refs: readonly string[], dossie: Dossie): string[] {
  const out: string[] = [];
  for (const ref of refs) {
    const ids = resolverFato(ref, dossie);
    for (const id of ids.length > 0 ? ids : [ref.trim()]) if (id !== "" && !out.includes(id)) out.push(id);
  }
  return out;
}
