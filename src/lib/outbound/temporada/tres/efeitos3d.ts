import * as THREE from "three";
import { acaso, mola } from "../cinema";

/**
 * EFEITOS das cutscenes: confete, fogos, estrelas, corações, folhas, brilho e
 * poeira, todos em low poly de verdade (pecinhas facetadas, com luz), nunca
 * pontos soltos. Cada efeito é função do TEMPO desde o começo da janela dele:
 * sem estado, dá para pausar, voltar e tirar o quadro de qualquer instante.
 */

export type TipoDeEfeito = "confete" | "fogos" | "estrelas" | "coracoes" | "folhas" | "brilho" | "poeira" | "fumaca";

/** Onde o efeito acontece: a base do alvo (no chão), a altura e o raio dele. */
export interface AlvoDoEfeito {
  pos: THREE.Vector3;
  altura: number;
  raio: number;
}

export interface Efeito3D {
  objeto: THREE.Object3D;
  /** `seg`: segundos desde o começo da janela; `total`: a duração dela; `olho`: onde está a câmera. */
  atualizar: (seg: number, total: number, alvo: AlvoDoEfeito, olho?: THREE.Vector3) => void;
  esconder: () => void;
  descartar: () => void;
}

const FESTA = ["#ff5d73", "#ffb703", "#3ec1d3", "#8ac926", "#b388ff", "#ff8fab", "#ffffff"];
const OUTONO = ["#7cb342", "#aed581", "#fbc02d", "#ff8f00", "#e65100", "#9ccc65"];
const AMORES = ["#ff4d6d", "#ff758f", "#ff8fa3", "#e63973", "#ffb3c1"];
const OUROS = ["#ffd54a", "#ffe89a", "#fff6d6", "#ffc233"];

const limitar = (v: number) => Math.max(0, Math.min(1, v));
const suave = (v: number) => {
  const x = limitar(v);
  return x * x * (3 - 2 * x);
};

/** Variações da cor pedida (mais clara, mais escura), para o efeito não ficar chapado. */
function tons(cor: string | undefined, padrao: readonly string[]): THREE.Color[] {
  if (!cor) return padrao.map((c) => new THREE.Color(c));
  const base = new THREE.Color(cor);
  const hsl = { h: 0, s: 0, l: 0 };
  base.getHSL(hsl);
  return [-0.12, -0.05, 0, 0.08, 0.18].map((d) =>
    new THREE.Color().setHSL(hsl.h, hsl.s, Math.max(0.12, Math.min(0.92, hsl.l + d))),
  );
}

/** A cor da casa em versão de festa: ela mesma e duas mais claras e mais vivas (cor escura não some no ar). */
function vivas(cor: string): THREE.Color[] {
  const hsl = { h: 0, s: 0, l: 0 };
  new THREE.Color(cor).getHSL(hsl);
  return [0, 0.16, 0.3].map((d) =>
    new THREE.Color().setHSL(hsl.h, Math.min(1, hsl.s + d * 1.2), Math.max(0.3, Math.min(0.88, hsl.l + d))),
  );
}

/* ─── Geometrias facetadas ────────────────────────────────────────────────── */

function semIndice(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const solta = g.index ? g.toNonIndexed() : g;
  if (solta !== g) g.dispose();
  solta.computeVertexNormals();
  return solta;
}

