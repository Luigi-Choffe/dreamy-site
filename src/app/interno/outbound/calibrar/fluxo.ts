import type { AvaliacaoEntrada, OperacaoDeAvaliacao } from "@/lib/outbound/calibragem";
import { palavrasDoToque } from "@/lib/outbound/regras-carta";
import {
  MOTIVOS_AVALIACAO,
  TOQUES_SEGUINTES,
  type LetterToqueSeguinte,
  type LetterVeredito,
  type LetterVereditosDosToques,
  type LetterVersoesDosToques,
} from "@/lib/outbound/types";

/**
 * O fluxo do Calibrador como função PURA: estado mais ação dá o estado novo e
 * a lista do que precisa ser gravado. O componente só desenha e despacha; a
 * gravação (Server Action) é efeito de quem chama. Sem React aqui, para dar
 * para testar a fila, o desfazer e o "rever" sem navegador.
 */

export interface Rascunho {
  /** `null` = ainda lendo a carta (fase 1). Com veredito, a tela mostra os motivos (fase 2). */
  veredito: LetterVeredito | null;
  motivos: string[];
  comentario: string;
  /** "Eu escreveria assim". */
  versao: { assunto: string; corpo: string } | null;
  /** Veredito rápido do t2 ao t4, dado depois do veredito do t1. */
  toques: LetterVereditosDosToques;
  /** "Eu escreveria assim" do t2 ao t4 (só o corpo), também depois do veredito do t1. */
  versoesDosToques: LetterVersoesDosToques;
  /**
   * Os motivos que ela tinha marcado no OUTRO veredito, antes de trocar de lado: se ela voltar, eles
   * voltam. Só memória da tela (não faz parte da nota).
   */
  motivosDoOutroLado?: { veredito: LetterVeredito; motivos: string[] };
}

export const RASCUNHO_VAZIO: Rascunho = {
  veredito: null,
  motivos: [],
  comentario: "",
  versao: null,
  toques: {},
  versoesDosToques: {},
};

export interface Fluxo {
  /** A nota de cada carta como o navegador a conhece (otimista: pode ainda estar a caminho do banco). */
  avaliacoes: Record<string, AvaliacaoEntrada | undefined>;
  /** Cartas por avaliar, na ordem. A da frente é a que está na tela. */
  fila: string[];
  /** Avaliadas nesta sessão, na ordem: é a pilha do desfazer. */
  feitas: string[];
  rascunho: Rascunho;
  editando: boolean;
  /** Com `editando`: o toque seguinte aberto no editor. Ausente = o editor é do t1. */
  editandoToque?: LetterToqueSeguinte;
  resumo: boolean;
}

export type Acao =
  | { tipo: "veredito"; veredito: LetterVeredito }
  | { tipo: "motivo"; id: string }
  /** Veredito rápido de um toque seguinte; o mesmo veredito de novo desmarca. */
  | { tipo: "vereditoToque"; toque: LetterToqueSeguinte; veredito: LetterVeredito }
  | { tipo: "comentario"; texto: string }
  /** Grava o rascunho como está (ao sair do campo de comentário, por exemplo). */
  | { tipo: "guardar" }
  /** Sem `toque`, o editor do t1; com ele, o de um toque seguinte (só depois do veredito do t1). */
  | { tipo: "abrirEditor"; toque?: LetterToqueSeguinte }
  | { tipo: "fecharEditor" }
  | { tipo: "salvarVersao"; versao: { assunto: string; corpo: string } }
  | { tipo: "removerVersao" }
  | { tipo: "salvarVersaoDoToque"; toque: LetterToqueSeguinte; corpo: string }
  | { tipo: "removerVersaoDoToque"; toque: LetterToqueSeguinte }
  | { tipo: "proxima" }
  | { tipo: "pular" }
  | { tipo: "desfazer" }
  | { tipo: "rever"; id: string }
  | { tipo: "resumo"; aberto: boolean };

export interface Passo {
  fluxo: Fluxo;
  /** O que esta ação pede para gravar no store (vazio = nada). */
  gravar: OperacaoDeAvaliacao[];
}

/** A nota que o rascunho representa; `null` enquanto não há veredito. */
export function entradaDoRascunho(r: Rascunho): AvaliacaoEntrada | null {
  if (!r.veredito) return null;
  const comentario = r.comentario.trim();
  return {
    veredito: r.veredito,
    motivos: r.motivos,
    ...(comentario ? { comentario } : {}),
    ...(r.versao ? { versaoLuigi: r.versao } : {}),
    ...(Object.keys(r.toques).length > 0 ? { toques: { ...r.toques } } : {}),
    ...(Object.keys(r.versoesDosToques).length > 0 ? { versoesDosToques: { ...r.versoesDosToques } } : {}),
  };
}

