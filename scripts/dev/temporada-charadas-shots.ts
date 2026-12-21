/**
 * Prints das CHARADAS e do JORNAL de uma temporada (docs/TEMPORADAS.md) no lote
 * DEMO `calibragem-04`, com o tema que o avaliador tiver. Precisa de um tema
 * local com os blocos `charadas` e `jornal` (sem eles, não há o que mostrar).
 *
 * O roteiro avalia o lote inteiro e confere, com erro se falhar:
 * - a charada abre depois de N cartas, com o foco dentro da janela;
 * - as teclas da janela não chegam aos atalhos do Calibrador, e uma tecla
 *   solta não escolhe nem responde por engano;
 * - resposta certa, resposta errada (a certa aparece) e pular (Esc);
 * - a ordem com o marco: reação, bastão, charada, paraquedas;
 * - na tela final, o placar, a charada que faltou e o jornal (tela e impressão).
 *
 * Grava SÓ no store de demo. As imagens vão para `.outbound/qa/` (fora do git).
 * Uso: `pnpm exec tsx scripts/dev/temporada-charadas-shots.ts <1440|390> <avaliador> [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { charadasEmOrdem } from "../../src/lib/outbound/temporada";
import { validarTemaLocal } from "../../src/lib/outbound/temporada/local";

const largura = process.argv[2] === "390" ? 390 : 1440;
const altura = largura === 390 ? 844 : 900;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(process.argv[4] ?? path.join(".outbound", "qa", "charadas-jornal", avaliador), String(largura));
const base = process.argv[5] ?? "http://localhost:3000";
const URL = `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04&avaliador=${avaliador}`;
const TOTAL = 16;

const inicio = Date.now();
function log(msg: string) {
  console.log(`[${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
}
function conferir(ok: boolean, msg: string) {
  if (!ok) throw new Error(`falhou: ${msg}`);
  log(`ok: ${msg}`);
}

async function foto(p: Page, nome: string, espera = 350) {
  await p.waitForTimeout(espera);
  await p.screenshot({ path: path.join(out, `${nome}.png`) });
  log(`print ${nome}`);
}

/** Espera a reação da vez sair (uma coisa por vez). */
async function calma(p: Page) {
  await p
    .locator("[data-reacao]")
    .waitFor({ state: "detached", timeout: 12_000 })
    .catch(() => {});
  await p.waitForTimeout(250);
}

