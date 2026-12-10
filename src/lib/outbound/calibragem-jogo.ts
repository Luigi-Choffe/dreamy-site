import { rotuloAtributo, rotuloValor } from "./calibragem";
import type { EscolhaDeParEntrada, LadoDoPar, VencedoraDoPar } from "./calibragem-pares";
import type { EstadoDoRosto } from "./mork-fala";
import type { LetterMarcaFrase } from "./types";

/**
 * O jogo do Calibrador por pares (pedido do Luigi, 2026-12-09: "deixe mais
 * gamificado para ela ficar feliz"). Tudo aqui é PURO e sai só das escolhas já
 * gravadas (vencedora, frases marcadas, comentário): recarregar a página
 * devolve o mesmo placar, os mesmos carimbos e a mesma jornada, sem coluna nova.
 *
 * Regra de ouro: nada premia pressa. Não há relógio em lugar nenhum. Escolher
 * vale pouco; marcar frase vale mais; comentar vale mais ainda, porque é o
 * sinal que mais ensina o redator.
 *
 * A fala do MORK (`falaDoMork`) comenta o que a pessoa ACABOU de fazer, com o
 * conteúdo real do par (a diferença de propósito entre A e B, a frase marcada,
 * o padrão acumulado). Determinística: a variedade vem de um contador, não de
 * sorteio. Nunca cita a escolha de outro avaliador (viés): a comparação só
 * aparece no fim do lote, fora daqui.
 */

// ─── Entrada ─────────────────────────────────────────────────────────────────

export interface LadoDoJogo {
  assunto: string;
  /** Rótulo de quem escreveu ("curtissima", "com-caso-galpao"). Só o MORK usa, e só depois da escolha. */
  variante?: string;
  atributos?: Record<string, string>;
}

export interface ParDoJogo {
  chave: string;
  A: LadoDoJogo;
  B: LadoDoJogo;
}

export type EscolhasDoJogo = Readonly<Record<string, EscolhaDeParEntrada | undefined>>;

// ─── Pontos ──────────────────────────────────────────────────────────────────

export const PONTOS = {
  /** Escolher A, B ou nenhuma. */
  escolha: 10,
  /** Cada frase marcada (ruim ou boa). */
  frase: 15,
  /** Teto de frases que pontuam por par: marcar tudo não vira estratégia. */
  frasesPorPar: 6,
  /** Comentário com pelo menos `palavrasDeComentario` palavras. */
  comentario: 40,
  /** Comentário mais curto que isso. */
  comentarioCurto: 15,
  palavrasDeComentario: 5,
  /** Bônus de sequência: por par seguido com frase marcada, a partir do segundo. */
  sequencia: 5,
  sequenciaTeto: 20,
} as const;

export interface PontosDoPar {
  escolha: number;
  frases: number;
  comentario: number;
  sequencia: number;
  total: number;
}

function palavras(texto: string | undefined): number {
  const t = (texto ?? "").trim();
  return t === "" ? 0 : t.split(/\s+/).length;
}

function frasesDa(
  e: EscolhaDeParEntrada | undefined,
): Array<{ lado: LadoDoPar; frase: string; marca: LetterMarcaFrase }> {
  if (!e) return [];
  const out: Array<{ lado: LadoDoPar; frase: string; marca: LetterMarcaFrase }> = [];
  for (const lado of ["A", "B"] as const) for (const f of e.frases?.[lado] ?? []) out.push({ lado, ...f });
  return out;
}

export function pontosDoPar(e: EscolhaDeParEntrada | undefined, posicaoNaSequencia = 0): PontosDoPar {
  if (!e) return { escolha: 0, frases: 0, comentario: 0, sequencia: 0, total: 0 };
  const escolha = PONTOS.escolha;
  const frases = Math.min(frasesDa(e).length, PONTOS.frasesPorPar) * PONTOS.frase;
  const n = palavras(e.comentario);
  const comentario = n === 0 ? 0 : n >= PONTOS.palavrasDeComentario ? PONTOS.comentario : PONTOS.comentarioCurto;
  const sequencia =
    posicaoNaSequencia >= 2 ? Math.min((posicaoNaSequencia - 1) * PONTOS.sequencia, PONTOS.sequenciaTeto) : 0;
  return { escolha, frases, comentario, sequencia, total: escolha + frases + comentario + sequencia };
}

// ─── Jornada ─────────────────────────────────────────────────────────────────

export type IdDaEtapa = "rascunho" | "revisao" | "prova" | "impresso";

export interface Etapa {
  id: IdDaEtapa;
  nome: string;
  /** Pares escolhidos para chegar aqui. */
  aPartirDe: number;
}

/** Rascunho, revisão, prova final e impresso: marcos em 0, 1/3, 2/3 e no fim do lote. */
export function etapasDaJornada(total: number): Etapa[] {
  const t = Math.max(1, total);
  return [
    { id: "rascunho", nome: "Rascunho", aPartirDe: 0 },
    { id: "revisao", nome: "Revisão", aPartirDe: Math.max(1, Math.ceil(t / 3)) },
    { id: "prova", nome: "Prova final", aPartirDe: Math.max(1, Math.ceil((2 * t) / 3)) },
    { id: "impresso", nome: "Impresso", aPartirDe: t },
  ];
}

