/**
 * Screenshots e GIFs da FASE 3 de uma temporada (docs/TEMPORADAS.md): bichinhos
 * com nome, caneta vermelha (modo editora), bastão de luz e o mar, closet do
 * MORK, canteiro, caneca e a conquista, a tela final com o mar completo, a
 * colheita e o certificado de adoção (com a página de impressão em PDF).
 * Antes era só a fase 2: de uma temporada (docs/TEMPORADAS.md): o
 * paraquedas (abertura, kg da reescrita, figurinha do marco, fim), o selo
 * desenhado, o mapa das cartas (abre, arrasta, escolhe, dobra) e o quadro de
 * investigação (fichas, arrasto, carimbo final), no lote DEMO `calibragem-04`.
 * Grava SÓ no store de demo. Rode `pnpm outbound:demo` ANTES e DEPOIS.
 *
 * As imagens vão para `.outbound/qa/` (fora do git): com tema local, mostram
 * conteúdo pessoal.
 * Uso: `pnpm exec tsx scripts/dev/temporada-fase3-shots.ts <1440|390> <avaliador> [pasta] [base]`
 */
import { mkdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const largura = process.argv[2] === "390" ? 390 : 1440;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(
  process.argv[4] ?? path.join(".outbound", "qa", "temporada-2", "fase-3", avaliador),
  String(largura),
);
const base = process.argv[5] ?? "http://localhost:3000";
const URL = `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04&avaliador=${avaliador}`;

type Sharp = (
  input?: unknown,
  opts?: unknown,
) => {
  gif: (o: unknown) => { toFile: (f: string) => Promise<unknown> };
  resize: (w: number) => { png: () => { toBuffer: () => Promise<Buffer> } };
};
const requireLocal = createRequire(path.join(process.cwd(), "node_modules/.pnpm/node_modules/sharp/package.json"));
const sharp = requireLocal("sharp") as Sharp;

async function calma(p: Page) {
  await p
    .locator("[data-reacao]")
    .waitFor({ state: "detached", timeout: 12_000 })
    .catch(() => {});
  await p.waitForTimeout(250);
}

/** `n` quadros a cada `passo` ms; o PNG é o quadro `png` (padrão 1). */
async function sequencia(p: Page, nome: string, acao: () => Promise<void>, n = 9, passo = 160, png = 1) {
  await acao();
  const quadros: Buffer[] = [];
  for (let i = 0; i < n; i += 1) {
    quadros.push(await p.screenshot());
    if (i === png) await p.screenshot({ path: path.join(out, `${nome}.png`) });
    await p.waitForTimeout(passo);
  }
  const lado = largura === 390 ? 390 : 720;
  const reduzidos = await Promise.all(quadros.map((q) => sharp(q).resize(lado).png().toBuffer()));
  await sharp(reduzidos, { join: { animated: true } })
    .gif({ delay: reduzidos.map(() => passo), loop: 0 })
    .toFile(path.join(out, `${nome}.gif`));
  log(`print ${nome} (+gif)`);
}

/** O visual do closet gravado no documento da temporada (store de DEMO, arquivo local). */
async function visualGravado(): Promise<string | undefined> {
  const raw = await readFile(path.join(".outbound-demo", "temporadas.json"), "utf8").catch(() => "[]");
  const docs = JSON.parse(raw) as Array<{ id: string; estado?: { visual?: string } }>;
  return docs.find((d) => d.id === avaliador)?.estado?.visual;
}

const inicio = Date.now();
/** Linha de progresso com o tempo decorrido (sem isso, um passo preso parece "travou"). */
function log(msg: string) {
  console.log(`[${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
}

const foto = async (p: Page, nome: string) => {
  await p.screenshot({ path: path.join(out, `${nome}.png`) });
  log(`print ${nome}`);
};

/** Abre e guarda o paraquedas da vez (se houver), com fotos opcionais. */
async function paraquedas(p: Page, nome?: string) {
  const abrir = p.locator("[data-paraquedas] button");
  try {
    await abrir.first().waitFor({ timeout: 6000 });
  } catch {
    return false;
  }
  if (nome) {
    await sequencia(p, `${nome}-desce`, async () => {}, 12, 220, 11);
    await sequencia(p, `${nome}-aberto`, () => abrir.first().click(), 5, 140, 4);
  } else {
    log("pendente: paraquedas");
    await abrir.first().click();
  }
  await p.waitForTimeout(200);
  await p.locator("[data-paraquedas] button").first().click();
  await p.waitForTimeout(300);
  return true;
}

/** Resolve o que estiver esperando na margem: o bastão (Pronto) e os paraquedas. */
async function pendentes(p: Page) {
  for (let k = 0; k < 6; k += 1) {
    await calma(p);
    const bastao = p.locator("[data-bastao]");
    if (await bastao.count()) {
      log("pendente: bastão (Pronto)");
      await bastao.getByRole("button").last().click();
      await p.waitForTimeout(250);
      continue;
    }
    if (!(await paraquedas(p))) return;
  }
}

async function main() {
  // Nada aqui deve passar de alguns minutos: se passar, sai com erro (em vez de parecer travado).
  const vigia = setTimeout(() => {
    console.error("[vigia] o roteiro passou de 8 minutos: algum passo ficou preso (veja o último log)");
    process.exit(2);
  }, 8 * 60_000);
  vigia.unref();
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({
    viewport: { width: largura, height: largura === 390 ? 844 : 900 },
    deviceScaleFactor: 2,
    hasTouch: largura === 390,
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12_000);
  // Erro de tela vira linha no terminal (o overlay do Next bloqueia cliques e esconderia a causa).
  p.on("pageerror", (e) => console.error("[pageerror]", e.message));
  p.on("console", (m) => {
    if (m.type() === "error") console.error("[console]", m.text().slice(0, 300));
  });
  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });

  const dialogo = p.getByRole("dialog");
  await dialogo.getByRole("button").first().waitFor({ timeout: 30_000 });
  await dialogo.getByRole("button").first().click();
  await p.waitForTimeout(400);
  const casas = dialogo.locator("fieldset button");
  if (await casas.count()) await casas.nth(largura === 390 ? 3 : 0).click();
  await dialogo.getByRole("button").last().click();
  await p.waitForTimeout(600);
  await pendentes(p);

  const cantinho = p.locator('section[aria-label$="progresso e álbum"]');
  const proxima = () => p.getByRole("button", { name: /Próxima|Concluir/ }).click();

  // Carta 1: não enviaria (caso arquivado, primeira exigência da conquista).
  await p.locator('[data-veredito="nao_enviaria"]').first().click();
  await calma(p);
  await proxima();
  await p.waitForTimeout(600);

  // 1. Carta 2: a primeira porção abre o batismo dos bichinhos.
  await p.locator('[data-veredito="enviaria"]').first().click();
  await calma(p);
  const racao = cantinho.locator('button[title^="Servir"]');
  await racao.scrollIntoViewIfNeeded();
  await racao.click();
  await calma(p);
  const batismo = cantinho.locator("form").first();
  await batismo.waitFor({ timeout: 5000 });
  await batismo.scrollIntoViewIfNeeded();
  await batismo.locator('[role="group"] button').first().click();
  await batismo.locator("input").nth(1).fill("Paçoca");
  await p.waitForTimeout(200);
  await foto(p, "01-batizar-bichinhos");
  await batismo
    .getByRole("button")
    .filter({ hasText: /Batizar/ })
    .click();
  await p.waitForTimeout(300);
  await sequencia(p, "02-fala-com-o-nome", () => racao.click(), 8, 160, 2);
  await calma(p);
  await proxima();
  await p.waitForTimeout(600);

  // 2. Carta 3: a caneta vermelha no "eu escreveria assim", e o selo da revisora ao salvar.
  await p.locator('[data-veredito="enviaria"]').first().click();
  await calma(p);
  await p.keyboard.press("e");
  const editor = p.locator('[aria-label="Eu escreveria assim"]');
  await editor.waitFor({ timeout: 10_000 });
  const corpo = editor.locator("textarea").last();
  const original = await corpo.inputValue();
  const palavras = original.split(" ");
  await corpo.fill([...palavras.slice(0, 6), ...palavras.slice(42)].join(" "));
  const editora = editor.getByRole("button", { name: /editora/i });
  if (await editora.count()) {
    await sequencia(p, "03-caneta-vermelha", () => editora.click(), 6, 120, 4);
    await editor
      .locator("p.whitespace-pre-wrap")
      .scrollIntoViewIfNeeded()
      .catch(() => {});
    await foto(p, "04-caneta-vermelha-riscos");
  }
  await sequencia(
    p,
    "05-selo-revisora",
    () => editor.getByRole("button", { name: /Salvar minha versão/ }).click(),
    8,
    160,
    1,
  );
  await calma(p);
  const pular = p
    .getByRole("dialog")
    .getByRole("button")
    .filter({ hasText: /Agora não|Pular/ });
  if (await pular.count()) await pular.first().click();
  await pendentes(p);
  // Reabre a mesma carta: o rótulo do modo editora agora diz que o selo foi conquistado.
  await p.keyboard.press("e");
  await editor.waitFor();
  const editora2 = editor.getByRole("button", { name: /editora/i });
  if (await editora2.count()) {
    await editora2.click();
    const rotulo = editor.locator("p[aria-live]").filter({ hasText: /na temporada/ });
    await rotulo.waitFor();
    await p.waitForTimeout(300);
    const texto = (await rotulo.textContent()) ?? "";
    if (!/conquistad/.test(texto)) throw new Error(`modo editora sem "conquistado" depois de salvar: "${texto}"`);
    // Print do painel da caneta (o editor rola sozinho para o campo; o recorte não depende da rolagem).
    await rotulo.locator("xpath=..").screenshot({ path: path.join(out, "05b-caneta-vermelha-conquistado.png") });
    log("print 05b-caneta-vermelha-conquistado");
  }
  await p.keyboard.press("Escape");
  await editor.waitFor({ state: "detached" });
  await proxima();
  await p.waitForTimeout(600);

  // 3. Carta 4: o marco traz o bastão de luz; ela balança (setas) e o mar acende.
  await p.locator('[data-veredito="enviaria"]').first().click();
  await calma(p);
  await proxima();
  await calma(p);
  await calma(p);
  const bastao = p.locator("[data-bastao]");
  await bastao.waitFor({ timeout: 8000 });
  await foto(p, "06-bastao-de-luz");
  const slider = bastao.getByRole("slider");
  await slider.focus();
  await sequencia(
    p,
    "07-bastao-mar-aceso",
    async () => {
      for (let i = 0; i < 8; i += 1) {
        await p.keyboard.down(i % 2 ? "ArrowLeft" : "ArrowRight");
        await p.waitForTimeout(90);
        await p.keyboard.up(i % 2 ? "ArrowLeft" : "ArrowRight");
      }
    },
    6,
    160,
    5,
  );
  await bastao.getByRole("button").last().click();
  await pendentes(p);

  // 4. O cantinho: canteiro, caneca, closet e álbum (estrelas e conquista).
  await cantinho.scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await foto(p, "08-cantinho-canteiro-e-caneca");
  const closet = cantinho.getByRole("button", { name: /Closet/ });
  if (await closet.count()) {
    await closet.click();
    const painel = cantinho.locator("ul[aria-label]").filter({ has: p.getByRole("button", { name: /Sem nada/ }) });
    const chibi = painel.getByRole("button", { name: /chibi/i });
    if (!(await chibi.isEnabled()))
      throw new Error("o item chibi do closet ainda está travado nesta altura do roteiro");
    await chibi.click();
    // Só segue quando a escolha pegou na tela (aria-pressed) E no store (o documento da temporada).
    await p.waitForFunction(
      () => document.querySelector('button[aria-pressed="true"][title*="chibi" i]') !== null,
      undefined,
      { timeout: 5000 },
    );
    await p.waitForTimeout(900);
    const gravado = await visualGravado();
    if (gravado !== "chibi") throw new Error(`closet: o visual gravado no store é "${gravado}", esperado "chibi"`);
    log(`closet: visual gravado no store = ${gravado}`);
    await painel.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await p.waitForTimeout(250);
    await foto(p, "09-closet-do-mork");
    await closet.click();
  }
  await cantinho.getByRole("button", { name: /Álbum/ }).click();
  await p.waitForTimeout(300);
  // O bloco das estrelas e da conquista (logo abaixo das figurinhas).
  const extras = cantinho.locator("h4").filter({ hasText: /de \d/ }).first();
  await extras.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await p.waitForTimeout(250);
  await foto(p, "10-album-estrelas-e-conquista");
  await cantinho.getByRole("button", { name: /Álbum/ }).click();

  // Cartas 5 a 16; na pausa do meio, aceitar (a conquista fecha no mesmo clique).
  for (let i = 5; i <= 16; i += 1) {
    log(`carta ${i}`);
    await p
      .locator(`[data-veredito="${i % 3 ? "enviaria" : "nao_enviaria"}"]`)
      .first()
      .click();
    await p.waitForTimeout(350);
    await proxima();
    await p.waitForTimeout(450);
    await pendentes(p);
    const pausa = cantinho.locator(":scope > div.border-b button").first();
    if (i < 16 && (await pausa.count())) {
      await pausa.scrollIntoViewIfNeeded();
      await sequencia(p, "11-conquista-tres-coisas", () => pausa.click(), 8, 160, 2);
      await pendentes(p);
      await cantinho.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await p.waitForTimeout(250);
      await foto(p, "11b-caneca-cheia");
    }
  }

  // 5. A tela final: o mar completo, o certificado, a colheita.
  await pendentes(p);
  const fim = p.locator('section[aria-labelledby="fim-da-temporada"]');
  await fim.waitFor({ timeout: 20_000 });
  await pendentes(p);
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(400);
  const ong = fim.locator("#ong-da-temporada");
  if (await ong.count()) {
    await ong.fill("ONG de exemplo");
    await fim.getByRole("button", { name: "Guardar" }).click();
    await p.waitForTimeout(800);
  }
  const certificado = p.locator("[data-certificado]");
  if (await certificado.count()) {
    await certificado.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    await foto(p, "12-certificado-de-adocao");
  }
  const colheita = fim.locator("svg[shape-rendering]").first();
  if (await colheita.count()) {
    await colheita.scrollIntoViewIfNeeded();
    await sequencia(p, "13-colheita", async () => {}, 8, 140, 3);
  }
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(out, "14-final.png"), fullPage: true });

  // 6. A página de impressão do certificado (o PDF que ela baixaria).
  if (await certificado.count()) {
    await p.evaluate(() => {
      window.print = () => {};
    });
    await certificado.getByRole("button").click();
    await p.waitForTimeout(300);
    await p.emulateMedia({ media: "print" });
    await p.screenshot({ path: path.join(out, "15-certificado-impressao.png") });
    if (largura === 1440) await p.pdf({ path: path.join(out, "15-certificado.pdf"), format: "A4" });
  }
  await b.close();
  console.log(`prints em ${out}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
