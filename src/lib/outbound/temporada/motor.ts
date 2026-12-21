import { AVALIADOR_PADRAO } from "../types";
import { charadaDaVez, lerCharadas, type RespostaDaCharada } from "./charadas";
import { cinemaDoEvento, enfileirarCinema, lerCinema, lerFilaDoCinema, type CinemaVisto } from "./cinema";
import {
  aplicarAcaoDoJogo,
  conferirTrofeus,
  contarAfeto,
  contextoDoJogo,
  unirJogo,
  visitarAlvo,
  JOGO_VAZIO,
  lerJogo,
  CHAMADO_DA_ACUSACAO,
  pistasNaVila,
  podeAcusar,
  temJogo,
  type AcaoDoJogo,
  type EstadoDoJogo,
} from "./jogo";
import {
  conquistaPronta,
  estrelasAte,
  lerBichos,
  lerCortes,
  nomesDosBichos,
  totalCortado,
  visualDoMork,
} from "./fase3";
import {
  alimentarMoradores,
  fazerCarinho,
  lerMundo,
  passarCarta,
  registrarConstrucoes,
  type EstadoDoMundo,
} from "./mundo";
import { lerOnboarding, type EstadoDoOnboarding } from "./onboarding";
import type { OrigemDoPresente } from "./paraquedas";
import { lerPosicoes, type PosicaoNoQuadro } from "./quadro";
import {
  cenaDaVez,
  cenaPropria,
  contarAcao,
  falaDaCena,
  gatilhoDe,
  lerCenas,
  lerSequencia,
  lerVezes,
  valoresDaTemporada,
  verCena,
  type AcaoDoRoteiro,
  type CenaVista,
  type SequenciaDeVereditos,
} from "./roteiro";
import { lerSelos, type SeloDesenhado } from "./traco";
import {
  preencher,
  preencherSemSobra,
  type EventoDoTema,
  type FigurinhaDoTema,
  type MarcoDoTema,
  type ReacaoDoTema,
  type Tema,
} from "./tema";

/**
 * O MOTOR de uma temporada do Calibrador (docs/TEMPORADAS.md): camada de
 * EXPERIÊNCIA do modo carta única. Recebe o evento da avaliação e o tema, e
 * devolve a reação declarada (efeito, arte, fala, figurinha, marco). Não lê
 * nem grava veredito, assunto, ideia ou edição: a coleta de dados e o que o
 * `aprender` lê continuam idênticos. PURO e sem nada de servidor.
 */

/** Quem tem temporada: qualquer avaliador que não seja o Luigi, só no modo carta única. */
export function temporadaAtiva(avaliador: string, porPares: boolean): boolean {
  return avaliador !== AVALIADOR_PADRAO && !porPares;
}

/* ─── Estado (o pequeno documento salvo por avaliador) ────────────────────── */

export interface EstadoDaTemporada {
  versao: 1;
  aberturaVista: boolean;
  /** Id da casa escolhida (quando o tema tem casas). */
  casa?: string;
  /** Quantas vezes cada figurinha veio. */
  figurinhas: Record<string, number>;
  /** Marcos já comemorados, pelo número de cartas (não repetem ao desfazer e refazer). */
  marcos: number[];
  /** Porções já servidas aos bichinhos. */
  servidas: number;
  /** A pausa do meio já foi oferecida. */
  pausaOferecida: boolean;
  /** Som opcional, desligado por padrão. */
  som: boolean;
  /** A ONG escolhida para a doação (só texto). */
  ong?: string;
  /** Fase 2: onde ela deixou cada ficha no quadro (fração do quadro). */
  quadro: Record<string, PosicaoNoQuadro>;
  /** Fase 2: os selos desenhados (um por carta reescrita), páginas do álbum de selos. */
  selos: SeloDesenhado[];
  /** Fase 2: presentes de paraquedas já abertos. */
  presentesAbertos: number;
  /** Fase 3: estrelas colecionadas (nunca diminuem, nem ao desfazer). */
  estrelas: number;
  /** Fase 3: o item do closet que o MORK está usando. */
  visual?: string;
  /** Fase 3: os nomes que ela deu aos bichinhos (na ordem das artes). */
  bichos: string[];
  /** Fase 3: palavras salvas (cortadas do original) por carta reescrita. */
  cortes: Record<string, number>;
  /** Charadas já vistas, por id: a escolha (nula = pulou) e se acertou. */
  charadas: Record<string, RespostaDaCharada>;
  /** Roteiro: as cenas já vistas, por id (quando e a fala como apareceu). */
  cenas: Record<string, CenaVista>;
  /** Roteiro: quantas vezes cada evento aconteceu na temporada. */
  vezes: Partial<Record<EventoDoTema, number>>;
  /** Roteiro: o mesmo veredito em cartas seguidas (só a contagem do evento). */
  sequencia?: SequenciaDeVereditos;
  /** Roteiro: cartas avaliadas no último "Próxima". */
  avancadas: number;
  /** Paraquedas: bilhetes da lista já lidos (a lista sai em ordem). */
  bilhetesLidos: number;
  /** Mundo: a ordem em que as construções ficaram prontas, as barras dos moradores e a faixa recolhida. */
  mundo: EstadoDoMundo;
  /** Cinema: as cutscenes já vistas, por id (pulada conta como vista). */
  cinema: Record<string, CinemaVisto>;
  /** Cinema: as cutscenes disparadas que ainda não tocaram, na ordem (sobrevive a recarregar a página). */
  cinemaNaFila: string[];
  /** Jogo da vila: interações vistas, o caso (pistas, marcas, acusações), missões, troféus e a platina. */
  jogo: EstadoDoJogo;
  /** A apresentação (onboarding.ts): onde parou, se concluiu ou pulou. Ausente = ainda não começou. */
  onboarding?: EstadoDoOnboarding;
}

