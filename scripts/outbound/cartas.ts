/**
 * `pnpm outbound:cartas <dossie|gerar|importar|revisar|listar|aprender|aprovar|enviar|pendentes|retomar|agenda>`:
 * carta única por lead (PRD-PROSPECT §6.2 a §6.5). Escrever, importar e revisar NÃO enviam
 * e-mail e não tocam enrollments nem sends: carta em "draft" espera a amostra do Luigi.
 * Aprovar, enviar pela caixa própria e resolver pendências moram em `cartas-enviar.ts`
 * (ADR-028); só `enviar --confirm` manda e-mail, e só de carta aprovada.
 *
 *   dossie --contact <id> [--json]
 *       imprime o dossiê já redigido (sem e-mail, telefone, URL ou sobrenome)
 *   gerar --lote <nome> [--segmento <s>] [--limite n] [--oferta <ancora>] --dry-run|--confirm
 *       escreve cartas com o Claude Fable 5.2 para contatos ativos nunca inscritos;
 *       --dry-run só lista quem entraria e quem é "sem gancho"; --confirm exige a chave
 *   importar --file <json|pasta> [--file ...] [--simulada] [--dry-run] [--teto-molde 0.3]
 *       ingere cartas escritas em sessão, roda o revisor e grava como draft/reprovada;
 *       vários arquivos (ou uma pasta de .json) entram como UM lote; --simulada marca
 *       carta de calibragem, que nunca pode ser enviada; --teto-molde muda o teto do
 *       anti-molde (fração do lote que um formato de abertura, ponte ou pedido pode ter)
 *   revisar --lote <nome> [--teto-molde 0.3]
 *       recalcula notas e status do lote, com o anti-molde (abertura, ponte e pedido
 *       repetidos em mais de 30% do lote reprovam) e o relatório do esqueleto
 *   listar [--lote <nome>]
 *       tabela com nota e status (sem e-mail de contato)
 *   aprender --lote <nome> [--avaliador <nome>] [--comparar luigi,alicia]
 *       lê as notas do Calibrador (/interno/outbound/calibrar), imprime a preferência
 *       por atributo e grava .outbound/calibragem/preferencias-<lote>.json (anonimizado);
 *       --avaliador lê as notas de outra pessoa (padrão luigi; arquivo ganha o sufixo
 *       -<nome>); --comparar mostra onde dois avaliadores concordam e discordam e
 *       grava comparacao-<lote>-<a>-<b>.json. Lote com pares (calibragem por pares)
 *       ganha a leitura das escolhas A/B por atributo e as frases marcadas ruins e boas
 *   pesquisa listar|gravar|ver
 *       fatos de site e notícia por empresa (cartas-pesquisa.ts); gravar é dry-run sem --confirm
 *   criticar --lote <nome> --file <json> [--dry-run]
 *       grava a nota do leitor cético em cada carta (cartas-critica.ts); não muda status
 *   linkedin --lote <nome> --file <json> [--confirm]
 *       grava a mensagem do LinkedIn (`Letter.linkedin`, até 200 caracteres) em cartas
 *       existentes, inclusive aprovadas e enviadas (cartas-linkedin.ts); só esse campo
 *       muda. Arquivo: { "mensagens": [{ "contactId", "linkedin" }] }. Sem --confirm é dry-run
 *
 * Formato do arquivo do `importar` (detalhe e exemplo em docs/CALIBRAGEM-PARES.md):
 *
 *   carta a carta:  { "lote": "x", "model"?: "sessao", "cartas": [ CARTA + "contactId" ] }
 *   por pares:      { "lote": "x", "model"?: "sessao", "pares": [
 *                     { "par": "p01", "contactId": "<id>", "cartas": [ CARTA + "variante", CARTA + "variante" ] } ] }
 *
 *   CARTA = { "estrategia", "motivo", "fatosUsados": [ids do dossiê], "atributos"?: {...}, "linkedin"?: "...",
 *             "toques": [ { "id": "t1", "offsetDays": 0, "assunto", "corpo" }, ... ] }
 *
 * "cartas" e "pares" podem vir juntos no mesmo arquivo. Cada par traz EXATAMENTE 2
 * cartas para o MESMO lead, com variantes diferentes ("curta", "com-prova"; sem
 * variante, viram "1" e "2"); se uma das duas está errada, o par inteiro é rejeitado.
 * A variante nunca aparece na tela: lá as cartas viram A e B, sorteadas por avaliador.
 * Reimportar o mesmo par e variante substitui a carta (a escolha feita fica se o texto
 * não mudou). Lote com pares abre no Calibrador no modo por pares.
 *
 * Leitura (dossie, listar, --dry-run) não pega o lock. Gravação é curta e sob
 * `runExclusive`; a chamada à API da Anthropic acontece sempre FORA do lock.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { solutions } from "../../src/content/solutions";
import { logger } from "../../src/lib/observability/logger";
import { logAgentActivity } from "../../src/lib/outbound/agent-log";
import { anthropicKey } from "../../src/lib/outbound/ai";
import { regrasDoStore } from "../../src/lib/outbound/ajustes";
import type { RegrasEfetivas } from "../../src/lib/outbound/ajustes-core";
import {
  exemplosParaPrompt,
  regrasParaRevisor,
  secaoEnsinadoPeloConsole,
  type Ensinamento,
} from "../../src/lib/outbound/ensinar-core";
import {
  avaliadoresDe,
  comoAvaliador,
  compararAvaliadores,
  CONFIANCA,
  identidadesDe,
  MIN_AVALIACOES_SINAL,
  preferencias,
  relatorioDeComparacao,
  relatorioDePreferencias,
  rotuloAvaliador,
  validarAvaliador,
} from "../../src/lib/outbound/calibragem";
import {
  carregarGuiaDeVoz,
  CARTA_MODEL,
  CartaSemGanchoError,
  gerarCarta,
  montarLetter,
  parseArquivoDeCartas,
  type OfertaCarta,
} from "../../src/lib/outbound/carta";
import {
  compararPares,
  leituraDePares,
  relatorioDeComparacaoDePares,
  relatorioDePares,
} from "../../src/lib/outbound/calibragem-pares";
import {
  colegasDoContato,
  dossieDoContato,
  escreverComUmaReescrita,
  juntarArquivosDeCartas,
  mesclarLetters,
  moldeDasCartas,
  revisarCartas,
  selecionarCandidatos,
  type ResultadoDaRevisao,
} from "../../src/lib/outbound/cartas-core";
import {
  dossieFraco,
  ehFatoForte,
  normalizarFatosUsados,
  fatosFortes,
  PALAVRAS_FATO_FORTE,
  type Dossie,
} from "../../src/lib/outbound/dossie";
import {
  compararEscolhas,
  relatorioDaComparacaoDeEscolhas,
  relatorioDasEscolhas,
  resumoDasEscolhas,
} from "../../src/lib/outbound/calibragem-escolhas";
import { aberturaDe, relatorioDeMolde, revisar } from "../../src/lib/outbound/revisor";
import { dirDoCalibradorLocal } from "../../src/lib/outbound/calibrador-local";
import { openStore, outboundDir, runExclusive, type OutboundStore } from "../../src/lib/outbound/store";
import type { Company, Contact, Letter, Pesquisa, SolutionAnchor } from "../../src/lib/outbound/types";
import { cmdCriticar } from "./cartas-critica";
import { cmdLinkedin } from "./cartas-linkedin";
import { cmdAgenda, cmdAprovar, cmdEnviar, cmdPendentes, cmdRetomar } from "./cartas-enviar";
import { cmdPesquisa } from "./cartas-pesquisa";

const ANCORA_PARA_SLUG: Record<SolutionAnchor, string> = {
  "nova-receita": "nova-receita-digital",
  sistema: "sistemas-sob-medida",
  "agente-ia": "agentes-de-ia",
};

/** As três ofertas, com o texto aprovado do site (src/content/solutions). */
function ofertas(ancora?: string): OfertaCarta[] {
  const todas = (Object.keys(ANCORA_PARA_SLUG) as SolutionAnchor[]).map((anchor) => {
    const solucao = solutions.find((s) => s.slug === ANCORA_PARA_SLUG[anchor]);
    if (!solucao) throw new Error(`Solução "${ANCORA_PARA_SLUG[anchor]}" não encontrada em src/content/solutions.`);
    return { anchor, titulo: solucao.name, descricao: solucao.description };
  });
  if (!ancora) return todas;
  const escolhida = todas.filter((o) => o.anchor === ancora);
  if (escolhida.length === 0) {
    throw new Error(`--oferta inválida: "${ancora}". Válidas: ${todas.map((o) => o.anchor).join(", ")}.`);
  }
  return escolhida;
}

