/**
 * Screenshots e GIFs de uma temporada do Calibrador (docs/TEMPORADAS.md) no
 * lote DEMO `calibragem-04`, com o tema que o avaliador tiver (local ou
 * neutro): a abertura, cada reação junto do botão tocado (quadros e GIF), os
 * marcos, a pausa e a tela final. Grava SÓ no store de demo. Rode
 * `pnpm outbound:demo` ANTES (a temporada começa do zero) e depois (para zerar).
 *
 * As imagens vão para `.outbound/qa/` (fora do git): com tema local, elas
 * mostram conteúdo pessoal.
 * Uso: `pnpm exec tsx scripts/dev/temporada-2-shots.ts <1440|390> <avaliador> [pasta] [base]`
 *
 * Os GIFs usam o `sharp` que já vem com o Next (sem dependência nova).
 */
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";

const largura = process.argv[2] === "390" ? 390 : 1440;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(process.argv[4] ?? path.join(".outbound", "qa", "temporada-2", avaliador), String(largura));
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

let quadroN = 0;

/** Espera a fila de reações esvaziar (uma por vez; temporada/fila.ts). */
async function calma(p: Page) {
  await p
    .locator("[data-reacao]")
    .waitFor({ state: "detached", timeout: 12_000 })
    .catch(() => {});
  await p.waitForTimeout(200);
}

/**
 * Tira `n` quadros a cada `passo` ms da tela inteira (assim o GIF prova que nada
 * cobre a carta) e monta um GIF reduzido. `_alvo` fica para compatibilidade.
 */
