/**
 * Roteiro de ponta a ponta da TELA DE AVALIAÇÃO (Calibrador, carta única), no modo demo: faz o que a
 * avaliadora faz (veredito, motivos, assunto, ideia, comentário, reescrita do t1 e de um toque, Próxima)
 * e, de propósito, o que costuma perder dado: três "Desfazer" seguidos, "Pular" depois de desfazer,
 * recarregar com reescrita não salva e com reescrita salva sem veredito, trocar de lote e voltar, e
 * fechar a aba com comentário recém-digitado. Depois de CADA passo compara o store do demo com o esperado:
 * nenhum veredito, motivo, comentário ou reescrita pode sumir ou trocar de carta.
 *
 * As janelas da temporada (charada, cutscene, selo, vila) têm de ESPERAR a avaliadora: o roteiro clica
 * como gente (o Playwright recusa clicar num botão coberto), e só fecha uma janela quando ela aparece
 * ENTRE dois passos. Janela que cobre um botão de avaliação no meio de um passo derruba o roteiro.
 *
 * Grava só no store do demo, num avaliador de teste, e limpa no fim (use `--manter` para olhar depois).
 * Uso: `pnpm exec tsx scripts/dev/calibrador-ponta-a-ponta.ts [avaliador=roteiro] [base=http://127.0.0.1:3000] [--manter]`
 */
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const avaliador = args[0] ?? "roteiro";
const base = args[1] ?? "http://127.0.0.1:3000";
const manter = process.argv.includes("--manter");
const LOTE = "calibragem-04";
const DEMO = path.join(process.cwd(), ".outbound-demo");
const url = (lote = LOTE) => `${base}/interno/outbound/calibrar?demo=1&lote=${lote}&avaliador=${avaliador}`;

if (["luigi", "alicia"].includes(avaliador)) {
  console.error("Este roteiro apaga as notas do avaliador no fim: use um avaliador de teste, nunca um de verdade.");
  process.exit(2);
}

/* ─── Store do demo ───────────────────────────────────────────────────────── */

interface NotaNoStore {
  veredito?: string;
  motivos: string[];
  comentario: string;
  versao: string;
  toques: string;
  assunto?: unknown;
  ideia?: unknown;
}

/** Uma carta como está no arquivo do demo: só os campos que o roteiro lê. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- JSON do store do demo, lido como está
type CartaDoArquivo = Record<string, any>;

function lerNotas(): Map<string, NotaNoStore> {
  const letters = JSON.parse(readFileSync(path.join(DEMO, "letters.json"), "utf8")) as CartaDoArquivo[];
  const out = new Map<string, NotaNoStore>();
  for (const l of letters) {
    if (l.lote !== LOTE) continue;
    const nota = l.avaliacoes?.[avaliador];
    const escolha = l.escolhasRapidas?.[avaliador];
    if (!nota && !escolha) continue;
    out.set(l.id, {
      veredito: nota?.veredito,
      motivos: nota?.motivos ?? [],
      comentario: nota?.comentario ?? "",
      versao: nota?.versaoLuigi?.corpo ?? "",
      toques: JSON.stringify(nota?.versoesDosToques ?? {}),
      assunto: escolha?.assunto,
      ideia: escolha?.ideia,
    });
  }
  return out;
}

/** Tira do store do demo tudo o que este avaliador de teste gravou (notas, escolhas e a temporada dele). */
function limpar(): void {
  const arquivo = path.join(DEMO, "letters.json");
  const letters = JSON.parse(readFileSync(arquivo, "utf8")) as CartaDoArquivo[];
  let mexeu = false;
  for (const l of letters) {
    for (const campo of ["avaliacoes", "escolhasRapidas", "escolhasPar", "notasDesfeitas"]) {
      if (l[campo]?.[avaliador] === undefined) continue;
      delete l[campo][avaliador];
      if (Object.keys(l[campo]).length === 0) delete l[campo];
      mexeu = true;
    }
  }
  if (mexeu) writeFileSync(arquivo, JSON.stringify(letters, null, 2) + "\n", "utf8");
  const temporadas = path.join(DEMO, "temporadas.json");
  if (existsSync(temporadas)) {
    const docs = (JSON.parse(readFileSync(temporadas, "utf8")) as Array<{ id: string }>).filter(
      (d) => !d.id.includes(avaliador),
    );
    if (docs.length === 0) unlinkSync(temporadas);
    else writeFileSync(temporadas, JSON.stringify(docs, null, 2) + "\n", "utf8");
  }
}

