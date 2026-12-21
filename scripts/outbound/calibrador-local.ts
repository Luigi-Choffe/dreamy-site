/**
 * `pnpm outbound:calibrador-local <preparar|status|subir>`: a rodada de avaliação
 * em arquivos deste Mac, sem banco (src/lib/outbound/calibrador-local.ts).
 *
 *   preparar --lote <lote>   monta `.outbound/calibrador-local/` com as cartas e os dossiês
 *                            que o lote deixou em `.outbound/lotes/<lote>/` e LIGA o modo
 *                            local: o Calibrador passa a ler e gravar nessa pasta. Rodar de
 *                            novo não apaga nota já dada.
 *   status                   mostra o lote local e quantas cartas cada pessoa já avaliou.
 *   subir [--confirm]        leva as notas e a temporada para o banco e DESLIGA o modo local.
 *                            Sem --confirm só mostra o que faria. Exige o banco respondendo.
 *
 * `preparar` e `status` não tocam o banco. Nada aqui envia e-mail.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  desligar,
  dirDoCalibradorLocal,
  fundirCalibragem,
  fundirTemporadas,
  lerAtivo,
  ligar,
  manterNotas,
  montarLoteLocal,
  pastaDoCalibradorLocal,
} from "../../src/lib/outbound/calibrador-local";
import { databaseUrl, openStore, outboundDir, runExclusive } from "../../src/lib/outbound/store";

function falhar(msg: string): never {
  console.error(`✖ ${msg}`);
  process.exit(1);
}

async function lerJson(caminho: string): Promise<unknown> {
  try {
    return JSON.parse(await fs.readFile(caminho, "utf8"));
  } catch {
    falhar(`Não consegui ler ${caminho}.`);
  }
}

async function preparar(lote: string | undefined): Promise<void> {
  if (!lote) falhar("Diga o lote: pnpm outbound:calibrador-local preparar --lote <lote>");
  const origem = path.join(outboundDir(), "lotes", lote);
  const montado = montarLoteLocal(
    await lerJson(path.join(origem, "cartas.json")),
    await lerJson(path.join(origem, "dossies.json")),
    new Date(),
  );
  if (montado.lote !== lote) falhar(`O arquivo de cartas é do lote "${montado.lote}", não de "${lote}".`);
  if (montado.letters.length === 0) falhar("Nenhuma carta válida no lote. Nada foi preparado.");
  const dir = pastaDoCalibradorLocal(outboundDir());
  await runExclusive(
    "calibrador-local",
    async () => {
      const store = openStore(dir);
      const anteriores = await store.letters();
      const deOutrosLotes = anteriores.filter((l) => l.lote !== lote);
      await store.saveLetters([...deOutrosLotes, ...manterNotas(montado.letters, anteriores)]);
      const fichas = new Map((await store.contacts()).map((c) => [c.id, c]));
      for (const c of montado.contacts) fichas.set(c.id, c);
      await store.saveContacts([...fichas.values()]);
      await ligar(
        dir,
        { lote, preparadoEm: new Date().toISOString(), cartas: montado.letters.length },
        montado.dossies,
      );
    },
    dir,
  );
  console.log(`Calibrador local LIGADO: lote ${lote}, ${montado.letters.length} cartas, em ${dir}`);
  for (const r of montado.rejeitadas) console.log(`  ✖ item ${r.indice + 1}: ${r.erro}`);
  console.log("  O Calibrador agora lê e grava nessa pasta. O banco não é tocado.");
}

async function status(): Promise<void> {
  const dir = pastaDoCalibradorLocal(outboundDir());
  const ativo = await lerAtivo(dir);
  if (!dirDoCalibradorLocal(outboundDir()) || !ativo) {
    console.log("Calibrador local DESLIGADO: o Calibrador lê e grava no store normal.");
    return;
  }
  const letters = (await openStore(dir).letters()).filter((l) => l.lote === ativo.lote);
  console.log(`Calibrador local LIGADO: lote ${ativo.lote}, ${letters.length} cartas (desde ${ativo.preparadoEm}).`);
  const avaliadores = new Set(letters.flatMap((l) => Object.keys(l.avaliacoes ?? {})));
  if (avaliadores.size === 0) console.log("  Ninguém avaliou ainda.");
  for (const nome of [...avaliadores].sort()) {
    console.log(`  ${nome}: ${letters.filter((l) => l.avaliacoes?.[nome]).length} de ${letters.length} cartas`);
  }
}

async function subir(confirmar: boolean): Promise<void> {
  const dir = dirDoCalibradorLocal(outboundDir());
  if (!dir) falhar("O Calibrador local está desligado: não há o que subir.");
  if (!databaseUrl()) falhar("Sem OUTBOUND_DATABASE_URL: não há banco para onde subir.");
  const local = openStore(dir);
  const [locais, temporadasLocais] = await Promise.all([local.letters(), local.temporadas()]);
  const resumo = (await runExclusive("calibrador-local", async () => {
    const banco = openStore();
    const fusao = fundirCalibragem(await banco.letters(), locais);
    const temporadas = fundirTemporadas(await banco.temporadas(), temporadasLocais);
    if (confirmar) {
      if (fusao.fundidas + fusao.acrescentadas > 0) await banco.saveLetters(fusao.rows);
      if (temporadasLocais.length > 0) await banco.saveTemporadas(temporadas);
    }
    return fusao;
  })) as ReturnType<typeof fundirCalibragem>;
  console.log(
    `${confirmar ? "Subiu" : "Subiria"}: ${resumo.fundidas} cartas com nota para cartas do banco, ${resumo.acrescentadas} acrescentadas, ${resumo.semNota} ainda sem nota (não mudam nada); temporadas: ${temporadasLocais.length}.`,
  );
  if (!confirmar) {
    console.log("  Nada foi gravado. Para gravar e desligar o modo local: subir --confirm");
    return;
  }
  const recibo = await desligar(dir, new Date());
  console.log(`  Calibrador local DESLIGADO (recibo: ${recibo}). O Calibrador voltou a usar o banco.`);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { lote: { type: "string" }, confirm: { type: "boolean", default: false } },
  });
  const cmd = positionals[0];
  if (cmd === "preparar") return preparar(values.lote);
  if (cmd === "status") return status();
  if (cmd === "subir") return subir(values.confirm === true);
  falhar("Uso: pnpm outbound:calibrador-local <preparar --lote <lote> | status | subir [--confirm]>");
}

main().catch((err) => falhar(err instanceof Error ? err.message : String(err)));