async function main() {
  const vigia = setTimeout(() => {
    console.error("[vigia] o roteiro passou de 6 minutos: algum passo ficou preso (veja o último log)");
    process.exit(2);
  }, 6 * 60_000);
  vigia.unref();

  const tema = (await validarTemaLocal(avaliador)).carregado.tema;
  const itens = charadasEmOrdem(tema);
  if (itens.length === 0 || !tema.jornal) {
    throw new Error(`o tema de "${avaliador}" precisa dos blocos charadas e jornal para este roteiro`);
  }
  const porId = new Map(itens.map((c) => [c.id, c]));

  await mkdir(out, { recursive: true });
  // Tema com 3D: no Mac, o WebGL usa a placa de vídeo (por software, uma cutscene entrando segura a página).
  const b = await chromium.launch({
    args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : [],
  });
  const ctx = await b.newContext({
    viewport: { width: largura, height: altura },
    deviceScaleFactor: 2,
    hasTouch: largura === 390,
  });
  const p = await ctx.newPage();
  // Tema com `cinema`: as cutscenes têm roteiro próprio (temporada-cinema-shots.ts); aqui são puladas ao entrar.
  await p.addInitScript(
    `setInterval(() => document.querySelectorAll("[data-cinema-pular]").forEach((b) => b.click()), 200)`,
  );
  p.setDefaultTimeout(12_000);
  const erros: string[] = [];
  p.on("pageerror", (e) => erros.push(`pageerror: ${e.message}`));
  p.on("console", (m) => {
    if (m.type() === "error") erros.push(m.text().slice(0, 300));
  });
  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });

  // A apresentação: pular o que der, abrir o envelope, escolher a casa, pular o tour.
  const pularTudo = p.getByRole("button", { name: "Pular apresentação" });
  if (await pularTudo.isVisible({ timeout: 4000 }).catch(() => false)) await pularTudo.click();
  const abertura = p.locator('[role="dialog"][aria-labelledby="temporada-titulo"]');
  await abertura.getByRole("button").first().waitFor({ timeout: 30_000 });
  await abertura.getByRole("button").first().click();
  await p.waitForTimeout(400);
  // Com `abertura.seletor` no tema, o ritual vem antes dos botões: este roteiro pula direto para eles.
  const pularSeletor = abertura.locator("[data-seletor-pular]");
  if (await pularSeletor.count()) await pularSeletor.click();
  const casas = abertura.locator("fieldset button");
  if (await casas.count()) await casas.first().click();
  await abertura.getByRole("button").last().click();
  await p.waitForTimeout(700);
  for (let k = 0; k < 4 && (await p.locator("[data-onboarding]").count()); k += 1) {
    await p
      .locator("[data-onboarding]")
      .getByRole("button", { name: /^Pular/ })
      .first()
      .click();
    await p.waitForTimeout(500);
  }

  const charada = p.locator("[data-charada]");
  const janela = p.locator('[role="dialog"]').filter({ has: charada });
  const vistas: string[] = [];

  /** Responde a charada da tela do jeito pedido; devolve o id. */
  async function resolverCharada(modo: "certa" | "errada" | "pular" | "teclado", nome?: string) {
    const id = (await charada.getAttribute("data-charada")) ?? "";
    const item = porId.get(id);
    if (!item) throw new Error(`charada "${id}" não está no tema`);
    vistas.push(id);
    const dentro = await p.evaluate(() => Boolean(document.activeElement?.closest("[data-charada]")));
    conferir(dentro, `charada "${id}": o foco está dentro da janela`);
    if (nome) await foto(p, `${nome}-aberta`, 700);

    if (modo === "pular") {
      await p.keyboard.press("Escape");
      await charada.waitFor({ state: "detached" });
      log(`charada "${id}": pulada com Esc`);
      return id;
    }

    const errada = item.opcoes.findIndex((_, i) => i !== item.certa);
    const alvo = modo === "errada" ? errada : item.certa;
    if (modo === "teclado") {
      // Teclas que sobram do ritmo do Calibrador (seta, K, J, número, Enter) não fazem nada aqui:
      // nem veredito na carta por baixo, nem escolha ou resposta por engano na charada.
      for (const tecla of ["ArrowRight", "k", "j", "2", "Enter"]) await p.keyboard.press(tecla);
      const vazou = await p.locator('[data-veredito][aria-pressed="true"]').count();
      conferir(vazou === 0, "as teclas dentro da charada não marcam veredito na carta");
      const semEscolha = (await charada.locator('input[type="radio"]:checked').count()) === 0;
      const semResposta = (await charada.locator('[role="status"] p').count()) === 0;
      conferir(semEscolha && semResposta, "tecla solta não escolhe nem responde a charada");
      // Pelo teclado, de propósito: Tab entra nas opções, as setas escolhem, Enter responde.
      await p.keyboard.press("Tab");
      if (alvo === 0) await p.keyboard.press("Space");
      for (let k = 0; k < alvo; k += 1) await p.keyboard.press("ArrowDown");
      const marcada = await charada.locator('input[type="radio"]').nth(alvo).isChecked();
      conferir(marcada, "Tab e setas escolhem a opção");
      if (nome) await foto(p, `${nome}-escolhida`);
      await p.keyboard.press("Enter");
    } else {
      await charada.locator("label").nth(alvo).click();
      if (nome) await foto(p, `${nome}-escolhida`);
      await charada.locator('button[type="submit"]').click();
    }
    const status = charada.locator('[role="status"]');
    await status.locator("p").first().waitFor();
    const texto = ((await status.textContent()) ?? "").replace(/\s+/g, " ");
    conferir(
      modo === "errada" ? /Não foi desta vez/.test(texto) : /Acertou/.test(texto),
      `charada "${id}": o resultado (${modo}) vai para o leitor de tela`,
    );
    if (modo === "errada") {
      conferir(
        (await charada.locator("label").nth(item.certa).textContent())?.includes("Resposta certa") === true,
        "depois de errar, a opção certa fica destacada",
      );
    }
    const focoNoBotao = await p.evaluate(() => document.activeElement?.tagName === "BUTTON");
    conferir(focoNoBotao, "depois de responder, o foco vai para o botão que fecha");
    if (nome) await foto(p, `${nome}-resultado`, 700);
    await charada.getByRole("button").last().click();
    await charada.waitFor({ state: "detached" });
    return id;
  }

  /**
   * Outras janelas que o tema do avaliador pode ter (selo da reescrita, pausa do meio, batismo dos
   * bichinhos): o roteiro dispensa cada uma pelo botão de "agora não" do próprio tema.
   */
  const dispensas = [tema.selo?.pular, tema.pausa?.recusar, tema.bichinhos?.nomes?.depois].filter((r): r is string =>
    Boolean(r),
  );
  async function dispensarOutras(): Promise<boolean> {
    if (await charada.count()) return false;
    for (const rotulo of dispensas) {
      const botao = p.getByRole("button", { name: rotulo, exact: true });
      if (await botao.count()) {
        await botao.first().click();
        await p.waitForTimeout(400);
        return true;
      }
    }
    return false;
  }

  /** O que estiver esperando depois do "Próxima", na ordem em que aparecer. */
  const ordemNoMarco: string[] = [];
  async function pendentes(i: number) {
    for (let k = 0; k < 12; k += 1) {
      await calma(p);
      await p.waitForTimeout(700);
      if (await p.locator("[data-reacao]").count()) continue;
      if (await dispensarOutras()) continue;
      const bastao = p.locator("[data-bastao]");
      if (await bastao.count()) {
        ordemNoMarco.push("bastao");
        conferir((await janela.count()) === 0, "com o bastão na tela, a charada espera");
        await bastao.getByRole("button").last().click();
        continue;
      }
      if (await charada.count()) {
        ordemNoMarco.push("charada");
        conferir((await p.locator("[data-paraquedas]").count()) === 0, "com a charada aberta, o paraquedas espera");
        const n = vistas.length;
        if (n === 0) await resolverCharada("teclado", "01-charada");
        else if (n === 1) await resolverCharada("errada", "02-charada-errada");
        else if (n === 2) await resolverCharada("pular", "03-charada-para-pular");
        else await resolverCharada("certa", i >= TOTAL ? "04-charada-no-fim" : undefined);
        continue;
      }
      const presente = p.locator("[data-paraquedas] button");
      if (await presente.count()) {
        ordemNoMarco.push("paraquedas");
        await presente.first().click();
        await p.waitForTimeout(250);
        await p.locator("[data-paraquedas] button").first().click();
        await p.waitForTimeout(300);
        continue;
      }
      return;
    }
  }

  // O lote inteiro: uma reescrita na carta 3 (para o jornal ter o que contar).
  for (let i = 1; i <= TOTAL; i += 1) {
    await p
      .locator(`[data-veredito="${i % 3 ? "enviaria" : "nao_enviaria"}"]`)
      .first()
      .click();
    await calma(p);
    if (i === 3) {
      await p.keyboard.press("e");
      const editor = p.locator('[aria-label="Eu escreveria assim"]');
      await editor.waitFor({ timeout: 10_000 });
      await editor.locator("textarea").last().fill("Uma versão mais curta, com uma ideia só e um pedido só.");
      await editor.getByRole("button", { name: /Salvar minha versão/ }).click();
      await calma(p);
      await p.waitForTimeout(900);
      await dispensarOutras();
    }
    ordemNoMarco.length = 0;
    await p.getByRole("button", { name: /^(Próxima|Concluir)/ }).click();
    const seguir = p.getByRole("button", { name: "Seguir assim" });
    if (await seguir.isVisible({ timeout: 500 }).catch(() => false)) await seguir.click();
    await pendentes(i);
    if (ordemNoMarco.length > 1) log(`carta ${i}: ordem na tela = ${ordemNoMarco.join(" > ")}`);
    const iBastao = ordemNoMarco.indexOf("bastao");
    const iCharada = ordemNoMarco.indexOf("charada");
    const iPresente = ordemNoMarco.indexOf("paraquedas");
    if (iBastao >= 0 && iCharada >= 0) conferir(iBastao < iCharada, "o bastão vem antes da charada");
    if (iCharada >= 0 && iPresente >= 0) conferir(iCharada < iPresente, "a charada vem antes do paraquedas");
  }

  // A tela final: o placar das charadas e a que ficou para trás.
  const fim = p.locator('section[aria-labelledby="fim-da-temporada"]');
  await fim.waitFor({ timeout: 20_000 });
  await pendentes(TOTAL);
  const ong = fim.locator("#ong-da-temporada");
  if (await ong.count()) {
    await ong.fill("ONG de exemplo");
    await fim.getByRole("button", { name: "Salvar", exact: true }).click();
    await p.waitForTimeout(900);
  }
  const placar = fim.locator("[data-placar-das-charadas]");
  const textoDoPlacar = ((await placar.textContent()) ?? "").replace(/\s+/g, " ");
  conferir(
    new RegExp(`Charadas: \\d+ de ${itens.length}`).test(textoDoPlacar),
    `placar na tela final: "${textoDoPlacar}"`,
  );
  await p.evaluate(() => window.scrollTo(0, 0));
  await foto(p, "05-final-topo", 500);
  const faltou = placar.getByRole("button");
  if (await faltou.count()) {
    await faltou.click();
    await charada.waitFor();
    await resolverCharada("certa", "06-charada-que-faltou");
    const depois = ((await placar.textContent()) ?? "").replace(/\s+/g, " ");
    conferir(depois !== textoDoPlacar, `o placar andou depois de responder a que faltou: "${depois}"`);
  }

  // O jornal: o convite, a janela e a impressão.
  const convite = fim.locator("[data-convite-do-jornal]");
  await convite.scrollIntoViewIfNeeded();
  await foto(p, "07-convite-do-jornal", 500);
  await convite.getByRole("button").click();
  const jornal = p.locator("[data-jornal]");
  await jornal.waitFor();
  const cru = ((await jornal.textContent()) ?? "").match(/\{\w*\}/);
  conferir(!cru, "nenhum marcador cru no jornal");
  const focoNoJornal = await p.evaluate(() =>
    Boolean(document.activeElement?.closest('[role="dialog"]')?.querySelector("[data-jornal]")),
  );
  conferir(focoNoJornal, "o foco está dentro da janela do jornal");
  await foto(p, "08-jornal-na-janela", 600);
  // O papel inteiro: a janela rola por dentro, então a tela cresce até caber.
  const alturaDoPapel = await jornal.evaluate((el) => Math.ceil(el.getBoundingClientRect().height));
  await p.setViewportSize({ width: largura, height: alturaDoPapel + 140 });
  await p.waitForTimeout(400);
  const larguraDoPapel = await jornal.evaluate((el) => Math.round(el.getBoundingClientRect().width));
  const vazou = await jornal.evaluate((el) => el.scrollWidth > el.clientWidth + 1);
  conferir(!vazou, `o papel não estoura na largura (${larguraDoPapel}px de papel em ${largura}px de tela)`);
  await p.screenshot({ path: path.join(out, "09-jornal-inteiro.png") });
  log("print 09-jornal-inteiro");
  await p.setViewportSize({ width: largura, height: altura });

  // A impressão: só o jornal, em A4.
  await p.emulateMedia({ media: "print" });
  await p.waitForTimeout(300);
  const visiveis = await p.evaluate(
    () => [...document.body.children].filter((el) => getComputedStyle(el).display !== "none").length,
  );
  conferir(visiveis === 1, "na impressão, só a janela do jornal fica na página");
  const botoes = await p
    .locator("[data-sem-impressao]")
    .evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height > 0).length);
  conferir(botoes === 0, "os botões da janela não saem na impressão");
  await p.screenshot({ path: path.join(out, "10-jornal-impressao.png"), fullPage: true });
  log("print 10-jornal-impressao");
  await p.pdf({ path: path.join(out, "10-jornal.pdf"), format: "A4", printBackground: false });
  log("pdf 10-jornal");
  await p.emulateMedia({ media: null });
  await p.keyboard.press("Escape");
  await jornal.waitFor({ state: "detached" });

  await b.close();
  for (const e of [...new Set(erros)]) console.log(`  console: ${e}`);
  if (erros.length > 0) throw new Error("a tela registrou erro no console (veja acima)");
  console.log(`charadas vistas: ${vistas.join(", ")}. Prints em ${out}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