function uso(): never {
  console.error(
    [
      "Uso: pnpm outbound:cartas <comando>",
      "  dossie --contact <id> [--json]",
      "  gerar --lote <nome> [--segmento <s>] [--limite n] [--oferta nova-receita|sistema|agente-ia] --dry-run|--confirm",
      "  importar --file <json|pasta> [--file ...] [--simulada] [--dry-run] [--teto-molde 0.3]",
      "  revisar --lote <nome> [--teto-molde 0.3]",
      "  listar [--lote <nome>]",
      "  aprender --lote <nome> [--avaliador <nome>] [--comparar luigi,alicia]",
      '  aprovar --lote <nome> --by "<nome>" [--confirm]',
      "  enviar [--dry-run|--confirm] [--max n|auto] [--yes]",
      "  agenda   (gatilhos sorteados para o LaunchAgent das cartas; só imprime)",
      "  pendentes [--resolver sent|failed]",
      "  retomar [--confirm]   (solta a pausa do envio de cartas puxada no console)",
      "  pesquisa listar [--sem-pesquisa] [--segmento <s>] | gravar --file <json> [--confirm] | ver --dominio <d>",
      "  criticar --lote <nome> --file <json> [--dry-run]   (nota do leitor cético; não aprova nada)",
      "  linkedin --lote <nome> --file <json> [--confirm]   (mensagem do LinkedIn em cartas existentes; dry-run sem --confirm)",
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

interface Base {
  contacts: Contact[];
  companies: Company[];
  porId: Map<string, Contact>;
  /** Pesquisa das empresas: fatos de site e notícia entram no dossiê. */
  pesquisas: Pesquisa[];
  /** Regras efetivas (padrão + ajustes do console): revisor, prompt e notícia recente. */
  regras: RegrasEfetivas;
  /** Ensinamentos do console (etapa 5): exemplos no prompt e regras como aviso no revisor. */
  ensinamentos: Ensinamento[];
}

async function carregarBase(store: OutboundStore): Promise<Base> {
  const [contacts, companies, pesquisas, regras, ensinamentos] = await Promise.all([
    store.contacts(),
    store.companies(),
    store.pesquisas(),
    regrasDoStore(store),
    store.ensinamentos(),
  ]);
  return { contacts, companies, porId: new Map(contacts.map((c) => [c.id, c])), pesquisas, regras, ensinamentos };
}

function dossiesDe(base: Base, contactIds: Iterable<string>): Map<string, Dossie> {
  const out = new Map<string, Dossie>();
  for (const id of contactIds) {
    const contact = base.porId.get(id);
    if (contact) {
      out.set(id, dossieDoContato(contact, base.contacts, base.companies, base.pesquisas, base.regras.mesesNoticia));
    }
  }
  return out;
}

/** Nomes de empresa da base: a carta de um lead não pode citar a empresa de outro. */
function empresasConhecidas(base: Base): string[] {
  const nomes = new Set<string>();
  for (const c of base.companies) if (c.nome.trim()) nomes.add(c.nome.trim());
  for (const c of base.contacts) if (c.empresa?.trim()) nomes.add(c.empresa.trim());
  return [...nomes];
}

function imprimirTabela(letters: Letter[], base: Base): void {
  console.log(
    `  ${"id".padEnd(8)}  ${"contato".padEnd(14)}  ${"empresa".padEnd(26)}  ${"estr.".padEnd(6)}  nota  status`,
  );
  for (const l of letters) {
    const contact = base.porId.get(l.contactId);
    const nome = contact ? (contact.nome.trim().split(/\s+/)[0] ?? "") : "(fora da base)";
    const nota = l.notaFinal === undefined ? "  - " : l.notaFinal.toFixed(1).padStart(4);
    console.log(
      `  ${l.id.slice(0, 8)}  ${cortar(nome, 14).padEnd(14)}  ${cortar(contact?.empresa ?? "", 26).padEnd(26)}  ${cortar(l.estrategia, 6).padEnd(6)}  ${nota}  ${l.status}`,
    );
  }
}

function imprimirMotivos(resultados: ResultadoDaRevisao[], base: Base): void {
  for (const r of resultados) {
    if (r.letter.status !== "reprovada") continue;
    const nome = base.porId.get(r.letter.contactId)?.nome.trim().split(/\s+/)[0] ?? "(fora da base)";
    console.log(`\n  ${r.letter.id.slice(0, 8)} (${nome}) reprovada:`);
    const motivos = r.revisao?.motivos ?? r.letter.notas?.lint ?? [];
    for (const m of motivos) console.log(`    - ${m}`);
  }
}

function resumo(letters: Letter[]): string {
  const por = (status: Letter["status"]) => letters.filter((l) => l.status === status).length;
  return `${por("draft")} em draft, ${por("reprovada")} reprovadas, ${por("aprovada")} aprovadas, ${por("enviada")} enviadas`;
}

/**
 * Mutação curta: relê as cartas, encaixa as novas (uma por lead por lote),
 * revisa o lote inteiro de novo (carta nova muda a semelhança das outras) e grava.
 */
/** `--teto-molde`: fração do lote (0 a 1) que um formato pode ocupar. Ausente: o padrão do revisor. */
function tetoDoMolde(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const n = Number(raw.replace(",", "."));
  if (!Number.isFinite(n) || n <= 0 || n > 1) {
    falhar(`--teto-molde inválido: "${raw}". Use uma fração entre 0 e 1, por exemplo 0.3 (30% do lote).`);
  }
  return n;
}

/** O esqueleto repetido no lote (abertura, ponte, pedido), para o redator ver o que variar. */
function imprimirMolde(letters: Letter[], base: Base, teto?: number): void {
  const molde = moldeDasCartas(letters, dossiesDe(base, new Set(letters.map((l) => l.contactId))), {
    ...(teto === undefined ? {} : { teto }),
  });
  console.log(`\n${relatorioDeMolde(molde)}`);
}

async function gravarNoLote(
  lote: string,
  novas: Letter[],
  atividade: string,
  chave: "contato" | "estrategia" = "contato",
  teto?: number,
): Promise<ResultadoDaRevisao[]> {
  return runExclusive("cartas", async () => {
    const store = openStore();
    const base = await carregarBase(store);
    const mescla = mesclarLetters(await store.letters(), novas, chave);
    const doLote = mescla.rows.filter((l) => l.lote === lote);
    const resultados = revisarCartas(doLote, doLote, dossiesDe(base, new Set(doLote.map((l) => l.contactId))), {
      empresasConhecidas: empresasConhecidas(base),
      regras: base.regras,
      regrasEnsinadas: regrasParaRevisor(base.ensinamentos),
      ...(teto === undefined ? {} : { teto }),
    });
    const revisadas = new Map(resultados.map((r) => [r.letter.id, r.letter]));
    const rows = mescla.rows.map((l) => revisadas.get(l.id) ?? l);
    await store.saveLetters(rows);
    const finais = rows.filter((l) => l.lote === lote);
    await logAgentActivity(store, {
      actor: "mork",
      kind: "observacao",
      summary: `${atividade} Lote ${lote}: ${resumo(finais)}.`,
    });
    logger.info("outbound.cartas.gravar", {
      lote,
      novas: mescla.novas,
      substituidas: mescla.substituidas,
      preservadas: mescla.preservadas.length,
    });
    for (const p of mescla.preservadas) {
      console.log(
        `  (carta do contato ${p.contactId.slice(0, 8)} mantida: já foi aprovada, enviada ou avaliada pelo Luigi com outro texto)`,
      );
    }
    return resultados;
  });
}

async function cmdDossie(values: { contact?: string; json?: boolean }): Promise<void> {
  if (!values.contact) uso();
  const base = await carregarBase(openStore());
  const ref = values.contact;
  const achados = base.contacts.filter((c) => c.id === ref || c.id.startsWith(ref));
  if (achados.length === 0)
    falhar(`Contato "${ref}" não encontrado. Use o id (ou o começo dele) que aparece no console.`);
  if (achados.length > 1) falhar(`"${ref}" casa com ${achados.length} contatos. Passe mais caracteres do id.`);
  const dossie = dossieDoContato(
    achados[0] as Contact,
    base.contacts,
    base.companies,
    base.pesquisas,
    base.regras.mesesNoticia,
  );
  if (values.json) {
    console.log(JSON.stringify(dossie, null, 2));
    return;
  }
  const fortes = fatosFortes(dossie);
  console.log(
    `Dossiê de ${dossie.primeiroNome} · ${dossie.cargo || "(sem cargo)"} · ${dossie.empresa || "(sem empresa)"}`,
  );
  console.log(`  contato ${dossie.contactId}   hash ${dossie.hash}`);
  console.log(`  colegas na lista: ${dossie.colegas.length > 0 ? dossie.colegas.join(", ") : "nenhum"}`);
  console.log(`  fatos: ${dossie.fatos.length} (${fortes.length} com ${PALAVRAS_FATO_FORTE} ou mais palavras)`);
  for (const f of dossie.fatos) {
    const marca = ehFatoForte(f) ? "*" : " ";
    const quando = f.data ? ` (${f.data}${f.recente ? ", recente" : ", mais de 12 meses"})` : "";
    console.log(`  ${marca} [${f.id}] (${f.fonte}${quando}) ${f.texto}`);
  }
  console.log(
    dossieFraco(dossie)
      ? '  veredito: SEM GANCHO (menos de 2 fatos fortes). O lead vai para a fila "sem gancho" e não recebe carta.'
      : "  veredito: tem gancho. Os fatos com * sustentam uma carta.",
  );
}

async function cmdGerar(values: {
  lote?: string;
  segmento?: string;
  limite?: string;
  oferta?: string;
  "dry-run"?: boolean;
  confirm?: boolean;
  fallback?: boolean;
}): Promise<void> {
  if (!values.lote) uso();
  if (values["dry-run"] === values.confirm)
    falhar("Escolha um: --dry-run (só lista) ou --confirm (escreve as cartas).");
  const limite = values.limite === undefined ? undefined : Number(values.limite);
  if (limite !== undefined && (!Number.isInteger(limite) || limite <= 0))
    falhar(`--limite inválido: "${values.limite}".`);
  const lote = values.lote;
  const ofertasDoLote = ofertas(values.oferta);

  const store = openStore();
  const base = await carregarBase(store);
  const [enrollments, letters] = await Promise.all([store.enrollments(), store.letters()]);
  const selecao = selecionarCandidatos({
    contacts: base.contacts,
    companies: base.companies,
    enrollments,
    letters,
    lote,
    segmento: values.segmento,
    limite,
    pesquisas: base.pesquisas,
  });

  console.log(`Lote ${lote}${values.segmento ? ` · segmento ${values.segmento}` : ""}`);
  console.log(
    `  entram: ${selecao.entram.length}   sem gancho: ${selecao.semGancho.length}   já com carta: ${selecao.jaComCarta}   além do limite: ${selecao.alemDoLimite}`,
  );
  if (selecao.entram.length + selecao.semGancho.length + selecao.jaComCarta === 0) {
    console.log(
      "  Nenhum contato ativo fora de campanha. Importe um lote novo do Clay (pnpm outbound:import) e rode de novo.",
    );
    return;
  }

  if (values["dry-run"]) {
    if (selecao.entram.length > 0) console.log("\n  Receberiam carta:");
    for (const c of selecao.entram) {
      console.log(
        `    ${c.contact.id.slice(0, 8)}  ${cortar(c.dossie.primeiroNome, 14).padEnd(14)}  ${cortar(c.dossie.empresa, 28).padEnd(28)}  ${fatosFortes(c.dossie).length} fatos fortes`,
      );
    }
    if (selecao.semGancho.length > 0) console.log("\n  Sem gancho (não recebem carta):");
    for (const c of selecao.semGancho) {
      console.log(
        `    ${c.contact.id.slice(0, 8)}  ${cortar(c.dossie.primeiroNome, 14).padEnd(14)}  ${cortar(c.dossie.empresa, 28).padEnd(28)}  ${fatosFortes(c.dossie).length} fatos fortes`,
      );
    }
    console.log("\n  Nada foi escrito nem gravado (--dry-run).");
    if (!anthropicKey())
      console.log("  Para gerar de verdade, defina OUTBOUND_ANTHROPIC_API_KEY no .env.local e rode com --confirm.");
    return;
  }

  if (!anthropicKey()) {
    falhar(
      "Geração de carta desligada: defina OUTBOUND_ANTHROPIC_API_KEY no .env.local. Não há outro provedor para a carta.",
    );
  }
  const guia = await carregarGuiaDeVoz();
  console.log(
    `  modelo ${CARTA_MODEL} · guia de voz: ${guia.origem === "arquivo" ? (guia.arquivo ?? "arquivo") : "padrão embutido (nenhum GUIA-VOZ-V4.md, V3 ou V2 encontrado)"}`,
  );
  const conhecidas = empresasConhecidas(base);
  let escritas = 0;
  let falhas = 0;
  let semGanchoPelaIa = 0;

  for (const { contact, dossie } of selecao.entram) {
    const rotulo = `${contact.id.slice(0, 8)} (${dossie.primeiroNome})`;
    try {
      // Rede FORA do lock: lê o lote como está, escreve, revisa em memória.
      const doLote = (await store.letters()).filter((l) => l.lote === lote && l.contactId !== contact.id);
      const idsDeColegas = new Set(colegasDoContato(contact, base.contacts).map((c) => c.id));
      const deColegas = doLote.filter((l) => idsDeColegas.has(l.contactId));
      const evitar = {
        motivos: deColegas.map((l) => l.motivo),
        aberturas: deColegas.map((l) => aberturaDe(l.toques[0]?.corpo ?? "")).filter(Boolean),
      };
      const opts = {
        lote,
        oferta: ofertasDoLote,
        guiaDeVoz: guia.texto,
        evitar,
        fallback: values.fallback,
        regras: base.regras,
        exemplos: exemplosParaPrompt(base.ensinamentos, ["verbo"]),
      };
      // PRD §6.4: reprovou, reescreve uma vez; reprovou de novo, vai para o Luigi.
      const { letter: carta, revisao } = await escreverComUmaReescrita(
        (correcoes) => gerarCarta(dossie, { ...opts, correcoes }),
        (letter) =>
          revisar(letter, dossie, doLote, {
            empresasConhecidas: conhecidas,
            colegas: idsDeColegas,
            regras: base.regras,
          }),
      );
      await gravarNoLote(lote, [carta], `Carta escrita para o contato ${contact.id.slice(0, 8)}.`);
      escritas += 1;
      console.log(`  ✓ ${rotulo}: ${revisao.aprovado ? "draft" : "reprovada"} (nota ${revisao.notaFinal.toFixed(1)})`);
    } catch (err) {
      if (err instanceof CartaSemGanchoError) {
        // A IA leu o dossiê e não achou motivo real: resultado honesto, não falha.
        semGanchoPelaIa += 1;
        console.log(`  - ${rotulo}: sem gancho${err.motivo ? ` (${err.motivo})` : ""}`);
        continue;
      }
      falhas += 1;
      console.error(`  ✖ ${rotulo}: ${err instanceof Error ? err.message : String(err)}`);
      // Chave errada ou conta sem o modelo: não adianta tentar o resto do lote.
      if (err instanceof Error && /OUTBOUND_ANTHROPIC_API_KEY|não tem acesso ao modelo/.test(err.message)) break;
    }
  }
  const finais = (await store.letters()).filter((l) => l.lote === lote);
  console.log(
    `\n✓ ${escritas} cartas escritas, ${semGanchoPelaIa} sem gancho segundo a IA, ${falhas} falhas. Lote ${lote}: ${resumo(finais)}.`,
  );
  console.log("  Nada foi enviado. Veja com: pnpm outbound:cartas listar --lote " + lote);
  if (falhas > 0) process.exitCode = 1;
}

/** `--file` aceita arquivo ou pasta: da pasta entram os .json, em ordem alfabética. */
async function arquivosDeCartas(entradas: string[]): Promise<string[]> {
  const out: string[] = [];
  for (const entrada of entradas) {
    let stat;
    try {
      stat = await fs.stat(entrada);
    } catch {
      falhar(`Arquivo não encontrado: ${entrada}.`);
    }
    if (!stat.isDirectory()) {
      out.push(entrada);
      continue;
    }
    const daPasta = (await fs.readdir(entrada))
      .filter((nome) => nome.endsWith(".json") && !nome.startsWith("preferencias-"))
      .sort()
      .map((nome) => path.join(entrada, nome));
    if (daPasta.length === 0) falhar(`A pasta ${entrada} não tem arquivo .json de cartas.`);
    out.push(...daPasta);
  }
  const unicos = [...new Set(out.map((f) => path.resolve(f)))];
  if (unicos.length !== out.length) falhar("O mesmo arquivo foi passado mais de uma vez em --file.");
  return out;
}

async function cmdImportar(values: {
  file?: string[];
  simulada?: boolean;
  "dry-run"?: boolean;
  "teto-molde"?: string;
}): Promise<void> {
  if (!values.file || values.file.length === 0) uso();
  const teto = tetoDoMolde(values["teto-molde"]);
  const caminhos = await arquivosDeCartas(values.file);
  const lidos = [];
  for (const caminho of caminhos) {
    let json: unknown;
    try {
      json = JSON.parse(await fs.readFile(caminho, "utf8"));
    } catch {
      falhar(`O arquivo ${caminho} não é JSON válido. Nada foi importado.`);
    }
    try {
      lidos.push({ origem: path.basename(caminho), arquivo: parseArquivoDeCartas(json) });
    } catch (err) {
      falhar(`${caminho}: ${err instanceof Error ? err.message : String(err)} Nada foi importado.`);
    }
  }
  const arquivo = juntarArquivosDeCartas(lidos);
  const simulada = values.simulada === true;
  const store = openStore();
  const base = await carregarBase(store);

  const novas: Letter[] = [];
  const rejeitadas = [...arquivo.rejeitadas];
  for (const carta of arquivo.cartas) {
    const contact = base.porId.get(carta.contactId);
    if (!contact) {
      rejeitadas.push({
        origem: carta.origem,
        indice: carta.indice,
        contactId: carta.contactId,
        erro: "contactId não existe na base",
      });
      continue;
    }
    const dossie = dossieDoContato(contact, base.contacts, base.companies, base.pesquisas, base.regras.mesesNoticia);
    novas.push(
      montarLetter(
        // "summary", "empresa.descricao" e afins viram o id do fato no dossiê
        { ...carta.conteudo, fatosUsados: normalizarFatosUsados(carta.conteudo.fatosUsados, dossie) },
        {
          lote: arquivo.lote,
          contactId: contact.id,
          dossieHash: dossie.hash,
          model: arquivo.model,
          atributos: carta.atributos,
          simulada,
          ...(carta.par ? { par: carta.par, variante: carta.variante } : {}),
        },
      ),
    );
  }

  const comAtributos = novas.filter((l) => l.atributos).length;
  const emPares = novas.filter((l) => l.par).length;
  console.log(
    `${caminhos.length === 1 ? `Arquivo ${caminhos[0]}` : `${caminhos.length} arquivos`}: lote ${arquivo.lote}, ${novas.length} cartas válidas (${comAtributos} com atributos${emPares > 0 ? `, ${emPares / 2} pares` : ""}), ${rejeitadas.length} rejeitadas.${simulada ? " Marcadas como SIMULADAS: nunca serão enviadas." : ""}`,
  );
  for (const r of rejeitadas) {
    console.log(
      `  ✖ ${r.origem} item ${r.indice + 1}${r.contactId ? ` (contato ${r.contactId.slice(0, 8)})` : ""}: ${r.erro}`,
    );
  }
  if (novas.length === 0) falhar("Nenhuma carta válida. Nada foi gravado.");
  const avisoDeRejeitadas =
    rejeitadas.length > 0
      ? `\n  ${rejeitadas.length} ${rejeitadas.length === 1 ? "item ficou" : "itens ficaram"} de fora. Corrija e importe de novo: reimportar substitui a carta, não duplica.`
      : "";

  if (values["dry-run"]) {
    // Mesma conta que a gravação faria: encaixa no lote e revisa o lote inteiro.
    const mescla = mesclarLetters(await store.letters(), novas, "estrategia");
    const doLote = mescla.rows.filter((l) => l.lote === arquivo.lote);
    const resultados = revisarCartas(doLote, doLote, dossiesDe(base, new Set(doLote.map((l) => l.contactId))), {
      empresasConhecidas: empresasConhecidas(base),
      regras: base.regras,
      regrasEnsinadas: regrasParaRevisor(base.ensinamentos),
      ...(teto === undefined ? {} : { teto }),
    });
    imprimirTabela(
      resultados.map((r) => r.letter),
      base,
    );
    imprimirMotivos(resultados, base);
    imprimirMolde(doLote, base, teto);
    console.log(`\n  Nada foi gravado (--dry-run).${avisoDeRejeitadas}`);
    return;
  }

  const resultados = await gravarNoLote(
    arquivo.lote,
    novas,
    `Importou ${novas.length} cartas ${simulada ? "simuladas (calibragem)" : "escritas em sessão"}.`,
    "estrategia",
    teto,
  );
  imprimirTabela(
    resultados.map((r) => r.letter),
    base,
  );
  imprimirMotivos(resultados, base);
  imprimirMolde(
    resultados.map((r) => r.letter),
    base,
    teto,
  );
  console.log(
    `\n✓ Lote ${arquivo.lote}: ${resumo(resultados.map((r) => r.letter))}. Nada foi enviado.${avisoDeRejeitadas}`,
  );
  console.log(`  Avaliar: /interno/outbound/calibrar?lote=${encodeURIComponent(arquivo.lote)}`);
}

async function cmdRevisar(values: { lote?: string; "teto-molde"?: string }): Promise<void> {
  if (!values.lote) uso();
  const lote = values.lote;
  const teto = tetoDoMolde(values["teto-molde"]);
  const existe = (await openStore().letters()).some((l) => l.lote === lote);
  if (!existe) falhar(`Lote "${lote}" não tem cartas. Veja os lotes com: pnpm outbound:cartas listar`);
  const resultados = await gravarNoLote(lote, [], "Revisão recalculada.", "contato", teto);
  const base = await carregarBase(openStore());
  imprimirTabela(
    resultados.map((r) => r.letter),
    base,
  );
  imprimirMotivos(resultados, base);
  imprimirMolde(
    resultados.map((r) => r.letter),
    base,
    teto,
  );
  console.log(`\n✓ Lote ${lote}: ${resumo(resultados.map((r) => r.letter))}.`);
}

async function cmdListar(values: { lote?: string }): Promise<void> {
  const store = openStore();
  const letters = await store.letters();
  if (letters.length === 0) {
    console.log("Nenhuma carta ainda. Comece por: pnpm outbound:cartas gerar --lote <nome> --dry-run");
    return;
  }
  if (!values.lote) {
    console.log("Lotes de cartas:");
    for (const lote of [...new Set(letters.map((l) => l.lote))]) {
      console.log(`  ${lote.padEnd(24)} ${resumo(letters.filter((l) => l.lote === lote))}`);
    }
    console.log("\nDetalhe: pnpm outbound:cartas listar --lote <nome>");
    return;
  }
  const doLote = letters.filter((l) => l.lote === values.lote);
  if (doLote.length === 0)
    falhar(`Lote "${values.lote}" não tem cartas. Veja os lotes com: pnpm outbound:cartas listar`);
  console.log(`Lote ${values.lote}: ${resumo(doLote)}`);
  imprimirTabela(doLote, await carregarBase(store));
}

/** Nome de arquivo seguro para o lote (o lote é texto livre). */
function nomeDeArquivo(lote: string): string {
  return (
    lote
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "lote"
  );
}

const METODO_DA_LEITURA = {
  taxa: "Laplace: (aprovadas + 1) / (avaliadas + 2)",
  faixa: `credibilidade de ${Math.round(CONFIANCA * 100)}%, prior uniforme`,
  sinalFraco: `menos de ${MIN_AVALIACOES_SINAL} avaliações no valor`,
  anonimizacao: "nome do lead vira [NOME], empresa vira [EMPRESA], e-mail, link e telefone viram [CONTATO]",
};

function avaliadorOuFalha(raw: string | undefined): string {
  try {
    return validarAvaliador(raw);
  } catch (err) {
    return falhar(err instanceof Error ? err.message : String(err));
  }
}

async function cmdAprender(values: { lote?: string; avaliador?: string; comparar?: string }): Promise<void> {
  if (!values.lote) uso();
  const lote = values.lote;
  // Calibrador local ligado e com este lote: as notas estão na PASTA, não no banco. Ler do banco aqui
  // dava "ninguém avaliou" (ou as notas de uma rodada antiga) logo depois de a pessoa terminar o lote.
  const pastaLocal = dirDoCalibradorLocal(outboundDir());
  const lojaLocal = pastaLocal ? openStore(pastaLocal) : null;
  const usarLocal = lojaLocal ? (await lojaLocal.letters()).some((l) => l.lote === lote) : false;
  const store = usarLocal && lojaLocal ? lojaLocal : openStore();
  if (usarLocal) {
    console.log(
      "  (lendo as notas da pasta do Calibrador local: elas ainda não subiram para o banco; `pnpm outbound:calibrador-local subir --confirm` leva)",
    );
  }
  const [letters, base] = await Promise.all([store.letters(), carregarBase(store)]);
  const doLote = letters.filter((l) => l.lote === lote);
  if (doLote.length === 0) falhar(`Lote "${lote}" não tem cartas. Veja os lotes com: pnpm outbound:cartas listar`);
  const opts = { identidades: identidadesDe(base.contacts), outrasEmpresas: empresasConhecidas(base) };
  // As preferências moram sempre em `.outbound/calibragem/`, venham as notas de onde vierem.
  const dir = path.join(outboundDir(), "calibragem");

  if (values.comparar !== undefined) {
    const nomes = values.comparar.split(",").map((n) => n.trim());
    if (nomes.length !== 2)
      falhar("Use --comparar com dois nomes separados por vírgula, por exemplo: --comparar luigi,alicia");
    const [a, b] = [avaliadorOuFalha(nomes[0]), avaliadorOuFalha(nomes[1])];
    if (a === b) falhar("Para comparar, passe dois avaliadores diferentes (ex.: luigi,alicia).");
    const c = compararAvaliadores(doLote, [a, b], opts);
    const temPares = doLote.some((l) => l.par);
    const cp = temPares ? compararPares(doLote, [a, b], opts) : undefined;
    if (c.comparadas > 0 || !cp) console.log(relatorioDeComparacao(c));
    if (cp) console.log(relatorioDeComparacaoDePares(cp));
    // Guia v4: assunto que cada um abriria e ideia preferida (Calibrador, carta única).
    const ce = compararEscolhas(doLote, [a, b]);
    const textoCe = relatorioDaComparacaoDeEscolhas(ce, rotuloAvaliador);
    if (textoCe) console.log(textoCe);
    if (c.comparadas === 0 && (cp?.comparados ?? 0) === 0 && ce.assuntos.comparadas + ce.ideias.comparadas === 0) {
      console.log(`  Quem avaliou este lote até aqui: ${avaliadoresDe(doLote).join(", ") || "ninguém"}.`);
      return;
    }
    const arquivo = path.join(dir, `comparacao-${nomeDeArquivo(lote)}-${a}-${b}.json`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(
      arquivo,
      JSON.stringify(
        {
          geradoEm: new Date().toISOString(),
          metodo: METODO_DA_LEITURA,
          ...c,
          ...(cp ? { pares: cp } : {}),
          ...(ce.assuntos.comparadas + ce.ideias.comparadas > 0 ? { assuntoEIdeia: ce } : {}),
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
    console.log(`\n✓ Gravado em ${path.relative(process.cwd(), arquivo)} (sem nome, empresa nem contato de lead).`);
    return;
  }

  const avaliador = avaliadorOuFalha(values.avaliador);
  const p = preferencias(comoAvaliador(doLote, avaliador), opts);
  const lp = doLote.some((l) => l.par) ? leituraDePares(doLote, avaliador, opts) : undefined;
  console.log(`Avaliador: ${rotuloAvaliador(avaliador)}.`);
  // Lote de pares sem nota carta a carta: só a leitura dos pares interessa.
  if (!lp || p.avaliadas > 0) console.log(relatorioDePreferencias(p));
  if (lp) console.log(relatorioDePares(lp));
  // Guia v4: contagem por estilo de assunto e ideia preferida (Calibrador, carta única).
  const escolhas = resumoDasEscolhas(doLote, avaliador);
  const textoEscolhas = relatorioDasEscolhas(escolhas);
  if (textoEscolhas) console.log(textoEscolhas);
  // Etapa 5 do Aquário: o que este avaliador ensinou pelo console, ao lado da calibragem.
  const ensinados = await openStore().ensinamentos();
  const secaoEnsinado = secaoEnsinadoPeloConsole(ensinados, avaliador);
  if (secaoEnsinado) console.log(secaoEnsinado);
  if (p.avaliadas === 0 && (lp?.escolhidos ?? 0) === 0 && escolhas.assuntos.total + escolhas.ideias.total === 0) {
    console.log(`  Quem avaliou este lote até aqui: ${avaliadoresDe(doLote).join(", ") || "ninguém"}.`);
    if (avaliador !== "luigi") {
      console.log(
        `  ${rotuloAvaliador(avaliador)} avalia em /interno/outbound/calibrar?lote=${encodeURIComponent(lote)}&avaliador=${avaliador}`,
      );
    }
    return;
  }

  // O arquivo do Luigi mantém o nome de sempre; o de outra pessoa ganha o nome dela.
  const sufixo = avaliador === "luigi" ? "" : `-${avaliador}`;
  const arquivo = path.join(dir, `preferencias-${nomeDeArquivo(lote)}${sufixo}.json`);
  await fs.mkdir(dir, { recursive: true });
  const saida = {
    geradoEm: new Date().toISOString(),
    avaliador,
    metodo: METODO_DA_LEITURA,
    ...p,
    ...(lp ? { escolhasPorPares: lp } : {}),
    ...(escolhas.assuntos.total + escolhas.ideias.total > 0 ? { assuntoEIdeia: escolhas } : {}),
    ensinadoPeloConsole: ensinados
      .filter((x) => x.ativo && x.por === avaliador)
      .map((x) => ({
        agente: x.agente,
        tipo: x.tipo,
        texto: x.texto,
        ...(x.motivo ? { motivo: x.motivo } : {}),
        em: x.em,
      })),
  };
  await fs.writeFile(arquivo, JSON.stringify(saida, null, 2) + "\n", "utf8");
  console.log(`\n✓ Gravado em ${path.relative(process.cwd(), arquivo)} (sem nome, empresa nem contato de lead).`);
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
      contact: { type: "string" },
      json: { type: "boolean", default: false },
      lote: { type: "string" },
      segmento: { type: "string" },
      limite: { type: "string" },
      oferta: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      confirm: { type: "boolean", default: false },
      fallback: { type: "boolean", default: false },
      file: { type: "string", multiple: true },
      simulada: { type: "boolean", default: false },
      by: { type: "string" },
      max: { type: "string" },
      yes: { type: "boolean", default: false },
      resolver: { type: "string" },
      avaliador: { type: "string" },
      comparar: { type: "string" },
      "sem-pesquisa": { type: "boolean", default: false },
      dominio: { type: "string" },
      substituir: { type: "boolean", default: false },
      "teto-molde": { type: "string" },
    },
    strict: true,
  });
  const cmd = positionals[0];
  if (cmd === "dossie") return cmdDossie(values);
  if (cmd === "gerar") return cmdGerar(values);
  if (cmd === "importar") return cmdImportar(values);
  if (cmd === "revisar") return cmdRevisar(values);
  if (cmd === "listar") return cmdListar(values);
  if (cmd === "aprender") return cmdAprender(values);
  if (cmd === "aprovar") return cmdAprovar(values);
  if (cmd === "enviar") return cmdEnviar(values);
  if (cmd === "pendentes") return cmdPendentes(values);
  if (cmd === "retomar") return cmdRetomar(values);
  if (cmd === "agenda") return cmdAgenda();
  if (cmd === "pesquisa") return cmdPesquisa(positionals[1], values);
  if (cmd === "criticar") return cmdCriticar(values);
  if (cmd === "linkedin") return cmdLinkedin(values);
  uso();
}

main().catch((err) => {
  console.error(`✖ cartas falhou: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
