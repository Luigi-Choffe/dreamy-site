/**
 * Dreamy Outbound — verificação de entregabilidade (PRD-EMAIL-OUTBOUND §11).
 * Lista fria com bounce > 3% queima o domínio em dias; por isso a política:
 * só contato `ok` recebe e-mail; `risky` fica segregado; `invalid` é excluído.
 *
 * Uso:
 *   pnpm outbound:verify --export unverified.csv   # exporta e-mails p/ o verificador externo
 *   pnpm outbound:verify --results resultado.csv   # importa o resultado (colunas email,status)
 *   pnpm outbound:verify --assume-ok --confirm     # override explícito: assume o risco sem verificar
 *   pnpm outbound:verify --gratis [--batch <id>]   # verificação grátis (DNS/MX, função, bounce, Clay), dry-run
 *   pnpm outbound:verify --gratis --confirm        # grava verification + custom.verificacao_motivo
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { logger } from "../../src/lib/observability/logger";
import { normalizeText } from "../../src/lib/outbound/import-core";
import { parseCsv } from "../../src/lib/outbound/parse";
import { normalizeEmail, openStore, runExclusive } from "../../src/lib/outbound/store";
import type { Contact, VerificationStatus } from "../../src/lib/outbound/types";
import {
  combineVerification,
  createDomainChecker,
  formatMotivo,
  hardBounceDomains,
  mapWithConcurrency,
  systemDns,
  verificaGratis,
  type VerificacaoGratis,
} from "../../src/lib/outbound/verifica-gratis";

const USAGE = `Uso: pnpm outbound:verify <modo>

  --export <arquivo.csv>   exporta os e-mails unverified (contatos ativos) para verificação
                           externa (MillionVerifier / ZeroBounce)
  --results <arquivo.csv>  importa o resultado do verificador (colunas: email,status) e
                           atualiza os contatos (ok | risky | invalid)
  --assume-ok --confirm    marca todos os unverified como ok SEM verificação externa
                           (o PRD §11 exige verificação; isto registra que o usuário
                           assumiu o risco)
  --gratis [--batch <id>]  verificação grátis sem verificador pago: sintaxe, MX do domínio
                           (DNS), e-mail de função, domínio com hard_bounce, status de
                           e-mail do Clay; sinaliza domínio pessoal e domínio diferente
                           do da empresa. NUNCA conversa SMTP. Dry-run por padrão;
                           --confirm grava verification e custom.verificacao_motivo
                           (só rebaixa: risky/invalid nunca voltam a ok)`;

/** Mapeia o vocabulário dos verificadores para o nosso VerificationStatus. */
function mapVerdict(raw: string): VerificationStatus | null {
  const value = normalizeText(raw).replace(/[\s-]+/g, "_");
  if (["ok", "valid", "deliverable", "good", "safe"].includes(value)) return "ok";
  if (["catch_all", "catchall", "unknown", "risky", "accept_all", "role"].includes(value)) return "risky";
  if (["invalid", "undeliverable", "bad", "do_not_mail", "disabled"].includes(value)) return "invalid";
  return null;
}

function printVerificationSummary(contacts: Contact[]): void {
  const active = contacts.filter((c) => c.status === "active");
  const count = (v: VerificationStatus) => active.filter((c) => c.verification === v).length;
  console.log("\nContatos ativos por verificação:");
  console.log(`  ok ........... ${count("ok")}  (elegíveis para envio)`);
  console.log(`  risky ........ ${count("risky")}  (catch-all/unknown — NÃO entram na campanha da V1)`);
  console.log(`  invalid ...... ${count("invalid")}`);
  console.log(`  unverified ... ${count("unverified")}  (rode --export → verificador → --results)`);
}

