import { medidasDoModelo } from "./modelos";
import { proporcaoDoSvg } from "./mundo";
import type { ModeloDoTema, Tema } from "./tema";
import {
  caminhosDaVila,
  distribuirAderecos,
  distribuirVila,
  espalharDecoracao,
  frenteDoPosto,
  ilhaDaVila,
  type Enfeite,
  type Ilha,
  type LoteDaVila,
} from "./vila";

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
  /** Está na vila agora (vêm todos os do tema: quem chega com a janela aberta aparece sem remontar). */
  presente: boolean;
}

export interface PersonagemNoPalco {
  id: string;
  nome: string;
  modelo: ModeloDoTema;
  modeloId: string;
  altura: number;
  largura: number;
  /** Id da construção ou do adereço onde ele fica (sem posto, anda pela praça). */
  posto?: string;
  /** Quantos personagens do mesmo posto vêm antes dele (para não ficarem um em cima do outro). */
  vez: number;
  /** A ordem dele entre quem anda pela praça (depois dos moradores). */
  indice: number;
  presente: boolean;
}

export interface AderecoNoPalco {
  id: string;
  nome: string;
  modelo: ModeloDoTema;
  modeloId: string;
  escala: number;
  altura: number;
  lote: LoteDaVila;
  presente: boolean;
  /** Objeto de pista: clicar nele é clicar neste alvo (o `onde` da pista). */
  aliasDe?: string;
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
  /** Jogo: gente da vila (todos os do tema; `presente` diz quem está lá agora). */
  personagens: PersonagemNoPalco[];
  /** Jogo: coisas soltas (todas as do tema, cada uma com o lugar reservado). */
  aderecos: AderecoNoPalco[];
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
  /** Jogo: personagens e adereços que estão na vila agora (ausente = todos). */
  personagens?: ReadonlySet<string> | "todos";
  aderecos?: ReadonlySet<string> | "todos";
  /** Jogo: as pistas com objeto próprio (`modelo`) que esperam na vila: aparecem ao lado do `onde`. */
  pistas?: ReadonlyArray<{ id: string; modelo: string; onde: string }>;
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
      presente: args.presentes === "todos" || args.presentes.has(m.id),
    });
  });
  // Jogo: adereços (cada um reserva o lugar dele, pronto ou não) e personagens.
  const doMundo = mundo?.aderecos ?? [];
  const lugares = distribuirAderecos(
    doMundo.flatMap((a) => {
      const modelo = modelos[a.modelo];
      if (!modelo) return [];
      const m = medidasDoModelo(modelo);
      const e = a.escala ?? 1;
      return [{ id: a.id, raio: m.raio * e, altura: m.max[1] * e, em: a.em, perto: a.perto, faixa: a.faixa }];
    }),
    { praca: vila.praca, forma: mundo?.terreno?.forma, lotes: vila.lotes },
  );
  const aderecos: AderecoNoPalco[] = [];
  for (const a of doMundo) {
    const modelo = modelos[a.modelo];
    const lote = lugares.find((l) => l.id === a.id);
    if (!modelo || !lote) continue;
    aderecos.push({
      id: a.id,
      nome: a.nome,
      modelo,
      modeloId: a.modelo,
      escala: a.escala ?? 1,
      altura: medidasDoModelo(modelo).max[1] * (a.escala ?? 1),
      lote,
      presente: !args.aderecos || args.aderecos === "todos" || args.aderecos.has(a.id),
    });
  }
  // O objeto de uma pista fica do lado esquerdo da porta de onde ela está (construção ou adereço). Com mais
  // de uma pista no mesmo lugar, os objetos se alternam dos dois lados da porta, cada vez mais para fora.
  const pistasAli = new Map<string, number>();
  for (const pista of args.pistas ?? []) {
    const modelo = modelos[pista.modelo];
    const onde = lotes.get(pista.onde) ?? lugares.find((l) => l.id === pista.onde);
    if (!modelo || !onde) continue;
    const quantas = pistasAli.get(pista.onde) ?? 0;
    pistasAli.set(pista.onde, quantas + 1);
    const lugar = frenteDoPosto(onde, 1 + quantas);
    const m = medidasDoModelo(modelo);
    aderecos.push({
      id: `pista-${pista.id}`.slice(0, 46),
      nome: "",
      modelo,
      modeloId: pista.modelo,
      escala: 1,
      altura: m.max[1],
      lote: { id: `pista-${pista.id}`, x: lugar.x, z: lugar.z, giro: lugar.giro, raio: m.raio, anel: -3 },
      presente: true,
      aliasDe: pista.onde,
    });
  }
  const personagens: PersonagemNoPalco[] = [];
  const noPosto = new Map<string, number>();
  (mundo?.personagens ?? []).forEach((p, i) => {
    const modelo = modelos[p.modelo];
    if (!modelo) return;
    const m = medidasDoModelo(modelo);
    const vez = p.posto ? (noPosto.get(p.posto) ?? 0) : 0;
    if (p.posto) noPosto.set(p.posto, vez + 1);
    personagens.push({
      id: p.id,
      nome: p.nome,
      modelo,
      modeloId: p.modelo,
      altura: m.max[1],
      largura: m.largura,
      ...(p.posto ? { posto: p.posto } : {}),
      vez,
      indice: (mundo?.moradores.length ?? 0) + i,
      presente: !args.personagens || args.personagens === "todos" || args.personagens.has(p.id),
    });
  });
  return {
    personagens,
    aderecos,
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

/** A ilha da vila de agora: cabe as construções prontas e os adereços que estão lá. */
export function ilhaDoPalco(dados: DadosDoPalco): Ilha {
  return ilhaDaVila(
    [
      ...dados.construcoes.filter((c) => c.feita).map((c) => c.lote),
      ...dados.aderecos.filter((a) => a.presente).map((a) => a.lote),
    ],
    dados.praca,
  );
}

/** Um enfeite da vila com o número dele entre os do mesmo modelo (o mesmo em qualquer momento da vila). */
export interface EnfeiteDoPalco extends Enfeite {
  qual: number;
}

/**
 * Os enfeites que a cena põe na vila de AGORA, sem desenhar nada. A decoração
 * é sempre espalhada sobre a vila INTEIRA (todos os lotes e caminhos do tema):
 * cada enfeite tem um lugar e um número que não mudam quando uma construção
 * fica pronta. Da vila de agora só aparecem os que cabem na ilha de agora (ela
 * cresce com as cartas). Sem isso, árvores e flores trocavam de lugar e de
 * número a cada construção, e a missão de achar enfeites diferentes contava
 * errado. Serve à cena, à cutscene e ao validador.
 */
export function enfeitesDoPalco(dados: DadosDoPalco, ilha: Ilha): EnfeiteDoPalco[] {
  const lotes = [...dados.construcoes.map((c) => c.lote), ...dados.aderecos.map((a) => a.lote)];
  const raios = new Map<string, number>();
  const todos = espalharDecoracao(
    dados.decoracao.map((d) => {
      const m = medidasDoModelo(d.modelo);
      raios.set(d.id, m.raio);
      return { modelo: d.id, quantidade: d.quantidade, faixa: d.faixa, raio: m.raio, altura: m.max[1] };
    }),
    {
      ilha: ilhaDaVila(lotes, dados.praca),
      praca: dados.praca,
      forma: dados.forma,
      // Construção e adereço reservam o lugar, prontos ou não: o enfeite nunca nasce em cima.
      lotes,
      caminhos: caminhosDaVila(
        dados.construcoes.map((c) => c.lote),
        dados.praca,
        dados.forma,
      ),
    },
  );
  const conta = new Map<string, number>();
  return todos
    .map((e) => {
      const qual = conta.get(e.modelo) ?? 0;
      conta.set(e.modelo, qual + 1);
      return { ...e, qual };
    })
    .filter(
      (e) => Math.hypot(e.x - ilha.x, e.z - ilha.z) <= ilha.raio - 0.7 - Math.max(0.15, raios.get(e.modelo) ?? 0.15),
    );
}

/**
 * Quantos enfeites de cada modelo a vila INTEIRA põe (tudo construído, todos os
 * adereços e os objetos das pistas no lugar): é quando falta mais espaço na
 * praça. No começo a ilha é pequena e há menos enfeites no gramado, mas ela
 * cresce com as cartas; o que não cabe na vila inteira não cabe nunca.
 */
export function enfeitesPosicionados(
  tema: Pick<Tema, "mundo" | "modelos"> & { caso?: Tema["caso"] },
  artes: Readonly<Record<string, { svg: string; estatica: string }>>,
  casa?: string,
): Record<string, number> {
  const dados = dadosDoPalco({
    tema,
    artes,
    casa,
    feitas: "todas",
    presentes: "todos",
    pistas: (tema.caso?.pistas ?? []).flatMap((p) =>
      p.modelo && p.onde ? [{ id: p.id, modelo: p.modelo, onde: p.onde }] : [],
    ),
  });
  const conta: Record<string, number> = {};
  for (const d of dados.decoracao) conta[d.id] ??= 0;
  for (const e of enfeitesDoPalco(dados, ilhaDoPalco(dados))) conta[e.modelo] = (conta[e.modelo] ?? 0) + 1;
  return conta;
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
  forma: "praca" | "rua" = "praca",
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
  // Na praça, o passeio fica aquém da beira (é lá que moram os bancos e os postes de "dentro").
  const alcance = praca * 0.64;
  const w = (0.8 / Math.max(2, alcance)) * (1 + 0.13 * (i % 3));
  const RITMO = 0.55;
  // u cresce com o tempo, mas a derivada (1 + cos) chega a zero uma vez por ciclo: ele para e recomeça.
  const u = s + Math.sin(s * RITMO + fase) / RITMO;
  const andando = (1 + Math.cos(s * RITMO + fase)) / 2;
  const a = u * w + fase;
  const b = a * 1.618 + fase * 0.5;
  const x = Math.sin(a) * alcance * 0.9;
  // Na rua, o chão livre é uma faixa estreita (os lotes ficam dos dois lados): o passeio corre ao longo dela.
  const z = forma === "rua" ? Math.sin(b) * praca * 0.3 : Math.sin(b) * alcance * 0.62 + alcance * 0.1;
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