export function etapaAtual(escolhidos: number, total: number): Etapa {
  const etapas = etapasDaJornada(total);
  let atual = etapas[0] as Etapa;
  for (const e of etapas) if (escolhidos >= e.aPartirDe) atual = e;
  return atual;
}

// ─── Conquistas ──────────────────────────────────────────────────────────────

export type IdDaConquista =
  | "primeiro-risco"
  | "caneta-vermelha"
  | "marca-texto"
  | "olho-clinico"
  | "nenhuma-serve"
  | "nota-na-margem"
  | "parecer"
  | "pente-fino"
  | "editora-chefe";

export interface Conquista {
  id: IdDaConquista;
  /** Nome no feminino e no masculino (só muda onde precisa). */
  nome: { f: string; m: string; /** Versão com piscadela, só para a Alicia. */ alicia?: string };
  /** Como ganhar, na lista de carimbos. */
  como: string;
  /** Uma linha quando o carimbo bate. */
  porque: string;
}

export const CONQUISTAS: readonly Conquista[] = [
  {
    id: "primeiro-risco",
    nome: { f: "Primeiro risco", m: "Primeiro risco" },
    como: "Marque a primeira frase.",
    porque: "A primeira frase marcada. É assim que o redator aprende.",
  },
  {
    id: "caneta-vermelha",
    nome: { f: "Caneta vermelha", m: "Caneta vermelha", alicia: "Feitiço Reparo" },
    como: "Marque 10 frases como ruins.",
    porque: "Dez frases ruins que o redator não vai repetir.",
  },
  {
    id: "marca-texto",
    nome: { f: "Marca-texto", m: "Marca-texto", alicia: "Coração de amizade" },
    como: "Marque 5 frases como boas.",
    porque: "Elogio também ensina: agora ele sabe o que manter.",
  },
  {
    id: "olho-clinico",
    nome: { f: "Olho clínico", m: "Olho clínico", alicia: "Auditoria sem ressalva" },
    como: "Marque uma frase boa e uma ruim no mesmo par.",
    porque: "Separou o joio do trigo dentro do mesmo par.",
  },
  {
    id: "nenhuma-serve",
    nome: { f: "Nenhuma serve, e daí?", m: "Nenhuma serve, e daí?" },
    como: "Reprove as duas cartas de um par.",
    porque: "Coragem de dizer que as duas não prestam.",
  },
  {
    id: "nota-na-margem",
    nome: { f: "Nota na margem", m: "Nota na margem" },
    como: "Deixe 5 comentários de 5 palavras ou mais.",
    porque: "Cinco notas na margem. É o sinal que mais ensina.",
  },
  {
    id: "parecer",
    nome: { f: "Parecer de redatora", m: "Parecer de redator" },
    como: "Escreva um comentário de 25 palavras ou mais.",
    porque: "Um parecer de verdade, com começo, meio e fim.",
  },
  {
    id: "pente-fino",
    nome: { f: "Pente fino", m: "Pente fino", alicia: "Golpe especial" },
    como: "Marque frase em 5 pares seguidos.",
    porque: "Cinco pares seguidos lidos frase a frase.",
  },
  {
    id: "editora-chefe",
    nome: { f: "Editora-chefe", m: "Editor-chefe" },
    como: "Escolha todos os pares do lote.",
    porque: "Lote fechado, do rascunho ao impresso.",
  },
];

/** Quem é tratado no feminino nos nomes dos carimbos. Fora da lista: feminino (a redatora é o foco). */
const MASCULINO = new Set(["luigi"]);

/** Quem ganha as piscadelas (nomes de carimbo e falas com alusão): a Alicia, redatora convidada. */
export const AVALIADORA_DAS_PISCADELAS = "alicia";

/** Corações de amizade com o MORK (0 a 10): sobem com frase marcada e, mais, com comentário. */
export function coracoesDeAmizade(
  p: Pick<Placar, "frasesRuins" | "frasesBoas" | "comentariosLongos" | "comentarios">,
): number {
  const pontos = p.frasesRuins + p.frasesBoas + 2 * p.comentarios + p.comentariosLongos;
  return Math.min(10, Math.floor(pontos / 3));
}

export function nomeDaConquista(c: Pick<Conquista, "nome">, avaliador: string): string {
  if (avaliador === AVALIADORA_DAS_PISCADELAS && c.nome.alicia) return c.nome.alicia;
  return MASCULINO.has(avaliador) ? c.nome.m : c.nome.f;
}

export function conquistaPorId(id: IdDaConquista): Conquista {
  return CONQUISTAS.find((c) => c.id === id) as Conquista;
}

// ─── Placar ──────────────────────────────────────────────────────────────────

export interface Placar {
  total: number;
  escolhidos: number;
  pontos: number;
  porPar: Record<string, PontosDoPar>;
  venceuA: number;
  venceuB: number;
  nenhuma: number;
  frasesRuins: number;
  frasesBoas: number;
  /** Pares com comentário (qualquer tamanho). */
  comentarios: number;
  /** Comentários com `PONTOS.palavrasDeComentario` palavras ou mais. */
  comentariosLongos: number;
  maiorComentario: number;
  /** Pares seguidos com frase marcada, terminando no último par escolhido (na ordem da tela). */
  sequenciaAtual: number;
  maiorSequencia: number;
  olhoClinico: boolean;
  conquistas: IdDaConquista[];
  etapa: Etapa;
  /** O par com mais frases marcadas (desempate: o de comentário mais longo). */
  maisTrabalhoso?: { chave: string; indice: number; frases: number };
}

