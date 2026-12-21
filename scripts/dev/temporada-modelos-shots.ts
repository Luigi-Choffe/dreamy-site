/**
 * FERRAMENTA DE AUTOR dos modelos 3D e das cutscenes de uma temporada
 * (docs/TEMPORADAS.md). Lê o tema local do avaliador e grava em `.outbound/qa/`
 * (fora do git):
 *
 * - `modelos-dia.png` e `modelos-noite.png`: a FOLHA DE CONTATO, cada modelo de
 *   `modelos` sozinho, enquadrado, com o quadriculado de 1 unidade, o boneco de
 *   1 de altura ao lado e as medidas embaixo (de noite, os `emissivo` acesos);
 * - para cada cutscene de `cinema`, 5 quadros (0, 25, 50, 75 e 100%) com a
 *   moldura da tela (barras, cartão de título, legenda) e uma tira com os cinco.
 *
 * Não precisa do servidor: o motor 3D da tela é empacotado e roda numa página
 * em branco. Não grava nada no store. Aguenta qualquer tema (80 modelos, 16
 * cenas). O Chromium do Playwright desenha WebGL por software: é lento, mas o
 * quadro é o mesmo.
 *
 * Uso: `pnpm exec tsx scripts/dev/temporada-modelos-shots.ts <avaliador> [opções]`
 * (as opções aceitam `--nome valor` e `--nome=valor`)
 *   --so modelos|cenas     só a folha, ou só as cutscenes
 *   --modelo <id>          só este modelo, grande (`modelo-<id>-dia.png` e `-noite.png`)
 *   --gira                 com --modelo: quatro vistas do mesmo modelo (frente, direita, costas, esquerda)
 *   --cena <id>            só esta cutscene (várias, separando por vírgula)
 *   --t 0.42               com --cena: UM quadro exato, na fração pedida (`cena-<id>-t042.png`)
 *   --vila 1,8,20          o DIORAMA da janela grande com as N primeiras construções do tema, de dia e de
 *                          noite (`vila-08-dia.png`...), e os quadros por segundo de cada um
 *   --jogo                 o JOGO da vila no diorama: `jogo-vila.png` (a vila inteira com uma etiqueta em cada
 *                          coisa clicável: nome e quantas interações; em âmbar, quem cai na interação padrão)
 *                          e `jogo-<alvo>.png` (a coisa em foco, com o aro, o balão da primeira fala e o menu
 *                          com todos os verbos). Sem --alvo, as seis coisas com mais interações
 *   --alvo a,b|todos       com --jogo: quais coisas pôr em foco (id da construção, morador, personagem ou
 *                          adereço, ou `enfeite:<modelo>`)
 *   --tela 1280x720        tamanho da tela dos quadros (ex.: 390x844 para o celular)
 *   --ceu dia|tarde|noite  o céu das cenas com `ceu: "agora"` (padrão: dia)
 *   --casa <id>            a casa escolhida (padrão: a da cena, ou a primeira do tema)
 *   --mundo gatilho|tudo   o que já existe em cada cena, construções e moradores (padrão: gatilho,
 *                          o que o `quando` da cena garante, sem quem já foi embora pelo `ate`;
 *                          "tudo" = a vila inteira e todos os moradores)
 *   --quadros 0,25,50,75,100
 *   --gpu                  desenha com a placa de vídeo desta máquina (mais rápido; os quadros por segundo
 *                          passam a valer como medida). Sem ela, o WebGL é por software
 *   --pasta <pasta>        padrão `.outbound/qa/modelos/<avaliador>`
 */
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { chromium } from "@playwright/test";
import {
  INTERACAO_PADRAO,
  ceuDaCena,
  dadosDoPalco,
  nomeDeEnfeite,
  preencherSemSobra,
} from "../../src/lib/outbound/temporada";
import { validarTemaLocal } from "../../src/lib/outbound/temporada/local";
import type { CenaDoCinema, ConstrucaoDoTema, MoradorDoTema, Tema } from "../../src/lib/outbound/temporada/tema";

const args = process.argv.slice(2);
/** `--nome valor` ou `--nome=valor`. */
function opcao(nome: string): string | undefined {
  const junto = args.find((a) => a.startsWith(`--${nome}=`));
  if (junto) return junto.slice(nome.length + 3);
  const i = args.indexOf(`--${nome}`);
  const valor = i >= 0 ? args[i + 1] : undefined;
  return valor && !valor.startsWith("--") ? valor : undefined;
}
const SEM_VALOR = new Set(["gira", "gpu", "jogo"]);
const avaliador = args.find((a, i) => {
  if (a.startsWith("--")) return false;
  const antes = args[i - 1];
  return !antes?.startsWith("--") || antes.includes("=") || SEM_VALOR.has(antes.slice(2));
});

