import fs from "node:fs/promises";
import path from "node:path";
import { AVALIADOR_RE } from "../types";
import { artesNeutras } from "./arte-neutra";
import { marcadoresDesconhecidos } from "./jornal";
import { sanearSvg } from "./svg";
import { TEMA_NEUTRO, temaSchema, type Tema, type TemaCarregado } from "./tema";

/**
 * Lê o tema LOCAL de um avaliador (só no servidor): `.outbound/temporadas/
 * <avaliador>/tema.json` e `arte/*.svg`. A pasta `.outbound/` é ignorada pelo
 * git: conteúdo pessoal nunca vai para o repositório nem para o build.
 *
 * Sem pasta, com JSON inválido ou arte recusada, nada quebra: vale o tema
 * neutro (ou a arte neutra do mesmo nome). `validarTemaLocal` diz o porquê.
 */

export const PASTA_DOS_TEMAS = path.join(".outbound", "temporadas");
const ARTE_MAX = 40;

export interface ValidacaoDoTema {
  ok: boolean;
  /** Onde procurou. */
  pasta: string;
  existe: boolean;
  erros: string[];
  avisos: string[];
  carregado: TemaCarregado;
}

function neutro(): TemaCarregado {
  return { tema: TEMA_NEUTRO, artes: artesNeutras(), origem: "neutro" };
}

/** Todos os nomes de arte que o tema usa (para avisar das que faltam). */
export function artesUsadas(tema: Tema): string[] {
  const nomes = new Set<string>();
  const reacoes = [
    ...Object.values(tema.eventos),
    ...tema.marcos.map((m) => m.reacao),
    ...(tema.pausa?.reacao ? [tema.pausa.reacao] : []),
  ];
  for (const r of reacoes) {
    if (!r) continue;
    if (r.arte) nomes.add(r.arte);
    if (r.objeto) nomes.add(r.objeto);
  }
  for (const m of tema.marcos) if (m.acessorio) nomes.add(m.acessorio);
  for (const f of tema.figurinhas) nomes.add(f.arte);
  if (tema.pausa?.arte) nomes.add(tema.pausa.arte);
  if (tema.selo?.arte) nomes.add(tema.selo.arte);
  if (tema.charadas?.arte) nomes.add(tema.charadas.arte);
  for (const c of tema.roteiro?.cenas ?? []) if (c.arte) nomes.add(c.arte);
  for (const c of tema.mundo?.construcoes ?? []) nomes.add(c.arte);
  for (const m of tema.mundo?.moradores ?? []) {
    nomes.add(m.arte);
    if (m.arteFeliz) nomes.add(m.arteFeliz);
  }
  if (tema.abertura.seletor) nomes.add(tema.abertura.seletor.arte);
  for (const i of tema.closet?.itens ?? []) if (i.arte) nomes.add(i.arte);
  for (const b of tema.bichinhos?.artes ?? []) {
    nomes.add(b.arte);
    if (b.feliz) nomes.add(b.feliz);
  }
  return [...nomes].sort();
}

