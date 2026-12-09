import { open } from "node:fs/promises";
import path from "node:path";
import { demoDir } from "../data";

/**
 * Leitura do log local da automação (`.outbound/auto.log`), SÓ leitura.
 * O arquivo existe apenas na máquina onde a tarefa agendada roda: em qualquer
 * outro lugar (Vercel, por exemplo) a função devolve null e a Central esconde a
 * seção de ciclos, sem erro.
 */

/** Só o fim do arquivo interessa (os últimos ciclos); o log cresce para sempre. */
const MAX_BYTES = 2 * 1024 * 1024;

export async function lerAutoLog(isDemo: boolean): Promise<string | null> {
  const dir = isDemo ? demoDir() : process.env.OUTBOUND_STORE_DIR?.trim() || path.join(process.cwd(), ".outbound");
  try {
    const handle = await open(path.join(dir, "auto.log"), "r");
    try {
      const { size } = await handle.stat();
      const inicio = Math.max(0, size - MAX_BYTES);
      const buffer = Buffer.alloc(size - inicio);
      await handle.read(buffer, 0, buffer.length, inicio);
      const texto = buffer.toString("utf8");
      // Corte no meio de uma linha: descarta o pedaço inicial incompleto.
      return inicio > 0 ? texto.slice(texto.indexOf("\n") + 1) : texto;
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}
