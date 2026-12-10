/**
 * Comandos da pesquisa da empresa (PRD-PROSPECT §14, melhoria 3), chamados por
 * `scripts/outbound/cartas.ts`:
 *
 *   pesquisa listar [--sem-pesquisa] [--segmento <s>] [--limite n]
 *       empresas dos contatos ativos, por domínio, com quantos fatos já têm;
 *       --sem-pesquisa mostra só as que ainda não têm (a fila do agente de pesquisa)
 *   pesquisa gravar --file <json> [--file ...] [--substituir] [--confirm]
 *       importa fatos coletados em sessão (site, notícia, página da empresa no
 *       LinkedIn), valida o formato e rejeita texto com e-mail, telefone ou link.
 *       Sem --confirm é dry-run. --substituir troca os fatos guardados da empresa
 *       em vez de somar (os ids voltam a contar do 1). `"gancho": true` num fato
 *       marca o gancho principal da empresa (troca o anterior); sem nenhum marcado,
 *       o primeiro fato é o gancho. `data` (AAAA-MM-DD ou AAAA-MM) vale para
 *       qualquer fonte, não só notícia
 *   pesquisa ver --dominio <dominio>
 *       fatos guardados de uma empresa, com fonte, data, link, se é recente e qual é o gancho
 *
 * Nada aqui escreve carta, inscreve ou envia. Leitura não pega o lock; a gravação
 * é curta e sob `runExclusive`. Nenhum acesso à rede: quem lê as páginas é o
 * agente em sessão, antes de rodar `gravar`.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { logger } from "../../src/lib/observability/logger";
import { logAgentActivity } from "../../src/lib/outbound/agent-log";
import { empresaDoContato } from "../../src/lib/outbound/cartas-core";
import {
  aplicarMesclas,
  lerArquivoDePesquisa,
  mapaDePesquisa,
  ganchoDaPesquisa,
  MESES_NOTICIA_RECENTE,
  mesclarPesquisa,
  noticiaRecente,
  normalizarDominio,
  type PesquisaDeEntrada,
  type ResultadoDaMescla,
} from "../../src/lib/outbound/pesquisa";
import { openStore, runExclusive } from "../../src/lib/outbound/store";

function falhar(mensagem: string): never {
  console.error(`✖ ${mensagem}`);
  process.exit(1);
}

function cortar(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n - 1)}…`;
}

function usoPesquisa(): never {
  console.error(
    [
      "Uso: pnpm outbound:cartas pesquisa <listar|gravar|ver>",
      "  pesquisa listar [--sem-pesquisa] [--segmento <s>] [--limite n]",
      "  pesquisa gravar --file <json> [--file ...] [--substituir] [--confirm]",
      "  pesquisa ver --dominio <dominio>",
    ].join("\n"),
  );
  process.exit(1);
}

async function cmdListar(values: { "sem-pesquisa"?: boolean; segmento?: string; limite?: string }): Promise<void> {
  const limite = values.limite === undefined ? undefined : Number(values.limite);
  if (limite !== undefined && (!Number.isInteger(limite) || limite <= 0))
    falhar(`--limite inválido: "${values.limite}".`);
  const store = openStore();
  const [contacts, companies, pesquisas] = await Promise.all([store.contacts(), store.companies(), store.pesquisas()]);
  const mapa = mapaDePesquisa({
    contacts,
    companies,
    pesquisas,
    empresaDoContato: (c) => empresaDoContato(c, companies),
    segmento: values.segmento,
  });
  const semPesquisa = mapa.empresas.filter((e) => e.fatos === 0);
  const lista = values["sem-pesquisa"] ? semPesquisa : mapa.empresas;
  const mostradas = limite === undefined ? lista : lista.slice(0, limite);

  console.log(
    `Empresas de contatos ativos${values.segmento ? ` · segmento ${values.segmento}` : ""}: ${mapa.empresas.length} (${semPesquisa.length} sem pesquisa). Contatos sem domínio de empresa: ${mapa.semDominio}.`,
  );
  if (lista.length === 0) {
    console.log(
      values["sem-pesquisa"]
        ? "  Todas já têm pesquisa. Veja uma com: pnpm outbound:cartas pesquisa ver --dominio <dominio>"
        : "  Nenhuma empresa com domínio entre os contatos ativos. Importe um lote do Clay com a coluna de domínio.",
    );
    return;
  }
  console.log(`  ${"domínio".padEnd(30)}  ${"empresa".padEnd(28)}  ${"segmento".padEnd(18)}  contatos  descr.  fatos`);
  for (const e of mostradas) {
    console.log(
      `  ${cortar(e.dominio, 30).padEnd(30)}  ${cortar(e.empresa, 28).padEnd(28)}  ${cortar(e.segmento || "-", 18).padEnd(18)}  ${String(e.contatos).padStart(8)}  ${(e.temDescricao ? "sim" : "não").padEnd(6)}  ${String(e.fatos).padStart(5)}`,
    );
  }
  if (mostradas.length < lista.length) console.log(`  … e mais ${lista.length - mostradas.length} (use --limite).`);
  if (values["sem-pesquisa"]) {
    console.log(
      "\n  Próximo passo: o agente de pesquisa lê o site e busca notícias destas empresas, escreve o JSON e roda pnpm outbound:cartas pesquisa gravar --file <json>.",
    );
  }
}

async function lerArquivos(arquivos: string[]): Promise<{ entradas: PesquisaDeEntrada[]; rejeitados: number }> {
  const entradas: PesquisaDeEntrada[] = [];
  let rejeitados = 0;
  const agora = new Date();
  for (const arquivo of arquivos) {
    let json: unknown;
    try {
      json = JSON.parse(await fs.readFile(arquivo, "utf8"));
    } catch {
      falhar(`Não consegui ler ${arquivo} como JSON. Nada foi gravado.`);
    }
    let lido;
    try {
      lido = lerArquivoDePesquisa(json, agora);
    } catch (err) {
      falhar(`${arquivo}: ${err instanceof Error ? err.message : String(err)} Nada foi gravado.`);
    }
    const nome = path.basename(arquivo);
    for (const r of lido.rejeitados) {
      const onde = `${nome} item ${r.indice + 1}${r.dominio ? ` (${r.dominio})` : ""}${r.fato === undefined ? "" : ` fato ${r.fato + 1}`}`;
      console.log(`  ✖ ${onde}: ${r.erro}`);
    }
    rejeitados += lido.rejeitados.length;
    entradas.push(...lido.pesquisas);
  }
  return { entradas, rejeitados };
}

function imprimirMescla(m: ResultadoDaMescla, agora: Date): void {
  console.log(
    `  ${m.pesquisa.dominio} (${m.pesquisa.empresa}): ${m.novos.length} novos, ${m.repetidos} repetidos, ${m.pesquisa.fatos.length} no total`,
  );
  for (const f of m.novos) {
    const quando = f.data ? ` · ${f.data} · ${noticiaRecente(f.data, agora) ? "recente" : "antiga"}` : "";
    console.log(`    + [${f.id}]${f.gancho ? " · GANCHO" : ""}${quando} ${f.texto}`);
  }
}

async function cmdGravar(values: { file?: string[]; substituir?: boolean; confirm?: boolean }): Promise<void> {
  if (!values.file || values.file.length === 0) usoPesquisa();
  const { entradas, rejeitados } = await lerArquivos(values.file);
  if (entradas.length === 0) falhar("Nenhum fato válido nos arquivos. Nada foi gravado.");
  const substituir = values.substituir === true;
  const agora = new Date();

  const mesclar = (atuais: Awaited<ReturnType<ReturnType<typeof openStore>["pesquisas"]>>) => {
    const porId = new Map(atuais.map((p) => [p.id, p]));
    const mesclas: ResultadoDaMescla[] = [];
    for (const e of entradas) {
      const m = mesclarPesquisa(porId.get(e.dominio), e, agora, substituir);
      porId.set(e.dominio, m.pesquisa);
      mesclas.push(m);
    }
    // O mesmo domínio em dois arquivos: vale a última mescla (que já inclui a anterior).
    const finais = [...new Map(mesclas.map((m) => [m.pesquisa.id, m.pesquisa])).values()];
    return { mesclas, finais };
  };

  if (!values.confirm) {
    const { mesclas } = mesclar(await openStore().pesquisas());
    for (const m of mesclas) imprimirMescla(m, agora);
    const novos = mesclas.reduce((n, m) => n + m.novos.length, 0);
    console.log(
      `\n  ${entradas.length} empresas, ${novos} fatos novos, ${rejeitados} rejeitados. Nada foi gravado (dry-run). Para gravar: repita com --confirm.`,
    );
    return;
  }

  const { mesclas, novos } = await runExclusive("pesquisas", async () => {
    const store = openStore();
    const atuais = await store.pesquisas();
    const { mesclas, finais } = mesclar(atuais);
    await store.savePesquisas(aplicarMesclas(atuais, finais));
    const novos = mesclas.reduce((n, m) => n + m.novos.length, 0);
    await logAgentActivity(store, {
      actor: "mork",
      kind: "observacao",
      summary: `Pesquisa de empresa gravada: ${finais.length} empresas, ${novos} fatos novos${substituir ? " (substituindo os anteriores)" : ""}.`,
    });
    logger.info("outbound.pesquisa.gravar", { empresas: finais.length, novos, rejeitados, substituir });
    return { mesclas, novos };
  });
  for (const m of mesclas) imprimirMescla(m, agora);
  console.log(`\n✓ ${entradas.length} empresas, ${novos} fatos novos gravados, ${rejeitados} rejeitados.`);
  console.log(
    "  Os dossiês dos contatos destas empresas já trazem os fatos: pnpm outbound:cartas dossie --contact <id>",
  );
}

async function cmdVer(values: { dominio?: string }): Promise<void> {
  if (!values.dominio) usoPesquisa();
  const dominio = normalizarDominio(values.dominio);
  if (!dominio) falhar(`Domínio "${values.dominio}" inválido (ex.: acme.com.br).`);
  const pesquisa = (await openStore().pesquisas()).find((p) => p.dominio === dominio);
  if (!pesquisa) {
    falhar(`${dominio} ainda não tem pesquisa. Veja a fila com: pnpm outbound:cartas pesquisa listar --sem-pesquisa`);
  }
  const agora = new Date();
  console.log(
    `Pesquisa de ${pesquisa.empresa} (${pesquisa.dominio}) · atualizada em ${pesquisa.atualizadoEm.slice(0, 10)}`,
  );
  const gancho = ganchoDaPesquisa(pesquisa);
  for (const f of pesquisa.fatos) {
    const quando = f.data
      ? ` · ${f.data} · ${noticiaRecente(f.data, agora) ? "recente" : `mais de ${MESES_NOTICIA_RECENTE} meses`}`
      : "";
    const marca = f.id === gancho?.id ? (f.gancho ? " · GANCHO" : " · GANCHO (primeiro fato)") : "";
    console.log(`  [${f.id}]${marca}${quando} ${f.texto}`);
    console.log(`      ${f.url} (coletado em ${f.coletadoEm.slice(0, 10)})`);
  }
}

export async function cmdPesquisa(
  acao: string | undefined,
  values: {
    "sem-pesquisa"?: boolean;
    segmento?: string;
    limite?: string;
    file?: string[];
    substituir?: boolean;
    confirm?: boolean;
    dominio?: string;
  },
): Promise<void> {
  if (acao === "listar") return cmdListar(values);
  if (acao === "gravar") return cmdGravar(values);
  if (acao === "ver") return cmdVer(values);
  usoPesquisa();
}
