/**
 * O lado do NAVEGADOR da ferramenta de autor (`temporada-modelos-shots.ts`):
 * empacotado com esbuild e injetado numa página em branco do Playwright. Usa o
 * MESMO motor 3D da tela (src/lib/outbound/temporada/tres), sem servidor.
 */
import { cartaoDeTituloAte, legendaEm, type Periodo } from "../../src/lib/outbound/temporada/cinema";
import { medidasDoModelo } from "../../src/lib/outbound/temporada/modelos";
import type { DadosDoPalco } from "../../src/lib/outbound/temporada/palco";
import type { CenaDoCinema, ModeloDoTema } from "../../src/lib/outbound/temporada/tema";
import {
  criarDiorama,
  criarEstudio,
  criarFilme,
  type Diorama,
  type Filme,
} from "../../src/lib/outbound/temporada/tres/palco3d";

const FONTE = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';

function elemento(tag: string, estilo: string, texto?: string): HTMLElement {
  const el = document.createElement(tag);
  el.setAttribute("style", estilo);
  if (texto !== undefined) el.textContent = texto;
  return el;
}

const n1 = (v: number) => (Math.round(v * 10) / 10).toString().replace(".", ",");

interface Foto {
  id: string;
  modelo: ModeloDoTema;
  /** Giro da câmera em volta do modelo, em graus (0 = a vista de sempre). */
  giro: number;
  /** Rótulo no lugar do id (as quatro vistas do mesmo modelo). */
  rotulo?: string;
}

/** Folha de contato: cada modelo sozinho, com as medidas embaixo. Devolve o que achou estranho. */
function folha(fotos: Foto[], periodo: Periodo, lado: number, colunas: number): string[] {
  const avisos: string[] = [];
  document.body.replaceChildren();
  const noite = periodo === "noite";
  document.body.setAttribute("style", `margin:0;background:${noite ? "#0f1424" : "#f3f1ec"};font-family:${FONTE}`);
  const grade = elemento(
    "div",
    `display:grid;grid-template-columns:repeat(${colunas},${lado}px);gap:14px;padding:18px;width:max-content`,
  );
  grade.id = "folha";
  document.body.append(grade);
  const oficina = document.createElement("canvas");
  const estudio = criarEstudio(oficina, { lado, periodo });
  const vistos = new Set<string>();
  for (const { id, modelo, giro, rotulo } of fotos) {
    estudio.fotografar(modelo, giro);
    const m = medidasDoModelo(modelo);
    const celula = elemento(
      "figure",
      `margin:0;background:${noite ? "#1a2138" : "#fff"};border-radius:12px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.18)`,
    );
    const foto = document.createElement("canvas");
    foto.width = lado;
    foto.height = lado;
    foto.setAttribute("style", `display:block;width:${lado}px;height:${lado}px`);
    foto.getContext("2d")?.drawImage(oficina, 0, 0, lado, lado);
    const reparos: string[] = [];
    if (Math.abs(m.min[1]) > 0.06) reparos.push(`base em y = ${n1(m.min[1])} (o chão é y = 0)`);
    if (m.altura > 14) reparos.push("mais de 14 de altura");
    if (m.raio > 9) reparos.push("ocupa mais de 9 de raio");
    if (m.altura < 0.25) reparos.push("menos de 0,25 de altura");
    if (!vistos.has(id)) for (const r of reparos) avisos.push(`modelo "${id}": ${r}`);
    vistos.add(id);
    const legenda = elemento("figcaption", `padding:9px 12px 11px;color:${noite ? "#e8ecf7" : "#1c1b19"}`);
    legenda.append(
      elemento("div", "font-weight:650;font-size:15px", rotulo ?? id),
      elemento(
        "div",
        `font-size:12.5px;opacity:.72;margin-top:2px`,
        `${n1(m.largura)} × ${n1(m.altura)} × ${n1(m.profundidade)} (larg. × alt. × prof.) · ${modelo.pecas.length} ${modelo.pecas.length === 1 ? "peça" : "peças"}${modelo.escala && modelo.escala !== 1 ? ` · escala ${n1(modelo.escala)}` : ""}`,
      ),
    );
    if (reparos.length > 0)
      legenda.append(elemento("div", "font-size:12.5px;color:#d9534f;margin-top:2px", reparos.join("; ")));
    celula.append(foto, legenda);
    grade.append(celula);
  }
  estudio.descartar();
  grade.append(
    elemento(
      "p",
      `grid-column:1/-1;margin:2px 4px 0;font-size:12.5px;color:${noite ? "#aab3cc" : "#5c5a55"}`,
      "Quadriculado do chão: 1 unidade. Boneco laranja: 1 unidade de altura. A frente do modelo (+z) olha para a câmera, um pouco à direita.",
    ),
  );
  return avisos;
}