export const TEMPORADA_VAZIA: EstadoDaTemporada = Object.freeze({
  versao: 1,
  aberturaVista: false,
  figurinhas: {},
  marcos: [],
  servidas: 0,
  pausaOferecida: false,
  som: false,
  quadro: {},
  selos: [],
  presentesAbertos: 0,
  estrelas: 0,
  bichos: [],
  cortes: {},
  charadas: {},
  cenas: {},
  vezes: {},
  avancadas: 0,
  bilhetesLidos: 0,
  mundo: Object.freeze({ feitas: [], barras: {} }),
  jogo: JOGO_VAZIO,
  cinema: {},
  cinemaNaFila: [],
}) as EstadoDaTemporada;

const ID_RE = /^[a-z0-9-]{1,40}$/;
export const ONG_MAX = 80;

export function limparOng(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const limpo = raw.replace(/\s+/g, " ").trim().slice(0, ONG_MAX);
  return limpo === "" ? undefined : limpo;
}

const contagem = (n: unknown, max = 999) =>
  typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(max, Math.floor(n))) : 0;

/** Lê o que veio do store ou da tela com defesa: campo estranho cai, número fora do limite é cortado. */
export function lerEstado(raw: unknown): EstadoDaTemporada {
  const vazio: EstadoDaTemporada = {
    ...TEMPORADA_VAZIA,
    figurinhas: {},
    marcos: [],
    quadro: {},
    selos: [],
    bichos: [],
    cortes: {},
    charadas: {},
    cenas: {},
    vezes: {},
    mundo: { feitas: [], barras: {} },
    cinema: {},
    cinemaNaFila: [],
    jogo: lerJogo(undefined),
  };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return vazio;
  const r = raw as Record<string, unknown>;
  const figurinhas: Record<string, number> = {};
  if (r.figurinhas && typeof r.figurinhas === "object" && !Array.isArray(r.figurinhas)) {
    for (const [id, n] of Object.entries(r.figurinhas as Record<string, unknown>)) {
      const c = contagem(n);
      if (ID_RE.test(id) && c > 0) figurinhas[id] = c;
    }
  }
  const marcos = Array.isArray(r.marcos)
    ? [
        ...new Set(
          r.marcos.filter((m): m is number => typeof m === "number" && Number.isInteger(m) && m > 0 && m <= 500),
        ),
      ]
    : [];
  const ong = limparOng(r.ong);
  const onboarding = lerOnboarding(r.onboarding);
  const sequencia = lerSequencia(r.sequencia);
  return {
    versao: 1,
    aberturaVista: r.aberturaVista === true,
    ...(typeof r.casa === "string" && ID_RE.test(r.casa) ? { casa: r.casa } : {}),
    figurinhas,
    marcos,
    servidas: contagem(r.servidas),
    pausaOferecida: r.pausaOferecida === true,
    som: r.som === true,
    ...(ong ? { ong } : {}),
    quadro: lerPosicoes(r.quadro),
    selos: lerSelos(r.selos),
    presentesAbertos: contagem(r.presentesAbertos),
    estrelas: contagem(r.estrelas, 12),
    ...(typeof r.visual === "string" && ID_RE.test(r.visual) ? { visual: r.visual } : {}),
    bichos: lerBichos(r.bichos),
    cortes: lerCortes(r.cortes),
    charadas: lerCharadas(r.charadas),
    cenas: lerCenas(r.cenas),
    vezes: lerVezes(r.vezes),
    ...(sequencia ? { sequencia } : {}),
    avancadas: contagem(r.avancadas, 500),
    bilhetesLidos: contagem(r.bilhetesLidos),
    mundo: lerMundo(r.mundo),
    cinema: lerCinema(r.cinema),
    cinemaNaFila: lerFilaDoCinema(r.cinemaNaFila).filter((id) => !lerCinema(r.cinema)[id]),
    jogo: lerJogo(r.jogo),
    ...(onboarding ? { onboarding } : {}),
  };
}

/** O documento salvo no store (coleção `temporadas`): um por avaliador. Sem dado de calibragem. */
export interface TemporadaDoc {
  /** O avaliador. */
  id: string;
  estado: EstadoDaTemporada;
  atualizadoEm: string;
}

/**
 * Uma mudança feita FORA dos eventos (a resposta de uma charada, um presente
 * aberto, um batismo): o que ela destravou. Sem isto, a cutscene de
 * `{charada: id}` ou de `{figurinha: id}` nunca tocava, porque a mudança não
 * passava por nenhuma borda de antes e depois. Confere também os troféus
 * (uma figurinha nova pode completar um). Não mexe em nota nem em reação.
 */
