/**
 * Screenshots da bandeja "Esperando alguém" do Aquário (docs/AQUARIO-INTERATIVO.md,
 * etapa 2), no modo demo: bandeja aberta, arrastando (alvos acesos), soltando no
 * agente (aviso com "ver na fila"), menu "Atribuir a…" e a lista no celular. Grava
 * demandas SÓ no store de demo; rode `pnpm outbound:demo` depois para zerar.
 * Uso: `pnpm exec tsx scripts/dev/bandeja-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { chromium, type Locator, type Page } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/aquario-interativo/etapa-2";
const base = process.argv[3] ?? "http://localhost:3000";
const PATH = "/interno/outbound/mork?demo=1";

async function centro(l: Locator) {
  const b = await l.boundingBox();
  if (!b) throw new Error("elemento sem caixa");
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
}

async function preparar(p: Page) {
  await p.goto(base + PATH, { waitUntil: "networkidle", timeout: 120_000 });
  const lente = p.locator('section[aria-label^="Aquário"]:visible').first();
  await lente.scrollIntoViewIfNeeded();
  await p.evaluate(() => window.scrollBy(0, 160));
  await p.waitForTimeout(700);
  await lente.getByRole("button", { name: /Esperando alguém/ }).click();
  await p.waitForTimeout(400);
  return lente;
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();

  for (const alvo of [
    { nome: "1440", viewport: { width: 1440, height: 900 } },
    { nome: "1024", viewport: { width: 1024, height: 800 } },
  ]) {
    const ctx = await b.newContext({ viewport: alvo.viewport, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    const lente = await preparar(p);
    await p.screenshot({ path: `${out}/${alvo.nome}-bandeja-aberta.png` });

    // Arrastando: segura a primeira empresa e leva até perto do THAO, sem soltar.
    const alca = lente.locator('[title="Arraste até um agente"]').first();
    const de = await centro(alca);
    const thao = await centro(lente.locator('li[data-seat="garimpo"] [data-corpo]'));
    await p.mouse.move(de.x, de.y);
    await p.mouse.down();
    await p.mouse.move(de.x + 20, de.y - 20, { steps: 4 });
    await p.mouse.move(thao.x, thao.y, { steps: 12 });
    await p.waitForTimeout(500);
    const marcados = await p.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("li[data-seat]")]
        .filter((li) => li.offsetParent)
        .map((li) => `${li.dataset.seat}:${li.dataset.alvo}${li.hasAttribute("data-sobre") ? "*" : ""}`),
    );
    console.log(alvo.nome, "alvos", marcados.join(" "));
    await p.screenshot({ path: `${out}/${alvo.nome}-arrastando.png` });
    await p.mouse.up();
    await p.locator('[role="status"]', { hasText: "Demanda criada para THAO" }).waitFor({ timeout: 30_000 });
    await p.waitForTimeout(500);
    await p.screenshot({ path: `${out}/${alvo.nome}-solto-aviso.png` });

    // Menu "Atribuir a…" (teclado): abre no primeiro item livre de carta.
    if (alvo.nome === "1440") {
      // A bandeja continua aberta depois de soltar.
      const menu = lente.getByRole("button", { name: /^Atribuir .* a um agente$/ }).first();
      await menu.focus();
      await p.keyboard.press("Enter");
      await p.waitForTimeout(300);
      await p.screenshot({ path: `${out}/${alvo.nome}-menu-atribuir.png` });
      await p.keyboard.press("Escape");
    }
    await ctx.close();
  }

  // Celular: a bandeja vira lista com o menu "Atribuir a…".
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  const p = await ctx.newPage();
  const lente = await preparar(p);
  await p.screenshot({ path: `${out}/390-bandeja-aberta.png` });
  await lente
    .getByRole("button", { name: /^Atribuir .* a um agente$/ })
    .first()
    .click();
  await p.waitForTimeout(300);
  await p.screenshot({ path: `${out}/390-menu-atribuir.png` });
  await p.getByRole("menuitem").first().click();
  await p.locator('[role="status"]', { hasText: "Demanda criada para" }).waitFor({ timeout: 30_000 });
  await p.waitForTimeout(400);
  await p.screenshot({ path: `${out}/390-aviso.png` });
  await ctx.close();
  await b.close();
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
