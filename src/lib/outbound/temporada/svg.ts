/**
 * Saneamento das artes SVG de um tema local (docs/TEMPORADAS.md). A arte vira
 * HTML na tela (innerHTML), então NADA que execute ou busque fora passa:
 * - só elementos de desenho de uma lista fechada (sem script, foreignObject,
 *   image, use, a, iframe, style);
 * - só atributos de uma lista fechada; `on*` nunca; `href` só para "#id";
 * - `url(...)` em atributo só para "#id" (gradiente e clipPath locais);
 * - comentários, DOCTYPE e instruções de processamento saem.
 *
 * Reconstrói o SVG token por token a partir do que foi aceito (não remenda o
 * original). Puro, sem DOM: roda no servidor e nos testes.
 */

const ELEMENTOS = new Set([
  "svg",
  "g",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polyline",
  "polygon",
  "text",
  "tspan",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "clippath",
  "mask",
  "title",
  "animate",
  "animatetransform",
  "animatemotion",
]);

/** Elementos de animação interna: saem da versão estática (movimento reduzido). */
const ANIMACAO = new Set(["animate", "animatetransform", "animatemotion"]);

const ATRIBUTOS = new Set([
  "viewbox",
  "width",
  "height",
  "x",
  "y",
  "x1",
  "x2",
  "y1",
  "y2",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "d",
  "points",
  "fill",
  "fill-opacity",
  "fill-rule",
  "clip-rule",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-opacity",
  "opacity",
  "transform",
  "id",
  "class",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientunits",
  "gradienttransform",
  "fx",
  "fy",
  "clip-path",
  "mask",
  "font-size",
  "font-family",
  "font-weight",
  "text-anchor",
  "letter-spacing",
  "dominant-baseline",
  "xmlns",
  "preserveaspectratio",
  // animação interna (SMIL)
  "attributename",
  "attributetype",
  "values",
  "keytimes",
  "keysplines",
  "calcmode",
  "dur",
  "begin",
  "repeatcount",
  "type",
  "from",
  "to",
  "by",
  "additive",
  "path",
  "rotate",
  "href",
  "xlink:href",
]);

/** Atributos que guardam nome de outro atributo (SMIL): nunca podem apontar para href ou evento. */
const ATRIBUTO_ALVO_PROIBIDO = /^(?:href|xlink:href|on.*|style)$/i;

const TAMANHO_MAXIMO = 64 * 1024;

