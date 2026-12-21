/**
 * Prints do ROTEIRO de uma temporada (docs/TEMPORADAS.md) no lote DEMO
 * `calibragem-04`, com o tema que o avaliador tiver. Precisa de um tema local
 * com o bloco `roteiro` (sem ele, não há o que mostrar). Aguenta um tema com
 * TODAS as peças: dispensa o selo, a pausa e o batismo dos bichinhos, fecha o
 * bastão, responde as charadas e abre os paraquedas no caminho.
 *
 * O roteiro avalia o lote inteiro e confere, com erro se falhar:
 * - cada cena aparece uma vez, com o capítulo, sem marcador cru;
 * - a cena de evento entra no lugar da fala da reação (uma coisa só na tela);
 * - no "Próxima" com marco: reação, bastão, cena, charada, cena da charada, paraquedas;
 * - a cena de volta ao recarregar, e só uma vez no dia;
 * - a cena do fim na tela final, antes do paraquedas do fim;
 * - o diário pelo botão (sem spoiler) e na tela final;
 * - os bilhetes do paraquedas saem em ordem.
 *
 * Grava SÓ no store de demo. As imagens vão para `.outbound/qa/` (fora do git).
 * Uso: `pnpm exec tsx scripts/dev/temporada-roteiro-shots.ts <1440|390> <avaliador> [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { gatilhoDe } from "../../src/lib/outbound/temporada";
import { validarTemaLocal } from "../../src/lib/outbound/temporada/local";

const largura = process.argv[2] === "390" ? 390 : 1440;
const altura = largura === 390 ? 844 : 900;
const avaliador = process.argv[3] ?? "marina";
const out = path.join(process.argv[4] ?? path.join(".outbound", "qa", "roteiro", avaliador), String(largura));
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
const limpo = (t: string | null) => (t ?? "").replace(/\s+/g, " ").trim();
/** O texto do tema vira um molde: cada {marcador} casa com qualquer coisa. */
const molde = (t: string) => new RegExp(`^${t.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\w*\}/g, ".*")}$`);

