import { gatilhoAtingido, type BaseDosGatilhos, type EstadoDosGatilhos } from "./gatilhos";
import type { Vec3 } from "./modelos";
import type { CenaDoCinema, QuadroDaCamera, QuandoDoCinema, Tema } from "./tema";

/**
 * CINEMA (docs/TEMPORADAS.md): cutscenes, filmes curtos em 3D. Aqui só as
 * contas, sem desenhar nada: quando uma cena toca, e a LINHA DO TEMPO dela
 * (câmera, atores, efeitos e legendas numa fração t de 0 a 1). Tudo é função
 * do tempo, sem estado: dá para tocar, pausar, pular e tirar o quadro de
 * qualquer instante. Nunca lê nem grava nota, assunto, ideia ou edição. PURO.
 */

/* ─── Estado e gatilhos ───────────────────────────────────────────────────── */

export interface CinemaVisto {
  /** Quando ela viu (pulada conta como vista). */
  em: string;
}

const ID_RE = /^[a-z0-9-]{1,40}$/;

export function lerCinema(raw: unknown): Record<string, CinemaVisto> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, CinemaVisto> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, 40)) {
    if (!ID_RE.test(id) || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const em = (v as Record<string, unknown>).em;
    if (typeof em === "string" && em.length <= 40 && Number.isFinite(Date.parse(em))) out[id] = { em };
  }
  return out;
}

export interface EstadoParaOCinema extends EstadoDosGatilhos {
  casa?: string;
  cinema: Readonly<Record<string, CinemaVisto>>;
  /** Disparadas que ainda não tocaram (a fila sobrevive a recarregar a página). */
  cinemaNaFila?: readonly string[];
}

/** Quantas cutscenes cabem esperando (o tema tem no máximo 16). */
const FILA_MAX = 16;

/** Lê a fila do documento com defesa: só ids válidos, sem repetir, com teto. */
export function lerFilaDoCinema(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((x): x is string => typeof x === "string" && ID_RE.test(x)))].slice(0, FILA_MAX);
}

/** As disparadas entram na fila do documento (sem repetir e sem as já vistas). */
export function enfileirarCinema<T extends { cinema: Readonly<Record<string, CinemaVisto>>; cinemaNaFila: string[] }>(
  estado: T,
  ids: readonly string[],
): T {
  const novas = ids.filter((id) => !estado.cinema[id] && !estado.cinemaNaFila.includes(id));
  if (novas.length === 0) return estado;
  return { ...estado, cinemaNaFila: [...estado.cinemaNaFila, ...novas].slice(0, FILA_MAX) };
}

/**
 * As cutscenes que esperam para tocar, na ordem: as que o documento guardou
 * como disparadas, que o tema ainda tem e que ela não viu. É o que a página
 * recoloca na fila ao abrir (recarregar com uma cutscene esperando não a perde).
 */
export function cinemaEsperando(
  estado: { cinema: Readonly<Record<string, CinemaVisto>>; cinemaNaFila?: readonly string[]; casa?: string },
  tema: Pick<Tema, "cinema">,
): string[] {
  const doTema = new Map((tema.cinema?.cenas ?? []).map((c) => [c.id, c]));
  return (estado.cinemaNaFila ?? []).filter((id) => {
    const c = doTema.get(id);
    return Boolean(c) && !estado.cinema[id] && (!c?.casa || c.casa === estado.casa);
  });
}

const atingido = (q: QuandoDoCinema, estado: EstadoParaOCinema, base: BaseDosGatilhos): boolean =>
  "casa" in q ? Boolean(estado.casa) : gatilhoAtingido(q, estado, base);

/**
 * As cutscenes que ESTE evento disparou: o gatilho não valia antes e passou a
 * valer agora, e ela ainda não viu. Na ordem do tema (a tela toca uma por
 * ação; as outras esperam). Gatilho que já valia antes (tema novo no meio do
 * lote) não toca sozinho: cutscene atrasada não vira fila.
 */
export function cinemaDoEvento(
  antes: EstadoParaOCinema,
  depois: EstadoParaOCinema,
  baseAntes: BaseDosGatilhos,
  baseDepois: BaseDosGatilhos,
  tema: Pick<Tema, "cinema">,
): CenaDoCinema[] {
  return (tema.cinema?.cenas ?? []).filter(
    (c) =>
      !depois.cinema[c.id] &&
      (!c.casa || c.casa === depois.casa) &&
      atingido(c.quando, depois, baseDepois) &&
      !atingido(c.quando, antes, baseAntes),
  );
}

