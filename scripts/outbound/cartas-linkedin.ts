/**
 * `pnpm outbound:cartas linkedin --lote <nome> --file <json> [--confirm]`, chamado por
 * `scripts/outbound/cartas.ts`: grava a mensagem do LinkedIn (`Letter.linkedin`) em
 * cartas que já existem, inclusive aprovadas e enviadas. Só esse campo muda: status,
 * aprovação, notas e toques ficam como estão, e nada é enviado (nem e-mail, nem
 * LinkedIn: quem envia é o Luigi, à mão, pelo Hoje).
 *
 * Arquivo: { "mensagens": [{ "contactId": "...", "linkedin": "...", "letterId"?: "..." }] }
 * (`letterId` só quando o contato tem mais de uma carta no lote; aceita o id curto).
 *
 * Sem --confirm é dry-run: mostra cada mensagem com o tamanho e o que seria rejeitado.
 * Leitura sem lock; gravação curta sob `runExclusive`.
 */
import fs from "node:fs/promises";
import { logger } from "../../src/lib/observability/logger";
import { logAgentActivity } from "../../src/lib/outbound/agent-log";
import {
  aplicarMensagensLinkedin,
  lerArquivoDeLinkedin,
  LIMITE_LINKEDIN,
  type ArquivoDeLinkedin,
  type MensagemAplicada,
  type RejeicaoDeLinkedin,
} from "../../src/lib/outbound/linkedin-carta";
import { openStore, runExclusive } from "../../src/lib/outbound/store";
import type { Contact } from "../../src/lib/outbound/types";

const USO = "Uso: pnpm outbound:cartas linkedin --lote <nome> --file <json> [--confirm]";

function falhar(mensagem: string): never {
  console.error(`✖ ${mensagem}`);
  process.exit(1);
}

function cortar(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

/** Primeiro nome e empresa: identifica o lead sem mostrar o e-mail. */
function quem(contact: Contact | undefined): string {
  if (!contact) return "(fora da base)";
  return `${contact.nome.trim().split(/\s+/)[0] ?? ""} · ${cortar(contact.empresa ?? "", 30)}`;
}

function imprimir(aplicadas: MensagemAplicada[], rejeitadas: RejeicaoDeLinkedin[], porId: Map<string, Contact>): void {
  for (const a of aplicadas) {
    console.log(
      `\n  ${a.letter.id.slice(0, 8)}  ${quem(porId.get(a.letter.contactId))}  [${a.letter.status}]  ${a.linkedin.length}/${LIMITE_LINKEDIN}${a.anterior ? "  (substitui a anterior)" : ""}`,
    );
    console.log(`    ${a.linkedin}`);
    for (const aviso of a.avisos) console.log(`    aviso ${aviso}`);
  }
  for (const r of rejeitadas) {
    console.log(`\n  ✖ item ${r.indice + 1}${r.contactId ? ` (${quem(porId.get(r.contactId))})` : ""}: ${r.erro}`);
  }
}

export async function cmdLinkedin(values: { lote?: string; file?: string[]; confirm?: boolean }): Promise<void> {
  if (!values.lote || !values.file || values.file.length !== 1) falhar(USO);
  const lote = values.lote;
  const caminho = values.file[0] as string;
  let json: unknown;
  try {
    json = JSON.parse(await fs.readFile(caminho, "utf8"));
  } catch {
    falhar(`Não consegui ler ${caminho} como JSON. Nada foi gravado.`);
  }
  let arquivo: ArquivoDeLinkedin;
  try {
    arquivo = lerArquivoDeLinkedin(json);
  } catch (err) {
    falhar(`${caminho}: ${err instanceof Error ? err.message : String(err)} Nada foi gravado.`);
  }
  if (arquivo.lote && arquivo.lote !== lote) {
    falhar(`O arquivo é do lote "${arquivo.lote}", não de "${lote}". Nada foi gravado.`);
  }

  const store = openStore();
  const [letters, contacts] = await Promise.all([store.letters(), store.contacts()]);
  if (!letters.some((l) => l.lote === lote)) {
    falhar(`Lote "${lote}" não tem cartas. Veja os lotes com: pnpm outbound:cartas listar`);
  }
  const porId = new Map(contacts.map((c) => [c.id, c]));
  const previa = aplicarMensagensLinkedin(letters, lote, arquivo.mensagens);
  const rejeitadas = [...arquivo.rejeitadas, ...previa.rejeitadas];
  const confirmar = values.confirm === true;
  console.log(
    `Mensagens do LinkedIn do lote ${lote}: ${previa.aplicadas.length} válidas, ${rejeitadas.length} rejeitadas.${confirmar ? "" : " (DRY-RUN, nada gravado)"}`,
  );
  if (!confirmar || previa.aplicadas.length === 0) {
    imprimir(previa.aplicadas, rejeitadas, porId);
    if (previa.aplicadas.length === 0) falhar("Nenhuma mensagem válida. Nada foi gravado.");
    console.log(`\nPara gravar: pnpm outbound:cartas linkedin --lote ${lote} --file ${caminho} --confirm`);
    return;
  }

  const resultado = await runExclusive("cartas", async () => {
    const s = openStore();
    const r = aplicarMensagensLinkedin(await s.letters(), lote, arquivo.mensagens);
    if (r.aplicadas.length > 0) {
      await s.saveLetters(r.rows);
      await logAgentActivity(s, {
        actor: "mork",
        kind: "observacao",
        summary: `Mensagem do LinkedIn gravada em ${r.aplicadas.length} ${r.aplicadas.length === 1 ? "carta" : "cartas"} do lote ${lote}. Nenhum status mudou e nada foi enviado.`,
      });
    }
    return r;
  });
  const todas = [...arquivo.rejeitadas, ...resultado.rejeitadas];
  imprimir(resultado.aplicadas, todas, porId);
  logger.info("outbound.cartas.linkedin", { lote, aplicadas: resultado.aplicadas.length, rejeitadas: todas.length });
  console.log(
    `\n✓ ${resultado.aplicadas.length} mensagem(ns) gravada(s). Nenhum status mudou e nada foi enviado.` +
      "\n  As tarefas do Hoje nascem quando o t1 da carta sai; para gerar agora: pnpm outbound:crm toques",
  );
}