function rascunhoDaNota(nota: AvaliacaoEntrada | undefined): Rascunho {
  if (!nota) return RASCUNHO_VAZIO;
  return {
    veredito: nota.veredito,
    motivos: [...nota.motivos],
    comentario: nota.comentario ?? "",
    versao: nota.versaoLuigi ?? null,
    toques: { ...(nota.toques ?? {}) },
    versoesDosToques: { ...(nota.versoesDosToques ?? {}) },
  };
}

/** O rascunho tem algo que ELA escreveu (comentário ou reescrita de qualquer toque)? */
export function temEscrita(r: Pick<Rascunho, "comentario" | "versao" | "versoesDosToques">): boolean {
  return r.comentario.trim() !== "" || r.versao !== null || Object.keys(r.versoesDosToques).length > 0;
}

/**
 * Há comentário ou reescrita na tela e ainda nenhum veredito? A nota só vai para o store com o veredito:
 * enquanto isso, sair da carta (pular, voltar, rever outra) jogaria o texto fora, e o fluxo recusa.
 */
export function escritaSemVeredito(r: Rascunho): boolean {
  return r.veredito === null && temEscrita(r);
}

export function fluxoInicial(
  cartas: ReadonlyArray<{ id: string; avaliacao?: AvaliacaoEntrada }>,
  abrirNoResumo = false,
): Fluxo {
  const avaliacoes: Fluxo["avaliacoes"] = {};
  for (const c of cartas) if (c.avaliacao) avaliacoes[c.id] = c.avaliacao;
  const fila = cartas.filter((c) => !c.avaliacao).map((c) => c.id);
  return {
    avaliacoes,
    fila,
    feitas: [],
    rascunho: RASCUNHO_VAZIO,
    editando: false,
    resumo: abrirNoResumo || fila.length === 0,
  };
}

