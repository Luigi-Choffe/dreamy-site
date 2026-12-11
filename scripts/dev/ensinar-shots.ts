/**
 * Screenshots do ENSINAR (docs/AQUARIO-INTERATIVO.md, etapa 5), no modo demo:
 * ensinar uma regra ao NIX pela ficha, "Onde eu discordo" na ficha da MIRA e o
 * atalho "Ensinar ao NIX" no Calibrador por pares, em 1440 e 390. Grava SÓ no
 * store de demo; rode `pnpm outbound:demo` depois para zerar.
 * Uso: `pnpm exec tsx scripts/dev/ensinar-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/aquario-interativo/etapa-5";
const base = process.argv[3] ?? "http://localhost:3000";

async function ensinarAoNix(p: Page, nome: string, frase: string) {
  await p.goto(`${base}/interno/outbound/mork?demo=1&agente=verbo`, { waitUntil: "networkidle", timeout: 120_000 });
  const d = p.locator('[role="dialog"]');
  const resumo = d.locator("summary", { hasText: "Ensinar" });
  await resumo.scrollIntoViewIfNeeded();
  await resumo.click();
  await d.getByPlaceholder("cole ou digite a frase").fill(frase);
  await d.getByRole("radio", { name: "Regra" }).click();
  await d.getByPlaceholder("motivo curto (opcional)").fill("soa como anúncio");
  await d.getByRole("button", { name: "Ensinar ao NIX" }).click();
  await d.getByRole("button", { name: "Confirmar" }).click();
  await p.locator('[role="status"]', { hasText: "Ensinado ao NIX" }).waitFor({ timeout: 30_000 });
  await p.waitForTimeout(800);
  await d.getByRole("button", { name: "desativar" }).first().scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${out}/${nome}-nix-ensinar.png` });
}

async function discordanciaDaMira(p: Page, nome: string) {
  await p.goto(`${base}/interno/outbound/mork?demo=1&agente=mira`, { waitUntil: "networkidle", timeout: 120_000 });
  const d = p.locator('[role="dialog"]');
  await d.locator("text=Onde eu discordo").scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${nome}-mira-onde-eu-discordo.png` });
}

async function atalhoNoCalibrador(p: Page, nome: string) {
  await p.goto(`${base}/interno/outbound/calibrar?demo=1&lote=calibragem-pares`, {
    waitUntil: "networkidle",
    timeout: 180_000,
  });
  const comecar = p.getByRole("button", { name: /Abrir o primeiro par|Começar/ });
  if (await comecar.count()) await comecar.click();
  await p.waitForTimeout(1500);
  const frases = p.locator('article[aria-label="Carta A"] button');
  await frases.nth(1).click();
  await frases.nth(2).click();
  await frases.nth(2).click();
  await p.waitForTimeout(400);
  const chip = p
    .locator('article[aria-label="Carta A"]')
    .getByRole("button", { name: /^ruim: / })
    .first();
  await chip.scrollIntoViewIfNeeded();
  await chip.click();
  await p.locator('[role="status"]', { hasText: /Ensinado ao NIX|já estava ensinado/ }).waitFor({ timeout: 30_000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${nome}-calibrador-atalho.png` });
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  for (const alvo of [
    { nome: "1440", viewport: { width: 1440, height: 900 }, escala: 2 },
    { nome: "390", viewport: { width: 390, height: 844 }, escala: 3 },
  ]) {
    const ctx = await b.newContext({ viewport: alvo.viewport, deviceScaleFactor: alvo.escala });
    const p = await ctx.newPage();
    await ensinarAoNix(
      p,
      alvo.nome,
      alvo.nome === "1440" ? 'Nunca diga "numa tela só"' : 'Nunca diga "me veio uma ideia"',
    );
    await discordanciaDaMira(p, alvo.nome);
    await atalhoNoCalibrador(p, alvo.nome);
    await ctx.close();
  }
  await b.close();
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
