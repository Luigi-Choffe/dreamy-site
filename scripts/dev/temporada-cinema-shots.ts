/**
 * Prints do CINEMA (cutscenes) e do DIORAMA 3D de uma temporada
 * (docs/TEMPORADAS.md) no lote DEMO `calibragem-04`, com o tema que o
 * avaliador tiver. Precisa de um tema local com `modelos`, `mundo` e `cinema`
 * (o ideal: uma cena de `casa`, uma de `abertura`, uma de `cartas` e uma de
 * `fim`). Aguenta um tema com TODAS as peças.
 *
 * O roteiro avalia o lote inteiro e confere, com erro se falhar:
 * - a cutscene de `casa` logo depois da escolha e a de `abertura` depois da
 *   apresentação; a de capítulo DEPOIS da reação do clique; a de `fim` abrindo
 *   a tela final; uma por vez, com o foco preso, "pular" sempre à vista, Esc
 *   pulando e o foco voltando para a página;
 * - que o quadro é uma cena de verdade (não um canvas vazio) e em quanto tempo
 *   o primeiro quadro apareceu;
 * - "ver de novo" pelo diário; a janela do mundo em 3D (arrastar, teclado,
 *   lista ao lado, voltar para 2D);
 * - com movimento reduzido, a versão parada com "Continuar"; sem WebGL, o
 *   cartão e as legendas sobre o céu e a janela do mundo em 2D.
 *
 * Grava SÓ no store de demo. As imagens vão para `.outbound/qa/` (fora do git).
 * Uso: `pnpm exec tsx scripts/dev/temporada-cinema-shots.ts <1440|390> <avaliador> [pasta] [base]`
 */
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";
import { validarTemaLocal } from "../../src/lib/outbound/temporada/local";

const largura = process.argv[2] === "390" ? 390 : 1440;
const altura = largura === 390 ? 844 : 900;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(process.argv[4] ?? path.join(".outbound", "qa", "cinema", avaliador), String(largura));
const base = process.argv[5] ?? "http://localhost:3000";
const URL = `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04&avaliador=${avaliador}`;
const TOTAL = 16;
// A placa de vídeo da máquina (o tempo até o primeiro quadro vale como medida); sem ela, por software.
const GPU = process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : [];

