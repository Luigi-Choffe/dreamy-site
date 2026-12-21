import * as THREE from "three";
import { acaso, type Periodo } from "../cinema";
import type { DadosDoPalco } from "../palco";
import type { Caminho, Ilha } from "../vila";

/**
 * O AMBIENTE da cena 3D: céu em degradê, sol ou lua, estrelas, nuvens, luz
 * (hemisférica + sol direcional com sombra suave + um contraluz fraco) e o
 * chão: uma ilha low poly flutuante, com a borda chanfrada, a lateral de
 * terra, grama em dois tons, a praça no meio, um anel de pedras em volta dela
 * e caminhos curtos até as construções. Tudo facetado, sem textura. A hora
 * (dia, tarde, noite) muda as cores, a luz e o quanto as peças `emissivo` brilham.
 */

export interface Clima {
  topo: THREE.Color;
  horizonte: THREE.Color;
  baixo: THREE.Color;
  sol: THREE.Color;
  forcaDoSol: number;
  /** De onde vem a luz (do sol ou da lua). */
  direcao: THREE.Vector3;
  hemiCeu: THREE.Color;
  hemiChao: THREE.Color;
  forcaDoHemi: number;
  contraluz: number;
  /** Intensidade das peças `emissivo` (janelas, lampiões). */
  brilho: number;
  /** Força do halo em volta de cada peça `emissivo`. */
  halo: number;
  /** Força da luz de lampião (pontual, quente) perto das peças `emissivo`. Zero de dia. */
  lampiao: number;
  estrelas: number;
  nuvem: THREE.Color;
  /** Quanto a nuvem tem de luz própria (para não virar um borrão preto de noite). */
  luzDaNuvem: number;
  astro: THREE.Color;
  /** A cor que escurece as artes 2D dos totens (elas não recebem luz). */
  totem: THREE.Color;
  /** Exposição do tone mapping. */
  exposicao: number;
}

const cor = (hex: string) => new THREE.Color(hex);
const mistura = (a: THREE.Color, b: string, quanto: number) => a.clone().lerp(cor(b), quanto);

export function climaDoPeriodo(periodo: Periodo, ceuDoTema?: { dia: string; tarde: string; noite: string }): Clima {
  const base = ceuDoTema ? cor(ceuDoTema[periodo]) : undefined;
  if (periodo === "noite") {
    const h = base ?? cor("#27356b");
    return {
      topo: mistura(h, "#03051a", 0.82),
      horizonte: mistura(h, "#3a4f96", 0.25),
      baixo: mistura(h, "#0a1030", 0.7),
      sol: cor("#aebfff"),
      forcaDoSol: 1.5,
      direcao: new THREE.Vector3(0.5, 0.72, 0.42).normalize(),
      hemiCeu: cor("#7f95ea"),
      hemiChao: cor("#262d55"),
      forcaDoHemi: 1.75,
      contraluz: 0.55,
      brilho: 2.3,
      halo: 0.5,
      lampiao: 10,
      estrelas: 1,
      nuvem: cor("#7c8cc4"),
      luzDaNuvem: 0.3,
      astro: cor("#fdf6d8"),
      totem: cor("#8794c8"),
      exposicao: 1.12,
    };
  }
  if (periodo === "tarde") {
    const h = base ?? cor("#ffb88a");
    return {
      topo: mistura(h, "#3d4aa3", 0.78),
      horizonte: mistura(h, "#ffd0a0", 0.2),
      baixo: mistura(h, "#b0668a", 0.45),
      sol: cor("#ffbf80"),
      forcaDoSol: 3.6,
      direcao: new THREE.Vector3(-0.8, 0.34, 0.5).normalize(),
      hemiCeu: cor("#e9dcf5"),
      hemiChao: cor("#86706a"),
      forcaDoHemi: 2,
      contraluz: 0.9,
      brilho: 1.5,
      halo: 0.28,
      lampiao: 3.5,
      estrelas: 0.25,
      nuvem: cor("#ffd9c2"),
      luzDaNuvem: 0.45,
      astro: cor("#fff1c9"),
      totem: cor("#ffd8b8"),
      exposicao: 1.08,
    };
  }
  const h = base ?? cor("#bfe4fb");
  return {
    topo: mistura(h, "#2f86e0", 0.7),
    horizonte: mistura(h, "#ffffff", 0.3),
    baixo: mistura(h, "#8fc4ea", 0.35),
    sol: cor("#fff1d6"),
    forcaDoSol: 3.5,
    direcao: new THREE.Vector3(-0.52, 0.8, 0.46).normalize(),
    hemiCeu: cor("#dcecff"),
    hemiChao: cor("#97907a"),
    forcaDoHemi: 2.1,
    contraluz: 0.7,
    brilho: 0.5,
    halo: 0.05,
    lampiao: 0,
    estrelas: 0,
    nuvem: cor("#ffffff"),
    luzDaNuvem: 0.5,
    astro: cor("#fffbe6"),
    totem: cor("#ffffff"),
    exposicao: 1.08,
  };
}

