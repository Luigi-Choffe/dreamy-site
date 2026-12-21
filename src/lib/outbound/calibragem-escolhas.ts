import { REGRAS_CARTA } from "./regras-carta";
import { comLapide, semLapide } from "./calibragem-lapides";
import type { Letter, LetterEscolhaRapida, LetterVeredito } from "./types";

/**
 * Escolhas rápidas do Calibrador, modo carta única (calibragem-04, guia v4):
 * "Qual assunto você abriria?" (uma das três `assuntosAlternativos` ou
 * "nenhum") e "qual das ideias você preferiria" (índice em `ideias`). Um toque,
 * gravado por avaliador em `Letter.escolhasRapidas[avaliador]`, como os
 * vereditos. PURO e sem nada de servidor: a tela também importa.
 *
 * Não muda `status`, texto nem hash: gosto não é aprovação de envio.
 */

export type EstiloDeAssunto = (typeof REGRAS_CARTA.estilosDeAssunto)[number];
export type CampoDeEscolha = "assunto" | "ideia";

export interface OperacaoDeEscolha {
  letterId: string;
  campo: CampoDeEscolha;
  /** assunto: 0, 1, 2 ou "nenhum"; ideia: índice em `ideias`. null desfaz este campo. */
  valor: number | "nenhum" | null;
}

/** Valida o que veio da tela. Mensagens acionáveis em pt-BR. */
export function validarOperacaoDeEscolha(raw: unknown): OperacaoDeEscolha {
  if (!raw || typeof raw !== "object") throw new Error("Escolha fora do formato. Recarregue a página.");
  const { letterId, campo, valor } = raw as Record<string, unknown>;
  if (typeof letterId !== "string" || letterId.trim() === "" || letterId.length > 120) {
    throw new Error("Escolha sem carta. Recarregue a página.");
  }
  if (campo !== "assunto" && campo !== "ideia") throw new Error('Escolha desconhecida: use "assunto" ou "ideia".');
  if (valor === null) return { letterId, campo, valor: null };
  if (campo === "assunto") {
    if (valor === "nenhum" || valor === 0 || valor === 1 || valor === 2) return { letterId, campo, valor };
    throw new Error('Assunto escolhido fora da lista: use 1, 2, 3 ou "nenhum".');
  }
  if (typeof valor === "number" && Number.isInteger(valor) && valor >= 0 && valor < 3) {
    return { letterId, campo, valor };
  }
  throw new Error("Ideia escolhida fora da lista.");
}

export class EscolhaRecusada extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "EscolhaRecusada";
  }
}

/**
 * Grava (ou desfaz) uma escolha na carta. Recusa carta inexistente e índice que
 * a carta não tem (lote reimportado com a tela aberta).
 */
export function aplicarEscolhaRapida(
  letters: readonly Letter[],
  op: OperacaoDeEscolha,
  ctx: { avaliador: string; por: string; em: string },
): { rows: Letter[]; letter: Letter } {
  const i = letters.findIndex((l) => l.id === op.letterId);
  if (i < 0) throw new EscolhaRecusada("A carta não existe mais: o lote deve ter sido importado de novo. Recarregue.");
  const letter = letters[i] as Letter;
  if (op.valor !== null) {
    if (op.campo === "assunto" && op.valor !== "nenhum" && !letter.assuntosAlternativos?.[op.valor]) {
      throw new EscolhaRecusada("Esta carta não tem esse assunto alternativo. Recarregue a página.");
    }
    if (op.campo === "ideia" && (typeof op.valor !== "number" || !letter.ideias?.[op.valor])) {
      throw new EscolhaRecusada("Esta carta não tem essa ideia. Recarregue a página.");
    }
  }
  const atual: Partial<LetterEscolhaRapida> = { ...(letter.escolhasRapidas?.[ctx.avaliador] ?? {}) };
  if (op.valor === null) delete atual[op.campo];
  else if (op.campo === "assunto") atual.assunto = op.valor as LetterEscolhaRapida["assunto"];
  else atual.ideia = op.valor as number;
  const escolhas = { ...(letter.escolhasRapidas ?? {}) };
  if (atual.assunto === undefined && atual.ideia === undefined) delete escolhas[ctx.avaliador];
  else
    escolhas[ctx.avaliador] = {
      ...(atual.assunto !== undefined ? { assunto: atual.assunto } : {}),
      ...(atual.ideia !== undefined ? { ideia: atual.ideia } : {}),
      em: ctx.em,
      por: ctx.por,
    };
  const semAsDele = escolhas[ctx.avaliador] === undefined;
  const nova: Letter = semAsDele
    ? letter.escolhasRapidas?.[ctx.avaliador]
      ? comLapide({ ...letter }, ctx.avaliador, "escolhas", ctx.em)
      : { ...letter }
    : semLapide({ ...letter }, ctx.avaliador, "escolhas");
  if (Object.keys(escolhas).length > 0) nova.escolhasRapidas = escolhas;
  else delete nova.escolhasRapidas;
  const rows = [...letters];
  rows[i] = nova;
  return { rows, letter: nova };
}

