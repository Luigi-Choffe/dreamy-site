/**
 * `pnpm outbound:cartas criticar --lote <nome> --file <json> [--dry-run]`, chamado por
 * `scripts/outbound/cartas.ts`: grava na carta a nota do leitor cético (subagente
 * `critico`, PRD-PROSPECT §13.4). O arquivo é o pacote de `pnpm outbound:lote fila
 * --etapa critica` com o campo `notas` preenchido.
 *
 * Não aprova, não reprova, não envia: o `status` da carta não muda. Leitura sem
 * lock; gravação curta sob `runExclusive`.
 */
import { regrasDoStore } from "../../src/lib/outbound/ajustes";
import fs from "node:fs/promises";
import { logger } from "../../src/lib/observability/logger";
import { logAgentActivity } from "../../src/lib/outbound/agent-log";
import {
  aplicarCriticas,
  lerArquivoDeCritica,
  type ArquivoDeCriticaLido,
  type RejeicaoDeCritica,
} from "../../src/lib/outbound/critica";
import { openStore, runExclusive } from "../../src/lib/outbound/store";
import type { Letter } from "../../src/lib/outbound/types";

function falhar(mensagem: string): never {
  console.error(`✖ ${mensagem}`);
  process.exit(1);
}

function imprimir(aplicadas: Letter[], rejeitadas: RejeicaoDeCritica[]): void {
  if (aplicadas.length > 0)
    console.log(`  ${"carta".padEnd(8)}  nota  gente espec. fato pedido apagaria corrido ideia  reescrita`);
  for (const l of aplicadas) {
    const c = l.critica;
    if (!c) continue;
    const r = c.rubrica;
    console.log(
      `  ${l.id.slice(0, 8)}  ${c.nota.toFixed(1).padStart(4)}  ${String(r.gente).padStart(5)} ${String(r.especifico).padStart(6)} ${String(r.fato).padStart(4)} ${String(r.pedido).padStart(6)} ${String(r.apagaria).padStart(8)} ${String(r.corrido ?? "-").padStart(7)} ${String(r.ideia ?? "-").padStart(5)}  ${c.reescrita ? c.reescrita.map((t) => t.id).join(",") : "-"}`,
    );
  }
  for (const r of rejeitadas) {
    console.log(`  ✖ item ${r.indice + 1}${r.letterId ? ` (carta ${r.letterId.slice(0, 8)})` : ""}: ${r.erro}`);
  }
}

export async function cmdCriticar(values: { lote?: string; file?: string[]; "dry-run"?: boolean }): Promise<void> {
  if (!values.lote || !values.file || values.file.length !== 1) {
    falhar("Uso: pnpm outbound:cartas criticar --lote <nome> --file <json> [--dry-run]");
  }
  const lote = values.lote;
  const caminho = values.file[0] as string;
  let json: unknown;
  try {
    json = JSON.parse(await fs.readFile(caminho, "utf8"));
  } catch {
    falhar(`Não consegui ler ${caminho} como JSON. Nada foi gravado.`);
  }
  // Ajustes da MIRA no console: nota de corte e pesos da rubrica.
  const regras = await regrasDoStore(openStore());
  let arquivo: ArquivoDeCriticaLido;
  try {
    arquivo = lerArquivoDeCritica(json, regras);
  } catch (err) {
    falhar(`${caminho}: ${err instanceof Error ? err.message : String(err)} Nada foi gravado.`);
  }
  if (arquivo.lote !== lote) {
    falhar(`O arquivo é do lote "${arquivo.lote}", não de "${lote}". Nada foi gravado.`);
  }

  const dryRun = values["dry-run"] === true;
  const store = openStore();
  const previa = aplicarCriticas(await store.letters(), arquivo, new Date(), regras);
  const rejeitadas = [...arquivo.rejeitadas, ...previa.rejeitadas];
  console.log(
    `Crítica do lote ${lote}: ${previa.aplicadas.length} notas válidas, ${rejeitadas.length} rejeitadas.${dryRun ? " (DRY-RUN, nada gravado)" : ""}`,
  );
  if (dryRun || previa.aplicadas.length === 0) {
    imprimir(previa.aplicadas, rejeitadas);
    if (previa.aplicadas.length === 0) falhar("Nenhuma nota válida. Nada foi gravado.");
    return;
  }

  const resultado = await runExclusive("cartas", async () => {
    const s = openStore();
    const r = aplicarCriticas(await s.letters(), arquivo, new Date(), regras);
    if (r.aplicadas.length > 0) await s.saveLetters(r.rows);
    const baixas = r.aplicadas.filter((l) => (l.critica?.nota ?? 0) < regras.corteCritica).length;
    await logAgentActivity(s, {
      actor: "mork",
      kind: "observacao",
      summary: `Leitor cético deu nota a ${r.aplicadas.length} cartas do lote ${lote}; ${baixas} abaixo de ${regras.corteCritica} com reescrita sugerida.`,
    });
    return r;
  });
  const todas = [...arquivo.rejeitadas, ...resultado.rejeitadas];
  imprimir(resultado.aplicadas, todas);
  logger.info("outbound.cartas.criticar", { lote, aplicadas: resultado.aplicadas.length, rejeitadas: todas.length });
  console.log(
    `\n✓ Notas gravadas. Nenhum status mudou e nada foi enviado. Veja: pnpm outbound:lote status --lote ${lote}`,
  );
}
