import * as THREE from "three";
import { acaso } from "../cinema";
import { medidasDoModelo, type MedidasDoModelo } from "../modelos";
import type { ModeloDoTema, PecaDoModelo } from "../tema";

/**
 * Um MODELO do tema (peças low poly feitas de primitivas) vira um grupo do
 * Three. As peças paradas da mesma "família" de material são fundidas numa
 * geometria só, com a cor em cada vértice: um modelo inteiro costuma custar de
 * uma a três chamadas de desenho. As peças com `anima` ficam soltas, para se
 * mexerem. Faces chapadas (geometria sem índice, normal por face) e uma
 * variação mínima de cor por face (uns 3% de luminosidade, sempre a mesma):
 * o low poly fica com cara de feito à mão, não de plástico.
 */

const GRAU = Math.PI / 180;

/** O prisma: telhado de duas águas com a cumeeira no eixo z; `parede` é a fração reta antes das águas. */
function geometriaDoPrisma(x: number, y: number, z: number, parede: number): THREE.BufferGeometry {
  const hx = x / 2;
  const hy = y / 2;
  const hz = z / 2;
  const ombro = -hy + y * Math.max(0, Math.min(0.95, parede));
  // Perfil no plano XY (sentido anti-horário), estendido em z.
  const perfil: Array<[number, number]> =
    parede > 0
      ? [
          [-hx, -hy],
          [hx, -hy],
          [hx, ombro],
          [0, hy],
          [-hx, ombro],
        ]
      : [
          [-hx, -hy],
          [hx, -hy],
          [0, hy],
        ];
  const v: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => v.push(...a, ...b, ...c);
  const n = perfil.length;
  for (let i = 1; i < n - 1; i += 1) {
    const [a, b, c] = [perfil[0], perfil[i], perfil[i + 1]] as Array<[number, number]>;
    tri([a[0], a[1], hz], [b[0], b[1], hz], [c[0], c[1], hz]);
    tri([a[0], a[1], -hz], [c[0], c[1], -hz], [b[0], b[1], -hz]);
  }
  for (let i = 0; i < n; i += 1) {
    const a = perfil[i] as [number, number];
    const b = perfil[(i + 1) % n] as [number, number];
    tri([a[0], a[1], hz], [a[0], a[1], -hz], [b[0], b[1], -hz]);
    tri([a[0], a[1], hz], [b[0], b[1], -hz], [b[0], b[1], hz]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  return g;
}

/** A geometria de uma peça, centrada na origem dela (antes de `pos` e `rot`). */
export function geometriaDaPeca(peca: PecaDoModelo): THREE.BufferGeometry {
  const [x, y, z] = peca.tamanho ?? [1, 1, 1];
  const r = peca.raio ?? 0.5;
  const h = peca.altura ?? 1;
  switch (peca.forma) {
    case "caixa":
      return new THREE.BoxGeometry(x, y, z);
    case "plano": {
      const g = new THREE.PlaneGeometry(x, z);
      g.rotateX(-Math.PI / 2);
      return g;
    }
    case "prisma":
      return geometriaDoPrisma(x, y, z, peca.parede ?? 0);
    case "cilindro":
      return new THREE.CylinderGeometry(peca.raioTopo ?? r, r, h, peca.lados ?? 8);
    case "cone":
      return new THREE.ConeGeometry(r, h, peca.lados ?? 8);
    case "piramide":
      // Quatro lados: os CANTOS ficam nos eixos; `rot: [0, 45, 0]` alinha as faces aos eixos.
      return new THREE.ConeGeometry(r, h, Math.min(12, peca.lados ?? 4));
    case "esfera": {
      const lados = peca.lados ?? 8;
      return new THREE.SphereGeometry(r, lados, Math.max(3, Math.round(lados * 0.6)));
    }
    case "toro":
      return new THREE.TorusGeometry(r, peca.tubo ?? 0.1, 5, peca.lados ?? 12);
  }
}

function matrizDaPeca(peca: PecaDoModelo): THREE.Matrix4 {
  const rot = peca.rot ?? [0, 0, 0];
  const giro = new THREE.Euler(rot[0] * GRAU, rot[1] * GRAU, rot[2] * GRAU, "ZYX");
  return new THREE.Matrix4().compose(
    new THREE.Vector3(...peca.pos),
    new THREE.Quaternion().setFromEuler(giro),
    new THREE.Vector3(1, 1, 1),
  );
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();

/**
 * A peça pronta para desenhar: sem índice (face chapada), com a cor em cada
 * vértice. Cada FACE plana (os triângulos com a mesma normal) fica um tantinho
 * mais clara ou mais escura, de um jeito que só depende da peça e da face.
 */
export function pecaPintada(peca: PecaDoModelo, indice: number, noLugar: boolean): THREE.BufferGeometry {
  const bruta = geometriaDaPeca(peca);
  const g = bruta.index ? bruta.toNonIndexed() : bruta;
  if (g !== bruta) bruta.dispose();
  if (noLugar) g.applyMatrix4(matrizDaPeca(peca));
  g.computeVertexNormals();
  const p = g.getAttribute("position");
  const base = new THREE.Color(peca.cor);
  const cores = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i += 3) {
    _a.fromBufferAttribute(p, i);
    _b.fromBufferAttribute(p, i + 1);
    _c.fromBufferAttribute(p, i + 2);
    const n = _b.sub(_a).cross(_c.sub(_a)).normalize();
    // A mesma normal (arredondada) dá o mesmo tom: os dois triângulos de uma parede não se separam.
    const face = Math.round(n.x * 6) * 7.3 + Math.round(n.y * 6) * 13.7 + Math.round(n.z * 6) * 23.1;
    const tom = 1 + (acaso(face + indice * 3.9 + 0.5) - 0.5) * 0.07;
    for (let k = 0; k < 3; k += 1) {
      cores[(i + k) * 3] = Math.min(1, base.r * tom);
      cores[(i + k) * 3 + 1] = Math.min(1, base.g * tom);
      cores[(i + k) * 3 + 2] = Math.min(1, base.b * tom);
    }
  }
  g.setAttribute("color", new THREE.BufferAttribute(cores, 3));
  return g;
}

/** O material de uma peça (ou de uma família de peças): fosco, facetado, com a cor vinda dos vértices. */
export function materialDaPeca(emissivo: string | undefined, opacidade: number | undefined, brilho: number) {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.88,
    metalness: 0,
    ...(emissivo ? { emissive: new THREE.Color(emissivo), emissiveIntensity: brilho } : {}),
    ...(opacidade !== undefined && opacidade < 1 ? { transparent: true, opacity: opacidade, depthWrite: false } : {}),
  });
}

