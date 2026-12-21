import { medidasDoModelo } from "./modelos";
import { proporcaoDoSvg } from "./mundo";
import type { ModeloDoTema, Tema } from "./tema";
import { distribuirVila, type LoteDaVila } from "./vila";

/**
 * PALCO (docs/TEMPORADAS.md): o que vai para a cena 3D, já resolvido, sem
 * desenhar nada. Junta o tema (mundo e modelos) com o que ela já construiu e
 * entrega uma lista simples: cada construção com o lote, cada morador com o
 * passeio. Quem desenha (temporada/tres) não conhece o tema nem o documento
 * da temporada. PURO.
 */

export interface ConstrucaoNoPalco {
  id: string;
  nome: string;
  /** Com modelo, é ele que aparece; sem, um totem com a arte 2D. */
  modelo?: ModeloDoTema;
  /** SVG da arte 2D (para o totem). */
  arte?: string;
  largura: number;
  altura: number;
  lote: LoteDaVila;
  /** Já foi construída: aparece na vila. */
  feita: boolean;
}

export interface MoradorNoPalco {
  id: string;
  nome: string;
  modelo?: ModeloDoTema;
  /** O id do modelo (para a cena saber quando o elenco traz um dublê dele). */
  modeloId?: string;
  arte?: string;
  largura: number;
  altura: number;
  tipo: "anda" | "voa" | "parado";
  /** A ordem dele no tema: decide o lugar de descanso e o desenho do passeio. */
  indice: number;
}

export interface DadosDoPalco {
  cores: { ceu?: { dia: string; tarde: string; noite: string }; chao?: string };
  forma: "praca" | "rua";
  /** Raio do chão. */
  raio: number;
  /** Raio livre no meio. */
  praca: number;
  construcoes: ConstrucaoNoPalco[];
  moradores: MoradorNoPalco[];
  /** Enfeites do tema (`mundo.decoracao`), com o modelo de cada um. */
  decoracao: Array<{ id: string; modelo: ModeloDoTema; quantidade: number; faixa: "dentro" | "borda" | "fora" }>;
  /** As cores da casa dela (para o confete sem cor própria). */
  festa?: string[];
}

/** Totem (sem modelo): a altura sai do `tamanho` (1 a 4) e a largura, da proporção da arte. */
export function medidasDoTotem(tamanho: number, proporcao: number): { largura: number; altura: number } {
  const altura = 1.1 + Math.max(1, Math.min(4, tamanho)) * 0.9;
  return { altura, largura: altura * Math.max(0.5, Math.min(1.6, proporcao)) };
}

export const ALTURA_DO_MORADOR_TOTEM = 1.1;

export function dadosDoPalco(args: {
  tema: Pick<Tema, "mundo" | "modelos">;
  artes: Readonly<Record<string, { svg: string; estatica: string }>>;
  /** A casa dela (construções com `casa` só valem para a casa certa). */
  casa?: string | undefined;
  /** Ids das construções prontas, ou "todas" (ferramenta de autor). */
  feitas: ReadonlySet<string> | "todas";
  /** Ids dos moradores presentes, ou "todos". */
  presentes: ReadonlySet<string> | "todos";
  /** Nomes já preenchidos dos moradores (marcadores resolvidos), por id. */
  nomes?: Readonly<Record<string, string>>;
  /** As cores da casa dela (acento e suave): viram o confete sem cor própria. */
  festa?: readonly string[];
}): DadosDoPalco {
  const { tema, artes } = args;
  const mundo = tema.mundo;
  const modelos = tema.modelos ?? {};
  const doTema = (mundo?.construcoes ?? []).filter((c) => !c.casa || c.casa === args.casa);
  const medidas = doTema.map((c) => {
    const modelo = c.modelo ? modelos[c.modelo] : undefined;
    const arte = artes[c.arte]?.estatica ?? artes[c.arte]?.svg;
    if (modelo) {
      const m = medidasDoModelo(modelo);
      return { modelo, arte, largura: m.largura, altura: m.altura, raio: m.raio };
    }
    const totem = medidasDoTotem(c.tamanho, proporcaoDoSvg(arte));
    return { modelo, arte, ...totem, raio: Math.max(0.6, totem.largura / 2) };
  });
  const vila = distribuirVila(
    doTema.map((c, i) => ({ id: c.id, camada: c.camada, raio: (medidas[i] as { raio: number }).raio, lote: c.lote })),
    { forma: mundo?.terreno?.forma, raio: mundo?.terreno?.raio },
  );
  const lotes = new Map(vila.lotes.map((l) => [l.id, l]));
  const construcoes: ConstrucaoNoPalco[] = [];
  doTema.forEach((c, i) => {
    const lote = lotes.get(c.id);
    const m = medidas[i];
    if (!lote || !m) return;
    construcoes.push({
      id: c.id,
      nome: c.nome,
      ...(m.modelo ? { modelo: m.modelo } : {}),
      ...(m.arte ? { arte: m.arte } : {}),
      largura: m.largura,
      altura: m.altura,
      lote,
      feita: args.feitas === "todas" || args.feitas.has(c.id),
    });
  });
  const moradores: MoradorNoPalco[] = [];
  (mundo?.moradores ?? []).forEach((m, indice) => {
    if (args.presentes !== "todos" && !args.presentes.has(m.id)) return;
    const modelo = m.modelo ? modelos[m.modelo] : undefined;
    const arte = artes[m.arte]?.estatica ?? artes[m.arte]?.svg;
    const medida = modelo ? medidasDoModelo(modelo) : undefined;
    moradores.push({
      id: m.id,
      nome: args.nomes?.[m.id] ?? m.nome,
      ...(modelo && m.modelo ? { modelo, modeloId: m.modelo } : {}),
      ...(arte ? { arte } : {}),
      largura: medida?.largura ?? ALTURA_DO_MORADOR_TOTEM * Math.max(0.5, Math.min(1.6, proporcaoDoSvg(arte))),
      altura: medida?.altura ?? ALTURA_DO_MORADOR_TOTEM,
      tipo: m.tipo,
      indice,
    });
  });
  return {
    cores: { ...(mundo?.ceu ? { ceu: mundo.ceu } : {}), ...(mundo?.chao ? { chao: mundo.chao } : {}) },
    forma: mundo?.terreno?.forma ?? "praca",
    raio: vila.raio,
    praca: vila.praca,
    construcoes,
    moradores,
    decoracao: (mundo?.decoracao ?? []).flatMap((d) => {
      const modelo = modelos[d.modelo];
      return modelo ? [{ id: d.modelo, modelo, quantidade: d.quantidade, faixa: d.faixa }] : [];
    }),
    ...(args.festa && args.festa.length > 0 ? { festa: [...args.festa] } : {}),
  };
}

