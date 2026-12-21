/**
 * VILA (docs/TEMPORADAS.md): onde cada construção do mundo fica no diorama 3D.
 * Determinístico pela ordem do tema e pelo tamanho de cada uma; o lugar é o
 * mesmo com ela construída ou não (quem ainda não existe só não é desenhado).
 * Fica bonito com 1 e com 40: poucas formam um arco de frente para a câmera;
 * muitas fecham anéis em volta da praça. PURO.
 */

export interface ItemDaVila {
  id: string;
  camada: "fundo" | "meio" | "frente";
  /** Raio do terreno que ela ocupa (meia largura do modelo). */
  raio: number;
  /** Lugar fixo do tema, [x, z]. Com ele, o motor não mexe. */
  lote?: readonly [number, number] | undefined;
}

export interface LoteDaVila {
  id: string;
  x: number;
  z: number;
  /** Giro em y (radianos) para a frente do modelo (+z) olhar para o centro da praça. */
  giro: number;
  raio: number;
  /** Anel (praça) ou fileira (rua) em que caiu; -1 para lote fixo do tema. */
  anel: number;
}

export interface Vila {
  lotes: LoteDaVila[];
  /** Raio do chão que cabe tudo, com folga. */
  raio: number;
  /** Raio livre no meio, por onde os moradores andam. */
  praca: number;
}

export const FOLGA_DA_VILA = 0.7;
const RAIO_MINIMO = 0.8;

/** O giro que faz a frente (+z) de quem está em (x, z) olhar para o centro. */
export function giroParaOCentro(x: number, z: number): number {
  return x === 0 && z === 0 ? 0 : Math.atan2(-x, -z);
}

const ORDEM_DA_CAMADA = { frente: 0, meio: 1, fundo: 2 } as const;

function emPraca(itens: readonly ItemDaVila[], raioDaPraca: number): { lotes: LoteDaVila[]; fora: number } {
  // Mais perto do centro primeiro: frente, meio, fundo; dentro de cada camada, a ordem do tema.
  const fila = itens
    .map((item, i) => ({ item, i }))
    .sort((a, b) => ORDEM_DA_CAMADA[a.item.camada] - ORDEM_DA_CAMADA[b.item.camada] || a.i - b.i)
    .map((x) => x.item);
  const maior = Math.max(RAIO_MINIMO, ...fila.map((c) => c.raio));
  const passo = maior * 2 + FOLGA_DA_VILA;
  const aneis: ItemDaVila[][] = [];
  const raioDoAnel = (k: number) => raioDaPraca + maior + k * passo;
  // Quantas cabem num anel: o arco de cada uma é o da maior, para o espaçamento igual nunca sobrepor.
  const cabem = (k: number) => {
    const meio = Math.min(1, (maior + FOLGA_DA_VILA / 2) / raioDoAnel(k));
    return Math.max(1, Math.floor((2 * Math.PI) / (2 * Math.asin(meio))));
  };
  let k = 0;
  let camadaAnterior: ItemDaVila["camada"] | undefined;
  for (const item of fila) {
    // O fundo começa num anel novo, além do último que as outras camadas usaram.
    if (
      item.camada === "fundo" &&
      camadaAnterior !== undefined &&
      camadaAnterior !== "fundo" &&
      (aneis[k]?.length ?? 0) > 0
    ) {
      k += 1;
    }
    while ((aneis[k]?.length ?? 0) >= cabem(k)) k += 1;
    (aneis[k] ??= []).push(item);
    camadaAnterior = item.camada;
  }
  const lotes: LoteDaVila[] = [];
  aneis.forEach((anel, indice) => {
    if (!anel || anel.length === 0) return;
    const r = raioDoAnel(indice);
    const cheio = anel.length >= cabem(indice);
    // Anel cheio: a volta inteira. Poucas: um arco centrado no fundo da praça (-z), de frente para a câmera.
    const arco = (2 * Math.PI) / cabem(indice);
    const passoAngular = cheio ? (2 * Math.PI) / anel.length : Math.min((2 * Math.PI) / anel.length, arco * 1.25);
    const inicio = -((anel.length - 1) * passoAngular) / 2;
    anel.forEach((item, j) => {
      // Ângulo 0 = fundo da praça (-z); cresce para a direita (+x). Anéis alternam meio passo, para não alinhar.
      const a = inicio + j * passoAngular + (cheio && indice % 2 === 1 ? passoAngular / 2 : 0);
      const x = Math.sin(a) * r;
      const z = -Math.cos(a) * r;
      lotes.push({ id: item.id, x, z, giro: giroParaOCentro(x, z), raio: item.raio, anel: indice });
    });
  });
  const ultimo = Math.max(0, aneis.length - 1);
  return { lotes, fora: raioDoAnel(ultimo) + maior };
}