const inicio = Date.now();
const log = (msg: string) => console.log(`[${((Date.now() - inicio) / 1000).toFixed(1).padStart(6)}s] ${msg}`);

/**
 * O `quando` de alguém (construção ou morador) já valia quando a cena toca? A ferramenta não conhece o
 * lote dela: vale o que o gatilho da cena garante. No fim, tudo; a abertura vem antes de qualquer cena;
 * `cartas` compara com as cartas do gatilho; os outros (evento, charada, figurinha) só se forem o mesmo
 * gatilho da cena.
 */
function garantido(quando: Record<string, unknown>, cena: CenaDoCinema): boolean {
  if ("fim" in cena.quando) return true;
  if ("abertura" in quando) return true;
  if ("fim" in quando) return false;
  const cartas = "cartas" in cena.quando ? cena.quando.cartas : 0;
  if ("cartas" in quando) return Number(quando.cartas) <= cartas;
  return JSON.stringify(quando) === JSON.stringify(cena.quando);
}

/** As construções que já existem quando a cena toca ("tudo" = a vila inteira). */
function feitasNaCena(cena: CenaDoCinema, construcoes: ConstrucaoDoTema[], modo: string): Set<string> {
  return new Set(construcoes.filter((c) => modo === "tudo" || garantido(c.quando, cena)).map((c) => c.id));
}

/** Os moradores que estão no mundo quando a cena toca: já chegaram (`quando`) e ainda não foram embora (`ate`). */
function presentesNaCena(cena: CenaDoCinema, moradores: MoradorDoTema[], modo: string): Set<string> | "todos" {
  if (modo === "tudo") return "todos";
  return new Set(
    moradores
      .filter((m) => (!m.quando || garantido(m.quando, cena)) && !(m.ate && garantido(m.ate, cena)))
      .map((m) => m.id),
  );
}

async function empacotar(): Promise<string> {
  const requireLocal = createRequire(path.join(process.cwd(), "node_modules/.pnpm/node_modules/esbuild/package.json"));
  const esbuild = requireLocal("esbuild") as {
    build: (o: Record<string, unknown>) => Promise<{ outputFiles: Array<{ text: string }> }>;
  };
  const saida = await esbuild.build({
    entryPoints: [path.join(process.cwd(), "scripts/dev/temporada-modelos-pagina.ts")],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2022",
    write: false,
    logLevel: "silent",
    tsconfig: path.join(process.cwd(), "tsconfig.json"),
  });
  const texto = saida.outputFiles[0]?.text;
  if (!texto) throw new Error("o empacotador não devolveu nada");
  return texto;
}