/** Estrela de `pontas` pontas, lapidada: contorno no plano XY e um bico na frente e outro atrás. */
export function geometriaDaEstrela(pontas: number, miolo = 0.42, gordura = 0.28): THREE.BufferGeometry {
  const v: number[] = [];
  const n = pontas * 2;
  const ponto = (k: number): [number, number] => {
    const a = (k / n) * Math.PI * 2 + Math.PI / 2;
    const r = k % 2 === 0 ? 1 : miolo;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  for (let k = 0; k < n; k += 1) {
    const [ax, ay] = ponto(k);
    const [bx, by] = ponto((k + 1) % n);
    v.push(ax, ay, 0, bx, by, 0, 0, 0, gordura);
    v.push(bx, by, 0, ax, ay, 0, 0, 0, -gordura);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

/** Coração gordinho e facetado, com 1 de altura, centrado. */
export function geometriaDoCoracao(): THREE.BufferGeometry {
  const f = new THREE.Shape();
  f.moveTo(0, -0.5);
  f.bezierCurveTo(-0.62, -0.02, -0.62, 0.5, -0.27, 0.5);
  f.bezierCurveTo(-0.1, 0.5, 0, 0.4, 0, 0.24);
  f.bezierCurveTo(0, 0.4, 0.1, 0.5, 0.27, 0.5);
  f.bezierCurveTo(0.62, 0.5, 0.62, -0.02, 0, -0.5);
  const g = new THREE.ExtrudeGeometry(f, {
    depth: 0.1,
    curveSegments: 5,
    bevelEnabled: true,
    bevelThickness: 0.11,
    bevelSize: 0.09,
    bevelSegments: 1,
  });
  g.center();
  return semIndice(g);
}

/** Folha: um losango dobrado ao meio (duas faces, um vinco). */
export function geometriaDaFolha(): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  const ponta = [0, 0, 0.5];
  const cabo = [0, 0, -0.5];
  const esq = [-0.24, 0.09, 0.02];
  const dir = [0.24, 0.09, 0.02];
  g.setAttribute(
    "position",
    new THREE.Float32BufferAttribute([...ponta, ...esq, ...cabo, ...ponta, ...cabo, ...dir], 3),
  );
  g.computeVertexNormals();
  return g;
}

/* ─── Enxame de pecinhas (uma chamada de desenho por efeito) ──────────────── */

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function enxame(geometria: THREE.BufferGeometry, material: THREE.Material, n: number, cores: THREE.Color[]) {
  const malha = new THREE.InstancedMesh(geometria, material, n);
  malha.frustumCulled = false;
  malha.castShadow = false;
  malha.receiveShadow = false;
  for (let i = 0; i < n; i += 1) {
    malha.setColorAt(i, cores[Math.floor(acaso(i * 3.7 + 1) * cores.length) % cores.length] as THREE.Color);
    malha.setMatrixAt(i, ZERO);
  }
  if (malha.instanceColor) malha.instanceColor.needsUpdate = true;
  malha.visible = false;
  return malha;
}

function por(malha: THREE.InstancedMesh, i: number, x: number, y: number, z: number, escala: number) {
  if (escala <= 0.0005) {
    malha.setMatrixAt(i, ZERO);
    return;
  }
  _p.set(x, y, z);
  _q.setFromEuler(_e);
  _s.setScalar(escala);
  malha.setMatrixAt(i, _m.compose(_p, _q, _s));
}

/** O giro em y que põe a face (+z) de quem está em (x, z) de frente para a câmera. */
const deFrente = (olho: THREE.Vector3 | undefined, x: number, z: number) =>
  olho ? Math.atan2(olho.x - x, olho.z - z) : 0;

const facetado = (extra: THREE.MeshStandardMaterialParameters = {}) =>
  new THREE.MeshStandardMaterial({ flatShading: true, roughness: 0.7, metalness: 0, ...extra });

/** O nascimento de cada pecinha, espalhado pela janela, para o efeito durar a janela inteira. */
const nascimento = (i: number, n: number, total: number, vida: number, semente: number) => {
  const ate = Math.max(0, total - vida);
  return ((i + acaso(i * 1.3 + semente)) / n) * ate;
};

/* ─── Os sete ─────────────────────────────────────────────────────────────── */

function confete(cor: string | undefined, semente: number, paleta?: readonly string[]): Efeito3D {
  const N = 150;
  const geometria = new THREE.PlaneGeometry(0.2, 0.11);
  const material = facetado({ side: THREE.DoubleSide, vertexColors: false, roughness: 0.55 });
  // Sem cor pedida, o confete sai nas cores da casa dela (com branco no meio); sem casa, nas de festa.
  const daCasa =
    paleta && paleta.length > 0
      ? [...paleta.flatMap((c) => vivas(c)), new THREE.Color("#ffffff"), new THREE.Color("#ffd54a")]
      : undefined;
  const malha = enxame(geometria, material, N, cor ? tons(cor, FESTA) : (daCasa ?? tons(undefined, FESTA)));
  const VIDA = 3.2;
  return {
    objeto: malha,
    atualizar(seg, total, alvo) {
      malha.visible = true;
      const k = 1.7;
      for (let i = 0; i < N; i += 1) {
        // Metade estoura no começo (o canhão); o resto vai nascendo até perto do fim.
        const nasce = i % 2 === 0 ? acaso(i + semente) * 0.25 : nascimento(i, N, total, VIDA * 0.8, semente);
        const tau = seg - nasce;
        if (tau < 0 || tau > VIDA) {
          malha.setMatrixAt(i, ZERO);
          continue;
        }
        const a = acaso(i * 2.1 + semente) * Math.PI * 2;
        const abre = 0.25 + acaso(i * 5.3 + semente) * 0.55;
        const forca = 6 + acaso(i * 7.7 + semente) * 5;
        const freio = (1 - Math.exp(-k * tau)) / k;
        const vx = Math.cos(a) * Math.sin(abre) * forca;
        const vz = Math.sin(a) * Math.sin(abre) * forca;
        const vy = Math.cos(abre) * forca;
        const queda = 1.5 * (tau - freio);
        const balanco = Math.sin(tau * 3.1 + i) * 0.22 * Math.min(1, tau);
        _e.set(tau * (3 + acaso(i) * 5), tau * (2 + acaso(i + 9) * 4) + i, tau * (1 + acaso(i + 4) * 3));
        por(
          malha,
          i,
          alvo.pos.x + vx * freio + balanco,
          Math.max(0.04, alvo.pos.y + alvo.altura * 0.6 + 0.4 + vy * freio - queda),
          alvo.pos.z + vz * freio + Math.cos(tau * 2.7 + i) * 0.22 * Math.min(1, tau),
          suave(tau / 0.12) * (1 - suave((tau - (VIDA - 0.5)) / 0.5)) * (0.8 + acaso(i * 3.3) * 0.7),
        );
      }
      malha.instanceMatrix.needsUpdate = true;
    },
    esconder: () => void (malha.visible = false),
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
    },
  };
}

function fogos(cor: string | undefined, semente: number): Efeito3D {
  const CARGAS = 8;
  const FAISCAS = 34;
  const RASTRO = 3;
  const POR_CARGA = FAISCAS * RASTRO + 4;
  const SUBIDA = 0.6;
  const ESTOURO = 1.7;
  const grupo = new THREE.Group();
  const geometria = new THREE.OctahedronGeometry(1, 0);
  // Sem luz: faísca brilha sozinha, de dia e de noite.
  const material = new THREE.MeshBasicMaterial({ toneMapped: false });
  const paleta = cor
    ? tons(cor, FESTA)
    : ["#ffd54a", "#ff6b81", "#7ee0ff", "#b6ff7a", "#d7a6ff", "#ffffff"].map((c) => new THREE.Color(c));
  const malha = new THREE.InstancedMesh(geometria, material, CARGAS * POR_CARGA);
  malha.frustumCulled = false;
  for (let c = 0; c < CARGAS; c += 1) {
    const corDaCarga = paleta[(c + Math.floor(acaso(semente + c) * paleta.length)) % paleta.length] as THREE.Color;
    for (let i = 0; i < POR_CARGA; i += 1) {
      // Uma em cada cinco faíscas é branca: dá o cintilado.
      malha.setColorAt(c * POR_CARGA + i, i % 5 === 0 ? new THREE.Color("#fffbe8") : corDaCarga);
      malha.setMatrixAt(c * POR_CARGA + i, ZERO);
    }
  }
  if (malha.instanceColor) malha.instanceColor.needsUpdate = true;
  // O clarão: uma luz que acende a vila a cada estouro.
  const clarao = new THREE.PointLight("#ffffff", 0, 60, 1.6);
  grupo.add(malha, clarao);
  grupo.visible = false;
  return {
    objeto: grupo,
    atualizar(seg, total, alvo) {
      grupo.visible = true;
      const cargas = Math.max(2, Math.min(CARGAS, Math.round(total / 0.85)));
      const ultimoTiro = Math.max(0, total - (SUBIDA + ESTOURO * 0.75));
      let luz = 0;
      for (let c = 0; c < CARGAS; c += 1) {
        const base = c * POR_CARGA;
        const tiro = cargas === 1 ? 0 : (c / (cargas - 1)) * ultimoTiro;
        const tau = seg - tiro;
        if (c >= cargas || tau < 0 || tau > SUBIDA + ESTOURO) {
          for (let i = 0; i < POR_CARGA; i += 1) malha.setMatrixAt(base + i, ZERO);
          continue;
        }
        const lado = acaso(c * 3.1 + semente) * Math.PI * 2;
        const longe = 1 + acaso(c * 4.7 + semente) * Math.max(2.2, alvo.raio);
        const cx = alvo.pos.x + Math.cos(lado) * longe;
        const cz = alvo.pos.z + Math.sin(lado) * longe * 0.6;
        const topo = alvo.pos.y + alvo.altura + 2.4 + acaso(c * 9.1 + semente) * 2.8;
        _e.set(0, 0, 0);
        if (tau < SUBIDA) {
          // O foguete sobe freando, com três pedacinhos de rastro.
          for (let r = 0; r < 4; r += 1) {
            const u = limitar((tau - r * 0.045) / SUBIDA);
            const sobe = 1 - (1 - u) ** 2.4;
            por(
              malha,
              base + r,
              cx,
              alvo.pos.y + 0.3 + (topo - alvo.pos.y - 0.3) * sobe,
              cz,
              u <= 0 ? 0 : 0.11 - r * 0.022,
            );
          }
          for (let i = 4; i < POR_CARGA; i += 1) malha.setMatrixAt(base + i, ZERO);
          continue;
        }
        for (let r = 0; r < 4; r += 1) malha.setMatrixAt(base + r, ZERO);
        const te = tau - SUBIDA;
        const tamanho = 3.1 + acaso(c * 2.3 + semente) * 1.8;
        luz = Math.max(luz, Math.exp(-te * 3.2));
        if (luz === Math.exp(-te * 3.2)) {
          clarao.position.set(cx, topo, cz);
          clarao.color.copy(
            paleta[(c + Math.floor(acaso(semente + c) * paleta.length)) % paleta.length] as THREE.Color,
          );
        }
        for (let i = 0; i < FAISCAS; i += 1) {
          // Direções bem espalhadas na esfera (espiral de Fibonacci).
          const y = 1 - (2 * (i + 0.5)) / FAISCAS;
          const anel = Math.sqrt(1 - y * y);
          const a = i * 2.399963 + c;
          const alcance = tamanho * (0.82 + acaso(i * 1.9 + c) * 0.36);
          for (let r = 0; r < RASTRO; r += 1) {
            const tr = te - r * 0.07;
            if (tr <= 0) {
              malha.setMatrixAt(base + 4 + i * RASTRO + r, ZERO);
              continue;
            }
            const abre = 1 - Math.exp(-3.4 * tr);
            const pisca = tr > ESTOURO * 0.55 ? 0.55 + 0.45 * Math.sin(tr * 38 + i * 2.1) : 1;
            _e.set(tr * 3 + i, tr * 2 + i, 0);
            por(
              malha,
              base + 4 + i * RASTRO + r,
              cx + Math.cos(a) * anel * alcance * abre,
              topo + y * alcance * abre - 0.75 * tr * tr,
              cz + Math.sin(a) * anel * alcance * abre,
              Math.max(0, 1 - tr / ESTOURO) ** 0.8 * (0.21 - r * 0.055) * pisca,
            );
          }
        }
      }
      clarao.intensity = luz * 140;
      malha.instanceMatrix.needsUpdate = true;
    },
    esconder: () => {
      grupo.visible = false;
      clarao.intensity = 0;
    },
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
      clarao.dispose();
    },
  };
}

