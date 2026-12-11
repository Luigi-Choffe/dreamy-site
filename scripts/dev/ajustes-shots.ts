/**
 * Screenshots dos AJUSTES na ficha viva (docs/AQUARIO-INTERATIVO.md, etapa 3), no
 * modo demo: NIX (teto do t1), MIRA (nota de corte) e MORK (dias de envio) com a
 * prévia, em 1440, 1024 e 390; e o salvar com confirmação e o histórico (1440).
 * Grava SÓ no store de demo; rode `pnpm outbound:demo` depois para zerar.
 * Uso: `pnpm exec tsx scripts/dev/ajustes-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { chromium, type Page } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/aquario-interativo/etapa-3";
const base = process.argv[3] ?? "http://localhost:3000";

async function abrirAjustes(p: Page, slug: string) {
  await p.goto(`${base}/interno/outbound/mork?demo=1&agente=${slug}`, { waitUntil: "networkidle", timeout: 120_000 });
  const dialogo = p.locator('[role="dialog"]');
  await dialogo.waitFor();
  const resumo = dialogo.locator("summary", { hasText: "Ajustes" });
  await resumo.scrollIntoViewIfNeeded();
  await resumo.click();
  await p.waitForTimeout(300);
  return dialogo;
}

async function esperarPrevia(p: Page) {
  await p.waitForFunction(
    () =>
      [...document.querySelectorAll('[role="dialog"] [aria-live="polite"]')].some(
        (el) => el.textContent && el.textContent.length > 20 && !el.textContent.includes("Calculando"),
      ),
    undefined,
    { timeout: 30_000 },
  );
  await p.waitForTimeout(300);
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  for (const alvo of [
    { nome: "1440", viewport: { width: 1440, height: 900 } },
    { nome: "1024", viewport: { width: 1024, height: 768 } },
    { nome: "390", viewport: { width: 390, height: 844 } },
  ]) {
    const ctx = await b.newContext({ viewport: alvo.viewport, deviceScaleFactor: 2 });
    const p = await ctx.newPage();

    // NIX: teto do t1 de 120 para 110.
    let d = await abrirAjustes(p, "verbo");
    const menos = d.getByRole("button", { name: "diminuir teto do t1" });
    await menos.click();
    await menos.click();
    await esperarPrevia(p);
    await d.getByRole("button", { name: "Salvar" }).scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${out}/${alvo.nome}-nix-previa.png` });

    if (alvo.nome === "1440") {
      await d.getByRole("button", { name: "Salvar" }).click();
      await d.getByRole("button", { name: "Confirmar e salvar" }).click();
      await p.locator('[role="status"]', { hasText: "Ajuste do NIX salvo" }).waitFor({ timeout: 30_000 });
      await p.waitForTimeout(800);
      await d.locator("text=Histórico").scrollIntoViewIfNeeded();
      await p.screenshot({ path: `${out}/${alvo.nome}-nix-salvo-historico.png` });
    }

    // MIRA: nota de corte de 7 para 8.
    d = await abrirAjustes(p, "mira");
    const mais = d.getByRole("button", { name: "aumentar nota de corte" });
    await mais.click();
    await mais.click();
    await esperarPrevia(p);
    await d.getByRole("button", { name: "Salvar" }).scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${out}/${alvo.nome}-mira-previa.png` });

    // MORK: tira a terça dos dias de envio.
    d = await abrirAjustes(p, "mork");
    await d.getByRole("button", { name: "ter", exact: true }).click();
    await esperarPrevia(p);
    await d.getByRole("button", { name: "Salvar" }).scrollIntoViewIfNeeded();
    await p.screenshot({ path: `${out}/${alvo.nome}-mork-previa.png` });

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
