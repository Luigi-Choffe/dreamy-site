/**
 * Screenshots da Central (real e demo, notebook e celular) para revisão visual.
 * Uso: `pnpm exec tsx scripts/dev/central-shots.ts <pasta> [base] [prefixo]`
 * (base padrão http://localhost:3000). Só leitura: abre a página e fotografa.
 */
import { mkdir } from "node:fs/promises";
import { chromium, devices } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/central-v2";
const base = process.argv[3] ?? "http://localhost:3000";
const prefixo = process.argv[4] ?? "";

const ALVOS = [
  { nome: "real", path: "/interno/outbound/central" },
  { nome: "demo", path: "/interno/outbound/central?demo=1" },
];

/** Seções fotografadas uma a uma no notebook (pelo id do título). */
const SECOES = ["placar", "agora", "comparacao", "funil", "qualidade", "saude", "respostas"];

(async () => {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  for (const alvo of ALVOS) {
    const d = await b.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    const p = await d.newPage();
    const t0 = Date.now();
    await p.goto(base + alvo.path, { waitUntil: "networkidle", timeout: 120_000 });
    console.log(`${alvo.nome}: carregou em ${Date.now() - t0} ms`);
    await p.waitForTimeout(1500);
    await p.screenshot({ path: `${out}/${prefixo}${alvo.nome}-notebook-topo.png` });
    await p.screenshot({ path: `${out}/${prefixo}${alvo.nome}-notebook-inteira.png`, fullPage: true });
    for (const id of SECOES) {
      const secao = p.locator(`#${id}-titulo`).locator("xpath=ancestor::section[1]");
      if (await secao.count()) await secao.screenshot({ path: `${out}/${prefixo}${alvo.nome}-secao-${id}.png` });
    }
    await d.close();
    const m = await b.newContext({ ...devices["iPhone 13"] });
    const q = await m.newPage();
    await q.goto(base + alvo.path, { waitUntil: "networkidle", timeout: 120_000 });
    await q.waitForTimeout(1500);
    await q.screenshot({ path: `${out}/${prefixo}${alvo.nome}-celular-topo.png` });
    await q.screenshot({ path: `${out}/${prefixo}${alvo.nome}-celular-inteira.png`, fullPage: true });
    await m.close();
  }
  await b.close();
})();