function estrelas(cor: string | undefined, semente: number): Efeito3D {
  const N = 26;
  const geometria = geometriaDaEstrela(5);
  const base = new THREE.Color(cor ?? "#ffd54a");
  const material = facetado({ emissive: base, emissiveIntensity: 0.75, roughness: 0.4 });
  const malha = enxame(geometria, material, N, tons(cor, OUROS));
  const VIDA = 2.4;
  return {
    objeto: malha,
    atualizar(seg, total, alvo, olho) {
      malha.visible = true;
      for (let i = 0; i < N; i += 1) {
        const tau = seg - nascimento(i, N, total, VIDA, semente);
        if (tau < 0 || tau > VIDA) {
          malha.setMatrixAt(i, ZERO);
          continue;
        }
        const u = tau / VIDA;
        // Sobem em espiral em volta do alvo, de frente para a câmera, rodando no próprio plano.
        const a = acaso(i * 4.1 + semente) * Math.PI * 2 + tau * 1.5;
        const r = alvo.raio * 0.9 + 0.5 + u * 0.8;
        const x = alvo.pos.x + Math.cos(a) * r;
        const z = alvo.pos.z + Math.sin(a) * r;
        _e.set(0, deFrente(olho, x, z) + Math.sin(tau * 2.2 + i) * 0.5, tau * 1.6 + i, "YXZ");
        por(
          malha,
          i,
          x,
          alvo.pos.y + 0.3 + (alvo.altura + 1.8) * u ** 0.85,
          z,
          Math.sin(Math.PI * u) ** 0.7 * (0.2 + acaso(i * 6.3) * 0.16),
        );
      }
      malha.instanceMatrix.needsUpdate = true;
    },
    esconder: () => void (malha.visible = false),
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
    },
  };
}

