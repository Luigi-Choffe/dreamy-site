import { preencherSemSobra, type Tema } from "./tema";

/**
 * JORNAL (docs/TEMPORADAS.md): a primeira página do fim do lote. Um jornal de
 * mentira montado com os NÚMEROS REAIS da calibragem. Aqui só a montagem dos
 * textos: recebe contagens prontas (nunca uma nota, um assunto ou uma edição)
 * e devolve tudo preenchido, sem nenhum "{marcador}" cru. PURO.
 */

export type JornalDoTema = NonNullable<Tema["jornal"]>;

/** As contagens e os nomes que o jornal pode citar. Tudo já calculado por quem chama. */
export interface DadosDoJornal {
  /** Quem avalia. */
  nome: string;
  /** Nome da casa escolhida (se o tema tiver casas). */
  casa?: string;
  /** A data por extenso ("20 de dezembro de 2026"). */
  data: string;
  /** Cartas do lote. */
  total: number;
  avaliadas: number;
  enviaria: number;
  naoEnviaria: number;
  /** Cartas com "eu escreveria assim" (a mesma conta da doação). */
  reescritas: number;
  /** O total da doação já formatado ("13,5 kg"); ausente = tema sem doação. */
  kg?: string;
  /** Quantas figurinhas distintas ela tem. */
  figurinhas: number;
  /** Os nomes dos bichinhos, como no certificado ("Mel e Paçoca"). */
  bichos?: string;
  /** A ONG escolhida. */
  ong?: string;
  /** Charadas respondidas certo e quantas o tema tem (ausente = tema sem charadas = 0). */
  charadasCertas?: number;
  charadasTotal?: number;
  /** Quantas cenas do roteiro ela já viu (ausente = tema sem roteiro = 0). */
  cenas?: number;
  /** Quantas construções do mundo ficaram prontas (ausente = tema sem mundo = 0) e o nome do mundo. */
  construcoes?: number;
  mundo?: string;
}

export interface MateriaMontada {
  chapeu: string;
  titulo: string;
  paragrafos: string[];
}

export interface JornalMontado {
  rotuloBotao: string;
  nome: string;
  lema?: string;
  edicao: string;
  manchete: string;
  linhaFina?: string;
  materias: MateriaMontada[];
  rotuloNotas: string;
  notas: string[];
  /** A faixa de números do lote (vazia quando o tema desliga). */
  placar: string[];
  expediente?: string;
  botaoImprimir: string;
}

/** Os marcadores que todo texto do jornal aceita. */
export const MARCADORES_DO_JORNAL = [
  "nome",
  "casa",
  "data",
  "total",
  "avaliadas",
  "enviaria",
  "naoEnviaria",
  "reescritas",
  "kg",
  "figurinhas",
  "bichos",
  "ong",
  "charadasCertas",
  "charadasTotal",
  "cenas",
  "construcoes",
  "mundo",
] as const;

/** Marcadores escritos no tema que o jornal não conhece (na tela eles somem; o validador avisa). */
export function marcadoresDesconhecidos(jornal: JornalDoTema): string[] {
  const textos = [
    jornal.rotuloBotao,
    jornal.nome,
    jornal.lema,
    jornal.edicao,
    jornal.manchete,
    jornal.linhaFina,
    ...jornal.materias.flatMap((m) => [m.chapeu, m.titulo, m.texto]),
    ...(jornal.notas ?? []),
    jornal.rotuloNotas,
    jornal.expediente,
    jornal.botaoImprimir,
  ];
  const conhecidos = new Set<string>(MARCADORES_DO_JORNAL);
  const fora = new Set<string>();
  for (const t of textos) {
    for (const m of (t ?? "").matchAll(/\{(\w*)\}/g)) if (!conhecidos.has(m[1] as string)) fora.add(m[1] as string);
  }
  return [...fora].sort();
}

/** Padrões sensatos para marcador sem valor: nunca "{chave}" cru na tela. */
const PADRAO = { kg: "0 kg", bichos: "os bichinhos", ong: "a ONG escolhida" } as const;

/** Veredito por carta vira só duas contagens (o jornal nunca vê a nota). */
export function vereditosDoLote(avaliacoes: Readonly<Record<string, { veredito?: unknown } | null | undefined>>): {
  enviaria: number;
  naoEnviaria: number;
} {
  let enviaria = 0;
  let naoEnviaria = 0;
  for (const nota of Object.values(avaliacoes)) {
    if (nota?.veredito === "enviaria") enviaria += 1;
    else if (nota?.veredito === "nao_enviaria") naoEnviaria += 1;
  }
  return { enviaria, naoEnviaria };
}

