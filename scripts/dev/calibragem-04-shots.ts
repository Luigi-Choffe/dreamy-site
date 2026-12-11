/**
 * Screenshots do Calibrador carta única com o guia v4 (calibragem-04), no modo
 * demo: boas-vindas da Alicia, "Qual assunto você abriria?" com as três opções,
 * as ideias que o NIX considerou e a tela final com a concordância entre os
 * dois, em 1440 e 390. Grava SÓ no store de demo (uma escolha de assunto e de
 * ideia); rode `pnpm outbound:demo` depois para zerar.
 * Uso: `pnpm exec tsx scripts/dev/calibragem-04-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/calibragem-04";
const base = process.argv[3] ?? "http://localhost:3000";
const url = (extra = "") => `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04&avaliador=alicia${extra}`;

async function abrir(p: Page, extra = "") {
  await p.goto(url(extra), { waitUntil: "networkidle", timeout: 180_000 });
}

async function boasVindas(p: Page, nome: string) {
  await abrir(p);
  await p.getByRole("button", { name: "Começar" }).waitFor({ timeout: 30_000 });
  await p.screenshot({ path: `${out}/${nome}-boas-vindas-alicia.png`, fullPage: true });
  await p.getByRole("button", { name: "Começar" }).click();
}

async function assuntoEIdeias(p: Page, nome: string, opcao: number) {
  const bloco = p.locator('section[aria-label="Assunto e ideia desta carta"]');
  await bloco.waitFor({ timeout: 30_000 });
  // Um toque num dos assuntos (a ordem é embaralhada por carta e avaliador). Cada largura toca
  // um diferente: tocar de novo no mesmo desfaria a escolha da rodada anterior.
  await bloco.getByRole("group").getByRole("button").nth(opcao).click();
  await p.waitForTimeout(600);
  await bloco.scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${out}/${nome}-qual-assunto.png`, fullPage: false });
  await bloco.locator("summary").click();
  await bloco
    .getByRole("button", { name: /Prefiro esta/ })
    .nth(1)
    .click();
  await p.waitForTimeout(600);
  await bloco.locator("details").scrollIntoViewIfNeeded();
  await p.screenshot({ path: `${out}/${nome}-ideias-do-nix.png`, fullPage: false });
}

async function telaFinal(p: Page, nome: string) {
  await abrir(p, "&ver=resumo");
  const comecar = p.getByRole("button", { name: "Começar" });
  if (await comecar.count()) await comecar.click();
  const sec = p.locator('section[aria-labelledby="voce-e-outro"]');
  await sec.waitFor({ timeout: 30_000 });
  await sec.scrollIntoViewIfNeeded();
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/${nome}-tela-final-concordancia.png`, fullPage: false });
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  for (const alvo of [
    { nome: "1440", viewport: { width: 1440, height: 900 }, escala: 2, opcao: 1 },
    { nome: "390", viewport: { width: 390, height: 844 }, escala: 3, opcao: 2 },
  ]) {
    const ctx = await b.newContext({ viewport: alvo.viewport, deviceScaleFactor: alvo.escala });
    const p = await ctx.newPage();
    await boasVindas(p, alvo.nome);
    await assuntoEIdeias(p, alvo.nome, alvo.opcao);
    await telaFinal(p, alvo.nome);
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
