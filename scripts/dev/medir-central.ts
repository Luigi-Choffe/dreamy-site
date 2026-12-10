/**
 * Mede a leitura da Central no banco real (só leitura): coleção a coleção e o
 * carregamento inteiro, antes (todas as coleções) e depois (leitura enxuta da Central). Uso: `pnpm exec tsx --env-file=.env.local scripts/dev/medir-central.ts`.
 */
import { lerCentralSemCache } from "../../src/app/interno/outbound/central/dados";
import { loadDashboardData } from "../../src/app/interno/outbound/data";
import { getSqlClient } from "../../src/lib/outbound/store";

async function main() {
  const sql = getSqlClient();
  const t0 = performance.now();
  const tamanhos = await sql.query<{ collection: string; n: number; bytes: number }>(
    "SELECT collection, count(*)::int AS n, sum(pg_column_size(data))::int AS bytes FROM outbound_documents GROUP BY collection ORDER BY bytes DESC",
  );
  console.log(`tamanhos em ${Math.round(performance.now() - t0)} ms`);
  for (const t of tamanhos)
    console.log(
      `  ${t.collection.padEnd(16)} ${String(t.n).padStart(6)} docs  ${(t.bytes / 1024).toFixed(0).padStart(6)} KB`,
    );
  const ev = await sql.query<{ n: number; bytes: number }>(
    "SELECT count(*)::int AS n, sum(pg_column_size(data))::int AS bytes FROM outbound_events",
  );
  console.log(
    `  events           ${String(ev[0].n).padStart(6)} docs  ${(ev[0].bytes / 1024).toFixed(0).padStart(6)} KB`,
  );
  for (let i = 0; i < 3; i += 1) {
    const t = performance.now();
    await loadDashboardData(false);
    console.log(`antes, loadDashboardData #${i + 1}: ${Math.round(performance.now() - t)} ms`);
  }
  for (let i = 0; i < 3; i += 1) {
    const t = performance.now();
    await lerCentralSemCache(false);
    console.log(`depois, leitura enxuta #${i + 1}: ${Math.round(performance.now() - t)} ms`);
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
