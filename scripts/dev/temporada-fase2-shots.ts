/**
 * Screenshots e GIFs da FASE 2 de uma temporada (docs/TEMPORADAS.md): o
 * paraquedas (abertura, kg da reescrita, figurinha do marco, fim), o selo
 * desenhado, o mapa das cartas (abre, arrasta, escolhe, dobra) e o quadro de
 * investigação (fichas, arrasto, carimbo final), no lote DEMO `calibragem-04`.
 * Grava SÓ no store de demo. Rode `pnpm outbound:demo` ANTES e DEPOIS.
 *
 * As imagens vão para `.outbound/qa/` (fora do git): com tema local, mostram
 * conteúdo pessoal.
 * Uso: `pnpm exec tsx scripts/dev/temporada-fase2-shots.ts <1440|390> <avaliador> [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const largura = process.argv[2] === "390" ? 390 : 1440;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(
  process.argv[4] ?? path.join(".outbound", "qa", "temporada-2", "fase-2", avaliador),
  String(largura),
);
const base = process.argv[5] ?? "http://localhost:3000";
const URL = `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04&avaliador=${avaliador}`;

type Sharp = (
  input?: unknown,
  opts?: unknown,
) => {
  gif: (o: unknown) => { toFile: (f: string) => Promise<unknown> };
  resize: (w: number) => { png: () => { toBuffer: () => Promise<Buffer> } };
};
const requireLocal = createRequire(path.join(process.cwd(), "node_modules/.pnpm/node_modules/sharp/package.json"));
const sharp = requireLocal("sharp") as Sharp;

async function calma(p: Page) {
  await p
    .locator("[data-reacao]")
    .waitFor({ state: "detached", timeout: 12_000 })
    .catch(() => {});
  await p.waitForTimeout(250);
}

/** `n` quadros a cada `passo` ms; o PNG é o quadro `png` (padrão 1). */
async function sequencia(p: Page, nome: string, acao: () => Promise<void>, n = 9, passo = 160, png = 1) {
  await acao();
  const quadros: Buffer[] = [];
  for (let i = 0; i < n; i += 1) {
    quadros.push(await p.screenshot());
    if (i === png) await p.screenshot({ path: path.join(out, `${nome}.png`) });
    await p.waitForTimeout(passo);
  }
  const lado = largura === 390 ? 390 : 720;
  const reduzidos = await Promise.all(quadros.map((q) => sharp(q).resize(lado).png().toBuffer()));
  await sharp(reduzidos, { join: { animated: true } })
    .gif({ delay: reduzidos.map(() => passo), loop: 0 })
    .toFile(path.join(out, `${nome}.gif`));
}

const foto = (p: Page, nome: string) => p.screenshot({ path: path.join(out, `${nome}.png`) });