async function main() {
  if (!avaliador) {
    console.error(
      "Uso: pnpm exec tsx scripts/dev/temporada-modelos-shots.ts <avaliador> [--so=modelos|cenas] [--cena=id]",
    );
    process.exit(2);
  }
  const v = await validarTemaLocal(avaliador);
  if (!v.existe || !v.ok) {
    console.error(
      v.existe ? `O tema de "${avaliador}" tem erro:` : `Sem tema local para "${avaliador}" em ${v.pasta}.`,
    );
    for (const e of v.erros) console.error(`  - ${e}`);
    console.error("Confira com: pnpm exec tsx scripts/dev/temporada-tema.ts validar " + avaliador);
    process.exit(1);
  }
  const { tema, artes } = v.carregado;
  const modelos = tema.modelos ?? {};
  const cenas = tema.cinema?.cenas ?? [];
  const so = opcao("so");
  const pasta = opcao("pasta") ?? path.join(".outbound", "qa", "modelos", avaliador);
  await mkdir(pasta, { recursive: true });
  if (Object.keys(modelos).length === 0 && cenas.length === 0) {
    console.error('O tema não tem "modelos" nem "cinema": nada para fotografar.');
    process.exit(1);
  }
  const [telaL, telaA] = (opcao("tela") ?? "1280x720").split("x").map((n) => Math.max(240, Number(n) || 0)) as [
    number,
    number,
  ];
  const pacote = await empacotar();
  log(`motor 3D empacotado (${Math.round(pacote.length / 1024)} KB sem compactar)`);

  // Por padrão o WebGL é desenhado por software (igual em qualquer máquina); com --gpu, pela placa deste Mac.
  const navegador = await chromium.launch({
    args: args.includes("--gpu")
      ? ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"]
      : ["--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"],
  });
  const problemas: string[] = [];
  try {
    const pagina = await navegador.newPage({ viewport: { width: telaL, height: telaA || 720 }, deviceScaleFactor: 1 });
    pagina.on("pageerror", (e) => problemas.push(`erro na página: ${e.message}`));
    pagina.on("console", (m) => {
      if (m.type() === "error") problemas.push(`console: ${m.text()}`);
    });
    await pagina.setContent("<!doctype html><html><head><meta charset=utf-8></head><body></body></html>");
    await pagina.addScriptTag({ content: pacote });
    const temGl = await pagina.evaluate(`Boolean(document.createElement("canvas").getContext("webgl2"))`);
    if (!temGl) throw new Error("este Chromium não abriu WebGL: sem 3D, não há o que fotografar");
    const placa = (await pagina.evaluate(
      `(() => { const g = document.createElement("canvas").getContext("webgl2"); const e = g && g.getExtension("WEBGL_debug_renderer_info"); return e ? String(g.getParameter(e.UNMASKED_RENDERER_WEBGL)) : "desconhecida"; })()`,
    )) as string;
    log(`quem desenha: ${placa}`);

    /* Folha de contato (ou um modelo só, grande, em quatro vistas com --gira). */
    const ids = Object.keys(modelos);
    const umModelo = opcao("modelo");
    if (umModelo && !modelos[umModelo]) {
      throw new Error(`o tema não tem o modelo "${umModelo}" (tem: ${ids.join(", ") || "nenhum"})`);
    }
    const soJogo = args.includes("--jogo");
    if (so !== "cenas" && !opcao("cena") && !opcao("vila") && !soJogo && ids.length > 0) {
      const VISTAS = [
        [0, "frente e direita"],
        [90, "direita e costas"],
        [180, "costas e esquerda"],
        [270, "esquerda e frente"],
      ] as const;
      const fotos = umModelo
        ? (args.includes("--gira") ? VISTAS : VISTAS.slice(0, 1)).map(([giro, vista]) => ({
            id: umModelo,
            modelo: modelos[umModelo],
            giro,
            rotulo: `${umModelo} · ${vista}`,
          }))
        : ids.map((id) => ({ id, modelo: modelos[id], giro: 0 }));
      const colunas = umModelo ? fotos.length : Math.max(2, Math.min(6, Math.ceil(Math.sqrt(ids.length * 1.5))));
      for (const periodo of ["dia", "noite"] as const) {
        const avisos = (await pagina.evaluate(
          `window.__autor.folha(${JSON.stringify(fotos)}, ${JSON.stringify(periodo)}, ${umModelo ? 520 : 380}, ${colunas})`,
        )) as string[];
        const arquivo = path.join(pasta, umModelo ? `modelo-${umModelo}-${periodo}.png` : `modelos-${periodo}.png`);
        await pagina.locator("#folha").screenshot({ path: arquivo });
        log(
          `${umModelo ? `modelo "${umModelo}"` : "folha de contato"} (${periodo}): ${fotos.length} ${fotos.length === 1 ? "foto" : "fotos"} em ${arquivo}`,
        );
        if (periodo === "dia") for (const a of avisos) log(`  aviso: ${a}`);
      }
    }

    /* Cutscenes. */
    const pedidas = opcao("cena")?.split(",");
    // --t 0.42: um quadro exato (fração de 0 a 1); senão, os cinco de sempre.
    const exato = opcao("t") !== undefined ? Math.max(0, Math.min(1, Number(opcao("t")) || 0)) : undefined;
    const fracoes =
      exato !== undefined
        ? [exato * 100]
        : (opcao("quadros") ?? "0,25,50,75,100").split(",").map((n) => Math.max(0, Math.min(100, Number(n) || 0)));
    if (pedidas) {
      const semCena = pedidas.filter((id) => !cenas.some((c) => c.id === id));
      if (semCena.length > 0) {
        throw new Error(
          `o tema não tem a cutscene "${semCena.join('", "')}" (tem: ${cenas.map((c) => c.id).join(", ") || "nenhuma"})`,
        );
      }
    }
    if (so !== "modelos" && !umModelo && !((opcao("vila") || soJogo) && !pedidas)) {
      for (const cena of cenas) {
        if (pedidas && !pedidas.includes(cena.id)) continue;
        const casa = opcao("casa") ?? cena.casa ?? tema.casas?.[0]?.id;
        const doTema = (tema.mundo?.construcoes ?? []).filter((c) => !c.casa || c.casa === casa);
        const dados = dadosDoPalco({
          tema,
          artes,
          casa,
          feitas: feitasNaCena(cena, doTema, opcao("mundo") ?? "gatilho"),
          presentes: presentesNaCena(cena, tema.mundo?.moradores ?? [], opcao("mundo") ?? "gatilho"),
          nomes: nomesDeExemplo(tema),
          festa: coresDaCasa(tema, casa),
        });
        const periodo = cena.ceu === "agora" ? (opcao("ceu") ?? "dia") : ceuDaCena(cena, 12);
        const valores = valoresDeExemplo(tema, avaliador, casa, doTema.length);
        const textos = {
          titulo: cena.titulo ? preencherSemSobra(cena.titulo, valores) : undefined,
          subtitulo: cena.subtitulo ? preencherSemSobra(cena.subtitulo, valores) : undefined,
          legendas: cena.legendas.map((l) => ({
            quem: l.quem ? preencherSemSobra(l.quem, valores) : undefined,
            texto: preencherSemSobra(l.texto, valores),
          })),
        };
        const ms = (await pagina.evaluate(
          `window.__autor.abrirCena(${JSON.stringify(dados)}, ${JSON.stringify(modelos)}, ${JSON.stringify(cena)}, ${JSON.stringify(periodo)}, ${JSON.stringify(textos)})`,
        )) as number;
        const tira: Array<{ rotulo: string; url: string }> = [];
        for (const f of fracoes) {
          const cores = (await pagina.evaluate(`window.__autor.quadro(${f / 100})`)) as number;
          const arquivo = path.join(
            pasta,
            exato !== undefined
              ? `cena-${cena.id}-t${String(Math.round(exato * 100)).padStart(3, "0")}.png`
              : `cena-${cena.id}-${String(f).padStart(3, "0")}.png`,
          );
          const png = await pagina.screenshot({ path: arquivo });
          tira.push({ rotulo: `${f}%`, url: `data:image/png;base64,${png.toString("base64")}` });
          if (cores < 12) problemas.push(`cena "${cena.id}" em ${f}%: quadro quase vazio (${cores} cores)`);
        }
        if (exato !== undefined) {
          await pagina.evaluate("window.__autor.fecharCena()");
          log(`cena "${cena.id}": quadro em t = ${exato} (${periodo}, montada em ${Math.round(ms)} ms) em ${pasta}`);
          continue;
        }
        await pagina.evaluate(
          `window.__autor.tira(${JSON.stringify(tira)}, ${Math.round(Math.min(420, 2000 / tira.length))}, ${JSON.stringify(`${cena.id} · ${(cena.duracaoMs / 1000).toFixed(1)} s · céu ${periodo} · ${dados.construcoes.filter((c) => c.feita).length} de ${dados.construcoes.length} construções`)})`,
        );
        await pagina.waitForFunction(`[...document.images].every((i) => i.complete)`);
        await pagina.locator("#tira").screenshot({ path: path.join(pasta, `cena-${cena.id}.png`) });
        log(`cena "${cena.id}": ${fracoes.length} quadros (${periodo}, montada em ${Math.round(ms)} ms) em ${pasta}`);
      }
    }
    /* A vila no diorama, com N construções. */
    const tamanhos = opcao("vila")
      ?.split(",")
      .map((n) => Math.max(0, Math.floor(Number(n) || 0)));
    for (const quantas of tamanhos ?? []) {
      const casa = opcao("casa") ?? tema.casas?.[0]?.id;
      const doTema = (tema.mundo?.construcoes ?? []).filter((c) => !c.casa || c.casa === casa);
      const n = Math.min(quantas, doTema.length);
      const dados = dadosDoPalco({
        tema,
        artes,
        casa,
        feitas: new Set(doTema.slice(0, n).map((c) => c.id)),
        presentes: "todos",
        nomes: nomesDeExemplo(tema),
        festa: coresDaCasa(tema, casa),
      });
      for (const periodo of ["dia", "tarde", "noite"] as const) {
        const ms = (await pagina.evaluate(
          `window.__autor.abrirVila(${JSON.stringify(dados)}, ${JSON.stringify(periodo)}, 0)`,
        )) as number;
        const arquivo = path.join(pasta, `vila-${String(n).padStart(2, "0")}-${periodo}.png`);
        await pagina.screenshot({ path: arquivo });
        const medida = (await pagina.evaluate("window.__autor.medirVila(2500)")) as {
          quadrosPorSegundo: number;
          msPorQuadro: number;
        };
        log(
          `vila com ${n} ${n === 1 ? "construção" : "construções"} (${periodo}): montada em ${Math.round(ms)} ms, ${medida.quadrosPorSegundo} quadros por segundo (${medida.msPorQuadro} ms para montar cada um) em ${arquivo}`,
        );
      }
      if (n < quantas) log(`  aviso: o tema só tem ${doTema.length} construções para esta casa (pediu ${quantas})`);
    }
    /* O jogo da vila: tudo o que se clica, e uma coisa em foco de cada vez. */
    if (soJogo) {
      const casa = opcao("casa") ?? tema.casas?.[0]?.id;
      const nomes = nomesDeExemplo(tema);
      const alvos = alvosDoAutor(tema, casa, nomes, valoresDeExemplo(tema, avaliador, casa, 0));
      if (alvos.length === 0) throw new Error('o tema não tem "mundo": não há vila para o jogo');
      const dados = dadosDoPalco({
        tema,
        artes,
        casa,
        feitas: "todas",
        presentes: "todos",
        nomes,
        festa: coresDaCasa(tema, casa),
      });
      const periodo = opcao("ceu") ?? "dia";
      await pagina.evaluate(`window.__autor.abrirVila(${JSON.stringify(dados)}, ${JSON.stringify(periodo)}, 0)`);
      const fora = (await pagina.evaluate(`window.__autor.rotulosDaVila(${JSON.stringify(alvos)})`)) as string[];
      await pagina.screenshot({ path: path.join(pasta, "jogo-vila.png") });
      const padrao = alvos.filter((a) => !a.propria);
      log(
        `jogo: ${alvos.length} coisas clicáveis, ${alvos.reduce((n, a) => n + a.acoes.length, 0)} interações em ${path.join(pasta, "jogo-vila.png")}`,
      );
      if (padrao.length > 0) {
        log(`  aviso: sem fala própria (caem na interação padrão): ${padrao.map((a) => a.ref).join(", ")}`);
      }
      if (fora.length > 0) log(`  aviso: fora do quadro ou ausentes do diorama: ${fora.join(", ")}`);
      const pedidos = opcao("alvo");
      const emFoco =
        pedidos === "todos"
          ? alvos
          : pedidos
            ? pedidos.split(",").map((ref) => {
                const alvo = alvos.find((a) => a.ref === ref);
                if (!alvo) throw new Error(`a vila não tem "${ref}" (tem: ${alvos.map((a) => a.ref).join(", ")})`);
                return alvo;
              })
            : [...alvos].sort((a, b) => b.acoes.length - a.acoes.length).slice(0, 6);
      for (const alvo of emFoco) {
        const achou = (await pagina.evaluate(`window.__autor.focoDaVila(${JSON.stringify(alvo)})`)) as boolean;
        if (!achou) {
          problemas.push(`jogo: "${alvo.ref}" não está no diorama (sem modelo 3D, ou fora da casa escolhida)`);
          continue;
        }
        const arquivo = path.join(pasta, `jogo-${alvo.ref.replace(":", "-")}.png`);
        await pagina.screenshot({ path: arquivo });
        log(
          `jogo: "${alvo.ref}" em foco, ${alvo.acoes.length} ${alvo.acoes.length === 1 ? "verbo" : "verbos"} em ${arquivo}`,
        );
      }
      log(
        "jogo: caderno, acusação, missões e troféus são telas da página: os prints saem de scripts/dev/temporada-jogo-shots.ts",
      );
    }
    await pagina.evaluate("window.__autor.fecharVila()");
    await writeFile(
      path.join(pasta, "LEIA.txt"),
      `Gerado por scripts/dev/temporada-modelos-shots.ts ${avaliador} em ${new Date().toISOString()}\n`,
    );
  } finally {
    await navegador.close();
  }
  if (problemas.length > 0) {
    for (const p of problemas) console.error(`PROBLEMA: ${p}`);
    process.exit(1);
  }
  log("pronto, sem problemas");
}