/** Junta geometrias já pintadas numa só. */
function fundir(partes: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  for (const g of partes) total += g.getAttribute("position").count;
  const pos = new Float32Array(total * 3);
  const cores = new Float32Array(total * 3);
  let i = 0;
  for (const g of partes) {
    pos.set(g.getAttribute("position").array as Float32Array, i * 3);
    cores.set(g.getAttribute("color").array as Float32Array, i * 3);
    i += g.getAttribute("position").count;
    g.dispose();
  }
  const fundida = new THREE.BufferGeometry();
  fundida.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  fundida.setAttribute("color", new THREE.BufferAttribute(cores, 3));
  fundida.computeVertexNormals();
  return fundida;
}

export interface PecaAnimada {
  malha: THREE.Mesh;
  base: { pos: THREE.Vector3; quat: THREE.Quaternion };
  tipo: "girar" | "flutuar" | "pulsar" | "balancar";
  eixo: THREE.Vector3;
  amplitude: number;
  periodoMs: number;
}

/** Uma peça `emissivo`: onde fica (no espaço do modelo, já com a escala), a cor e o tamanho dela. */
export interface LuzDoModelo {
  pos: THREE.Vector3;
  cor: THREE.Color;
  tamanho: number;
}

export interface Modelo3D {
  grupo: THREE.Group;
  medidas: MedidasDoModelo;
  animadas: PecaAnimada[];
  /** Os materiais que brilham (janelas, lampiões): a intensidade muda com a hora. */
  emissivos: THREE.MeshStandardMaterial[];
  /** As peças que brilham, da maior para a menor (para o halo e a luz de lampião). */
  luzes: LuzDoModelo[];
  descartar: () => void;
}

const EIXOS = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/**
 * As peças que brilham de um modelo, da maior para a menor. O `tamanho` é a
 * medida do MEIO da peça (nem a maior, nem a menor): um facho comprido e fino
 * conta pela espessura, uma janela pela largura, um olho de 0,1 por 0,1. É
 * ele que decide o tamanho do halo.
 */
export function luzesDoModelo(modelo: ModeloDoTema): LuzDoModelo[] {
  const e = modelo.escala ?? 1;
  const doMeio = (a: number, b: number, c: number) => [a, b, c].sort((x, y) => x - y)[1] ?? 0;
  return modelo.pecas
    .filter((p) => p.emissivo)
    .map((p) => {
      const [x, y, z] = p.tamanho ?? [0, 0, 0];
      const r = (p.raio ?? 0) * 2;
      const medida =
        p.forma === "caixa" || p.forma === "prisma"
          ? doMeio(x, y, z)
          : p.forma === "plano"
            ? Math.min(x, z)
            : p.forma === "esfera"
              ? r
              : p.forma === "toro"
                ? r * 0.5
                : doMeio(r, r, p.altura ?? r);
      return {
        pos: new THREE.Vector3(...p.pos).multiplyScalar(e),
        cor: new THREE.Color(p.emissivo as string),
        tamanho: Math.max(0.03, Math.min(2.4, medida * e)),
      };
    })
    .sort((a, b) => b.tamanho - a.tamanho);
}