function coracoes(cor: string | undefined, semente: number): Efeito3D {
  const N = 16;
  const geometria = geometriaDoCoracao();
  const material = facetado({ emissive: new THREE.Color(cor ?? "#ff4d6d"), emissiveIntensity: 0.28, roughness: 0.45 });
  const malha = enxame(geometria, material, N, tons(cor, AMORES));
  const VIDA = 2.8;
  return {
    objeto: malha,
    atualizar(seg, total, alvo, olho) {
      malha.visible = true;
      for (let i = 0; i < N; i += 1) {
        const tau = seg - nascimento(i, N, total, VIDA, semente);
        if (tau < 0 || tau > VIDA) {
          malha.setMatrixAt(i, ZERO);
          continue;
        }
        const a = acaso(i * 3.3 + semente) * Math.PI * 2;
        const r = (0.25 + acaso(i * 8.1 + semente) * 0.75) * Math.max(0.6, alvo.raio);
        const x = alvo.pos.x + Math.cos(a) * r + Math.sin(tau * 2.1 + i) * 0.3;
        const z = alvo.pos.z + Math.sin(a) * r;
        // De frente para a câmera (coração de lado não parece coração), com um balanço leve.
        _e.set(0, deFrente(olho, x, z) + Math.sin(tau * 1.4 + i) * 0.45, Math.sin(tau * 2.3 + i * 2) * 0.22, "YXZ");
        por(
          malha,
          i,
          x,
          alvo.pos.y + alvo.altura * 0.85 + 0.2 + 1.05 * tau,
          z,
          mola(tau / 0.4) * (1 - suave((tau - (VIDA - 0.7)) / 0.7)) * (0.3 + acaso(i * 2.9) * 0.2),
        );
      }
      malha.instanceMatrix.needsUpdate = true;
    },
    esconder: () => void (malha.visible = false),
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
    },
  };
}