/* ─── Leitura para o `aprender` ───────────────────────────────────────────── */

export interface ResumoDasEscolhas {
  /** Cartas com as três alternativas em que este avaliador escolheu um assunto. */
  assuntos: { total: number; porEstilo: Record<EstiloDeAssunto | "nenhum", number> };
  /** Cartas com ideias em que este avaliador marcou a preferida. */
  ideias: { total: number; igualAoNix: number; outra: number };
}

function estiloDe(indice: 0 | 1 | 2 | "nenhum"): EstiloDeAssunto | "nenhum" {
  return indice === "nenhum" ? "nenhum" : REGRAS_CARTA.estilosDeAssunto[indice];
}

export function resumoDasEscolhas(
  letters: ReadonlyArray<Pick<Letter, "escolhasRapidas" | "assuntosAlternativos" | "ideias">>,
  avaliador: string,
): ResumoDasEscolhas {
  const porEstilo = { pessoal: 0, curioso: 0, gatilho: 0, nenhum: 0 };
  let assuntos = 0;
  const ideias = { total: 0, igualAoNix: 0, outra: 0 };
  for (const l of letters) {
    const e = l.escolhasRapidas?.[avaliador];
    if (!e) continue;
    if (e.assunto !== undefined && (l.assuntosAlternativos?.length ?? 0) > 0) {
      assuntos += 1;
      porEstilo[estiloDe(e.assunto)] += 1;
    }
    if (e.ideia !== undefined && l.ideias?.[e.ideia]) {
      ideias.total += 1;
      if (l.ideias[e.ideia]?.escolhida) ideias.igualAoNix += 1;
      else ideias.outra += 1;
    }
  }
  return { assuntos: { total: assuntos, porEstilo }, ideias };
}

const pct = (n: number, d: number) => (d === 0 ? "0%" : `${Math.round((n / d) * 100)}%`);

/** Texto para o terminal (`pnpm outbound:cartas aprender`). Vazio quando não há escolha nenhuma. */
export function relatorioDasEscolhas(r: ResumoDasEscolhas): string {
  if (r.assuntos.total === 0 && r.ideias.total === 0) return "";
  const linhas = ["", "Assunto e ideia (guia v4, provisório até a calibragem final):"];
  if (r.assuntos.total > 0) {
    const { pessoal, curioso, gatilho, nenhum } = r.assuntos.porEstilo;
    linhas.push(
      `  Qual assunto abriria, em ${r.assuntos.total} ${r.assuntos.total === 1 ? "carta" : "cartas"}: pessoal ${pessoal}, curioso ${curioso}, gatilho ${gatilho}, nenhum ${nenhum}.`,
    );
  }
  if (r.ideias.total > 0) {
    linhas.push(
      `  Ideia preferida em ${r.ideias.total} ${r.ideias.total === 1 ? "carta" : "cartas"}: a mesma do NIX em ${r.ideias.igualAoNix} (${pct(r.ideias.igualAoNix, r.ideias.total)}), outra em ${r.ideias.outra}.`,
    );
  }
  return linhas.join("\n");
}

/* ─── Comparação entre duas pessoas (`--comparar`) ────────────────────────── */