function escaparTexto(s: string): string {
  return s
    .replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/gi, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escaparAtributo(s: string): string {
  return s
    .replace(/&(?!(?:#\d+|#x[0-9a-f]+|[a-z]+);)/gi, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");
}

/** Valor de atributo aceitável? (sem javascript:, sem url externa, sem href para fora). */
function valorSeguro(nome: string, valor: string): boolean {
  const v = valor.replace(/[\u0000- ]/g, "").toLowerCase();
  if (v.includes("javascript:") || v.includes("data:") || v.includes("vbscript:")) return false;
  if (nome === "href" || nome === "xlink:href") return /^#[\w-]+$/.test(valor.trim());
  if (nome === "attributename") return !ATRIBUTO_ALVO_PROIBIDO.test(valor.trim());
  for (const m of valor.matchAll(/url\(([^)]*)\)/gi)) {
    if (!/^\s*['"]?#[\w-]+['"]?\s*$/.test(m[1] ?? "")) return false;
  }
  return true;
}

export interface SvgSaneado {
  svg: string;
  /** A mesma arte sem os elementos de animação interna. */
  estatica: string;
}

/**
 * Saneia uma arte SVG. Devolve null quando não há um `<svg>` raiz, quando o
 * arquivo passa de 64 KB ou quando sobra texto fora de tag de texto.
 */
export function sanearSvg(bruto: string): SvgSaneado | null {
  if (typeof bruto !== "string" || bruto.length === 0 || bruto.length > TAMANHO_MAXIMO) return null;
  const limpo = bruto
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<\?[\s\S]*?\?>/g, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");

  const pedacos = limpo.split(/(<[^>]*>)/g);
  const saida: string[] = [];
  const estatica: string[] = [];
  /** Pilha de tags abertas: aceita (nome) ou descartada (null, junto com tudo dentro). */
  const pilha: Array<string | null> = [];
  let raiz = false;
  const descartando = () => pilha.some((t) => t === null);
  const dentroDeAnimacao = () => pilha.some((t) => t !== null && ANIMACAO.has(t));
  const dentroDeTexto = () => pilha.some((t) => t === "text" || t === "tspan" || t === "title");

  for (const pedaco of pedacos) {
    if (pedaco === "") continue;
    if (!pedaco.startsWith("<")) {
      if (pedaco.trim() === "") continue;
      if (descartando()) continue;
      if (!dentroDeTexto()) return null;
      const t = escaparTexto(pedaco);
      saida.push(t);
      if (!dentroDeAnimacao()) estatica.push(t);
      continue;
    }
    const fecha = /^<\s*\/\s*([a-zA-Z][\w:-]*)\s*>$/.exec(pedaco);
    if (fecha) {
      const nome = (fecha[1] as string).toLowerCase();
      const topo = pilha.pop();
      if (topo === undefined) return null;
      if (topo === null) continue;
      if (topo !== nome) return null;
      const tag = `</${nome === "lineargradient" ? "linearGradient" : nome === "radialgradient" ? "radialGradient" : nome === "clippath" ? "clipPath" : nome === "animatetransform" ? "animateTransform" : nome === "animatemotion" ? "animateMotion" : nome}>`;
      if (!descartando()) {
        saida.push(tag);
        if (!ANIMACAO.has(nome) && !dentroDeAnimacao()) estatica.push(tag);
      }
      continue;
    }
    const abre = /^<\s*([a-zA-Z][\w:-]*)([\s\S]*?)(\/?)\s*>$/.exec(pedaco);
    if (!abre) return null;
    const nomeOriginal = abre[1] as string;
    const nome = nomeOriginal.toLowerCase();
    const autoFecha = abre[3] === "/";
    const aceito = !descartando() && ELEMENTOS.has(nome);
    if (!autoFecha) pilha.push(aceito ? nome : null);
    if (!aceito) continue;
    if (nome === "svg") raiz = true;
    const attrs: string[] = [];
    for (const m of (abre[2] ?? "").matchAll(/([a-zA-Z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) {
      const attr = (m[1] as string).toLowerCase();
      const valor = (m[3] ?? m[4] ?? "") as string;
      if (attr.startsWith("on") || attr === "style") continue;
      if (!ATRIBUTOS.has(attr)) continue;
      if (!valorSeguro(attr, valor)) continue;
      const nomeAttr =
        attr === "viewbox"
          ? "viewBox"
          : attr === "preserveaspectratio"
            ? "preserveAspectRatio"
            : attr === "gradientunits"
              ? "gradientUnits"
              : attr === "gradienttransform"
                ? "gradientTransform"
                : attr === "attributename"
                  ? "attributeName"
                  : attr === "attributetype"
                    ? "attributeType"
                    : attr === "keytimes"
                      ? "keyTimes"
                      : attr === "keysplines"
                        ? "keySplines"
                        : attr === "calcmode"
                          ? "calcMode"
                          : attr === "repeatcount"
                            ? "repeatCount"
                            : attr;
      attrs.push(`${nomeAttr}="${escaparAtributo(valor)}"`);
    }
    const nomeTag =
      nome === "lineargradient"
        ? "linearGradient"
        : nome === "radialgradient"
          ? "radialGradient"
          : nome === "clippath"
            ? "clipPath"
            : nome === "animatetransform"
              ? "animateTransform"
              : nome === "animatemotion"
                ? "animateMotion"
                : nome;
    const tag = `<${nomeTag}${attrs.length ? ` ${attrs.join(" ")}` : ""}${autoFecha ? "/" : ""}>`;
    saida.push(tag);
    if (!ANIMACAO.has(nome) && !dentroDeAnimacao()) estatica.push(tag);
  }
  if (!raiz || pilha.length > 0) return null;
  return { svg: saida.join(""), estatica: estatica.join("") };
}