/** `pares` na ordem da tela deste avaliador. */
export function placarDoJogo(pares: readonly ParDoJogo[], salvas: EscolhasDoJogo): Placar {
  const p: Placar = {
    total: pares.length,
    escolhidos: 0,
    pontos: 0,
    porPar: {},
    venceuA: 0,
    venceuB: 0,
    nenhuma: 0,
    frasesRuins: 0,
    frasesBoas: 0,
    comentarios: 0,
    comentariosLongos: 0,
    maiorComentario: 0,
    sequenciaAtual: 0,
    maiorSequencia: 0,
    olhoClinico: false,
    conquistas: [],
    etapa: etapaAtual(0, pares.length),
  };
  let corrida = 0;
  let melhor: { chave: string; indice: number; frases: number; comentario: number } | undefined;
  pares.forEach((par, indice) => {
    const e = salvas[par.chave];
    if (!e) {
      corrida = 0;
      return;
    }
    p.escolhidos += 1;
    if (e.vencedora === "A") p.venceuA += 1;
    else if (e.vencedora === "B") p.venceuB += 1;
    else p.nenhuma += 1;
    const frases = frasesDa(e);
    const ruins = frases.filter((f) => f.marca === "ruim").length;
    p.frasesRuins += ruins;
    p.frasesBoas += frases.length - ruins;
    if (ruins > 0 && ruins < frases.length) p.olhoClinico = true;
    const n = palavras(e.comentario);
    if (n > 0) p.comentarios += 1;
    if (n >= PONTOS.palavrasDeComentario) p.comentariosLongos += 1;
    p.maiorComentario = Math.max(p.maiorComentario, n);
    corrida = frases.length > 0 ? corrida + 1 : 0;
    p.sequenciaAtual = corrida;
    p.maiorSequencia = Math.max(p.maiorSequencia, corrida);
    const pts = pontosDoPar(e, corrida);
    p.porPar[par.chave] = pts;
    p.pontos += pts.total;
    if (
      frases.length > 0 &&
      (!melhor || frases.length > melhor.frases || (frases.length === melhor.frases && n > melhor.comentario))
    ) {
      melhor = { chave: par.chave, indice, frases: frases.length, comentario: n };
    }
  });
  p.etapa = etapaAtual(p.escolhidos, p.total);
  if (melhor) p.maisTrabalhoso = { chave: melhor.chave, indice: melhor.indice, frases: melhor.frases };

  const marcadas = p.frasesRuins + p.frasesBoas;
  const ganhou: Record<IdDaConquista, boolean> = {
    "primeiro-risco": marcadas >= 1,
    "caneta-vermelha": p.frasesRuins >= 10,
    "marca-texto": p.frasesBoas >= 5,
    "olho-clinico": p.olhoClinico,
    "nenhuma-serve": p.nenhuma >= 1,
    "nota-na-margem": p.comentariosLongos >= 5,
    parecer: p.maiorComentario >= 25,
    "pente-fino": p.maiorSequencia >= 5,
    "editora-chefe": p.total > 0 && p.escolhidos >= p.total,
  };
  p.conquistas = CONQUISTAS.filter((c) => ganhou[c.id]).map((c) => c.id);
  return p;
}

/** Carimbos que entraram entre dois placares, na ordem da lista. */
export function conquistasNovas(antes: Placar, depois: Placar): IdDaConquista[] {
  const tinha = new Set(antes.conquistas);
  return depois.conquistas.filter((id) => !tinha.has(id));
}

// ─── O que o par testa ───────────────────────────────────────────────────────

export interface ValorDoEixo {
  /** Chave estável para contar preferência ("curtissima", "com-caso"). */
  chave: string;
  /** Como o MORK chama a carta: "a curtíssima", "a que abre pelo caso". */
  nome: string;
  /** O que fica anotado quando esta vence: "menos é mais". */
  licao: string;
}

export interface EixoDoPar {
  /** "tamanho", "caso", "abertura", "pedido", "tom" ou o atributo que difere. */
  eixo: string;
  /** "o tamanho", "o tom": para "No tom, você já foi dos dois lados". */
  rotulo: string;
  A: ValorDoEixo;
  B: ValorDoEixo;
}

const DO_CASO: Record<string, string> = {
  imobiliaria: "da imobiliária",
  calculadora: "da calculadora",
  galpao: "do galpão",
};

const PEDIDOS: Record<string, { nome: string; licao: string }> = {
  "30-minutos": { nome: "a que pede 30 minutos", licao: "pedido concreto, com tempo na mesa" },
  "dois-dias": { nome: "a que propõe dois dias", licao: "data na mesa facilita o sim" },
  interesse: { nome: "a que só pergunta se interessa", licao: "pergunta leve abre mais porta" },
};