async function sequencia(p: Page, nome: string, acao: () => Promise<void>, _alvo?: Locator, n = 9, passo = 140) {
  await acao();
  const quadros: Buffer[] = [];
  for (let i = 0; i < n; i += 1) {
    quadros.push(await p.screenshot());
    if (i === 1) await p.screenshot({ path: path.join(out, `${nome}.png`) });
    await p.waitForTimeout(passo);
  }
  quadroN += 1;
  const lado = largura === 390 ? 390 : 720;
  const reduzidos = await Promise.all(quadros.map((q) => sharp(q).resize(lado).png().toBuffer()));
  await sharp(reduzidos, { join: { animated: true } })
    .gif({ delay: reduzidos.map(() => passo), loop: 0 })
    .toFile(path.join(out, `${nome}.gif`));
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  const ctx = await b.newContext({
    viewport: { width: largura, height: largura === 390 ? 844 : 900 },
    deviceScaleFactor: 2,
  });
  const p = await ctx.newPage();
  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });

  // 1. A abertura: o envelope com selo, a carta e (se o tema tiver) a escolha da casa.
  const dialogo = p.getByRole("dialog");
  const selo = dialogo.getByRole("button").first();
  await selo.waitFor({ timeout: 30_000 });
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(out, "01-envelope-com-selo.png") });
  await sequencia(p, "02-abertura", () => selo.click(), undefined, 8, 120);
  const casas = dialogo.locator("fieldset button");
  if (await casas.count()) await casas.nth(largura === 390 ? 3 : 0).click();
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(out, "03-abertura-pronta.png") });
  await dialogo.getByRole("button").last().click();
  await p.waitForTimeout(800);

  const bloco = p.locator('section[aria-label="Assunto e ideia desta carta"]');
  const cantinho = p.locator('section[aria-label$="progresso e álbum"]');

  // 2. Carta 1: assunto, ideia, enviaria e (se o tema tiver bichinhos) uma porção.
  await bloco.scrollIntoViewIfNeeded();
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(out, "04-carta-com-o-cantinho.png") });
  const assunto = bloco.getByRole("group").getByRole("button").nth(1);
  await sequencia(p, "05-assunto", () => assunto.click(), assunto);
  await calma(p);
  await bloco.locator("summary").click();
  const prefiro = bloco.getByRole("button", { name: /Prefiro esta/ }).first();
  await prefiro.scrollIntoViewIfNeeded();
  await sequencia(p, "06-ideia", () => prefiro.click(), prefiro);
  await calma(p);
  const enviaria = p.locator('[data-veredito="enviaria"]').first();
  await sequencia(p, "07-enviaria", () => enviaria.click(), enviaria, 10);
  await calma(p);
  const racao = cantinho.locator('button[title^="Servir"]');
  if (await racao.count()) {
    await racao.scrollIntoViewIfNeeded();
    await sequencia(p, "08-porcao-para-os-bichinhos", () => racao.click(), racao);
    await calma(p);
  }
  await p.getByRole("button", { name: /Próxima/ }).click();
  await p.waitForTimeout(700);

  // 3. Carta 2: não enviaria.
  const nao = p.locator('[data-veredito="nao_enviaria"]').first();
  await sequencia(p, "09-nao-enviaria", () => nao.click(), nao);
  await calma(p);
  await p.getByRole("button", { name: /Próxima/ }).click();
  await p.waitForTimeout(700);

  // 4. Carta 3: reescrever (figurinha rara).
  await p.keyboard.press("e");
  const editor = p.locator('[aria-label="Eu escreveria assim"]');
  await editor.waitFor({ timeout: 10_000 });
  const corpo = editor.locator("textarea").last();
  await corpo.fill("Oi, tudo bem? Uma versão minha, mais curta e mais calorosa, para o NIX aprender.");
  const salvar = editor.getByRole("button", { name: /Salvar minha versão/ });
  await sequencia(p, "10-reescreveu", () => salvar.click(), salvar, 10);
  await calma(p);
  await p.getByRole("button", { name: /Próxima/ }).click();
  await p.waitForTimeout(700);

  // 5. Carta 4: o marco das 4 cartas (se o tema tiver), no "Próxima".
  await p.locator('[data-veredito="enviaria"]').first().click();
  await calma(p);
  const proxima = p.getByRole("button", { name: /Próxima/ });
  await sequencia(p, "11-marco-4", () => proxima.click(), proxima, 10);
  await calma(p);

  // 6. Cartas 5 a 8: o marco das 8 cartas e a pausa do meio.
  for (let i = 5; i <= 8; i += 1) {
    await p
      .locator(`[data-veredito="${i % 2 ? "enviaria" : "nao_enviaria"}"]`)
      .first()
      .click();
    await p.waitForTimeout(400);
    const prox = p.getByRole("button", { name: /Próxima/ });
    if (i === 8) await sequencia(p, "12-marco-8", () => prox.click(), prox, 10);
    else await prox.click();
    if (i === 8) await calma(p);
    else await p.waitForTimeout(500);
  }
  const pausa = cantinho.locator("div.border-b button").first();
  if (await pausa.count()) {
    await pausa.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(out, "13-pausa-do-meio.png") });
    await sequencia(p, "14-pausa-aceita", () => pausa.click(), pausa);
    await calma(p);
  }

  // 7. Cartas 9 a 16: marcos 12 e 16; o álbum no caminho.
  for (let i = 9; i <= 16; i += 1) {
    await p
      .locator(`[data-veredito="${i % 3 ? "enviaria" : "nao_enviaria"}"]`)
      .first()
      .click();
    await p.waitForTimeout(400);
    const prox = p.getByRole("button", { name: /Próxima|Concluir/ });
    if (i === 12) await sequencia(p, "15-marco-12", () => prox.click(), prox, 10);
    else if (i === 16) await sequencia(p, "17-marco-16", () => prox.click(), prox, 10);
    else await prox.click();
    if (i === 12) await calma(p);
    else await p.waitForTimeout(500);
    if (i === 13) {
      for (let k = 0; k < 2 && (await cantinho.locator('button[title^="Servir"]').count()); k += 1) {
        await cantinho.locator('button[title^="Servir"]').click();
        await p.waitForTimeout(900);
      }
      await cantinho.getByRole("button", { name: /Álbum/ }).click();
      await cantinho.scrollIntoViewIfNeeded();
      await p.waitForTimeout(400);
      await p.screenshot({ path: path.join(out, "16-album-no-caminho.png") });
      await cantinho.getByRole("button", { name: /Álbum/ }).click();
    }
  }

  // 8. A tela final: doação (se o tema tiver), recado e álbum.
  await calma(p);
  const fim = p.locator('section[aria-labelledby="fim-da-temporada"]');
  await fim.waitFor({ timeout: 20_000 });
  const ong = fim.locator("#ong-da-temporada");
  if (await ong.count()) {
    await ong.fill("ONG de exemplo");
    await fim.getByRole("button", { name: "Guardar" }).click();
    await p.waitForTimeout(800);
  }
  // Captura de página inteira com a página rolada desenha elementos fixos (o "pular para o
  // conteúdo", escondido acima da tela) fora do lugar: volta ao topo antes.
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(300);
  await p.screenshot({ path: path.join(out, "18-final.png"), fullPage: true });
  await b.close();
  console.log(`${quadroN} sequências em ${out}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
