/**
 * `pnpm outbound:lote <status|novo|fila|pesquisa-encerrada>`: a linha de montagem
 * do lote (PRD-PROSPECT §12). Encadeia o que já existe (importar, verificar,
 * pesquisar, redigir, revisar, criticar, aprovar) e diz o próximo comando exato.
 * A inteligência roda em sessão (subagentes em `.claude/agents/`); este comando
 * só prepara o trabalho deles e mede onde o lote está. Roteiro: skill `mork-lote`.
 *
 *   status --lote <nome> [--leads]
 *       leads por etapa, crítica, pendências do Luigi e o próximo passo
 *   novo --file <planilha> --nome <nome> [--origin "<procedência>"] [--sheet <aba>] [--roles <...>] --dry-run|--confirm
 *       tabela única do Clay: dry-run de empresas e de pessoas; com --confirm importa
 *       os dois com o nome do lote e roda a verificação grátis em dry-run
 *   fila --lote <nome> --etapa pesquisa|redacao|critica [--saida <pasta>]
 *       exporta o pacote de trabalho dos agentes, sem e-mail de ninguém, no formato
 *       que o comando seguinte aceita de volta (pesquisa gravar, importar, criticar)
 *   pesquisa-encerrada --lote <nome> [--confirm]
 *       o THAO terminou: empresa sem fato verificável segue sem pesquisa
 *
 * Nada aqui envia e-mail, aprova carta ou mexe no motor. Leitura sem lock; as
 * gravações (marcas do lote) são curtas e sob `runExclusive`. Os comandos filhos
 * de `novo` pegam o próprio lock.
 */
import { regrasDoStore } from "../../src/lib/outbound/ajustes";
import { spawnSync } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { logger } from "../../src/lib/observability/logger";
import { logAgentActivity } from "../../src/lib/outbound/agent-log";
import {
  ehImportacaoDePessoas,
  estadoDoLote,
  marcarReescritas,
  pacoteDeCritica,
  pacoteDePesquisa,
  pacotesDeRedacao,
  ROTULO_DA_ETAPA,
  ETAPAS,
  validarNomeDoLote,
  type EntradaDoLote,
  type EstadoDoLote,
} from "../../src/lib/outbound/lote-core";
import { openStore, runExclusive, type OutboundStore } from "../../src/lib/outbound/store";

const AQUI = path.dirname(path.resolve(process.argv[1] ?? "scripts/outbound/lote.ts"));
const TSX = path.resolve(AQUI, "../../node_modules/.bin/tsx");

function uso(): never {
  console.error(
    [
      "Uso: pnpm outbound:lote <comando>",
      "  status --lote <nome> [--leads]",
      '  novo --file <planilha> --nome <nome> [--origin "<procedência>"] [--sheet <aba>] [--roles <...>] --dry-run|--confirm',
      "  fila --lote <nome> --etapa pesquisa|redacao|critica [--saida <pasta>]",
      "  pesquisa-encerrada --lote <nome> [--confirm]",
    ].join("\n"),
  );
  process.exit(1);
}

function falhar(mensagem: string): never {
  console.error(`✖ ${mensagem}`);
  process.exit(1);
}