function valorDaVariante(variante: string | undefined): (ValorDoEixo & { eixo: string; rotulo: string }) | null {
  const v = (variante ?? "").toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").trim();
  if (!v) return null;
  if (/curtissim/.test(v))
    return { eixo: "tamanho", rotulo: "o tamanho", chave: "curtissima", nome: "a curtíssima", licao: "menos é mais" };
  if (v === "curta" || v === "media" || v === "longa") {
    const nome = v === "media" ? "a média" : `a ${v}`;
    return { eixo: "tamanho", rotulo: "o tamanho", chave: v, nome, licao: "um respiro a mais também ajuda" };
  }
  if (/^sem-caso/.test(v) || /^sem-prova/.test(v))
    return {
      eixo: "caso",
      rotulo: "o caso",
      chave: "sem-caso",
      nome: "a sem caso",
      licao: "o fato sozinho segura a carta",
    };
  const comCaso = /^com-(?:caso|prova)(?:-(.+))?$/.exec(v);
  if (comCaso) {
    const qual = comCaso[1] ? (DO_CASO[comCaso[1]] ?? `de ${comCaso[1].replace(/-/g, " ")}`) : "";
    return {
      eixo: "caso",
      rotulo: "o caso",
      chave: "com-caso",
      nome: qual ? `a com o caso ${qual}` : "a com caso",
      licao: "prova de cliente parecido pesa",
    };
  }
  if (/abre-pelo-fato/.test(v))
    return {
      eixo: "abertura",
      rotulo: "a abertura",
      chave: "fato",
      nome: "a que abre pelo fato",
      licao: "o gancho vem primeiro",
    };
  if (/abre-pelo-caso/.test(v))
    return {
      eixo: "abertura",
      rotulo: "a abertura",
      chave: "caso",
      nome: "a que abre pelo caso",
      licao: "a prova abre a porta",
    };
  const pedido = /^pedido-(.+)$/.exec(v);
  if (pedido?.[1]) {
    const conhecido = PEDIDOS[pedido[1]];
    return {
      eixo: "pedido",
      rotulo: "o pedido",
      chave: pedido[1],
      nome: conhecido?.nome ?? `a do pedido ${pedido[1].replace(/-/g, " ")}`,
      licao: conhecido?.licao ?? "o jeito de pedir importa",
    };
  }
  if (/^calor/.test(v))
    return { eixo: "tom", rotulo: "o tom", chave: "caloroso", nome: "a calorosa", licao: "calor humano conta" };
  if (/^diret/.test(v)) return { eixo: "tom", rotulo: "o tom", chave: "direto", nome: "a direta", licao: "sem rodeio" };
  return null;
}

/**
 * A diferença de propósito do par. Primeiro pela `variante` (o rótulo de quem
 * escreveu é o que diz a intenção); sem ela, pelo primeiro atributo que difere.
 */
export function eixoDoPar(par: Pick<ParDoJogo, "A" | "B">): EixoDoPar | null {
  const a = valorDaVariante(par.A.variante);
  const b = valorDaVariante(par.B.variante);
  if (a && b && a.eixo === b.eixo && a.chave !== b.chave) {
    const { eixo, rotulo, ...va } = a;
    const { eixo: _e, rotulo: _r, ...vb } = b;
    return { eixo, rotulo, A: va, B: vb };
  }
  const atA = par.A.atributos ?? {};
  const atB = par.B.atributos ?? {};
  for (const k of [...new Set([...Object.keys(atA), ...Object.keys(atB)])].sort()) {
    const x = atA[k];
    const y = atB[k];
    if (x && y && x !== y) {
      const rotulo = rotuloAtributo(k).toLowerCase();
      const valor = (v: string): ValorDoEixo => ({
        chave: v,
        nome: `a de ${rotulo} ${rotuloValor(k, v)}`,
        licao: `${rotulo} ${rotuloValor(k, v)}`,
      });
      return {
        eixo: k,
        rotulo: `${k === "abertura" || k === "oferta" || k === "prova" ? "a" : "o"} ${rotulo}`,
        A: valor(x),
        B: valor(y),
      };
    }
  }
  return null;
}

// ─── Padrões acumulados ──────────────────────────────────────────────────────

export interface PreferenciaNoEixo {
  eixo: string;
  rotulo: string;
  chave: string;
  nome: string;
  licao: string;
  vitorias: number;
  /** Pares escolhidos (A ou B) que testavam este eixo. */
  confrontos: number;
}

/** Quantas vezes cada valor venceu no seu eixo (só pares com A ou B escolhido). */
export function preferenciasPorEixo(pares: readonly ParDoJogo[], salvas: EscolhasDoJogo): PreferenciaNoEixo[] {
  const porValor = new Map<string, PreferenciaNoEixo>();
  const confrontos = new Map<string, number>();
  for (const par of pares) {
    const e = salvas[par.chave];
    if (!e || e.vencedora === "nenhuma") continue;
    const eixo = eixoDoPar(par);
    if (!eixo) continue;
    confrontos.set(eixo.eixo, (confrontos.get(eixo.eixo) ?? 0) + 1);
    for (const lado of ["A", "B"] as const) {
      const v = eixo[lado];
      const k = `${eixo.eixo}|${v.chave}`;
      const atual = porValor.get(k) ?? { eixo: eixo.eixo, rotulo: eixo.rotulo, ...v, vitorias: 0, confrontos: 0 };
      if (lado === e.vencedora) atual.vitorias += 1;
      porValor.set(k, atual);
    }
  }
  return [...porValor.values()]
    .map((p) => ({ ...p, confrontos: confrontos.get(p.eixo) ?? 0 }))
    .sort((x, y) => y.vitorias - x.vitorias || x.confrontos - y.confrontos || x.chave.localeCompare(y.chave));
}

