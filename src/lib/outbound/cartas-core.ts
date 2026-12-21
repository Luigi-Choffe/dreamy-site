import { chaveDaCartaImportada, type ArquivoDeCartas, type CartaImportada } from "./carta";
import { buildDossie, dossieFraco, type Dossie } from "./dossie";
import { normalizeEmpresa } from "./ops-core";
import { pesquisaDoContato } from "./pesquisa";
import {
  aplicarRevisao,
  moldeDoLote,
  revisar,
  type MoldeDoLote,
  type OpcoesDeMolde,
  type OpcoesDeRevisao,
  type Revisao,
} from "./revisor";
import type { Company, Contact, Enrollment, Letter, Pesquisa } from "./types";

/**
 * Núcleo PURO da CLI `outbound:cartas`: quem entra num lote, dossiê a partir
 * das coleções do store, revisão do lote inteiro e mescla idempotente. Sem
 * I/O: recebe as coleções e devolve o que gravar. Nada aqui toca enrollments,
 * sends ou qualquer coleção do motor de envio.
 */

function chave(s: string | undefined): string {
  return (s ?? "")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[\s_-]+/g, " ")
    .trim();
}

/** Empresa do contato: por domínio quando ele tem, senão pelo nome normalizado. Muitos contatos não casam. */
export function empresaDoContato(contact: Contact, companies: readonly Company[]): Company | undefined {
  const dominio = contact.dominio?.trim().toLowerCase();
  if (dominio) {
    const porDominio = companies.find((c) => c.dominio === dominio);
    if (porDominio) return porDominio;
  }
  const nome = normalizeEmpresa(contact.empresa);
  if (nome === "") return undefined;
  return companies.find((c) => normalizeEmpresa(c.nome) === nome);
}

/** Outros contatos ATIVOS da mesma empresa, na ordem da lista. */
export function colegasDoContato(contact: Contact, contacts: readonly Contact[]): Contact[] {
  const empresa = normalizeEmpresa(contact.empresa);
  if (empresa === "") return [];
  return contacts.filter(
    (c) => c.id !== contact.id && c.status === "active" && normalizeEmpresa(c.empresa) === empresa,
  );
}

/** `pesquisas` (opcional): fatos de site e notícia guardados por domínio; a empresa do contato entra no dossiê. */
export function dossieDoContato(
  contact: Contact,
  contacts: readonly Contact[],
  companies: readonly Company[],
  pesquisas: readonly Pesquisa[] = [],
  /** Meses para notícia recente (ajuste do THAO); ausente = 12. */
  mesesNoticia?: number,
): Dossie {
  const company = empresaDoContato(contact, companies);
  return buildDossie(
    contact,
    company,
    colegasDoContato(contact, contacts),
    pesquisaDoContato(contact, company, pesquisas),
    new Date(),
    mesesNoticia,
  );
}

/** `--segmento`: casa com o segmento ou a indústria do contato ou da empresa (sem acento, caixa e hífen). */
export function casaSegmento(contact: Contact, company: Company | undefined, segmento: string): boolean {
  const alvo = chave(segmento);
  if (alvo === "") return true;
  return [contact.custom?.segmento, contact.industria, company?.custom?.segmento, company?.industria].some(
    (v) => chave(v) === alvo,
  );
}

export interface Candidato {
  contact: Contact;
  dossie: Dossie;
}

export interface Selecao {
  /** Recebem carta neste lote (até o limite). */
  entram: Candidato[];
  /** Dossiê fraco: fila "sem gancho", resultado honesto e não erro. */
  semGancho: Candidato[];
  /** Ficaram de fora só por causa do `--limite`. */
  alemDoLimite: number;
  /** Já têm carta neste lote, ou carta aprovada ou enviada em outro. */
  jaComCarta: number;
}

/**
 * Quem recebe carta: contato ativo, que nunca foi inscrito em campanha (quem
 * está ou esteve no molde não entra no piloto) e que ainda não tem carta.
 */