export function aposMudar(
  antes: EstadoDaTemporada,
  depois: EstadoDaTemporada,
  ctx: Pick<Contexto, "total" | "fechadas" | "reescritas" | "agora">,
  tema: Tema,
): { estado: EstadoDaTemporada; cinema: string[]; trofeus: string[]; platina: boolean } {
  let atual = depois;
  const fechadas = Math.max(0, ctx.fechadas ?? 0);
  const base = { fechadas, total: ctx.total, reescritas: ctx.reescritas };
  let trofeus: string[] = [];
  let platina = false;
  if (temJogo(tema)) {
    const conferido = conferirTrofeus(atual, base, tema, ctx.agora ?? new Date());
    atual = conferido.estado;
    trofeus = conferido.novos.map((t) => t.id);
    platina = conferido.platina;
    const premio = platina ? figurinhaDoTema(tema, tema.trofeus?.platina?.figurinha) : undefined;
    if (premio) {
      atual = { ...atual, figurinhas: { ...atual.figurinhas, [premio.id]: (atual.figurinhas[premio.id] ?? 0) + 1 } };
    }
  }
  let cinema: string[] = [];
  if (tema.cinema) {
    cinema = cinemaDoEvento(
      antes,
      atual,
      { cartas: Math.max(antes.avancadas, fechadas), total: ctx.total, jogo: contextoDoJogo(antes, base, tema) },
      { cartas: Math.max(atual.avancadas, fechadas), total: ctx.total, jogo: contextoDoJogo(atual, base, tema) },
      tema,
    ).map((c) => c.id);
    atual = enfileirarCinema(atual, cinema);
  }
  return { estado: atual, cinema, trofeus, platina };
}

/**
 * Duas abas abertas gravam o documento inteiro, cada uma com o que sabe. Tudo o
 * que SÓ CRESCE na temporada nunca é apagado pela gravação mais velha: fica a
 * união. Isso vale para o jogo da vila, as figurinhas, as cutscenes e cenas
 * vistas, as charadas respondidas, os marcos, os selos, as construções prontas
 * e as contagens que só sobem. O que é escolha dela e pode mudar (som, ONG,
 * visual, nomes, posições do quadro, barras) é de quem grava por último.
 */
export function unirComOSalvo(salvo: EstadoDaTemporada, novo: EstadoDaTemporada): EstadoDaTemporada {
  const figurinhas: Record<string, number> = { ...novo.figurinhas };
  for (const [id, n] of Object.entries(salvo.figurinhas)) figurinhas[id] = Math.max(figurinhas[id] ?? 0, n);
  // Registros por id: o que só um lado tem fica; nos dois, vale o de quem grava agora.
  const cinema = { ...salvo.cinema, ...novo.cinema };
  const cenas = { ...salvo.cenas, ...novo.cenas };
  const charadas = { ...salvo.charadas, ...novo.charadas };
  const cortes = { ...salvo.cortes, ...novo.cortes };
  const vezes: EstadoDaTemporada["vezes"] = { ...salvo.vezes };
  for (const [evento, n] of Object.entries(novo.vezes) as Array<[keyof typeof vezes, number]>) {
    vezes[evento] = Math.max(vezes[evento] ?? 0, n);
  }
  const selados = new Set(novo.selos.map((x) => x.letterId));
  const selos = [...salvo.selos.filter((x) => !selados.has(x.letterId)), ...novo.selos];
  const feitas = [...salvo.mundo.feitas, ...novo.mundo.feitas.filter((id) => !salvo.mundo.feitas.includes(id))];
  const casa = novo.casa ?? salvo.casa;
  const onboarding = novo.onboarding ?? salvo.onboarding;
  return {
    ...novo,
    aberturaVista: novo.aberturaVista || salvo.aberturaVista,
    ...(casa ? { casa } : {}),
    figurinhas,
    marcos: [...new Set([...salvo.marcos, ...novo.marcos])],
    servidas: Math.max(salvo.servidas, novo.servidas),
    pausaOferecida: novo.pausaOferecida || salvo.pausaOferecida,
    selos,
    presentesAbertos: Math.max(salvo.presentesAbertos, novo.presentesAbertos),
    estrelas: Math.max(salvo.estrelas, novo.estrelas),
    bichos: novo.bichos.length > 0 ? novo.bichos : salvo.bichos,
    cortes,
    charadas,
    cenas,
    vezes,
    avancadas: Math.max(salvo.avancadas, novo.avancadas),
    bilhetesLidos: Math.max(salvo.bilhetesLidos, novo.bilhetesLidos),
    mundo: { ...novo.mundo, feitas },
    cinema,
    // Na fila só o que nenhuma das abas viu ainda.
    cinemaNaFila: [...new Set([...salvo.cinemaNaFila, ...novo.cinemaNaFila])].filter((id) => !cinema[id]),
    jogo: unirJogo(salvo.jogo, novo.jogo),
    ...(onboarding ? { onboarding } : {}),
  };
}

/**
 * Grava (ou troca) o documento do avaliador na coleção, sem mexer nos outros.
 * Com um documento já salvo, tudo o que só cresce é UNIDO (ver `unirComOSalvo`).
 */
export function salvarNaColecao(
  docs: readonly TemporadaDoc[],
  avaliador: string,
  estado: EstadoDaTemporada,
  agora: Date,
): TemporadaDoc[] {
  const novo = lerEstado(estado);
  const salvo = docs.find((d) => d.id === avaliador);
  const doc: TemporadaDoc = {
    id: avaliador,
    estado: salvo ? unirComOSalvo(lerEstado(salvo.estado), novo) : novo,
    atualizadoEm: agora.toISOString(),
  };
  return [...docs.filter((d) => d.id !== avaliador), doc];
}

/* ─── Doação (calculada dos DADOS REAIS da calibragem) ────────────────────── */

/**
 * A base honesta: as notas da pessoa no lote (já gravadas) e a carta da tela,
 * cujo veredito e versão vão para o banco no mesmo clique. Reescrita só conta
 * em carta com nota. Nunca conta clique decorativo.
 *
 * Reescrita conta por CARTA: o t1 ou qualquer toque seguinte (t2 a t4)
 * reescrito faz a carta valer uma vez, nunca uma vez por toque.
 */