function cortar(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

function nomeOuFalha(raw: string | undefined): string {
  try {
    return validarNomeDoLote(raw);
  } catch (err) {
    return falhar(err instanceof Error ? err.message : String(err));
  }
}

async function entrada(store: OutboundStore, lote: string): Promise<EntradaDoLote> {
  const [imports, contacts, companies, pesquisas, letters, enrollments, replies, inbox, regras, ensinamentos] =
    await Promise.all([
      store.imports(),
      store.contacts(),
      store.companies(),
      store.pesquisas(),
      store.letters(),
      store.enrollments(),
      store.replies(),
      store.inbox(),
      regrasDoStore(store),
      store.ensinamentos(),
    ]);
  return { lote, imports, contacts, companies, pesquisas, letters, enrollments, replies, inbox, regras, ensinamentos };
}

/* ─── status ──────────────────────────────────────────────────────────────── */

function imprimirStatus(estado: EstadoDoLote, comLeads: boolean): void {
  const ativos = estado.leads.filter((l) => l.etapa !== "fora").length;
  console.log(`Lote ${estado.lote}`);
  if (estado.batches.length === 0) {
    console.log(`  Nenhuma importação com este nome.`);
  } else {
    for (const b of estado.batches) {
      const tipo = ehImportacaoDePessoas(b) ? "pessoas" : "empresas";
      console.log(`  importação ${b.id} (${tipo}, ${b.importedAt.slice(0, 10)}): ${b.imported} de ${b.rows} linhas`);
    }
    console.log(`  leads: ${estado.leads.length} (${ativos} na esteira)`);
  }
  if (estado.meta.pesquisaEncerradaEm)
    console.log(`  pesquisa encerrada em ${estado.meta.pesquisaEncerradaEm.slice(0, 10)}`);

  console.log(`\n  ${"etapa".padEnd(14)}  ${"leads".padStart(5)}  o que é`);
  for (const etapa of ETAPAS) {
    const n = estado.contagem[etapa];
    if (n === 0 && (etapa === "fora" || etapa === "reprovada-2x" || etapa === "respondeu")) continue;
    console.log(`  ${etapa.padEnd(14)}  ${String(n).padStart(5)}  ${ROTULO_DA_ETAPA[etapa]}`);
  }
  if (estado.cartasSemLead > 0) {
    console.log(
      `  (${estado.cartasSemLead} carta(s) com este nome de lote para contatos de fora dele, ex.: calibragem)`,
    );
  }
  const c = estado.critica;
  if (c.criticadas > 0) {
    console.log(
      `\n  leitor cético: ${c.criticadas} carta(s) com nota em dia, média ${c.media?.toFixed(1)}, ${c.abaixoDoCorte} abaixo de 7`,
    );
    if (c.abaixoDoCorte > 0) {
      console.log(
        "  (abaixo de 7 tem reescrita sugerida: o NIX adota UMA vez e reimporta com a mesma estratégia; roteiro na skill mork-lote)",
      );
    }
  }

  if (comLeads && estado.leads.length > 0) {
    console.log(
      `\n  ${"id".padEnd(8)}  ${"nome".padEnd(12)}  ${"empresa".padEnd(24)}  ${"segmento".padEnd(16)}  etapa`,
    );
    for (const l of estado.leads) {
      const extra = [
        l.letter?.notaFinal !== undefined ? `revisor ${l.letter.notaFinal.toFixed(1)}` : "",
        l.letter?.critica ? `crítico ${l.letter.critica.nota.toFixed(1)}` : "",
        l.detalhe ?? "",
      ]
        .filter(Boolean)
        .join(", ");
      console.log(
        `  ${l.contactId.slice(0, 8)}  ${cortar(l.primeiroNome, 12).padEnd(12)}  ${cortar(l.empresa, 24).padEnd(24)}  ${cortar(l.segmento, 16).padEnd(16)}  ${l.etapa}${extra ? ` (${extra})` : ""}`,
      );
    }
  }

  if (estado.pendenciasDoLuigi.length > 0) {
    console.log("\n  Pendências do Luigi:");
    for (const p of estado.pendenciasDoLuigi) console.log(`    - ${p}`);
  }
  console.log(`\n  PRÓXIMO PASSO: ${estado.proximo.titulo}`);
  for (const cmd of estado.proximo.comandos) console.log(`    ${cmd}`);
}

async function cmdStatus(values: { lote?: string; leads?: boolean }): Promise<void> {
  if (!values.lote) uso();
  const lote = nomeOuFalha(values.lote);
  const estado = estadoDoLote(await entrada(openStore(), lote));
  imprimirStatus(estado, values.leads === true);
}

/* ─── novo ────────────────────────────────────────────────────────────────── */

function rodar(titulo: string, script: string, args: string[]): void {
  console.log(`\n━━ ${titulo}`);
  const r = spawnSync(TSX, [path.join(AQUI, script), ...args], { stdio: "inherit", env: process.env });
  if (r.status !== 0)
    falhar(`${titulo} falhou (saída ${r.status ?? r.signal}). O lote parou aqui; corrija e rode de novo.`);
}

async function cmdNovo(values: {
  file?: string;
  nome?: string;
  origin?: string;
  sheet?: string;
  roles?: string;
  "dry-run"?: boolean;
  confirm?: boolean;
}): Promise<void> {
  if (!values.file || !values.nome) uso();
  if (values["dry-run"] === values.confirm) falhar("Escolha um: --dry-run (só mostra) ou --confirm (importa).");
  const lote = nomeOuFalha(values.nome);
  try {
    await fs.access(values.file);
  } catch {
    falhar(`Planilha não encontrada: ${values.file}.`);
  }
  const store = openStore();
  const existentes = (await store.imports()).filter((b) => b.lote === lote);
  if (existentes.length > 0) {
    falhar(
      `Já existe o lote "${lote}" (${existentes.length} importação(ões)). Escolha outro nome ou veja: pnpm outbound:lote status --lote ${lote}`,
    );
  }
  const origin = values.origin?.trim() || `Clay, planilha ${path.basename(values.file)}, lote ${lote}`;
  const comuns = ["--file", values.file, "--origin", origin, ...(values.sheet ? ["--sheet", values.sheet] : [])];
  const pessoas = [...comuns, ...(values.roles ? ["--roles", values.roles] : [])];

  if (values["dry-run"]) {
    rodar("1/2 Empresas (dry-run)", "companies.ts", ["import", ...comuns, "--dry-run"]);
    rodar("2/2 Pessoas (dry-run)", "import.ts", [...pessoas, "--dry-run"]);
    console.log(`\n━━ Resumo do lote ${lote} (DRY-RUN, nada gravado)`);
    console.log("  Confira acima: colunas lidas, excluídos por cargo, e-mails pessoais, duplicados e inválidos.");
    console.log("  O enriquecimento por empresa só aparece depois que as empresas forem gravadas.");
    console.log(`  A verificação grátis roda depois da importação. Para importar:`);
    console.log(
      `    pnpm outbound:lote novo --file ${values.file} --nome ${lote}${values.sheet ? ` --sheet ${values.sheet}` : ""} --confirm`,
    );
    return;
  }

  rodar("1/3 Empresas", "companies.ts", ["import", ...comuns, "--lote", lote]);
  rodar("2/3 Pessoas", "import.ts", [...pessoas, "--lote", lote]);
  const batches = (await openStore().imports()).filter((b) => b.lote === lote && ehImportacaoDePessoas(b));
  if (batches.length === 0) falhar("A importação de pessoas não gravou o lote. Confira a saída acima.");
  for (const b of batches) rodar("3/3 Verificação grátis (dry-run)", "verify.ts", ["--gratis", "--batch", b.id]);
  await logAgentActivity(openStore(), {
    actor: "mork",
    kind: "observacao",
    summary: `Lote ${lote} importado: ${batches.reduce((s, b) => s + b.imported, 0)} contatos novos de ${path.basename(values.file)}.`,
  });
  logger.info("outbound.lote.novo", { lote, batches: batches.map((b) => b.id) });
  console.log("");
  await cmdStatus({ lote });
}

/* ─── fila ────────────────────────────────────────────────────────────────── */

async function escreverJson(arquivo: string, dados: unknown): Promise<void> {
  await fs.mkdir(path.dirname(arquivo), { recursive: true });
  await fs.writeFile(arquivo, JSON.stringify(dados, null, 2) + "\n", "utf8");
}

function hoje(): string {
  return new Date().toISOString().slice(0, 10);
}

async function cmdFila(values: { lote?: string; etapa?: string; saida?: string }): Promise<void> {
  if (!values.lote || !values.etapa) uso();
  const lote = nomeOuFalha(values.lote);
  const store = openStore();
  const dados = await entrada(store, lote);
  const estado = estadoDoLote(dados);
  if (estado.batches.length === 0)
    falhar(`Lote "${lote}" não existe. Comece por: pnpm outbound:lote novo --file <planilha> --nome ${lote} --dry-run`);
  const pasta = path.resolve(values.saida ?? path.join(store.dir, "lotes", lote));
  const rel = (p: string) => path.relative(process.cwd(), p) || p;

  if (values.etapa === "pesquisa") {
    const pacote = pacoteDePesquisa(estado, dados);
    if (pacote.pesquisas.length === 0) {
      console.log(`Nenhuma empresa para pesquisar no lote ${lote}. Veja: pnpm outbound:lote status --lote ${lote}`);
      return;
    }
    const arquivo = path.join(pasta, `pesquisa-${hoje()}.json`);
    await escreverJson(arquivo, pacote);
    console.log(`Fila de pesquisa do lote ${lote}: ${pacote.pesquisas.length} empresa(s) em ${rel(arquivo)}`);
    for (const p of pacote.pesquisas)
      console.log(`  ${cortar(p.dominio, 32).padEnd(32)}  ${cortar(p.empresa, 28).padEnd(28)}  ${p.leads} lead(s)`);
    console.log(`\n  THAO preenche "fatos" e depois: pnpm outbound:cartas pesquisa gravar --file ${rel(arquivo)}`);
    return;
  }

  if (values.etapa === "redacao") {
    const pacotes = pacotesDeRedacao(estado, dados);
    if (pacotes.length === 0) {
      console.log(`Nenhum lead para redigir no lote ${lote}. Veja: pnpm outbound:lote status --lote ${lote}`);
      return;
    }
    const dir = path.join(pasta, `redacao-${hoje()}`);
    for (const p of pacotes) await escreverJson(path.join(dir, `${p.segmento}.json`), p);
    const reescritas = pacotes.flatMap((p) => p.leads).filter((l) => l.reescrever).length;
    console.log(`Fila de redação do lote ${lote} em ${rel(dir)}/ (um arquivo por segmento, um NIX por arquivo):`);
    for (const p of pacotes) {
      const r = p.leads.filter((l) => l.reescrever).length;
      console.log(
        `  ${`${p.segmento}.json`.padEnd(28)}  ${p.leads.length} lead(s)${r > 0 ? `, ${r} para reescrever` : ""}`,
      );
    }
    if (reescritas > 0) {
      const marcas = await runExclusive("lote", async () => {
        const s = openStore();
        const imports = await s.imports();
        const atual = estadoDoLote({ ...dados, imports, letters: await s.letters() });
        const novas = marcarReescritas(atual);
        const principal = atual.batchesDePessoas[0];
        if (!principal) return 0;
        const rows = imports.map((b) =>
          b.id === principal.id ? { ...b, loteMeta: { ...b.loteMeta, reescritas: novas } } : b,
        );
        await s.saveImports(rows);
        return Object.keys(novas).length;
      });
      console.log(
        `  ${reescritas} carta(s) reprovada(s) voltam ao redator uma vez (${marcas} marcada(s) no lote). Segunda reprovação vai para o Luigi.`,
      );
    }
    console.log(
      `\n  Cada NIX preenche "cartas" do seu arquivo. Depois: pnpm outbound:cartas importar --file ${rel(dir)} --dry-run`,
    );
    return;
  }

  if (values.etapa === "critica") {
    const pacote = pacoteDeCritica(estado, dados);
    if (pacote.cartas.length === 0) {
      console.log(
        `Nenhuma carta esperando o leitor cético no lote ${lote}. Veja: pnpm outbound:lote status --lote ${lote}`,
      );
      return;
    }
    const arquivo = path.join(pasta, `critica-${hoje()}.json`);
    await escreverJson(arquivo, pacote);
    console.log(`Fila do leitor cético do lote ${lote}: ${pacote.cartas.length} carta(s) em ${rel(arquivo)}`);
    console.log(
      `\n  O crítico preenche "notas" e depois: pnpm outbound:cartas criticar --lote ${lote} --file ${rel(arquivo)} --dry-run`,
    );
    return;
  }

  falhar(`--etapa inválida: "${values.etapa}". Use pesquisa, redacao ou critica.`);
}

/* ─── pesquisa-encerrada ──────────────────────────────────────────────────── */

async function cmdPesquisaEncerrada(values: { lote?: string; confirm?: boolean }): Promise<void> {
  if (!values.lote) uso();
  const lote = nomeOuFalha(values.lote);
  const estado = estadoDoLote(await entrada(openStore(), lote));
  if (estado.batchesDePessoas.length === 0) falhar(`Lote "${lote}" não tem importação de pessoas.`);
  console.log(`Lote ${lote}: ${estado.contagem.pesquisar} lead(s) ainda com a empresa sem pesquisa.`);
  if (!values.confirm) {
    console.log("  Encerrar a pesquisa faz esses leads seguirem só com o dossiê do Clay (podem cair em sem gancho).");
    console.log(`  Para encerrar: pnpm outbound:lote pesquisa-encerrada --lote ${lote} --confirm`);
    return;
  }
  await runExclusive("lote", async () => {
    const s = openStore();
    const imports = await s.imports();
    const agora = new Date().toISOString();
    const ids = new Set(estado.batchesDePessoas.map((b) => b.id));
    await s.saveImports(
      imports.map((b) => (ids.has(b.id) ? { ...b, loteMeta: { ...b.loteMeta, pesquisaEncerradaEm: agora } } : b)),
    );
  });
  console.log(`✓ Pesquisa do lote ${lote} encerrada. Veja: pnpm outbound:lote status --lote ${lote}`);
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // sem .env.local: vale a env do shell
  }
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      lote: { type: "string" },
      nome: { type: "string" },
      file: { type: "string" },
      origin: { type: "string" },
      sheet: { type: "string" },
      roles: { type: "string" },
      etapa: { type: "string" },
      saida: { type: "string" },
      leads: { type: "boolean", default: false },
      "dry-run": { type: "boolean", default: false },
      confirm: { type: "boolean", default: false },
    },
    strict: true,
  });
  const cmd = positionals[0];
  if (cmd === "status") return cmdStatus(values);
  if (cmd === "novo") return cmdNovo(values);
  if (cmd === "fila") return cmdFila(values);
  if (cmd === "pesquisa-encerrada") return cmdPesquisaEncerrada(values);
  uso();
}

main().catch((err) => {
  console.error(`✖ lote falhou: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