/* ─── O que o roteiro espera ──────────────────────────────────────────────── */

interface Esperado {
  n: number;
  veredito: string;
  motivos: number;
  comentario?: string;
  versao?: string;
  toque?: string;
}
const esperado = new Map<string, Esperado>();
const falhas: string[] = [];
let passos = 0;
const marca = (n: number, oQue: string) => `[[carta ${n}: ${oQue}]]`;

function comparar(passo: string): string[] {
  const store = lerNotas();
  const erros: string[] = [];
  for (const [id, e] of esperado) {
    const s = store.get(id);
    const onde = `carta ${e.n} (...${id.slice(-6)})`;
    if (!s?.veredito) erros.push(`${onde}: a nota sumiu do store`);
    else {
      if (s.veredito !== e.veredito) erros.push(`${onde}: veredito ${s.veredito}, esperado ${e.veredito}`);
      if (s.motivos.length !== e.motivos) erros.push(`${onde}: ${s.motivos.length} motivos, esperado ${e.motivos}`);
      if ((e.comentario ?? "") !== s.comentario) erros.push(`${onde}: comentário "${s.comentario}"`);
      if (e.versao ? !s.versao.includes(e.versao) : s.versao !== "") erros.push(`${onde}: reescrita do t1 diferente`);
      if (e.toque ? !s.toques.includes(e.toque) : s.toques !== "{}")
        erros.push(`${onde}: reescrita de toque diferente`);
    }
  }
  // Texto de uma carta nunca pode aparecer na nota de outra.
  for (const [id, s] of store) {
    for (const m of `${s.comentario}\n${s.versao}\n${s.toques}`.matchAll(/\[\[carta (\d+):/g)) {
      const dono = [...esperado].find(([, e]) => e.n === Number(m[1]))?.[0];
      if (dono && dono !== id) erros.push(`texto da carta ${m[1]} apareceu na carta ...${id.slice(-6)}`);
    }
  }
  return erros.map((e) => `${passo}: ${e}`);
}

/** Espera a gravação em segundo plano chegar ao store e confere tudo. */
async function conferir(p: Page, passo: string): Promise<void> {
  passos += 1;
  let erros: string[] = [];
  for (let k = 0; k < 24; k += 1) {
    erros = comparar(passo);
    if (erros.length === 0) break;
    await p.waitForTimeout(500);
  }
  console.log(`${erros.length === 0 ? "ok" : "FALHOU"}: ${passo}`);
  for (const e of erros) console.log(`    ${e}`);
  falhas.push(...erros);
  // A espera da gravação é tempo parado: uma janela da temporada pode ter aberto (é o momento certo dela).
  if (!p.isClosed()) {
    falhas.push(...(await roubos(p)).map((r) => `${passo}: ${r}`));
    await fecharJanelas(p);
  }
}

/* ─── A tela ──────────────────────────────────────────────────────────────── */

let pagina: Page | null = null;
let janelasFechadas = 0;
const janelasVistas: string[] = [];
/** As janelas da temporada abrem um instante DEPOIS de a carta trocar: o roteiro espera esse instante. */
const ASSENTAR_MS = 1600;

/** Entre dois passos: fecha o que a temporada abriu (ela pode abrir; não pode cobrir no meio de um passo). */
async function fecharJanelas(p: Page): Promise<void> {
  for (let k = 0; k < 12; k += 1) {
    const pular = p.getByRole("button", {
      name: /^(Pular|Pular apresentação|Fechar|Agora não|Depois|Continuar|Deixar sem runa|Pronto)/,
    });
    const janela = p.locator('[role="dialog"]:visible, [data-cinema]:visible, [data-onboarding]:visible').first();
    if (!(await janela.isVisible().catch(() => false))) break;
    janelasFechadas += 1;
    const titulo = (
      await janela
        .locator("h1, h2, h3")
        .first()
        .innerText({ timeout: 1000 })
        .catch(() => "")
    ).trim();
    janelasVistas.push(
      titulo.slice(0, 40) || (await janela.getAttribute("data-cinema").then((c) => (c ? `cutscene ${c}` : "janela"))),
    );
    const botao = janela
      .locator("button")
      .filter({ hasText: /Pular|Fechar|Agora não|Depois|Continuar|Começar|Entendi|Deixar sem runa|Pronto/ });
    if ((await botao.count()) > 0)
      await botao
        .first()
        .click({ timeout: 3000 })
        .catch(() => undefined);
    else if ((await pular.count()) > 0)
      await pular
        .first()
        .click({ timeout: 3000 })
        .catch(() => undefined);
    else await p.keyboard.press("Escape");
    // A peça seguinte da fila só abre com a mão parada (900 ms): espera esse tempo antes de olhar de novo.
    await p.waitForTimeout(1300);
  }
  // A janela que está saindo (animação de fechar) ainda cobre a tela por um instante.
  await p
    .locator("[data-cinema]")
    .first()
    .waitFor({ state: "detached", timeout: 8000 })
    .catch(() => undefined);
}

/**
 * O começo da sessão, como a avaliadora faz uma vez: aceita a carta de abertura da temporada e pula a
 * apresentação. Isto não é janela roubando clique: é a entrada, antes de qualquer carta.
 */
async function entrar(p: Page): Promise<void> {
  const pularTudo = p.getByRole("button", { name: "Pular apresentação" });
  if (await pularTudo.isVisible({ timeout: 2500 }).catch(() => false)) await pularTudo.click();
  const abertura = p.locator('[role="dialog"][aria-labelledby="temporada-titulo"]');
  if (await abertura.isVisible({ timeout: 2500 }).catch(() => false)) {
    await abertura.getByRole("button").first().click();
    await p.waitForTimeout(900);
    // Com tema: o seletor de casa (pula o teste ou escolhe a primeira) antes de aceitar.
    const pularSeletor = abertura.locator("[data-seletor-pular]");
    if ((await pularSeletor.count()) > 0) await pularSeletor.click().catch(() => undefined);
    const casas = abertura.locator("fieldset button");
    if ((await casas.count()) > 0)
      await casas
        .first()
        .click()
        .catch(() => undefined);
    for (let k = 0; k < 4 && (await abertura.isVisible().catch(() => false)); k += 1) {
      await abertura
        .getByRole("button")
        .last()
        .click()
        .catch(() => undefined);
      await p.waitForTimeout(1200);
    }
  }
  for (let k = 0; k < 8 && (await p.locator("[data-onboarding]").count()) > 0; k += 1) {
    await p
      .locator("[data-onboarding]")
      .getByRole("button", { name: /^Pular/ })
      .first()
      .click()
      .catch(() => undefined);
    await p.waitForTimeout(500);
  }
}

async function abrir(p: Page, lote = LOTE): Promise<void> {
  await p.goto(url(lote), { waitUntil: "networkidle", timeout: 180_000 });
  await p.evaluate(() => {
    (window as unknown as { __vigia: { avaliando: boolean } }).__vigia.avaliando = false;
  });
  await entrar(p);
  // Com tema, a cutscene de chegada abre logo depois de entrar: faz parte do começo da sessão.
  await p
    .locator("[data-cinema]")
    .first()
    .waitFor({ state: "visible", timeout: 5000 })
    .catch(() => undefined);
  await fecharJanelas(p);
  // Daqui em diante é avaliação: janela que abrir com a mão em movimento é roubo de clique.
  await p.evaluate(() => {
    (window as unknown as { __vigia: { avaliando: boolean } }).__vigia.avaliando = true;
  });
}

/** As janelas da temporada que abriram com mouse ou teclado em uso há menos de 700 ms (deveriam esperar). */
async function roubos(p: Page): Promise<string[]> {
  const lista = await p.evaluate(
    () => (window as unknown as { __vigia: { roubos: Array<{ desde: number; titulo: string }> } }).__vigia.roubos,
  );
  return lista.map((r) => `janela "${r.titulo}" abriu ${Math.round(r.desde)} ms depois de um movimento ou tecla`);
}

const cartaNaTela = async (p: Page) =>
  (await p.locator("[data-carta-na-tela]").first().getAttribute("data-carta-na-tela")) ?? "";
const veredito = (p: Page, v: "enviaria" | "nao_enviaria") => p.locator(`button[data-veredito="${v}"]`).first();
const comentario = (p: Page) => p.locator('textarea[id$="-comentario"]').first();
/** O botão de avançar: "Próxima", ou "Seguir assim" quando a tela avisou que falta algo opcional. */
const SEGUIR = /^(Próxima|Seguir assim)/;
const botao = (p: Page, nome: RegExp) => p.getByRole("button", { name: nome }).first();

/**
 * "Próxima" como a avaliadora usa: se a tela avisar que falta algo opcional (o assunto, por exemplo), o
 * segundo toque segue assim mesmo. Confere que a carta da tela MUDOU: sem isso o roteiro seguiria
 * avaliando a mesma carta achando que é a seguinte.
 */
async function avancar(p: Page): Promise<void> {
  const antes = await cartaNaTela(p);
  await fecharJanelas(p);
  for (let k = 0; k < 2; k += 1) {
    if (
      !(await botao(p, SEGUIR)
        .isVisible({ timeout: 5000 })
        .catch(() => false))
    ) {
      await p.screenshot({ path: ".outbound/qa/revisao/roteiro-sem-proxima.png" });
      const botoes = await p.getByRole("button").allInnerTexts();
      throw new Error(`Sem o botão "Próxima" na tela. Botões: ${botoes.map((b) => b.trim().slice(0, 24)).join(" | ")}`);
    }
    await botao(p, SEGUIR).click();
    await p.waitForTimeout(700);
    await fecharJanelas(p);
    if ((await cartaNaTela(p)) !== antes) {
      await p.waitForTimeout(ASSENTAR_MS);
      await fecharJanelas(p);
      return;
    }
  }
  throw new Error(`"Próxima" não saiu da carta ...${antes.slice(-6)}`);
}

/** A área de texto do editor de reescrita: a de texto mais longo (a outra é o comentário). */
async function corpoDoEditor(p: Page) {
  const areas = p.locator("textarea");
  let melhor = 0;
  let tamanho = -1;
  for (let i = 0; i < (await areas.count()); i += 1) {
    const n = (await areas.nth(i).inputValue()).length;
    if (n > tamanho) [melhor, tamanho] = [i, n];
  }
  return areas.nth(melhor);
}

async function reescrever(p: Page, texto: string, abrirCom: () => Promise<void>, salvar = true): Promise<void> {
  await fecharJanelas(p);
  await abrirCom();
  await p
    .getByRole("button", { name: /^Salvar/ })
    .first()
    .waitFor();
  const corpo = await corpoDoEditor(p);
  await corpo.fill(`${await corpo.inputValue()}\n\n${texto}`);
  if (salvar) {
    await p
      .getByRole("button", { name: /^Salvar/ })
      .first()
      .click();
    await p.waitForTimeout(900);
    await fecharJanelas(p);
  }
}

const abrirEditorDoT1 = (p: Page) => async () => {
  const novo = p.locator('button[data-tour="reescrever"]');
  if ((await novo.count()) > 0) await novo.first().click();
  else
    await p
      .locator('[data-tour="reescrever"]')
      .getByRole("button", { name: /Editar|Continuar/ })
      .first()
      .click();
};

async function main(): Promise<void> {
  limpar();
  const navegador = await chromium.launch();
  const contexto = await navegador.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await contexto.newPage();
  pagina = p;
  p.setDefaultTimeout(20_000);
  // Vigia de roubo de clique: anota toda janela modal que nasce e há quanto tempo a mão estava parada.
  await p.addInitScript(() => {
    const vigia = {
      ultima: -1e9,
      // O último gesto foi DENTRO de uma janela da temporada (fechar, continuar): a janela seguinte da fila
      // abrir em seguida é continuação do que ela mesma clicou, não roubo.
      naJanela: false,
      avaliando: false,
      roubos: [] as Array<{ desde: number; titulo: string }>,
    };
    (window as unknown as { __vigia: typeof vigia }).__vigia = vigia;
    for (const tipo of ["pointermove", "pointerdown", "keydown", "wheel"]) {
      document.addEventListener(
        tipo,
        (e) => {
          vigia.ultima = performance.now();
          const alvo = e.target instanceof Element ? e.target : null;
          if (tipo !== "pointermove") vigia.naJanela = Boolean(alvo?.closest('[role="dialog"], [data-cinema]'));
        },
        true,
      );
    }
    const SELETOR = '[role="dialog"][aria-modal="true"], [data-cinema]';
    new MutationObserver((mudancas) => {
      for (const m of mudancas) {
        for (const no of m.addedNodes) {
          if (!(no instanceof Element)) continue;
          const janela = no.matches(SELETOR) ? no : no.querySelector(SELETOR);
          const desde = performance.now() - vigia.ultima;
          if (janela && vigia.avaliando && !vigia.naJanela && desde < 700) {
            vigia.roubos.push({ desde, titulo: (janela.textContent ?? "").replace(/\s+/g, " ").slice(0, 40) });
          }
        }
      }
    }).observe(document, { childList: true, subtree: true });
  });
  const errosDePagina: string[] = [];
  p.on("pageerror", (e) => errosDePagina.push(String(e)));

  await abrir(p);
  await veredito(p, "enviaria").waitFor();

  /* 1. Carta 1: enviaria, assunto, ideia e comentário. */
  const c1 = await cartaNaTela(p);
  await veredito(p, "enviaria").click();
  const bloco = p.locator('section[aria-label="Assunto e ideia desta carta"]');
  if ((await bloco.count()) > 0) {
    await bloco.getByRole("group").getByRole("button").first().click();
    if ((await bloco.locator("summary").count()) > 0) {
      await bloco.locator("summary").click();
      await bloco
        .getByRole("button", { name: /Prefiro esta/ })
        .first()
        .click();
    }
  }
  await comentario(p).fill(marca(1, "comentário"));
  esperado.set(c1, { n: 1, veredito: "enviaria", motivos: 0, comentario: marca(1, "comentário") });
  await avancar(p);
  await conferir(p, "carta 1: enviaria, assunto, ideia, comentário e Próxima");
  const escolhas = lerNotas().get(c1);
  if (bloco && (escolhas?.assunto === undefined || escolhas?.ideia === undefined)) {
    falhas.push("carta 1: assunto ou ideia não chegaram ao store");
  }

  /* 2. Carta 2: não enviaria, dois motivos, comentário e reescrita do t1. */
  const c2 = await cartaNaTela(p);
  await veredito(p, "nao_enviaria").click();
  const motivos = p.locator('[role="group"][aria-label^="Motivos"] button[aria-pressed]');
  await motivos.nth(0).click();
  await motivos.nth(1).click();
  await comentario(p).fill(marca(2, "comentário"));
  await reescrever(p, marca(2, "reescrita do t1"), abrirEditorDoT1(p));
  esperado.set(c2, {
    n: 2,
    veredito: "nao_enviaria",
    motivos: 2,
    comentario: marca(2, "comentário"),
    versao: marca(2, "reescrita do t1"),
  });
  await conferir(p, "carta 2: não enviaria, dois motivos, comentário e reescrita do t1");
  await avancar(p);

  /* 3. Carta 3: enviaria, comentário e reescrita de um toque seguinte. */
  const c3 = await cartaNaTela(p);
  await veredito(p, "enviaria").click();
  await comentario(p).fill(marca(3, "comentário"));
  const doToque = p.locator("button[data-foco-toque]").first();
  const temToque = (await doToque.count()) > 0;
  if (temToque) await reescrever(p, marca(3, "reescrita do toque"), async () => doToque.click());
  esperado.set(c3, {
    n: 3,
    veredito: "enviaria",
    motivos: 0,
    comentario: marca(3, "comentário"),
    ...(temToque ? { toque: marca(3, "reescrita do toque") } : {}),
  });
  await conferir(
    p,
    `carta 3: enviaria, comentário${temToque ? " e reescrita de um toque" : " (sem toque para reescrever)"}`,
  );
  await avancar(p);

  /* 4. Carta 4 só com veredito; depois três "Desfazer" seguidos e um "Pular". */
  await veredito(p, "enviaria").click();
  await p.waitForTimeout(600);
  for (let k = 1; k <= 3; k += 1) {
    const desfazer = botao(p, /^Desfazer/);
    if (await desfazer.isEnabled().catch(() => false)) await desfazer.click();
    await p.waitForTimeout(700);
    await fecharJanelas(p);
    await conferir(p, `Desfazer ${k} de 3: as cartas comentadas e reescritas continuam inteiras`);
  }
  const pular = botao(p, /^Pular/);
  if (await pular.isEnabled().catch(() => false)) await pular.click();
  await p.waitForTimeout(ASSENTAR_MS);
  await fecharJanelas(p);
  await conferir(p, "Pular depois de desfazer");

  /* 5. Segue até uma carta ainda sem nota (sem mexer nas que têm). */
  for (let k = 0; k < 12; k += 1) {
    const id = await cartaNaTela(p);
    if (id && !lerNotas().get(id)?.veredito) break;
    const proxima = botao(p, SEGUIR);
    if (!(await proxima.isEnabled().catch(() => false))) break;
    await proxima.click();
    await p.waitForTimeout(ASSENTAR_MS);
    await fecharJanelas(p);
  }
  await conferir(p, "avançar pelas cartas já avaliadas não muda nenhuma nota");

  /* 5b. Mais cartas só com veredito, para cruzar os marcos do lote: é aí que o tema solta bastão, paraquedas,
     charada e cutscene de capítulo. Cada janela tem de esperar a mão parada (o vigia reprova se não). */
  for (let k = 0; k < 6; k += 1) {
    const id = await cartaNaTela(p);
    if (!id || lerNotas().get(id)?.veredito) break;
    await veredito(p, k % 2 === 0 ? "enviaria" : "nao_enviaria").click();
    esperado.set(id, { n: 20 + k, veredito: k % 2 === 0 ? "enviaria" : "nao_enviaria", motivos: 0 });
    await avancar(p);
    falhas.push(...(await roubos(p)).map((r) => `carta extra ${k + 1}: ${r}`));
  }
  await conferir(p, "seis cartas seguidas só com veredito (marcos do lote)");

  /* 6. Recarregar com reescrita NÃO salva: o rascunho continua no navegador e volta ao editor. */
  const c5 = await cartaNaTela(p);
  await reescrever(p, marca(5, "rascunho não salvo"), abrirEditorDoT1(p), false);
  await p.waitForTimeout(1200);
  await abrir(p);
  // A carta pulada volta para a frente da fila ao recarregar: a tela pode abrir em outra carta. O rascunho
  // é da carta em que foi escrito e tem de continuar guardado para ela.
  const guardado = await p.evaluate(
    (id) =>
      Object.keys(localStorage).some((k) => k.endsWith(`:reescrita:${id}`) && (localStorage.getItem(k) ?? "") !== ""),
    c5,
  );
  console.log(
    `${guardado ? "ok" : "FALHOU"}: recarregar com reescrita não salva: o rascunho da carta continua guardado`,
  );
  if (!guardado) falhas.push("o rascunho não salvo da reescrita se perdeu ao recarregar");
  let alvo = await cartaNaTela(p);
  let n = 5;
  if (alvo === c5) {
    await abrirEditorDoT1(p)();
    await p
      .getByRole("button", { name: /^Salvar/ })
      .first()
      .waitFor();
    const voltou = (await (await corpoDoEditor(p)).inputValue()).includes(marca(5, "rascunho não salvo"));
    console.log(`${voltou ? "ok" : "FALHOU"}: o rascunho volta ao editor da mesma carta`);
    if (!voltou) falhas.push("o rascunho guardado não voltou ao editor");
  } else {
    // Outra carta na tela (a pulada): a reescrita salva sem veredito é feita nela.
    n = 6;
    console.log(`(a tela reabriu na carta ...${alvo.slice(-6)}, a que foi pulada; o passo seguinte é nela)`);
    await reescrever(p, marca(n, "salva sem veredito"), abrirEditorDoT1(p), false);
  }
  const textoDaVersao = alvo === c5 ? marca(5, "rascunho não salvo") : marca(n, "salva sem veredito");

  /* 7. Salvar SEM veredito, recarregar, e só então dar o veredito (P2). */
  await p
    .getByRole("button", { name: /^Salvar/ })
    .first()
    .click();
  await p.getByText("Escolha o veredito desta carta para salvar.").first().waitFor();
  await abrir(p);
  if ((await cartaNaTela(p)) !== alvo) falhas.push("recarregar com versão salva sem veredito mudou a carta da tela");
  await p
    .getByText(/Sua versão está pronta|Recuperamos a sua versão/)
    .first()
    .waitFor();
  await veredito(p, "nao_enviaria").click();
  alvo = await cartaNaTela(p);
  esperado.set(alvo, { n, veredito: "nao_enviaria", motivos: 0, versao: textoDaVersao });
  await conferir(p, "reescrita salva sem veredito sobrevive ao recarregar e entra no store com o veredito");

  /* 8. Trocar de lote e voltar. */
  const seletor = p
    .locator("select")
    .filter({ has: p.locator(`option[value="${LOTE}"]`) })
    .first();
  const outros = await seletor.locator("option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  const outro = outros.find((v) => v !== LOTE);
  if (outro) {
    await seletor.selectOption(outro);
    await p.waitForURL((u) => u.searchParams.get("lote") === outro, { timeout: 60_000 });
    await p.waitForTimeout(1500);
    await abrir(p);
    await conferir(p, `trocar para o lote ${outro} e voltar`);
  } else console.log("(só há um lote no demo: troca de lote não testada)");

  /* 9. Fechar a aba com comentário digitado há menos de 1 s. */
  const c9 = await cartaNaTela(p);
  const jaTem = esperado.get(c9);
  let perguntou = false;
  p.on("dialog", (d) => {
    perguntou = d.type() === "beforeunload";
    void d.dismiss();
  });
  if (!lerNotas().get(c9)?.veredito) await veredito(p, "enviaria").click();
  await p.waitForTimeout(1500);
  await comentario(p).pressSequentially(marca(9, "digitado antes de fechar"), { delay: 5 });
  await p.close({ runBeforeUnload: true });
  await new Promise((ok) => setTimeout(ok, 3500));
  console.log(`${perguntou ? "ok" : "FALHOU"}: fechar a aba com comentário recém-digitado: o navegador pergunta antes`);
  if (!perguntou) falhas.push("fechar a aba com comentário recém-digitado não avisou");
  const gravado = lerNotas().get(c9)?.comentario ?? "";
  const ficou = gravado.includes(marca(9, "digitado antes de fechar"));
  console.log(`${ficou ? "ok" : "FALHOU"}: o comentário recém-digitado chegou ao store ("${gravado.slice(-40)}")`);
  if (!ficou) falhas.push("o comentário digitado antes de fechar a aba não chegou ao store");
  if (jaTem) esperado.set(c9, { ...jaTem, comentario: gravado });
  falhas.push(...comparar("depois de fechar a aba"));

  if (errosDePagina.length > 0) falhas.push(`erro de página: ${errosDePagina.slice(0, 2).join(" | ")}`);
  await navegador.close();
  if (!manter) limpar();
  console.log(
    `\n${passos} conferências do store, ${janelasFechadas} janela(s) da temporada fechada(s) entre passos, avaliador "${avaliador}".` +
      (janelasVistas.length > 0 ? `\nJanelas que apareceram: ${janelasVistas.join(" | ")}` : ""),
  );
  if (falhas.length > 0) {
    console.log(`\nFALHAS (${falhas.length}):\n${[...new Set(falhas)].join("\n")}`);
    process.exit(1);
  }
  console.log("Roteiro inteiro passou: nenhuma nota sumiu nem trocou de carta.");
}

main().catch(async (err) => {
  // O que estava na frente quando o roteiro parou: uma janela cobrindo um botão de avaliação é o achado.
  if (pagina && !pagina.isClosed()) {
    await pagina.screenshot({ path: ".outbound/qa/revisao/roteiro-parou.png" }).catch(() => undefined);
    const janela = pagina.locator('[role="dialog"]:visible').first();
    if (await janela.isVisible().catch(() => false)) {
      console.error(
        `JANELA NA FRENTE: ${(await janela.innerText().catch(() => "")).replace(/\s+/g, " ").slice(0, 200)}`,
      );
    }
  }
  console.error(err);
  if (!manter) limpar();
  process.exit(1);
});