function facetar(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const solta = g.index ? g.toNonIndexed() : g;
  if (solta !== g) g.dispose();
  solta.computeVertexNormals();
  return solta;
}

/** Junta triângulos soltos (cada um com a sua cor) numa geometria só. */
class Malhador {
  private pos: number[] = [];
  private cores: number[] = [];
  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, tom: THREE.Color) {
    this.pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let i = 0; i < 3; i += 1) this.cores.push(tom.r, tom.g, tom.b);
  }
  /** Soma uma geometria pronta, já no lugar, numa cor só. */
  somar(g: THREE.BufferGeometry, tom: THREE.Color) {
    const solta = g.index ? g.toNonIndexed() : g;
    const p = solta.getAttribute("position");
    for (let i = 0; i < p.count; i += 1) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.cores.push(tom.r, tom.g, tom.b);
    }
    if (solta !== g) solta.dispose();
    g.dispose();
  }
  get vazio() {
    return this.pos.length === 0;
  }
  geometria(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute("color", new THREE.Float32BufferAttribute(this.cores, 3));
    g.computeVertexNormals();
    return g;
  }
}

/** A mesma cor, um tantinho mais clara ou mais escura (o remendo de facetas do low poly). */
function variar(base: THREE.Color, semente: number, quanto = 0.05): THREE.Color {
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  return new THREE.Color().setHSL(
    hsl.h,
    hsl.s,
    Math.max(0.03, Math.min(0.97, hsl.l + (acaso(semente) - 0.5) * 2 * quanto)),
  );
}

export interface Ambiente {
  clima: Clima;
  /** Nuvens e estrelas se mexem devagar. */
  atualizar: (ms: number) => void;
  descartar: () => void;
}

export interface OpcoesDoAmbiente {
  periodo: Periodo;
  ilha: Ilha;
  /** Os caminhos de pedra até as construções à vista. */
  caminhos?: readonly Caminho[];
  /** Onde já há enfeite do tema (para o tufo neutro não nascer em cima). */
  ocupados?: ReadonlyArray<{ x: number; z: number; raio: number }>;
  /** O tema trouxe a própria decoração: os enfeites neutros ficam no mínimo (só tufos de grama). */
  comDecoracao?: boolean;
  /** Sombras: "alta" (2048), "media" (1024) ou sem. */
  sombras: "alta" | "media" | "nenhuma";
  /** Só o chão liso (estúdio da folha de contato). */
  estudio?: boolean;
}

