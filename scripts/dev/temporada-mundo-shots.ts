/**
 * Prints do MUNDO e do SELETOR DA CASA de uma temporada (docs/TEMPORADAS.md) no
 * lote DEMO `calibragem-04`, com o tema que o avaliador tiver. Precisa de um
 * tema local com o bloco `mundo` (o `abertura.seletor` é opcional). Aguenta um
 * tema com TODAS as peças: dispensa o selo, a pausa e o batismo, fecha o
 * bastão, responde as charadas, abre os paraquedas e deixa as cenas passarem.
 *
 * O roteiro avalia o lote inteiro e confere, com erro se falhar:
 * - o ritual do seletor inteiro (teclado, foco preso, pular sempre à vista,
 *   a casa mais votada, nada gravado antes de confirmar);
 * - a faixa do mundo sempre à vista, sem estourar a largura, e a reação que
 *   não cai em cima dela;
 * - a construção nascendo junto do "Próxima", e o mundo crescendo até o fim;
 * - carinho e comida mexendo nas barras; a janela grande (setas, Tab, Enter,
 *   lista do que existe, sem spoiler do que falta);
 * - recarregar não repete animação; com movimento reduzido, o mundo fica parado;
 * - digitar na reescrita com o mundo andando continua fluido;
 * - a tela final com o mundo em festa.
 *
 * Grava SÓ no store de demo. As imagens vão para `.outbound/qa/` (fora do git).
 * Uso: `pnpm exec tsx scripts/dev/temporada-mundo-shots.ts <1440|390> <avaliador> [pasta] [base]`
 */
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Locator } from "@playwright/test";
import { casaDoSeletor, construcoesDoTema } from "../../src/lib/outbound/temporada";
import { validarTemaLocal } from "../../src/lib/outbound/temporada/local";

const largura = process.argv[2] === "390" ? 390 : 1440;
const altura = largura === 390 ? 844 : 900;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(process.argv[4] ?? path.join(".outbound", "qa", "mundo", avaliador), String(largura));
const base = process.argv[5] ?? "http://localhost:3000";
const URL = `${base}/interno/outbound/calibrar?demo=1&lote=calibragem-04&avaliador=${avaliador}`;
const TOTAL = 16;
const DESKTOP = largura >= 1024;