function folhas(cor: string | undefined, semente: number): Efeito3D {
  const N = 44;
  const geometria = geometriaDaFolha();
  const material = facetado({ side: THREE.DoubleSide, roughness: 0.8 });
  const malha = enxame(geometria, material, N, tons(cor, OUTONO));
  const VIDA = 5;
  return {
    objeto: malha,
    atualizar(seg, total, alvo) {
      malha.visible = true;
      const area = Math.max(3.5, alvo.raio * 2.2);
      for (let i = 0; i < N; i += 1) {
        const vida = Math.min(VIDA, Math.max(1.5, total));
        const tau = seg - nascimento(i, N, total, vida * 0.7, semente);
        if (tau < 0 || tau > vida) {
          malha.setMatrixAt(i, ZERO);
          continue;
        }
        const a = acaso(i * 5.9 + semente) * Math.PI * 2;
        const r = Math.sqrt(acaso(i * 2.7 + semente)) * area;
        const alto = alvo.altura + 3.5 + acaso(i * 1.1 + semente) * 2.5;
        const y = alvo.pos.y + alto - 1.5 * tau;
        const noChao = y <= 0.04;
        // No ar, vai e vem como pêndulo e rodopia; no chão, deita.
        if (noChao) _e.set(0, i * 1.3, 0);
        else _e.set(Math.sin(tau * 2.2 + i) * 0.9, tau * 1.4 + i, Math.cos(tau * 1.8 + i) * 0.7);
        por(
          malha,
          i,
          alvo.pos.x + Math.cos(a) * r + (noChao ? 0 : Math.sin(tau * 1.7 + i) * 0.7),
          noChao ? 0.04 : y,
          alvo.pos.z + Math.sin(a) * r + (noChao ? 0 : Math.cos(tau * 1.3 + i * 2) * 0.5),
          suave(tau / 0.3) * (1 - suave((tau - (vida - 0.5)) / 0.5)) * (0.34 + acaso(i * 4.3) * 0.26),
        );
      }
      malha.instanceMatrix.needsUpdate = true;
    },
    esconder: () => void (malha.visible = false),
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
    },
  };
}