async function runExport(store: ReturnType<typeof openStore>, outFile: string): Promise<void> {
  const contacts = await store.contacts();
  const unverified = contacts.filter((c) => c.status === "active" && c.verification === "unverified");
  if (unverified.length === 0) {
    console.log("Nenhum contato ativo com verification=unverified — nada a exportar.");
    printVerificationSummary(contacts);
    return;
  }
  const csv = ["email", ...unverified.map((c) => c.email)].join("\n") + "\n";
  await fs.writeFile(outFile, csv, "utf8");
  console.log(`${unverified.length} e-mails exportados para ${outFile}.`);
  console.log("Envie o arquivo ao verificador externo (MillionVerifier/ZeroBounce) e");
  console.log("importe o resultado com: pnpm outbound:verify --results <resultado.csv>");
  logger.info("outbound.verify.export", { exported: unverified.length, file: path.basename(outFile) });
}

async function runResults(store: ReturnType<typeof openStore>, resultsFile: string): Promise<void> {
  const table = parseCsv(await fs.readFile(resultsFile));
  const normalizedHeaders = table.headers.map((h) => normalizeText(h));
  const emailCol = normalizedHeaders.findIndex((h) => h === "email" || h === "e-mail" || h.includes("email"));
  const statusCol = normalizedHeaders.findIndex(
    (h) => h === "status" || h === "result" || h === "resultado" || h.includes("status"),
  );
  if (emailCol < 0 || statusCol < 0) {
    throw new Error(
      `arquivo de resultados precisa das colunas "email" e "status" (cabeçalhos encontrados: ${table.headers.join(", ")}).`,
    );
  }

  const contacts = await store.contacts();
  const byEmail = new Map(contacts.map((c) => [normalizeEmail(c.email), c]));
  const counts: Record<VerificationStatus, number> = { ok: 0, risky: 0, invalid: 0, unverified: 0 };
  let notFound = 0;
  let unrecognized = 0;

  for (const row of table.rows) {
    const email = normalizeEmail(row[emailCol] ?? "");
    if (email === "") continue;
    const verdict = mapVerdict(row[statusCol] ?? "");
    if (verdict === null) {
      unrecognized++;
      continue;
    }
    const contact = byEmail.get(email);
    if (!contact) {
      notFound++;
      continue;
    }
    contact.verification = verdict;
    if (verdict === "invalid" && contact.status === "active") {
      // política do PRD §11: invalid → excluded (nunca descartado silenciosamente)
      contact.status = "excluded";
      contact.excludedReason = "verificacao-invalid";
    }
    counts[verdict]++;
  }

  await store.saveContacts(contacts);
  console.log(`Resultados de ${path.basename(resultsFile)} aplicados:`);
  console.log(`  ok ............... ${counts.ok}`);
  console.log(`  risky ............ ${counts.risky}  (segregados — não entram na campanha da V1)`);
  console.log(`  invalid .......... ${counts.invalid}  (marcados como excluded)`);
  console.log(`  não encontrados .. ${notFound}`);
  console.log(`  status ignorado .. ${unrecognized}  (valor não reconhecido no CSV)`);
  printVerificationSummary(contacts);
  logger.info("outbound.verify.results", {
    file: path.basename(resultsFile),
    ok: counts.ok,
    risky: counts.risky,
    invalid: counts.invalid,
    notFound,
    unrecognized,
  });
}

async function runAssumeOk(store: ReturnType<typeof openStore>, confirmed: boolean): Promise<void> {
  if (!confirmed) {
    console.error("--assume-ok exige --confirm: o PRD §11 exige verificação externa antes do 1º envio.");
    console.error("Este modo marca tudo como ok por sua conta e risco (bounce alto pode queimar o domínio).");
    process.exitCode = 1;
    return;
  }
  const contacts = await store.contacts();
  let updated = 0;
  for (const contact of contacts) {
    if (contact.status === "active" && contact.verification === "unverified") {
      contact.verification = "ok";
      updated++;
    }
  }
  await store.saveContacts(contacts);
  console.log(`AVISO: ${updated} contatos unverified marcados como ok SEM verificação externa.`);
  console.log("Registro: o usuário assumiu o risco de bounce (override do requisito do PRD §11).");
  printVerificationSummary(contacts);
  logger.warn("outbound.verify.assume_ok", { updated, assumedRiskByUser: true });
}