export interface PassoDoMorador {
  x: number;
  y: number;
  z: number;
  /** Giro em y (radianos): a frente (+z) olha para onde ele vai. */
  giro: number;
  /** Estica e achata (escala em y; 1 = normal): o pulinho de quem anda, a asa de quem voa. */
  estica: number;
  /** Altura do chão (para a sombra de contato encolher quando ele sobe). */
  alto: number;
}

/** O lugar de descanso de um morador: um ponto da praça, pela ordem dele no tema. */
export function descansoDoMorador(indice: number, praca: number): { x: number; z: number } {
  // Ângulo de ouro: espalha sem alinhar, com qualquer quantidade.
  const a = 0.9 + indice * 2.399963;
  const r = praca * (0.34 + 0.2 * ((indice * 0.618) % 1));
  return { x: Math.sin(a) * r, z: Math.cos(a) * r };
}

/**
 * Onde o morador está no instante `ms`: função só do tempo (dá para pausar e
 * voltar). Quem anda faz um passeio em laço pela praça, com um pulinho a cada
 * passo (achata ao pousar, estica ao subir), vira o corpo para onde vai e, de
 * tempos em tempos, para e olha em volta. Quem voa dá voltas no alto, subindo
 * e descendo num arco suave, batendo asa. Quem é parado fica no lugar de
 * descanso, olhando para os lados.
 */
export function passoDoMorador(
  morador: Pick<MoradorNoPalco, "tipo" | "indice">,
  praca: number,
  ms: number,
): PassoDoMorador {
  const s = ms / 1000;
  const i = morador.indice;
  const fase = i * 1.7 + 0.4;
  if (morador.tipo === "parado") {
    const { x, z } = descansoDoMorador(i, praca);
    const respira = 1 + Math.sin(s * 1.6 + fase) * 0.02;
    return { x, y: 0, z, giro: Math.atan2(-x, -z) + Math.sin(s * 0.5 + fase) * 0.45, estica: respira, alto: 0 };
  }
  if (morador.tipo === "voa") {
    const r = praca * (0.55 + 0.12 * (i % 3));
    const w = (0.5 + 0.08 * (i % 4)) * (i % 2 === 0 ? 1 : -1);
    const a = fase + s * w;
    const y = 2.6 + 0.5 * (i % 3) + Math.sin(s * 0.9 + fase) * 0.55;
    return {
      x: Math.sin(a) * r,
      y,
      z: Math.cos(a) * r * 0.8,
      giro: a + (w > 0 ? Math.PI / 2 : -Math.PI / 2),
      estica: 1 + Math.sin(s * 9 + fase) * 0.14,
      alto: y,
    };
  }
  // Anda: uma curva fechada (duas frequências). O relógio dele "engasga" de tempos em tempos: é a parada.
  const alcance = praca * 0.78;
  const w = (0.8 / Math.max(2, alcance)) * (1 + 0.13 * (i % 3));
  const RITMO = 0.55;
  // u cresce com o tempo, mas a derivada (1 + cos) chega a zero uma vez por ciclo: ele para e recomeça.
  const u = s + Math.sin(s * RITMO + fase) / RITMO;
  const andando = (1 + Math.cos(s * RITMO + fase)) / 2;
  const a = u * w + fase;
  const b = a * 1.618 + fase * 0.5;
  const x = Math.sin(a) * alcance * 0.9;
  const z = Math.sin(b) * alcance * 0.62 + alcance * 0.1;
  const dx = Math.cos(a);
  const dz = Math.cos(b) * 1.618 * 0.69;
  const passo = Math.sin(s * 5.4 + fase);
  const pulo = Math.abs(passo) * 0.11 * Math.min(1, andando * 3);
  // Parado, olha em volta; andando, olha para a frente.
  const espia = (1 - Math.min(1, andando * 4)) * Math.sin(s * 1.9 + fase) * 0.7;
  return {
    x,
    y: pulo,
    z,
    giro: Math.atan2(dx, dz) + espia,
    // Achata perto do chão, estica no alto do pulo.
    estica: 1 + (Math.abs(passo) - 0.55) * 0.12 * Math.min(1, andando * 3),
    alto: pulo,
  };
}
