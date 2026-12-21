import * as THREE from "three";
import {
  atorEm,
  balancoDaMao,
  cameraEm,
  efeitosEm,
  mola,
  poseGeral,
  resolverQuadro,
  ritmoDaTrilha,
  type AlvoDaCamera,
  type EstadoDoAtor,
  type Periodo,
  type Pose,
} from "../cinema";
import { medidasDoModelo, type MedidasDoModelo } from "../modelos";
import { descansoDoMorador, passoDoMorador, type DadosDoPalco, type MoradorNoPalco } from "../palco";
import type { CenaDoCinema, ModeloDoTema, PecaDoModelo } from "../tema";
import { caminhosDaVila, espalharDecoracao, ilhaDaVila, type Ilha } from "../vila";
import { criarAmbiente, type Ambiente } from "./ambiente3d";
import { criarEfeito, type AlvoDoEfeito, type Efeito3D } from "./efeitos3d";
import {
  animarPecas,
  construirModelo,
  materialDaPeca,
  pecaPintada,
  tamanhoDoHalo,
  type LuzDoModelo,
  type Modelo3D,
} from "./modelo3d";

/**
 * O PALCO 3D (three, sem React): a vila, o filme (cutscene), o diorama da
 * janela grande e o estúdio da folha de contato. Um renderer por vez; tudo é
 * descartado ao fechar. O filme é função do tempo: `desenhar(t)` monta o
 * quadro de qualquer fração t de 0 a 1.
 */

const GRAU = Math.PI / 180;
/** Quantas luzes de lampião (pontuais) a cena acende; as outras peças `emissivo` ficam só com o brilho e o halo. */
const LAMPIOES = 6;

/* ─── Um renderer por vez ─────────────────────────────────────────────────── */

let ativo: { tomar: () => void } | undefined;

interface OpcoesDoRenderer {
  largura: number;
  altura: number;
  pixelRatio?: number | undefined;
  /** Guarda o desenho no canvas (para tirar print). */
  guardarDesenho?: boolean | undefined;
  sombras: "alta" | "media" | "nenhuma";
  /** O contexto se perdeu, ou outro palco tomou o lugar. */
  aoPerder?: (() => void) | undefined;
}

function criarRenderer(canvas: HTMLCanvasElement, opcoes: OpcoesDoRenderer) {
  // Outro palco estava desenhando (o diorama aberto, por exemplo): ele é solto e avisado.
  ativo?.tomar();
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
    preserveDrawingBuffer: opcoes.guardarDesenho === true,
  });
  renderer.setPixelRatio(Math.min(2, Math.max(1, opcoes.pixelRatio ?? 1)));
  renderer.setSize(opcoes.largura, opcoes.altura, false);
  // Saída em sRGB com tone mapping fílmico: os claros estouram com suavidade, sem chapar.
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = opcoes.sombras !== "nenhuma";
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  let solto = false;
  const perdeu = (e: Event) => {
    e.preventDefault();
    opcoes.aoPerder?.();
  };
  canvas.addEventListener("webglcontextlost", perdeu);
  const largar = () => {
    if (solto) return;
    solto = true;
    canvas.removeEventListener("webglcontextlost", perdeu);
    renderer.dispose();
    renderer.forceContextLoss();
  };
  const eu = {
    tomar: () => {
      if (solto) return;
      largar();
      opcoes.aoPerder?.();
    },
  };
  ativo = eu;
  return {
    renderer,
    solto: () => solto,
    /** Quem criou fecha por conta própria: não é perda, ninguém é avisado. */
    soltar: () => {
      largar();
      if (ativo === eu) ativo = undefined;
    },
  };
}

/** A lente: 38 graus na vertical em tela larga; em tela estreita, mantém o campo horizontal (a cena não corta dos lados). */
function ajustarLente(camera: THREE.PerspectiveCamera, largura: number, altura: number) {
  const aspecto = Math.max(0.2, largura / Math.max(1, altura));
  const REFERENCIA = 16 / 9;
  const meio = Math.tan((38 * GRAU) / 2);
  camera.aspect = aspecto;
  camera.fov = aspecto >= REFERENCIA ? 38 : Math.min(82, (2 * Math.atan((meio * REFERENCIA) / aspecto)) / GRAU);
  camera.updateProjectionMatrix();
}

/* ─── Halo: o brilho em volta das peças `emissivo` (um borrão aditivo, sem pós-processamento) ─── */

function texturaDoHalo(): THREE.CanvasTexture {
  const tela = document.createElement("canvas");
  tela.width = 64;
  tela.height = 64;
  const pincel = tela.getContext("2d");
  if (pincel) {
    const borrao = pincel.createRadialGradient(32, 32, 0, 32, 32, 32);
    borrao.addColorStop(0, "rgba(255,255,255,1)");
    borrao.addColorStop(0.22, "rgba(255,255,255,0.55)");
    borrao.addColorStop(0.55, "rgba(255,255,255,0.14)");
    borrao.addColorStop(1, "rgba(255,255,255,0)");
    pincel.fillStyle = borrao;
    pincel.fillRect(0, 0, 64, 64);
  }
  const textura = new THREE.CanvasTexture(tela);
  textura.colorSpace = THREE.SRGBColorSpace;
  return textura;
}

/* ─── Totem: quem não tem modelo aparece com a arte 2D num plano ──────────── */