export function passo(fluxo: Fluxo, acao: Acao): Passo {
  const atual = fluxo.fila[0];
  const nada: Passo = { fluxo, gravar: [] };
  const comRascunho = (rascunho: Rascunho, extra: Partial<Fluxo> = {}): Passo => {
    const nota = atual ? entradaDoRascunho(rascunho) : null;
    return {
      fluxo: { ...fluxo, ...extra, rascunho },
      gravar: atual && nota ? [{ letterId: atual, avaliacao: nota }] : [],
    };
  };

  switch (acao.tipo) {
    case "veredito": {
      if (!atual || fluxo.editando) return nada;
      if (fluxo.rascunho.veredito === acao.veredito) return nada;
      // Trocar de lado troca os motivos (os de "não enviaria" não valem para "enviaria"), mas não joga fora
      // os que ela já tinha marcado: se voltar ao veredito anterior (um toque sem querer na seta), eles voltam.
      const { motivosDoOutroLado: guardados, ...resto } = fluxo.rascunho;
      const deixados =
        resto.veredito && resto.motivos.length > 0 ? { veredito: resto.veredito, motivos: resto.motivos } : undefined;
      return comRascunho({
        ...resto,
        veredito: acao.veredito,
        motivos: guardados?.veredito === acao.veredito ? [...guardados.motivos] : [],
        ...(deixados ? { motivosDoOutroLado: deixados } : {}),
      });
    }
    case "motivo": {
      const veredito = fluxo.rascunho.veredito;
      if (!atual || !veredito) return nada;
      if (!MOTIVOS_AVALIACAO[veredito].some((m) => m.id === acao.id)) return nada;
      const tem = fluxo.rascunho.motivos.includes(acao.id);
      const motivos = tem ? fluxo.rascunho.motivos.filter((m) => m !== acao.id) : [...fluxo.rascunho.motivos, acao.id];
      return comRascunho({ ...fluxo.rascunho, motivos });
    }
    case "vereditoToque": {
      // Só depois do veredito do t1: os toques seguintes são lidos à luz do primeiro.
      if (!atual || !fluxo.rascunho.veredito || fluxo.editando) return nada;
      if (!TOQUES_SEGUINTES.includes(acao.toque)) return nada;
      const toques = { ...fluxo.rascunho.toques };
      if (toques[acao.toque] === acao.veredito) delete toques[acao.toque];
      else toques[acao.toque] = acao.veredito;
      return comRascunho({ ...fluxo.rascunho, toques });
    }
    case "comentario":
      return { fluxo: { ...fluxo, rascunho: { ...fluxo.rascunho, comentario: acao.texto } }, gravar: [] };
    case "guardar":
      return comRascunho(fluxo.rascunho);
    case "abrirEditor": {
      if (!atual || fluxo.editando) return nada;
      if (!acao.toque) return { fluxo: { ...fluxo, editando: true, editandoToque: undefined }, gravar: [] };
      // Os toques seguintes só aparecem depois do veredito do t1: a reescrita deles também.
      if (!fluxo.rascunho.veredito || !TOQUES_SEGUINTES.includes(acao.toque)) return nada;
      return { fluxo: { ...fluxo, editando: true, editandoToque: acao.toque }, gravar: [] };
    }
    case "fecharEditor":
      return { fluxo: { ...fluxo, editando: false, editandoToque: undefined }, gravar: [] };
    case "salvarVersao": {
      if (!atual) return nada;
      // Sem veredito ainda, a versão fica no rascunho e a tela volta para o veredito: quem decide é ela.
      // Antes, reescrever marcava "não enviaria" sozinho, e esse veredito inferido entrava na calibragem
      // como se fosse escolha dela. A nota só vai para o store com o veredito dado.
      return comRascunho({ ...fluxo.rascunho, versao: acao.versao }, { editando: false, editandoToque: undefined });
    }
    case "removerVersao":
      return comRascunho({ ...fluxo.rascunho, versao: null }, { editando: false, editandoToque: undefined });
    case "salvarVersaoDoToque": {
      if (!atual || !fluxo.rascunho.veredito || !TOQUES_SEGUINTES.includes(acao.toque)) return nada;
      const corpo = acao.corpo.trim();
      if (corpo === "") return nada;
      // Como no t1: reescrever não marca o veredito do toque por ela. O veredito rápido continua opcional.
      return comRascunho(
        { ...fluxo.rascunho, versoesDosToques: { ...fluxo.rascunho.versoesDosToques, [acao.toque]: { corpo } } },
        { editando: false, editandoToque: undefined },
      );
    }
    case "removerVersaoDoToque": {
      if (!atual || !fluxo.rascunho.versoesDosToques[acao.toque]) return nada;
      const { [acao.toque]: _fora, ...versoesDosToques } = fluxo.rascunho.versoesDosToques;
      return comRascunho({ ...fluxo.rascunho, versoesDosToques }, { editando: false, editandoToque: undefined });
    }
    case "proxima": {
      const nota = entradaDoRascunho(fluxo.rascunho);
      if (!atual || !nota || fluxo.editando) return nada;
      const fila = fluxo.fila.slice(1);
      return {
        fluxo: {
          ...fluxo,
          avaliacoes: { ...fluxo.avaliacoes, [atual]: nota },
          fila,
          feitas: [...fluxo.feitas.filter((id) => id !== atual), atual],
          // A próxima carta quase sempre chega em branco; se ela já tem nota no store (veredito desmarcado
          // com comentário ou reescrita, e pulada), a nota volta com ela.
          rascunho: rascunhoDaNota(fila[0] ? fluxo.avaliacoes[fila[0]] : undefined),
          resumo: fila.length === 0,
        },
        gravar: [{ letterId: atual, avaliacao: nota }],
      };
    }
    case "pular": {
      // Só pula carta sem veredito: com veredito a nota já foi gravada, e sair dela é "Próxima" ou "Desfazer".
      if (!atual || fluxo.rascunho.veredito || fluxo.editando || fluxo.fila.length < 2) return nada;
      // Com comentário ou reescrita ainda sem veredito, sair da carta jogaria fora o que ela escreveu
      // (a nota só vai para o store com o veredito): a tela pede o veredito antes.
      if (escritaSemVeredito(fluxo.rascunho)) return nada;
      const fila = [...fluxo.fila.slice(1), atual];
      return {
        fluxo: { ...fluxo, fila, rascunho: rascunhoDaNota(fila[0] ? fluxo.avaliacoes[fila[0]] : undefined) },
        gravar: [],
      };
    }
    case "desfazer": {
      if (fluxo.editando) return nada;
      if (atual && fluxo.rascunho.veredito) {
        // Desfaz o veredito da carta que está na tela.
        if (!temEscrita(fluxo.rascunho)) {
          // Nota só com veredito e motivos: sai do store inteira.
          const { [atual]: _fora, ...avaliacoes } = fluxo.avaliacoes;
          return {
            fluxo: { ...fluxo, avaliacoes, rascunho: { ...fluxo.rascunho, veredito: null, motivos: [] } },
            gravar: [{ letterId: atual, avaliacao: null }],
          };
        }
        // Há comentário ou reescrita: a nota FICA no store como está (com o que ela escreveu). Antes ia
        // `null` e o texto ficava só no rascunho da tela: um segundo Desfazer, um Pular ou recarregar
        // apagava tudo, com a lateral ainda dizendo "sua versão está salva". A tela volta a pedir o veredito.
        const nota = entradaDoRascunho(fluxo.rascunho) as AvaliacaoEntrada;
        return {
          fluxo: {
            ...fluxo,
            avaliacoes: { ...fluxo.avaliacoes, [atual]: nota },
            rascunho: { ...fluxo.rascunho, veredito: null, motivos: [] },
          },
          gravar: [{ letterId: atual, avaliacao: nota }],
        };
      }
      // Sem veredito na tela: VOLTA para a carta anterior, com a nota no lugar (como o "rever"). Nada sai
      // do store: para mudar a nota dela, é só mexer; para tirar o veredito, Desfazer de novo.
      const ultima = fluxo.feitas.at(-1);
      if (!ultima || !fluxo.avaliacoes[ultima]) return nada;
      if (escritaSemVeredito(fluxo.rascunho)) return nada;
      return {
        fluxo: {
          ...fluxo,
          fila: [ultima, ...fluxo.fila.filter((id) => id !== ultima)],
          feitas: fluxo.feitas.slice(0, -1),
          rascunho: rascunhoDaNota(fluxo.avaliacoes[ultima]),
          resumo: false,
        },
        gravar: [],
      };
    }
    case "rever": {
      // Reabre uma carta já avaliada com a nota no lugar: nada muda no store até ele mexer.
      if (!fluxo.avaliacoes[acao.id] || fluxo.editando) return nada;
      if (atual && atual !== acao.id && !fluxo.resumo && escritaSemVeredito(fluxo.rascunho)) return nada;
      // A carta da tela tem veredito e ainda não foi fechada: fecha antes (como o resumo faz). Sem isso o
      // rascunho dela (comentário, motivos, reescrita) era descartado e a nota voltava em branco.
      if (atual && atual !== acao.id && fluxo.rascunho.veredito && !fluxo.resumo) {
        const fechada = passo(fluxo, { tipo: "proxima" });
        if (fechada.fluxo === fluxo) return nada;
        const reaberta = passo(fechada.fluxo, acao);
        return { fluxo: reaberta.fluxo, gravar: [...fechada.gravar, ...reaberta.gravar] };
      }
      return {
        fluxo: {
          ...fluxo,
          fila: [acao.id, ...fluxo.fila.filter((id) => id !== acao.id)],
          feitas: fluxo.feitas.filter((id) => id !== acao.id),
          rascunho: rascunhoDaNota(fluxo.avaliacoes[acao.id]),
          resumo: false,
        },
        gravar: [],
      };
    }
    case "resumo": {
      if (!acao.aberto) {
        if (fluxo.fila.length === 0) return nada;
        return { fluxo: { ...fluxo, resumo: false }, gravar: [] };
      }
      // Abrir o resumo com um veredito na tela fecha essa carta antes: o resumo conta o que o store tem.
      const base = fluxo.editando ? nada : passo(fluxo, { tipo: "proxima" });
      return { fluxo: { ...base.fluxo, resumo: true, editando: false }, gravar: base.gravar };
    }
  }
}

