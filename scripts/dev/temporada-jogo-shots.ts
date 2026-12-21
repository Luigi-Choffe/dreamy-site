/**
 * Prints e conferência do JOGO DA VILA (docs/TEMPORADAS.md) no lote DEMO
 * `calibragem-04`, com o tema que o avaliador tiver. Precisa de um tema local
 * com `mundo`, `modelos` e ao menos uma peça do jogo (`caso`, `missoes`,
 * `trofeus` ou `mundo.interacoes`). Aguenta um tema com TODAS as peças.
 *
 * O roteiro avalia o lote inteiro e, a cada carta, entra na vila e joga pela
 * LISTA ao lado (o caminho do teclado, com seletores estáveis): acha as pistas
 * liberadas, aceita e entrega missões, vê toda interação nova, faz carinho,
 * procura os enfeites das missões. No caderno, estica um barbante, marca um
 * suspeito, erra uma acusação e acerta. Confere, com erro se falhar:
 * - mouse em cima de uma coisa do diorama mostra a etiqueta com o verbo; o
 *   clique abre o balão; Esc fecha primeiro a conversa e só depois a janela;
 * - a pista liberada aparece no selo da faixa e some dele quando ela acha;
 * - a acusação errada carimba "inocente" e deixa tentar de novo; a certa fecha
 *   o caso; missões entregues e troféus batem com o tema; a platina sai;
 * - NENHUMA nota muda por causa do jogo (o store é comparado antes e depois de
 *   cada visita à vila, e no fim as notas são exatamente as que o roteiro deu).
 *
 * Grava SÓ no store de demo. As imagens vão para `.outbound/qa/` (fora do git).
 * Uso: `pnpm exec tsx scripts/dev/temporada-jogo-shots.ts 1440 <avaliador> [pasta] [base]`
 */
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, type Locator } from "@playwright/test";
import { temJogo } from "../../src/lib/outbound/temporada";
import { validarTemaLocal } from "../../src/lib/outbound/temporada/local";

const largura = 1440;
const altura = 900;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(process.argv[4] ?? path.join(".outbound", "qa", "jogo", avaliador), String(largura));
const base = process.argv[5] ?? "http://localhost:3000";
const LOTE = "calibragem-04";
const URL = `${base}/interno/outbound/calibrar?demo=1&lote=${LOTE}&avaliador=${avaliador}`;
const TOTAL = 16;

const inicio = Date.now();
function log(msg: string) {
  console.log(`[${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}s] ${msg}`);
}
function conferir(ok: boolean, msg: string) {
  if (!ok) throw new Error(`falhou: ${msg}`);
  log(`ok: ${msg}`);
}