/** A cena foi aberta (ou pulada): fica vista. */
export function verCinema<T extends { cinema: Readonly<Record<string, CinemaVisto>> }>(
  estado: T,
  id: string,
  agora: Date,
): T {
  if (estado.cinema[id]) return estado;
  // Vista sai da fila do documento (se o estado tiver uma).
  const fila = (estado as { cinemaNaFila?: readonly string[] }).cinemaNaFila;
  return {
    ...estado,
    cinema: { ...estado.cinema, [id]: { em: agora.toISOString() } },
    ...(fila ? { cinemaNaFila: fila.filter((x) => x !== id) } : {}),
  };
}

/** As cutscenes que ela já viu, na ordem em que viu (para o "ver de novo" do diário). */
export function cinemaVisto(
  estado: { cinema: Readonly<Record<string, CinemaVisto>> },
  tema: Pick<Tema, "cinema">,
): Array<{ cena: CenaDoCinema; em: string }> {
  return (tema.cinema?.cenas ?? [])
    .map((cena, i) => ({ cena, i, em: estado.cinema[cena.id]?.em }))
    .filter((x): x is { cena: CenaDoCinema; i: number; em: string } => typeof x.em === "string")
    .sort((a, b) => Date.parse(a.em) - Date.parse(b.em) || a.i - b.i)
    .map(({ cena, em }) => ({ cena, em }));
}

/** O céu da cena: o pedido, ou o da hora real do navegador. */
export type Periodo = "dia" | "tarde" | "noite";
export function periodoDaHora(hora: number): Periodo {
  return hora >= 6 && hora < 16 ? "dia" : hora >= 16 && hora < 19 ? "tarde" : "noite";
}
export function ceuDaCena(cena: Pick<CenaDoCinema, "ceu">, hora: number): Periodo {
  return cena.ceu === "agora" ? periodoDaHora(hora) : cena.ceu;
}

/* ─── Suavização ──────────────────────────────────────────────────────────── */

const limitar = (v: number) => Math.max(0, Math.min(1, v));

export type Suave = "entra" | "sai" | "ambos" | "linear";

/** A fração u (0 a 1) com aceleração no começo, no fim, nos dois ou em nenhum. */
export function suavizarTempo(tipo: Suave, u: number): number {
  const x = limitar(u);
  if (tipo === "entra") return x * x * x;
  if (tipo === "sai") return 1 - (1 - x) ** 3;
  if (tipo === "ambos") return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2;
  return x;
}

/** Quanto da janela [de, ate] já passou em t (0 antes, 1 depois). Janela de tamanho zero é um degrau. */
export function progressoDaJanela(de: number, ate: number, t: number): number {
  if (ate <= de) return t >= de ? 1 : 0;
  return limitar((t - de) / (ate - de));
}

/** Passa um pouco do alvo e volta (para surgir e construir com "mola"). */
export function mola(u: number): number {
  const x = limitar(u);
  const c = 1.70158;
  return 1 + (c + 1) * (x - 1) ** 3 + c * (x - 1) ** 2;
}

/** Cai e quica até parar: 1 no alto, 0 no chão. */
export function quique(u: number): number {
  const x = limitar(u);
  const n = 7.5625;
  const d = 2.75;
  let y: number;
  if (x < 1 / d) y = n * x * x;
  else if (x < 2 / d) y = n * (x - 1.5 / d) ** 2 + 0.75;
  else if (x < 2.5 / d) y = n * (x - 2.25 / d) ** 2 + 0.9375;
  else y = n * (x - 2.625 / d) ** 2 + 0.984375;
  return 1 - y;
}

/* ─── Câmera ──────────────────────────────────────────────────────────────── */

export interface Pose {
  pos: Vec3;
  olha: Vec3;
}

/** Quem a câmera pode seguir: onde está (a base, no chão) e a altura dele. */
export interface AlvoDaCamera {
  pos: Vec3;
  altura: number;
  /** Para onde a frente dele olha (graus em y; 0 = +z). O `angulo` do quadro conta a partir daqui. */
  giro?: number;
}

export const CAMERA_RELATIVA = Object.freeze({ distancia: 9, altura: 4, angulo: 30 });

/** A pose "geral": a vila inteira no quadro, de três quartos, um pouco de cima. */
export function poseGeral(raioDaVila: number, alturaDaVila: number): Pose {
  const r = Math.max(4, raioDaVila);
  const d = r * 1.95 + alturaDaVila * 0.7;
  return {
    pos: [d * Math.sin(0.5), r * 0.68 + alturaDaVila * 0.5, d * Math.cos(0.5)],
    // Olha um pouco acima do chão: sobra céu em cima da vila (para fogos e estrelas).
    olha: [0, Math.max(1, alturaDaVila * 0.55), 0],
  };
}