const inicio = Date.now();
function log(msg: string) {
  console.log(`[${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
}
function conferir(ok: boolean, msg: string) {
  if (!ok) throw new Error(`falhou: ${msg}`);
  log(`ok: ${msg}`);
}
const limpo = (t: string | null) => (t ?? "").replace(/\s+/g, " ").trim();

async function main() {
  const vigia = setTimeout(() => {
    console.error("[vigia] o roteiro passou de 10 minutos: algum passo ficou preso (veja o último log)");
    process.exit(2);
  }, 10 * 60_000);
  vigia.unref();

  const tema = (await validarTemaLocal(avaliador)).carregado.tema;
  const mundo = tema.mundo;
  if (!mundo) throw new Error(`o tema de "${avaliador}" precisa do bloco mundo para este roteiro de prints`);
  const seletor = tema.abertura.seletor;
  const charadas = new Map((tema.charadas?.itens ?? []).map((c) => [c.id, c]));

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
    if (m.type() === "error") erros.push(m.text().slice(0, 600));
  });

  let n = 0;
  async function foto(nome: string, espera = 350) {
    await p.waitForTimeout(espera);
    n += 1;
    await p.screenshot({ path: path.join(out, `${String(n).padStart(2, "0")}-${nome}.png`) });
    log(`print ${nome}`);
  }
  const semEstouro = async (onde: string) => {
    const sobra = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    conferir(sobra <= 1, `nada estoura a largura (${onde})`);
  };
  /** O documento da temporada gravado no store de DEMO (arquivo local). */
  const gravado = async () => {
    const raw = await readFile(path.join(".outbound-demo", "temporadas.json"), "utf8").catch(() => "[]");
    const docs = JSON.parse(raw) as Array<{ id: string; estado?: { casa?: string; aberturaVista?: boolean } }>;
    return docs.find((d) => d.id === avaliador)?.estado;
  };

  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });

  /* ─── 1. A abertura e o ritual do seletor ─────────────────────────────── */
  const pularTudo = p.getByRole("button", { name: "Pular apresentação" });
  if (await pularTudo.isVisible({ timeout: 4000 }).catch(() => false)) await pularTudo.click();
  const abertura = p.locator('[role="dialog"][aria-labelledby="temporada-titulo"]');
  await abertura.getByRole("button").first().waitFor({ timeout: 30_000 });
  await abertura.getByRole("button").first().click();
  await p.waitForTimeout(900);
  let casa = tema.casas?.[0]?.id;
  if (seletor && tema.casas?.length) {
    const ritual = abertura.locator("[data-seletor]");
    await ritual.waitFor();
    const pular = abertura.locator("[data-seletor-pular]");
    conferir(await pular.isVisible(), "seletor: o pular está à vista desde a primeira pergunta");
    await foto("seletor-pergunta", 500);
    const votos: string[] = [];
    for (let i = 0; i < seletor.perguntas.length; i += 1) {
      const opcoes = abertura.locator("[data-seletor-opcao]");
      await opcoes.first().waitFor();
      if (i === 0) {
        // Pelo teclado: o Tab dá a volta dentro da abertura e o Enter responde.
        for (let k = 0; k < 14; k += 1) {
          await p.keyboard.press("Tab");
          const dentro = await p.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
          if (!dentro) throw new Error("falhou: o Tab saiu da janela da abertura");
        }
        log("ok: seletor: o foco fica preso na janela da abertura (14 Tabs)");
        await opcoes.first().focus();
        await p.keyboard.press("Enter");
      } else await opcoes.first().click();
      votos.push(seletor.perguntas[i]?.opcoes[0]?.casa ?? "");
      await p.waitForTimeout(250);
    }
    await abertura.locator('[data-seletor="pensando"]').waitFor({ timeout: 4000 });
    conferir(await pular.isVisible(), "seletor: o pular continua à vista enquanto pensa");
    await foto("seletor-pensando", 300);
    await abertura.locator('[data-seletor="veredito"]').waitFor({ timeout: 10_000 });
    const esperada = casaDoSeletor(votos, seletor, tema.casas);
    const anunciada = await abertura.locator("[data-seletor-casa]").getAttribute("data-seletor-casa");
    conferir(anunciada === esperada, `seletor: anunciou a casa mais votada (${anunciada})`);
    const cor = await ritual.evaluate((el) => getComputedStyle(el).backgroundColor);
    log(`seletor: a cor da casa tomou o palco (${cor})`);
    await foto("seletor-veredito", 700);
    const antes = await gravado();
    conferir(!antes?.casa && !antes?.aberturaVista, "seletor: nada foi gravado antes de ela confirmar");
    await abertura.locator("[data-seletor-aceitar]").click();
    await p.waitForTimeout(350);
    const comecar = abertura.getByRole("button").last();
    conferir(await comecar.isEnabled(), "seletor: aceitar deixa o botão de começar pronto");
    conferir(
      await p.evaluate(
        () => document.activeElement?.tagName === "BUTTON" && !document.activeElement.hasAttribute("aria-pressed"),
      ),
      "seletor: depois de aceitar, o foco vai para o botão de começar",
    );
    const marcada = await abertura.locator('fieldset button[aria-pressed="true"]').count();
    conferir(marcada === 1, "seletor: a casa aceita aparece marcada nos botões (dá para trocar)");
    await foto("seletor-aceito", 300);
    casa = esperada;
    await comecar.click();
  } else {
    const casas = abertura.locator("fieldset button");
    if (await casas.count()) await casas.first().click();
    await abertura.getByRole("button").last().click();
  }
  await p.waitForTimeout(800);
  for (let k = 0; k < 4 && (await p.locator("[data-onboarding]").count()); k += 1) {
    await p
      .locator("[data-onboarding]")
      .getByRole("button", { name: /^Pular/ })
      .first()
      .click();
    await p.waitForTimeout(500);
  }

  const doTema = construcoesDoTema({ ...(casa ? { casa } : {}) }, tema);
  const faixa = p.locator(`[data-faixa-do-mundo="${DESKTOP ? "lateral" : "compacta"}"]`);
  const construcoes = faixa.locator("[data-construcao]");

  /* ─── Peças das outras fases, para o lote andar ───────────────────────── */
  const dispensas = [tema.selo?.pular, tema.pausa?.recusar, tema.bichinhos?.nomes?.depois].filter((r): r is string =>
    Boolean(r),
  );
  async function dispensarOutras(): Promise<boolean> {
    if (await p.locator("[data-charada]").count()) return false;
    for (const rotulo of dispensas) {
      const botao = p.getByRole("button", { name: rotulo, exact: true });
      if (await botao.count()) {
        await botao.first().click();
        await p.waitForTimeout(300);
        return true;
      }
    }
    return false;
  }
  let reacoesConferidas = 0;
  async function pendentes() {
    let quieto = 0;
    for (let k = 0; k < 400 && quieto < 7; k += 1) {
      await p.waitForTimeout(220);
      const reacao = p.locator("[data-reacao] > div").first();
      if (await reacao.count()) {
        // No desktop a reação pousa ACIMA do mundo: a construção que nasce ali nunca fica coberta.
        if (DESKTOP && reacoesConferidas < 6) {
          const [r, f] = await Promise.all([reacao.boundingBox(), faixa.boundingBox()]);
          if (r && f) {
            reacoesConferidas += 1;
            if (r.y + r.height > f.y + 1 && r.y < f.y + f.height) {
              throw new Error(`falhou: a reação cobre a faixa do mundo (${JSON.stringify(r)} x ${JSON.stringify(f)})`);
            }
          }
        }
        quieto = 0;
        continue;
      }
      if (await dispensarOutras()) {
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

  /* ─── 2. A faixa viva ─────────────────────────────────────────────────── */
  await pendentes();
  await faixa.waitFor();
  const naTela = async (el: Locator) => {
    const r = await el.boundingBox();
    return Boolean(r && r.y >= 0 && r.y + r.height <= altura + 1 && r.x >= 0 && r.x + r.width <= largura + 1);
  };
  conferir(await naTela(faixa), "a faixa do mundo está inteira à vista ao abrir a carta");
  const caixa = await faixa.boundingBox();
  log(`faixa do mundo: ${Math.round(caixa?.width ?? 0)} x ${Math.round(caixa?.height ?? 0)} px`);
  await semEstouro("primeira carta");
  const resumo = limpo(await faixa.locator("p.sr-only").first().textContent());
  conferir(/\d+ de \d+ constru/.test(resumo), `resumo para leitor de tela: "${resumo}"`);
  await foto("faixa-no-comeco", 600);

  /** Abre a janela grande, mostra o cartão do primeiro morador com barras e devolve os valores. */
  const comBarras = mundo.necessidades ? mundo.moradores.find((x) => x.necessidades && !x.quando) : undefined;
  const abrirJanela = async () => {
    // Com o jogo da vila, a faixa tem mais botões de janela (caderno, pistas): o do mundo é o primeiro.
    await faixa.locator('button[aria-haspopup="dialog"]').first().click();
    const janela = p.locator("[data-janela-do-mundo]");
    await janela.waitFor();
    // Tema com `modelos`: a janela abre em 3D; este roteiro confere a vista 2D (a 3D é do temporada-cinema-shots.ts).
    const vista3d = janela.locator('[data-vista-do-mundo="3d"]');
    if (await vista3d.count()) await vista3d.click();
    return janela;
  };
  /** Toque de mouse no morador (ele anda: o clique vai direto no botão dele, não num ponto da tela). */
  const tocar = (morador: Locator) =>
    morador.evaluate((el) => el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 })));
  const lerBarras = async (raiz: Locator) => {
    const valores = await raiz
      .locator('[data-cartao-do-morador] [role="meter"]')
      .evaluateAll((els) => els.map((el) => Number(el.getAttribute("aria-valuenow"))));
    return { fome: valores[0] ?? -1, carinho: valores[1] ?? -1 };
  };

  const nascimentos: string[] = [];
  for (let i = 1; i <= TOTAL; i += 1) {
    const veredito = i <= 3 || (i > 4 && i % 3) ? "enviaria" : "nao_enviaria";
    await p.locator(`[data-veredito="${veredito}"]`).first().click();
    await pendentes();
    if (i === 4) {
      await p.keyboard.press("e");
      const editor = p.locator('[aria-label="Eu escreveria assim"]');
      await editor.waitFor({ timeout: 10_000 });
      await editor.locator("textarea").last().fill("Uma versão mais curta, com uma ideia só e um pedido só.");
      await editor.getByRole("button", { name: /Salvar minha versão/ }).click();
      await pendentes();
    }
    const antes = await construcoes.count();
    const t0 = Date.now();
    await proxima();
    if (i === 1) {
      // A construção nasce JUNTO da ação: aparece na faixa logo depois do clique, com a animação.
      const nova = faixa.locator("[data-nasceu]").first();
      await nova.waitFor({ timeout: 3000 });
      const demora = Date.now() - t0;
      conferir(demora < 1500, `a construção nasceu ${demora} ms depois do Próxima`);
      const anima = await nova
        .locator(":scope > span")
        .nth(1)
        .evaluate((el) => getComputedStyle(el).animationName);
      conferir(anima !== "none", `a construção nova tem animação de nascimento (${anima})`);
      await foto("construcao-nascendo", 250);
    }
    await pendentes();
    if (i < TOTAL) {
      const depois = await construcoes.count();
      if (depois > antes) nascimentos.push(`carta ${i}: +${depois - antes}`);
      if (i === 1 || i === 8) await semEstouro(`carta ${i}`);
    }

    if (i === 5) {
      await foto("faixa-no-meio", 400);
      /* ─── 3. Carinho, comida e a janela grande ─────────────────────── */
      if (DESKTOP && comBarras) {
        await tocar(faixa.locator(`[data-morador="${comBarras.id}"] button`));
        await faixa.locator("[data-cartao-do-morador]").waitFor();
        await foto("faixa-cartao-do-morador", 400);
        await faixa.locator("[data-cartao-do-morador] button").first().click();
      }
      let janela = await abrirJanela();
      await foto("janela-grande", 700);
      const listados = await janela.locator("[data-lista-do-mundo] li").count();
      const naFaixa = await janela.locator("[data-construcao]").count();
      conferir(listados === naFaixa && listados > 0, `janela: a lista tem as ${listados} construções prontas`);
      const texto = limpo(await janela.textContent());
      const prontas = new Set(
        await janela
          .locator("[data-construcao]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-construcao"))),
      );
      const faltam = doTema.filter((c) => !prontas.has(c.id));
      conferir(
        faltam.every((c) => !texto.includes(c.nome)) && new RegExp(`alta(m)? ${faltam.length}\\b`).test(texto),
        `janela: diz que faltam ${faltam.length}, sem dizer o que são (sem spoiler)`,
      );
      const rolo = janela.locator('[role="region"]');
      await rolo.focus();
      const x0 = await rolo.evaluate((el) => el.scrollLeft);
      await p.keyboard.press("Home");
      await p.waitForTimeout(500);
      await p.keyboard.press("ArrowRight");
      await p.keyboard.press("ArrowRight");
      await p.waitForTimeout(700);
      const x1 = await rolo.evaluate((el) => el.scrollLeft);
      const rolavel = await rolo.evaluate((el) => el.scrollWidth > el.clientWidth + 2);
      conferir(!rolavel || x1 > 0, `janela: as setas andam pelo mundo (de ${Math.round(x0)} para ${Math.round(x1)})`);
      conferir(
        (await p.locator('[data-veredito][aria-pressed="true"]').count()) === 0,
        "janela: as setas não viram veredito na carta por baixo",
      );
      if (comBarras) {
        const morador = janela.locator(`[data-morador="${comBarras.id}"] button`);
        await tocar(morador);
        await janela.locator("[data-cartao-do-morador]").waitFor();
        const b0 = await lerBarras(janela);
        // Pelo teclado: com o morador em foco, Enter faz carinho.
        await morador.focus();
        await p.keyboard.press("Enter");
        await p.waitForTimeout(400);
        const b1 = await lerBarras(janela);
        conferir(
          b1.carinho > b0.carinho || b0.carinho === 100,
          `carinho pelo teclado: a barra foi de ${b0.carinho} para ${b1.carinho}`,
        );
        conferir(
          (await janela.locator(`[data-morador="${comBarras.id}"] svg[class*="coracao"]`).count()) > 0,
          "carinho: o coração sobe",
        );
        await foto("janela-carinho", 300);
        await p.keyboard.press("Escape");
        await janela.waitFor({ state: "detached" });
        // Comida: servir uma porção no cantinho sobe a fome dos moradores ligados.
        const servir = p.locator('button[title^="Servir"]');
        if (await servir.count()) {
          await servir.scrollIntoViewIfNeeded();
          await servir.click();
          await pendentes();
          janela = await abrirJanela();
          await tocar(janela.locator(`[data-morador="${comBarras.id}"] button`));
          await janela.locator("[data-cartao-do-morador]").waitFor();
          const b2 = await lerBarras(janela);
          conferir(b2.fome > b1.fome || b1.fome === 100, `comida: a fome foi de ${b1.fome} para ${b2.fome}`);
          await p.keyboard.press("Escape");
          await janela.waitFor({ state: "detached" });
        }
      } else {
        await p.keyboard.press("Escape");
        await janela.waitFor({ state: "detached" });
      }
      await p.evaluate(() => window.scrollTo(0, 0));

      /* ─── 4. Recarregar não repete animação ────────────────────────── */
      const antesDeRecarregar = await construcoes.count();
      await p.waitForTimeout(1500);
      await p.reload({ waitUntil: "networkidle" });
      await faixa.waitFor();
      await pendentes();
      conferir(
        (await construcoes.count()) === antesDeRecarregar,
        `recarregar mostra o mundo como estava (${antesDeRecarregar})`,
      );
      conferir((await faixa.locator("[data-nasceu]").count()) === 0, "recarregar não repete a animação de construção");

      /* ─── 5. Fluidez: digitar na reescrita com o mundo andando ─────── */
      const medir = async () => {
        await p.keyboard.press("e");
        const editor = p.locator('[aria-label="Eu escreveria assim"]');
        await editor.waitFor({ timeout: 10_000 });
        await editor.locator("textarea").last().focus();
        // Como texto: o tsx embrulha função nomeada com um ajudante que não existe dentro da página.
        await p.evaluate(`(() => {
          window.__quadros = [];
          window.__medindo = true;
          let ultimo = performance.now();
          requestAnimationFrame(function passo(t) {
            window.__quadros.push(t - ultimo);
            ultimo = t;
            if (window.__medindo) requestAnimationFrame(passo);
          });
        })()`);
        await p.keyboard.type(
          "Escrevendo com calma enquanto o mundo anda logo ali ao lado, sem travar nada. ".repeat(2),
          {
            delay: 12,
          },
        );
        const quadros = await p.evaluate(() => {
          const w = window as unknown as { __quadros: number[]; __medindo: boolean };
          w.__medindo = false;
          return w.__quadros.slice(2);
        });
        await p.keyboard.press("Escape");
        await editor.waitFor({ state: "detached" });
        const ordenados = [...quadros].sort((x, y) => x - y);
        return {
          media: quadros.reduce((soma, q) => soma + q, 0) / Math.max(1, quadros.length),
          p95: ordenados[Math.floor(ordenados.length * 0.95)] ?? 0,
          pior: ordenados.at(-1) ?? 0,
          longos: quadros.filter((q) => q > 50).length,
        };
      };
      const andando = await medir();
      // Com movimento reduzido o laço do mundo não roda: é a linha de base da mesma tela.
      await p.emulateMedia({ reducedMotion: "reduce" });
      await p.waitForTimeout(300);
      const parado = await medir();
      const lugar = await faixa
        .locator("[data-morador]")
        .first()
        .evaluate((el) => ({ left: (el as HTMLElement).style.left, transform: (el as HTMLElement).style.transform }));
      conferir(
        lugar.left !== "" && lugar.transform === "",
        `movimento reduzido: os moradores ficam parados no lugar (left ${lugar.left}, sem transform)`,
      );
      await p.emulateMedia({ reducedMotion: null });
      const f = (m: typeof andando) =>
        `média ${m.media.toFixed(1)} ms, p95 ${m.p95.toFixed(1)} ms, pior ${m.pior.toFixed(0)} ms, ${m.longos} acima de 50 ms`;
      log(`digitando com o mundo andando: ${f(andando)}`);
      log(`digitando com o mundo parado:  ${f(parado)}`);
      conferir(
        andando.p95 <= parado.p95 + 12 && andando.media <= parado.media + 6,
        "o mundo andando não derruba a fluidez da digitação",
      );
    }
  }

  /* ─── 6. A tela final: o mundo completo em festa ─────────────────────── */
  const fim = p.locator('section[aria-labelledby="fim-da-temporada"]');
  await fim.waitFor({ timeout: 20_000 });
  await pendentes();
  log(`o mundo cresceu assim: ${nascimentos.join("; ")}`);
  const final = fim.locator("[data-mundo-final]");
  await final.scrollIntoViewIfNeeded();
  const prontasNoFim = await final.locator("[data-construcao]").count();
  // Num tema com construções que dependem do que a pessoa faz (N reescritas, N porções), o roteiro
  // não chega a todas: o que tem de estar na tela final são as de `cartas` e de `fim`, pelo menos.
  const certas = doTema.filter((c) => "cartas" in c.quando || "fim" in c.quando).length;
  conferir(
    prontasNoFim >= certas && prontasNoFim <= doTema.length,
    `tela final: o mundo com tudo o que o lote ergue (${prontasNoFim} de ${doTema.length} construções; ${certas} não dependem de ação extra)`,
  );
  if (mundo.festa)
    conferir((await final.locator("[data-festa-do-mundo]").count()) === 1, "tela final: a frase da festa");
  conferir((await final.locator('[class*="confete"]').count()) > 0, "tela final: confete nas cores da casa");
  conferir(
    !/\{\w*\}/.test(limpo(await fim.textContent())),
    "tela final sem marcador cru (com {construcoes} e {mundo})",
  );
  await semEstouro("tela final");
  await foto("mundo-na-tela-final", 900);
  const topo = async (seletorCss: string) => (await fim.locator(seletorCss).first().boundingBox())?.y ?? null;
  const ordem = {
    mundo: await topo("[data-mundo-final]"),
    diario: await topo("[data-diario-final]"),
    jornal: await topo("[data-convite-do-jornal]"),
  };
  conferir(
    (ordem.diario === null || (ordem.mundo ?? 0) < ordem.diario) &&
      (ordem.jornal === null || (ordem.mundo ?? 0) < ordem.jornal),
    "tela final: o mundo vem antes do diário e do jornal",
  );
  await final.locator('button[aria-haspopup="dialog"]').first().click();
  await p.locator("[data-janela-do-mundo]").waitFor();
  await foto("janela-no-fim", 900);
  await p.keyboard.press("Escape");
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(300);
  n += 1;
  const inteira = path.join(out, `${String(n).padStart(2, "0")}-final-inteira.png`);
  // Página muito alta (celular, com a placa de vídeo): a captura inteira pode não caber; aí vale só a tela.
  const coube = await p
    .screenshot({ path: inteira, fullPage: true })
    .then(() => true)
    .catch(() => false);
  if (!coube) await p.screenshot({ path: inteira });
  log(coube ? "print final-inteira" : "print final-inteira (só a tela: a página inteira não coube na captura)");

  await b.close();
  for (const e of [...new Set(erros)]) console.log(`  console: ${e}`);
  if (erros.length > 0) throw new Error("a tela registrou erro no console (veja acima)");
  console.log(`Prints em ${out}`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