export function dadosDaDoacao(
  avaliacoes: Readonly<
    Record<string, { versaoLuigi?: unknown; versoesDosToques?: Readonly<Record<string, unknown>> } | null | undefined>
  >,
  atual?: {
    id: string;
    veredito?: unknown;
    versao?: unknown;
    versoesDosToques?: Readonly<Record<string, unknown>>;
  } | null,
): { avaliadas: number; reescritas: number } {
  const temToque = (v: Readonly<Record<string, unknown>> | undefined) => Boolean(v && Object.values(v).some(Boolean));
  const ids = new Set<string>();
  const reescritas = new Set<string>();
  for (const [id, nota] of Object.entries(avaliacoes)) {
    if (!nota) continue;
    ids.add(id);
    if (nota.versaoLuigi || temToque(nota.versoesDosToques)) reescritas.add(id);
  }
  if (atual && atual.veredito) {
    ids.add(atual.id);
    if (atual.versao || temToque(atual.versoesDosToques)) reescritas.add(atual.id);
    else reescritas.delete(atual.id);
  }
  return { avaliadas: ids.size, reescritas: reescritas.size };
}

/** Quilos acumulados pela regra do tema (0 sem doação no tema). */
export function kgDoados(dados: { avaliadas: number; reescritas: number }, tema: Pick<Tema, "doacao">): number {
  const d = tema.doacao;
  if (!d) return 0;
  return Math.round((dados.avaliadas * d.kgPorAvaliacao + dados.reescritas * d.kgPorReescrita) * 10) / 10;
}

/** "1 kg", "2,5 kg". */
export function formatarKg(kg: number): string {
  return `${String(kg).replace(".", ",")} kg`;
}

/* ─── Pote, bolsa e pausa ─────────────────────────────────────────────────── */

/** Porções na bolsa: uma por carta avaliada, menos as já servidas. */
export function porcoesNaBolsa(estado: Pick<EstadoDaTemporada, "servidas">, avaliadas: number): number {
  return Math.max(0, avaliadas - estado.servidas);
}

/** O pote: quanto da temporada já foi feito (0 a 1). */
export function nivelDoPote(avaliadas: number, total: number): number {
  return total <= 0 ? 0 : Math.max(0, Math.min(1, avaliadas / total));
}

export function temporadaFechada(avaliadas: number, total: number): boolean {
  return total > 0 && avaliadas >= total;
}

/** Metade do lote: a pausa aparece uma vez (se o tema tiver pausa). */
export function horaDaPausa(
  estado: Pick<EstadoDaTemporada, "pausaOferecida">,
  ctx: Contexto,
  tema: Pick<Tema, "pausa">,
): boolean {
  return Boolean(tema.pausa) && !estado.pausaOferecida && ctx.total >= 4 && ctx.avaliadas >= Math.floor(ctx.total / 2);
}

/* ─── Eventos e reações ───────────────────────────────────────────────────── */

export type EventoDaAvaliacao =
  | { tipo: "abriu"; casa?: string }
  /** `troca`: ela trocou o veredito da MESMA carta (não conta uma carta a mais nas seguidas). */
  | { tipo: "enviaria"; troca?: boolean }
  | { tipo: "nao_enviaria"; troca?: boolean }
  | { tipo: "assunto" }
  | { tipo: "ideia" }
  | { tipo: "reescreveu"; cortes?: { letterId: string; palavras: number } }
  | { tipo: "avancou" }
  | { tipo: "alimentou" }
  | { tipo: "pausa"; aceitou: boolean }
  | { tipo: "som"; ligado: boolean }
  | { tipo: "ong"; nome: string }
  /** Fechou uma charada (respondida ou pulada): a vez das cenas ligadas a ela. */
  | { tipo: "charada"; id: string }
  /** Abriu a página com o lote já começado e não terminado. */
  | { tipo: "voltou" }
  /** Mundo: carinho num morador (id de `mundo.moradores`). */
  | { tipo: "carinho"; morador: string }
  /** Jogo da vila: uma ação dela (viu uma interação, achou uma pista, acusou, aceitou ou entregou uma missão...). */
  | { tipo: "jogo"; acao: AcaoDoJogo };

export interface Contexto {
  /** Cartas com nota DEPOIS do evento. */
  avaliadas: number;
  total: number;
  /** Quem avalia (para {nome}). */
  nome: string;
  /** Cartas reescritas DEPOIS do evento (para o {kg} das cenas; ausente = 0). */
  reescritas?: number;
  /** A carta em que ela está (para o {n} da cena de volta; ausente = a seguinte às avaliadas). */
  posicao?: number;
  /** Mundo: cartas já FECHADAS pela conta da tela (no "Próxima", são as avaliadas; ausente = 0). */
  fechadas?: number;
  /** O momento do evento (padrão: agora). Carimba a cena vista e decide o "uma vez por dia" da volta. */
  agora?: Date;
}

/** A cena do roteiro que este evento trouxe. */
export interface CenaDoResultado {
  id: string;
  capitulo?: string;
  fala: string;
  /** Para o leitor de tela. */
  anuncio: string;
  /**
   * Cena própria: aparece como uma reação só dela (`reacao`), depois da reação
   * do evento, do selo e do bastão. Sem `propria`, a fala já entrou no lugar da
   * fala da reação do evento (`Resultado.fala`).
   */
  propria: boolean;
  reacao?: ReacaoDoTema;
}