function prepararSvg(svg: string, largura: number, altura: number): string {
  return svg.replace(/<svg\b([^>]*)>/i, (_, atributos: string) => {
    const limpo = atributos.replace(/\s(?:width|height)\s*=\s*(?:"[^"]*"|'[^']*')/gi, "");
    const xmlns = /xmlns\s*=/.test(limpo) ? "" : ' xmlns="http://www.w3.org/2000/svg"';
    return `<svg${limpo}${xmlns} width="${largura}" height="${altura}">`;
  });
}

interface Totem {
  grupo: THREE.Group;
  /** O plano com a arte: gira para a câmera. */
  plano: THREE.Mesh;
  pronto: Promise<void>;
  descartar: () => void;
}

function criarTotem(
  svg: string | undefined,
  largura: number,
  altura: number,
  comPedestal: boolean,
  /** A arte não recebe luz: esta cor a escurece junto com a hora. */
  luz: THREE.Color,
): Totem {
  const grupo = new THREE.Group();
  const lixo: Array<{ dispose: () => void }> = [];
  const pe = comPedestal ? 0.16 : 0;
  if (comPedestal) {
    const g = new THREE.CylinderGeometry(Math.max(0.4, largura * 0.34), Math.max(0.46, largura * 0.4), pe, 6);
    const solta = g.toNonIndexed();
    g.dispose();
    solta.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: "#b9b3a6", flatShading: true, roughness: 0.9 });
    const pedestal = new THREE.Mesh(solta, m);
    pedestal.position.y = pe / 2;
    pedestal.castShadow = true;
    pedestal.receiveShadow = true;
    grupo.add(pedestal);
    lixo.push(solta, m);
    // Sombra de mentira: um disco escuro no chão (o plano da arte não faz sombra de verdade).
    const gSombra = new THREE.CircleGeometry(Math.max(0.3, largura * 0.42), 12);
    gSombra.rotateX(-Math.PI / 2);
    const mSombra = new THREE.MeshBasicMaterial({
      color: "#000000",
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    const sombra = new THREE.Mesh(gSombra, mSombra);
    sombra.position.y = pe + 0.035;
    grupo.add(sombra);
    lixo.push(gSombra, mSombra);
  }

  const tela = document.createElement("canvas");
  const ALTO = 256;
  tela.height = ALTO;
  tela.width = Math.max(32, Math.round((ALTO * largura) / altura));
  const textura = new THREE.CanvasTexture(tela);
  textura.colorSpace = THREE.SRGBColorSpace;
  const gPlano = new THREE.PlaneGeometry(largura, altura);
  const mPlano = new THREE.MeshBasicMaterial({
    map: textura,
    color: luz,
    transparent: true,
    alphaTest: 0.35,
    side: THREE.DoubleSide,
  });
  const plano = new THREE.Mesh(gPlano, mPlano);
  plano.position.y = pe + altura / 2;
  grupo.add(plano);
  lixo.push(gPlano, mPlano, textura);

  const pronto = new Promise<void>((resolver) => {
    if (!svg) return resolver();
    const imagem = new Image();
    imagem.onload = () => {
      const pincel = tela.getContext("2d");
      if (pincel) {
        // A arte inteira dentro do plano, sem esticar, com o pé no chão.
        const escala = Math.min(tela.width / imagem.width, tela.height / imagem.height);
        const w = imagem.width * escala;
        const h = imagem.height * escala;
        pincel.drawImage(imagem, (tela.width - w) / 2, tela.height - h, w, h);
        textura.needsUpdate = true;
      }
      resolver();
    };
    imagem.onerror = () => resolver();
    imagem.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(prepararSvg(svg, tela.width, tela.height))}`;
  });
  return { grupo, plano, pronto, descartar: () => lixo.forEach((x) => x.dispose()) };
}

/* ─── Obra: a construção nascendo, peça por peça ──────────────────────────── */

interface Obra {
  grupo: THREE.Group;
  /** `p`: 0 a 1 da obra; `seg`: quanto tempo ela dura. Devolve o quanto as luzes já acenderam (0 a 1). */
  aplicar: (p: number, seg: number, alvo: AlvoDoEfeito, olho: THREE.Vector3) => number;
  esconder: () => void;
  objetos: THREE.Object3D[];
  descartar: () => void;
}

const suave = (v: number) => {
  const x = Math.max(0, Math.min(1, v));
  return x * x * (3 - 2 * x);
};

function criarObra(modelo: ModeloDoTema | undefined, medidas: MedidasDoModelo, brilho: number, semente: number): Obra {
  const grupo = new THREE.Group();
  const corpo = new THREE.Group();
  corpo.scale.setScalar(modelo?.escala ?? 1);
  const lixo: Array<{ dispose: () => void }> = [];
  const emissivos: THREE.MeshStandardMaterial[] = [];
  const pecas: Array<{ malha: THREE.Mesh; pos: THREE.Vector3; ordem: number; giro: number }> = [];
  const doModelo: PecaDoModelo[] = modelo?.pecas ?? [];
  // De baixo para cima: o que está no chão nasce primeiro.
  const ordem = doModelo.map((p, i) => ({ i, y: p.pos[1] })).sort((a, b) => a.y - b.y || a.i - b.i);
  const posto = new Map(ordem.map((o, k) => [o.i, ordem.length <= 1 ? 0 : k / (ordem.length - 1)]));
  doModelo.forEach((peca, i) => {
    const g = pecaPintada(peca, i, false);
    const m = materialDaPeca(peca.emissivo, peca.opacidade, 0);
    if (peca.emissivo) emissivos.push(m);
    const malha = new THREE.Mesh(g, m);
    const rot = peca.rot ?? [0, 0, 0];
    malha.rotation.set(rot[0] * GRAU, rot[1] * GRAU, rot[2] * GRAU, "ZYX");
    malha.position.set(...peca.pos);
    malha.castShadow = peca.opacidade === undefined || peca.opacidade >= 1;
    malha.receiveShadow = true;
    corpo.add(malha);
    lixo.push(g, m);
    pecas.push({ malha, pos: new THREE.Vector3(...peca.pos), ordem: posto.get(i) ?? 0, giro: malha.rotation.y });
  });
  grupo.add(corpo);

  // O andaime: quatro estacas e as travessas, de madeira.
  const andaime = new THREE.Group();
  const madeira = new THREE.MeshStandardMaterial({ color: "#b98d55", flatShading: true, roughness: 0.95 });
  const madeiraEscura = new THREE.MeshStandardMaterial({ color: "#8a6539", flatShading: true, roughness: 0.95 });
  lixo.push(madeira, madeiraEscura);
  const folga = 0.28;
  const x0 = medidas.min[0] - folga;
  const x1 = medidas.max[0] + folga;
  const z0 = medidas.min[2] - folga;
  const z1 = medidas.max[2] + folga;
  const alto = Math.max(1.2, medidas.max[1] * 0.92);
  const trave = (w: number, h: number, d: number, x: number, y: number, z: number, m: THREE.Material) => {
    const g = new THREE.BoxGeometry(w, h, d);
    lixo.push(g);
    const malha = new THREE.Mesh(g, m);
    malha.position.set(x, y, z);
    malha.castShadow = true;
    andaime.add(malha);
  };
  for (const [x, z] of [
    [x0, z0],
    [x1, z0],
    [x0, z1],
    [x1, z1],
  ] as const) {
    trave(0.11, alto, 0.11, x, alto / 2, z, madeiraEscura);
  }
  const andares = Math.max(1, Math.min(4, Math.round(alto / 1.25)));
  for (let n = 1; n <= andares; n += 1) {
    const y = (n / (andares + 0.25)) * alto;
    trave(x1 - x0 + 0.2, 0.07, 0.07, (x0 + x1) / 2, y, z0, madeira);
    trave(x1 - x0 + 0.2, 0.07, 0.07, (x0 + x1) / 2, y, z1, madeira);
    trave(0.07, 0.07, z1 - z0 + 0.2, x0, y, (z0 + z1) / 2, madeira);
    trave(0.07, 0.07, z1 - z0 + 0.2, x1, y, (z0 + z1) / 2, madeira);
  }
  grupo.add(andaime);

  const po = criarEfeito("poeira", undefined, semente * 3.1 + 1);
  const festa = criarEfeito("estrelas", undefined, semente * 5.3 + 2);
  const lampejo = criarEfeito("brilho", undefined, semente * 7.7 + 3);
  grupo.visible = false;
  return {
    grupo,
    objetos: [po.objeto, festa.objeto, lampejo.objeto],
    aplicar(p, seg, alvo, olho) {
      grupo.visible = true;
      // Andaime: sobe primeiro, desce no fim.
      const sobe = mola(p / 0.16);
      const desce = 1 - suave((p - 0.78) / 0.12);
      andaime.visible = desce > 0.001;
      andaime.scale.set(1, Math.max(0.001, sobe * desce), 1);
      // Peças: de baixo para cima, cada uma cai no lugar, quica de leve e assenta girando um nada.
      const JANELA = 0.22;
      for (const peca of pecas) {
        const comeca = 0.12 + peca.ordem * 0.5;
        const u = (p - comeca) / JANELA;
        if (u <= 0) {
          peca.malha.visible = false;
          continue;
        }
        peca.malha.visible = true;
        const cresce = Math.max(0.001, mola(u));
        // Achata ao pousar e volta (o quique).
        const pouso = Math.sin(Math.PI * Math.max(0, Math.min(1, (u - 0.45) / 0.4))) * 0.12;
        peca.malha.scale.set(cresce * (1 + pouso * 0.5), cresce * (1 - pouso), cresce * (1 + pouso * 0.5));
        const queda = (1 - Math.min(1, u / 0.5)) ** 2;
        peca.malha.position.set(peca.pos.x, peca.pos.y + queda * 1.3, peca.pos.z);
        peca.malha.rotation.y = peca.giro + (1 - suave(u)) * 0.5;
      }
      // O respiro final: estica, assenta, e as luzes acendem.
      const pulo = Math.sin(Math.PI * Math.max(0, Math.min(1, (p - 0.84) / 0.16)));
      const e = modelo?.escala ?? 1;
      corpo.scale.set(e * (1 - 0.035 * pulo), e * (1 + 0.09 * pulo), e * (1 - 0.035 * pulo));
      const aceso = suave((p - 0.86) / 0.1);
      for (const m of emissivos) m.emissiveIntensity = aceso * brilho;
      if (p > 0.03 && p < 0.86) po.atualizar((p - 0.03) * seg, 0.83 * seg, alvo, olho);
      else po.esconder();
      if (p > 0.82) {
        festa.atualizar((p - 0.82) * seg, Math.max(1.2, 0.3 * seg), alvo, olho);
        lampejo.atualizar((p - 0.82) * seg, Math.max(0.8, 0.18 * seg), alvo, olho);
      } else {
        festa.esconder();
        lampejo.esconder();
      }
      return aceso;
    },
    esconder() {
      grupo.visible = false;
      po.esconder();
      festa.esconder();
      lampejo.esconder();
    },
    descartar() {
      lixo.forEach((x) => x.dispose());
      po.descartar();
      festa.descartar();
      lampejo.descartar();
    },
  };
}

/* ─── Itens da cena ───────────────────────────────────────────────────────── */

interface Item3D {
  id: string;
  tipo: "construcao" | "morador" | "elenco";
  nome: string;
  raiz: THREE.Group;
  /** O que aparece quando está pronto (modelo fundido ou totem). */
  corpo: THREE.Object3D;
  modelo?: Modelo3D | undefined;
  totem?: Totem | undefined;
  /** As luzes dele: halos (com a direção para onde cada um olha) e o lampião, se coube. */
  halos: Array<{
    sprite: THREE.Sprite;
    /** Onde a peça acesa fica (no espaço de quem a carrega). */
    base: THREE.Vector3;
    /** Para onde ela olha (ausente: brilha para todos os lados). */
    para: THREE.Vector3 | undefined;
    cheio: number;
    forca: number;
  }>;
  lampiao?: { luz: THREE.PointLight; forca: number } | undefined;
  /** Sombra de contato (moradores): um disco escuro no chão, que encolhe quando ele sobe. */
  sombra?: THREE.Mesh | undefined;
  altura: number;
  raio: number;
  base: EstadoDoAtor;
  morador?: MoradorNoPalco | undefined;
  definicao?: ModeloDoTema | undefined;
  medidas?: MedidasDoModelo | undefined;
  obra?: Obra | undefined;
}

interface Mundo3D {
  cena: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  ambiente: Ambiente;
  itens: Map<string, Item3D>;
  /** Todas as artes 2D dos totens já carregaram. */
  pronto: Promise<void>;
  /** O que se mexe sozinho: nuvens, estrelas, peças com `anima`, halos e totens virados para a câmera. */
  ambientar: (ms: number) => void;
  novoItem: (
    id: string,
    tipo: Item3D["tipo"],
    nome: string,
    fonte: { modelo?: ModeloDoTema | undefined; arte?: string | undefined; largura: number; altura: number },
    base: EstadoDoAtor,
  ) => Item3D;
  descartar: () => void;
}

interface OpcoesDoMundo {
  periodo: Periodo;
  sombras: "alta" | "media" | "nenhuma";
  ilha: Ilha;
  /** As construções à vista (para os caminhos de pedra). */
  aVista?: (id: string) => boolean;
  /** Sem caminhos nem decoração: só o chão (cena `vazio`, estúdio). */
  limpo?: boolean;
  estudio?: boolean;
}

function criarMundo(dados: DadosDoPalco, renderer: THREE.WebGLRenderer, opcoes: OpcoesDoMundo): Mundo3D {
  const cena = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 16 / 9, 0.3, 1600);
  const lixo: Array<() => void> = [];
  const esperas: Promise<void>[] = [];

  // Caminhos e decoração: sempre do mesmo jeito para a mesma vila.
  const lotesAVista = dados.construcoes.filter((c) => opcoes.aVista?.(c.id)).map((c) => c.lote);
  const caminhos = opcoes.limpo ? [] : caminhosDaVila(lotesAVista, dados.praca, dados.forma);
  const enfeites = opcoes.limpo
    ? []
    : espalharDecoracao(
        dados.decoracao.map((d) => ({
          modelo: d.id,
          quantidade: d.quantidade,
          faixa: d.faixa,
          raio: medidasDoModelo(d.modelo).raio,
          altura: medidasDoModelo(d.modelo).max[1],
        })),
        {
          ilha: opcoes.ilha,
          praca: dados.praca,
          forma: dados.forma,
          lotes: dados.construcoes.map((c) => c.lote),
          caminhos,
        },
      );
  const raioDoEnfeite = new Map(dados.decoracao.map((d) => [d.id, medidasDoModelo(d.modelo).raio]));
  const ambiente = criarAmbiente(cena, dados, {
    periodo: opcoes.periodo,
    sombras: opcoes.sombras,
    ilha: opcoes.ilha,
    caminhos,
    ocupados: enfeites.map((e) => ({ x: e.x, z: e.z, raio: raioDoEnfeite.get(e.modelo) ?? 0.5 })),
    comDecoracao: dados.decoracao.length > 0,
    ...(opcoes.estudio ? { estudio: true } : {}),
  });
  const clima = ambiente.clima;
  renderer.toneMappingExposure = clima.exposicao;
  const itens = new Map<string, Item3D>();

  // Halo: uma textura só, um material por cor.
  const borrao = texturaDoHalo();
  lixo.push(() => borrao.dispose());
  const materiaisDoHalo = new Map<string, THREE.SpriteMaterial>();
  const haloDe = (cor: THREE.Color) => {
    const chave = cor.getHexString();
    let m = materiaisDoHalo.get(chave);
    if (!m) {
      m = new THREE.SpriteMaterial({
        map: borrao,
        color: cor,
        blending: THREE.AdditiveBlending,
        transparent: true,
        depthWrite: false,
        fog: false,
        toneMapped: false,
      });
      materiaisDoHalo.set(chave, m);
      const feito = m;
      lixo.push(() => feito.dispose());
    }
    return m;
  };
  const novoHalo = (luz: LuzDoModelo) => {
    // Cada halo tem o próprio material (a opacidade muda com o ângulo), clonado do da cor.
    const m = haloDe(luz.cor).clone();
    lixo.push(() => m.dispose());
    const sprite = new THREE.Sprite(m);
    sprite.scale.setScalar(tamanhoDoHalo(luz));
    sprite.renderOrder = 5;
    return sprite;
  };
  let lampioes = 0;

  // Decoração do tema: uma malha instanciada por material de cada modelo (dezenas de árvores, três chamadas).
  interface EnfeiteNaCena {
    malhas: THREE.InstancedMesh[];
    indice: number;
    pos: THREE.Vector3;
    giro: THREE.Quaternion;
    escala: number;
    raio: number;
    /** O tamanho de agora (0 a 1): encolhe quando a câmera chega perto demais. */
    quanto: number;
  }
  const enfeitesNaCena: EnfeiteNaCena[] = [];
  const _matriz = new THREE.Matrix4();
  const _escala = new THREE.Vector3();
  const porEnfeite = (e: EnfeiteNaCena, quanto: number) => {
    if (Math.abs(quanto - e.quanto) < 0.004) return;
    e.quanto = quanto;
    _matriz.compose(e.pos, e.giro, _escala.setScalar(Math.max(0.0001, e.escala * quanto)));
    for (const malha of e.malhas) {
      malha.setMatrixAt(e.indice, _matriz);
      malha.instanceMatrix.needsUpdate = true;
    }
  };
  let halosDeEnfeite = 0;
  for (const d of dados.decoracao) {
    const lugares = enfeites.filter((e) => e.modelo === d.id);
    if (lugares.length === 0) continue;
    const modelo = construirModelo(d.modelo, clima.brilho, true);
    lixo.push(modelo.descartar);
    const escala = d.modelo.escala ?? 1;
    const eixoY = new THREE.Vector3(0, 1, 0);
    const malhas: THREE.InstancedMesh[] = [];
    for (const filho of modelo.grupo.children) {
      const malha = filho as THREE.Mesh;
      const muitas = new THREE.InstancedMesh(malha.geometry, malha.material, lugares.length);
      muitas.castShadow = malha.castShadow && opcoes.sombras !== "nenhuma";
      muitas.receiveShadow = true;
      cena.add(muitas);
      malhas.push(muitas);
      lixo.push(() => muitas.dispose());
    }
    lugares.forEach((e, indice) => {
      const enfeite = {
        malhas,
        indice,
        pos: new THREE.Vector3(e.x, 0, e.z),
        giro: new THREE.Quaternion().setFromAxisAngle(eixoY, e.giro),
        escala: escala * e.escala,
        raio: medidasDoModelo(d.modelo).raio,
        quanto: -1,
      };
      enfeitesNaCena.push(enfeite);
      porEnfeite(enfeite, 1);
    });
    // Enfeite que brilha (um poste, um lampião) ganha halo; os primeiros, até o limite.
    const luz = modelo.luzes[0];
    if (luz && clima.halo > 0) {
      for (const e of lugares) {
        if (halosDeEnfeite >= 16) break;
        halosDeEnfeite += 1;
        const sprite = novoHalo(luz);
        sprite.material.opacity = clima.halo;
        const p = luz.pos.clone().multiplyScalar(e.escala).applyAxisAngle(eixoY, e.giro);
        sprite.position.set(e.x + p.x, p.y, e.z + p.z);
        cena.add(sprite);
      }
    }
  }

  // Sombra de contato dos moradores: uma geometria só.
  const gSombra = new THREE.CircleGeometry(1, 14);
  gSombra.rotateX(-Math.PI / 2);
  lixo.push(() => gSombra.dispose());

  const novoItem: Mundo3D["novoItem"] = (id, tipo, nome, fonte, base) => {
    const raiz = new THREE.Group();
    raiz.userData.id = id;
    const item: Item3D = { id, tipo, nome, raiz, corpo: raiz, halos: [], altura: fonte.altura, raio: 0.6, base };
    if (fonte.modelo) {
      const modelo = construirModelo(fonte.modelo, clima.brilho);
      lixo.push(modelo.descartar);
      item.modelo = modelo;
      item.definicao = fonte.modelo;
      item.medidas = modelo.medidas;
      item.corpo = modelo.grupo;
      item.altura = Math.max(0.2, modelo.medidas.max[1]);
      item.raio = Math.max(0.3, modelo.medidas.raio);
      // Peça que brilha: um halo em volta e, de tarde e de noite, a luz quente de um lampião (até o limite).
      if (clima.halo > 0) {
        for (const luz of modelo.luzes.slice(0, 4)) {
          const sprite = novoHalo(luz);
          const fora = new THREE.Vector3(luz.pos.x, 0, luz.pos.z);
          const noEixo = fora.length() < 0.3;
          sprite.position.copy(luz.pos).addScaledVector(noEixo ? fora : fora.normalize(), noEixo ? 0 : 0.12);
          raiz.add(sprite);
          item.halos.push({
            sprite,
            base: sprite.position.clone(),
            para: noEixo ? undefined : fora.clone().normalize(),
            cheio: clima.halo,
            forca: clima.halo,
          });
        }
      }
      // Só peça de bom tamanho (janela, lampião) vira luz de lampião; brilho miúdo fica só com o halo dele.
      const principal = modelo.luzes[0];
      if (principal && principal.tamanho >= 0.25 && clima.lampiao > 0 && tipo !== "morador" && lampioes < LAMPIOES) {
        lampioes += 1;
        const quente = principal.cor.clone().lerp(new THREE.Color("#ffb060"), 0.4);
        const luz = new THREE.PointLight(quente, clima.lampiao, 13, 1.9);
        const fora = new THREE.Vector3(principal.pos.x, 0, principal.pos.z);
        if (fora.length() < 0.3) fora.set(0, 0, 1);
        luz.position.copy(principal.pos).addScaledVector(fora.normalize(), 0.9);
        luz.position.y = Math.max(0.9, luz.position.y);
        raiz.add(luz);
        item.lampiao = { luz, forca: clima.lampiao };
        lixo.push(() => luz.dispose());
      }
    } else {
      const totem = criarTotem(fonte.arte, fonte.largura, fonte.altura, tipo !== "morador", clima.totem);
      lixo.push(totem.descartar);
      esperas.push(totem.pronto);
      item.totem = totem;
      item.corpo = totem.grupo;
      item.altura = fonte.altura + (tipo !== "morador" ? 0.16 : 0);
      item.raio = Math.max(0.4, fonte.largura / 2);
    }
    if (tipo === "morador") {
      const m = new THREE.MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.24, depthWrite: false });
      const sombra = new THREE.Mesh(gSombra, m);
      sombra.renderOrder = 1;
      cena.add(sombra);
      item.sombra = sombra;
      lixo.push(() => m.dispose());
    }
    raiz.add(item.corpo);
    cena.add(raiz);
    itens.set(id, item);
    return item;
  };

  const _mundo = new THREE.Vector3();
  const _giro = new THREE.Quaternion();
  const _euler = new THREE.Euler();
  const _olhar = new THREE.Vector3();
  const _para = new THREE.Vector3();
  const _halo = new THREE.Vector3();
  return {
    cena,
    camera,
    ambiente,
    itens,
    get pronto() {
      return Promise.all(esperas).then(() => undefined);
    },
    novoItem,
    ambientar(ms) {
      ambiente.atualizar(ms);
      // Enfeite colado na lente sai da frente: encolhe quando a câmera chega perto e volta quando ela passa.
      for (const e of enfeitesNaCena) {
        const longe = Math.hypot(camera.position.x - e.pos.x, camera.position.z - e.pos.z) - e.raio;
        const u = Math.max(0, Math.min(1, (longe - 1.1) / 1.9));
        porEnfeite(e, u * u * (3 - 2 * u));
      }
      for (const item of itens.values()) {
        if (item.sombra) {
          // A sombra fica no chão, debaixo dele; quanto mais alto, menor e mais fraca.
          const alto = Math.max(0, item.raiz.position.y);
          const tamanho = Math.max(0.18, item.raio * 0.85) * item.raiz.scale.x * Math.max(0.45, 1 - alto * 0.13);
          item.sombra.visible = item.raiz.visible;
          item.sombra.position.set(item.raiz.position.x, 0.045, item.raiz.position.z);
          item.sombra.scale.set(tamanho, 1, tamanho);
          (item.sombra.material as THREE.MeshBasicMaterial).opacity = 0.26 * Math.max(0.25, 1 - alto * 0.2);
        }
        if (!item.raiz.visible) continue;
        if (item.modelo && item.modelo.animadas.length > 0) animarPecas(item.modelo.animadas, ms);
        if (item.halos.length > 0 || item.totem) {
          item.raiz.getWorldPosition(_mundo);
          item.raiz.getWorldQuaternion(_giro);
        }
        if (item.halos.length > 0) {
          _olhar.copy(camera.position).sub(_mundo).setY(0).normalize();
          for (const h of item.halos) {
            // O halo de uma janela some quando ela está de costas para a câmera.
            const deFrente = h.para ? _para.copy(h.para).applyQuaternion(_giro).dot(_olhar) : 1;
            h.sprite.material.opacity = h.forca * Math.max(0, Math.min(1, deFrente * 2.2 + 0.25));
            // Ele fica um passo à frente da peça, no rumo da câmera: a parede dela não o corta, e o que
            // estiver na frente (outra casa, um telhado) o esconde como esconde qualquer coisa.
            _halo.copy(h.base);
            item.raiz.localToWorld(_halo);
            _halo.addScaledVector(_para.copy(camera.position).sub(_halo).normalize(), h.sprite.scale.x * 0.5);
            h.sprite.position.copy(item.raiz.worldToLocal(_halo));
          }
        }
        if (item.totem) {
          // O plano olha para a câmera, girando só em y (fica de pé).
          _euler.setFromQuaternion(_giro, "YXZ");
          item.totem.plano.rotation.y =
            Math.atan2(camera.position.x - _mundo.x, camera.position.z - _mundo.z) - _euler.y;
        }
      }
    },
    descartar() {
      lixo.forEach((f) => f());
      for (const item of itens.values()) item.obra?.descartar();
      ambiente.descartar();
    },
  };
}

/** Acende ou apaga as luzes de alguém (0 a 1): halos e lampião. O emissivo é por conta de quem chama. */
function acender(item: Item3D, quanto: number) {
  for (const h of item.halos) h.forca = h.cheio * quanto;
  if (item.lampiao) item.lampiao.luz.intensity = item.lampiao.forca * quanto;
}

function aplicarEstado(item: Item3D, estado: EstadoDoAtor, estica = 1) {
  item.raiz.visible = estado.visivel && estado.escala > 0.0005;
  item.raiz.position.set(estado.pos[0], estado.pos[1], estado.pos[2]);
  item.raiz.rotation.set(estado.rot[0] * GRAU, estado.rot[1] * GRAU, estado.rot[2] * GRAU, "ZYX");
  item.raiz.scale.setScalar(Math.max(0.0005, estado.escala));
  if (item.tipo === "morador") {
    // Estica e achata conservando o volume: mais alto, mais fino.
    const e = item.definicao?.escala ?? 1;
    const lado = 1 / Math.sqrt(Math.max(0.5, estica));
    item.corpo.scale.set(e * lado, e * estica, e * lado);
  }
}

const baseDaConstrucao = (c: DadosDoPalco["construcoes"][number]): EstadoDoAtor => ({
  pos: [c.lote.x, 0, c.lote.z],
  rot: [0, c.lote.giro / GRAU, 0],
  escala: 1,
  visivel: true,
});

function alvoDoItem(item: Item3D): AlvoDoEfeito {
  return {
    pos: item.raiz.position.clone(),
    altura: item.altura * item.raiz.scale.y,
    raio: item.raio * item.raiz.scale.x,
  };
}

/** A vista geral: a ilha inteira no quadro, de três quartos. */
function geralDaIlha(ilha: Ilha, itens: Iterable<Item3D>): Pose {
  let altura = 1.5;
  for (const item of itens) if (item.tipo !== "morador") altura = Math.max(altura, item.altura);
  const pose = poseGeral(ilha.raio - 1.2, altura);
  return {
    pos: [pose.pos[0] + ilha.x, pose.pos[1], pose.pos[2] + ilha.z],
    olha: [pose.olha[0] + ilha.x, pose.olha[1], pose.olha[2] + ilha.z],
  };
}

/* ─── Filme (cutscene) ────────────────────────────────────────────────────── */

export interface OpcoesDoPalco {
  largura: number;
  altura: number;
  pixelRatio?: number;
  periodo: Periodo;
  sombras?: "alta" | "media" | "nenhuma";
  guardarDesenho?: boolean;
  aoPerder?: () => void;
}

export interface Filme {
  /** Monta e desenha o quadro da fração t (0 a 1). */
  desenhar: (t: number) => void;
  redimensionar: (largura: number, altura: number) => void;
  /** As artes 2D dos totens (se houver) já carregaram. */
  pronto: Promise<void>;
  descartar: () => void;
}

export function criarFilme(
  canvas: HTMLCanvasElement,
  dados: DadosDoPalco,
  modelos: Readonly<Record<string, ModeloDoTema>>,
  cena: CenaDoCinema,
  opcoes: OpcoesDoPalco,
): Filme {
  const sombras = opcoes.sombras ?? "alta";
  const tela = criarRenderer(canvas, { ...opcoes, sombras });
  const vazio = cena.cenario === "vazio";
  const dur = cena.duracaoMs;
  const ritmo = ritmoDaTrilha(cena.trilha);
  const acoesDe = new Map<string, CenaDoCinema["acoes"]>();
  for (const acao of cena.acoes) acoesDe.set(acao.quem, [...(acoesDe.get(acao.quem) ?? []), acao]);
  const entra = (id: string) => (acoesDe.get(id) ?? []).some((a) => ["surgir", "cair", "construir"].includes(a.tipo));
  // A vila: o que ela já construiu; quem tem ação de entrada aparece pela ação.
  const emCena = new Set(
    dados.construcoes.filter((c) => (vazio ? acoesDe.has(c.id) : c.feita || entra(c.id))).map((c) => c.id),
  );
  const ilha = ilhaDaVila(
    dados.construcoes.filter((c) => emCena.has(c.id)).map((c) => c.lote),
    dados.praca,
  );
  const mundo = criarMundo(dados, tela.renderer, {
    periodo: opcoes.periodo,
    sombras,
    ilha,
    aVista: (id) => emCena.has(id),
    limpo: vazio,
  });
  ajustarLente(mundo.camera, opcoes.largura, opcoes.altura);
  for (const c of dados.construcoes) {
    if (emCena.has(c.id)) mundo.novoItem(c.id, "construcao", c.nome, c, baseDaConstrucao(c));
  }
  // Dublê: se o elenco da cena traz o mesmo modelo de um morador, é ele mesmo em cena. O morador que
  // passeia sai (não ficam dois iguais), a não ser que a cena também dê uma ação a ele.
  const noElenco = new Set(cena.elenco.map((e) => e.modelo));
  for (const m of dados.moradores) {
    if (vazio && !acoesDe.has(m.id)) continue;
    if (m.modeloId && noElenco.has(m.modeloId) && !acoesDe.has(m.id)) continue;
    const casa = descansoDoMorador(m.indice, dados.praca);
    const item = mundo.novoItem(m.id, "morador", m.nome, m, {
      pos: [casa.x, 0, casa.z],
      rot: [0, Math.atan2(-casa.x, -casa.z) / GRAU, 0],
      escala: 1,
      visivel: true,
    });
    item.morador = m;
  }
  for (const e of cena.elenco) {
    if (mundo.itens.has(e.id)) continue;
    const modelo = modelos[e.modelo];
    const item = mundo.novoItem(
      e.id,
      "elenco",
      e.id,
      { modelo, largura: 1, altura: 1 },
      { pos: [...e.pos], rot: e.rot ? [...e.rot] : [0, 0, 0], escala: e.escala ?? 1, visivel: e.visivel },
    );
    if (!modelo) item.raiz.visible = false;
  }

  // Obras: quem tem "construir" ganha a versão peça por peça.
  const janelaDaObra = new Map<string, number>();
  let semente = 1;
  for (const acao of cena.acoes) {
    const item = mundo.itens.get(acao.quem);
    if (acao.tipo !== "construir" || !item || item.obra) continue;
    janelaDaObra.set(item.id, Math.max(0.5, ((acao.ate - acao.de) * dur) / 1000));
    // Totem não tem peças: nasce crescendo, com o andaime, a poeira e o brilho.
    const medidas: MedidasDoModelo = item.medidas ?? {
      min: [-item.raio, 0, -item.raio],
      max: [item.raio, item.altura, item.raio],
      largura: item.raio * 2,
      altura: item.altura,
      profundidade: item.raio * 2,
      raio: item.raio,
    };
    item.obra = criarObra(item.definicao, medidas, mundo.ambiente.clima.brilho, (semente += 1));
    item.raiz.add(item.obra.grupo);
    for (const o of item.obra.objetos) mundo.cena.add(o);
  }

  /** O estado de alguém na fração t (ações, ou o passeio de morador) e o quanto ele estica. */
  const estadoEm = (item: Item3D, t: number): EstadoDoAtor & { estica?: number } => {
    const acoes = acoesDe.get(item.id);
    if (acoes) return atorEm(item.base, acoes, t, dur);
    if (item.morador) {
      const passo = passoDoMorador(item.morador, dados.praca, t * dur);
      return {
        pos: [passo.x, passo.y, passo.z],
        rot: [0, passo.giro / GRAU, 0],
        escala: 1,
        visivel: true,
        estica: passo.estica,
      };
    }
    return item.base;
  };

  // A câmera: cada quadro-chave resolvido no instante dele.
  const geral = geralDaIlha(ilha, mundo.itens.values());
  const quadros = cena.camera.map((q) => {
    const alvos = (id: string): AlvoDaCamera | undefined => {
      const item = mundo.itens.get(id);
      if (!item) return undefined;
      const estado = estadoEm(item, q.t);
      // Quem ainda vai nascer neste filme pode ser alvo desde já (a câmera espera por ele).
      if (!estado.visivel && !entra(id)) return undefined;
      return {
        pos: [estado.pos[0], item.tipo === "elenco" ? estado.pos[1] : 0, estado.pos[2]],
        altura: item.altura * Math.max(0.3, item.base.escala),
        // Morador anda e vira: para ele o ângulo conta a partir de +z (o lado da câmera geral).
        giro: item.tipo === "morador" ? 0 : estado.rot[1],
      };
    };
    return { t: q.t, pose: resolverQuadro(q, alvos, geral) };
  });

  const efeitos: Efeito3D[] = cena.efeitos.map((e, i) => {
    const efeito = criarEfeito(e.tipo, e.cor, i * 11 + 5, dados.festa);
    mundo.cena.add(efeito.objeto);
    return efeito;
  });
  const centro: AlvoDoEfeito = { pos: new THREE.Vector3(0, 0, 0), altura: 0, raio: Math.min(3, dados.praca) };
  // Fogos sem lugar marcado sobem acima do telhado mais alto, no meio da vila.
  let teto = 0;
  for (const item of mundo.itens.values()) if (item.tipo === "construcao") teto = Math.max(teto, item.altura);
  const ceuDaVila: AlvoDoEfeito = {
    pos: new THREE.Vector3(ilha.x * 0.5, 0, ilha.z * 0.5),
    altura: teto,
    raio: ilha.raio * 0.5,
  };
  const alvoDoEfeito = (em: CenaDoCinema["efeitos"][number]["em"], tipo: string): AlvoDoEfeito => {
    if (em === undefined) return tipo === "fogos" ? ceuDaVila : centro;
    if (typeof em !== "string") return { pos: new THREE.Vector3(em[0], em[1], em[2]), altura: 0, raio: 0.6 };
    const item = mundo.itens.get(em);
    return item ? alvoDoItem(item) : centro;
  };

  const olha = new THREE.Vector3();
  const lado = new THREE.Vector3();
  const cima = new THREE.Vector3(0, 1, 0);
  const desenhar = (fracao: number) => {
    if (tela.solto()) return;
    const t = Math.max(0, Math.min(1, fracao));
    const ms = t * dur;
    const pose: Pose = cameraEm(quadros, t);
    mundo.camera.position.set(pose.pos[0], Math.max(0.4, pose.pos[1]), pose.pos[2]);
    olha.set(pose.olha[0], pose.olha[1], pose.olha[2]);
    // A mão: a mira passeia um nada em volta do alvo (proporcional à distância: o balanço é de ângulo).
    const mao = balancoDaMao(ms * ritmo.mao, cena.mao * ritmo.mao);
    const distancia = mundo.camera.position.distanceTo(olha);
    lado.subVectors(olha, mundo.camera.position).cross(cima).normalize();
    olha.addScaledVector(lado, mao.x * distancia).addScaledVector(cima, mao.y * distancia);
    mundo.camera.lookAt(olha);
    for (const item of mundo.itens.values()) {
      if (item.tipo === "elenco" && !item.modelo) continue;
      const estado = estadoEm(item, t);
      aplicarEstado(item, estado, estado.estica ?? 1);
      if (!item.obra) continue;
      if (estado.obra !== undefined && estado.visivel) {
        item.corpo.visible = false;
        const alvo: AlvoDoEfeito = { pos: item.raiz.position, altura: item.altura, raio: item.raio };
        const aceso = item.obra.aplicar(estado.obra, janelaDaObra.get(item.id) ?? 3, alvo, mundo.camera.position);
        acender(item, aceso);
        if (!item.definicao) {
          // Totem: aparece crescendo no meio da obra.
          item.corpo.visible = estado.obra > 0.3;
          item.corpo.scale.setScalar(Math.max(0.001, mola((estado.obra - 0.3) / 0.45)));
        }
      } else {
        item.obra.esconder();
        item.corpo.visible = true;
        item.corpo.scale.setScalar(item.definicao ? (item.definicao.escala ?? 1) : 1);
        acender(item, 1);
      }
    }
    const noAr = new Map(efeitosEm(cena.efeitos, t).map((e) => [e.indice, e.progresso]));
    efeitos.forEach((efeito, i) => {
      const doTema = cena.efeitos[i];
      const p = noAr.get(i);
      if (!doTema || p === undefined) return efeito.esconder();
      // A trilha muda a pressa das partículas: o mesmo efeito, mais corrido ou mais manso.
      const total = Math.max(0.3, ((doTema.ate - doTema.de) * dur) / 1000) * ritmo.particulas;
      efeito.atualizar(p * total, total, alvoDoEfeito(doTema.em, doTema.tipo), mundo.camera.position);
    });
    mundo.ambientar(ms);
    tela.renderer.render(mundo.cena, mundo.camera);
  };

  return {
    desenhar,
    pronto: mundo.pronto,
    redimensionar(largura, altura) {
      if (tela.solto()) return;
      tela.renderer.setSize(largura, altura, false);
      ajustarLente(mundo.camera, largura, altura);
    },
    descartar() {
      efeitos.forEach((e) => e.descartar());
      mundo.descartar();
      tela.soltar();
    },
  };
}

/* ─── Diorama (a janela grande do mundo) ──────────────────────────────────── */

export interface Diorama {
  /** Desenha o quadro do relógio `ms` (nuvens, moradores, órbita suave). */
  quadro: (ms: number) => void;
  /** Gira (radianos) e inclina a câmera. */
  girar: (azimute: number, elevacao: number) => void;
  /** Multiplica a distância (menor que 1 aproxima). */
  aproximar: (fator: number) => void;
  /** Centraliza numa construção (ou volta para a vista geral com `undefined`). */
  focar: (id: string | undefined) => void;
  /** O id da construção sob o ponto (coordenadas de -1 a 1 no canvas). */
  apontar: (x: number, y: number) => string | undefined;
  redimensionar: (largura: number, altura: number) => void;
  pronto: Promise<void>;
  descartar: () => void;
}

export function criarDiorama(
  canvas: HTMLCanvasElement,
  dados: DadosDoPalco,
  opcoes: OpcoesDoPalco & { /** Sem órbita automática nem passeio (movimento reduzido). */ parado?: boolean },
): Diorama {
  const sombras = opcoes.sombras ?? "media";
  const tela = criarRenderer(canvas, { ...opcoes, sombras });
  const feitas = new Set(dados.construcoes.filter((c) => c.feita).map((c) => c.id));
  const ilha = ilhaDaVila(
    dados.construcoes.filter((c) => c.feita).map((c) => c.lote),
    dados.praca,
  );
  const mundo = criarMundo(dados, tela.renderer, {
    periodo: opcoes.periodo,
    sombras,
    ilha,
    aVista: (id) => feitas.has(id),
  });
  ajustarLente(mundo.camera, opcoes.largura, opcoes.altura);
  for (const c of dados.construcoes) {
    if (c.feita) mundo.novoItem(c.id, "construcao", c.nome, c, baseDaConstrucao(c));
  }
  for (const m of dados.moradores) {
    const item = mundo.novoItem(m.id, "morador", m.nome, m, {
      pos: [0, 0, 0],
      rot: [0, 0, 0],
      escala: 1,
      visivel: true,
    });
    item.morador = m;
  }
  for (const item of mundo.itens.values()) aplicarEstado(item, item.base);

  const geral = geralDaIlha(ilha, mundo.itens.values());
  const deGeral = () => {
    const dx = geral.pos[0] - geral.olha[0];
    const dy = geral.pos[1] - geral.olha[1];
    const dz = geral.pos[2] - geral.olha[2];
    const distancia = Math.hypot(dx, dy, dz);
    return {
      alvo: new THREE.Vector3(...geral.olha),
      azimute: Math.atan2(dx, dz),
      elevacao: Math.asin(dy / distancia),
      distancia,
    };
  };
  const quer = deGeral();
  const esta = deGeral();
  const LIMITES = { perto: 4, longe: Math.max(30, quer.distancia * 1.8), baixo: 6 * GRAU, alto: 72 * GRAU };
  let mexeu = -1e9;
  let antes: number | undefined;
  const raio3d = new THREE.Raycaster();
  const ponto = new THREE.Vector2();
  const estado: EstadoDoAtor = { pos: [0, 0, 0], rot: [0, 0, 0], escala: 1, visivel: true };

  return {
    pronto: mundo.pronto,
    quadro(ms) {
      if (tela.solto()) return;
      const passo = antes === undefined ? 0 : Math.min(0.1, Math.max(0, (ms - antes) / 1000));
      antes = ms;
      // Sem ninguém mexendo há um tempo, a vila gira devagar.
      if (!opcoes.parado && ms - mexeu > 6000) quer.azimute += passo * 0.045;
      const k = opcoes.parado ? 1 : 1 - Math.exp(-passo * 7);
      esta.azimute += (quer.azimute - esta.azimute) * k;
      esta.elevacao += (quer.elevacao - esta.elevacao) * k;
      esta.distancia += (quer.distancia - esta.distancia) * k;
      esta.alvo.lerp(quer.alvo, k);
      for (const item of mundo.itens.values()) {
        if (!item.morador) continue;
        const p = passoDoMorador(item.morador, dados.praca, opcoes.parado ? 0 : ms);
        estado.pos = [p.x, p.y, p.z];
        estado.rot = [0, p.giro / GRAU, 0];
        aplicarEstado(item, estado, opcoes.parado ? 1 : p.estica);
      }
      const chao = Math.cos(esta.elevacao) * esta.distancia;
      mundo.camera.position.set(
        esta.alvo.x + Math.sin(esta.azimute) * chao,
        esta.alvo.y + Math.sin(esta.elevacao) * esta.distancia,
        esta.alvo.z + Math.cos(esta.azimute) * chao,
      );
      mundo.camera.lookAt(esta.alvo);
      mundo.ambientar(opcoes.parado ? 0 : ms);
      tela.renderer.render(mundo.cena, mundo.camera);
    },
    girar(azimute, elevacao) {
      mexeu = antes ?? 0;
      quer.azimute += azimute;
      quer.elevacao = Math.max(LIMITES.baixo, Math.min(LIMITES.alto, quer.elevacao + elevacao));
    },
    aproximar(fator) {
      mexeu = antes ?? 0;
      quer.distancia = Math.max(LIMITES.perto, Math.min(LIMITES.longe, quer.distancia * fator));
    },
    focar(id) {
      mexeu = antes ?? 0;
      const item = id ? mundo.itens.get(id) : undefined;
      if (!item) {
        const g = deGeral();
        quer.alvo.copy(g.alvo);
        quer.distancia = g.distancia;
        quer.elevacao = g.elevacao;
        return;
      }
      quer.alvo.set(item.raiz.position.x, item.altura * 0.45, item.raiz.position.z);
      // Perto o bastante para a câmera ficar sobre a praça (mais longe, ela entraria na casa do outro lado).
      quer.distancia = Math.max(
        LIMITES.perto + 1,
        Math.min(
          item.raio * 2.6 + item.altura * 1.3,
          Math.hypot(item.raiz.position.x, item.raiz.position.z) + dados.praca * 0.25,
        ),
      );
      quer.elevacao = 24 * GRAU;
      // De frente para a construção (a frente dela olha para a praça), pelo caminho mais curto.
      const frente = item.raiz.rotation.y + 0.35;
      quer.azimute = frente + Math.round((esta.azimute - frente) / (Math.PI * 2)) * Math.PI * 2;
    },
    apontar(x, y) {
      if (tela.solto()) return undefined;
      raio3d.setFromCamera(ponto.set(x, y), mundo.camera);
      const alvos = [...mundo.itens.values()].filter((i) => i.tipo === "construcao").map((i) => i.raiz);
      for (const toque of raio3d.intersectObjects(alvos, true)) {
        let o: THREE.Object3D | null = toque.object;
        while (o && typeof o.userData.id !== "string") o = o.parent;
        if (o) return o.userData.id as string;
      }
      return undefined;
    },
    redimensionar(largura, altura) {
      if (tela.solto()) return;
      tela.renderer.setSize(largura, altura, false);
      ajustarLente(mundo.camera, largura, altura);
    },
    descartar() {
      mundo.descartar();
      tela.soltar();
    },
  };
}

/* ─── Estúdio (folha de contato da ferramenta de autor) ───────────────────── */

export interface Estudio {
  /**
   * Desenha um modelo sozinho, enquadrado, com a régua (1 unidade) e o boneco
   * de 1 de altura ao lado. `giro` (graus) roda a câmera em volta dele: 0 = a
   * vista de sempre (frente e lado direito), 90, 180 e 270 = as outras três.
   */
  fotografar: (modelo: ModeloDoTema, giro?: number) => void;
  descartar: () => void;
}

export function criarEstudio(canvas: HTMLCanvasElement, opcoes: { lado: number; periodo: Periodo }): Estudio {
  const tela = criarRenderer(canvas, {
    largura: opcoes.lado,
    altura: opcoes.lado,
    sombras: "alta",
    guardarDesenho: true,
  });
  const dados: DadosDoPalco = {
    cores: {},
    forma: "praca",
    raio: 60,
    praca: 0,
    construcoes: [],
    moradores: [],
    decoracao: [],
  };
  const mundo = criarMundo(dados, tela.renderer, {
    periodo: opcoes.periodo,
    sombras: "alta",
    estudio: true,
    limpo: true,
    ilha: { x: 0, z: 0, raio: 60 },
  });
  mundo.cena.fog = null;
  mundo.camera.aspect = 1;
  mundo.camera.fov = 30;
  mundo.camera.updateProjectionMatrix();
  // A régua: um quadriculado de 1 unidade.
  const grade = new THREE.GridHelper(24, 24, "#7d8798", "#aab2c0");
  grade.position.y = 0.012;
  (grade.material as THREE.Material).transparent = true;
  (grade.material as THREE.Material).opacity = 0.55;
  mundo.cena.add(grade);
  // O boneco de referência: 1 unidade de altura.
  const boneco = new THREE.Group();
  const laranja = new THREE.MeshStandardMaterial({ color: "#f2a65a", flatShading: true, roughness: 0.9 });
  const tronco = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.19, 0.68, 6), laranja);
  tronco.position.y = 0.34;
  const cabeca = new THREE.Mesh(new THREE.IcosahedronGeometry(0.17, 0), laranja);
  cabeca.position.y = 0.83;
  tronco.castShadow = true;
  cabeca.castShadow = true;
  boneco.add(tronco, cabeca);
  mundo.cena.add(boneco);
  let atual: Modelo3D | undefined;
  const halos: THREE.Sprite[] = [];
  const luzes: THREE.Vector3[] = [];
  const borrao = texturaDoHalo();
  return {
    fotografar(modelo, giro = 0) {
      if (atual) {
        mundo.cena.remove(atual.grupo);
        atual.descartar();
      }
      for (const h of halos.splice(0)) {
        mundo.cena.remove(h);
        h.material.dispose();
      }
      luzes.length = 0;
      atual = construirModelo(modelo, mundo.ambiente.clima.brilho);
      mundo.cena.add(atual.grupo);
      animarPecas(atual.animadas, 0);
      // Os mesmos halos da tela, para o autor ver as janelas acesas.
      for (const luz of atual.luzes.slice(0, 4)) {
        const sprite = new THREE.Sprite(
          new THREE.SpriteMaterial({
            map: borrao,
            color: luz.cor,
            blending: THREE.AdditiveBlending,
            transparent: true,
            depthWrite: false,
            toneMapped: false,
            opacity: mundo.ambiente.clima.halo,
          }),
        );
        sprite.scale.setScalar(tamanhoDoHalo(luz));
        sprite.position.copy(luz.pos);
        mundo.cena.add(sprite);
        halos.push(sprite);
        luzes.push(luz.pos);
      }
      const m = atual.medidas;
      boneco.position.set(m.max[0] + 0.55, 0, Math.min(m.max[2], 0.6));
      // Enquadra o modelo e o boneco juntos.
      const caixa = new THREE.Box3(
        new THREE.Vector3(m.min[0], 0, m.min[2]),
        new THREE.Vector3(Math.max(m.max[0], 0.2) + 0.9, Math.max(m.max[1], 1), Math.max(m.max[2], 0.3)),
      );
      const esfera = caixa.getBoundingSphere(new THREE.Sphere());
      const direcao = new THREE.Vector3(0.62, 0.42, 1)
        .normalize()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), giro * GRAU);
      const distancia = (esfera.radius / Math.sin((mundo.camera.fov * GRAU) / 2)) * 1.04;
      mundo.camera.position.copy(esfera.center).addScaledVector(direcao, distancia);
      mundo.camera.lookAt(esfera.center);
      // Como na tela: o halo fica um passo à frente da peça, no rumo da câmera (o que estiver na frente o esconde).
      halos.forEach((h, i) => {
        const base = luzes[i];
        if (!base) return;
        h.position.copy(base).addScaledVector(mundo.camera.position.clone().sub(base).normalize(), h.scale.x * 0.5);
      });
      mundo.ambientar(0);
      tela.renderer.render(mundo.cena, mundo.camera);
    },
    descartar() {
      atual?.descartar();
      for (const h of halos) h.material.dispose();
      borrao.dispose();
      laranja.dispose();
      tronco.geometry.dispose();
      cabeca.geometry.dispose();
      grade.geometry.dispose();
      (grade.material as THREE.Material).dispose();
      mundo.descartar();
      tela.soltar();
    },
  };
}

/** Um laço de animação que para sozinho com a aba oculta. Devolve o "parar". */
export function criarLaco(passo: (ms: number) => void): () => void {
  let id = 0;
  let vivo = true;
  const rodar = (agora: number) => {
    if (!vivo) return;
    passo(agora);
    id = requestAnimationFrame(rodar);
  };
  const aba = () => {
    cancelAnimationFrame(id);
    if (vivo && !document.hidden) id = requestAnimationFrame(rodar);
  };
  document.addEventListener("visibilitychange", aba);
  id = requestAnimationFrame(rodar);
  return () => {
    vivo = false;
    cancelAnimationFrame(id);
    document.removeEventListener("visibilitychange", aba);
  };
}