// ─── --gratis ────────────────────────────────────────────────────────────────

function countInto<K extends string>(map: Map<K, number>, key: K): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function printCounts(title: string, map: Map<string, number>, limit = 20): void {
  if (map.size === 0) return;
  console.log(`\n${title}`);
  const rows = [...map.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit);
  for (const [key, n] of rows) console.log(`  ${String(n).padStart(5)}  ${key}`);
}

/**
 * Fase 1 SEM lock (leitura + DNS, que é rede: nunca dentro do lock).
 * Fase 2, só com --confirm: lock curto, relê os contatos e aplica por id.
 */
async function runGratis(options: { confirm: boolean; batch?: string }): Promise<void> {
  try {
    process.loadEnvFile(".env.local");
  } catch {
    // sem .env.local: vale a env do shell
  }
  const store = openStore();
  const [contacts, suppressions] = await Promise.all([store.contacts(), store.suppressions()]);
  const alvo = contacts.filter(
    (c) => c.status === "active" && (options.batch === undefined || c.importBatchId === options.batch),
  );
  if (options.batch !== undefined && alvo.length === 0) {
    throw new Error(`nenhum contato ativo no lote "${options.batch}". Confira o id com pnpm outbound:report.`);
  }

  const bounceDomains = hardBounceDomains(suppressions);
  const checker = createDomainChecker(systemDns());
  const ctx = { domains: checker, bounceDomains };
  const inicio = Date.now();
  const resultados = await mapWithConcurrency(alvo, 12, (c) => verificaGratis(c, ctx));

  const now = new Date();
  const porStatus = new Map<string, number>();
  const porMotivo = new Map<string, number>();
  const porSinal = new Map<string, number>();
  const transicoes = new Map<string, number>();
  const dominiosProblema = new Map<string, number>();
  const final = new Map<string, { gratis: VerificacaoGratis["status"]; motivo: string }>();

  alvo.forEach((contact, i) => {
    const r = resultados[i] as VerificacaoGratis;
    const novo = combineVerification(contact.verification, r.status);
    final.set(contact.id, { gratis: r.status, motivo: formatMotivo(r, now) });
    countInto(porStatus, novo);
    for (const m of r.motivos) countInto(porMotivo, m);
    for (const s of r.sinais) countInto(porSinal, s);
    if (novo !== contact.verification) countInto(transicoes, `${contact.verification} -> ${novo}`);
    if (r.motivos.some((m) => m.startsWith("dominio-") || m === "dns-sem-resposta")) {
      countInto(dominiosProblema, `${r.dominio} (${r.motivos.filter((m) => m.startsWith("d")).join(", ")})`);
    }
  });

  console.log(`Verificação grátis${options.confirm ? "" : " (DRY-RUN, nada gravado)"}`);
  console.log(
    `  contatos ativos avaliados: ${alvo.length}${options.batch ? ` (lote ${options.batch})` : ""}; domínios consultados no DNS: ${checker.lookups()} em ${Math.round((Date.now() - inicio) / 1000)}s`,
  );
  console.log(`  domínios com hard_bounce na supressão: ${bounceDomains.size}`);
  console.log("\nResultado (já combinado com o status atual; só rebaixa):");
  for (const s of ["ok", "risky", "invalid"]) console.log(`  ${s.padEnd(8)} ${porStatus.get(s) ?? 0}`);
  printCounts("Motivos (um contato pode ter vários):", porMotivo);
  printCounts("Sinais (não bloqueiam, revisar):", porSinal);
  printCounts("Mudanças de status:", transicoes);
  printCounts("Domínios com problema de DNS ou bounce:", dominiosProblema, 40);

  // Os bounces conhecidos teriam sido pegos? Avalia o endereço que bounceou sem a
  // regra (e), que seria circular. Imprime só o domínio.
  const hard = suppressions.filter((s) => s.reason === "hard_bounce");
  if (hard.length > 0) {
    const byEmail = new Map(contacts.map((c) => [normalizeEmail(c.email), c]));
    const semBounce = { domains: checker, bounceDomains: new Set<string>() };
    const retro = await mapWithConcurrency(hard, 12, (s) => {
      const c = byEmail.get(normalizeEmail(s.email));
      return verificaGratis({ email: s.email, custom: c?.custom ?? {}, dominio: c?.dominio }, semBounce);
    });
    let pegos = 0;
    console.log(`\nRetroativo: ${hard.length} hard_bounce na supressão, avaliados sem a regra de domínio com bounce:`);
    for (const r of retro) {
      if (r.status !== "ok") pegos++;
      const extras = [...r.motivos, ...r.sinais.map((x) => `sinal:${x}`)];
      console.log(`  ${r.status.padEnd(8)} ${r.dominio}${extras.length > 0 ? `  (${extras.join(", ")})` : ""}`);
    }
    console.log(`  barrados (risky/invalid): ${pegos} de ${hard.length}`);
    const ativosEmBounce = alvo.filter((_, i) =>
      (resultados[i] as VerificacaoGratis).motivos.includes("dominio-com-bounce"),
    );
    console.log(`  contatos ativos em domínio que já deu bounce: ${ativosEmBounce.length}`);
  }

  logger.info("outbound.verify.gratis", {
    dryRun: !options.confirm,
    avaliados: alvo.length,
    ok: porStatus.get("ok") ?? 0,
    risky: porStatus.get("risky") ?? 0,
    invalid: porStatus.get("invalid") ?? 0,
    dominios: checker.lookups(),
  });

  if (!options.confirm) {
    console.log("\nNada foi gravado. Para gravar: pnpm outbound:verify --gratis --confirm");
    return;
  }

  await runExclusive("verify-gratis", async () => {
    const atuais = await store.contacts();
    let gravados = 0;
    let excluidos = 0;
    for (const contact of atuais) {
      const f = final.get(contact.id);
      if (!f || contact.status !== "active") continue; // mudou desde a leitura: não mexe
      contact.verification = combineVerification(contact.verification, f.gratis);
      contact.custom = { ...contact.custom, verificacao_motivo: f.motivo };
      if (contact.verification === "invalid") {
        contact.status = "excluded"; // mesma política do --results (PRD §11)
        contact.excludedReason = "verificacao-invalid";
        excluidos++;
      }
      gravados++;
    }
    await store.saveContacts(atuais);
    console.log(`\nGravado: ${gravados} contatos atualizados; ${excluidos} marcados como excluded (invalid).`);
    printVerificationSummary(atuais);
  });
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      export: { type: "string" },
      results: { type: "string" },
      "assume-ok": { type: "boolean", default: false },
      gratis: { type: "boolean", default: false },
      batch: { type: "string" },
      confirm: { type: "boolean", default: false },
    },
  });

  const modes = [
    values.export !== undefined,
    values.results !== undefined,
    values["assume-ok"] === true,
    values.gratis === true,
  ];
  if (modes.filter(Boolean).length !== 1) {
    console.error(USAGE);
    process.exitCode = 1;
    return;
  }

  if (values.gratis === true) {
    // gerencia o próprio lock: a consulta de DNS fica fora dele
    await runGratis({ confirm: values.confirm === true, batch: values.batch });
    return;
  }

  await runExclusive("verify", async () => {
    const store = openStore();
    if (values.export !== undefined) await runExport(store, values.export);
    else if (values.results !== undefined) await runResults(store, values.results);
    else await runAssumeOk(store, values.confirm === true);
  });
}

main().catch((err: unknown) => {
  console.error(`\nErro na verificação: ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