/* ─── Quadros de uma cutscene, com a moldura da tela (barras, título, legenda) ─ */

let filme: Filme | undefined;
let cenaAtual: CenaDoCinema | undefined;
let textos: { titulo?: string; subtitulo?: string; legendas: Array<{ quem?: string; texto: string }> } | undefined;
let lona: HTMLCanvasElement | undefined;
let cartao: HTMLElement | undefined;
let legenda: HTMLElement | undefined;

async function abrirCena(
  dados: DadosDoPalco,
  modelos: Record<string, ModeloDoTema>,
  cena: CenaDoCinema,
  periodo: Periodo,
  prontos: { titulo?: string; subtitulo?: string; legendas: Array<{ quem?: string; texto: string }> },
): Promise<number> {
  fecharCena();
  const inicio = performance.now();
  const L = window.innerWidth;
  const A = window.innerHeight;
  document.body.replaceChildren();
  document.body.setAttribute("style", `margin:0;background:#000;overflow:hidden;font-family:${FONTE}`);
  // A mesma moldura da tela: o filme no meio, barras pretas em cima e embaixo.
  const alturaDoFilme = Math.min(A, Math.round(L * 1.2));
  const topo = Math.round((A - alturaDoFilme) / 2);
  const barra = Math.max(Math.round(A * 0.085), topo);
  lona = document.createElement("canvas");
  lona.setAttribute(
    "style",
    `position:fixed;left:0;top:${topo}px;width:${L}px;height:${alturaDoFilme}px;display:block`,
  );
  document.body.append(lona);
  document.body.append(
    elemento("div", `position:fixed;left:0;right:0;top:0;height:${barra}px;background:#000`),
    elemento("div", `position:fixed;left:0;right:0;bottom:0;height:${barra}px;background:#000`),
  );
  cartao = elemento(
    "div",
    `position:fixed;inset:${barra}px 0;display:none;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:0 6vw;color:#fff;background:radial-gradient(ellipse at center,rgba(0,0,0,.34),rgba(0,0,0,.08) 70%)`,
  );
  legenda = elemento(
    "div",
    `position:fixed;left:0;right:0;bottom:${barra}px;display:none;padding:56px 7vw 18px;text-align:center;color:#fff;background:linear-gradient(to top,rgba(0,0,0,.72),rgba(0,0,0,0))`,
  );
  // A mesma vinheta leve da tela, por cima do filme.
  document.body.append(
    elemento(
      "div",
      `position:fixed;left:0;right:0;top:${topo}px;height:${alturaDoFilme}px;pointer-events:none;background:radial-gradient(ellipse 85% 85% at center,rgba(0,0,0,0) 62%,rgba(0,0,0,.2) 100%)`,
    ),
  );
  document.body.append(cartao, legenda);
  cenaAtual = cena;
  textos = prontos;
  filme = criarFilme(lona, dados, modelos, cena, {
    largura: L,
    altura: alturaDoFilme,
    pixelRatio: 1,
    periodo,
    guardarDesenho: true,
  });
  await filme.pronto;
  filme.desenhar(0);
  return performance.now() - inicio;
}

