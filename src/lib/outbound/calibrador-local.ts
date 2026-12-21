import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { lapidesQueValem, semOsDesfeitos, unirLapides } from "./calibragem-lapides";
import { montarLetter, parseArquivoDeCartas } from "./carta";
import { normalizarFatosUsados, type Dossie } from "./dossie";
import type { Ensinamento } from "./ensinar-core";
import { lerEstado, unirComOSalvo, type TemporadaDoc } from "./temporada";
import { AVALIADOR_PADRAO, type Contact, type Letter } from "./types";

/**
 * CALIBRADOR LOCAL: uma rodada de avaliação que roda inteira em arquivos deste
 * Mac, sem banco. Existe para a avaliação não parar quando o banco hospedado
 * está fora (cota do Neon, 2026-12-16) e para ela não gastar a cota à toa.
 *
 * `pnpm outbound:calibrador-local preparar --lote <lote>` monta a pasta
 * `.outbound/calibrador-local/` a partir do que o lote deixou em disco
 * (`.outbound/lotes/<lote>/cartas.json` e `dossies.json`). Com a pasta ativa, o
 * Calibrador lê e grava NELA: cartas, notas e a temporada do avaliador. Depois,
 * `subir` leva as notas para o banco e desliga o modo.
 *
 * A pasta é só do Calibrador: nenhum comando de envio, plano ou sync olha para
 * ela. As cartas são simuladas (nunca enviáveis) e os contatos são fichas
 * mínimas, excluídas e com e-mail de domínio reservado.
 */

export const PASTA_DO_CALIBRADOR_LOCAL = "calibrador-local";
const ARQUIVO_ATIVO = "ativo.json";
const ARQUIVO_DOSSIES = "dossies.json";

export interface CalibradorLocalAtivo {
  lote: string;
  preparadoEm: string;
  cartas: number;
}

export function pastaDoCalibradorLocal(outboundDir: string): string {
  return path.join(outboundDir, PASTA_DO_CALIBRADOR_LOCAL);
}

/** A pasta do Calibrador local, se o modo está ligado; senão `null` (vale o store normal). */
export function dirDoCalibradorLocal(outboundDir: string): string | null {
  const dir = pastaDoCalibradorLocal(outboundDir);
  return existsSync(path.join(dir, ARQUIVO_ATIVO)) ? dir : null;
}

export async function lerAtivo(dir: string): Promise<CalibradorLocalAtivo | null> {
  try {
    return JSON.parse(await fs.readFile(path.join(dir, ARQUIVO_ATIVO), "utf8")) as CalibradorLocalAtivo;
  } catch {
    return null;
  }
}

export async function ligar(dir: string, ativo: CalibradorLocalAtivo, dossies: readonly Dossie[]): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  // Une por contato: preparar outro lote não apaga o "por que esta carta" das cartas que já estavam lá.
  const todos = await dossiesLocais(dir);
  for (const d of dossies) todos.set(d.contactId, d);
  await fs.writeFile(path.join(dir, ARQUIVO_DOSSIES), JSON.stringify([...todos.values()], null, 2) + "\n", "utf8");
  await fs.writeFile(path.join(dir, ARQUIVO_ATIVO), JSON.stringify(ativo, null, 2) + "\n", "utf8");
}

const SUBPASTA_DE_ARQUIVO = "arquivo";

/**
 * Depois de subir: guarda a rodada local inteira numa subpasta datada (`arquivo/<data>/`) e deixa a pasta
 * limpa. NUNCA apaga nada. Sem isso, a pasta nunca era limpa e a próxima subida levava de novo as notas
 * antigas de outros lotes, por cima do que já tinha mudado no banco.
 */
export async function arquivar(dir: string, quando: Date): Promise<string> {
  const destino = path.join(dir, SUBPASTA_DE_ARQUIVO, quando.toISOString().replace(/[:.]/g, "-"));
  await fs.mkdir(destino, { recursive: true });
  for (const nome of await fs.readdir(dir)) {
    // O lock da pasta é de quem está rodando agora; o arquivo fica onde está.
    if (nome === SUBPASTA_DE_ARQUIVO || nome === ".lock") continue;
    await fs.rename(path.join(dir, nome), path.join(destino, nome));
  }
  return destino;
}