function brilho(cor: string | undefined, semente: number): Efeito3D {
  const N = 14;
  const grupo = new THREE.Group();
  const geometria = geometriaDaEstrela(4, 0.3, 0.2);
  const base = new THREE.Color(cor ?? "#fff3b0");
  const material = new THREE.MeshBasicMaterial({ toneMapped: false });
  const malha = enxame(geometria, material, N, tons(cor, OUROS));
  malha.visible = true;
  // Um aro fino que sobe pelo alvo, de tempos em tempos.
  const geometriaDoAro = new THREE.TorusGeometry(1, 0.035, 4, 20);
  geometriaDoAro.rotateX(Math.PI / 2);
  const materialDoAro = new THREE.MeshBasicMaterial({
    color: base,
    toneMapped: false,
    transparent: true,
    opacity: 0.85,
  });
  const aro = new THREE.Mesh(geometriaDoAro, materialDoAro);
  const luz = new THREE.PointLight(base, 0, 14, 1.8);
  grupo.add(malha, aro, luz);
  grupo.visible = false;
  const CICLO = 0.85;
  return {
    objeto: grupo,
    atualizar(seg, total, alvo, olho) {
      grupo.visible = true;
      const some = 1 - suave((seg - (total - 0.4)) / 0.4);
      for (let i = 0; i < N; i += 1) {
        const relogio = seg / CICLO + acaso(i * 7.3 + semente);
        const vez = Math.floor(relogio);
        const u = relogio - vez;
        // Cada piscada num lugar novo, na casca do alvo.
        const a = acaso(vez * 3.1 + i * 5.7 + semente) * Math.PI * 2;
        const h = acaso(vez * 1.7 + i * 2.3 + semente);
        const r = alvo.raio * 0.85 + 0.25;
        const x = alvo.pos.x + Math.cos(a) * r;
        const z = alvo.pos.z + Math.sin(a) * r;
        _e.set(0, deFrente(olho, x, z), u * 1.6, "YXZ");
        por(
          malha,
          i,
          x,
          alvo.pos.y + 0.2 + h * (alvo.altura + 0.5),
          z,
          Math.sin(Math.PI * u) ** 2 * (0.16 + acaso(i * 9.9) * 0.2) * some,
        );
      }
      malha.instanceMatrix.needsUpdate = true;
      const volta = (seg % 1.7) / 1.7;
      aro.position.set(alvo.pos.x, alvo.pos.y + 0.1 + volta * (alvo.altura + 0.3), alvo.pos.z);
      aro.scale.setScalar((alvo.raio + 0.35) * (1 + volta * 0.15));
      materialDoAro.opacity = Math.sin(Math.PI * volta) * 0.8 * some;
      luz.position.set(alvo.pos.x, alvo.pos.y + alvo.altura * 0.6 + 0.4, alvo.pos.z + alvo.raio + 0.6);
      luz.intensity = (5 + Math.sin(seg * 5) * 1.5) * some * suave(seg / 0.4);
    },
    esconder: () => {
      grupo.visible = false;
      luz.intensity = 0;
    },
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
      geometriaDoAro.dispose();
      materialDoAro.dispose();
      luz.dispose();
    },
  };
}

