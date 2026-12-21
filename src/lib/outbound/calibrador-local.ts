import { existsSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { montarLetter, parseArquivoDeCartas } from "./carta";
import { normalizarFatosUsados, type Dossie } from "./dossie";
import type { TemporadaDoc } from "./temporada";
import type { Contact, Letter } from "./types";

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
  await fs.writeFile(path.join(dir, ARQUIVO_DOSSIES), JSON.stringify(dossies, null, 2) + "\n", "utf8");
  await fs.writeFile(path.join(dir, ARQUIVO_ATIVO), JSON.stringify(ativo, null, 2) + "\n", "utf8");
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

/** Id estável da carta local: preparar de novo não troca os ids (e as notas já dadas continuam valendo). */
function idLocal(lote: string, contactId: string, par?: string, variante?: string): string {
  return ["local", lote, contactId, par, variante].filter(Boolean).join(":");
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
          id: idLocal(arquivo.lote, carta.contactId, carta.par, carta.variante),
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

/** As notas já dadas numa preparação anterior continuam na carta de mesmo id. */
export function manterNotas(novas: readonly Letter[], anteriores: readonly Letter[]): Letter[] {
  const porId = new Map(anteriores.map((l) => [l.id, l]));
  return novas.map((l) => comNotasDe(l, porId.get(l.id)));
}

function comNotasDe(destino: Letter, origem: Letter | undefined): Letter {
  if (!origem) return destino;
  const avaliacoes = { ...destino.avaliacoes, ...origem.avaliacoes };
  const escolhas = { ...destino.escolhasRapidas, ...origem.escolhasRapidas };
  const avaliacao = origem.avaliacao ?? destino.avaliacao;
  return {
    ...destino,
    ...(avaliacao ? { avaliacao } : {}),
    ...(Object.keys(avaliacoes).length > 0 ? { avaliacoes } : {}),
    ...(Object.keys(escolhas).length > 0 ? { escolhasRapidas: escolhas } : {}),
  };
}

const temNota = (l: Letter) =>
  l.avaliacao !== undefined ||
  Object.keys(l.avaliacoes ?? {}).length > 0 ||
  Object.keys(l.escolhasRapidas ?? {}).length > 0;

const chaveDaCarta = (l: Letter) => [l.lote, l.contactId, l.par ?? "", l.variante ?? ""].join("|");

export interface Subida {
  rows: Letter[];
  /** Cartas do banco que receberam nota local. */
  fundidas: number;
  /** Cartas locais sem par no banco: entram como estão (simuladas). */
  acrescentadas: number;
  /** Cartas locais ainda sem nota nenhuma: não mudam nada. */
  semNota: number;
}

/**
 * Leva as notas locais para as cartas do banco. A carta é a mesma quando lote,
 * contato, par e variante batem (os ids são diferentes). Por avaliador, vale a
 * nota local: é a mais nova. Nada além de nota muda na carta do banco. Puro.
 */
export function fundirCalibragem(doBanco: readonly Letter[], locais: readonly Letter[]): Subida {
  const rows = [...doBanco];
  const indice = new Map(rows.map((l, i) => [chaveDaCarta(l), i]));
  const out: Subida = { rows, fundidas: 0, acrescentadas: 0, semNota: 0 };
  for (const local of locais) {
    if (!temNota(local)) {
      out.semNota += 1;
      continue;
    }
    const i = indice.get(chaveDaCarta(local));
    if (i === undefined) {
      rows.push({ ...local, simulada: true });
      out.acrescentadas += 1;
    } else {
      rows[i] = comNotasDe(rows[i] as Letter, local);
      out.fundidas += 1;
    }
  }
  return out;
}

/** Por avaliador, vale o documento de temporada mais novo. Puro. */
export function fundirTemporadas(doBanco: readonly TemporadaDoc[], locais: readonly TemporadaDoc[]): TemporadaDoc[] {
  const porId = new Map(doBanco.map((d) => [d.id, d]));
  for (const local of locais) {
    const atual = porId.get(local.id);
    if (!atual || local.atualizadoEm >= atual.atualizadoEm) porId.set(local.id, local);
  }
  return [...porId.values()];
}