function emRua(itens: readonly ItemDaVila[], meiaRua: number): { lotes: LoteDaVila[]; fora: number } {
  // Dois lados de uma rua ao longo de x; o fundo forma uma segunda fileira atrás de cada lado.
  const maior = Math.max(RAIO_MINIMO, ...itens.map((c) => c.raio));
  const fileiras: ItemDaVila[][] = [[], [], [], []];
  let lado = 0;
  for (const item of itens) {
    const atras = item.camada === "fundo" ? 2 : 0;
    (fileiras[atras + lado] as ItemDaVila[]).push(item);
    lado = 1 - lado;
  }
  const lotes: LoteDaVila[] = [];
  let fora = meiaRua;
  fileiras.forEach((fileira, f) => {
    const sinal = f % 2 === 0 ? -1 : 1;
    const z = sinal * (meiaRua + maior + (f >= 2 ? maior * 2 + FOLGA_DA_VILA : 0));
    const comprimento = fileira.reduce((s, c) => s + Math.max(RAIO_MINIMO, c.raio) * 2 + FOLGA_DA_VILA, -FOLGA_DA_VILA);
    let x = -comprimento / 2;
    for (const item of fileira) {
      const r = Math.max(RAIO_MINIMO, item.raio);
      x += r;
      // Na rua, a frente olha para a rua (não para o centro).
      lotes.push({ id: item.id, x, z, giro: sinal < 0 ? 0 : Math.PI, raio: item.raio, anel: f });
      fora = Math.max(fora, Math.hypot(x, z) + r);
      x += r + FOLGA_DA_VILA;
    }
  });
  return { lotes, fora };
}

/**
 * Distribui todas as construções do tema (prontas ou não). `terreno.raio` é o
 * raio do chão; a praça livre do meio ocupa metade dele.
 */
export function distribuirVila(
  itens: readonly ItemDaVila[],
  terreno: { forma?: "praca" | "rua" | undefined; raio?: number | undefined } = {},
): Vila {
  const raio = terreno.raio ?? 12;
  const praca = raio * 0.42;
  const fixos = itens.filter((c) => c.lote);
  const livres = itens.filter((c) => !c.lote);
  const { lotes: postos, fora } = terreno.forma === "rua" ? emRua(livres, praca * 0.45) : emPraca(livres, praca);
  const porId = new Map(postos.map((l) => [l.id, l]));
  let alcance = livres.length > 0 ? fora : praca;
  for (const c of fixos) {
    const [x, z] = c.lote as readonly [number, number];
    porId.set(c.id, { id: c.id, x, z, giro: giroParaOCentro(x, z), raio: c.raio, anel: -1 });
    alcance = Math.max(alcance, Math.hypot(x, z) + Math.max(RAIO_MINIMO, c.raio));
  }
  return {
    // Na ordem do tema, para quem desenha e para quem testa.
    lotes: itens.map((c) => porId.get(c.id)).filter((l): l is LoteDaVila => Boolean(l)),
    raio: Math.max(raio, alcance + 1.5),
    praca,
  };
}

/* ─── A ilha, os caminhos e a decoração ───────────────────────────────────── */