export interface Resultado {
  estado: EstadoDaTemporada;
  /** A reação para a tela tocar junto do botão (ausente = nenhuma). */
  reacao?: ReacaoDoTema;
  /** Fala curta do MORK (vazia = sem balão). */
  fala: string;
  /** Figurinhas que entraram AGORA no álbum. */
  novas: FigurinhaDoTema[];
  marco?: MarcoDoTema;
  /** Para o leitor de tela (aria-live). */
  anuncio: string;
  oferecerPausa?: boolean;
  /** Fase 2: este evento é um momento forte que merece paraquedas. */
  presente?: OrigemDoPresente;
  /** Fase 3: marco com bastão de luz para balançar. */
  bastao?: boolean;
  /** Charada (id) que entra na fila neste "Próxima": depois da reação, do selo e do bastão. */
  charada?: string;
  /** Roteiro: a cena desta ação (no máximo uma). */
  cena?: CenaDoResultado;
  /** Mundo: o que ficou pronto com este evento (a fala já com os marcadores). */
  construiu?: Array<{ id: string; nome: string; fala?: string }>;
  /** Cinema: as cutscenes (ids) que este evento disparou, na ordem do tema. A tela toca uma por ação. */
  cinema?: string[];
  /** Jogo da vila: o que este evento mexeu no jogo (ausente quando nada mexeu). */
  jogo?: ResultadoNoJogo;
}

export interface ResultadoNoJogo {
  /** Pistas que entraram no caderno agora (ids). */
  pistas: string[];
  /** Pistas liberadas agora que esperam por ela na vila (ids). */
  naVila: string[];
  /** A acusação desta ação. */
  acusacao?: { suspeito: string; certo: boolean };
  /** A missão entregue nesta ação (id). */
  entregue?: string;
  /** Troféus ganhos agora (ids), e se a platina veio junto. */
  trofeus: string[];
  platina: boolean;
  /** A acusação passou a valer com este evento (o clímax: a tela chama ela de volta). */
  acusacaoLiberada?: boolean;
}

/** Fala em rodízio: a 1ª na 1ª vez, depois as outras (determinístico, sem sorteio). */
export function falaDaVez(falas: readonly string[], n: number, valores: Record<string, string | number>): string {
  if (falas.length === 0) return "";
  return preencher(falas[(Math.max(1, n) - 1) % falas.length] as string, valores);
}

function figurinhaDoTema(tema: Pick<Tema, "figurinhas">, id: string | undefined): FigurinhaDoTema | undefined {
  return id ? tema.figurinhas.find((f) => f.id === id) : undefined;
}

/** O acessório do MORK: o do marco mais alto já comemorado que tenha um. */
export function acessorioDoMork(
  estado: Pick<EstadoDaTemporada, "marcos">,
  tema: Pick<Tema, "marcos">,
): string | undefined {
  return [...tema.marcos]
    .filter((m) => m.acessorio && estado.marcos.includes(m.cartas))
    .sort((a, b) => b.cartas - a.cartas)[0]?.acessorio;
}