/** A preferência mais clara: venceu 2 vezes ou mais e em pelo menos 2 de cada 3 confrontos do eixo. */
export function preferenciaMaisClara(pares: readonly ParDoJogo[], salvas: EscolhasDoJogo): PreferenciaNoEixo | null {
  return preferenciasPorEixo(pares, salvas).find((p) => p.vitorias >= 2 && p.vitorias * 3 >= p.confrontos * 2) ?? null;
}

const PALAVRAS_VAZIAS = new Set(
  (
    "a o as os um uma uns umas de da do das dos em na no nas nos por para pra pro com sem que se e ou mas mais " +
    "muito muita como quando onde isso essa esse esta este aqui voce voces seu sua seus suas meu minha nosso nossa " +
    "eu ele ela eles elas tudo bem oi ola sobre entre ate depois antes tambem ja so nao sim foi ser ter tem estou " +
    "esta estao vai vou pode podemos faz fazer dele dela deles delas agora ainda cada qual quais algum alguma"
  ).split(" "),
);

function semAcento(s: string): string {
  return s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Palavras (5 letras ou mais, fora as vazias) que aparecem em 2 ou mais frases marcadas como ruins. */
export function palavrasCortadas(
  pares: readonly ParDoJogo[],
  salvas: EscolhasDoJogo,
): Array<{ palavra: string; frases: number }> {
  const conta = new Map<string, { palavra: string; frases: number }>();
  for (const par of pares) {
    for (const f of frasesDa(salvas[par.chave])) {
      if (f.marca !== "ruim") continue;
      const vistas = new Set<string>();
      for (const crua of f.frase.split(/[^\p{L}]+/u)) {
        const chave = semAcento(crua);
        if (chave.length < 5 || PALAVRAS_VAZIAS.has(chave) || vistas.has(chave)) continue;
        vistas.add(chave);
        const atual = conta.get(chave) ?? { palavra: crua.toLowerCase(), frases: 0 };
        atual.frases += 1;
        conta.set(chave, atual);
      }
    }
  }
  return [...conta.values()]
    .filter((x) => x.frases >= 2)
    .sort((a, b) => b.frases - a.frases || a.palavra.localeCompare(b.palavra));
}

// ─── Comparar com o outro avaliador (só na tela final) ──────────────────────

export interface Concordancia {
  /** Pares que o outro já escolheu. */
  outroEscolheu: number;
  /** Escolhidos pelos dois. */
  comparados: number;
  concordam: number;
  discordancias: Array<{ chave: string; indice: number; minha: VencedoraDoPar; dele: VencedoraDoPar }>;
}

/** `outras`: a escolha do outro avaliador já vista pelos lados A/B DESTA tela. */
export function concordancia(
  pares: readonly ParDoJogo[],
  salvas: EscolhasDoJogo,
  outras: Readonly<Record<string, VencedoraDoPar | undefined>>,
): Concordancia {
  const c: Concordancia = { outroEscolheu: 0, comparados: 0, concordam: 0, discordancias: [] };
  pares.forEach((par, indice) => {
    const dele = outras[par.chave];
    if (!dele) return;
    c.outroEscolheu += 1;
    const minha = salvas[par.chave]?.vencedora;
    if (!minha) return;
    c.comparados += 1;
    if (minha === dele) c.concordam += 1;
    else c.discordancias.push({ chave: par.chave, indice, minha, dele });
  });
  return c;
}

// ─── A fala do MORK ──────────────────────────────────────────────────────────

export type EventoDoJogo =
  | { tipo: "inicio" }
  | { tipo: "escolheu"; chave: string; vencedora: VencedoraDoPar }
  | { tipo: "desfez"; chave: string }
  | { tipo: "marcou"; chave: string; lado: LadoDoPar; frase: string; marca: LetterMarcaFrase | null }
  | { tipo: "comentou"; chave: string; texto: string }
  | { tipo: "avancou"; chave: string }
  | { tipo: "voltou"; chave: string };

export interface EntradaDaFalaDoJogo {
  evento: EventoDoJogo;
  /** Como o MORK chama quem avalia ("Alicia"). */
  nome: string;
  avaliador: string;
  /** Na ordem da tela. */
  pares: readonly ParDoJogo[];
  /** Escolhas DEPOIS do evento. */
  salvas: EscolhasDoJogo;
  antes: Placar;
  depois: Placar;
  /** Frases marcadas no par atual, mesmo antes de escolher (o rascunho da tela). */
  marcasDoPar?: Partial<Record<LadoDoPar, Record<string, LetterMarcaFrase>>>;
  /** Contador de falas: escolhe a variação sem sorteio. */
  seq: number;
  /** A última fala inteira: a nova nunca sai igual. */
  ultima?: string;
  /** Padrões já comentados (chaves devolvidas antes): cada um sai uma vez. */
  ditos?: readonly string[];
  /**
   * Piscadelas para a Alicia (pedido do Luigi): de vez em quando, uma fala com
   * alusão ao que ela gosta (banco e fintech, bruxaria de escola, fazendinha,
   * anime, roxo). Por alusão, nunca citação: uma a cada três falas, no máximo.
   */
  piscadelas?: boolean;
}

export interface FalaDoJogo {
  estado: EstadoDoRosto;
  frases: string[];
  /** Chave do padrão comentado nesta fala, para não repetir. */
  padrao?: string;
}

const MAIUSCULA = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const ORDINAL = [
  "",
  "Primeira",
  "Segunda",
  "Terceira",
  "Quarta",
  "Quinta",
  "Sexta",
  "Sétima",
  "Oitava",
  "Nona",
  "Décima",
];

/** Só o que a fonte de pixel do MORK desenha: aspas retas, reticências em pontos, nada de travessão. */
export function paraOTerminal(texto: string): string {
  return texto
    .replace(/[“”«»]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/…/g, "...")
    .replace(/[–—]/g, "-")
    .replace(/[^\p{L}\p{M}0-9 .,;:!?\-+=<>/%()"'_@#·]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Trecho curto de uma frase para citar entre aspas: até 5 palavras, sem pontuação final. */
export function trechoCurto(frase: string, maxPalavras = 5): string {
  const limpa = paraOTerminal(frase).replace(/^["']|["']$/g, "");
  const ps = limpa.split(" ").filter(Boolean);
  const corte = ps
    .slice(0, maxPalavras)
    .join(" ")
    .replace(/[.,;:!?]+$/, "");
  return ps.length > maxPalavras ? `${corte}...` : corte;
}

function escolhaVariada(opcoes: readonly string[], seq: number, ultima: string | undefined): string {
  const n = opcoes.length;
  for (let i = 0; i < n; i += 1) {
    const o = opcoes[(seq + i) % n] as string;
    if (o !== ultima) return o;
  }
  return opcoes[0] as string;
}

function ordinalDe(n: number): string | null {
  return n >= 2 && n < ORDINAL.length ? (ORDINAL[n] as string) : null;
}

/** A fala do MORK para o que acabou de acontecer. Nunca devolve a mesma fala duas vezes seguidas. */
export function falaDoMork(x: EntradaDaFalaDoJogo): FalaDoJogo {
  for (let i = 0; i < 4; i += 1) {
    const fala = falaUmaVez({ ...x, seq: x.seq + i });
    if (fala.frases.join(" ") !== x.ultima) return fala;
  }
  const fala = falaUmaVez(x);
  return { ...fala, frases: [fala.frases[0] as string, paraOTerminal(`Sigo anotando, ${x.nome}.`)] };
}

function falaUmaVez(x: EntradaDaFalaDoJogo): FalaDoJogo {
  const { evento, nome, avaliador, pares, salvas, antes, depois, seq } = x;
  const ditos = new Set(x.ditos ?? []);
  const indice = "chave" in evento ? pares.findIndex((p) => p.chave === evento.chave) : -1;
  const par = indice >= 0 ? pares[indice] : undefined;
  const faltam = Math.max(0, depois.total - depois.escolhidos);
  let estado: EstadoDoRosto = "ok";
  const linhas: string[] = [];
  let padrao: string | undefined;
  /** Uma a cada três falas pode piscar o olho; o resto é o MORK de sempre. */
  const pisca = x.piscadelas === true && seq % 3 === 1;
  const tema = (normais: readonly string[], piscadas: readonly string[]) =>
    escolhaVariada(pisca && piscadas.length > 0 ? piscadas : normais, seq, x.ultima);

  // 1. Carimbo novo fala mais alto que tudo; lote fechado, mais ainda.
  // O lote fecha no "Concluir" (não na escolha do último par: ainda dá para marcar frase nele).
  const fechou =
    evento.tipo === "avancou" && depois.total > 0 && depois.escolhidos >= depois.total && !ditos.has("fechou");
  if (fechou) padrao = "fechou";
  // O carimbo de lote completo bate junto com a festa do fim, não antes.
  const novas = conquistasNovas(antes, depois).filter((id) => id !== "editora-chefe" || fechou);
  if (fechou) {
    estado = "feliz";
    linhas.push(
      x.piscadelas
        ? `Malfeito feito. Lote impresso, ${nome}: ${depois.frasesRuins + depois.frasesBoas} frases marcadas viram regra do redator.`
        : escolhaVariada(
            [
              `Lote impresso, ${nome}. ${depois.frasesRuins + depois.frasesBoas} frases marcadas viram aula para o redator.`,
              `Fechou o lote, ${nome}. Do rascunho ao impresso, sem pular página.`,
              `Pronto, ${nome}. ${depois.total} pares lidos com calma. Obrigado de verdade.`,
            ],
            seq,
            x.ultima,
          ),
    );
  } else if (novas.length > 0) {
    estado = "feliz";
    const c = conquistaPorId(novas[0] as IdDaConquista);
    linhas.push(`Carimbo novo: ${nomeDaConquista(c, avaliador)}. ${c.porque}`);
  }

  // 2. O que acabou de acontecer, com o conteúdo do par.
  const acao = (): string | null => {
    switch (evento.tipo) {
      case "inicio":
        if (depois.total > 0 && depois.escolhidos >= depois.total)
          return x.piscadelas
            ? `Lote já impresso, ${nome}. Pode rever qualquer par: é só tocar num canteiro.`
            : `Lote completo, ${nome}. Para rever um par, toque no canteiro dele.`;
        if (depois.escolhidos === 0 && x.piscadelas)
          return `Uma coruja chegou, ${nome}: ${depois.total} pares esperando a sua caneta. Aqui não tem relógio.`;
        return depois.escolhidos === 0
          ? escolhaVariada(
              [
                `Oi, ${nome}. Sou o MORK. Cada frase que você marca vira aula para o redator.`,
                `Oi, ${nome}. Leia com calma: aqui não tem relógio, só caneta.`,
              ],
              seq,
              x.ultima,
            )
          : `De volta, ${nome}. Guardei tudo: faltam ${faltam} ${faltam === 1 ? "par" : "pares"}.`;
      case "voltou":
        return indice >= 0 ? `De volta ao par ${indice + 1}. Mudar de ideia também é revisão.` : null;
      case "desfez":
        estado = "pensando";
        return escolhaVariada(
          ["Escolha desfeita. Pode pensar de novo, eu espero.", "Apagado. Na dúvida, releia as duas em voz alta."],
          seq,
          x.ultima,
        );
      case "escolheu": {
        if (!par) return null;
        if (evento.vencedora === "nenhuma") {
          estado = "alerta";
          const n = depois.nenhuma;
          if (n <= 1)
            return tema(
              [
                "Nenhuma serve? Justo. Uma frase no comentário dizendo o que falta vale ouro.",
                "As duas reprovadas. Marque a frase que mais incomodou e eu levo o recado.",
              ],
              ["Crédito negado para as duas. Me conta no comentário o que faltou na proposta."],
            );
          const ord = ordinalDe(n);
          return `${ord ? `${ord} vez` : `${n} vezes`} que nenhuma serve. O redator vai ouvir isso, ${nome}.`;
        }
        const eixo = eixoDoPar(par);
        if (!eixo) {
          return escolhaVariada(
            [
              `Ficou com a ${evento.vencedora}. Se uma frase pesou na decisão, toque nela.`,
              `A ${evento.vencedora}, anotado. O porquê mora nas frases: marque as que decidiram.`,
            ],
            seq,
            x.ultima,
          );
        }
        const venceu = eixo[evento.vencedora];
        const pref = preferenciasPorEixo(pares, salvas).find((p) => p.eixo === eixo.eixo && p.chave === venceu.chave);
        const vitorias = pref?.vitorias ?? 1;
        const confrontos = pref?.confrontos ?? 1;
        if (vitorias >= 2 && vitorias === confrontos) {
          estado = "feliz";
          const ord = ordinalDe(vitorias);
          if (pisca) return `Conciliação fechada sem diferença: de novo ${venceu.nome}. Anotado: ${venceu.licao}.`;
          return `${ord ? `${ord} vez` : `${vitorias} vezes`} que você prefere ${venceu.nome}. Anotado: ${venceu.licao}.`;
        }
        if (confrontos >= 2 && vitorias < confrontos) {
          estado = "pensando";
          return escolhaVariada(
            [
              `Agora ${venceu.nome}. Em ${eixo.rotulo} você já foi dos dois lados: o contexto manda.`,
              `Hum, ${venceu.nome} desta vez. Em ${eixo.rotulo} não tem regra fixa, e isso também ensina.`,
            ],
            seq,
            x.ultima,
          );
        }
        return escolhaVariada(
          [
            `Ficou com ${venceu.nome}. Anotado: ${venceu.licao}.`,
            `${MAIUSCULA(venceu.nome)} venceu essa. Vou lembrar: ${venceu.licao}.`,
            `Escolha feita: ${venceu.nome}. Se uma frase decidiu, toque nela.`,
          ],
          seq,
          x.ultima,
        );
      }
      case "marcou": {
        const trecho = trechoCurto(evento.frase);
        const ehAssunto = par ? par[evento.lado].assunto.trim() === evento.frase.trim() : false;
        if (evento.marca === null) {
          estado = "pensando";
          return escolhaVariada(
            [`Desmarquei "${trecho}". Reler é metade do trabalho.`, `"${trecho}" voltou ao normal. Sem problema.`],
            seq,
            x.ultima,
          );
        }
        if (evento.marca === "boa") {
          estado = "feliz";
          const marcas = x.marcasDoPar ?? {};
          const temRuimNoPar = Object.values(marcas).some((m) => Object.values(m ?? {}).includes("ruim"));
          if (temRuimNoPar && !novas.includes("olho-clinico"))
            return `"${trecho}" fica. Uma boa e uma ruim no mesmo par: isso ensina em dobro.`;
          return tema(
            [
              `"${trecho}" fica. Elogio também ensina.`,
              `Marca-texto em "${trecho}". Vou pedir mais disso.`,
              `Boa, então: "${trecho}". Guardei como exemplo.`,
            ],
            [`Compliance aprovou essa frase: "${trecho}".`, `"${trecho}" ganhou um coração. Vou pedir mais disso.`],
          );
        }
        estado = "pensando";
        if (ehAssunto) return `Até o assunto? "${trecho}" anotado. Ele é a primeira coisa que o lead lê.`;
        if (/tudo bem\??$/i.test(evento.frase.trim())) return `"${trecho}" riscado. Abertura de mala direta, anotado.`;
        return tema(
          [
            `Riscado: "${trecho}". Vou ensinar o redator a fugir disso.`,
            `"${trecho}" vai para a caneta vermelha. Anotado.`,
            `Frase cortada: "${trecho}". O redator vai sentir.`,
          ],
          [`ROI desse corte: altíssimo. "${trecho}" saiu.`, `Feitiço de reparo em "${trecho}". Anotado.`],
        );
      }
      case "comentou": {
        estado = "feliz";
        const n = palavras(evento.texto);
        if (n >= 25) return `Um parecer de ${n} palavras. Isso é o que mais me ensina, ${nome}.`;
        if (n >= PONTOS.palavrasDeComentario)
          return tema(
            [
              "Nota na margem guardada. É o sinal que mais ensina.",
              "Comentário guardado, palavra por palavra.",
              "Anotei sua nota. O redator vai ler com atenção.",
            ],
            ["Comentário guardado. Nossa amizade ganhou mais um coração."],
          );
        return "Curtinho e guardado. Se quiser, me conta o porquê em mais uma linha.";
      }
      case "avancou": {
        const e = par ? salvas[par.chave] : undefined;
        const n = frasesDa(e).length;
        if (depois.etapa.id !== antes.etapa.id && depois.etapa.id !== "impresso") {
          estado = "feliz";
          if (x.piscadelas)
            return `Chegamos na ${depois.etapa.nome.toLowerCase()}. A plantação está crescendo: faltam ${faltam}.`;
          return `Chegamos na ${depois.etapa.nome.toLowerCase()}. Faltam ${faltam} ${faltam === 1 ? "par" : "pares"}.`;
        }
        if (depois.sequenciaAtual >= 3 && n > 0) {
          estado = "feliz";
          if (x.piscadelas)
            return depois.sequenciaAtual >= 5
              ? `Combo de ${depois.sequenciaAtual}! Arco de treinamento completo.`
              : `Power-up: ${depois.sequenciaAtual} pares seguidos com frase marcada.`;
          return `${depois.sequenciaAtual} pares seguidos com frase marcada. Leitura de quem revisa.`;
        }
        if (n === 0)
          return escolhaVariada(
            [
              "Próximo par. Se uma frase pesar, um toque nela me ensina muito.",
              "Seguimos. Lembra: tocar na frase vale mais do que escolher.",
            ],
            seq,
            x.ultima,
          );
        return escolhaVariada(
          [
            `Par fechado com ${n} ${n === 1 ? "frase marcada" : "frases marcadas"}. Próximo.`,
            `${n} ${n === 1 ? "frase anotada" : "frases anotadas"} neste par. Vamos ao próximo.`,
          ],
          seq,
          x.ultima,
        );
      }
    }
  };
  if (!fechou) {
    const a = acao();
    if (a && linhas.length === 0) linhas.push(a);
    else if (a && evento.tipo !== "avancou") linhas.unshift(a);
  }
  // Carimbo novo: o rosto comemora, seja qual for a reação à ação.
  if (novas.length > 0) estado = "feliz";

  // 3. Um padrão acumulado, uma vez cada (só depois de escolher ou marcar ruim).
  if (linhas.length < 2 && (evento.tipo === "marcou" || evento.tipo === "escolheu")) {
    const cortadas = palavrasCortadas(pares, salvas);
    const palavra = cortadas.find((c) => !ditos.has(`palavra:${semAcento(c.palavra)}`));
    if (
      evento.tipo === "marcou" &&
      evento.marca === "ruim" &&
      palavra &&
      semAcento(evento.frase).includes(semAcento(palavra.palavra))
    ) {
      padrao = `palavra:${semAcento(palavra.palavra)}`;
      linhas.push(`Você corta toda frase com "${palavra.palavra}". O redator vai sentir.`);
    }
  }

  const frases = linhas.slice(0, 2).map(paraOTerminal);
  if (frases.length === 0) frases.push(paraOTerminal(`Estou aqui, ${nome}.`));
  return { estado, frases, ...(padrao ? { padrao } : {}) };
}

// ─── O recado do Luigi para a Alicia ─────────────────────────────────────────

/**
 * Pedido do Luigi (2026-12-09), palavra por palavra: não editar sem ele. Cada
 * linha é digitada de uma vez, com pausa entre elas. O coração roxo do fim
 * ("Missão aceita. 💜") é desenhado em pixel ao lado da fala, porque a fonte
 * do terminal não tem emoji.
 */
export const RECADO_DO_LUIGI: readonly string[] = [
  "Alicia, antes da colheita, uma tarefa especial.",
  "O Luigi me programou para te lembrar de que ele te ama. E sempre vai amar.",
  "Essa tarefa não tem prazo para terminar.",
  "Então, enquanto existir computação, eu vou estar aqui guardando este momento.",
  "Missão aceita.",
];

/** O recado só existe para a Alicia; para qualquer outra pessoa, null. */
export function recadoParaAvaliador(avaliador: string): readonly string[] | null {
  return avaliador === AVALIADORA_DAS_PISCADELAS ? RECADO_DO_LUIGI : null;
}
