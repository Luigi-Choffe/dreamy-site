/**
 * Screenshots da conversa com o time (docs/AQUARIO-INTERATIVO.md, etapa 4), no
 * modo demo (respostas montadas dos dados de demo, sem API externa): a MIRA
 * respondendo sobre uma carta com o cartão "Criar demanda", a demanda criada
 * (aviso), em 1440 e 390; e o seletor de agentes na sala lateral (1600, onde ela
 * aparece). Grava demanda SÓ no store de demo; rode `pnpm outbound:demo` depois.
 * Uso: `pnpm exec tsx scripts/dev/chat-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/aquario-interativo/etapa-4";
const base = process.argv[3] ?? "http://localhost:3000";

async function conversarComMira(p: Page, nome: string, criar: boolean) {
  await p.goto(`${base}/interno/outbound/mork?demo=1&agente=mira`, { waitUntil: "networkidle", timeout: 120_000 });
  const dialogo = p.locator('[role="dialog"]');
  await dialogo.getByRole("button", { name: "Conversar", exact: true }).click();
  await dialogo.getByRole("button", { name: "Qual carta mais preocupa?" }).click();
  await dialogo.locator("text=Proposta de demanda").waitFor({ timeout: 30_000 });
  await p.waitForTimeout(500);
  if (!new URL(p.url()).searchParams.get("conversa")) throw new Error("?conversa=1 não foi para a URL");
  await p.screenshot({ path: `${out}/${nome}-mira-proposta.png` });
  if (criar) {
    const botao = dialogo.getByRole("button", { name: /Criar demanda para NIX/ });
    await botao.click();
    await dialogo.getByRole("button", { name: "Confirmar" }).click();
    await p.locator('[role="status"]', { hasText: "Demanda criada para NIX" }).waitFor({ timeout: 30_000 });
    await p.waitForTimeout(400);
    await p.screenshot({ path: `${out}/${nome}-demanda-criada.png` });
  }
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();

  const desk = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await conversarComMira(await desk.newPage(), "1440", true);
  await desk.close();

  const cel = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
  await conversarComMira(await cel.newPage(), "390", false);
  await cel.close();

  // Seletor de agentes na sala lateral (2xl).
  const sala = await b.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2 });
  const p = await sala.newPage();
  await p.goto(`${base}/interno/outbound/mork?demo=1`, { waitUntil: "networkidle", timeout: 120_000 });
  const lado = p.locator('aside[aria-label="Sala do MORK"]');
  await lado.getByRole("tab", { name: "THAO" }).click();
  await lado.getByRole("button", { name: "Quais empresas estão sem gancho?" }).click();
  await lado.locator("text=Resposta de demonstração").waitFor({ timeout: 30_000 });
  await p.waitForTimeout(400);
  const caixa = await lado.boundingBox();
  if (!caixa) throw new Error("sala sem caixa");
  await p.screenshot({
    path: `${out}/1600-sala-seletor-thao.png`,
    clip: { x: caixa.x, y: caixa.y, width: caixa.width, height: Math.min(caixa.height, 1000) },
  });
  await sala.close();
  await b.close();
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
