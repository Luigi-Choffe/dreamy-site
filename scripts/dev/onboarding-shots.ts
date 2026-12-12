/**
 * Prints do ONBOARDING da temporada (docs/TEMPORADAS.md, temporada/onboarding.ts)
 * no lote DEMO `calibragem-04`: boas-vindas, "você falou, a gente mudou", a
 * abertura com a casa, cada parada do tour, a carta de treino, os atalhos e a
 * primeira carta. Confere também que recarregar no meio volta para o mesmo
 * passo, que o "Como usar" reabre o tour e (para o Luigi) a versão neutra.
 *
 * Grava SÓ no store de demo. Rode `pnpm outbound:demo` ANTES (a temporada
 * começa do zero) e depois (para zerar). As imagens vão para `.outbound/qa/`
 * (fora do git): com tema local, elas mostram conteúdo pessoal.
 *
 * Uso: `pnpm exec tsx scripts/dev/onboarding-shots.ts <1440|390> <avaliador> [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const largura = process.argv[2] === "390" ? 390 : 1440;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(process.argv[4] ?? path.join(".outbound", "qa", "onboarding", avaliador), String(largura));
const base = process.argv[5] ?? "http://localhost:3000";
const URL = `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04&avaliador=${avaliador}`;
const URL_LUIGI = `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04`;

let n = 0;
const erros: string[] = [];
async function print(p: Page, nome: string, espera = 450) {
  await p.waitForTimeout(espera);
  n += 1;
  const arquivo = `${String(n).padStart(2, "0")}-${nome}.png`;
  await p.screenshot({ path: path.join(out, arquivo) });
  console.log(`  ${arquivo}`);
}

const palco = (p: Page) => p.locator("[data-onboarding] [role=dialog], [data-onboarding][role=dialog]").first();

async function falhar(msg: string): Promise<never> {
  throw new Error(msg);
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({
    viewport: { width: largura, height: largura === 390 ? 844 : 900 },
    deviceScaleFactor: 2,
  });
  const p = await ctx.newPage();
  p.on("console", (m) => {
    if (m.type() === "error" || m.type() === "warning") erros.push(m.text().slice(0, 400));
  });
  p.on("pageerror", (e) => erros.push(`pageerror: ${e.message}`));
  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });
  const passo = (nome: string) => p.locator(`[data-onb-passo="${nome}"]`);
  const seguir = (nome: string) => passo(nome).locator("[data-onb-seguir]").last();
  const temBoasVindas = await passo("boas-vindas")
    .waitFor({ timeout: 8_000 })
    .then(() => true)
    .catch(() => false);

  if (temBoasVindas) {
    // 1. Boas-vindas.
    await print(p, "boas-vindas", 900);
    if (largura === 390) {
      await palco(p).evaluate((el) => el.closest("[data-onboarding]")?.scrollTo({ top: 9999 }));
      await print(p, "boas-vindas-fim");
    }
    await seguir("boas-vindas").click();

    // 2. Você falou, a gente mudou. Recarregar aqui precisa voltar para este passo.
    await passo("antes-depois").waitFor();
    await p.waitForTimeout(1300);
    await p.reload({ waitUntil: "networkidle" });
    await passo("antes-depois")
      .waitFor({ timeout: 10_000 })
      .catch(() => falhar("recarregar no meio não voltou para o passo 'antes-depois'"));
    console.log("  ok: recarregar volta para o mesmo passo");
    await print(p, "voce-falou-1", 800);
    for (let i = 2; i <= 9; i += 1) {
      const botao = p.getByRole("button", { name: /Próximo cartão|Ver o fecho/ });
      const fecho = /fecho/.test((await botao.getAttribute("aria-label")) ?? "");
      await botao.click();
      await print(p, fecho ? "voce-falou-fecho" : `voce-falou-${i}`, fecho ? 900 : 450);
      if (fecho) break;
    }
    await seguir("antes-depois").click();
  }

  // 3. A abertura que já existia (envelope, carta, casa).
  const dialogo = p.getByRole("dialog");
  await dialogo.getByRole("button").first().waitFor({ timeout: 15_000 });
  await print(p, "abertura-envelope", 600);
  await dialogo.getByRole("button").first().click();
  const casas = dialogo.locator("fieldset button");
  if (await casas.count()) await casas.nth(3).click();
  await print(p, "abertura-casa", 500);
  await dialogo.getByRole("button").last().click();

  // 4. O tour na tela real.
  const dica = p.locator('[data-onboarding] [role="dialog"]');
  await dica.waitFor({ timeout: 10_000 });
  let parada = 0;
  for (;;) {
    parada += 1;
    await print(p, `tour-${String(parada).padStart(2, "0")}`, 900);
    const proximo = dica.getByRole("button", { name: /Próximo|Concluir/ });
    const rotulo = (await proximo.textContent()) ?? "";
    await proximo.click();
    if (/Concluir/.test(rotulo)) break;
    if (parada > 12) await falhar("o tour não terminou");
  }

  // 5. A carta de treino (opcional).
  const praticar = seguir("treino");
  if (await praticar.isVisible({ timeout: 3_000 }).catch(() => false)) {
    await print(p, "treino-convite", 600);
    await praticar.click();
    await print(p, "treino", 700);
    const treino = p.getByRole("dialog");
    await treino.locator("fieldset button").first().click();
    await print(p, "treino-assunto");
    await treino
      .getByRole("button", { name: /Prefiro esta/ })
      .first()
      .click();
    await treino.getByRole("button", { name: "Enviaria", exact: true }).click();
    await print(p, "treino-enviaria");
    await treino.getByRole("group", { name: "Motivos do treino" }).getByRole("button").first().click();
    await treino.getByRole("button", { name: /Eu escreveria assim/ }).click();
    await treino.locator("textarea").first().fill("Uma versão minha, mais curta, só para praticar.");
    await treino.getByRole("button", { name: "Salvar minha versão" }).click();
    await print(p, "treino-reescreveu");
    if (largura === 390) {
      await p
        .locator("[data-onboarding]")
        .first()
        .evaluate((el) => el.scrollTo({ top: 99999 }));
      await print(p, "treino-fim");
    }
    await seguir("treino").click();
  }

  // 6. Atalhos e a primeira carta.
  await passo("atalhos").waitFor({ timeout: 10_000 });
  await print(p, "atalhos", 600);
  await seguir("atalhos").click();
  await print(p, "primeira-carta", 1500);

  // Nada da apresentação volta ao recarregar.
  await p.waitForTimeout(1200);
  await p.reload({ waitUntil: "networkidle" });
  await p.waitForTimeout(1200);
  if (await p.locator("[data-onboarding]").count()) await falhar("a apresentação voltou depois de concluída");
  console.log("  ok: concluída, não volta ao recarregar");

  // 7. "Como usar" reabre.
  await p.getByRole("button", { name: /Como usar/ }).click();
  await print(p, "como-usar-menu", 400);
  await p.getByRole("menuitem", { name: /A tela/ }).click();
  await print(p, "como-usar-tour", 900);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);

  // 8. O Luigi: a versão neutra, só pelo "Como usar".
  await p.goto(URL_LUIGI, { waitUntil: "networkidle" });
  await p.waitForTimeout(800);
  if (await p.locator("[data-onboarding]").count()) await falhar("o Luigi não deveria ver a apresentação sozinho");
  // No demo o lote do Luigi já está todo avaliado: sem carta na tela, o "Como usar" oferece só os atalhos.
  await p.getByRole("button", { name: /Como usar/ }).click();
  await print(p, "luigi-como-usar", 300);
  await p.getByRole("menuitem", { name: /Atalhos/ }).click();
  await print(p, "luigi-atalhos", 600);

  await b.close();
  for (const e of [...new Set(erros)]) console.log(`  console: ${e}`);
  console.log(`Prints em ${out}`);
}

main().catch((err) => {
  console.error(err);
  for (const e of [...new Set(erros)]) console.log(`  console: ${e}`);
  process.exitCode = 1;
  process.exit(1);
});