/** O diâmetro do halo de uma peça acesa: proporcional a ela (um olho pequeno ganha um brilho pequeno). */
export function tamanhoDoHalo(luz: Pick<LuzDoModelo, "tamanho">): number {
  return Math.min(luz.tamanho * 3, luz.tamanho * 1.6 + 1.4);
}

/**
 * Monta o grupo de um modelo do tema. `brilho` é a intensidade dos emissivos
 * (a hora do dia decide). Com `parado`, as peças com `anima` também entram na
 * geometria fundida, na pose de descanso (decoração repetida, movimento reduzido).
 */
export function construirModelo(modelo: ModeloDoTema, brilho = 1, parado = false): Modelo3D {
  const grupo = new THREE.Group();
  const animadas: PecaAnimada[] = [];
  const emissivos: THREE.MeshStandardMaterial[] = [];
  const recursos: Array<{ dispose: () => void }> = [];
  const familias = new Map<string, THREE.BufferGeometry[]>();

  const material = (emissivo: string | undefined, opacidade: number | undefined) => {
    const m = materialDaPeca(emissivo, opacidade, brilho);
    if (emissivo) emissivos.push(m);
    recursos.push(m);
    return m;
  };

  modelo.pecas.forEach((peca, indice) => {
    if (peca.anima && !parado) {
      const g = pecaPintada(peca, indice, false);
      recursos.push(g);
      const malha = new THREE.Mesh(g, material(peca.emissivo, peca.opacidade));
      const pos = new THREE.Vector3();
      const quat = new THREE.Quaternion();
      matrizDaPeca(peca).decompose(pos, quat, new THREE.Vector3());
      malha.position.copy(pos);
      malha.quaternion.copy(quat);
      malha.castShadow = peca.opacidade === undefined || peca.opacidade >= 1;
      malha.receiveShadow = true;
      grupo.add(malha);
      animadas.push({
        malha,
        base: { pos, quat },
        tipo: peca.anima.tipo,
        eixo: EIXOS[peca.anima.eixo],
        amplitude: peca.anima.amplitude,
        periodoMs: peca.anima.periodoMs,
      });
      return;
    }
    const chave = `${peca.emissivo ?? ""}|${peca.opacidade ?? 1}`;
    const familia = familias.get(chave) ?? [];
    familia.push(pecaPintada(peca, indice, true));
    familias.set(chave, familia);
  });
  for (const [chave, partes] of familias) {
    const [emissivo, opacidade] = chave.split("|") as [string, string];
    const geometria = fundir(partes);
    recursos.push(geometria);
    const opaco = Number(opacidade) >= 1;
    const malha = new THREE.Mesh(geometria, material(emissivo || undefined, opaco ? undefined : Number(opacidade)));
    malha.castShadow = opaco;
    malha.receiveShadow = true;
    grupo.add(malha);
  }
  grupo.scale.setScalar(modelo.escala ?? 1);
  return {
    grupo,
    medidas: medidasDoModelo(modelo),
    animadas,
    emissivos,
    luzes: luzesDoModelo(modelo),
    descartar: () => recursos.forEach((r) => r.dispose()),
  };
}

const _q = new THREE.Quaternion();

/** O movimento leve das peças com `anima`, no instante `ms`. */
export function animarPecas(animadas: readonly PecaAnimada[], ms: number): void {
  for (const a of animadas) {
    const fase = (ms / a.periodoMs) * Math.PI * 2;
    a.malha.position.copy(a.base.pos);
    a.malha.quaternion.copy(a.base.quat);
    a.malha.scale.setScalar(1);
    if (a.tipo === "girar") a.malha.quaternion.multiply(_q.setFromAxisAngle(a.eixo, fase));
    else if (a.tipo === "balancar")
      a.malha.quaternion.multiply(_q.setFromAxisAngle(a.eixo, Math.sin(fase) * a.amplitude));
    else if (a.tipo === "flutuar") a.malha.position.addScaledVector(a.eixo, Math.sin(fase) * a.amplitude);
    else a.malha.scale.setScalar(1 + Math.sin(fase) * a.amplitude);
  }
}