export function selecionarCandidatos(input: {
  contacts: readonly Contact[];
  companies: readonly Company[];
  enrollments: readonly Enrollment[];
  letters: readonly Letter[];
  lote: string;
  segmento?: string;
  limite?: number;
  /** Pesquisa das empresas (coleção `pesquisas`): fato de site ou notícia pode tirar o lead da fila "sem gancho". */
  pesquisas?: readonly Pesquisa[];
}): Selecao {
  const inscritos = new Set(input.enrollments.map((e) => e.contactId));
  const comCarta = new Set(
    input.letters
      .filter((l) => l.lote === input.lote || l.status === "aprovada" || l.status === "enviada")
      .map((l) => l.contactId),
  );
  const out: Selecao = { entram: [], semGancho: [], alemDoLimite: 0, jaComCarta: 0 };
  const limite = input.limite ?? Number.POSITIVE_INFINITY;
  for (const contact of input.contacts) {
    if (contact.status !== "active" || inscritos.has(contact.id)) continue;
    const company = empresaDoContato(contact, input.companies);
    if (input.segmento && !casaSegmento(contact, company, input.segmento)) continue;
    if (comCarta.has(contact.id)) {
      out.jaComCarta += 1;
      continue;
    }
    const dossie = buildDossie(
      contact,
      company,
      colegasDoContato(contact, input.contacts),
      pesquisaDoContato(contact, company, input.pesquisas ?? []),
    );
    if (dossieFraco(dossie)) out.semGancho.push({ contact, dossie });
    else if (out.entram.length < limite) out.entram.push({ contact, dossie });
    else out.alemDoLimite += 1;
  }
  return out;
}

export interface ResultadoDaRevisao {
  letter: Letter;
  revisao?: Revisao;
  /** Carta cujo contato sumiu da base: não dá para conferir fato nenhum. */
  semDossie?: boolean;
}

/** O molde do lote inteiro, com o primeiro nome de cada lead vindo do dossiê. */
export function moldeDasCartas(
  doLote: readonly Letter[],
  dossies: ReadonlyMap<string, Dossie>,
  opts: OpcoesDeMolde = {},
): MoldeDoLote {
  return moldeDoLote(doLote, (contactId) => dossies.get(contactId)?.primeiroNome, opts);
}

/**
 * Revisa as cartas `alvo` contra TODAS as do lote (`doLote`, que inclui as
 * alvo). Carta parecida reprova dos dois lados: não existe "a original".
 * Aprovada e enviada entram na comparação mas não são mexidas. O molde é medido
 * no lote inteiro (`opts.molde` já medido vale sobre a medição daqui).
 */
export function revisarCartas(
  alvo: readonly Letter[],
  doLote: readonly Letter[],
  dossies: ReadonlyMap<string, Dossie>,
  opts: OpcoesDeRevisao & { teto?: OpcoesDeMolde["teto"] } = {},
): ResultadoDaRevisao[] {
  const { teto, ...resto } = opts;
  const molde = resto.molde ?? moldeDasCartas(doLote, dossies, teto === undefined ? {} : { teto });
  opts = { ...resto, molde };
  return alvo.map((letter) => {
    if (letter.status === "aprovada" || letter.status === "enviada") return { letter };
    const dossie = dossies.get(letter.contactId);
    if (!dossie) {
      return {
        semDossie: true,
        letter: {
          ...letter,
          status: "reprovada",
          notaFinal: 0,
          notas: {
            fato: 0,
            humanidade: 0,
            semelhanca: 0,
            lint: ["contato não está mais na base: sem dossiê para conferir"],
          },
        },
      };
    }
    // Colegas = outros leads do lote na mesma empresa: entre eles a abertura não pode repetir.
    const empresa = normalizeEmpresa(dossie.empresa);
    const colegas = new Set<string>();
    if (empresa !== "") {
      for (const outra of doLote) {
        if (outra.contactId === letter.contactId) continue;
        if (normalizeEmpresa(dossies.get(outra.contactId)?.empresa) === empresa) colegas.add(outra.contactId);
      }
    }
    const revisao = revisar(letter, dossie, doLote, { ...opts, colegas });
    return { letter: aplicarRevisao(letter, revisao), revisao };
  });
}

