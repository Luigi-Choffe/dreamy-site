/**
 * Screenshots do Aquário (time do MORK em corpo de objeto retrô) para revisão
 * visual: notebook (1440) e celular (390), modo demo. Fotografa a lente
 * inteira, cada personagem acordado (hover) e um close em escala 3x.
 * Uso: `pnpm exec tsx scripts/dev/aquario-shots.ts [pasta] [base]`
 * (base padrão http://localhost:3000). Só leitura: abre a página e fotografa.
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/aquario-personagens";
const base = process.argv[3] ?? "http://localhost:3000";
const PATH = "/interno/outbound/mork?demo=1";
const SEATS = ["mork", "verbo", "garimpo", "trato", "forja", "mira"];

(async () => {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();

  for (const alvo of [
    { nome: "desktop", viewport: { width: 1440, height: 900 }, escala: 2 },
    { nome: "mobile", viewport: { width: 390, height: 844 }, escala: 3 },
  ]) {
    const ctx = await b.newContext({ viewport: alvo.viewport, deviceScaleFactor: alvo.escala });
    const p = await ctx.newPage();
    await p.goto(base + PATH, { waitUntil: "networkidle", timeout: 120_000 });
    const lente = p.locator('section[aria-label^="Aquário"]:visible').first();
    await lente.scrollIntoViewIfNeeded();
    await p.waitForTimeout(1800);
    await lente.screenshot({ path: `${out}/${alvo.nome}-aquario.png` });
    if (alvo.nome === "desktop") {
      for (const slug of SEATS) {
        const no = lente.locator(`li[data-seat="${slug}"]`);
        await no.hover();
        await p.waitForTimeout(700);
        await no.screenshot({ path: `${out}/${alvo.nome}-no-${slug}.png` });
      }
      await p.mouse.move(5, 5);
    }
    await ctx.close();
  }

  // Close grande: o mesmo palco, com zoom de dispositivo alto, para ler o rosto.
  const close = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 4 });
  const q = await close.newPage();
  await q.goto(base + PATH, { waitUntil: "networkidle", timeout: 120_000 });
  const lente = q.locator('section[aria-label^="Aquário"]:visible').first();
  await lente.scrollIntoViewIfNeeded();
  await q.waitForTimeout(1500);
  // Recorte com folga: o objeto 3D passa da caixa do nó (ombro do gabinete, alça, gema).
  const recorta = async (slug: string, nome: string) => {
    const box = await lente.locator(`li[data-seat="${slug}"]`).boundingBox();
    if (!box) return;
    await q.screenshot({
      path: `${out}/${nome}.png`,
      clip: { x: box.x - 22, y: box.y - 26, width: box.width + 44, height: box.height + 34 },
    });
  };
  for (const slug of SEATS) await recorta(slug, `close-${slug}-estado-real`);
  // Acordados (hover): o rosto de trabalho de cada um, lado a lado com o MORK
  // (a ficha que acende no hover sai da foto para não cobrir os vizinhos).
  await q.addStyleTag({ content: "[data-ficha]{display:none!important}" });
  for (const slug of SEATS) {
    await lente.locator(`li[data-seat="${slug}"]`).hover();
    await q.waitForTimeout(400);
    await recorta(slug, `close-${slug}-acordado`);
  }
  await close.close();
  await b.close();
})();