/** A ilha: o chão que cabe a vila de AGORA (cresce com ela). A praça fica sempre na origem. */
export interface Ilha {
  x: number;
  z: number;
  raio: number;
}

/**
 * A ilha que cabe a vila de agora: o menor círculo (aproximado) em volta da
 * praça e dos lotes à vista. Com uma construção, um chão pequeno; com trinta,
 * a ilha inteira. Os lotes não mudam de lugar: só o chão cresce.
 */
export function ilhaDaVila(lotes: readonly Pick<LoteDaVila, "x" | "z" | "raio">[], praca: number): Ilha {
  const circulos = [{ x: 0, z: 0, r: praca + 1.6 }];
  for (const l of lotes) circulos.push({ x: l.x, z: l.z, r: Math.max(RAIO_MINIMO, l.raio) + 2 });
  const x0 = Math.min(...circulos.map((c) => c.x - c.r));
  const x1 = Math.max(...circulos.map((c) => c.x + c.r));
  const z0 = Math.min(...circulos.map((c) => c.z - c.r));
  const z1 = Math.max(...circulos.map((c) => c.z + c.r));
  const x = (x0 + x1) / 2;
  const z = (z0 + z1) / 2;
  return { x, z, raio: Math.max(...circulos.map((c) => Math.hypot(c.x - x, c.z - z) + c.r)) };
}

export interface Caminho {
  /** Da beira da praça (ou da rua)... */
  de: { x: number; z: number };
  /** ...até a porta da construção. */
  ate: { x: number; z: number };
}

/** Um caminho curto da praça (ou da rua) até a frente de cada construção à vista. */
export function caminhosDaVila(
  lotes: readonly LoteDaVila[],
  praca: number,
  forma: "praca" | "rua" = "praca",
): Caminho[] {
  const caminhos: Caminho[] = [];
  for (const l of lotes) {
    const r = Math.max(RAIO_MINIMO, l.raio);
    if (forma === "rua") {
      const lado = Math.sign(l.z) || 1;
      const beira = lado * praca * 0.45;
      const porta = l.z - lado * r;
      if (Math.abs(porta) > Math.abs(beira) + 0.3)
        caminhos.push({ de: { x: l.x, z: beira }, ate: { x: l.x, z: porta } });
      continue;
    }
    const d = Math.hypot(l.x, l.z);
    if (d - r <= praca + 0.3) continue;
    const ux = l.x / d;
    const uz = l.z / d;
    caminhos.push({ de: { x: ux * praca, z: uz * praca }, ate: { x: ux * (d - r), z: uz * (d - r) } });
  }
  return caminhos;
}

