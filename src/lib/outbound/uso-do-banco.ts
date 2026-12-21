import { closeSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SqlClient } from "./sql";

/**
 * MEDIDOR DE USO DO BANCO. O plano gratuito do Neon dá 5 GB de transferência
 * por mês; em 2026-12-16 a cota estourou sem ninguém ver chegando. Aqui cada
 * processo soma quanto LEU do banco e guarda o total do mês num arquivo local
 * (`.outbound/uso-banco.json`). O console mostra o número, e a leitura com
 * memória (store-leitura.ts) entra em modo econômico antes de a cota acabar.
 *
 * A conta é uma ESTIMATIVA pelo lado seguro: o tamanho do JSON recebido, sem
 * compressão. O Neon mede na rede; o número dele tende a ser menor que o nosso.
 */

export const ARQUIVO_DE_USO = "uso-banco.json";
/** Cota mensal de transferência do plano gratuito do Neon (5 GB). */
export const COTA_PADRAO_BYTES = 5 * 1024 ** 3;
/** A partir daqui o console avisa. */
export const FRACAO_DE_ATENCAO = 0.5;
/** A partir daqui só o essencial lê do banco (envio, gravação); as telas param de reler. */
export const FRACAO_DE_ECONOMIA = 0.8;

export interface UsoDoMes {
  bytes: number;
  consultas: number;
  atualizadoEm?: string;
}

type Arquivo = Record<string, UsoDoMes>;

export type SituacaoDaCota = "ok" | "atencao" | "economia";

export function mesDe(agora: Date): string {
  return agora.toISOString().slice(0, 7);
}

export function cotaEmBytes(env: Record<string, string | undefined> = process.env): number {
  const mb = Number(env.OUTBOUND_DB_COTA_MB);
  return Number.isFinite(mb) && mb > 0 ? mb * 1024 ** 2 : COTA_PADRAO_BYTES;
}

export function situacaoDaCota(bytes: number, cota: number): SituacaoDaCota {
  const fracao = cota > 0 ? bytes / cota : 0;
  return fracao >= FRACAO_DE_ECONOMIA ? "economia" : fracao >= FRACAO_DE_ATENCAO ? "atencao" : "ok";
}

function lerArquivo(dir: string): Arquivo {
  try {
    const lido = JSON.parse(readFileSync(path.join(dir, ARQUIVO_DE_USO), "utf8")) as Arquivo;
    return lido && typeof lido === "object" ? lido : {};
  } catch {
    return {};
  }
}

// Somado neste processo e ainda não gravado, por pasta.
const pendente = new Map<string, { mes: string; bytes: number; consultas: number }>();
const relogios = new Map<string, NodeJS.Timeout>();
let saidaLigada = false;

const TRAVA_DO_USO = ".uso-do-banco.lock";
/** Trava mais velha que isto é de processo que morreu no meio: pode ser retirada. */
const TRAVA_VELHA_MS = 5000;

/** Espera síncrona curta (a gravação precisa valer também na saída do processo, onde nada assíncrono roda). */
function esperar(ms: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    // runtime sem Atomics.wait: segue sem esperar
  }
}

/**
 * Pega a trava do arquivo de uso (entre PROCESSOS: o console, o vigia e os CLIs somam no mesmo arquivo).
 * Devolve a função que solta, ou `null` se não deu para pegar em ~250 ms.
 */