function aplicarEventoBase(estado: EstadoDaTemporada, evento: EventoDaAvaliacao, ctx: Contexto, tema: Tema): Resultado {
  let atual = estado;
  const novas: FigurinhaDoTema[] = [];
  const casaDaPessoa = (id: string | undefined) => tema.casas?.find((c) => c.id === id)?.nome;
  const valores: Record<string, string | number> = {
    nome: ctx.nome,
    total: ctx.total,
    ...nomesDosBichos(estado, tema),
  };
  const casaAtual = casaDaPessoa(estado.casa);
  if (casaAtual) valores.casa = casaAtual;
  const ganhar = (id: string | undefined): number => {
    const f = figurinhaDoTema(tema, id);
    if (!f) return 0;
    const antes = atual.figurinhas[f.id] ?? 0;
    atual = { ...atual, figurinhas: { ...atual.figurinhas, [f.id]: antes + 1 } };
    if (antes === 0) novas.push(f);
    return antes + 1;
  };
  const anunciar = (base: string) =>
    [base, ...novas.map((f) => `Figurinha ${f.rara ? "rara" : "nova"}: ${f.nome}.`)].filter(Boolean).join(" ");
  const vazio = { fala: "", anuncio: "" };

  switch (evento.tipo) {
    case "abriu": {
      const casa = tema.casas?.find((c) => c.id === evento.casa);
      atual = { ...atual, aberturaVista: true, ...(casa ? { casa: casa.id } : {}) };
      return {
        estado: atual,
        ...vazio,
        novas,
        anuncio: casa ? `${tema.nome}: ${casa.nome}.` : `${tema.nome} aberta.`,
        presente: "abertura",
      };
    }
    case "som":
      return { estado: { ...atual, som: evento.ligado }, ...vazio, novas };
    case "charada":
    case "voltou":
    case "carinho":
      // Só o roteiro e o mundo respondem a estes (a camada de cima).
      return { estado: atual, ...vazio, novas };
    case "jogo": {
      // O jogo da vila: nunca lê nem muda nota. Ação que não vale agora não muda nada.
      const feito = aplicarAcaoDoJogo(
        atual,
        evento.acao,
        { fechadas: ctx.fechadas ?? 0, total: ctx.total, reescritas: ctx.reescritas },
        tema,
        ctx.agora ?? new Date(),
      );
      atual = feito.estado;
      for (const id of feito.figurinhas) ganhar(id);
      const mexeu = feito.pistas.length > 0 || feito.acusacao !== undefined || feito.entregue !== undefined;
      return {
        estado: atual,
        ...vazio,
        novas,
        anuncio: anunciar(""),
        ...(mexeu
          ? {
              jogo: {
                pistas: feito.pistas,
                naVila: [],
                ...(feito.acusacao ? { acusacao: feito.acusacao } : {}),
                ...(feito.entregue ? { entregue: feito.entregue } : {}),
                trofeus: [],
                platina: false,
              },
            }
          : {}),
      };
    }
    case "ong": {
      const ong = limparOng(evento.nome);
      const proximo: EstadoDaTemporada = { ...atual };
      if (ong) proximo.ong = ong;
      else delete proximo.ong;
      return { estado: proximo, ...vazio, novas, anuncio: ong ? `ONG escolhida: ${ong}.` : "" };
    }
    case "pausa": {
      atual = { ...atual, pausaOferecida: true };
      const p = tema.pausa;
      if (!evento.aceitou || !p) return { estado: atual, ...vazio, novas, anuncio: "Pausa dispensada. Seguimos." };
      ganhar(p.reacao?.figurinha);
      return {
        estado: atual,
        ...(p.reacao ? { reacao: p.reacao } : {}),
        fala: falaDaVez(p.reacao?.falas ?? [], 1, valores),
        novas,
        anuncio: anunciar(p.titulo),
      };
    }
    case "alimentou": {
      const b = tema.bichinhos;
      if (!b) return { estado: atual, ...vazio, novas };
      if (porcoesNaBolsa(atual, ctx.avaliadas) <= 0) {
        return { estado: atual, ...vazio, novas, fala: "A bolsa está vazia. Cada carta avaliada vira uma porção." };
      }
      atual = { ...atual, servidas: atual.servidas + 1 };
      for (const m of b.figurinhas) if (m.servidas === atual.servidas) ganhar(m.figurinha);
      const r = tema.eventos.alimentou;
      return {
        estado: atual,
        ...(r ? { reacao: r } : {}),
        fala: falaDaVez(r?.falas ?? [], atual.servidas, valores),
        novas,
        anuncio: anunciar("Porção servida."),
      };
    }
    case "avancou": {
      // O marco desta carta. Se uma carta fechou sem passar por aqui (a gravação se perdeu, a página
      // recarregou no meio), o marco dela não some: sai no próximo "Próxima". Com mais de um para trás,
      // comemora o mais alto e os outros ficam registrados, com a figurinha de cada um.
      const devidos = tema.marcos
        .filter((m) => m.cartas <= ctx.avaliadas && !atual.marcos.includes(m.cartas))
        .sort((x, y) => y.cartas - x.cartas);
      const marco = devidos[0];
      const pausa = horaDaPausa(atual, ctx, tema);
      const fim = temporadaFechada(ctx.avaliadas, ctx.total);
      if (!marco) {
        return {
          estado: atual,
          ...vazio,
          novas,
          ...(pausa ? { oferecerPausa: true } : {}),
          ...(fim ? { presente: "fim" as const } : {}),
        };
      }
      atual = { ...atual, marcos: [...atual.marcos, ...devidos.map((m) => m.cartas)] };
      for (const m of [...devidos].reverse()) ganhar(m.reacao.figurinha);
      return {
        estado: atual,
        reacao: marco.reacao,
        fala: falaDaVez(marco.reacao.falas, 1, valores),
        novas,
        marco,
        anuncio: anunciar(preencher(marco.titulo, valores)),
        ...(pausa ? { oferecerPausa: true } : {}),
        presente: fim ? "fim" : "marco",
      };
    }
    default: {
      const r = tema.eventos[evento.tipo];
      const n = ganhar(r.figurinha) || 1;
      return {
        estado: atual,
        reacao: r,
        fala: falaDaVez(r.falas, n, valores),
        novas,
        anuncio: anunciar(""),
        // Momento forte: a figurinha RARA chegando agora (na reescrita, só a primeira vez).
        ...(novas.some((f) => f.rara) ? { presente: "rara" as const } : {}),
      };
    }
  }
}

/** O evento visto pelo roteiro. Servir com a bolsa vazia não é um evento (nada aconteceu). */
function acaoDoRoteiro(evento: EventoDaAvaliacao, antes: EstadoDaTemporada, depois: EstadoDaTemporada): AcaoDoRoteiro {
  switch (evento.tipo) {
    case "enviaria":
    case "nao_enviaria":
      return { tipo: evento.tipo, ...(evento.troca ? { troca: true } : {}) };
    case "assunto":
    case "ideia":
    case "reescreveu":
      return { tipo: evento.tipo };
    case "alimentou":
      return depois.servidas > antes.servidas ? { tipo: "alimentou" } : { tipo: "outra" };
    case "avancou":
      return { tipo: "avancou" };
    case "charada":
      return { tipo: "charada" };
    case "voltou":
      return { tipo: "volta" };
    default:
      return { tipo: "outra" };
  }
}

/**
 * O evento, com as camadas da fase 3 por cima da base: palavras salvas e selo
 * da caneta, interjeição do visual chibi, estrelas, bastão nos marcos, a
 * conquista da caneca, a charada da vez e a cena do roteiro. Continua PURO e sem nenhum dado de calibragem.
 */