/**
 * O que ainda deixaria a nota da carta mais rica, lido ANTES de seguir para a
 * próxima. É só aviso (a tela nunca bloqueia): o primeiro "Próxima" mostra o
 * que falta, o segundo segue assim mesmo.
 * - `assunto`: a carta traz os três assuntos do guia v4 e nenhum foi escolhido;
 * - `porque`: "não enviaria" sem motivo, sem comentário e sem reescrita (a nota
 *   diz que não, mas não ensina o porquê).
 */
export type PendenciaDaCarta = "assunto" | "porque";

export function pendenciasDaCarta(
  rascunho: Pick<Rascunho, "veredito" | "motivos" | "comentario" | "versao">,
  opcoes: { temAssuntos: boolean; assuntoEscolhido: boolean },
): PendenciaDaCarta[] {
  const out: PendenciaDaCarta[] = [];
  if (opcoes.temAssuntos && !opcoes.assuntoEscolhido) out.push("assunto");
  if (
    rascunho.veredito === "nao_enviaria" &&
    rascunho.motivos.length === 0 &&
    rascunho.comentario.trim() === "" &&
    !rascunho.versao
  ) {
    out.push("porque");
  }
  return out;
}

/** As contagens do que a pessoa ensinou no lote (tela final, antes da festa da temporada). */
export interface EnsinadoNoLote {
  avaliadas: number;
  total: number;
  enviaria: number;
  naoEnviaria: number;
  /** Cartas com pelo menos um motivo marcado. */
  comMotivo: number;
  comentarios: number;
  /** Reescritas do t1. */
  reescritas: number;
  /** Reescritas de cada toque seguinte (uma carta pode ter as três). */
  reescritasPorToque: Record<LetterToqueSeguinte, number>;
  /** Cartas com alguma reescrita (t1 ou toque seguinte): a mesma conta da doação. */
  cartasReescritas: number;
  /** Cartas com veredito em pelo menos um toque seguinte (t2 a t4). */
  comToques: number;
  /** Assunto escolhido (inclui "nenhum"), entre as cartas que oferecem os três assuntos. */
  assuntos: number;
  comAssuntos: number;
  ideias: number;
  comIdeias: number;
}