export function criarAmbiente(cena: THREE.Scene, dados: DadosDoPalco, opcoes: OpcoesDoAmbiente): Ambiente {
  const clima = climaDoPeriodo(opcoes.periodo, dados.cores.ceu);
  const lixo: Array<{ dispose: () => void }> = [];
  const guardar = <T extends { dispose: () => void }>(x: T): T => {
    lixo.push(x);
    return x;
  };
  const R = opcoes.ilha.raio;
  const CX = opcoes.ilha.x;
  const CZ = opcoes.ilha.z;

  /* Céu: uma cúpula com degradê por vértice (sem textura). */
  const cupula = guardar(new THREE.SphereGeometry(600, 32, 24));
  const pontos = cupula.getAttribute("position");
  const coresDoCeu: number[] = [];
  const tom = new THREE.Color();
  for (let i = 0; i < pontos.count; i += 1) {
    const alto = pontos.getY(i) / 600;
    if (alto >= 0) tom.copy(clima.horizonte).lerp(clima.topo, Math.min(1, alto * 1.9) ** 0.8);
    else tom.copy(clima.horizonte).lerp(clima.baixo, Math.min(1, -alto * 3));
    coresDoCeu.push(tom.r, tom.g, tom.b);
  }
  cupula.setAttribute("color", new THREE.Float32BufferAttribute(coresDoCeu, 3));
  const ceu = new THREE.Mesh(
    cupula,
    guardar(
      new THREE.MeshBasicMaterial({
        vertexColors: true,
        side: THREE.BackSide,
        fog: false,
        depthWrite: false,
        toneMapped: false,
      }),
    ),
  );
  ceu.renderOrder = -10;
  cena.add(ceu);
  // Neblina leve na cor do horizonte: o que está longe perde contraste e a cena ganha fundo.
  cena.fog = new THREE.Fog(clima.horizonte.clone(), R * 2.6 + 14, R * 11 + 70);

  /* Sol ou lua: um poliedro claro com um halo. */
  const longe = clima.direcao.clone().multiplyScalar(420);
  if (opcoes.periodo !== "noite") longe.y = Math.max(longe.y, 150);
  const astro = new THREE.Mesh(
    guardar(facetar(new THREE.IcosahedronGeometry(opcoes.periodo === "noite" ? 20 : 26, 1))),
    guardar(new THREE.MeshBasicMaterial({ color: clima.astro, fog: false, toneMapped: false })),
  );
  astro.position.copy(longe);
  const halo = new THREE.Mesh(
    guardar(new THREE.IcosahedronGeometry(opcoes.periodo === "noite" ? 34 : 52, 2)),
    guardar(
      new THREE.MeshBasicMaterial({
        color: clima.astro,
        fog: false,
        transparent: true,
        opacity: opcoes.periodo === "noite" ? 0.1 : 0.16,
        depthWrite: false,
        toneMapped: false,
      }),
    ),
  );
  halo.position.copy(longe);
  if (!opcoes.estudio) cena.add(astro, halo);

  /* Estrelas: pedrinhas no alto, piscando. */
  let estrelas: THREE.InstancedMesh | undefined;
  const lugarDasEstrelas: Array<{ p: THREE.Vector3; s: number }> = [];
  if (clima.estrelas > 0 && !opcoes.estudio) {
    const N = Math.round(190 * clima.estrelas);
    estrelas = new THREE.InstancedMesh(
      guardar(new THREE.OctahedronGeometry(1, 0)),
      guardar(new THREE.MeshBasicMaterial({ color: "#ffffff", fog: false, toneMapped: false })),
      N,
    );
    estrelas.frustumCulled = false;
    for (let i = 0; i < N; i += 1) {
      const a = acaso(i * 1.9) * Math.PI * 2;
      const alto = 0.08 + acaso(i * 3.3) * 0.88;
      const anel = Math.sqrt(1 - alto * alto);
      lugarDasEstrelas.push({
        p: new THREE.Vector3(Math.cos(a) * anel, alto, Math.sin(a) * anel).multiplyScalar(520),
        s: 0.9 + acaso(i * 7.1) ** 3 * 2.8,
      });
    }
    cena.add(estrelas);
  }

  /* Nuvens: montinhos facetados, andando devagar. */
  const nuvens: Array<{ malha: THREE.Mesh; raio: number; angulo: number; passo: number }> = [];
  if (!opcoes.estudio) {
    const materialDaNuvem = guardar(
      new THREE.MeshStandardMaterial({
        color: clima.nuvem,
        emissive: clima.nuvem,
        emissiveIntensity: clima.luzDaNuvem,
        flatShading: true,
        roughness: 1,
        fog: false,
      }),
    );
    const quantas = opcoes.periodo === "noite" ? 4 : 7;
    for (let n = 0; n < quantas; n += 1) {
      const juntas = new Malhador();
      const gomos = 3 + Math.floor(acaso(n * 5.1) * 3);
      for (let k = 0; k < gomos; k += 1) {
        const g = new THREE.IcosahedronGeometry(1.6 + acaso(n * 3 + k) * 1.5, 0);
        g.scale(1.25, 0.62, 0.95);
        g.rotateY(acaso(n + k * 2.2) * 3);
        g.translate((k - (gomos - 1) / 2) * 2.1, acaso(n * 2 + k * 7) * 0.7, (acaso(n * 9 + k) - 0.5) * 1.4);
        juntas.somar(g, new THREE.Color(1, 1, 1));
      }
      const malha = new THREE.Mesh(guardar(juntas.geometria()), materialDaNuvem);
      const raio = (R + 16) * (1.7 + acaso(n * 4.4) * 1.7);
      malha.position.y = 10 + acaso(n * 6.6) * 10 + R * 0.3;
      malha.scale.setScalar(0.9 + acaso(n * 8.8) * 1.3);
      cena.add(malha);
      nuvens.push({
        malha,
        raio,
        angulo: (n / quantas) * Math.PI * 2 + acaso(n) * 0.8,
        passo: 0.006 + acaso(n * 2.5) * 0.006,
      });
    }
  }

  /* Luz: céu e chão (hemisférica) + sol ou lua (direcional, com sombra suave num mapa só). */
  const hemi = new THREE.HemisphereLight(clima.hemiCeu, clima.hemiChao, clima.forcaDoHemi);
  const sol = new THREE.DirectionalLight(clima.sol, clima.forcaDoSol);
  sol.position
    .copy(clima.direcao)
    .multiplyScalar(R * 2.4 + 10)
    .add(new THREE.Vector3(CX, 0, CZ));
  sol.target.position.set(CX, 0, CZ);
  if (opcoes.sombras !== "nenhuma") {
    sol.castShadow = true;
    const lado = opcoes.sombras === "alta" ? 2048 : 1024;
    sol.shadow.mapSize.set(lado, lado);
    // A câmera de sombra cobre a ilha de agora, nem mais nem menos.
    const alcance = (opcoes.estudio ? 14 : R) + 3;
    const camera = sol.shadow.camera;
    camera.left = -alcance;
    camera.right = alcance;
    camera.top = alcance;
    camera.bottom = -alcance;
    camera.near = 1;
    camera.far = R * 5.5 + 30;
    sol.shadow.bias = -0.0006;
    sol.shadow.normalBias = 0.035;
    sol.shadow.radius = 3;
  }
  // Um contraluz fraco, do lado oposto: as faces na sombra ganham volume em vez de um tom só.
  const contraluz = new THREE.DirectionalLight(clima.hemiCeu, clima.contraluz);
  contraluz.position.set(-clima.direcao.x, 0.45, -clima.direcao.z).multiplyScalar(40);
  cena.add(hemi, sol, sol.target, contraluz);
  lixo.push(hemi, sol, contraluz);

  /* Chão. */
  const grama = cor(dados.cores.chao ?? "#7fbf6a");
  // O segundo tom da grama: um pouco mais escuro e mais frio, em manchas largas.
  const gramaEscura = mistura(grama, "#2f7a4a", 0.34);
  const terra = mistura(grama, "#7a5233", 0.86);
  const fundoDaTerra = mistura(grama, "#3d2a1f", 0.92);
  const piso = mistura(grama, "#eadfc6", 0.82);
  const pedra = mistura(grama, "#b9b2a4", 0.85);
  const chao = new Malhador();
  const SETORES = 44;
  const borda = (k: number, raio: number, y: number, tremor: number, semente: number) => {
    const a = (k / SETORES) * Math.PI * 2;
    const r = raio * (1 + (acaso((k % SETORES) * 1.7 + semente) - 0.5) * tremor);
    return new THREE.Vector3(CX + Math.cos(a) * r, y, CZ + Math.sin(a) * r);
  };
  /** A grama de um ponto: manchas largas dos dois tons, com o remendo fino por faceta. */
  const tomDaGrama = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, semente: number) => {
    const x = (a.x + b.x + c.x) / 3;
    const z = (a.z + b.z + c.z) / 3;
    const mancha = 0.5 + 0.5 * Math.sin(x * 0.42 + 1.3) * Math.cos(z * 0.37 - 0.7) + (acaso(semente) - 0.5) * 0.3;
    const quanto = Math.max(0, Math.min(1, (mancha - 0.38) / 0.24));
    return variar(grama.clone().lerp(gramaEscura, quanto), semente, 0.03);
  };
  const gramar = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, semente: number) =>
    chao.tri(a, b, c, tomDaGrama(a, b, c, semente));

  if (opcoes.estudio) {
    // Estúdio: um disco liso e claro, sem ilha.
    const centro = new THREE.Vector3(CX, 0, CZ);
    for (let k = 0; k < SETORES; k += 1) {
      chao.tri(centro, borda(k + 1, R, 0, 0, 0), borda(k, R, 0, 0, 0), cor("#d9dde3"));
    }
  } else {
    // O tampo de grama vai até pouco antes da beira; depois vem o chanfro e a lateral de terra.
    const TAMPO = R - 0.45;
    const aneis = [0.16, 0.32, 0.48, 0.63, 0.77, 0.9, 1].map((f) => TAMPO * f);
    const centro = new THREE.Vector3(CX, 0, CZ);
    aneis.forEach((raio, n) => {
      const dentro = n === 0 ? 0 : (aneis[n - 1] as number);
      for (let k = 0; k < SETORES; k += 1) {
        const a = borda(k, raio, 0, 0.05, n * 31);
        const b = borda(k + 1, raio, 0, 0.05, n * 31);
        if (n === 0) {
          gramar(centro, b, a, k * 3.1 + 17);
          continue;
        }
        const c = borda(k, dentro, 0, 0.05, (n - 1) * 31);
        const d = borda(k + 1, dentro, 0, 0.05, (n - 1) * 31);
        gramar(c, b, a, k * 3.1 + n * 17);
        gramar(c, d, b, k * 5.3 + n * 29 + 1);
      }
    });
    // A ilha afina para baixo: chanfro de grama escura, depois terra, cada vez mais escura.
    const fundo = Math.min(1, R / 11);
    const niveis = [
      { r: TAMPO, y: 0, t: 0.05, s: 6 * 31 },
      { r: R, y: -0.36, t: 0.05, s: 173 },
      { r: R * 0.93, y: -1.5 * fundo, t: 0.09, s: 211 },
      { r: R * 0.6, y: -3.5 * fundo, t: 0.18, s: 307 },
      { r: R * 0.22, y: -5.6 * fundo, t: 0.3, s: 401 },
    ];
    const chanfro = mistura(gramaEscura, "#2c5a35", 0.35);
    for (let n = 0; n < niveis.length - 1; n += 1) {
      const cima = niveis[n] as (typeof niveis)[number];
      const baixo = niveis[n + 1] as (typeof niveis)[number];
      for (let k = 0; k < SETORES; k += 1) {
        const a = borda(k, cima.r, cima.y, cima.t, cima.s);
        const b = borda(k + 1, cima.r, cima.y, cima.t, cima.s);
        const c = borda(k, baixo.r, baixo.y, baixo.t, baixo.s);
        const d = borda(k + 1, baixo.r, baixo.y, baixo.t, baixo.s);
        const tomDaFaixa = n === 0 ? chanfro : terra.clone().lerp(fundoDaTerra, (n - 1) / (niveis.length - 3));
        chao.tri(a, b, c, variar(tomDaFaixa, k * 2.3 + n * 13, 0.04));
        chao.tri(b, d, c, variar(tomDaFaixa, k * 4.7 + n * 19, 0.04));
      }
    }
    const ponta = new THREE.Vector3(CX, -Math.min(6.8, R * 0.62), CZ);
    const ultimo = niveis[niveis.length - 1] as (typeof niveis)[number];
    for (let k = 0; k < SETORES; k += 1) {
      chao.tri(
        borda(k, ultimo.r, ultimo.y, ultimo.t, ultimo.s),
        borda(k + 1, ultimo.r, ultimo.y, ultimo.t, ultimo.s),
        ponta,
        variar(fundoDaTerra, k, 0.03),
      );
    }
    // A praça (ou a rua): um piso claro, em lajotas.
    if (dados.forma === "rua") {
      const meia = dados.praca * 0.45;
      // A rua atravessa a ilha de ponta a ponta (a corda do círculo na altura dela).
      const comprimento = Math.sqrt(Math.max(1, (TAMPO - 0.6) ** 2 - (Math.abs(CZ) + meia) ** 2));
      const passos = Math.max(4, Math.round(comprimento / 1.4));
      for (let i = -passos; i < passos; i += 1) {
        const x0 = CX + (i / passos) * comprimento;
        const x1 = CX + ((i + 1) / passos) * comprimento;
        for (const [z0, z1] of [
          [-meia, 0],
          [0, meia],
        ] as const) {
          const tomDaLajota = variar(piso, i * 3.7 + z0, 0.04);
          const y = 0.02;
          chao.tri(
            new THREE.Vector3(x0, y, z0),
            new THREE.Vector3(x0, y, z1),
            new THREE.Vector3(x1, y, z1),
            tomDaLajota,
          );
          chao.tri(
            new THREE.Vector3(x0, y, z0),
            new THREE.Vector3(x1, y, z1),
            new THREE.Vector3(x1, y, z0),
            tomDaLajota,
          );
        }
      }
    } else {
      const LADOS = 20;
      const meio = new THREE.Vector3(0, 0.03, 0);
      const anelDaPraca = (k: number, f: number, y: number) => {
        const a = (k / LADOS) * Math.PI * 2 + 0.16;
        return new THREE.Vector3(Math.cos(a) * dados.praca * f, y, Math.sin(a) * dados.praca * f);
      };
      const fio = mistura(piso, "#8d7f68", 0.4);
      for (let k = 0; k < LADOS; k += 1) {
        chao.tri(meio, anelDaPraca(k + 1, 0.42, 0.03), anelDaPraca(k, 0.42, 0.03), variar(piso, k * 2.9 + 5, 0.03));
        chao.tri(
          anelDaPraca(k, 0.42, 0.03),
          anelDaPraca(k + 1, 0.42, 0.03),
          anelDaPraca(k + 1, 0.93, 0.025),
          variar(piso, k * 6.1 + 11, 0.045),
        );
        chao.tri(
          anelDaPraca(k, 0.42, 0.03),
          anelDaPraca(k + 1, 0.93, 0.025),
          anelDaPraca(k, 0.93, 0.025),
          variar(piso, k * 8.3 + 13, 0.045),
        );
        // O meio-fio, um tom mais escuro.
        chao.tri(anelDaPraca(k, 0.93, 0.025), anelDaPraca(k + 1, 0.93, 0.025), anelDaPraca(k + 1, 1, 0.012), fio);
        chao.tri(
          anelDaPraca(k, 0.93, 0.025),
          anelDaPraca(k + 1, 1, 0.012),
          anelDaPraca(k, 1, 0.012),
          variar(fio, k, 0.03),
        );
      }
    }
  }
  const materialDoChao = guardar(
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.95, metalness: 0 }),
  );
  const malhaDoChao = new THREE.Mesh(guardar(chao.geometria()), materialDoChao);
  malhaDoChao.receiveShadow = true;
  cena.add(malhaDoChao);

  if (!opcoes.estudio) {
    /* Pedras do chão: o anel em volta da praça e os caminhos até as construções. */
    const pedras = new Malhador();
    const lajota = (x: number, z: number, semente: number, tamanho = 1) => {
      const g = new THREE.CylinderGeometry(
        (0.2 + acaso(semente) * 0.1) * tamanho,
        (0.24 + acaso(semente) * 0.1) * tamanho,
        0.07,
        5 + Math.floor(acaso(semente * 3.3) * 3),
      );
      g.rotateY(acaso(semente * 1.7) * 3);
      g.scale(1, 1, 0.72 + acaso(semente * 5.1) * 0.4);
      g.rotateY(acaso(semente * 2.9) * 3);
      g.translate(x, 0.035, z);
      pedras.somar(g, variar(pedra, semente, 0.07));
    };
    const caminhos = opcoes.caminhos ?? [];
    if (dados.forma === "praca") {
      const raio = dados.praca + 0.55;
      const quantas = Math.max(10, Math.round((2 * Math.PI * raio) / 0.78));
      for (let k = 0; k < quantas; k += 1) {
        const a = (k / quantas) * Math.PI * 2;
        const r = raio + (acaso(k * 4.1) - 0.5) * 0.16;
        lajota(Math.cos(a) * r, Math.sin(a) * r, k * 7.7 + 3);
      }
    }
    caminhos.forEach((caminho, n) => {
      const dx = caminho.ate.x - caminho.de.x;
      const dz = caminho.ate.z - caminho.de.z;
      const tamanho = Math.hypot(dx, dz);
      const passos = Math.max(1, Math.round(tamanho / 0.62));
      for (let k = 1; k <= passos; k += 1) {
        const u = (k - 0.35) / passos;
        // Pisadas alternadas, um pouco para cada lado.
        const lado = (k % 2 === 0 ? 1 : -1) * 0.13;
        lajota(
          caminho.de.x + dx * u + (-dz / tamanho) * lado,
          caminho.de.z + dz * u + (dx / tamanho) * lado,
          n * 31 + k * 5.3,
          0.92,
        );
      }
    });
    if (!pedras.vazio) {
      const malha = new THREE.Mesh(guardar(pedras.geometria()), materialDoChao);
      malha.receiveShadow = true;
      cena.add(malha);
    }

    /* Miudezas neutras: tufos de grama e, sem decoração do tema, pedrinhas. Fora dos lotes, da praça e dos caminhos. */
    const miudezas = new Malhador();
    const ocupados = opcoes.ocupados ?? [];
    const ocupado = (x: number, z: number) =>
      dados.construcoes.some((c) => Math.hypot(c.lote.x - x, c.lote.z - z) < Math.max(0.8, c.lote.raio) + 0.45) ||
      ocupados.some((o) => Math.hypot(o.x - x, o.z - z) < o.raio + 0.25) ||
      caminhos.some((c) => {
        const dx = c.ate.x - c.de.x;
        const dz = c.ate.z - c.de.z;
        const t = Math.max(
          0,
          Math.min(1, ((x - c.de.x) * dx + (z - c.de.z) * dz) / Math.max(0.001, dx * dx + dz * dz)),
        );
        return Math.hypot(x - (c.de.x + dx * t), z - (c.de.z + dz * t)) < 0.5;
      });
    let postas = 0;
    const quantas = Math.round(Math.min(120, 20 + R * R * (opcoes.comDecoracao ? 0.1 : 0.17)));
    for (let i = 0; i < 460 && postas < quantas; i += 1) {
      const a = acaso(i * 2.3 + 3) * Math.PI * 2;
      const r = Math.sqrt(acaso(i * 5.9 + 7)) * (R - 1.2);
      const x = CX + Math.cos(a) * r;
      const z = CZ + Math.sin(a) * r;
      const naPraca =
        dados.forma === "rua" ? Math.abs(z) < dados.praca * 0.45 + 0.4 : Math.hypot(x, z) < dados.praca + 0.95;
      if (naPraca || ocupado(x, z)) continue;
      postas += 1;
      if (i % 5 === 0 && !opcoes.comDecoracao) {
        const g = new THREE.IcosahedronGeometry(0.16 + acaso(i) * 0.2, 0);
        g.scale(1, 0.6, 0.85);
        g.rotateY(i);
        g.translate(x, 0.06, z);
        miudezas.somar(g, variar(mistura(grama, "#9a9a94", 0.78), i, 0.06));
      } else {
        // Um tufo: três lâminas (cones finos) abertas em leque.
        for (let k = 0; k < 3; k += 1) {
          const alto = 0.16 + acaso(i * 1.1 + k) * 0.2;
          const g = new THREE.ConeGeometry(0.06 + acaso(i * 3 + k) * 0.04, alto, 3);
          g.translate(0, alto / 2, 0);
          g.rotateZ((k - 1) * 0.38);
          g.rotateY(i + k * 2.1);
          g.translate(x, 0, z);
          miudezas.somar(g, variar(mistura(grama, "#3f8f3a", 0.4), i + k, 0.07));
        }
      }
    }
    if (!miudezas.vazio) {
      const malha = new THREE.Mesh(guardar(miudezas.geometria()), materialDoChao);
      malha.castShadow = opcoes.sombras !== "nenhuma";
      malha.receiveShadow = true;
      cena.add(malha);
    }
  }

  const _m = new THREE.Matrix4();
  const _q = new THREE.Quaternion();
  const _s = new THREE.Vector3();
  return {
    clima,
    atualizar(ms) {
      for (const n of nuvens) {
        const a = n.angulo + (ms / 1000) * n.passo;
        n.malha.position.x = CX + Math.cos(a) * n.raio;
        n.malha.position.z = CZ + Math.sin(a) * n.raio;
        n.malha.rotation.y = -a;
      }
      if (estrelas) {
        lugarDasEstrelas.forEach((e, i) => {
          _s.setScalar(e.s * (0.62 + 0.38 * Math.sin(ms / 380 + i * 1.7)));
          estrelas.setMatrixAt(i, _m.compose(e.p, _q, _s));
        });
        estrelas.instanceMatrix.needsUpdate = true;
      }
    },
    descartar: () => lixo.forEach((x) => x.dispose()),
  };
}