export function aplicarEvento(
  estado: EstadoDaTemporada,
  evento: EventoDaAvaliacao,
  ctx: Contexto,
  tema: Tema,
): Resultado {
  const r = aplicarEventoBase(estado, evento, ctx, tema);
  let atual = r.estado;
  const novas = [...r.novas];
  const extras: string[] = [];
  let destaque = "";
  let fala = r.fala;
  const ganhar = (id: string | undefined) => {
    const f = figurinhaDoTema(tema, id);
    if (!f) return;
    const antes = atual.figurinhas[f.id] ?? 0;
    atual = { ...atual, figurinhas: { ...atual.figurinhas, [f.id]: antes + 1 } };
    if (antes === 0) {
      novas.push(f);
      extras.push(`Figurinha ${f.rara ? "rara" : "nova"}: ${f.nome}.`);
    }
  };

  if (evento.tipo === "reescreveu") {
    const c = evento.cortes;
    if (c && /^[\w-]{1,120}$/.test(c.letterId)) {
      const antes = totalCortado(atual.cortes);
      const cortes = lerCortes({ ...atual.cortes, [c.letterId]: c.palavras });
      atual = { ...atual, cortes };
      const caneta = tema.caneta;
      if (caneta && antes < caneta.limiar && totalCortado(cortes) >= caneta.limiar) {
        destaque ||= caneta.selo.titulo;
        extras.push(caneta.selo.titulo);
        ganhar(caneta.selo.figurinha);
      }
    }
    const visual = visualDoMork(atual, tema);
    if (visual?.chibi && tema.closet?.interjeicao && fala) fala = `${tema.closet.interjeicao} ${fala}`;
  }

  if (evento.tipo === "avancou") {
    const cfg = tema.bastao?.estrelas;
    const e = estrelasAte(ctx.avaliadas, cfg);
    if (cfg && e > atual.estrelas) {
      atual = { ...atual, estrelas: e };
      extras.push(`${cfg.nome} ${e} de ${cfg.total}.`);
    }
  }

  const conquista = tema.caneca?.conquista;
  if (conquista && conquistaPronta(atual, ctx.avaliadas, tema)) {
    destaque ||= conquista.titulo;
    extras.push(conquista.titulo);
    ganhar(conquista.figurinha);
  }

  // Conquista sem reação própria no clique: o MORK fala o título, para o cartão aparecer.
  if (!r.reacao && !fala && destaque) fala = destaque;
  const bastao = evento.tipo === "avancou" && Boolean(r.marco) && Boolean(tema.bastao);
  // Charada: no mesmo momento do marco (o "Próxima"); se coincidir, o marco aparece antes.
  const charada = evento.tipo === "avancou" ? charadaDaVez(atual, ctx.avaliadas, tema)?.id : undefined;

  // Roteiro e mundo: a ação entra na conta da temporada (vezes de cada evento, cartas fechadas).
  let reacao = r.reacao;
  let anuncio = [r.anuncio, ...extras].filter(Boolean).join(" ");
  let cenaDoEvento: CenaDoResultado | undefined;
  let construiu: Resultado["construiu"];
  const acao = acaoDoRoteiro(evento, estado, r.estado);
  const fechadasAntes = atual.avancadas;
  const comJogo = temJogo(tema);
  if (tema.roteiro || tema.mundo || tema.cinema || comJogo) atual = contarAcao(atual, acao, ctx.avaliadas);
  const kgDoLote = tema.doacao
    ? formatarKg(kgDoados({ avaliadas: ctx.avaliadas, reescritas: ctx.reescritas ?? 0 }, tema))
    : undefined;
  const valoresDeAgora = () =>
    valoresDaTemporada(atual, tema, { nome: ctx.nome, total: ctx.total, ...(kgDoLote ? { kg: kgDoLote } : {}) });

  // Mundo: as barras mexem com a carta fechada, a porção e o carinho; o que ficou pronto entra no registro.
  if (tema.mundo) {
    const base = { fechadas: acao.tipo === "avancou" ? ctx.avaliadas : (ctx.fechadas ?? 0), total: ctx.total };
    if (acao.tipo === "avancou" && atual.avancadas > fechadasAntes) atual = passarCarta(atual, base, tema);
    if (acao.tipo === "alimentou") atual = alimentarMoradores(atual, base, tema);
    if (evento.tipo === "carinho") {
      const comCarinho = fazerCarinho(atual, evento.morador, tema);
      // O carinho que valeu entra na conta do jogo (missões e troféus de carinho).
      if (comCarinho !== atual && comJogo)
        atual = visitarAlvo(contarAfeto(comCarinho, "carinho"), evento.morador, tema);
      else atual = comCarinho;
    }
    if (acao.tipo === "alimentou" && comJogo) {
      atual = contarAfeto(atual, "racao");
      // A porção é de todos os que têm barras: conta como visita a cada um.
      for (const m of tema.mundo.moradores) if (m.necessidades) atual = visitarAlvo(atual, m.id, tema);
    }
    const registro = registrarConstrucoes(atual, base, tema);
    atual = registro.estado;
    if (registro.novas.length > 0) {
      const valores = valoresDeAgora();
      construiu = registro.novas.map((c) => {
        const dita = c.fala ? preencherSemSobra(c.fala, { ...valores, construcao: c.nome }) : "";
        return { id: c.id, nome: c.nome, ...(dita ? { fala: dita } : {}) };
      });
      anuncio = [anuncio, ...construiu.map((c) => `Nova construção no mundo: ${c.nome}.`)].filter(Boolean).join(" ");
    }
  }

  // Jogo da vila: pistas liberadas por este evento, troféus (um pode depender de outro) e a platina.
  const fechadasNaTela = Math.max(0, ctx.fechadas ?? 0);
  const baseAntes = { fechadas: fechadasNaTela, total: ctx.total, reescritas: ctx.reescritas };
  const baseDepois = { ...baseAntes, fechadas: acao.tipo === "avancou" ? ctx.avaliadas : fechadasNaTela };
  let jogo = r.jogo;
  if (comJogo) {
    const antes = new Set(pistasNaVila(estado, baseAntes, tema).map((p) => p.id));
    const naVila = pistasNaVila(atual, baseDepois, tema)
      .map((p) => p.id)
      .filter((id) => !antes.has(id));
    const conferido = conferirTrofeus(atual, baseDepois, tema, ctx.agora ?? new Date());
    atual = conferido.estado;
    for (const t of conferido.novos) extras.push(`Troféu: ${t.titulo}.`);
    if (conferido.platina) {
      const platina = tema.trofeus?.platina;
      if (platina) extras.push(`${platina.titulo}.`);
      ganhar(platina?.figurinha);
    }
    const liberou = !podeAcusar(estado, baseAntes, tema) && podeAcusar(atual, baseDepois, tema);
    if (liberou) extras.push(`${tema.caso?.acusacao.chamado ?? CHAMADO_DA_ACUSACAO}.`);
    if (naVila.length > 0 || conferido.novos.length > 0 || conferido.platina || liberou || jogo) {
      jogo = {
        pistas: jogo?.pistas ?? [],
        ...(jogo?.acusacao ? { acusacao: jogo.acusacao } : {}),
        ...(jogo?.entregue ? { entregue: jogo.entregue } : {}),
        naVila,
        trofeus: conferido.novos.map((t) => t.id),
        platina: conferido.platina,
        ...(liberou ? { acusacaoLiberada: true } : {}),
      };
    }
    if (extras.length > 0) anuncio = [r.anuncio, ...extras].filter(Boolean).join(" ");
  }

  // Cinema: as cutscenes cujo gatilho passou a valer com ESTE evento (o que já valia antes não toca sozinho).
  let cinema: string[] | undefined;
  if (tema.cinema) {
    const disparadas = cinemaDoEvento(
      estado,
      atual,
      {
        cartas: Math.max(estado.avancadas, fechadasNaTela),
        total: ctx.total,
        jogo: contextoDoJogo(estado, baseAntes, tema),
      },
      {
        cartas: Math.max(atual.avancadas, baseDepois.fechadas),
        total: ctx.total,
        jogo: contextoDoJogo(atual, baseDepois, tema),
      },
      tema,
    );
    if (disparadas.length > 0) {
      cinema = disparadas.map((c) => c.id);
      // A fila vai para o documento: recarregar com uma cutscene esperando não a perde.
      atual = enfileirarCinema(atual, cinema);
    }
  }

  // Roteiro: a ação traz, no máximo, UMA cena.
  if (tema.roteiro) {
    const agora = ctx.agora ?? new Date();
    const cena = cenaDaVez(
      atual,
      acao,
      { avaliadas: ctx.avaliadas, total: ctx.total, agora, jogo: contextoDoJogo(atual, baseDepois, tema) },
      tema,
    );
    if (cena) {
      const q = cena.quando;
      const g = gatilhoDe(q);
      const n =
        "evento" in q
          ? (atual.vezes[q.evento] ?? 1)
          : g === "seguidas"
            ? (atual.sequencia?.n ?? 1)
            : g === "volta"
              ? (ctx.posicao ?? Math.min(ctx.total, ctx.avaliadas + 1))
              : ctx.avaliadas;
      const valores = { ...valoresDeAgora(), n };
      const falaCena = falaDaCena(cena, valores);
      const capitulo = cena.capitulo ? preencherSemSobra(cena.capitulo, valores) : "";
      atual = verCena(atual, cena, falaCena, agora);
      const dita = [capitulo, falaCena].filter(Boolean).join(": ");
      // Cena de evento: a fala entra NO LUGAR da fala da reação daquele evento (não vira mais uma na fila).
      const carona = !cenaPropria(cena) && Boolean(r.reacao);
      if (carona && r.reacao) {
        fala = falaCena;
        reacao = {
          ...r.reacao,
          ...(cena.arte ? { arte: cena.arte } : {}),
          ...(cena.efeito ? { efeito: cena.efeito } : {}),
        };
        anuncio = [anuncio, dita].filter(Boolean).join(" ");
      }
      cenaDoEvento = {
        id: cena.id,
        ...(capitulo ? { capitulo } : {}),
        fala: falaCena,
        anuncio: dita,
        propria: !carona,
        ...(carona
          ? {}
          : { reacao: { efeito: cena.efeito ?? "surge", falas: [], ...(cena.arte ? { arte: cena.arte } : {}) } }),
      };
    }
  }
  return {
    ...r,
    estado: atual,
    ...(reacao ? { reacao } : {}),
    novas,
    fala,
    anuncio,
    ...(bastao ? { bastao: true } : {}),
    ...(charada ? { charada } : {}),
    ...(cenaDoEvento ? { cena: cenaDoEvento } : {}),
    ...(construiu ? { construiu } : {}),
    ...(cinema ? { cinema } : {}),
    ...(jogo ? { jogo } : {}),
  };
}

/** Quantas figurinhas distintas a pessoa tem, de quantas. */
export function progressoDoAlbum(
  estado: Pick<EstadoDaTemporada, "figurinhas">,
  tema: Pick<Tema, "figurinhas">,
): { tem: number; total: number } {
  return {
    tem: tema.figurinhas.filter((f) => (estado.figurinhas[f.id] ?? 0) > 0).length,
    total: tema.figurinhas.length,
  };
}