/** Abre e guarda o paraquedas da vez (se houver), com fotos opcionais. */
async function paraquedas(p: Page, nome?: string) {
  const abrir = p.locator("[data-paraquedas] button");
  try {
    await abrir.first().waitFor({ timeout: 6000 });
  } catch {
    return false;
  }
  if (nome) {
    await sequencia(p, `${nome}-desce`, async () => {}, 12, 220, 11);
    await sequencia(p, `${nome}-aberto`, () => abrir.first().click(), 5, 140, 4);
  } else {
    await abrir.first().click();
  }
  await p.waitForTimeout(200);
  await p.locator("[data-paraquedas] button").first().click();
  await p.waitForTimeout(300);
  return true;
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({
    viewport: { width: largura, height: largura === 390 ? 844 : 900 },
    deviceScaleFactor: 2,
    hasTouch: largura === 390,
  });
  const p = await ctx.newPage();
  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });

  // Abertura: envelope, casa, começar.
  const dialogo = p.getByRole("dialog");
  await dialogo.getByRole("button").first().waitFor({ timeout: 30_000 });
  await dialogo.getByRole("button").first().click();
  await p.waitForTimeout(400);
  const casas = dialogo.locator("fieldset button");
  if (await casas.count()) await casas.nth(largura === 390 ? 3 : 0).click();
  await dialogo.getByRole("button").last().click();
  await p.waitForTimeout(600);
  await calma(p);

  // 1. Paraquedas da abertura.
  await paraquedas(p, "01-paraquedas-abertura");

  const cantinho = p.locator('section[aria-label$="progresso e álbum"]');
  const proxima = () => p.getByRole("button", { name: /Próxima|Concluir/ }).click();

  // Cartas 1 e 2.
  await p.locator('[data-veredito="enviaria"]').first().click();
  await calma(p);
  await proxima();
  await p.waitForTimeout(600);
  await p.locator('[data-veredito="nao_enviaria"]').first().click();
  await calma(p);
  await proxima();
  await p.waitForTimeout(600);

  // 2. Carta 3: reescrever; depois da reação, o selo desenhado.
  await p.locator('[data-veredito="enviaria"]').first().click();
  await calma(p);
  await p.keyboard.press("e");
  const editor = p.locator('[aria-label="Eu escreveria assim"]');
  await editor.waitFor({ timeout: 10_000 });
  await editor.locator("textarea").last().fill("Oi, tudo bem? Uma versão minha, mais curta e calorosa.");
  await editor.getByRole("button", { name: /Salvar minha versão/ }).click();
  await calma(p);
  const selo = p.getByRole("dialog");
  const area = selo.locator('svg[role="img"]');
  await area.waitFor({ timeout: 8000 });
  await p.waitForTimeout(700);
  await foto(p, "02-selo-vazio");
  const caixa = await area.boundingBox();
  if (caixa) {
    const cx = caixa.x + caixa.width / 2;
    const cy = caixa.y + caixa.height / 2;
    const r = caixa.width * 0.3;
    await p.mouse.move(cx, cy - r);
    await p.mouse.down();
    // Uma runa simples: um traço que desce e duas curvas.
    for (let t = 0; t <= 1; t += 0.05) await p.mouse.move(cx + Math.sin(t * 6) * r * 0.25, cy - r + t * 2 * r);
    for (let t = 0; t <= 1; t += 0.05)
      await p.mouse.move(cx - r * 0.8 + t * 1.6 * r, cy + Math.sin(t * Math.PI) * -r * 0.5);
    await p.mouse.up();
  }
  await p.waitForTimeout(250);
  await foto(p, "03-selo-desenhado");
  await sequencia(p, "04-selo-queima", () => selo.getByRole("button").first().click(), 10, 140, 0);
  await p.waitForTimeout(600);

  // 3. Paraquedas da figurinha rara: o kg da reescrita, pela regra real.
  await paraquedas(p, "05-paraquedas-kg");
  await proxima();
  await p.waitForTimeout(600);

  // Carta 4: o marco das 4; o paraquedas traz a figurinha extra.
  await p.locator('[data-veredito="enviaria"]').first().click();
  await calma(p);
  await proxima();
  await calma(p);
  await calma(p);
  await paraquedas(p, "06-paraquedas-marco");

  // 4. O mapa: abre, arrasta, escolhe uma carta avaliada, dobra ao fechar.
  await cantinho.scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await foto(p, "07-cantinho-com-mapa-e-quadro");
  await sequencia(p, "08-mapa-abre", () => cantinho.getByRole("button", { name: /Mapa/ }).click(), 14, 180, 13);
  const vista = p.getByRole("region", { name: /Mapa do lote/ });
  const vb = await vista.boundingBox();
  if (vb) {
    await p.mouse.move(vb.x + vb.width * 0.3, vb.y + vb.height * 0.5);
    await p.mouse.down();
    await p.mouse.move(vb.x + vb.width * 0.8, vb.y + vb.height * 0.5, { steps: 12 });
    await p.mouse.up();
    await p.waitForTimeout(500);
    await foto(p, "09-mapa-arrastado");
  }
  const ponto = p.getByRole("button", { name: /Carta 2:/ });
  await ponto.focus();
  await ponto.press("Enter");
  await p.waitForTimeout(400);
  await foto(p, "10-mapa-carta-escolhida");
  await sequencia(p, "11-mapa-dobra", () => p.getByRole("button", { name: "Fechar o mapa" }).click(), 9, 140, 0);
  await p.waitForTimeout(500);

  // 5. O quadro: fichas e fio; arrastar uma ficha (o fio acompanha).
  await sequencia(p, "12-quadro", () => cantinho.getByRole("button", { name: /Quadro/ }).click(), 8, 160, 7);
  const ficha = p.locator('[aria-roledescription="ficha arrastável"]').nth(1);
  const fb = await ficha.boundingBox();
  if (fb) {
    await p.mouse.move(fb.x + fb.width / 2, fb.y + 20);
    await p.mouse.down();
    await p.mouse.move(fb.x + fb.width / 2 + 160, fb.y + 220, { steps: 14 });
    await p.mouse.up();
    await p.waitForTimeout(400);
    await foto(p, "13-quadro-ficha-arrastada");
  }
  await p.keyboard.press("Escape");
  await p.waitForTimeout(400);

  // Cartas 5 a 16 (os paraquedas dos marcos esperam; abre-se cada um no caminho).
  for (let i = 5; i <= 16; i += 1) {
    await p
      .locator(`[data-veredito="${i % 3 ? "enviaria" : "nao_enviaria"}"]`)
      .first()
      .click();
    await p.waitForTimeout(350);
    await proxima();
    await p.waitForTimeout(450);
    if (i % 4 === 0 && i < 16) {
      await calma(p);
      await paraquedas(p);
    }
  }

  // 6. A tela final: o paraquedas do fim, o quadro com o carimbo e o mapa fechando.
  await calma(p);
  const fim = p.locator('section[aria-labelledby="fim-da-temporada"]');
  await fim.waitFor({ timeout: 20_000 });
  await calma(p);
  await paraquedas(p, "14-paraquedas-fim");
  await p.evaluate(() => window.scrollTo(0, 0));
  await sequencia(p, "15-quadro-caso-resolvido", () => fim.getByRole("button", { name: /Quadro/ }).click(), 10, 160, 9);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(400);
  await sequencia(p, "16-mapa-no-fim", () => fim.getByRole("button", { name: /Mapa/ }).click(), 12, 180, 11);
  await sequencia(p, "17-mapa-fechado", () => p.getByRole("button", { name: "Fechar o mapa" }).click(), 8, 140, 0);
  await p.waitForTimeout(500);
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(out, "18-final-com-codex.png"), fullPage: true });
  await b.close();
  console.log(`prints em ${out}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