/** Desliga o modo sem apagar nada: o arquivo de ativação vira o recibo da subida. */
export async function desligar(dir: string, quando: Date): Promise<string> {
  const recibo = `subido-${quando.toISOString().replace(/[:.]/g, "-")}.json`;
  await fs.rename(path.join(dir, ARQUIVO_ATIVO), path.join(dir, recibo));
  return recibo;
}

/** Os dossiês guardados na preparação: o "por que esta carta" sem precisar da base inteira. */
export async function dossiesLocais(dir: string): Promise<Map<string, Dossie>> {
  try {
    const lidos = JSON.parse(await fs.readFile(path.join(dir, ARQUIVO_DOSSIES), "utf8")) as Dossie[];
    return new Map(lidos.map((d) => [d.contactId, d]));
  } catch {
    return new Map();
  }
}

/** Aceita `{ dossies: [...] }` (o que `pnpm outbound:cartas dossie` grava) ou a lista direta. */
export function lerDossiesDoLote(json: unknown): Dossie[] {
  const lista = Array.isArray(json) ? json : (json as { dossies?: unknown } | null)?.dossies;
  if (!Array.isArray(lista)) throw new Error("O arquivo de dossiês não tem a lista `dossies`.");
  return lista.filter(
    (d): d is Dossie => !!d && typeof (d as Dossie).contactId === "string" && Array.isArray((d as Dossie).fatos),
  );
}

export interface LoteLocal {
  lote: string;
  letters: Letter[];
  contacts: Contact[];
  dossies: Dossie[];
  rejeitadas: Array<{ indice: number; contactId?: string; erro: string }>;
}

const pedaco = (t: string) =>
  t
    .normalize("NFD")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 40);

/**
 * Id estável da carta local: preparar de novo não troca os ids (e as notas já dadas continuam valendo).
 * A estratégia só entra no id quando o lote traz DUAS cartas do mesmo lead que só diferem nela: aí, sem
 * ela, as duas teriam o mesmo id e a nota de uma cairia na outra.
 */
function idLocal(lote: string, contactId: string, par?: string, variante?: string, estrategia?: string): string {
  return ["local", lote, contactId, estrategia ? pedaco(estrategia) : undefined, par, variante]
    .filter(Boolean)
    .join(":");
}

/**
 * Monta o lote local com a MESMA leitura da importação (`parseArquivoDeCartas`,
 * `montarLetter`): cartas simuladas, uma ficha mínima por contato e os dossiês. Puro.
 */
export function montarLoteLocal(cartasJson: unknown, dossiesJson: unknown, agora: Date): LoteLocal {
  const arquivo = parseArquivoDeCartas(cartasJson);
  const todos = lerDossiesDoLote(dossiesJson);
  const porContato = new Map(todos.map((d) => [d.contactId, d]));
  const rejeitadas = [...arquivo.rejeitadas];
  const letters: Letter[] = [];
  const usados = new Map<string, Dossie>();
  // Quantas cartas dividem lead, par e variante: mais de uma, só a estratégia as separa.
  const doMesmoLead = new Map<string, number>();
  const lead = (c: (typeof arquivo.cartas)[number]) => [c.contactId, c.par ?? "", c.variante ?? ""].join("|");
  for (const c of arquivo.cartas) doMesmoLead.set(lead(c), (doMesmoLead.get(lead(c)) ?? 0) + 1);
  arquivo.cartas.forEach((carta, indice) => {
    const dossie = porContato.get(carta.contactId);
    if (!dossie) {
      rejeitadas.push({ indice, contactId: carta.contactId, erro: "sem dossiê local para este contato" });
      return;
    }
    usados.set(dossie.contactId, dossie);
    letters.push(
      montarLetter(
        { ...carta.conteudo, fatosUsados: normalizarFatosUsados(carta.conteudo.fatosUsados, dossie) },
        {
          id: idLocal(
            arquivo.lote,
            carta.contactId,
            carta.par,
            carta.variante,
            (doMesmoLead.get(lead(carta)) ?? 0) > 1 ? carta.conteudo.estrategia : undefined,
          ),
          lote: arquivo.lote,
          contactId: carta.contactId,
          dossieHash: dossie.hash,
          model: arquivo.model,
          atributos: carta.atributos,
          simulada: true,
          now: agora,
          ...(carta.par ? { par: carta.par, variante: carta.variante } : {}),
        },
      ),
    );
  });
  const contacts: Contact[] = [...usados.values()].map((d) => ({
    id: d.contactId,
    // Domínio reservado (RFC 2606): esta ficha nunca recebe e-mail.
    email: `${d.contactId}@calibrador-local.invalid`,
    nome: d.primeiroNome,
    cargo: d.cargo,
    empresa: d.empresa,
    custom: {},
    importBatchId: "calibrador-local",
    verification: "unverified",
    status: "excluded",
    excludedReason: "ficha mínima do Calibrador local (o contato de verdade está no banco)",
    createdAt: agora.toISOString(),
  }));
  return { lote: arquivo.lote, letters, contacts, dossies: [...usados.values()], rejeitadas };
}