export interface Mescla {
  rows: Letter[];
  novas: number;
  substituidas: number;
  /** Cartas novas ignoradas porque a anterior já foi aprovada, enviada ou avaliada pelo Luigi. */
  preservadas: Letter[];
}

function mesmoTexto(a: Letter, b: Letter): boolean {
  return (
    a.toques.length === b.toques.length &&
    a.toques.every((t, i) => t.assunto === b.toques[i]?.assunto && t.corpo === b.toques[i]?.corpo)
  );
}

/**
 * A marca de simulada só sobe, nunca desce (falha C4 da auditoria de 2026-12-09):
 * reimportar um arquivo de calibragem sem `--simulada` não pode transformar carta
 * de calibragem, escrita para lead da base antiga, em carta aprovável e enviável.
 * Vale para a carta substituída e para a carta nova que entra num lote que já tem
 * carta simulada (lote de calibragem continua sendo de calibragem).
 */
function marcaDeSimulada(simulada: boolean): { simulada?: true } {
  return simulada ? { simulada: true } : {};
}

/**
 * Encaixa cartas novas no que já existe. Reimportar ou regerar substitui a
 * anterior no lugar, a não ser que ela já tenha sido aprovada ou enviada:
 * decisão humana não é sobrescrita por máquina.
 *
 * A nota do Calibrador (`avaliacao`, `avaliacoes` e a escolha do par em `escolhasPar`, de qualquer avaliador) também é decisão humana: se o texto é o
 * mesmo, a carta nova entra (com atributos atualizados; a marca de simulada só sobe) e
 * a nota fica; se o texto mudou, a nota era de outra carta e a antiga é mantida.
 *
 * `chave` diz o que é "a mesma carta" dentro do lote:
 * - "contato" (geração): uma carta por lead;
 * - "estrategia" (importação): uma por lead e estratégia, porque um arquivo de
 *   piloto traz várias versões do mesmo lead para comparar. Carta de par conta
 *   também o par e a variante: as duas do par podem ter a mesma estratégia.
 */
export function mesclarLetters(
  existentes: readonly Letter[],
  novas: readonly Letter[],
  chave: "contato" | "estrategia" = "contato",
): Mescla {
  const rows = [...existentes];
  const out: Mescla = { rows, novas: 0, substituidas: 0, preservadas: [] };
  const lotesSimulados = new Set(existentes.filter((l) => l.simulada === true).map((l) => l.lote));
  for (const nova of novas) {
    // Carta de par é "a mesma" só no mesmo par e na mesma variante; carta sem par nunca casa com carta de par.
    const i = rows.findIndex(
      (l) =>
        l.lote === nova.lote &&
        l.contactId === nova.contactId &&
        (chave === "contato" ||
          (l.estrategia === nova.estrategia &&
            (l.par ?? "") === (nova.par ?? "") &&
            (l.variante ?? "") === (nova.variante ?? ""))),
    );
    const atual = i >= 0 ? rows[i] : undefined;
    if (atual === undefined) {
      rows.push({ ...nova, ...marcaDeSimulada(nova.simulada === true || lotesSimulados.has(nova.lote)) });
      out.novas += 1;
    } else if (atual.status === "aprovada" || atual.status === "enviada") {
      out.preservadas.push(nova);
    } else if (
      atual.avaliacao ||
      Object.keys(atual.avaliacoes ?? {}).length > 0 ||
      Object.keys(atual.escolhasPar ?? {}).length > 0 ||
      Object.keys(atual.escolhasRapidas ?? {}).length > 0
    ) {
      // As escolhas rápidas ("qual assunto abriria", "ideia preferida") guardam o ÍNDICE na lista da carta:
      // só valem se a lista de assuntos e a de ideias continuam as mesmas. Antes a reimportação nem as
      // contava como nota e as apagava, dos dois avaliadores.
      const mesmasListas =
        JSON.stringify(atual.assuntosAlternativos ?? []) === JSON.stringify(nova.assuntosAlternativos ?? []) &&
        JSON.stringify(atual.ideias ?? []) === JSON.stringify(nova.ideias ?? []);
      const temEscolhas = Object.keys(atual.escolhasRapidas ?? {}).length > 0;
      if (mesmoTexto(atual, nova) && (!temEscolhas || mesmasListas)) {
        rows[i] = {
          ...nova,
          id: atual.id,
          ...(atual.avaliacao ? { avaliacao: atual.avaliacao } : {}),
          ...(atual.avaliacoes ? { avaliacoes: atual.avaliacoes } : {}),
          ...(atual.escolhasPar ? { escolhasPar: atual.escolhasPar } : {}),
          ...(atual.escolhasRapidas ? { escolhasRapidas: atual.escolhasRapidas } : {}),
          ...marcaDeSimulada(atual.simulada === true || nova.simulada === true),
        };
        out.substituidas += 1;
      } else {
        out.preservadas.push(nova);
      }
    } else {
      rows[i] = { ...nova, id: atual.id, ...marcaDeSimulada(atual.simulada === true || nova.simulada === true) };
      out.substituidas += 1;
    }
  }
  return out;
}