/** Desenha a fração t e diz quantas cores diferentes há no quadro (quadro vazio = 1 ou 2). */
function quadro(t: number): number {
  if (!filme || !cenaAtual || !textos || !lona || !cartao || !legenda) return 0;
  filme.desenhar(t);
  const noCartao = Boolean(textos.titulo) && t < cartaoDeTituloAte(cenaAtual.duracaoMs);
  cartao.style.display = noCartao ? "flex" : "none";
  cartao.replaceChildren();
  if (noCartao) {
    cartao.append(
      elemento(
        "div",
        "font-size:clamp(28px,4.6vw,60px);font-weight:700;letter-spacing:.02em;text-shadow:0 2px 18px rgba(0,0,0,.55)",
        textos.titulo,
      ),
    );
    if (textos.subtitulo) {
      cartao.append(
        elemento(
          "div",
          "margin-top:10px;font-size:clamp(15px,1.7vw,22px);letter-spacing:.16em;text-transform:uppercase;opacity:.92;text-shadow:0 1px 10px rgba(0,0,0,.6)",
          textos.subtitulo,
        ),
      );
    }
  }
  const i = noCartao ? -1 : legendaEm(cenaAtual.legendas, t);
  const fala = i >= 0 ? textos.legendas[i] : undefined;
  legenda.style.display = fala ? "block" : "none";
  legenda.replaceChildren();
  if (fala) {
    if (fala.quem) {
      legenda.append(
        elemento(
          "div",
          "font-size:13px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:#ffd98a;margin-bottom:4px;text-shadow:0 1px 6px rgba(0,0,0,.8)",
          fala.quem,
        ),
      );
    }
    legenda.append(
      elemento(
        "div",
        "font-size:clamp(17px,1.9vw,24px);line-height:1.4;font-weight:500;max-width:46em;margin:0 auto;text-shadow:0 1px 8px rgba(0,0,0,.85)",
        fala.texto,
      ),
    );
  }
  // Conta as cores numa amostra reduzida do quadro.
  const prova = document.createElement("canvas");
  prova.width = 64;
  prova.height = 36;
  const pincel = prova.getContext("2d");
  if (!pincel) return 0;
  pincel.drawImage(lona, 0, 0, 64, 36);
  const px = pincel.getImageData(0, 0, 64, 36).data;
  const cores = new Set<number>();
  for (let k = 0; k < px.length; k += 4) {
    cores.add((((px[k] ?? 0) >> 3) << 10) | (((px[k + 1] ?? 0) >> 3) << 5) | ((px[k + 2] ?? 0) >> 3));
  }
  return cores.size;
}

function fecharCena() {
  filme?.descartar();
  filme = undefined;
}

/** Tira de quadros: as imagens (data URL) lado a lado, com a fração embaixo. */
function tira(imagens: Array<{ rotulo: string; url: string }>, larguraDeCada: number, titulo: string) {
  fecharCena();
  document.body.replaceChildren();
  document.body.setAttribute("style", `margin:0;background:#16181d;font-family:${FONTE};color:#e9ebf0`);
  const caixa = elemento("div", "padding:14px;width:max-content;background:#16181d");
  caixa.id = "tira";
  caixa.append(elemento("div", "font-size:15px;font-weight:650;margin:0 2px 10px", titulo));
  const linha = elemento("div", "display:flex;gap:8px");
  for (const { rotulo, url } of imagens) {
    const item = elemento("figure", "margin:0");
    const img = document.createElement("img");
    img.src = url;
    img.setAttribute("style", `display:block;width:${larguraDeCada}px;border-radius:6px`);
    item.append(img, elemento("figcaption", "font-size:12px;opacity:.7;margin-top:4px;text-align:center", rotulo));
    linha.append(item);
  }
  caixa.append(linha);
  document.body.append(caixa);
}

/* ─── A vila no diorama (a janela grande), com N construções ──────────────── */

let diorama: Diorama | undefined;