/** O que a pessoa leu: os toques, na ordem. Nota dada a um texto não pode passar a apontar para outro. */
export function textoDaCarta(l: Pick<Letter, "toques">): string {
  return JSON.stringify(l.toques.map((t) => [t.id, t.assunto.trim(), t.corpo.trim()]));
}

/** A mesma carta em qualquer store: lote, contato, estratégia, par e variante (os ids diferem). */
const chaveDaCarta = (l: Letter) => [l.lote, l.contactId, l.estrategia ?? "", l.par ?? "", l.variante ?? ""].join("|");
/** Sem a estratégia: para achar a carta quando o rótulo da estratégia mudou e só há uma candidata. */
const chaveDoLead = (l: Letter) => [l.lote, l.contactId, l.par ?? "", l.variante ?? ""].join("|");

/** Nota, escolha ou LÁPIDE (o registro de que a pessoa desfez): tudo isso precisa subir. */
const temNota = (l: Letter) =>
  l.avaliacao !== undefined ||
  Object.keys(l.notasDesfeitas ?? {}).length > 0 ||
  Object.keys(l.avaliacoes ?? {}).length > 0 ||
  Object.keys(l.escolhasRapidas ?? {}).length > 0 ||
  Object.keys(l.escolhasPar ?? {}).length > 0;

/**
 * Por avaliador, vale o registro de carimbo (`em`) mais novo; no empate, o da origem. Antes a origem
 * (a pasta local) sempre ganhava, e uma nota local antiga passava por cima de uma mais nova do banco.
 */
function maisNovos<T extends { em: string }>(
  destino: Readonly<Record<string, T>> | undefined,
  origem: Readonly<Record<string, T>> | undefined,
  traduzir: (valor: T) => T = (v) => v,
): Record<string, T> {
  const juntos: Record<string, T> = { ...destino };
  for (const [quem, valor] of Object.entries(origem ?? {})) {
    const atual = juntos[quem];
    if (!atual || valor.em >= atual.em) juntos[quem] = traduzir(valor);
  }
  return juntos;
}