export interface ArquivoComOrigem {
  /** Nome do arquivo, para apontar o item em mensagens. */
  origem: string;
  arquivo: ArquivoDeCartas;
}

export interface LoteImportado {
  lote: string;
  model: string;
  cartas: Array<CartaImportada & { origem: string }>;
  rejeitadas: Array<{ origem: string; indice: number; contactId?: string; erro: string }>;
}

/**
 * Junta vários arquivos de UM lote (três redatores escrevendo em paralelo, por
 * exemplo). Arquivos de lotes diferentes não se misturam: erro, nada é importado.
 * O mesmo lead com a mesma estratégia em dois arquivos fica com o primeiro e o
 * segundo vai para `rejeitadas`.
 */
export function juntarArquivosDeCartas(arquivos: readonly ArquivoComOrigem[]): LoteImportado {
  const primeiro = arquivos[0];
  if (!primeiro) throw new Error("Nenhum arquivo de cartas para importar.");
  const lotes = [...new Set(arquivos.map((a) => a.arquivo.lote))];
  if (lotes.length > 1) {
    const detalhe = arquivos.map((a) => `${a.origem} é do lote "${a.arquivo.lote}"`).join("; ");
    throw new Error(`Os arquivos são de lotes diferentes (${detalhe}). Importe um lote por vez.`);
  }
  const out: LoteImportado = { lote: primeiro.arquivo.lote, model: primeiro.arquivo.model, cartas: [], rejeitadas: [] };
  const vistos = new Map<string, string>();
  for (const { origem, arquivo } of arquivos) {
    for (const r of arquivo.rejeitadas) out.rejeitadas.push({ origem, ...r });
    for (const carta of arquivo.cartas) {
      const chaveDaCarta = chaveDaCartaImportada(carta);
      const jaVeioDe = vistos.get(chaveDaCarta);
      if (jaVeioDe !== undefined) {
        out.rejeitadas.push({
          origem,
          indice: carta.indice,
          contactId: carta.contactId,
          erro: carta.par
            ? `par "${carta.par}" (variante ${carta.variante ?? "?"}) já veio em ${jaVeioDe}`
            : `contactId e estratégia já vieram em ${jaVeioDe}`,
        });
        continue;
      }
      vistos.set(chaveDaCarta, origem);
      out.cartas.push({ ...carta, origem });
    }
  }
  return out;
}

/**
 * PRD-PROSPECT §6.4: reprovou, reescreve UMA vez com os motivos do revisor;
 * reprovou de novo, a carta segue como está para a revisão do Luigi. Quem
 * escreve e quem avalia vêm de fora (a chamada de rede não mora aqui).
 */
export async function escreverComUmaReescrita(
  escrever: (correcoes?: string[]) => Promise<Letter>,
  avaliar: (letter: Letter) => Revisao,
): Promise<{ letter: Letter; revisao: Revisao; reescrita: boolean }> {
  const primeira = await escrever();
  const revisaoDaPrimeira = avaliar(primeira);
  if (revisaoDaPrimeira.aprovado) return { letter: primeira, revisao: revisaoDaPrimeira, reescrita: false };
  const segunda = await escrever(revisaoDaPrimeira.motivos);
  return { letter: segunda, revisao: avaliar(segunda), reescrita: true };
}
