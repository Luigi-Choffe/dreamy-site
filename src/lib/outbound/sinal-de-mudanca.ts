import fs from "node:fs/promises";
import path from "node:path";
import type { SqlClient } from "./sql";

/**
 * SINAL DE MUDANÇA: um arquivo local (`.outbound/.mudou`) que todo processo
 * desta máquina reescreve depois de gravar no banco. Quem só lê (console, vigia
 * da caixa) olha o arquivo antes de ir ao banco: se ele não mudou, ninguém aqui
 * gravou nada e a leitura sai da memória, sem consulta nenhuma.
 *
 * Por que existe (falha de 2026-12-16): o Aquário ao vivo e o vigia reliam
 * coleções inteiras do Neon a cada poucos segundos ou minutos e estouraram a
 * cota do plano (transferência e tempo de banco acordado). Ler um arquivo local
 * não custa nada; o banco só é consultado quando há novidade de verdade.
 *
 * O sinal é uma dica, não a verdade: gravação feita por outra máquina não o
 * toca, e por isso `store-leitura.ts` confere o banco de tempos em tempos.
 */

export const ARQUIVO_DO_SINAL = ".mudou";

let contador = 0;

/** Reescreve o sinal. Nunca lança: falhar aqui não pode derrubar a gravação que já aconteceu. */
export async function tocarSinal(dir: string): Promise<void> {
  try {
    await fs.mkdir(dir, { recursive: true });
    contador += 1;
    await fs.writeFile(
      path.join(dir, ARQUIVO_DO_SINAL),
      `${Date.now().toString(36)}-${process.pid}-${contador}\n`,
      "utf8",
    );
  } catch {
    // disco só de leitura (hospedado) ou pasta sumida: quem lê cai na conferência por tempo
  }
}

/** O conteúdo do sinal, ou `null` se ninguém gravou ainda (ou o disco não deixa ler). */
export async function lerSinal(dir: string): Promise<string | null> {
  try {
    return await fs.readFile(path.join(dir, ARQUIVO_DO_SINAL), "utf8");
  } catch {
    return null;
  }
}

/** A instrução muda dado do store? O lock (`outbound_locks`) não conta: ele não é dado. */
export function ehGravacao(sql: string): boolean {
  if (/\boutbound_locks\b/.test(sql)) return false;
  return !/^\s*select\b/i.test(sql);
}

/** O mesmo cliente SQL, tocando o sinal depois de toda gravação (inclusive a que falhou no meio). */
export function comSinalDeMudanca(client: SqlClient, tocar: () => Promise<void>): SqlClient {
  return {
    async query<T>(text: string, params?: unknown[]): Promise<T[]> {
      if (!ehGravacao(text)) return client.query<T>(text, params);
      try {
        return await client.query<T>(text, params);
      } finally {
        await tocar();
      }
    },
    async transaction(statements) {
      if (!statements.some((s) => ehGravacao(s.text))) return client.transaction(statements);
      try {
        await client.transaction(statements);
      } finally {
        await tocar();
      }
    },
  };
}