/**
 * Um quadro-chave vira posição e alvo. O relativo orbita o alvo e olha para o
 * meio da altura dele. O ângulo conta a partir da FRENTE do alvo: 0 = de
 * frente para a fachada; 90 = pelo lado direito de quem olha a fachada... do
 * ponto de vista do alvo, o lado +x dele; 180 = por trás. Assim a cena não
 * depende de onde o motor pôs o lote. Alvo que não existe na hora (construção
 * ainda não erguida) cai para a geral.
 */
export function resolverQuadro(
  quadro: QuadroDaCamera,
  alvos: (id: string) => AlvoDaCamera | undefined,
  geral: Pose,
): Pose {
  if ("pos" in quadro) return { pos: [...quadro.pos], olha: [...quadro.olha] };
  if ("geral" in quadro) return geral;
  const alvo = alvos(quadro.alvo);
  if (!alvo) return geral;
  const distancia = quadro.distancia ?? CAMERA_RELATIVA.distancia;
  const altura = quadro.altura ?? CAMERA_RELATIVA.altura;
  const angulo = (((quadro.angulo ?? CAMERA_RELATIVA.angulo) + (alvo.giro ?? 0)) * Math.PI) / 180;
  const [x, y, z] = alvo.pos;
  return {
    pos: [x + Math.sin(angulo) * distancia, y + altura, z + Math.cos(angulo) * distancia],
    olha: [x, y + alvo.altura * 0.5, z],
  };
}

const hermite = (p0: number, p1: number, m0: number, m1: number, u: number) => {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1;
};

/**
 * A câmera em t: passa por todos os quadros-chave com velocidade contínua
 * (curva de Hermite com tangentes pelo tempo dos vizinhos), saindo parada do
 * primeiro e chegando parada no último. Antes do primeiro e depois do último,
 * fica neles.
 */
export function cameraEm(quadros: ReadonlyArray<{ t: number; pose: Pose }>, t: number): Pose {
  const n = quadros.length;
  const primeiro = quadros[0];
  const ultimo = quadros[n - 1];
  if (!primeiro || !ultimo) return { pos: [0, 5, 12], olha: [0, 1, 0] };
  if (t <= primeiro.t) return primeiro.pose;
  if (t >= ultimo.t) return ultimo.pose;
  let i = 0;
  while (i < n - 2 && t >= (quadros[i + 1] as { t: number }).t) i += 1;
  const a = quadros[i] as { t: number; pose: Pose };
  const b = quadros[i + 1] as { t: number; pose: Pose };
  const dt = b.t - a.t;
  if (dt <= 0) return b.pose;
  const u = (t - a.t) / dt;
  const eixo = (campo: "pos" | "olha", e: 0 | 1 | 2) => {
    const v = (k: number) => (quadros[k] as { pose: Pose }).pose[campo][e];
    const tk = (k: number) => (quadros[k] as { t: number }).t;
    // Tangente no quadro k: a inclinação entre os vizinhos (zero nas pontas: sai e chega parada).
    const tangente = (k: number) => {
      if (k <= 0 || k >= n - 1) return 0;
      const vao = tk(k + 1) - tk(k - 1);
      return vao <= 0 ? 0 : (v(k + 1) - v(k - 1)) / vao;
    };
    return hermite(v(i), v(i + 1), tangente(i) * dt, tangente(i + 1) * dt, u);
  };
  return {
    pos: [eixo("pos", 0), eixo("pos", 1), eixo("pos", 2)],
    olha: [eixo("olha", 0), eixo("olha", 1), eixo("olha", 2)],
  };
}

/** O ritmo que a `trilha` pede: a pressa das partículas e o quanto a câmera balança. Sem áudio. */
export function ritmoDaTrilha(trilha: CenaDoCinema["trilha"]): { particulas: number; mao: number } {
  if (trilha === "calma") return { particulas: 0.8, mao: 0.6 };
  if (trilha === "tensa") return { particulas: 1.25, mao: 1.7 };
  if (trilha === "festa") return { particulas: 1.15, mao: 1.15 };
  return { particulas: 1, mao: 1 };
}

/**
 * O balanço de "câmera na mão" em `ms`: um desvio pequeno e lento na mira
 * (unidades do mundo por unidade de distância até o alvo), função só do tempo.
 * `mao` 0 = trilho firme; 1 = bem solta.
 */
export function balancoDaMao(ms: number, mao: number): { x: number; y: number } {
  const s = ms / 1000;
  const forca = Math.max(0, Math.min(2, mao)) * 0.012;
  if (forca === 0) return { x: 0, y: 0 };
  return {
    x: (Math.sin(s * 0.83) + Math.sin(s * 1.71 + 1.3) * 0.5) * forca,
    y: (Math.sin(s * 1.07 + 0.6) + Math.sin(s * 2.03 + 2.1) * 0.45) * forca * 0.8,
  };
}