/**
 * Tudo o que se clica na vila, como o tema descreve (sem estado: aparece também o que só vale depois, com
 * a marca "depois"). A ordem do menu é a da tela: pista, missões, falas.
 */
function alvosDoAutor(
  tema: Tema,
  casa: string | undefined,
  nomes: Record<string, string>,
  valores: Record<string, string | number>,
) {
  const m = tema.mundo;
  if (!m) return [];
  const lista: Array<{ ref: string; nome: string; papel?: string }> = [
    ...m.construcoes.filter((c) => !c.casa || c.casa === casa).map((c) => ({ ref: c.id, nome: c.nome })),
    ...(m.personagens ?? []).map((x) => ({ ref: x.id, nome: x.nome, ...(x.papel ? { papel: x.papel } : {}) })),
    ...m.moradores.map((x) => ({ ref: x.id, nome: nomes[x.id] ?? x.nome })),
    ...(m.aderecos ?? []).map((x) => ({ ref: x.id, nome: x.nome })),
  ];
  const tipos = new Set<string>();
  for (const d of m.decoracao ?? []) {
    if (tipos.has(d.modelo)) continue;
    tipos.add(d.modelo);
    lista.push({ ref: `enfeite:${d.modelo}`, nome: d.nome ?? nomeDeEnfeite(d.modelo) });
  }
  const padrao = m.interacaoPadrao ?? INTERACAO_PADRAO;
  return lista.map((alvo) => {
    const doTema = m.interacoes?.[alvo.ref] ?? [];
    const falas = doTema.filter((i) => !i.missao && !i.carinho && !i.racao);
    const comMissao = new Set(doTema.map((i) => i.missao));
    const acoes = [
      ...(tema.caso?.pistas ?? [])
        .filter((p) => p.onde === alvo.ref)
        .map((p) => ({ rotulo: tema.caso?.investigar ?? "Investigar", tipo: "pista", depois: Boolean(p.quando) })),
      ...doTema.filter((i) => i.missao).map((i) => ({ rotulo: i.rotulo, tipo: "missao", depois: true })),
      ...(tema.missoes?.itens ?? [])
        .filter((x) => x.de === alvo.ref && !comMissao.has(x.id))
        .map((x) => ({ rotulo: x.titulo.slice(0, 28), tipo: "missao", depois: Boolean(x.quando) })),
      ...doTema
        .filter((i) => !i.missao)
        .map((i) => ({
          rotulo: i.rotulo,
          tipo: i.carinho ? "carinho" : i.racao ? "racao" : "fala",
          depois: Boolean(i.quando),
        })),
      ...(falas.length === 0 ? [{ rotulo: padrao.rotulo, tipo: "fala", depois: false }] : []),
    ];
    const primeira = falas[0];
    const fala = primeira?.falas?.[0] ?? padrao.falas[0] ?? "";
    return {
      ...alvo,
      acoes,
      fala: preencherSemSobra(fala, { ...valores, alvo: alvo.nome }),
      ...(primeira?.quem ? { quem: preencherSemSobra(primeira.quem, valores) } : {}),
      propria: falas.length > 0,
    };
  });
}

