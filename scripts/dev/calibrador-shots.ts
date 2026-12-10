/**
 * Screenshots do Calibrador por pares com o jogo (Alicia e Luigi) no lote de
 * DEMONSTRAÇÃO `calibragem-pares` (`pnpm outbound:demo`). Joga o lote inteiro:
 * grava escolhas SÓ no store de demo. Rode `pnpm outbound:demo` depois para zerar.
 * Uso: `pnpm exec tsx scripts/dev/calibrador-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { chromium, devices, type Page } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/calibrador-game";
const base = process.argv[3] ?? "http://localhost:3000";
const LOTE = "calibragem-pares";

async function esperarMork(p: Page, ms = 3200) {
  await p.waitForTimeout(ms);
}

/** Joga um par: marca frases, escolhe, comenta às vezes e segue. */
async function jogarPar(p: Page, i: number, perfil: "alicia" | "luigi", foto?: string) {
  const fraseA = p.locator('article[aria-label="Carta A"] button');
  const fraseB = p.locator('article[aria-label="Carta B"] button');
  if (perfil === "alicia") {
    // Ela marca quase sempre: ruim na A, boa na B de vez em quando.
    if (i % 4 !== 3) await fraseA.nth(Math.min(2, (await fraseA.count()) - 1)).click();
    if (i % 3 === 0) {
      const b = fraseB.nth(1);
      await b.click();
      await b.click();
    }
  } else if (i % 2 === 0) {
    await fraseB.nth(1).click();
  }
  const tecla = perfil === "alicia" ? (i % 5 === 4 ? "n" : i % 3 === 1 ? "a" : "b") : i % 4 === 0 ? "a" : "b";
  await p
    .locator("main h1, h1")
    .first()
    .click({ position: { x: 1, y: 1 } });
  await p.keyboard.press(tecla);
  if (perfil === "alicia" && i % 2 === 0) {
    const t = p.locator("textarea");
    await t.fill(
      i === 4
        ? "A abertura pelo fato funciona, mas o pedido no fim chega apressado demais para quem nunca ouviu falar da gente. Eu trocaria por uma pergunta mais leve, que deixa a pessoa responder sem se comprometer."
        : "O tudo bem soa automático, eu cortaria.",
    );
    await t.blur();
  }
  if (foto) {
    await esperarMork(p);
    await p.screenshot({ path: foto });
  }
  await p.getByRole("button", { name: /^(Próximo|Concluir)/ }).click();
  await p.waitForTimeout(250);
}

async function jogar(perfil: "alicia" | "luigi") {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const q = perfil === "alicia" ? "&avaliador=alicia" : "";
  await p.goto(`${base}/interno/outbound/calibrar?demo=1&lote=${LOTE}${q}`, {
    waitUntil: "networkidle",
    timeout: 180_000,
  });
  if (perfil === "alicia") {
    await p.waitForTimeout(800);
    await p.screenshot({ path: `${out}/alicia-01-boas-vindas.png`, fullPage: true });
    await p.getByRole("button", { name: /Abrir o primeiro par|Começar/ }).click();
  }
  await esperarMork(p);
  await p.screenshot({ path: `${out}/${perfil}-02-inicio.png` });
  for (let i = 0; i < 16; i += 1) {
    const foto =
      i === 0
        ? `${out}/${perfil}-03-primeiro-carimbo.png`
        : i === 6
          ? `${out}/${perfil}-04-meio.png`
          : i === 9
            ? `${out}/${perfil}-05-meio-carimbo.png`
            : undefined;
    await jogarPar(p, i, perfil, foto);
  }
  if (perfil === "alicia") {
    // O recado do Luigi: espera o MORK terminar de digitar, fotografa e continua.
    await p.getByRole("dialog").waitFor();
    await p.waitForTimeout(21_000);
    await p.screenshot({ path: `${out}/alicia-06-recado.png` });
    await p.getByRole("button", { name: "Continuar" }).click();
  }
  await p.waitForTimeout(1200);
  await p.screenshot({ path: `${out}/${perfil}-06-final-confete.png` });
  await esperarMork(p, 4500);
  await p.screenshot({ path: `${out}/${perfil}-07-final-inteira.png`, fullPage: true });
  await ctx.close();

  // Celular, já no fim (recarregado: o placar volta igual, sem confete).
  const m = await b.newContext({ ...devices["iPhone 13"], reducedMotion: "reduce" });
  const c = await m.newPage();
  await c.goto(`${base}/interno/outbound/calibrar?demo=1&lote=${LOTE}${q}`, { waitUntil: "networkidle" });
  const comecar = c.getByRole("button", { name: /Abrir o primeiro par|Começar/ });
  if (await comecar.count()) await comecar.click();
  await esperarMork(c);
  await c.screenshot({ path: `${out}/${perfil}-08-celular-final.png`, fullPage: true });
  if (perfil === "alicia") {
    // Rever o recado pelo coraçãozinho do colofão, com movimento reduzido (texto pronto, nada sobe).
    await c.getByRole("button", { name: "Rever o recado do MORK" }).click();
    await c.waitForTimeout(800);
    await c.screenshot({ path: `${out}/alicia-09-recado-celular-reduzido.png` });
  }
  await m.close();
  await b.close();
}

(async () => {
  await mkdir(out, { recursive: true });
  await jogar("alicia");
  await jogar("luigi");
})();