function poeira(cor: string | undefined, semente: number): Efeito3D {
  const N = 26;
  const geometria = semIndice(new THREE.IcosahedronGeometry(1, 0));
  const material = facetado({ roughness: 1 });
  const malha = enxame(geometria, material, N, tons(cor ?? "#e2d6c2", FESTA));
  const VIDA = 1.25;
  return {
    objeto: malha,
    atualizar(seg, total, alvo) {
      malha.visible = true;
      for (let i = 0; i < N; i += 1) {
        const tau = seg - nascimento(i, N, total, VIDA, semente);
        if (tau < 0 || tau > VIDA) {
          malha.setMatrixAt(i, ZERO);
          continue;
        }
        const u = tau / VIDA;
        const a = acaso(i * 6.1 + semente) * Math.PI * 2;
        const sai = 1 - (1 - u) ** 2.5;
        const r = alvo.raio * 0.85 + sai * (0.9 + acaso(i * 3.9) * 0.8);
        _e.set(tau * 1.5 + i, tau + i * 2, i);
        por(
          malha,
          i,
          alvo.pos.x + Math.cos(a) * r,
          alvo.pos.y + 0.12 + sai * (0.35 + acaso(i * 2.2) * 0.45),
          alvo.pos.z + Math.sin(a) * r,
          suave(u / 0.18) * (1 - u) ** 0.9 * (0.26 + acaso(i * 1.4) * 0.24),
        );
      }
      malha.instanceMatrix.needsUpdate = true;
    },
    esconder: () => void (malha.visible = false),
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
    },
  };
}

/** Fumaça: bolotas cinzentas que sobem do alto do alvo, abrindo e sumindo (chaminé, panela, motor). */
function fumaca(cor: string | undefined, semente: number): Efeito3D {
  const N = 18;
  const geometria = semIndice(new THREE.IcosahedronGeometry(1, 0));
  const material = facetado({ roughness: 1 });
  const malha = enxame(geometria, material, N, tons(cor ?? "#c9c9cf", FESTA));
  const VIDA = 2.2;
  return {
    objeto: malha,
    atualizar(seg, total, alvo) {
      malha.visible = true;
      for (let i = 0; i < N; i += 1) {
        const tau = seg - nascimento(i, N, total, VIDA, semente);
        if (tau < 0 || tau > VIDA) {
          malha.setMatrixAt(i, ZERO);
          continue;
        }
        const u = tau / VIDA;
        const a = acaso(i * 5.3 + semente) * Math.PI * 2;
        const abre = 0.1 + u * (0.5 + acaso(i * 2.1) * 0.5);
        _e.set(tau + i, tau * 0.7 + i * 2, i);
        por(
          malha,
          i,
          alvo.pos.x + Math.cos(a) * abre + Math.sin(tau * 1.3 + i) * 0.12,
          alvo.pos.y + alvo.altura + 0.15 + u * 2.1,
          alvo.pos.z + Math.sin(a) * abre,
          suave(u / 0.2) * (1 - u) ** 0.8 * (0.2 + u * 0.3 + acaso(i * 1.9) * 0.1),
        );
      }
      malha.instanceMatrix.needsUpdate = true;
    },
    esconder: () => void (malha.visible = false),
    descartar: () => {
      geometria.dispose();
      material.dispose();
      malha.dispose();
    },
  };
}

const FABRICA: Record<
  TipoDeEfeito,
  (cor: string | undefined, semente: number, paleta?: readonly string[]) => Efeito3D
> = {
  confete,
  fogos,
  estrelas,
  coracoes,
  folhas,
  brilho,
  poeira,
  fumaca,
};

/** `paleta`: as cores da casa dela, para o efeito sem `cor` (hoje, o confete). */
export function criarEfeito(
  tipo: TipoDeEfeito,
  cor: string | undefined,
  semente: number,
  paleta?: readonly string[],
): Efeito3D {
  return FABRICA[tipo](cor, semente, paleta);
}