/* ─── Atores ──────────────────────────────────────────────────────────────── */

export interface EstadoDoAtor {
  pos: Vec3;
  /** Graus, na ordem X, Y, Z. */
  rot: Vec3;
  escala: number;
  visivel: boolean;
  /** Durante um "construir": quanto da obra já subiu (0 a 1). Ausente fora dela. */
  obra?: number;
}

type AcaoDoCinema = CenaDoCinema["acoes"][number];

/** As ações que fazem alguém APARECER: antes da primeira delas, ele ainda não está em cena. */
const ENTRADAS: ReadonlyArray<AcaoDoCinema["tipo"]> = ["surgir", "cair", "construir"];

/**
 * O ator em t: parte do estado de base e aplica as ações dele na ordem em que
 * começam. Cada ação é uma função do tempo (nada acumula de quadro em quadro).
 */
export function atorEm(base: EstadoDoAtor, acoes: readonly AcaoDoCinema[], t: number, duracaoMs: number): EstadoDoAtor {
  const ator: EstadoDoAtor = { pos: [...base.pos], rot: [...base.rot], escala: base.escala, visivel: base.visivel };
  const minhas = [...acoes].sort((a, b) => a.de - b.de);
  const entrada = minhas.find((a) => ENTRADAS.includes(a.tipo));
  if (entrada && t < entrada.de) ator.visivel = false;
  let salto = 0;
  for (const acao of minhas) {
    if (t < acao.de) continue;
    const p = progressoDaJanela(acao.de, acao.ate, t);
    const u = suavizarTempo(acao.suave, p);
    switch (acao.tipo) {
      case "mover": {
        const para = acao.para ?? ator.pos;
        ator.pos = [
          ator.pos[0] + (para[0] - ator.pos[0]) * u,
          ator.pos[1] + (para[1] - ator.pos[1]) * u,
          ator.pos[2] + (para[2] - ator.pos[2]) * u,
        ];
        break;
      }
      case "girar": {
        const giro: Vec3 = acao.para ?? [0, acao.valor ?? 360, 0];
        ator.rot = [ator.rot[0] + giro[0] * u, ator.rot[1] + giro[1] * u, ator.rot[2] + giro[2] * u];
        break;
      }
      case "escalar":
        ator.escala += ((acao.valor ?? 1) - ator.escala) * u;
        break;
      case "surgir":
        ator.visivel = true;
        ator.escala *= Math.max(0, mola(p));
        break;
      case "sumir":
        ator.escala *= 1 - u;
        if (p >= 1) ator.visivel = false;
        break;
      case "pular":
        salto += (acao.valor ?? 1) * Math.sin(Math.PI * p);
        break;
      case "flutuar": {
        // Sobe e desce devagar enquanto durar a janela (um ciclo a cada 1,8 s, voltando ao lugar no fim).
        const ciclos = Math.max(1, Math.round(((acao.ate - acao.de) * duracaoMs) / 1800));
        salto += (acao.valor ?? 0.4) * Math.sin(2 * Math.PI * ciclos * p) * (p >= 1 ? 0 : 1);
        break;
      }
      case "cair":
        ator.visivel = true;
        salto += (acao.valor ?? 6) * quique(p);
        break;
      case "construir":
        ator.visivel = true;
        if (p < 1) ator.obra = p;
        break;
    }
  }
  ator.pos[1] += salto;
  return ator;
}

/* ─── Efeitos e legendas ──────────────────────────────────────────────────── */

/** Os efeitos que estão no ar em t, com quanto da janela de cada um já passou. */
export function efeitosEm(efeitos: CenaDoCinema["efeitos"], t: number): Array<{ indice: number; progresso: number }> {
  const ativos: Array<{ indice: number; progresso: number }> = [];
  efeitos.forEach((e, indice) => {
    if (t >= e.de && t <= e.ate) ativos.push({ indice, progresso: progressoDaJanela(e.de, e.ate, t) });
  });
  return ativos;
}

/** A legenda da vez em t (a última que começou e ainda não acabou), ou -1. */
export function legendaEm(legendas: CenaDoCinema["legendas"], t: number): number {
  let da_vez = -1;
  legendas.forEach((l, i) => {
    if (t >= l.de && t <= l.ate) da_vez = i;
  });
  return da_vez;
}

/** O cartão de título fica no começo: os primeiros 2,6 s, sem passar de 30% do filme. */
export function cartaoDeTituloAte(duracaoMs: number): number {
  return Math.min(0.3, 2600 / Math.max(1, duracaoMs));
}

/** Um número pseudoaleatório estável (para efeitos que não mudam de um quadro para o outro). */
export function acaso(semente: number): number {
  const x = Math.sin(semente * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
