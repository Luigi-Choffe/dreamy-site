import { AVALIADOR_PADRAO } from "../types";
import { charadaDaVez, lerCharadas, type RespostaDaCharada } from "./charadas";
import {
  conquistaPronta,
  estrelasAte,
  lerBichos,
  lerCortes,
  nomesDosBichos,
  totalCortado,
  visualDoMork,
} from "./fase3";
import { lerOnboarding, type EstadoDoOnboarding } from "./onboarding";
import type { OrigemDoPresente } from "./paraquedas";
import { lerPosicoes, type PosicaoNoQuadro } from "./quadro";
import { lerSelos, type SeloDesenhado } from "./traco";
import { preencher, type FigurinhaDoTema, type MarcoDoTema, type ReacaoDoTema, type Tema } from "./tema";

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

/** Grava (ou troca) o documento do avaliador na coleção, sem mexer nos outros. */
export function salvarNaColecao(
  docs: readonly TemporadaDoc[],
  avaliador: string,
  estado: EstadoDaTemporada,
  agora: Date,
): TemporadaDoc[] {
  const doc: TemporadaDoc = { id: avaliador, estado: lerEstado(estado), atualizadoEm: agora.toISOString() };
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
  | { tipo: "enviaria" }
  | { tipo: "nao_enviaria" }
  | { tipo: "assunto" }
  | { tipo: "ideia" }
  | { tipo: "reescreveu"; cortes?: { letterId: string; palavras: number } }
  | { tipo: "avancou" }
  | { tipo: "alimentou" }
  | { tipo: "pausa"; aceitou: boolean }
  | { tipo: "som"; ligado: boolean }
  | { tipo: "ong"; nome: string };

export interface Contexto {
  /** Cartas com nota DEPOIS do evento. */
  avaliadas: number;
  total: number;
  /** Quem avalia (para {nome}). */
  nome: string;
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
      const marco = tema.marcos.find((m) => m.cartas === ctx.avaliadas);
      const pausa = horaDaPausa(atual, ctx, tema);
      const fim = temporadaFechada(ctx.avaliadas, ctx.total);
      if (!marco || atual.marcos.includes(marco.cartas)) {
        return {
          estado: atual,
          ...vazio,
          novas,
          ...(pausa ? { oferecerPausa: true } : {}),
          ...(fim ? { presente: "fim" as const } : {}),
        };
      }
      atual = { ...atual, marcos: [...atual.marcos, marco.cartas] };
      ganhar(marco.reacao.figurinha);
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

/**
 * O evento, com as camadas da fase 3 por cima da base: palavras salvas e selo
 * da caneta, interjeição do visual chibi, estrelas, bastão nos marcos, a
 * conquista da caneca e a charada da vez. Continua PURO e sem nenhum dado de calibragem.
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
  return {
    ...r,
    estado: atual,
    novas,
    fala,
    anuncio: [r.anuncio, ...extras].filter(Boolean).join(" "),
    ...(bastao ? { bastao: true } : {}),
    ...(charada ? { charada } : {}),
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