/** As cores da casa (acento e suave), para o confete sem cor própria. */
function coresDaCasa(tema: Tema, casa: string | undefined): string[] {
  const c = tema.casas?.find((x) => x.id === casa);
  return c ? [c.acento, c.suave] : [tema.paleta.acento, tema.paleta.suave];
}

/** Nomes dos moradores com os marcadores trocados por exemplos. */
function nomesDeExemplo(tema: Tema): Record<string, string> {
  const exemplos = { bicho1: "Bicho 1", bicho2: "Bicho 2", bicho3: "Bicho 3", nome: "Fulana" };
  return Object.fromEntries((tema.mundo?.moradores ?? []).map((m) => [m.id, preencherSemSobra(m.nome, exemplos)]));
}

function valoresDeExemplo(tema: Tema, quem: string, casa: string | undefined, construcoes: number) {
  return {
    nome: quem.charAt(0).toUpperCase() + quem.slice(1),
    casa: tema.casas?.find((c) => c.id === casa)?.nome ?? "",
    n: 8,
    total: 16,
    kg: "2,4",
    bichos: "Bicho 1 e Bicho 2",
    bicho1: "Bicho 1",
    bicho2: "Bicho 2",
    bicho3: "Bicho 3",
    construcoes,
    mundo: tema.mundo?.nome ?? "",
  };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