export async function validarTemaLocal(avaliador: string, baseDir: string = process.cwd()): Promise<ValidacaoDoTema> {
  const erros: string[] = [];
  const avisos: string[] = [];
  if (!AVALIADOR_RE.test(avaliador)) {
    return { ok: false, pasta: "", existe: false, erros: ["avaliador fora do formato"], avisos, carregado: neutro() };
  }
  const pasta = path.join(baseDir, PASTA_DOS_TEMAS, avaliador);
  let bruto: string;
  try {
    bruto = await fs.readFile(path.join(pasta, "tema.json"), "utf8");
  } catch (err) {
    const semArquivo = (err as NodeJS.ErrnoException).code === "ENOENT";
    return {
      ok: semArquivo,
      pasta,
      existe: false,
      erros: semArquivo ? [] : [`não deu para ler tema.json: ${(err as Error).message}`],
      avisos: semArquivo ? ["sem tema local: vale o tema neutro"] : [],
      carregado: neutro(),
    };
  }
  let json: unknown;
  try {
    json = JSON.parse(bruto);
  } catch {
    return { ok: false, pasta, existe: true, erros: ["tema.json não é JSON válido"], avisos, carregado: neutro() };
  }
  const lido = temaSchema.safeParse(json);
  if (!lido.success) {
    for (const i of lido.error.issues.slice(0, 12)) erros.push(`${i.path.join(".") || "raiz"}: ${i.message}`);
    return { ok: false, pasta, existe: true, erros, avisos, carregado: neutro() };
  }
  const tema = lido.data;

  // Referências internas: figurinha citada precisa existir; casa com cores próprias.
  const ids = new Set(tema.figurinhas.map((f) => f.id));
  const citadas = [
    ...Object.values(tema.eventos).map((r) => r?.figurinha),
    ...tema.marcos.map((m) => m.reacao.figurinha),
    tema.pausa?.reacao?.figurinha,
    ...(tema.bichinhos?.figurinhas.map((f) => f.figurinha) ?? []),
    tema.paraquedas?.figurinha,
    ...(tema.closet?.itens.map((i) => i.figurinha) ?? []),
    tema.caneca?.conquista?.figurinha,
    ...(tema.caneca?.conquista?.exige.figurinhas ?? []),
    tema.caneta?.selo.figurinha,
    tema.charadas?.figurinha,
    tema.charadas?.figurinhaTodas,
  ].filter((x): x is string => Boolean(x));
  for (const id of citadas) if (!ids.has(id)) erros.push(`figurinha "${id}" citada mas não definida em "figurinhas"`);

  // Charadas: duas no mesmo ponto não quebram nada, mas a segunda só aparece na carta seguinte.
  const pontos = new Map<number, string>();
  for (const c of tema.charadas?.itens ?? []) {
    const antes = pontos.get(c.depoisDe);
    if (antes) {
      avisos.push(
        `charadas "${antes}" e "${c.id}" têm o mesmo depoisDe (${c.depoisDe}): a segunda aparece na carta seguinte`,
      );
    } else pontos.set(c.depoisDe, c.id);
  }

  if (tema.jornal) {
    for (const m of marcadoresDesconhecidos(tema.jornal)) {
      avisos.push(`jornal: marcador {${m}} desconhecido (na tela ele some)`);
    }
  }

  // Artes: as do tema local por cima das neutras.
  const artes = artesNeutras();
  let arquivos: string[] = [];
  try {
    arquivos = (await fs.readdir(path.join(pasta, "arte"))).filter((f) => f.endsWith(".svg")).slice(0, ARTE_MAX * 2);
  } catch {
    avisos.push("sem pasta arte/: só as artes neutras");
  }
  for (const arquivo of arquivos) {
    const nome = arquivo.replace(/\.svg$/, "");
    if (!/^[a-z0-9-]{1,40}$/.test(nome)) {
      avisos.push(`arte/${arquivo}: nome fora do formato (letras minúsculas, números e hífen), ignorada`);
      continue;
    }
    const conteudo = await fs.readFile(path.join(pasta, "arte", arquivo), "utf8");
    const saneado = sanearSvg(conteudo);
    if (!saneado) {
      erros.push(`arte/${arquivo}: SVG recusado (sem <svg> raiz, acima de 64 KB ou malformado)`);
      continue;
    }
    if (saneado.svg.length < conteudo.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").length * 0.5) {
      avisos.push(`arte/${arquivo}: muita coisa saiu no saneamento (script, link, estilo?); confira o desenho`);
    }
    artes[nome] = saneado;
  }
  for (const nome of artesUsadas(tema)) {
    if (!artes[nome]) avisos.push(`arte "${nome}" usada pelo tema mas não existe (nem em arte/ nem entre as neutras)`);
  }
  const ok = erros.length === 0;
  return { ok, pasta, existe: true, erros, avisos, carregado: ok ? { tema, artes, origem: "local" } : neutro() };
}

/** O tema para a tela: o local quando válido, senão o neutro. Nunca lança. */
export async function carregarTema(avaliador: string, baseDir?: string): Promise<TemaCarregado> {
  try {
    return (await validarTemaLocal(avaliador, baseDir)).carregado;
  } catch {
    return neutro();
  }
}