/** Monta o diorama em tela cheia e desenha um quadro parado. Devolve quanto demorou (ms). */
async function abrirVila(dados: DadosDoPalco, periodo: Periodo, giro: number): Promise<number> {
  fecharCena();
  diorama?.descartar();
  const inicio = performance.now();
  document.body.replaceChildren();
  document.body.setAttribute("style", "margin:0;background:#000;overflow:hidden");
  const tela = document.createElement("canvas");
  tela.setAttribute("style", "position:fixed;inset:0;width:100vw;height:100vh;display:block");
  document.body.append(tela);
  diorama = criarDiorama(tela, dados, {
    largura: window.innerWidth,
    altura: window.innerHeight,
    pixelRatio: 1,
    periodo,
    sombras: "media",
    guardarDesenho: true,
  });
  await diorama.pronto;
  diorama.quadro(0);
  if (giro) diorama.girar((giro * Math.PI) / 180, 0);
  // Alguns quadros para a câmera assentar e os moradores saírem do lugar de partida.
  relogioDaVila = 0;
  avancarVila(40, 100);
  return performance.now() - inicio;
}

let relogioDaVila = 0;
/** Anda o relógio do diorama `quadros` vezes, `passo` ms de cada vez (a câmera e quem caminha acompanham). */
function avancarVila(quadros: number, passo: number) {
  for (let k = 0; k < quadros; k += 1) {
    relogioDaVila += passo;
    diorama?.quadro(relogioDaVila);
  }
}

/** Deixa o diorama rodando por `ms` e mede: quadros por segundo e o custo médio de montar um quadro. */
function medirVila(ms: number): Promise<{ quadrosPorSegundo: number; msPorQuadro: number }> {
  return new Promise((resolver) => {
    const d = diorama;
    if (!d) return resolver({ quadrosPorSegundo: 0, msPorQuadro: 0 });
    const inicio = performance.now();
    let quadros = 0;
    let gasto = 0;
    const passo = (agora: number) => {
      const antes = performance.now();
      d.quadro(agora);
      gasto += performance.now() - antes;
      quadros += 1;
      if (agora - inicio >= ms) {
        return resolver({
          quadrosPorSegundo: Math.round((quadros / (agora - inicio)) * 1000),
          msPorQuadro: Math.round((gasto / quadros) * 100) / 100,
        });
      }
      requestAnimationFrame(passo);
    };
    requestAnimationFrame(passo);
  });
}

function fecharVila() {
  diorama?.descartar();
  diorama = undefined;
  document.getElementById("jogo")?.remove();
}

/* ─── O jogo da vila: tudo o que se clica, e uma coisa em foco ────────────── */

/** Uma coisa clicável da vila, como o tema a descreve (sem o estado dela: tudo o que PODE aparecer). */
interface AlvoDoAutor {
  ref: string;
  nome: string;
  papel?: string;
  /** Os botões do menu, na ordem do tema. `depois` = tem `quando` (não aparece desde o começo). */
  acoes: Array<{ rotulo: string; tipo: string; depois?: boolean }>;
  /** A primeira fala (já com os marcadores trocados por exemplos). */
  fala?: string;
  quem?: string;
  /** Tem interação de fala própria no tema (senão, cai na padrão). */
  propria: boolean;
}

const CORES_DO_TIPO: Record<string, string> = {
  pista: "#7a4dd8",
  missao: "#c98a00",
  carinho: "#d8507a",
  racao: "#3d8f5a",
  fala: "#2f3542",
};

/** A camada de HTML por cima do canvas (a moldura da ferramenta: parecida com a da tela, não a mesma). */
function camadaDoJogo(): HTMLElement {
  document.getElementById("jogo")?.remove();
  const camada = elemento("div", `position:fixed;inset:0;pointer-events:none;font-family:${FONTE}`);
  camada.id = "jogo";
  document.body.append(camada);
  return camada;
}

/**
 * A vila inteira com uma etiqueta sobre cada coisa clicável: o nome e quantas interações ela tem. Em âmbar,
 * quem não tem fala própria no tema (cai na interação padrão). Devolve quem não coube na tela.
 */