const inteiro = (n: number) => String(Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
/** Valor de marcador não carrega chaves: o texto de uma pessoa nunca vira marcador. */
const limpo = (t: string | undefined) => (t ?? "").replace(/[{}]/g, "").trim();

/** Os marcadores do jornal, todos como texto. */
export function valoresDoJornal(dados: DadosDoJornal): Record<string, string> {
  return {
    nome: limpo(dados.nome),
    casa: limpo(dados.casa),
    data: limpo(dados.data),
    total: inteiro(dados.total),
    avaliadas: inteiro(dados.avaliadas),
    enviaria: inteiro(dados.enviaria),
    naoEnviaria: inteiro(dados.naoEnviaria),
    reescritas: inteiro(dados.reescritas),
    kg: limpo(dados.kg) || PADRAO.kg,
    figurinhas: inteiro(dados.figurinhas),
    bichos: limpo(dados.bichos) || PADRAO.bichos,
    ong: limpo(dados.ong) || PADRAO.ong,
    charadasCertas: inteiro(dados.charadasCertas ?? 0),
    charadasTotal: inteiro(dados.charadasTotal ?? 0),
    cenas: inteiro(dados.cenas ?? 0),
    construcoes: inteiro(dados.construcoes ?? 0),
    mundo: limpo(dados.mundo),
  };
}

/**
 * Troca cada {marcador} pelo valor. Marcador desconhecido ou sem valor some, e
 * o que sobrou em volta dele é arrumado: espaço dobrado, parêntese vazio e
 * separador pendurado na ponta (só nesse caso: texto sem marcador vazio fica
 * exatamente como o tema escreveu).
 */
export function preencherJornal(modelo: string, valores: Readonly<Record<string, string>>): string {
  return preencherSemSobra(modelo, valores);
}

const plural = (n: number, um: string, varios: string) => `${inteiro(n)} ${Math.floor(n) === 1 ? um : varios}`;

/** A faixa de números sob a linha de edição: só fatos do lote. */
export function placarDoJornal(dados: DadosDoJornal): string[] {
  return [
    `${inteiro(dados.avaliadas)} de ${plural(dados.total, "carta", "cartas")}`,
    `${inteiro(dados.enviaria)} enviaria`,
    `${inteiro(dados.naoEnviaria)} não enviaria`,
    plural(dados.reescritas, "reescrita", "reescritas"),
    ...(dados.kg ? [`${limpo(dados.kg)} de doação`] : []),
    plural(dados.figurinhas, "figurinha", "figurinhas"),
  ];
}

/** O jornal pronto para a tela: todos os textos preenchidos, o que ficou vazio cai. */
export function montarJornal(jornal: JornalDoTema, dados: DadosDoJornal): JornalMontado {
  const valores = valoresDoJornal(dados);
  const p = (t: string) => preencherJornal(t, valores);
  const opcional = (t: string | undefined) => (t ? p(t) : "");
  const nome = p(jornal.nome);
  const lema = opcional(jornal.lema);
  const linhaFina = opcional(jornal.linhaFina);
  const expediente = opcional(jornal.expediente);
  const materias = jornal.materias
    .map((m) => ({
      chapeu: p(m.chapeu),
      titulo: p(m.titulo),
      paragrafos: m.texto
        .split(/\n+/)
        .map(p)
        .filter((x) => x !== ""),
    }))
    .filter((m) => m.titulo !== "" || m.paragrafos.length > 0);
  return {
    rotuloBotao: p(jornal.rotuloBotao) || "Abrir a primeira página",
    nome: nome || "Jornal",
    ...(lema ? { lema } : {}),
    edicao: p(jornal.edicao) || valores.data || "",
    manchete: p(jornal.manchete) || nome || "Jornal",
    ...(linhaFina ? { linhaFina } : {}),
    materias,
    rotuloNotas: opcional(jornal.rotuloNotas) || "Notas",
    notas: (jornal.notas ?? []).map(p).filter((x) => x !== ""),
    placar: jornal.placar === false ? [] : placarDoJornal(dados),
    ...(expediente ? { expediente } : {}),
    botaoImprimir: opcional(jornal.botaoImprimir) || "Imprimir ou salvar em PDF",
  };
}