function comNotasDe(destino: Letter, origem: Letter | undefined, idNoDestino?: (id: string) => string): Letter {
  if (!origem) return destino;
  // O que um dos lados DESFEZ apaga o registro mais velho do outro: sem a lápide, a nota desfeita no modo
  // local voltava do banco na subida (a união só sabia somar).
  const lapides = unirLapides(destino.notasDesfeitas, origem.notasDesfeitas);
  const avaliacoes = semOsDesfeitos(maisNovos(destino.avaliacoes, origem.avaliacoes), lapides, "nota");
  const escolhas = semOsDesfeitos(maisNovos(destino.escolhasRapidas, origem.escolhasRapidas), lapides, "escolhas");
  // A escolha de par cita a OUTRA carta pelo id: na subida, o id local vira o id da carta do banco.
  const pares = semOsDesfeitos(
    maisNovos(destino.escolhasPar, origem.escolhasPar, (e) =>
      idNoDestino ? { ...e, contra: idNoDestino(e.contra) } : e,
    ),
    lapides,
    "par",
  );
  const legada =
    origem.avaliacao && (!destino.avaliacao || origem.avaliacao.em >= destino.avaliacao.em)
      ? origem.avaliacao
      : destino.avaliacao;
  // O campo antigo (`avaliacao`) é a nota do avaliador padrão: a lápide dele também a apaga.
  const desfeitaEm = lapides[AVALIADOR_PADRAO]?.nota;
  const avaliacao = legada && desfeitaEm !== undefined && legada.em <= desfeitaEm ? undefined : legada;
  const valem = lapidesQueValem(lapides, {
    nota: avaliacao ? { ...avaliacoes, [AVALIADOR_PADRAO]: avaliacoes[AVALIADOR_PADRAO] ?? avaliacao } : avaliacoes,
    escolhas,
    par: pares,
  });
  const {
    avaliacao: _a,
    avaliacoes: _as,
    escolhasRapidas: _e,
    escolhasPar: _p,
    notasDesfeitas: _l,
    ...semNotas
  } = destino;
  return {
    ...semNotas,
    ...(avaliacao ? { avaliacao } : {}),
    ...(Object.keys(avaliacoes).length > 0 ? { avaliacoes } : {}),
    ...(Object.keys(escolhas).length > 0 ? { escolhasRapidas: escolhas } : {}),
    ...(Object.keys(pares).length > 0 ? { escolhasPar: pares } : {}),
    ...(Object.keys(valem).length > 0 ? { notasDesfeitas: valem } : {}),
  };
}

/** Acha, entre `candidatas`, a mesma carta: pela chave inteira ou, com uma candidata só, pelo lead. */
function indexar(candidatas: readonly Letter[]): (l: Letter) => number | undefined {
  const exata = new Map(candidatas.map((l, i) => [chaveDaCarta(l), i]));
  const porLead = new Map<string, number[]>();
  candidatas.forEach((l, i) => porLead.set(chaveDoLead(l), [...(porLead.get(chaveDoLead(l)) ?? []), i]));
  return (l) => {
    const i = exata.get(chaveDaCarta(l));
    if (i !== undefined) return i;
    const doLead = porLead.get(chaveDoLead(l)) ?? [];
    return doLead.length === 1 ? doLead[0] : undefined;
  };
}

/** As notas já dadas numa preparação anterior continuam na mesma carta (pelo id ou, se ele mudou, pela chave). */
export function manterNotas(novas: readonly Letter[], anteriores: readonly Letter[]): Letter[] {
  const porId = new Map(anteriores.map((l) => [l.id, l]));
  const achar = indexar(anteriores);
  const idNovo = new Map<string, string>();
  const pares = novas.map((l) => {
    const i = porId.has(l.id) ? undefined : achar(l);
    const anterior = porId.get(l.id) ?? (i === undefined ? undefined : anteriores[i]);
    if (anterior) idNovo.set(anterior.id, l.id);
    return [l, anterior] as const;
  });
  return pares.map(([l, anterior]) => comNotasDe(l, anterior, (id) => idNovo.get(id) ?? id));
}

/**
 * Antes de preparar de novo: o que aconteceria com as cartas do lote que JÁ têm nota. Se o arquivo do
 * lote mudou (texto diferente) ou perdeu uma carta avaliada, a nota passaria a apontar para outro texto,
 * ou sumiria: quem prepara precisa parar e decidir. Puro.
 */
export function conferirPreparo(
  novas: readonly Letter[],
  anteriores: readonly Letter[],
  lote: string,
): { mudaram: string[]; sumiriam: string[] } {
  const achar = indexar(novas);
  const porId = new Map(novas.map((l) => [l.id, l]));
  const mudaram: string[] = [];
  const sumiriam: string[] = [];
  for (const antiga of anteriores) {
    if (antiga.lote !== lote || !temNota(antiga)) continue;
    const i = achar(antiga);
    const nova = porId.get(antiga.id) ?? (i === undefined ? undefined : novas[i]);
    if (!nova) sumiriam.push(antiga.id);
    else if (textoDaCarta(nova) !== textoDaCarta(antiga)) mudaram.push(antiga.id);
  }
  return { mudaram, sumiriam };
}