const inicio = Date.now();
function log(msg: string) {
  console.log(`[${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
}
function conferir(ok: boolean, msg: string) {
  if (!ok) throw new Error(`falhou: ${msg}`);
  log(`ok: ${msg}`);
}

/** Quantas cores diferentes há num print (canvas vazio dá uma ou duas). */
const CONTAR_CORES = `(async (b64) => {
  const img = new Image();
  img.src = "data:image/png;base64," + b64;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = 96; c.height = 54;
  const p = c.getContext("2d");
  p.drawImage(img, 0, 0, 96, 54);
  const d = p.getImageData(0, 0, 96, 54).data;
  const cores = new Set();
  for (let i = 0; i < d.length; i += 4) cores.add(((d[i] >> 3) << 10) | ((d[i + 1] >> 3) << 5) | (d[i + 2] >> 3));
  return cores.size;
})`;

async function main() {
  const vigia = setTimeout(() => {
    console.error("[vigia] o roteiro passou de 14 minutos: algum passo ficou preso (veja o último log)");
    process.exit(2);
  }, 14 * 60_000);
  vigia.unref();

  const tema = (await validarTemaLocal(avaliador)).carregado.tema;
  const cenas = tema.cinema?.cenas ?? [];
  if (!tema.modelos || !tema.mundo || cenas.length === 0) {
    throw new Error(`o tema de "${avaliador}" precisa de modelos, mundo e cinema para este roteiro de prints`);
  }
  const charadas = new Map((tema.charadas?.itens ?? []).map((c) => [c.id, c]));
  const doGatilho = (g: string) => cenas.filter((c) => g in c.quando);
  await mkdir(out, { recursive: true });

  const b = await chromium.launch({ args: GPU });
  const ctx = await b.newContext({
    viewport: { width: largura, height: altura },
    deviceScaleFactor: largura === 390 ? 2 : 1,
    hasTouch: largura === 390,
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(12_000);
  const erros: string[] = [];
  const pedidos: string[] = [];
  const ouvir = (pagina: Page) => {
    pagina.on("pageerror", (e) => erros.push(`pageerror: ${e.message}`));
    pagina.on("console", (m) => {
      if (m.type() === "error") erros.push(m.text().slice(0, 600));
    });
    pagina.on("request", (r) => pedidos.push(r.url()));
  };
  ouvir(p);

  let n = 0;
  async function foto(pagina: Page, nome: string, espera = 0): Promise<Buffer> {
    if (espera) await pagina.waitForTimeout(espera);
    n += 1;
    const png = await pagina.screenshot({ path: path.join(out, `${String(n).padStart(2, "0")}-${nome}.png`) });
    log(`print ${nome}`);
    return png;
  }
  const cores = (pagina: Page, png: Buffer) =>
    pagina.evaluate(`${CONTAR_CORES}(${JSON.stringify(png.toString("base64"))})`) as Promise<number>;
  const gravado = async () => {
    const raw = await readFile(path.join(".outbound-demo", "temporadas.json"), "utf8").catch(() => "[]");
    const docs = JSON.parse(raw) as Array<{ id: string; estado?: { cinema?: Record<string, unknown> } }>;
    return docs.find((d) => d.id === avaliador)?.estado;
  };
  const focoDentro = (pagina: Page) => pagina.evaluate(() => Boolean(document.activeElement?.closest("[data-cinema]")));
  const focoNaPagina = (pagina: Page) =>
    pagina.evaluate(() => document.activeElement !== null && document.activeElement !== document.body);

  /* ─── O que fazer com cada cutscene quando ela aparecer ────────────────── */
  const vistas: string[] = [];
  const primeiroQuadro: Array<{ id: string; ms: number }> = [];
  type Trato = (cena: Locator, id: string) => Promise<void>;
  const tratos = new Map<string, Trato>();
  /** Espera a imagem 3D entrar e anota o tempo até o primeiro quadro. */
  async function comImagem(cena: Locator, id: string) {
    await p.waitForFunction(
      (sel) => document.querySelector(sel)?.getAttribute("data-cinema-imagem") === "sim",
      `[data-cinema="${id}"]`,
      { timeout: 15_000 },
    );
    const ms = Number(await cena.locator("canvas").getAttribute("data-primeiro-quadro-ms"));
    primeiroQuadro.push({ id, ms });
    log(`cutscene "${id}": primeiro quadro 3D em ${ms} ms`);
  }
  async function seHouverCinema(): Promise<boolean> {
    const qualquer = p.locator("[data-cinema]").first();
    if (!(await qualquer.count())) return false;
    const id = (await qualquer.getAttribute("data-cinema")) ?? "";
    // Presa ao id: se outra cutscene entrar em seguida, "saiu" continua valendo para ESTA.
    const cena = p.locator(`[data-cinema="${id}"]`);
    vistas.push(id);
    // Uma coisa por vez: com a cutscene na tela, nada mais disputa a atenção.
    const outras = await p.locator("[data-reacao] > div, [data-charada], [data-paraquedas], [data-bastao]").count();
    conferir(outras === 0, `cutscene "${id}": entrou sozinha (sem reação, charada, bastão ou paraquedas junto)`);
    conferir(await cena.locator("[data-cinema-pular]").isVisible(), `cutscene "${id}": o pular está à vista`);
    conferir(await focoDentro(p), `cutscene "${id}": o foco está dentro dela`);
    const trato = tratos.get(id);
    if (trato) await trato(cena, id);
    else {
      await p.waitForTimeout(700);
      await cena.locator("[data-cinema-pular]").click();
    }
    await cena.waitFor({ state: "detached", timeout: 30_000 });
    // Com outra cutscene logo atrás (abertura depois da casa), o foco vai para ela, não para a página.
    await p.waitForTimeout(400);
    if (await p.locator("[data-cinema]").count()) log(`cutscene "${id}": saiu e outra entrou em seguida`);
    else conferir(await focoNaPagina(p), `cutscene "${id}": ao sair, o foco voltou para a página`);
    return true;
  }

  /* ─── Peças das outras fases, para o lote andar ───────────────────────── */
  const dispensas = [tema.selo?.pular, tema.pausa?.recusar, tema.bichinhos?.nomes?.depois].filter((r): r is string =>
    Boolean(r),
  );
  async function pendentes() {
    let quieto = 0;
    for (let k = 0; k < 500 && quieto < 7; k += 1) {
      await p.waitForTimeout(220);
      if (await seHouverCinema()) {
        quieto = 0;
        continue;
      }
      if (await p.locator("[data-reacao] > div").count()) {
        quieto = 0;
        continue;
      }
      let dispensou = false;
      if (!(await p.locator("[data-charada]").count())) {
        for (const rotulo of dispensas) {
          const botao = p.getByRole("button", { name: rotulo, exact: true });
          if (await botao.count()) {
            await botao.first().click();
            await p.waitForTimeout(300);
            dispensou = true;
            break;
          }
        }
      }
      if (dispensou) {
        quieto = 0;
        continue;
      }
      const bastao = p.locator("[data-bastao]");
      if (await bastao.count()) {
        await bastao.getByRole("button").last().click();
        quieto = 0;
        continue;
      }
      const charada = p.locator("[data-charada]");
      if (await charada.count()) {
        const item = charadas.get((await charada.getAttribute("data-charada")) ?? "");
        if (!item) throw new Error("charada na tela que não é do tema");
        await p.waitForTimeout(350);
        await charada.locator("label").nth(item.certa).click();
        await charada.locator('button[type="submit"]').click();
        await charada.locator('[role="status"] p').first().waitFor();
        await charada.getByRole("button").last().click();
        await charada.waitFor({ state: "detached" });
        quieto = 0;
        continue;
      }
      const presente = p.locator("[data-paraquedas] button");
      if (await presente.count()) {
        await presente.first().click();
        await p.waitForTimeout(300);
        await p.locator("[data-paraquedas] button").first().click();
        await p.waitForTimeout(250);
        quieto = 0;
        continue;
      }
      quieto += 1;
    }
  }
  const proxima = async () => {
    await p.getByRole("button", { name: /^(Próxima|Concluir)/ }).click();
    const seguir = p.getByRole("button", { name: "Seguir assim" });
    if (await seguir.isVisible({ timeout: 400 }).catch(() => false)) await seguir.click();
  };

  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });

  /* ─── 1. Abertura: a cutscene da casa logo depois da escolha ───────────── */
  const daCasa = doGatilho("casa")[0];
  const daAbertura = doGatilho("abertura")[0];
  if (daCasa) {
    tratos.set(daCasa.id, async (cena, id) => {
      await comImagem(cena, id);
      const png = await foto(p, `cena-da-casa-${id}`, Math.min(2600, daCasa.duracaoMs * 0.55));
      conferir((await cores(p, png)) > 40, `cutscene "${id}": o print mostra uma cena de verdade`);
      // Esta termina sozinha.
      await cena.waitFor({ state: "detached", timeout: daCasa.duracaoMs + 6000 });
      log(`ok: cutscene "${id}": terminou sozinha e saiu`);
    });
  }
  if (daAbertura) {
    tratos.set(daAbertura.id, async (cena, id) => {
      await comImagem(cena, id);
      await foto(p, `cena-de-abertura-titulo-${id}`, 900);
      const png = await foto(p, `cena-de-abertura-meio-${id}`, Math.max(600, daAbertura.duracaoMs * 0.5 - 900));
      conferir((await cores(p, png)) > 40, `cutscene "${id}": o print mostra uma cena de verdade`);
      const legenda = (await cena.locator("[data-cinema-legenda]").textContent())?.trim() ?? "";
      log(`cutscene "${id}": legenda na tela: "${legenda.slice(0, 90)}"`);
      // Esc pula.
      await p.keyboard.press("Escape");
      await cena.waitFor({ state: "detached", timeout: 2500 });
      log(`ok: cutscene "${id}": Esc pulou`);
    });
  }
  const pularTudo = p.getByRole("button", { name: "Pular apresentação" });
  if (await pularTudo.isVisible({ timeout: 4000 }).catch(() => false)) await pularTudo.click();
  const abertura = p.locator('[role="dialog"][aria-labelledby="temporada-titulo"]');
  await abertura.getByRole("button").first().waitFor({ timeout: 30_000 });
  await abertura.getByRole("button").first().click();
  await p.waitForTimeout(900);
  const pularSeletor = abertura.locator("[data-seletor-pular]");
  if (await pularSeletor.count()) await pularSeletor.click();
  const casas = abertura.locator("fieldset button");
  if (await casas.count()) await casas.first().click();
  await abertura.getByRole("button").last().click();
  if (daCasa) {
    await p.locator(`[data-cinema="${daCasa.id}"]`).waitFor({ timeout: 6000 });
    log(`ok: a cutscene de casa "${daCasa.id}" entrou logo depois da escolha`);
    await seHouverCinema();
  }
  for (let k = 0; k < 6 && (await p.locator("[data-onboarding]").count()); k += 1) {
    if (await seHouverCinema()) continue;
    await p
      .locator("[data-onboarding]")
      .getByRole("button", { name: /^Pular/ })
      .first()
      .click();
    await p.waitForTimeout(500);
  }
  if (daAbertura) {
    await p.locator(`[data-cinema="${daAbertura.id}"]`).waitFor({ timeout: 10_000 });
    conferir(
      (await p.locator("[data-onboarding]").count()) === 0,
      `a cutscene de abertura "${daAbertura.id}" esperou a apresentação acabar`,
    );
  }
  await pendentes();
  const visto = Object.keys((await gravado())?.cinema ?? {});
  conferir(
    [daCasa?.id, daAbertura?.id].filter(Boolean).every((id) => visto.includes(id as string)),
    `as cutscenes vistas (e a pulada) ficaram gravadas: ${visto.join(", ")}`,
  );
  conferir(
    pedidos.some((u) => /three/i.test(u)),
    "o motor 3D foi baixado num pedaço à parte (há pedido com three na URL)",
  );

  /* ─── 2. O lote: capítulo depois da reação, noite, fim ─────────────────── */
  const dasCartas = doGatilho("cartas").sort((a, z) =>
    "cartas" in a.quando && "cartas" in z.quando ? a.quando.cartas - z.quando.cartas : 0,
  );
  const primeiraDeCartas = dasCartas[0];
  if (primeiraDeCartas) {
    tratos.set(primeiraDeCartas.id, async (cena, id) => {
      await comImagem(cena, id);
      const png = await foto(p, `cena-de-capitulo-${id}`, primeiraDeCartas.duracaoMs * 0.52);
      conferir((await cores(p, png)) > 40, `cutscene "${id}": o print mostra uma cena de verdade`);
      // Foco preso: o Tab não sai da cena.
      for (let k = 0; k < 5; k += 1) {
        await p.keyboard.press("Tab");
        if (!(await focoDentro(p))) throw new Error("falhou: o Tab saiu da cutscene");
      }
      log(`ok: cutscene "${id}": o foco fica preso (5 Tabs)`);
      await cena.locator("[data-cinema-pular]").click();
    });
  }
  const daNoite = cenas.find((c) => c.ceu === "noite" && "cartas" in c.quando);
  if (daNoite && daNoite.id !== primeiraDeCartas?.id) {
    tratos.set(daNoite.id, async (cena, id) => {
      await comImagem(cena, id);
      await foto(p, `cena-de-noite-obra-${id}`, daNoite.duracaoMs * 0.55);
      await foto(p, `cena-de-noite-fim-${id}`, daNoite.duracaoMs * 0.36);
      await cena.waitFor({ state: "detached", timeout: daNoite.duracaoMs + 6000 });
    });
  }
  const doFim = doGatilho("fim")[0];
  if (doFim) {
    tratos.set(doFim.id, async (cena, id) => {
      await comImagem(cena, id);
      await foto(p, `cena-do-fim-obra-${id}`, doFim.duracaoMs * 0.3);
      const png = await foto(p, `cena-do-fim-festa-${id}`, doFim.duracaoMs * 0.45);
      conferir((await cores(p, png)) > 40, `cutscene "${id}": o print mostra uma cena de verdade`);
      await foto(p, `cena-do-fim-geral-${id}`, doFim.duracaoMs * 0.2);
      await cena.waitFor({ state: "detached", timeout: doFim.duracaoMs + 6000 });
    });
  }

  for (let i = 1; i <= TOTAL; i += 1) {
    await p
      .locator(`[data-veredito="${i % 4 === 0 ? "nao_enviaria" : "enviaria"}"]`)
      .first()
      .click();
    await pendentes();
    const antes = vistas.length;
    await proxima();
    await pendentes();
    if (vistas.length > antes) log(`carta ${i}: cutscene "${vistas.slice(antes).join('", "')}"`);
    conferir(vistas.length - antes <= 1, `carta ${i}: no máximo uma cutscene por ação`);

    if (i === 5) {
      /* ─── 3. Ver de novo pelo diário ─────────────────────────────────── */
      const botaoDoDiario = p.locator("[data-botao-do-diario]").first();
      if (await botaoDoDiario.isVisible().catch(() => false)) {
        await botaoDoDiario.click();
        const diario = p.locator("[data-diario]");
        await diario.waitFor();
        const rever = diario.locator("[data-cinema-rever]");
        conferir(
          (await rever.count()) >= 2,
          `diário: ${await rever.count()} cutscenes vistas, cada uma com o ver de novo`,
        );
        await foto(p, "diario-com-cinema", 400);
        const alvo = rever.first();
        const id = (await alvo.getAttribute("data-cinema-rever")) ?? "";
        const antesDeRever = JSON.stringify((await gravado())?.cinema);
        await alvo.click();
        const cena = p.locator(`[data-cinema="${id}"]`);
        await cena.waitFor();
        await foto(p, `rever-${id}`, 2600);
        await p.keyboard.press("Escape");
        await cena.waitFor({ state: "detached", timeout: 2500 });
        conferir(
          await p.evaluate(() => document.activeElement?.hasAttribute("data-cinema-rever") === true),
          "rever: ao sair, o foco voltou para o botão de ver de novo",
        );
        conferir(JSON.stringify((await gravado())?.cinema) === antesDeRever, "rever: não mexe no que está gravado");
        await p.keyboard.press("Escape");
        await diario.waitFor({ state: "detached" });
      } else log("diário: o tema não tem o botão do diário (sem roteiro.rotuloBotao); o rever fica para a tela final");

      /* ─── 4. A janela do mundo em 3D ─────────────────────────────────── */
      await p
        .locator(`[data-faixa-do-mundo="${largura >= 1024 ? "lateral" : "compacta"}"] button[aria-haspopup="dialog"]`)
        .first()
        .click();
      const janela = p.locator("[data-janela-do-mundo]");
      await janela.waitFor();
      const diorama = janela.locator("[data-diorama-3d]");
      await janela.locator('[data-diorama-3d="pronto"]').waitFor({ timeout: 20_000 });
      const msDoDiorama = Number(await diorama.locator("canvas").getAttribute("data-primeiro-quadro-ms"));
      log(`diorama 3D: primeiro quadro em ${msDoDiorama} ms`);
      await p.waitForTimeout(1200);
      const caixa = await diorama.boundingBox();
      if (!caixa) throw new Error("diorama 3D sem caixa");
      const recorte = { x: caixa.x, y: caixa.y, width: caixa.width, height: caixa.height };
      const antesDeGirar = await p.screenshot({ clip: recorte });
      conferir((await cores(p, antesDeGirar)) > 60, "diorama 3D: o print mostra a vila (não um canvas vazio)");
      await foto(p, "diorama-3d");
      // Arrastar gira.
      await p.mouse.move(caixa.x + caixa.width * 0.5, caixa.y + caixa.height * 0.5);
      await p.mouse.down();
      await p.mouse.move(caixa.x + caixa.width * 0.75, caixa.y + caixa.height * 0.42, { steps: 8 });
      await p.mouse.up();
      await p.waitForTimeout(900);
      const depoisDeGirar = await p.screenshot({ clip: recorte });
      conferir(!antesDeGirar.equals(depoisDeGirar), "diorama 3D: arrastar girou a vila");
      await foto(p, "diorama-3d-girado");
      // Teclado: setas giram, mais aproxima.
      await diorama.focus();
      for (const tecla of ["ArrowRight", "ArrowRight", "ArrowUp", "+", "+"]) await p.keyboard.press(tecla);
      await p.waitForTimeout(900);
      const depoisDoTeclado = await p.screenshot({ clip: recorte });
      conferir(!depoisDeGirar.equals(depoisDoTeclado), "diorama 3D: setas e mais mexeram a câmera");
      await foto(p, "diorama-3d-teclado");
      // A lista ao lado leva a câmera à construção e mostra o nome.
      const daLista = janela.locator("[data-construcao-3d]").first();
      const nome = ((await daLista.textContent()) ?? "").trim();
      await daLista.focus();
      await p.keyboard.press("Enter");
      await janela.locator("[data-diorama-foco]").waitFor();
      conferir(
        ((await janela.locator("[data-diorama-foco]").textContent()) ?? "").includes(nome),
        `diorama 3D: a lista centralizou "${nome}" e mostrou o nome`,
      );
      await foto(p, "diorama-3d-em-foco", 1300);
      // Volta para a vista 2D e de novo para a 3D.
      await janela.locator("[data-vista-do-mundo]").click();
      conferir((await janela.locator("[data-diorama-3d]").count()) === 0, "janela do mundo: dá para voltar à vista 2D");
      await foto(p, "janela-do-mundo-2d", 500);
      await janela.locator("[data-vista-do-mundo]").click();
      await janela.locator('[data-diorama-3d="pronto"]').waitFor({ timeout: 20_000 });
      await p.keyboard.press("Escape");
      await janela.waitFor({ state: "detached" });
    }
  }

  /* ─── 5. A tela final ──────────────────────────────────────────────────── */
  if (doFim && !vistas.includes(doFim.id)) {
    // A do fim pode entrar um pouco depois do último clique (a tela final monta antes): espera por ela.
    await p
      .locator(`[data-cinema="${doFim.id}"]`)
      .waitFor({ timeout: 12_000 })
      .catch(() => {});
    await seHouverCinema();
    await pendentes();
  }
  if (doFim) conferir(vistas.includes(doFim.id), `a cutscene do fim "${doFim.id}" abriu a tela final`);
  await p.locator("#fim-da-temporada").waitFor({ timeout: 15_000 });
  const reverNoFim = p.locator("[data-diario-final] [data-cinema-rever]");
  if (await p.locator("[data-diario-final]").count()) {
    conferir(
      (await reverNoFim.count()) >= vistas.filter((v, i) => vistas.indexOf(v) === i).length - 1,
      "tela final: o diário lista as cutscenes vistas",
    );
    await p.locator("[data-diario-final]").scrollIntoViewIfNeeded();
    await foto(p, "tela-final-diario", 500);
  }
  log(`cutscenes que tocaram, na ordem: ${vistas.join(", ")}`);
  if (erros.length > 0) throw new Error(`erros no console:\n${erros.join("\n")}`);
  await ctx.close();

  /* ─── 6. Movimento reduzido: a versão parada ───────────────────────────── */
  const calmo = await b.newContext({
    viewport: { width: largura, height: altura },
    deviceScaleFactor: 1,
    reducedMotion: "reduce",
  });
  const q = await calmo.newPage();
  q.setDefaultTimeout(12_000);
  ouvir(q);
  await q.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });
  const reverCalmo = q.locator("[data-cinema-rever]");
  if (await reverCalmo.count()) {
    const alvo = doFim ? q.locator(`[data-cinema-rever="${doFim.id}"]`).first() : reverCalmo.first();
    const id = (await alvo.getAttribute("data-cinema-rever")) ?? "";
    await alvo.scrollIntoViewIfNeeded();
    await alvo.click();
    const cena = q.locator(`[data-cinema="${id}"]`);
    await cena.waitFor();
    conferir(
      (await cena.getAttribute("data-cinema-modo")) === "parado",
      "movimento reduzido: a cutscene abre na versão parada",
    );
    conferir(
      await q.evaluate(() => document.activeElement?.hasAttribute("data-cinema-continuar") === true),
      "movimento reduzido: o foco começa no Continuar",
    );
    await q.waitForFunction(
      (sel) => document.querySelector(sel)?.getAttribute("data-cinema-imagem") === "sim",
      `[data-cinema="${id}"]`,
      { timeout: 15_000 },
    );
    await foto(q, `parada-titulo-${id}`, 700);
    const doTema = cenas.find((c) => c.id === id);
    const passos = (doTema?.titulo ? 1 : 0) + (doTema?.legendas.length ?? 0);
    for (let k = 1; k < passos; k += 1) {
      await q.keyboard.press("Enter");
      await q.waitForTimeout(350);
      if (k === 1) await foto(q, `parada-legenda-${id}`, 300);
    }
    conferir(await cena.isVisible(), `movimento reduzido: ${passos} passos, um por Continuar`);
    await q.keyboard.press("Enter");
    await cena.waitFor({ state: "detached", timeout: 2500 });
    log("ok: movimento reduzido: o último Continuar fecha a cena");
  } else log("movimento reduzido: sem diário na tela final para rever (tema sem roteiro)");
  const abrirMundo = q.locator('[data-mundo-final] button[aria-haspopup="dialog"]').first();
  if (await abrirMundo.count()) {
    await abrirMundo.scrollIntoViewIfNeeded();
    await abrirMundo.click();
    await q.locator('[data-janela-do-mundo] [data-diorama-3d="pronto"]').waitFor({ timeout: 20_000 });
    await q.waitForTimeout(700);
    const a = await q.screenshot();
    await q.waitForTimeout(900);
    const z = await q.screenshot();
    conferir(a.equals(z), "movimento reduzido: o diorama 3D fica parado (dois prints iguais)");
    await foto(q, "diorama-3d-parado-vila-completa");
    await q.keyboard.press("Escape");
  }
  if (erros.length > 0) throw new Error(`erros no console (movimento reduzido):\n${erros.join("\n")}`);
  await calmo.close();
  await b.close();

  /* ─── 7. Sem WebGL: cartão e legendas sobre o céu; mundo em 2D ─────────── */
  const semGl = await chromium.launch({ args: ["--disable-3d-apis"] });
  const r = await semGl.newPage({ viewport: { width: largura, height: altura } });
  r.setDefaultTimeout(12_000);
  ouvir(r);
  await r.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });
  conferir(
    !(await r.evaluate(() => Boolean(document.createElement("canvas").getContext("webgl2")))),
    "sem WebGL: este navegador não abre WebGL 2",
  );
  const reverSemGl = r.locator("[data-cinema-rever]").first();
  if (await reverSemGl.count()) {
    await reverSemGl.scrollIntoViewIfNeeded();
    await reverSemGl.click();
    const cena = r.locator("[data-cinema]").first();
    await cena.waitFor();
    conferir(
      (await cena.getAttribute("data-cinema-modo")) === "parado" &&
        (await cena.getAttribute("data-cinema-imagem")) === "nao",
      "sem WebGL: a cutscene abre parada, só com o cartão e as legendas sobre o céu",
    );
    await foto(r, "sem-webgl-cutscene", 600);
    await r.keyboard.press("Escape");
    await cena.waitFor({ state: "detached", timeout: 2500 });
  }
  const mundoSemGl = r.locator('[data-mundo-final] button[aria-haspopup="dialog"]').first();
  if (await mundoSemGl.count()) {
    await mundoSemGl.scrollIntoViewIfNeeded();
    await mundoSemGl.click();
    await r.locator("[data-janela-do-mundo]").waitFor();
    conferir(
      (await r.locator("[data-diorama-3d]").count()) === 0 && (await r.locator("[data-vista-do-mundo]").count()) === 0,
      "sem WebGL: a janela do mundo mostra a vista 2D de sempre",
    );
    await foto(r, "sem-webgl-janela-do-mundo", 500);
  }
  if (erros.length > 0) throw new Error(`erros no console (sem WebGL):\n${erros.join("\n")}`);
  await semGl.close();

  const tempos = primeiroQuadro.map((x) => `${x.id} ${x.ms} ms`).join(", ");
  log(`tempo até o primeiro quadro 3D de cada cutscene: ${tempos}`);
  log(`pronto: ${n} prints em ${out}, sem erro de console`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