async function main() {
  const vigia = setTimeout(() => {
    console.error("[vigia] o roteiro passou de 9 minutos: algum passo ficou preso (veja o último log)");
    process.exit(2);
  }, 9 * 60_000);
  vigia.unref();

  const tema = (await validarTemaLocal(avaliador)).carregado.tema;
  const roteiro = tema.roteiro;
  if (!roteiro) throw new Error(`o tema de "${avaliador}" precisa do bloco roteiro para este roteiro de prints`);
  const casa = tema.casas?.[0]?.id;
  const cenas = roteiro.cenas.filter((c) => !c.casa || c.casa === casa);
  const porId = new Map(cenas.map((c) => [c.id, c]));
  const charadas = new Map((tema.charadas?.itens ?? []).map((c) => [c.id, c]));
  const marcos = new Set(tema.marcos.map((m) => m.cartas));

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

  const vistas: string[] = [];
  const fotografadas = new Set<string>();
  const bilhetes: string[] = [];
  let n = 0;
  async function foto(pagina: Page, nome: string, espera = 350) {
    await pagina.waitForTimeout(espera);
    n += 1;
    await pagina.screenshot({ path: path.join(out, `${String(n).padStart(2, "0")}-${nome}.png`) });
    log(`print ${nome}`);
  }

  /** A cena que está na tela agora (id), conferida e fotografada na primeira vez. */
  async function cenaNaTela(): Promise<string | null> {
    const cartao = p.locator("[data-reacao] [data-cena]").first();
    if (!(await cartao.count())) return null;
    const id = await cartao.getAttribute("data-cena").catch(() => null);
    if (!id) return null;
    if (!fotografadas.has(id)) {
      fotografadas.add(id);
      const cena = porId.get(id);
      if (!cena) throw new Error(`a cena "${id}" apareceu, mas não é do tema (ou é de outra casa)`);
      const texto = limpo(await cartao.textContent().catch(() => ""));
      conferir(
        !/\{\w*\}/.test(texto),
        `cena "${id}" (${gatilhoDe(cena.quando)}) sem marcador cru: "${texto.slice(0, 90)}"`,
      );
      if (cena.capitulo) conferir(texto.includes(cena.capitulo), `cena "${id}" mostra o capítulo "${cena.capitulo}"`);
      conferir(
        (await p.locator("[data-reacao]").count()) === 1,
        "uma coisa só na tela: a cena não divide a vez com outra reação",
      );
      await foto(p, `cena-${gatilhoDe(cena.quando)}-${id}`, 500);
    }
    if (vistas.at(-1) !== id) {
      conferir(!vistas.includes(id) || "volta" in (porId.get(id)?.quando ?? {}), `a cena "${id}" não repete`);
      vistas.push(id);
    }
    return id;
  }

  /** Dispensa o que não é deste roteiro: o selo, a pausa e o batismo dos bichinhos. */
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

  /** Resolve tudo o que aparecer depois de uma ação e devolve a ORDEM em que apareceu. */
  async function pendentes(): Promise<string[]> {
    const ordem: string[] = [];
    const nota = (x: string) => {
      if (ordem.at(-1) !== x) ordem.push(x);
    };
    let quieto = 0;
    for (let k = 0; k < 400 && quieto < 7; k += 1) {
      await p.waitForTimeout(220);
      if (await p.locator("[data-reacao]").count()) {
        const id = await cenaNaTela();
        nota(id ? `cena:${id}` : "reacao");
        quieto = 0;
        continue;
      }
      if (await dispensarOutras()) {
        quieto = 0;
        continue;
      }
      const bastao = p.locator("[data-bastao]");
      if (await bastao.count()) {
        nota("bastao");
        await bastao.getByRole("button").last().click();
        quieto = 0;
        continue;
      }
      const charada = p.locator("[data-charada]");
      if (await charada.count()) {
        nota("charada");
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
        nota("paraquedas");
        await presente.first().click();
        await p.waitForTimeout(300);
        bilhetes.push(limpo(await p.locator("[data-paraquedas] p").first().textContent()));
        await p.locator("[data-paraquedas] button").first().click();
        await p.waitForTimeout(250);
        quieto = 0;
        continue;
      }
      quieto += 1;
    }
    return ordem;
  }

  const antes = (ordem: string[], a: string, bb: string, msg: string) => {
    const ia = ordem.findIndex((x) => x.startsWith(a));
    const ib = ordem.findIndex((x) => x.startsWith(bb));
    if (ia >= 0 && ib >= 0) conferir(ia < ib, `${msg} (${ordem.join(" > ")})`);
  };

  await p.goto(URL, { waitUntil: "networkidle", timeout: 180_000 });

  // A apresentação: pular o que der, abrir o envelope, escolher a primeira casa, pular o tour.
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
  await pendentes();
  conferir(vistas.length === 0, "nenhuma cena antes da primeira ação (e a de volta não sai com o lote por começar)");

  const voltaId = cenas.find((c) => "volta" in c.quando)?.id;
  const proxima = async () => {
    await p.getByRole("button", { name: /^(Próxima|Concluir)/ }).click();
    const seguir = p.getByRole("button", { name: "Seguir assim" });
    if (await seguir.isVisible({ timeout: 500 }).catch(() => false)) await seguir.click();
  };

  for (let i = 1; i <= TOTAL; i += 1) {
    // Cartas 1 a 3 "enviaria" (para a cena de seguidas); a 4 "não", com reescrita; depois alternado.
    const veredito = i <= 3 || (i > 4 && i % 3) ? "enviaria" : "nao_enviaria";
    await p.locator(`[data-veredito="${veredito}"]`).first().click();
    const noVeredito = await pendentes();
    if (i === 1 && noVeredito.some((x) => x.startsWith("cena:"))) {
      conferir(
        noVeredito.filter((x) => x === "reacao").length === 0,
        `a cena de evento entrou no lugar da fala da reação (${noVeredito.join(" > ")})`,
      );
    }
    if (i === 4) {
      await p.keyboard.press("e");
      const editor = p.locator('[aria-label="Eu escreveria assim"]');
      await editor.waitFor({ timeout: 10_000 });
      await editor.locator("textarea").last().fill("Uma versão mais curta, com uma ideia só e um pedido só.");
      await editor.getByRole("button", { name: /Salvar minha versão/ }).click();
      log(`carta ${i}, reescrita: ${(await pendentes()).join(" > ")}`);
    }
    await proxima();
    const ordem = await pendentes();
    if (ordem.length > 0) log(`carta ${i}, Próxima: ${ordem.join(" > ")}`);
    if (marcos.has(i)) {
      antes(ordem, "reacao", "cena:", "o marco vem antes da cena de cartas");
      antes(ordem, "bastao", "cena:", "o bastão vem antes da cena de cartas");
      antes(ordem, "cena:", "charada", "a cena de cartas vem antes da charada");
      antes(ordem, "charada", "paraquedas", "a charada vem antes do paraquedas");
      const iCharada = ordem.indexOf("charada");
      const depois = iCharada >= 0 ? ordem.slice(iCharada + 1) : [];
      if (depois.some((x) => x.startsWith("cena:"))) {
        antes(depois, "cena:", "paraquedas", "a cena da charada vem antes do paraquedas");
      }
    }

    // No meio do lote: recarregar traz a cena de volta; recarregar de novo, não (uma vez por dia).
    if (i === 4 && voltaId) {
      await p.waitForTimeout(1600);
      await p.reload({ waitUntil: "networkidle" });
      await p.locator(`[data-cena="${voltaId}"]`).waitFor({ timeout: 10_000 });
      const texto = limpo(await p.locator(`[data-cena="${voltaId}"]`).textContent());
      conferir(new RegExp(`\\b${i + 1}\\b`).test(texto), `a cena de volta diz a carta em que ela está: "${texto}"`);
      await pendentes();
      await p.waitForTimeout(1600);
      await p.reload({ waitUntil: "networkidle" });
      await p.waitForTimeout(3200);
      conferir(
        (await p.locator("[data-cena]").count()) === 0,
        "recarregar de novo no mesmo dia não repete a cena de volta",
      );

      // O diário pelo botão do cantinho: só o que ela já viu.
      const botao = p.locator("[data-botao-do-diario]");
      if (await botao.count()) {
        await botao.scrollIntoViewIfNeeded();
        await foto(p, "botao-do-diario", 300);
        await botao.click();
        const diario = p.locator("[data-diario]");
        await diario.waitFor();
        const listadas = await diario
          .locator("[data-cena-do-diario]")
          .evaluateAll((els) => els.map((el) => el.getAttribute("data-cena-do-diario")));
        conferir(
          listadas.length === new Set(vistas).size && listadas.every((id) => id && vistas.includes(id)),
          `o diário lista as ${listadas.length} cenas vistas e nenhuma outra`,
        );
        const texto = limpo(await diario.textContent());
        const naoVistas = cenas.filter((c) => !vistas.includes(c.id));
        conferir(
          naoVistas.every((c) => !texto.includes(c.fala.slice(0, 18))),
          "o diário não mostra cena que ela ainda não viu (sem spoiler)",
        );
        conferir(!/\{\w*\}/.test(texto), "o diário não tem marcador cru");
        const dentro = await p.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')));
        conferir(dentro, "o foco está dentro da janela do diário");
        await foto(p, "diario-na-janela", 500);
        await p.keyboard.press("Escape");
        await diario.waitFor({ state: "detached" });
      }
    }
  }

  // A tela final: a cena do fim, o diário inteiro e o jornal.
  const fim = p.locator('section[aria-labelledby="fim-da-temporada"]');
  await fim.waitFor({ timeout: 20_000 });
  await pendentes();
  const cenaDoFim = cenas.find((c) => "fim" in c.quando);
  if (cenaDoFim) conferir(vistas.includes(cenaDoFim.id), `a cena do fim apareceu na tela final (${cenaDoFim.id})`);
  const semVolta = cenas.filter((c) => !("volta" in c.quando) && !vistas.includes(c.id)).map((c) => c.id);
  log(`cenas vistas: ${vistas.join(", ")}${semVolta.length ? `; não vistas: ${semVolta.join(", ")}` : ""}`);

  const diarioFinal = fim.locator("[data-diario-final]");
  await diarioFinal.scrollIntoViewIfNeeded();
  const noFim = await diarioFinal.locator("[data-cena-do-diario]").count();
  conferir(noFim === new Set(vistas).size, `o diário da tela final tem as ${noFim} cenas vistas`);
  conferir(!/\{\w*\}/.test(limpo(await fim.textContent())), "a tela final (recado, diário) não tem marcador cru");
  await foto(p, "diario-na-tela-final", 500);
  // O botão de recolher (as cutscenes vistas também têm botão ali: o de ver de novo).
  const recolher = diarioFinal.locator("button[aria-expanded]");
  await recolher.click();
  conferir((await diarioFinal.locator("[data-cena-do-diario]").count()) === 0, "o diário da tela final recolhe");
  await recolher.click();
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

  const convite = fim.locator("[data-convite-do-jornal]");
  if (await convite.count()) {
    await convite.getByRole("button").click();
    const jornal = p.locator("[data-jornal]");
    await jornal.waitFor();
    conferir(
      !/\{\w*\}/.test(limpo(await jornal.textContent())),
      "o jornal não tem marcador cru (com {cenas} e charadas)",
    );
    await foto(p, "jornal-com-cenas", 500);
    await p.keyboard.press("Escape");
    await jornal.waitFor({ state: "detached" });
  }

  // Os bilhetes do paraquedas: os da lista saem em ordem; kg, figurinha, abertura e fim não gastam um.
  const pq = tema.paraquedas;
  if (pq) {
    // O texto do presente de kg tem um padrão do motor quando o tema não traz o dele.
    const proprios = [pq.abertura, pq.fim, pq.kg ?? "+{kg} de ração: {resto}"]
      .filter((t): t is string => Boolean(t))
      .map(molde);
    const daLista = bilhetes.filter((t) => !/^Figurinha extra:/.test(t) && !proprios.some((r) => r.test(t)));
    daLista.forEach((texto, k) => {
      conferir(
        molde(pq.bilhetes[k % pq.bilhetes.length] as string).test(texto),
        `bilhete ${k + 1} da lista na ordem do tema: "${texto}"`,
      );
    });
    conferir(!bilhetes.some((t) => /\{\w*\}/.test(t)), `presentes sem marcador cru (${bilhetes.length} abertos)`);
  }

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