function rotulosDaVila(alvos: AlvoDoAutor[]): string[] {
  const d = diorama;
  if (!d) return alvos.map((a) => a.ref);
  d.focar(undefined);
  d.realcar(undefined);
  avancarVila(30, 60);
  const camada = camadaDoJogo();
  const fora: string[] = [];
  for (const alvo of alvos) {
    const p = d.projetar({ ref: alvo.ref });
    if (!p || !p.visivel) {
      fora.push(alvo.ref);
      continue;
    }
    const etiqueta = elemento(
      "div",
      `position:absolute;left:${p.x}px;top:${p.y}px;transform:translate(-50%,-100%);white-space:nowrap;font-size:11px;font-weight:650;padding:2px 7px;border-radius:999px;color:#fff;background:${alvo.propria ? "rgba(24,28,38,.86)" : "rgba(176,108,0,.92)"};box-shadow:0 1px 4px rgba(0,0,0,.35)`,
      `${alvo.nome} · ${alvo.acoes.length}`,
    );
    camada.append(etiqueta);
  }
  return fora;
}

/**
 * Uma coisa em foco, como no clique: a câmera chega perto, o aro acende, e por cima a etiqueta, o balão com
 * a primeira fala e o menu com todos os verbos. `false` se a coisa não está na vila.
 */
function focoDaVila(alvo: AlvoDoAutor): boolean {
  const d = diorama;
  if (!d) return false;
  const ref = { ref: alvo.ref };
  d.focar(undefined);
  d.realcar(undefined);
  avancarVila(20, 60);
  if (!d.projetar(ref)) {
    camadaDoJogo();
    return false;
  }
  d.realcar(ref);
  d.focar(ref);
  avancarVila(60, 50);
  const p = d.projetar(ref) ?? { x: window.innerWidth / 2, y: window.innerHeight / 2, visivel: false };
  const camada = camadaDoJogo();
  const x = Math.max(190, Math.min(window.innerWidth - 190, p.x));
  const y = Math.max(190, p.visivel ? p.y : window.innerHeight / 2);
  const balao = elemento(
    "div",
    `position:absolute;left:${x}px;top:${y - 14}px;transform:translate(-50%,-100%);width:340px;box-sizing:border-box;padding:12px 14px;border-radius:16px;background:#fffdf8;color:#1d2130;box-shadow:0 10px 30px rgba(0,0,0,.35)`,
  );
  balao.append(
    elemento(
      "div",
      "font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;opacity:.6",
      alvo.papel ? `${alvo.quem ?? alvo.nome} · ${alvo.papel}` : (alvo.quem ?? alvo.nome),
    ),
    elemento("div", "font-size:15px;line-height:1.4;margin-top:4px", alvo.fala ?? ""),
  );
  const menu = elemento("div", "display:flex;flex-wrap:wrap;gap:6px;margin-top:10px");
  for (const acao of alvo.acoes) {
    menu.append(
      elemento(
        "span",
        `font-size:12px;font-weight:650;padding:4px 10px;border-radius:999px;color:#fff;background:${CORES_DO_TIPO[acao.tipo] ?? CORES_DO_TIPO.fala};opacity:${acao.depois ? 0.55 : 1}`,
        acao.depois ? `${acao.rotulo} (depois)` : acao.rotulo,
      ),
    );
  }
  balao.append(menu);
  const rabicho = elemento(
    "div",
    `position:absolute;left:${x}px;top:${y - 15}px;width:14px;height:14px;transform:translate(-50%,-50%) rotate(45deg);background:#fffdf8`,
  );
  camada.append(rabicho, balao);
  return true;
}

const autor = {
  folha,
  abrirCena,
  quadro,
  fecharCena,
  tira,
  abrirVila,
  medirVila,
  fecharVila,
  rotulosDaVila,
  focoDaVila,
};
declare global {
  interface Window {
    __autor: typeof autor;
  }
}
window.__autor = autor;