export interface Subida {
  rows: Letter[];
  /** Cartas do banco que receberam nota local. */
  fundidas: number;
  /** Cartas locais sem par no banco: entram como estão (simuladas). */
  acrescentadas: number;
  /** Cartas locais ainda sem nota nenhuma: não mudam nada. */
  semNota: number;
  /** Cartas com nota cujo TEXTO local difere do texto da carta do banco: não sobem (ids locais). */
  divergentes: string[];
}

/**
 * Leva as notas locais para as cartas do banco. A carta é a mesma quando lote,
 * contato, estratégia, par e variante batem (os ids são diferentes). Por
 * avaliador e por carta vale o registro mais NOVO (nota, escolhas rápidas e
 * escolha de par): nota local antiga não passa por cima de uma mais nova do
 * banco. Carta com nota e texto diferente do banco não sobe: a nota apontaria
 * para outro texto. Nada além de nota muda na carta do banco. Puro.
 */
export function fundirCalibragem(doBanco: readonly Letter[], locais: readonly Letter[]): Subida {
  const rows = [...doBanco];
  const achar = indexar(rows);
  // Id local -> id da mesma carta no banco (a escolha de par cita a outra carta pelo id).
  const idNoBanco = new Map<string, string>();
  for (const local of locais) {
    const i = achar(local);
    if (i !== undefined) idNoBanco.set(local.id, (rows[i] as Letter).id);
  }
  const out: Subida = { rows, fundidas: 0, acrescentadas: 0, semNota: 0, divergentes: [] };
  for (const local of locais) {
    if (!temNota(local)) {
      out.semNota += 1;
      continue;
    }
    const i = achar(local);
    if (i === undefined) {
      rows.push({ ...local, simulada: true });
      out.acrescentadas += 1;
    } else if (textoDaCarta(rows[i] as Letter) !== textoDaCarta(local)) {
      out.divergentes.push(local.id);
    } else {
      rows[i] = comNotasDe(rows[i] as Letter, local, (id) => idNoBanco.get(id) ?? id);
      out.fundidas += 1;
    }
  }
  return out;
}

/**
 * Por avaliador: com documento dos dois lados, o mais novo é a base e o que SÓ CRESCE (o jogo da vila e
 * as figurinhas) é unido, com a mesma união da gravação (`unirComOSalvo`). Antes o documento local
 * trocava o do banco inteiro, e o progresso feito de um lado sumia. Puro.
 */
export function fundirTemporadas(doBanco: readonly TemporadaDoc[], locais: readonly TemporadaDoc[]): TemporadaDoc[] {
  const porId = new Map(doBanco.map((d) => [d.id, d]));
  for (const local of locais) {
    const atual = porId.get(local.id);
    if (!atual) {
      porId.set(local.id, local);
      continue;
    }
    const [velho, novo] = local.atualizadoEm >= atual.atualizadoEm ? [atual, local] : [local, atual];
    porId.set(local.id, { ...novo, estado: unirComOSalvo(lerEstado(velho.estado), lerEstado(novo.estado)) });
  }
  return [...porId.values()];
}

/** Ensinamentos dados no modo local sobem junto: união por id; no mesmo id, vale o registro mais novo. Puro. */
export function fundirEnsinamentos(doBanco: readonly Ensinamento[], locais: readonly Ensinamento[]): Ensinamento[] {
  const porId = new Map(doBanco.map((e) => [e.id, e]));
  for (const local of locais) {
    const atual = porId.get(local.id);
    const carimbo = (e: Ensinamento) => e.desativadoEm ?? e.em;
    if (!atual || carimbo(local) >= carimbo(atual)) porId.set(local.id, local);
  }
  return [...porId.values()];
}
