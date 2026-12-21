/**
 * `pnpm outbound:calibrador-local <preparar|status|subir>`: a rodada de avaliação
 * em arquivos deste Mac, sem banco (src/lib/outbound/calibrador-local.ts).
 *
 *   preparar --lote <lote>   monta `.outbound/calibrador-local/` com as cartas e os dossiês
 *                            que o lote deixou em `.outbound/lotes/<lote>/` e LIGA o modo
 *                            local: o Calibrador passa a ler e gravar nessa pasta. Rodar de
 *                            novo não apaga nota já dada, e PARA se o arquivo do lote mudou o
 *                            texto de uma carta que já tem nota (ou a tirou do lote). Se o banco
 *                            responder, traz a temporada de cada avaliador para a pasta (uma
 *                            leitura pequena; `--sem-banco` pula).
 *   status                   mostra o lote local e quantas cartas cada pessoa já avaliou.
 *   subir [--confirm]        leva notas, escolhas (rápidas e de par), ensinamentos e a temporada
 *                            para o banco, DESLIGA o modo local e ARQUIVA a rodada em
 *                            `calibrador-local/arquivo/<data>/` (nada é apagado). Sem --confirm
 *                            só mostra o que faria. Exige o banco respondendo.
 *
 * `status` não toca o banco. Nada aqui envia e-mail.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  arquivar,
  conferirPreparo,
  desligar,
  dirDoCalibradorLocal,
  fundirCalibragem,
  fundirEnsinamentos,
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

async function preparar(lote: string | undefined, semBanco: boolean): Promise<void> {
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
  // A temporada de quem já jogou no banco vem para a pasta: sem isso o progresso bifurcava (um documento
  // no banco, outro novo na pasta). Uma leitura pequena, fora do lock da pasta; se o banco não responde,
  // a preparação segue e a união acontece na subida.
  let doBanco: Awaited<ReturnType<ReturnType<typeof openStore>["temporadas"]>> = [];
  if (!semBanco && databaseUrl()) {
    try {
      doBanco = await openStore().temporadas();
    } catch (err) {
      console.log(
        `  (banco sem resposta: a temporada do banco não foi trazida agora; ela é unida na subida. ${err instanceof Error ? err.message : String(err)})`,
      );
    }
  }
  await runExclusive(
    "calibrador-local",
    async () => {
      const store = openStore(dir);
      const anteriores = await store.letters();
      const conferido = conferirPreparo(montado.letters, anteriores, lote);
      if (conferido.mudaram.length > 0 || conferido.sumiriam.length > 0) {
        falhar(
          [
            "O arquivo do lote não bate com as cartas que JÁ têm nota na pasta local. Nada foi mudado.",
            ...(conferido.mudaram.length > 0
              ? [`  texto diferente (a nota passaria a apontar para outro texto): ${conferido.mudaram.join(", ")}`]
              : []),
            ...(conferido.sumiriam.length > 0
              ? [`  carta com nota que sairia do lote: ${conferido.sumiriam.join(", ")}`]
              : []),
            "  Suba as notas antes (subir --confirm) ou restaure o arquivo do lote.",
          ].join("\n"),
        );
      }
      const deOutrosLotes = anteriores.filter((l) => l.lote !== lote);
      await store.saveLetters([...deOutrosLotes, ...manterNotas(montado.letters, anteriores)]);
      const fichas = new Map((await store.contacts()).map((c) => [c.id, c]));
      for (const c of montado.contacts) fichas.set(c.id, c);
      await store.saveContacts([...fichas.values()]);
      if (doBanco.length > 0) await store.saveTemporadas(fundirTemporadas(doBanco, await store.temporadas()));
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
  if (doBanco.length > 0) console.log(`  Temporadas trazidas do banco: ${doBanco.length}.`);
  console.log("  O Calibrador agora lê e grava nessa pasta. As notas não vão para o banco até o `subir`.");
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
  // Tudo sob o lock DA PASTA: uma nota que a tela grava no meio da subida não fica para trás (ela espera
  // a subida acabar e, com o modo já desligado, vai para o banco).
  await runExclusive(
    "calibrador-local subir",
    async () => {
      const local = openStore(dir);
      const [locais, temporadasLocais, ensinamentosLocais] = await Promise.all([
        local.letters(),
        local.temporadas(),
        local.ensinamentos(),
      ]);
      const resumo = await runExclusive("calibrador-local", async () => {
        const banco = openStore();
        const fusao = fundirCalibragem(await banco.letters(), locais);
        if (fusao.divergentes.length > 0) return fusao;
        if (confirmar) {
          if (fusao.fundidas + fusao.acrescentadas > 0) await banco.saveLetters(fusao.rows);
          if (temporadasLocais.length > 0) {
            await banco.saveTemporadas(fundirTemporadas(await banco.temporadas(), temporadasLocais));
          }
          if (ensinamentosLocais.length > 0) {
            await banco.saveEnsinamentos(fundirEnsinamentos(await banco.ensinamentos(), ensinamentosLocais));
          }
        }
        return fusao;
      });
      if (resumo.divergentes.length > 0) {
        falhar(
          [
            "Há carta com nota cujo TEXTO na pasta local é diferente do texto da mesma carta no banco. Nada subiu.",
            `  ${resumo.divergentes.join(", ")}`,
            "  A nota foi dada ao texto local. Reimporte o lote no banco com o mesmo arquivo (ou confira qual texto vale) e suba de novo.",
          ].join("\n"),
        );
      }
      console.log(
        `${confirmar ? "Subiu" : "Subiria"}: ${resumo.fundidas} cartas com nota para cartas do banco, ${resumo.acrescentadas} acrescentadas, ${resumo.semNota} ainda sem nota (não mudam nada); temporadas: ${temporadasLocais.length}; ensinamentos: ${ensinamentosLocais.length}.`,
      );
      if (!confirmar) {
        console.log("  Nada foi gravado. Para gravar e desligar o modo local: subir --confirm");
        return;
      }
      const recibo = await desligar(dir, new Date());
      const guardado = await arquivar(dir, new Date());
      console.log(`  Calibrador local DESLIGADO (recibo: ${recibo}). O Calibrador voltou a usar o banco.`);
      console.log(`  A rodada local foi ARQUIVADA em ${guardado} (nada foi apagado).`);
    },
    dir,
  );
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      lote: { type: "string" },
      confirm: { type: "boolean", default: false },
      "sem-banco": { type: "boolean", default: false },
    },
  });
  const cmd = positionals[0];
  if (cmd === "preparar") return preparar(values.lote, values["sem-banco"] === true);
  if (cmd === "status") return status();
  if (cmd === "subir") return subir(values.confirm === true);
  falhar("Uso: pnpm outbound:calibrador-local <preparar --lote <lote> [--sem-banco] | status | subir [--confirm]>");
}

main().catch((err) => falhar(err instanceof Error ? err.message : String(err)));
