import type { ModeloDoTema, PecaDoModelo } from "./tema";

/**
 * MODELOS 3D (docs/TEMPORADAS.md): as medidas de um modelo low poly feito de
 * primitivas, sem desenhar nada. Servem para distribuir a vila, enquadrar a
 * câmera e montar a folha de contato. Convenções: unidade livre (pense em
 * metros), y para cima, origem do modelo no centro da base (y = 0), a frente
 * olhando para +z; `pos` é o CENTRO de cada peça; `rot` em graus, na ordem
 * X, Y, Z. PURO (nada de Three aqui).
 */

export type Vec3 = [number, number, number];

const GRAU = Math.PI / 180;

/** Meia medida de cada peça nos três eixos, antes de girar. */
export function meiaMedidaDaPeca(peca: PecaDoModelo): Vec3 {
  const [x, y, z] = peca.tamanho ?? [1, 1, 1];
  const r = peca.raio ?? 0.5;
  const h = (peca.altura ?? 1) / 2;
  switch (peca.forma) {
    case "caixa":
    case "prisma":
      return [x / 2, y / 2, z / 2];
    case "plano":
      return [x / 2, 0, z / 2];
    case "cilindro": {
      const maior = Math.max(r, peca.raioTopo ?? r);
      return [maior, h, maior];
    }
    case "cone":
    case "piramide":
      return [r, h, r];
    case "esfera":
      return [r, r, r];
    case "toro": {
      // O anel nasce de pé, no plano XY (o furo olha para z).
      const tubo = peca.tubo ?? 0.1;
      return [r + tubo, r + tubo, tubo];
    }
  }
}

/** Gira um ponto pelos ângulos da peça (graus; ordem X, depois Y, depois Z). */
export function girarPonto(p: Vec3, rot: Vec3 | undefined): Vec3 {
  if (!rot) return p;
  let [x, y, z] = p;
  const [rx, ry, rz] = [rot[0] * GRAU, rot[1] * GRAU, rot[2] * GRAU];
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  return [x, y, z];
}

export interface MedidasDoModelo {
  min: Vec3;
  max: Vec3;
  /** Tamanho nos três eixos (x, y, z), já com a `escala`. */
  largura: number;
  altura: number;
  profundidade: number;
  /** Raio do terreno que o modelo ocupa (o maior alcance em x ou z a partir da origem). */
  raio: number;
}

/** A caixa que envolve o modelo inteiro (peças giradas contam pelos cantos girados). */
export function medidasDoModelo(modelo: ModeloDoTema | undefined): MedidasDoModelo {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const peca of modelo?.pecas ?? []) {
    const m = meiaMedidaDaPeca(peca);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const canto = girarPonto([m[0] * sx, m[1] * sy, m[2] * sz], peca.rot);
          for (const eixo of [0, 1, 2] as const) {
            const v = canto[eixo] + peca.pos[eixo];
            if (v < min[eixo]) min[eixo] = v;
            if (v > max[eixo]) max[eixo] = v;
          }
        }
      }
    }
  }
  if (!Number.isFinite(min[0])) {
    return { min: [0, 0, 0], max: [0, 0, 0], largura: 0, altura: 0, profundidade: 0, raio: 0 };
  }
  const e = modelo?.escala ?? 1;
  const escalar = (v: Vec3): Vec3 => [v[0] * e, v[1] * e, v[2] * e];
  const a = escalar(min);
  const b = escalar(max);
  return {
    min: a,
    max: b,
    largura: b[0] - a[0],
    altura: b[1] - a[1],
    profundidade: b[2] - a[2],
    raio: Math.max(Math.abs(a[0]), Math.abs(b[0]), Math.abs(a[2]), Math.abs(b[2])),
  };
}
