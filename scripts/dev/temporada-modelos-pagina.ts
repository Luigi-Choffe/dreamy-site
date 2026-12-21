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
  for (let k = 1; k <= 40; k += 1) diorama.quadro(k * 100);
  return performance.now() - inicio;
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
}

const autor = { folha, abrirCena, quadro, fecharCena, tira, abrirVila, medirVila, fecharVila };
declare global {
  interface Window {
    __autor: typeof autor;
  }
}
window.__autor = autor;