export function ensinadoNoLote(
  cartas: ReadonlyArray<{ id: string; assuntosAlternativos?: unknown[]; ideias?: unknown[] }>,
  avaliacoes: Fluxo["avaliacoes"],
  escolhas: Readonly<Record<string, { assunto?: unknown; ideia?: unknown } | undefined>>,
): EnsinadoNoLote {
  const r: EnsinadoNoLote = {
    avaliadas: 0,
    total: cartas.length,
    enviaria: 0,
    naoEnviaria: 0,
    comMotivo: 0,
    comentarios: 0,
    reescritas: 0,
    reescritasPorToque: { t2: 0, t3: 0, t4: 0 },
    cartasReescritas: 0,
    comToques: 0,
    assuntos: 0,
    comAssuntos: 0,
    ideias: 0,
    comIdeias: 0,
  };
  for (const c of cartas) {
    const nota = avaliacoes[c.id];
    const escolha = escolhas[c.id];
    if (c.assuntosAlternativos?.length === 3) {
      r.comAssuntos += 1;
      if (escolha?.assunto !== undefined) r.assuntos += 1;
    }
    if (c.ideias && c.ideias.length > 0) {
      r.comIdeias += 1;
      if (escolha?.ideia !== undefined) r.ideias += 1;
    }
    if (!nota) continue;
    r.avaliadas += 1;
    if (nota.veredito === "enviaria") r.enviaria += 1;
    else r.naoEnviaria += 1;
    if (nota.motivos.length > 0) r.comMotivo += 1;
    if (nota.comentario?.trim()) r.comentarios += 1;
    if (nota.versaoLuigi) r.reescritas += 1;
    let reescreveuToque = false;
    for (const t of TOQUES_SEGUINTES) {
      if (!nota.versoesDosToques?.[t]) continue;
      r.reescritasPorToque[t] += 1;
      reescreveuToque = true;
    }
    if (nota.versaoLuigi || reescreveuToque) r.cartasReescritas += 1;
    if (nota.toques && Object.keys(nota.toques).length > 0) r.comToques += 1;
  }
  return r;
}

/**
 * Faixa de palavras de um toque seguinte no editor, lida das regras da carta
 * (regras-carta.ts, as mesmas do revisor e do resumo de limites do guia v4):
 * t2 e t3 só com teto; t4 com piso e teto.
 */
export function faixaDoToque(toque: LetterToqueSeguinte): { min?: number; max: number } {
  const p = palavrasDoToque(toque);
  return toque === "t4" ? { min: p.min, max: p.max } : { max: p.max };
}

/**
 * A escolha rápida de agora com UM campo de volta ao que era antes do toque que falhou. Antes a tela
 * inteira voltava ao retrato de antes do toque: falhar o assunto apagava a ideia já gravada. Puro.
 */
export function voltarCampo<T extends object, K extends keyof T>(agora: T, anterior: T, campo: K): T {
  const { [campo]: _falhou, ...resto } = agora;
  return (anterior[campo] === undefined ? resto : { ...resto, [campo]: anterior[campo] }) as T;
}
