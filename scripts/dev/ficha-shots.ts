/**
 * Screenshots da FICHA VIVA do Aquário (docs/AQUARIO-INTERATIVO.md, etapa 1), no
 * modo demo: painel aberto por clique para MORK, NIX, THAO, TAY, ZED e MIRA em
 * 1440, 1024 e 390; link direto (?agente=); Esc fecha e devolve o foco ao nó; e
 * a pausa das cartas pelo console (SÓ no store de demo; `pnpm outbound:demo`
 * zera depois).
 * Uso: `pnpm exec tsx scripts/dev/ficha-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/aquario-interativo/etapa-1";
const base = process.argv[3] ?? "http://localhost:3000";
const PATH = "/interno/outbound/mork?demo=1";

async function abrir(p: Page, slug: string) {
  const lente = p.locator('section[aria-label^="Aquário"]:visible').first();
  await lente.locator(`[data-ficha-gatilho="${slug}"]`).click();
  await p.locator('[role="dialog"]').waitFor();
  await p.waitForTimeout(700);
}

async function fechar(p: Page) {
  await p.keyboard.press("Escape");
  await p.locator('[role="dialog"]').waitFor({ state: "detached" });
  await p.waitForTimeout(250);
}

(async () => {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  const alvos = [
    {
      nome: "1440",
      viewport: { width: 1440, height: 900 },
      slugs: ["mork", "verbo", "garimpo", "trato", "forja", "mira"],
    },
    { nome: "1024", viewport: { width: 1024, height: 768 }, slugs: ["mork", "verbo", "trato", "mira"] },
    { nome: "390", viewport: { width: 390, height: 844 }, slugs: ["mork", "verbo", "trato", "mira"] },
  ];
  for (const alvo of alvos) {
    const ctx = await b.newContext({ viewport: alvo.viewport, deviceScaleFactor: 2 });
    const p = await ctx.newPage();
    await p.goto(base + PATH, { waitUntil: "networkidle", timeout: 120_000 });
    await p.locator('section[aria-label^="Aquário"]:visible').first().scrollIntoViewIfNeeded();
    await p.waitForTimeout(800);
    for (const slug of alvo.slugs) {
      await abrir(p, slug);
      if (!new URL(p.url()).searchParams.get("agente")) throw new Error(`?agente=${slug} não foi para a URL`);
      await p.screenshot({ path: `${out}/${alvo.nome}-${slug}.png` });
      await fechar(p);
      const foco = await p.evaluate(() => document.activeElement?.getAttribute("data-ficha-gatilho"));
      if (foco !== slug) throw new Error(`o foco não voltou ao nó (${slug}): ${foco}`);
    }
    await ctx.close();
  }

  // Link direto e voltar do navegador.
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  const p = await ctx.newPage();
  await p.goto(`${base}/interno/outbound/mork?demo=1&agente=mira`, { waitUntil: "networkidle", timeout: 120_000 });
  await p.locator('[role="dialog"]').waitFor();
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/1440-link-direto-mira.png` });
  await fechar(p);
  await abrir(p, "trato");
  await p.goBack();
  await p.locator('[role="dialog"]').waitFor({ state: "detached" });

  // Pausa pelo console (store de demo): primeiro clique arma, o segundo confirma.
  await abrir(p, "mork");
  const botao = p.locator('[role="dialog"] button', { hasText: "Pausar envio de cartas" });
  await botao.click();
  await p.locator('[role="dialog"] button', { hasText: "Confirmar a pausa" }).click();
  await p
    .locator('[role="dialog"]', { hasText: "pnpm outbound:cartas retomar --confirm" })
    .waitFor({ timeout: 30_000 });
  await p.waitForTimeout(800);
  await p.screenshot({ path: `${out}/1440-mork-pausado.png` });
  await ctx.close();
  await b.close();
})();