export interface Concordancia {
  comparadas: number;
  concordam: number;
}

export interface ComparacaoDeEscolhas {
  avaliadores: [string, string];
  assuntos: Concordancia;
  ideias: Concordancia;
  /** Estilo escolhido por cada um, só nas cartas em que os dois escolheram assunto. */
  estilos: Record<string, Record<EstiloDeAssunto | "nenhum", number>>;
}

/** Quantas vezes os dois deram a mesma resposta, entre os itens em que os dois responderam. */
export function concordancia<T>(pares: ReadonlyArray<readonly [T | undefined, T | undefined]>): Concordancia {
  let comparadas = 0;
  let concordam = 0;
  for (const [a, b] of pares) {
    if (a === undefined || b === undefined) continue;
    comparadas += 1;
    if (a === b) concordam += 1;
  }
  return { comparadas, concordam };
}

export function compararEscolhas(
  letters: ReadonlyArray<Pick<Letter, "escolhasRapidas" | "assuntosAlternativos" | "ideias">>,
  [a, b]: [string, string],
): ComparacaoDeEscolhas {
  const vazio = () => ({ pessoal: 0, curioso: 0, gatilho: 0, nenhum: 0 });
  const estilos = { [a]: vazio(), [b]: vazio() };
  for (const l of letters) {
    const ea = l.escolhasRapidas?.[a]?.assunto;
    const eb = l.escolhasRapidas?.[b]?.assunto;
    if (ea === undefined || eb === undefined) continue;
    estilos[a]![estiloDe(ea)] += 1;
    estilos[b]![estiloDe(eb)] += 1;
  }
  return {
    avaliadores: [a, b],
    assuntos: concordancia(letters.map((l) => [l.escolhasRapidas?.[a]?.assunto, l.escolhasRapidas?.[b]?.assunto])),
    ideias: concordancia(letters.map((l) => [l.escolhasRapidas?.[a]?.ideia, l.escolhasRapidas?.[b]?.ideia])),
    estilos,
  };
}

export function relatorioDaComparacaoDeEscolhas(c: ComparacaoDeEscolhas, rotulo: (n: string) => string): string {
  if (c.assuntos.comparadas === 0 && c.ideias.comparadas === 0) return "";
  const [a, b] = c.avaliadores;
  const linhas = ["", `Assunto e ideia, ${rotulo(a)} x ${rotulo(b)} (guia v4):`];
  if (c.assuntos.comparadas > 0) {
    linhas.push(
      `  Mesmo assunto em ${c.assuntos.concordam} de ${c.assuntos.comparadas} cartas (${pct(c.assuntos.concordam, c.assuntos.comparadas)}).`,
    );
    for (const nome of [a, b]) {
      const e = c.estilos[nome]!;
      linhas.push(
        `  ${rotulo(nome)}: pessoal ${e.pessoal}, curioso ${e.curioso}, gatilho ${e.gatilho}, nenhum ${e.nenhum}.`,
      );
    }
  }
  if (c.ideias.comparadas > 0) {
    linhas.push(
      `  Mesma ideia preferida em ${c.ideias.concordam} de ${c.ideias.comparadas} cartas (${pct(c.ideias.concordam, c.ideias.comparadas)}).`,
    );
  }
  return linhas.join("\n");
}

/* ─── Tela final do Calibrador (carta única) ──────────────────────────────── */

export interface ConcordanciaDaRodada {
  vereditos: Concordancia;
  assuntos: Concordancia;
}

/** O que a tela final mostra: concordância de veredito e de assunto entre quem avalia e a outra pessoa. */
export function concordanciaDaRodada(
  cartas: ReadonlyArray<{
    id: string;
    meu?: { veredito?: LetterVeredito; assunto?: LetterEscolhaRapida["assunto"] };
    outro?: { veredito?: LetterVeredito; assunto?: LetterEscolhaRapida["assunto"] };
  }>,
): ConcordanciaDaRodada {
  return {
    vereditos: concordancia(cartas.map((c) => [c.meu?.veredito, c.outro?.veredito])),
    assuntos: concordancia(cartas.map((c) => [c.meu?.assunto, c.outro?.assunto])),
  };
}