const sorte = (semente: number) => {
  const x = Math.sin(semente * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};

function longeDoCaminho(x: number, z: number, c: Caminho): number {
  const dx = c.ate.x - c.de.x;
  const dz = c.ate.z - c.de.z;
  const tamanho = dx * dx + dz * dz;
  const t = tamanho === 0 ? 0 : Math.max(0, Math.min(1, ((x - c.de.x) * dx + (z - c.de.z) * dz) / tamanho));
  return Math.hypot(x - (c.de.x + dx * t), z - (c.de.z + dz * t));
}

/** O lado de onde a câmera geral olha (três quartos, entre +z e +x). */
const FRENTE = { x: Math.sin(0.5), z: Math.cos(0.5) };
const ALTO_DEMAIS_PARA_A_FRENTE = 1.8;

export interface Enfeite {
  modelo: string;
  x: number;
  z: number;
  /** Giro em y (radianos). */
  giro: number;
  /** Um tantinho maior ou menor que o modelo (0,85 a 1,15). */
  escala: number;
}

/**
 * Espalha a decoração do tema pela ilha, sempre do mesmo jeito para a mesma
 * vila: nunca em cima de um lote (pronto ou não), de um caminho, da praça ou
 * de outro enfeite. "dentro": na beira da praça, do lado de dentro, de frente
 * para o meio (banco, poste); "fora": no gramado além dela; "borda": na
 * beirada da ilha. Enfeite alto (mais de 1,8) não nasce na frente,
 * do lado da câmera geral. Quem não acha lugar fica de fora (sem erro).
 */
export function espalharDecoracao(
  decoracao: ReadonlyArray<{
    modelo: string;
    quantidade: number;
    faixa: "dentro" | "borda" | "fora";
    raio: number;
    /** Altura do modelo: enfeite alto não nasce na frente da vila. */
    altura?: number;
  }>,
  args: {
    ilha: Ilha;
    praca: number;
    forma?: "praca" | "rua";
    /** Todos os lotes do tema (construído ou não: o enfeite nunca tapa uma obra futura) e os dos adereços. */
    lotes: readonly Pick<LoteDaVila, "x" | "z" | "raio">[];
    caminhos: readonly Caminho[];
  },
): Enfeite[] {
  const { ilha, praca, lotes, caminhos } = args;
  const postos: Array<Enfeite & { raio: number }> = [];
  decoracao.forEach((d, n) => {
    const raio = Math.max(0.15, d.raio);
    for (let j = 0; j < d.quantidade; j += 1) {
      for (let tentativa = 0; tentativa < 28; tentativa += 1) {
        const semente = n * 977 + j * 131 + tentativa * 17 + 1;
        // Na praça, os iguais se repartem pela volta (quatro postes, um em cada canto); no gramado, ao acaso.
        const a =
          d.faixa === "dentro"
            ? ((j + 0.5 + (sorte(semente) - 0.5) * 0.4) / d.quantidade + n * 0.137 + tentativa * 0.071) * Math.PI * 2
            : sorte(semente) * Math.PI * 2;
        const u = sorte(semente + 0.5);
        let x: number;
        let z: number;
        if (d.faixa === "dentro") {
          // Na beira da praça, do lado de dentro do meio-fio (os moradores andam mais para o meio).
          const r = Math.max(0.5, praca * (0.83 + u * 0.1) - raio * 0.5);
          x = Math.cos(a) * r;
          z = Math.sin(a) * r;
        } else if (d.faixa === "borda") {
          const r = ilha.raio - 0.9 - raio - u * 1.3;
          x = ilha.x + Math.cos(a) * r;
          z = ilha.z + Math.sin(a) * r;
        } else {
          const r = Math.sqrt(u) * (ilha.raio - 1.6 - raio);
          x = ilha.x + Math.cos(a) * r;
          z = ilha.z + Math.sin(a) * r;
        }
        if (Math.hypot(x - ilha.x, z - ilha.z) > ilha.raio - 0.7 - raio) continue;
        // Enfeite alto (árvore) não nasce na frente, do lado da câmera geral: ele taparia a vila.
        if ((d.altura ?? 0) > ALTO_DEMAIS_PARA_A_FRENTE) {
          const dx = x - ilha.x;
          const dz = z - ilha.z;
          const longe = Math.hypot(dx, dz);
          if (longe > 0.5 && (dx * FRENTE.x + dz * FRENTE.z) / longe > 0.34) continue;
        }
        const naPraca =
          args.forma === "rua" ? Math.abs(z) < praca * 0.45 + 0.4 + raio : Math.hypot(x, z) < praca + 1 + raio;
        if (d.faixa === "dentro" ? args.forma === "rua" && !naPraca : naPraca) continue;
        // Na praça, a passagem até a porta de cada construção fica livre (um corredor estreito no rumo dela).
        // Vila cheia (vinte construções em volta): os corredores tomam a beira inteira. Depois de metade das
        // tentativas o corredor estreita e, no fim, deixa de valer: banco na praça é melhor que banco nenhum.
        const corredor = tentativa < 14 ? 0.55 + raio : tentativa < 22 ? 0.2 + raio * 0.5 : 0;
        if (
          d.faixa === "dentro" &&
          corredor > 0 &&
          lotes.some((l) => longeDoCaminho(x, z, { de: { x: 0, z: 0 }, ate: l }) < corredor)
        ) {
          continue;
        }
        // O lote é um quadrado em volta do modelo (e do andaime da obra): a folga cobre os cantos. Na praça,
        // que os lotes não invadem, basta não encostar.
        const folga = d.faixa === "dentro" ? 1 : 1.3;
        if (
          lotes.some(
            (l) => Math.hypot(l.x - x, l.z - z) < Math.max(RAIO_MINIMO, l.raio) * folga + raio + (folga > 1 ? 0.4 : 0),
          )
        ) {
          continue;
        }
        if (caminhos.some((c) => longeDoCaminho(x, z, c) < 0.55 + raio * 0.6)) continue;
        if (postos.some((p) => Math.hypot(p.x - x, p.z - z) < (p.raio + raio) * 0.85)) continue;
        postos.push({
          modelo: d.modelo,
          x,
          z,
          // Na praça, de frente para o meio (o banco olha para a praça); no gramado, para qualquer lado.
          giro: d.faixa === "dentro" ? giroParaOCentro(x, z) : sorte(semente + 0.25) * Math.PI * 2,
          escala: 0.85 + sorte(semente + 0.75) * 0.3,
          raio,
        });
        break;
      }
    }
  });
  return postos.map(({ raio: _raio, ...enfeite }) => enfeite);
}

/* ─── Adereços e personagens: o lugar de cada um ──────────────────────────── */

export interface ItemSolto {
  id: string;
  /** Raio do chão que ele ocupa. */
  raio: number;
  altura: number;
  /** Lugar fixo do tema, [x, z]. */
  em?: readonly [number, number] | undefined;
  /** Id de construção: fica ao lado dela. */
  perto?: string | undefined;
  faixa: "dentro" | "borda" | "fora";
}

/**
 * O lugar de cada adereço, sempre o mesmo para o mesmo tema: `em` fixa;
 * `perto` procura um canto livre colado na construção; sem nenhum, o motor
 * acha um lugar livre na faixa (na beira da praça, no gramado ou além da
 * última construção), do tamanho que for (um terreno de 8 de largura cabe).
 * Cada adereço reserva o lugar dele como um lote: nada nasce em cima.
 * Na praça ele olha para o meio; fora dela, para a praça, como as construções.
 */
export function distribuirAderecos(
  itens: readonly ItemSolto[],
  args: { praca: number; forma?: "praca" | "rua" | undefined; lotes: readonly LoteDaVila[] },
): LoteDaVila[] {
  const { praca, lotes } = args;
  const postos: LoteDaVila[] = [];
  const longeDosLotes = Math.max(praca, ...lotes.map((l) => Math.hypot(l.x, l.z) + Math.max(RAIO_MINIMO, l.raio)));
  const livre = (x: number, z: number, raio: number, folga: number) =>
    !lotes.some((l) => Math.hypot(l.x - x, l.z - z) < Math.max(RAIO_MINIMO, l.raio) + raio + folga) &&
    !postos.some((l) => Math.hypot(l.x - x, l.z - z) < l.raio + raio + folga);
  const foraDaPraca = (x: number, z: number, raio: number) =>
    args.forma === "rua" ? Math.abs(z) - raio > praca * 0.45 + 0.6 : Math.hypot(x, z) - raio > praca + 0.9;
  const por = (item: ItemSolto, x: number, z: number, giro = giroParaOCentro(x, z)) =>
    postos.push({ id: item.id, x, z, giro, raio: item.raio, anel: -2 });
  itens.forEach((item, n) => {
    const raio = Math.max(0.2, item.raio);
    if (item.em) return por(item, item.em[0], item.em[1]);
    const vizinha = item.perto ? lotes.find((l) => l.id === item.perto) : undefined;
    if (vizinha) {
      // Em volta da construção, começando pelos lados da fachada: o primeiro canto livre.
      const longe = Math.max(RAIO_MINIMO, vizinha.raio) + raio + 0.3;
      for (const passo of [70, -70, 110, -110, 150, -150, 180, 35, -35]) {
        const a = vizinha.giro + (passo * Math.PI) / 180;
        const x = vizinha.x + Math.sin(a) * longe;
        const z = vizinha.z + Math.cos(a) * longe;
        const semVizinha = lotes.filter((l) => l.id !== vizinha.id);
        const cabe =
          !semVizinha.some((l) => Math.hypot(l.x - x, l.z - z) < Math.max(RAIO_MINIMO, l.raio) + raio + 0.2) &&
          !postos.some((l) => Math.hypot(l.x - x, l.z - z) < l.raio + raio + 0.2) &&
          foraDaPraca(x, z, raio * 0.5);
        if (cabe) return por(item, x, z, vizinha.giro);
      }
    }
    if (item.faixa === "dentro" && raio <= praca * 0.3) {
      // Na beira da praça, do lado de dentro. Primeiro fora da passagem até as portas; se a volta
      // inteira é passagem (vila cheia), onde couber sem encostar em outro adereço.
      for (const livreDaPassagem of [true, false]) {
        for (let k = 0; k < 40; k += 1) {
          const a = (n * 2.399963 + 0.7 + k * 0.31) % (Math.PI * 2);
          const r = Math.max(0.4, praca * 0.86 - raio * 0.6);
          const x = Math.sin(a) * r;
          const z = Math.cos(a) * r;
          const naPassagem =
            livreDaPassagem &&
            lotes.some(
              (l) => longeDoCaminho(x, z, { de: { x: 0, z: 0 }, ate: l }) < 0.55 + raio && Math.hypot(l.x, l.z) > 0.1,
            );
          if (!naPassagem && !postos.some((l) => Math.hypot(l.x - x, l.z - z) < l.raio + raio + 0.3)) {
            return por(item, x, z);
          }
        }
      }
    }
    // No gramado: do anel mais perto para fora ("borda": já além da última construção), o primeiro vão que couber.
    // Coisa alta prefere o fundo (não tapa a vila da câmera geral); se não couber lá, vale qualquer lado.
    const comeco = item.faixa === "borda" ? longeDosLotes + raio + 0.8 : praca + raio + 1.2;
    for (const soFundo of item.altura > ALTO_DEMAIS_PARA_A_FRENTE ? [true, false] : [false]) {
      for (let r = comeco; r < longeDosLotes + raio * 2 + 14; r += 0.8) {
        const voltas = Math.max(12, Math.round((2 * Math.PI * r) / 1.2));
        for (let k = 0; k < voltas; k += 1) {
          // Começa no fundo (-z) e abre para os dois lados.
          const lado = k % 2 === 0 ? 1 : -1;
          const a = Math.PI + n * 0.9 + lado * Math.ceil(k / 2) * ((2 * Math.PI) / voltas);
          const x = Math.sin(a) * r;
          const z = Math.cos(a) * r;
          if (soFundo && (x * FRENTE.x + z * FRENTE.z) / r > 0.2) continue;
          if (foraDaPraca(x, z, raio) && livre(x, z, raio, 0.6)) return por(item, x, z);
        }
      }
    }
    // Não coube em lugar nenhum (não deve acontecer): bem longe, no fundo.
    return por(item, 0, -(longeDosLotes + raio * 2 + 14 + n * (raio * 2 + 1)));
  });
  return postos;
}

/** Onde um personagem fica quando o posto dele existe: na frente, um passo para o lado, olhando para a praça. */
export function frenteDoPosto(
  posto: Pick<LoteDaVila, "x" | "z" | "giro" | "raio">,
  vez: number,
): { x: number; z: number; giro: number } {
  const longe = Math.max(RAIO_MINIMO, posto.raio) * 0.85 + 0.75;
  // O primeiro à direita da porta, o segundo à esquerda, o terceiro mais à direita...
  const lado = (vez % 2 === 0 ? 1 : -1) * (0.95 + Math.floor(vez / 2) * 0.85);
  const fx = Math.sin(posto.giro);
  const fz = Math.cos(posto.giro);
  return { x: posto.x + fx * longe + fz * lado, z: posto.z + fz * longe - fx * lado, giro: posto.giro };
}