function travarUso(dir: string): (() => void) | null {
  const trava = path.join(dir, TRAVA_DO_USO);
  for (let tentativa = 0; tentativa < 25; tentativa += 1) {
    try {
      closeSync(openSync(trava, "wx"));
      return () => {
        try {
          unlinkSync(trava);
        } catch {
          // já saiu
        }
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") return null;
      try {
        if (Date.now() - statSync(trava).mtimeMs > TRAVA_VELHA_MS) unlinkSync(trava);
      } catch {
        // sumiu entre o open e o stat: tenta de novo
      }
      esperar(10);
    }
  }
  return null;
}

/**
 * Junta o que este processo somou ao arquivo. Síncrono para valer também na saída do processo. Nunca lança.
 *
 * Ler, somar e gravar acontece sob uma trava de arquivo: sem ela, dois processos liam o mesmo total e o
 * segundo apagava a soma do primeiro (o medidor contava a menos, e é ele que liga o modo econômico). O
 * pendente só sai da memória DEPOIS de gravado: se a trava está ocupada ou a gravação falha, ele fica
 * para a próxima vez. `naSaida`: o processo está terminando e não haverá próxima vez; grava mesmo sem trava.
 */
export function gravarUso(dir: string, agora: Date = new Date(), naSaida = false): void {
  const meu = pendente.get(dir);
  if (!meu || (meu.bytes === 0 && meu.consultas === 0)) return;
  const soltar = travarUso(dir);
  if (!soltar && !naSaida) return;
  try {
    const arquivo = lerArquivo(dir);
    const atual = arquivo[meu.mes] ?? { bytes: 0, consultas: 0 };
    arquivo[meu.mes] = {
      bytes: atual.bytes + meu.bytes,
      consultas: atual.consultas + meu.consultas,
      atualizadoEm: agora.toISOString(),
    };
    // Só os três meses mais recentes: o arquivo não cresce para sempre.
    const enxuto = Object.fromEntries(Object.entries(arquivo).sort().slice(-3));
    const destino = path.join(dir, ARQUIVO_DE_USO);
    const tmp = `${destino}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(enxuto, null, 2) + "\n", "utf8");
    renameSync(tmp, destino);
    pendente.delete(dir);
  } catch {
    // Pasta só de leitura (hospedado): o medidor fica sem memória em disco, nada quebra. O pendente segue
    // somando na memória do processo (é dele que `usoDoMes` tira o total).
  } finally {
    soltar?.();
  }
}

/** Soma uma leitura. Grava em disco com pequeno atraso (e na saída do processo). */
export function registrarUso(dir: string, bytes: number, agora: Date = new Date()): void {
  const mes = mesDe(agora);
  const meu = pendente.get(dir);
  if (meu && meu.mes !== mes) {
    gravarUso(dir, agora, true);
    // Virou o mês e não deu para gravar o anterior: ele não pode ser somado ao mês novo.
    if (pendente.get(dir)?.mes !== mes) pendente.delete(dir);
  }
  const atual = pendente.get(dir) ?? { mes, bytes: 0, consultas: 0 };
  atual.bytes += bytes;
  atual.consultas += 1;
  pendente.set(dir, atual);
  if (!relogios.has(dir)) {
    const relogio = setTimeout(() => {
      relogios.delete(dir);
      gravarUso(dir);
      // A trava estava ocupada: o pendente ficou. A próxima leitura do banco agenda outra tentativa.
    }, 2000);
    relogio.unref();
    relogios.set(dir, relogio);
  }
  if (!saidaLigada) {
    saidaLigada = true;
    process.once("exit", () => {
      for (const d of [...pendente.keys()]) gravarUso(d, new Date(), true);
    });
  }
}

/** Quanto já foi lido neste mês: o arquivo mais o que este processo ainda não gravou. */
export function usoDoMes(dir: string, agora: Date = new Date()): UsoDoMes {
  const mes = mesDe(agora);
  const doArquivo = lerArquivo(dir)[mes] ?? { bytes: 0, consultas: 0 };
  const meu = pendente.get(dir);
  if (!meu || meu.mes !== mes) return doArquivo;
  return { ...doArquivo, bytes: doArquivo.bytes + meu.bytes, consultas: doArquivo.consultas + meu.consultas };
}

/** Tamanho aproximado do que veio do banco: o JSON das linhas. */
export function tamanhoDasLinhas(linhas: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(linhas) ?? "", "utf8");
  } catch {
    return 0;
  }
}

/** O mesmo cliente SQL, somando o que cada consulta trouxe. Gravação não conta: é dado indo, não vindo. */
export function comMedidor(client: SqlClient, registrar: (bytes: number) => void): SqlClient {
  return {
    async query<T>(text: string, params?: unknown[]): Promise<T[]> {
      const linhas = await client.query<T>(text, params);
      registrar(tamanhoDasLinhas(linhas));
      return linhas;
    },
    transaction: (statements) => client.transaction(statements),
  };
}