async function main() {
  const vigia = setTimeout(() => {
    console.error("[vigia] o roteiro passou de 16 minutos: algum passo ficou preso (veja o último log)");
    process.exit(2);
  }, 16 * 60_000);
  vigia.unref();

  const validado = await validarTemaLocal(avaliador);
  const tema = validado.carregado.tema;
  if (!validado.ok || !tema.mundo || !tema.modelos || !temJogo(tema)) {
    throw new Error(`o tema de "${avaliador}" precisa de mundo, modelos e de alguma peça do jogo para este roteiro`);
  }
  const charadas = new Map((tema.charadas?.itens ?? []).map((c) => [c.id, c]));
  const caso = tema.caso;
  await mkdir(out, { recursive: true });

  // No Mac, o WebGL usa a placa de vídeo (é como ela vai jogar).
  const b = await chromium.launch({
    args: process.platform === "darwin" ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] : [],
  });
  const ctx = await b.newContext({ viewport: { width: largura, height: altura }, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  // As cutscenes têm roteiro próprio (temporada-cinema-shots.ts): aqui são puladas ao entrar.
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
  async function foto(nome: string, espera = 0) {
    if (espera) await p.waitForTimeout(espera);
    n += 1;
    await p.screenshot({ path: path.join(out, `${String(n).padStart(2, "0")}-${nome}.png`) });
    log(`print ${nome}`);
  }
  /** As notas dela no store de demo, por carta: o jogo nunca pode mexer nisto. */
  const notas = async (): Promise<string> => {
    const raw = await readFile(path.join(".outbound-demo", "letters.json"), "utf8").catch(() => "[]");
    const cartas = JSON.parse(raw) as Array<{ id: string; lote?: string; avaliacoes?: Record<string, unknown> }>;
    // Só as cartas DESTE lote: o demo pode trazer notas do mesmo avaliador em outros lotes.
    const dela = cartas
      .filter((c) => c.lote === LOTE)
      .flatMap((c) => (c.avaliacoes?.[avaliador] ? [[c.id, c.avaliacoes[avaliador]]] : []));
    return JSON.stringify(dela);
  };
  const jogoGravado = async () => {
    const raw = await readFile(path.join(".outbound-demo", "temporadas.json"), "utf8").catch(() => "[]");
    const docs = JSON.parse(raw) as Array<{
      id: string;
      estado?: {
        jogo?: {
          caso?: { pistas?: Record<string, string>; resolvido?: string; acusacoes?: string[] };
          missoes?: Record<string, { entregue?: string }>;
          trofeus?: Record<string, string>;
          platina?: string;
          vila?: { vistas?: Record<string, string[]> };
        };
      };
    }>;
    return docs.find((d) => d.id === avaliador)?.estado?.jogo;
  };

  /* ─── Peças das outras fases, para o lote andar ───────────────────────── */
  const dispensas = [tema.selo?.pular, tema.pausa?.recusar, tema.bichinhos?.nomes?.depois].filter((r): r is string =>
    Boolean(r),
  );
  async function pendentes() {
    let quieto = 0;
    for (let k = 0; k < 500 && quieto < 7; k += 1) {
      await p.waitForTimeout(220);
      if ((await p.locator("[data-cinema]").count()) || (await p.locator("[data-reacao] > div").count())) {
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

  /* ─── A vila ──────────────────────────────────────────────────────────── */
  const janela = p.locator("[data-janela-da-vila]");
  const lista = janela.locator("[data-lista-da-vila]");
  const faixa = p.locator('[data-faixa-do-mundo="lateral"], [data-mundo-final]').first();
  async function entrar() {
    await faixa.locator('button[aria-haspopup="dialog"]').first().click();
    await janela.waitFor();
    await janela.locator('[data-diorama-3d="pronto"]').waitFor({ timeout: 20_000 });
    await p.waitForTimeout(500);
  }
  async function sair() {
    for (let k = 0; k < 4 && (await janela.count()); k += 1) {
      await p.keyboard.press("Escape");
      await p.waitForTimeout(300);
    }
    await janela.waitFor({ state: "detached" });
  }
  /** Vai até o fim da conversa aberta (aceitando a missão, se for um pedido) e anota a pista que aparecer. */
  async function ateOFim() {
    for (let k = 0; k < 14; k += 1) {
      await p.waitForTimeout(160);
      const anotar = janela.locator("[data-anotar-pista]");
      if (await anotar.count()) {
        await anotar.click();
        await p.waitForTimeout(700);
        continue;
      }
      const aceitar = janela.locator("[data-aceitar-missao]");
      if (await aceitar.count()) {
        await aceitar.click();
        continue;
      }
      const seguir = janela.locator("[data-balao-seguir]");
      if (await seguir.count()) {
        await seguir.click().catch(async (err: Error) => {
          const alvo = await janela
            .locator("[data-balao]")
            .getAttribute("data-balao")
            .catch(() => "?");
          throw new Error(`falhou: não deu para seguir a conversa com "${alvo}": ${err.message.split("\n")[0]}`);
        });
        continue;
      }
      if (!(await janela.locator("[data-balao]").count())) return;
    }
    throw new Error("falhou: a conversa não chegou ao fim em 14 passos");
  }
  /** Joga tudo o que dá para jogar agora, pela lista. Devolve quantas coisas fez. */
  async function jogar(): Promise<number> {
    let feitas = 0;
    const ordem = [
      '[data-tipo="pista"]',
      '[data-tipo="missao"][data-fase="cumprida"]',
      '[data-tipo="missao"][data-fase="disponivel"]',
      '[data-tipo="fala"]:not([data-vista])',
    ];
    for (let volta = 0; volta < 60; volta += 1) {
      let botao: Locator | undefined;
      for (const seletor of ordem) {
        const achado = lista.locator(seletor).first();
        if (await achado.count()) {
          botao = achado;
          break;
        }
      }
      if (!botao) break;
      await botao.click();
      await ateOFim();
      feitas += 1;
    }
    // Missões em andamento: carinho, ração e enfeites diferentes se fazem aqui mesmo.
    await janela
      .locator('[data-aba="missoes"]')
      .click()
      .catch(() => undefined);
    const emAndamento = await janela
      .locator('[data-missao][data-fase="aceita"]')
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-missao") ?? ""));
    await janela
      .locator('[data-aba="vila"]')
      .click()
      .catch(() => undefined);
    if (emAndamento.length > 0) await janela.locator('[data-diorama-3d="pronto"]').waitFor({ timeout: 20_000 });
    for (const id of emAndamento) {
      const objetivo = tema.missoes?.itens.find((m) => m.id === id)?.objetivo;
      if (!objetivo) continue;
      if ("carinho" in objetivo || "racao" in objetivo) {
        const botaoDeAfeto = lista.locator(`[data-tipo="${"carinho" in objetivo ? "carinho" : "racao"}"]`).first();
        const vezes = "carinho" in objetivo ? objetivo.carinho : objetivo.racao;
        for (let k = 0; k < vezes && (await botaoDeAfeto.count()); k += 1) {
          await botaoDeAfeto.click();
          await ateOFim();
          feitas += 1;
        }
      }
      if ("enfeites" in objetivo) {
        // Cada clique no nome do enfeite vai para o próximo deles.
        const nome = lista.locator(`[data-vila-abrir="enfeite:${objetivo.enfeites}"]`);
        for (let k = 0; k < objetivo.quantos + 1 && (await nome.count()); k += 1) {
          await nome.click();
          await ateOFim();
          feitas += 1;
        }
      }
    }
    if (feitas > 0 && emAndamento.length > 0) feitas += await entregarProntas();
    return feitas;
  }
  async function entregarProntas(): Promise<number> {
    let entregues = 0;
    for (let k = 0; k < 12; k += 1) {
      const pronta = lista.locator('[data-tipo="missao"][data-fase="cumprida"]').first();
      if (!(await pronta.count())) break;
      await pronta.click();
      await ateOFim();
      entregues += 1;
    }
    return entregues;
  }

  /* ─── Abertura ────────────────────────────────────────────────────────── */
  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });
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
  await p.waitForTimeout(1200);
  for (let k = 0; k < 8 && (await p.locator("[data-onboarding]").count()); k += 1) {
    await p
      .locator("[data-onboarding]")
      .getByRole("button", { name: /^Pular/ })
      .first()
      .click()
      .catch(() => undefined);
    await p.waitForTimeout(500);
  }
  await pendentes();

  /* ─── 1. A vila responde ao mouse ─────────────────────────────────────── */
  if (caso) {
    const selo = faixa.locator("[data-selo-do-caso]");
    const esperando = (await selo.count()) ? Number(await selo.getAttribute("data-selo-do-caso")) : 0;
    log(
      `faixa: ${esperando} ${esperando === 1 ? "pista esperando" : "pistas esperando"} na vila antes da primeira carta`,
    );
    conferir(await faixa.locator("[data-botao-do-caderno]").isVisible(), "faixa: o botão do caderno está à vista");
  }
  await entrar();
  conferir((await janela.locator("[data-marcador]").count()) > 0, "vila: há marcadores flutuando sobre as coisas");
  await foto("vila-ao-abrir", 900);
  const diorama = janela.locator("[data-diorama-3d]");
  const caixa = await diorama.boundingBox();
  if (!caixa) throw new Error("diorama sem caixa");
  let etiqueta = "";
  for (let y = 0.3; y < 0.92 && !etiqueta; y += 0.04) {
    for (let x = 0.12; x < 0.9 && !etiqueta; x += 0.03) {
      await p.mouse.move(caixa.x + caixa.width * x, caixa.y + caixa.height * y);
      await p.waitForTimeout(35);
      const el = janela.locator("[data-etiqueta]");
      if (await el.count()) etiqueta = ((await el.textContent()) ?? "").trim();
    }
  }
  conferir(etiqueta.includes("·"), `vila: o mouse em cima mostra a etiqueta com o verbo ("${etiqueta}")`);
  conferir(
    (await diorama.evaluate((el) => getComputedStyle(el).cursor)) === "pointer",
    "vila: o cursor vira mão em cima de uma coisa",
  );
  await foto("mouse-em-cima", 350);
  await p.mouse.down();
  await p.mouse.up();
  await janela.locator("[data-balao]").waitFor();
  conferir(
    await janela.locator("[data-diorama-foco]").isVisible(),
    "vila: o clique abre o balão e a câmera chega perto",
  );
  await foto("clique-no-diorama", 1400);
  await p.keyboard.press("Escape");
  await p.waitForTimeout(300);
  conferir(
    (await janela.locator("[data-balao]").count()) === 0 && (await janela.count()) === 1,
    "vila: Esc fecha primeiro a conversa (a janela fica)",
  );
  // O menu: uma coisa com mais de uma interação.
  const comMenu = lista
    .locator("[data-vila-alvo]")
    .filter({ has: p.locator("[data-interacao] + [data-interacao]") })
    .first();
  if (await comMenu.count()) {
    await comMenu.locator("[data-vila-abrir]").click();
    await janela.locator("[data-balao] [data-interacao]").first().waitFor();
    conferir(
      (await janela.locator("[data-balao] [data-interacao]").count()) >= 2,
      "vila: com mais de uma interação, abre o menu",
    );
    await foto("menu-de-interacoes", 1300);
    await p.keyboard.press("Escape");
    await p.waitForTimeout(300);
  }
  // Quadros por segundo com a vila aberta.
  const quadros = (await p.evaluate(
    `new Promise((ok) => { let n = 0; const t0 = performance.now(); const passo = (t) => { n += 1; if (t - t0 >= 2000) ok(Math.round((n / (t - t0)) * 1000)); else requestAnimationFrame(passo); }; requestAnimationFrame(passo); })`,
  )) as number;
  log(`vila aberta: ${quadros} quadros por segundo`);

  const antesDeJogar = await notas();
  const primeira = await jogar();
  conferir(primeira > 0, `vila: jogou ${primeira} coisas pela lista antes da primeira carta`);
  await foto("vila-depois-de-jogar", 600);
  // A vista 2D continua existindo, e a lista joga nela também.
  await janela.locator("[data-vista-do-mundo]").click();
  conferir((await janela.locator("[data-diorama-3d]").count()) === 0, "vila: a vista 2D continua existindo");
  const jaVista = lista.locator('[data-tipo="fala"][data-vista]').first();
  if (await jaVista.count()) {
    await jaVista.click();
    await janela.locator("[data-balao]").waitFor();
    await foto("vista-2d-com-conversa", 300);
    await ateOFim();
  }
  await janela.locator("[data-vista-do-mundo]").click();
  await janela.locator('[data-diorama-3d="pronto"]').waitFor({ timeout: 20_000 });

  if (caso) {
    await janela.locator('[data-aba="caderno"]').click();
    const caderno = janela.locator("[data-caderno]");
    await caderno.waitFor();
    conferir(
      (await caderno.locator("[data-suspeito]").count()) === caso.suspeitos.length,
      `caderno: os ${caso.suspeitos.length} suspeitos estão no quadro`,
    );
    await foto("caderno-no-comeco", 1600);
    const pista = caderno.locator("[data-pista]").first();
    if (await pista.count()) {
      await pista.click();
      await caderno.locator("[data-ligar]").first().click();
      await p.waitForTimeout(700);
      conferir((await caderno.locator("svg path").count()) > 0, "caderno: o barbante liga a pista ao suspeito");
    }
    await caderno.locator('[data-suspeito] [data-marcar="suspeito"]').first().click();
    conferir(
      (await caderno.locator('[data-suspeito][data-marca="suspeito"]').count()) === 1,
      "caderno: marcar um suspeito bate o carimbo",
    );
    await foto("caderno-com-barbante-e-carimbo", 500);
    conferir((await caderno.locator("[data-acusar]").count()) === 0, "caderno: a acusação não aparece antes da hora");
  }
  if (tema.missoes) {
    await janela.locator('[data-aba="missoes"]').click();
    await janela.locator("[data-missoes]").waitFor();
    await foto("missoes", 300);
  }
  if (tema.trofeus) {
    await janela.locator('[data-aba="trofeus"]').click();
    await janela.locator("[data-trofeus]").waitFor();
    await foto("trofeus-no-comeco", 300);
  }
  await sair();
  await p.waitForTimeout(1500);
  conferir((await notas()) === antesDeJogar, "nenhuma nota mudou com o jogo (antes da primeira carta)");

  /* ─── 2. O lote: a cada carta, uma visita à vila ──────────────────────── */
  const dadas: string[] = [];
  let acusou = false;
  for (let i = 1; i <= TOTAL; i += 1) {
    // Vereditos alternados de propósito: o jogo tem de andar igual com qualquer nota.
    const veredito = i % 2 === 0 ? "nao_enviaria" : "enviaria";
    dadas.push(veredito);
    await p.locator(`[data-veredito="${veredito}"]`).first().click();
    await pendentes();
    if (i === 3) {
      await p.keyboard.press("e");
      const editor = p.locator('[aria-label="Eu escreveria assim"]');
      await editor.waitFor({ timeout: 10_000 });
      await editor.locator("textarea").last().fill("Uma versão mais curta, com uma ideia só e um pedido só.");
      await editor.getByRole("button", { name: /Salvar minha versão/ }).click();
      await pendentes();
    }
    await proxima();
    await pendentes();
    if (i === 1) {
      const aviso = p.locator("[data-aviso-do-jogo]");
      if (await aviso.count())
        log(`aviso fora da janela depois do Próxima: "${((await aviso.textContent()) ?? "").trim()}"`);
    }
    // No fim do lote a faixa some: a vila abre pela tela final.
    await p.waitForTimeout(1200);
    const antes = await notas();
    const esperandoAntes = caso ? Object.keys((await jogoGravado())?.caso?.pistas ?? {}).length : 0;
    await entrar();
    const feitas = await jogar();
    if (caso && !acusou) {
      await janela.locator('[data-aba="caderno"]').click();
      const caderno = janela.locator("[data-caderno]");
      await caderno.waitFor();
      if (await caderno.locator("[data-acusar]").count()) {
        // Erra uma vez, de propósito.
        const errado = caso.suspeitos.find((s) => s.id !== caso.culpado);
        if (!errado) throw new Error("caso sem suspeito inocente");
        await caderno.locator("[data-acusar]").click();
        await foto("acusacao-escolha", 300);
        await caderno.locator(`[data-acusado="${errado.id}"]`).check();
        await caderno.locator("[data-confirmar-acusacao]").click();
        await caderno.locator("[data-acusacao-errada]").waitFor();
        conferir(
          (await caderno.locator(`[data-suspeito="${errado.id}"][data-marca="inocente"]`).count()) === 1,
          `acusação errada: ${errado.nome} ganha o carimbo de inocente`,
        );
        await foto("acusacao-errada", 500);
        await caderno.locator("[data-acusar]").click();
        await caderno.locator(`[data-acusado="${caso.culpado}"]`).check();
        await caderno.locator("[data-confirmar-acusacao]").click();
        // A cutscene do caso resolvido (se houver) toca por cima e é pulada.
        await caderno.locator("[data-caso-resolvido]").waitFor({ timeout: 20_000 });
        conferir(
          (await caderno.locator(`[data-suspeito="${caso.culpado}"][data-marca="culpado"]`).count()) === 1,
          "acusação certa: o caso fecha e o culpado ganha o carimbo",
        );
        await foto("caso-resolvido", 900);
        acusou = true;
        await janela.locator('[data-aba="vila"]').click();
        await janela.locator('[data-diorama-3d="pronto"]').waitFor({ timeout: 20_000 });
        await jogar();
      }
    }
    if (i === 2 || i === TOTAL) await foto(`vila-na-carta-${i}`, 500);
    await sair();
    await p.waitForTimeout(1300);
    conferir((await notas()) === antes, `carta ${i}: nenhuma nota mudou com a visita à vila (${feitas} coisas feitas)`);
    if (caso) {
      const achadas = Object.keys((await jogoGravado())?.caso?.pistas ?? {}).length;
      if (achadas > esperandoAntes)
        log(`carta ${i}: ${achadas - esperandoAntes} pista(s) nova(s) no caderno (${achadas} ao todo)`);
    }
  }

  /* ─── 3. O fim: caso, missões, troféus e platina ──────────────────────── */
  const gravado = await jogoGravado();
  if (caso) {
    conferir(Boolean(gravado?.caso?.resolvido), "o caso está resolvido no documento da temporada");
    conferir((gravado?.caso?.acusacoes ?? []).length === 1, "ficou gravada uma acusação errada (duas tentativas)");
  }
  const entregues = Object.values(gravado?.missoes ?? {}).filter((m) => m.entregue).length;
  log(`missões entregues: ${entregues} de ${tema.missoes?.itens.length ?? 0}`);
  const ganhos = Object.keys(gravado?.trofeus ?? {}).length;
  log(`troféus: ${ganhos} de ${tema.trofeus?.itens.length ?? 0}; platina ${gravado?.platina ? "sim" : "não"}`);
  await entrar();
  if (tema.trofeus) {
    await janela.locator('[data-aba="trofeus"]').click();
    await janela.locator("[data-trofeus]").waitFor();
    const porcento = Number(await janela.locator("[data-platina-porcento]").getAttribute("data-platina-porcento"));
    conferir(
      porcento === Math.round((ganhos / tema.trofeus.itens.length) * 100),
      `troféus: a barra mostra ${porcento}% (${ganhos} de ${tema.trofeus.itens.length})`,
    );
    if (gravado?.platina)
      conferir(await janela.locator("[data-platina]").isVisible(), "troféus: a platina está na tela");
    await foto("trofeus-no-fim", 500);
  }
  if (tema.missoes) {
    await janela.locator('[data-aba="missoes"]').click();
    await foto("missoes-no-fim", 300);
  }
  if (caso) {
    await janela.locator('[data-aba="caderno"]').click();
    await foto("caderno-no-fim", 1500);
  }
  await sair();

  // As notas são exatamente as que o roteiro deu (o jogo não trocou nenhuma).
  const finais = JSON.parse(await notas()) as Array<[string, { veredito?: string }]>;
  conferir(finais.length === TOTAL, `as ${TOTAL} cartas têm nota`);
  const contagem = (lista: string[], v: string) => lista.filter((x) => x === v).length;
  const gravadas = finais.map(([, a]) => a.veredito ?? "");
  conferir(
    contagem(gravadas, "enviaria") === contagem(dadas, "enviaria") &&
      contagem(gravadas, "nao_enviaria") === contagem(dadas, "nao_enviaria"),
    `as notas gravadas são as que o roteiro deu (${contagem(gravadas, "enviaria")} enviaria, ${contagem(gravadas, "nao_enviaria")} não enviaria)`,
  );

  await b.close();
  for (const e of [...new Set(erros)]) console.log(`  console: ${e}`);
  if (erros.length > 0) throw new Error("a tela registrou erro no console (veja acima)");
  console.log(`Prints em ${out}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
