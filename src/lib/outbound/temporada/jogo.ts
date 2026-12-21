import { gatilhoAtingido, type BaseDosGatilhos, type EstadoDosGatilhos, type GatilhoDeEstado } from "./gatilhos";
import {
  gatilhoDeVeredito,
  type CasoDoTema,
  type InteracaoDoTema,
  type MissaoDoTema,
  type Tema,
  type TrofeuDoTema,
} from "./tema";

/**
 * JOGO DA VILA (docs/TEMPORADAS.md): tudo o que existe na vila responde, um
 * caso de detetive com pistas e acusação, missões e troféus com platina. Aqui
 * só as regras, sem desenhar nada. O jogo é DERIVADO do trabalho (cartas
 * fechadas, reescritas, charadas, figurinhas) e das ações dela na vila; ele
 * NUNCA olha o veredito de uma carta, nem para liberar pista, nem para
 * cumprir missão, nem para dar troféu. O esquema recusa o tema que tentar. PURO.
 */

/* ─── Estado ──────────────────────────────────────────────────────────────── */

export type MarcaDoSuspeito = "suspeito" | "descartado" | "inocente";

export interface EstadoDaVila {
  /** Por alvo, os ids das interações que ela já viu até o fim. */
  vistas: Record<string, string[]>;
  /** Por modelo de enfeite, quais (pelo índice na vila) ela já clicou. */
  enfeites: Record<string, number[]>;
  carinhos: number;
  racoes: number;
}

export interface EstadoDoCaso {
  /** Quando abriu o caderno pela primeira vez. */
  aberto?: string;
  /** Pistas achadas, por id (quando). */
  pistas: Record<string, string>;
  marcas: Record<string, MarcaDoSuspeito>;
  /** Barbantes que ELA esticou no quadro: [pista, suspeito]. Só brinquedo. */
  fios: Array<[string, string]>;
  /** Suspeitos acusados por engano, na ordem. */
  acusacoes: string[];
  resolvido?: string;
}

export interface MissaoAceita {
  aceita: string;
  /** As contagens na hora de aceitar (o objetivo conta dali para a frente). */
  base: { cartas: number; reescritas: number; carinhos: number; racoes: number };
  /** Alvos visitados depois de aceitar (objetivo `visitar`). */
  visitou: string[];
  /** Enfeites clicados depois de aceitar (objetivo `enfeites`). */
  enfeites: number[];
  entregue?: string;
}

export interface EstadoDoJogo {
  vila: EstadoDaVila;
  caso: EstadoDoCaso;
  missoes: Record<string, MissaoAceita>;
  trofeus: Record<string, string>;
  platina?: string;
}

export const JOGO_VAZIO: EstadoDoJogo = Object.freeze({
  vila: Object.freeze({ vistas: {}, enfeites: {}, carinhos: 0, racoes: 0 }),
  caso: Object.freeze({ pistas: {}, marcas: {}, fios: [], acusacoes: [] }),
  missoes: {},
  trofeus: {},
}) as EstadoDoJogo;

const ID_RE = /^[a-z0-9-]{1,40}$/;
const ALVO_RE = /^(enfeite:)?[a-z0-9-]{1,40}$/;
const LISTA_MAX = 200;

const objeto = (v: unknown): Record<string, unknown> | undefined =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined;
const iso = (v: unknown): string | undefined =>
  typeof v === "string" && v.length <= 40 && Number.isFinite(Date.parse(v)) ? v : undefined;
const conta = (v: unknown, max = 9999): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, Math.floor(v))) : 0;
const ids = (v: unknown, re: RegExp = ID_RE, max = LISTA_MAX): string[] =>
  Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === "string" && re.test(x)))].slice(0, max) : [];
const indices = (v: unknown): number[] =>
  Array.isArray(v)
    ? [
        ...new Set(v.filter((x): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0 && x < 1000)),
      ].slice(0, LISTA_MAX)
    : [];

/** Lê o jogo com defesa: campo estranho cai, lista tem teto, nada quebra com tema trocado no meio. */
export function lerJogo(raw: unknown): EstadoDoJogo {
  const r = objeto(raw) ?? {};
  const vila = objeto(r.vila) ?? {};
  const vistas: Record<string, string[]> = {};
  for (const [alvo, lista] of Object.entries(objeto(vila.vistas) ?? {}).slice(0, LISTA_MAX)) {
    const vistasDoAlvo = ids(lista, ID_RE, 40);
    if (ALVO_RE.test(alvo) && vistasDoAlvo.length > 0) vistas[alvo] = vistasDoAlvo;
  }
  const enfeites: Record<string, number[]> = {};
  for (const [modelo, lista] of Object.entries(objeto(vila.enfeites) ?? {}).slice(0, 40)) {
    const clicados = indices(lista);
    if (ID_RE.test(modelo) && clicados.length > 0) enfeites[modelo] = clicados;
  }
  const caso = objeto(r.caso) ?? {};
  const pistas: Record<string, string> = {};
  for (const [id, em] of Object.entries(objeto(caso.pistas) ?? {}).slice(0, 40)) {
    const quando = iso(em);
    if (ID_RE.test(id) && quando) pistas[id] = quando;
  }
  const marcas: Record<string, MarcaDoSuspeito> = {};
  for (const [id, marca] of Object.entries(objeto(caso.marcas) ?? {}).slice(0, 12)) {
    if (ID_RE.test(id) && (marca === "suspeito" || marca === "descartado" || marca === "inocente")) marcas[id] = marca;
  }
  const fios: Array<[string, string]> = [];
  for (const fio of Array.isArray(caso.fios) ? caso.fios.slice(0, LISTA_MAX) : []) {
    if (!Array.isArray(fio) || fio.length !== 2) continue;
    const [pista, suspeito] = fio as unknown[];
    if (typeof pista !== "string" || typeof suspeito !== "string" || !ID_RE.test(pista) || !ID_RE.test(suspeito))
      continue;
    if (!fios.some((f) => f[0] === pista && f[1] === suspeito)) fios.push([pista, suspeito]);
  }
  const missoes: Record<string, MissaoAceita> = {};
  for (const [id, m] of Object.entries(objeto(r.missoes) ?? {}).slice(0, 40)) {
    const missao = objeto(m);
    const aceita = iso(missao?.aceita);
    if (!ID_RE.test(id) || !missao || !aceita) continue;
    const base = objeto(missao.base) ?? {};
    const entregue = iso(missao.entregue);
    missoes[id] = {
      aceita,
      base: {
        cartas: conta(base.cartas, 500),
        reescritas: conta(base.reescritas, 500),
        carinhos: conta(base.carinhos),
        racoes: conta(base.racoes),
      },
      visitou: ids(missao.visitou, ALVO_RE, 40),
      enfeites: indices(missao.enfeites),
      ...(entregue ? { entregue } : {}),
    };
  }
  const trofeus: Record<string, string> = {};
  for (const [id, em] of Object.entries(objeto(r.trofeus) ?? {}).slice(0, 60)) {
    const quando = iso(em);
    if (ID_RE.test(id) && quando) trofeus[id] = quando;
  }
  const aberto = iso(caso.aberto);
  const resolvido = iso(caso.resolvido);
  const platina = iso(r.platina);
  return {
    vila: { vistas, enfeites, carinhos: conta(vila.carinhos), racoes: conta(vila.racoes) },
    caso: {
      ...(aberto ? { aberto } : {}),
      pistas,
      marcas,
      fios,
      acusacoes: ids(caso.acusacoes, ID_RE, 12),
      ...(resolvido ? { resolvido } : {}),
    },
    missoes,
    trofeus,
    ...(platina ? { platina } : {}),
  };
}

/* ─── Quem joga: o estado da temporada visto pelo jogo ────────────────────── */

export interface EstadoParaOJogo extends EstadoDosGatilhos {
  casa?: string;
  /** Cartas avaliadas no último "Próxima". */
  avancadas: number;
  figurinhas: Readonly<Record<string, number>>;
  mundo: { feitas: readonly string[] };
  jogo: EstadoDoJogo;
}

/* ─── Duas abas: o que só cresce nunca é apagado por uma gravação mais velha ─ */

const maisCedo = (a: string | undefined, b: string | undefined): string | undefined =>
  a && b ? (a < b ? a : b) : (a ?? b);
const juntar = <T>(a: readonly T[], b: readonly T[], max = LISTA_MAX): T[] => [...new Set([...a, ...b])].slice(0, max);

/**
 * Une o jogo SALVO com o que está chegando (outra aba, uma gravação atrasada):
 * interações vistas, pistas, acusações, missões, troféus e platina só crescem,
 * então vale a união. O que é anotação dela e liga e desliga (marcas e
 * barbantes) é o de quem chega; o carimbo de inocente volta pelas acusações.
 */
export function unirJogo(salvo: EstadoDoJogo, novo: EstadoDoJogo): EstadoDoJogo {
  const vistas: Record<string, string[]> = { ...salvo.vila.vistas };
  for (const [alvo, lista] of Object.entries(novo.vila.vistas)) vistas[alvo] = juntar(vistas[alvo] ?? [], lista, 40);
  const enfeites: Record<string, number[]> = { ...salvo.vila.enfeites };
  for (const [m, lista] of Object.entries(novo.vila.enfeites)) enfeites[m] = juntar(enfeites[m] ?? [], lista);
  const pistas: Record<string, string> = { ...novo.caso.pistas };
  for (const [id, quando] of Object.entries(salvo.caso.pistas)) pistas[id] = maisCedo(pistas[id], quando) ?? quando;
  const acusacoes = juntar(salvo.caso.acusacoes, novo.caso.acusacoes, 12);
  const marcas: Record<string, MarcaDoSuspeito> = { ...novo.caso.marcas };
  for (const s of acusacoes) marcas[s] = "inocente";
  const aberto = maisCedo(salvo.caso.aberto, novo.caso.aberto);
  const resolvido = maisCedo(salvo.caso.resolvido, novo.caso.resolvido);
  const missoes: Record<string, MissaoAceita> = { ...salvo.missoes };
  for (const [id, m] of Object.entries(novo.missoes)) {
    const antes = missoes[id];
    if (!antes) {
      missoes[id] = m;
      continue;
    }
    // A mesma missão nas duas: vale o aceite mais antigo, tudo o que ela já fez e a entrega, se houve.
    const primeira = antes.aceita <= m.aceita ? antes : m;
    const entregue = maisCedo(antes.entregue, m.entregue);
    missoes[id] = {
      aceita: primeira.aceita,
      base: primeira.base,
      visitou: juntar(antes.visitou, m.visitou, 40),
      enfeites: juntar(antes.enfeites, m.enfeites),
      ...(entregue ? { entregue } : {}),
    };
  }
  const trofeus: Record<string, string> = { ...novo.trofeus };
  for (const [id, quando] of Object.entries(salvo.trofeus)) trofeus[id] = maisCedo(trofeus[id], quando) ?? quando;
  const platina = maisCedo(salvo.platina, novo.platina);
  return {
    vila: {
      vistas,
      enfeites,
      carinhos: Math.max(salvo.vila.carinhos, novo.vila.carinhos),
      racoes: Math.max(salvo.vila.racoes, novo.vila.racoes),
    },
    caso: {
      ...(aberto ? { aberto } : {}),
      pistas,
      marcas,
      fios: novo.caso.fios,
      acusacoes,
      ...(resolvido ? { resolvido } : {}),
    },
    missoes,
    trofeus,
    ...(platina ? { platina } : {}),
  };
}

export interface BaseDoJogo {
  /** Cartas FECHADAS agora, pela conta real da tela. */
  fechadas: number;
  total: number;
  /** Cartas com "eu escreveria assim" agora. */
  reescritas?: number | undefined;
}

export type TemaDoJogo = { [K in "mundo" | "caso" | "missoes" | "trofeus"]?: Tema[K] | undefined };

/** O tema tem alguma peça do jogo? (sem nenhuma, nada aqui é calculado) */
export function temJogo(tema: TemaDoJogo): boolean {
  const m = tema.mundo;
  return Boolean(tema.caso || tema.missoes || tema.trofeus || m?.interacoes || m?.personagens || m?.aderecos);
}

const fechadasDe = (estado: Pick<EstadoParaOJogo, "avancadas">, base: BaseDoJogo) =>
  Math.max(estado.avancadas, Math.max(0, Math.floor(base.fechadas)));

/* ─── As contas que dependem do tema ("todas", pista que entra direto) ───── */

export interface TotaisDoJogo {
  /** Pistas no caderno: as achadas na vila e as que entram direto (sem `onde`) já liberadas. */
  pistasAchadas: ReadonlySet<string>;
  pistasTotal: number;
  missoesTotal: number;
  /** Interações do tema que ela pode alcançar (sem veredito no caminho), e quantas já viu. */
  interacoesVistas: number;
  interacoesTotal: number;
  construcoesFeitas: number;
  construcoesTotal: number;
}

/**
 * Os alvos que só existem por causa de um veredito (construção ou morador com
 * gatilho de enviaria, nao_enviaria ou seguidas). O jogo nunca pode EXIGIR um
 * deles: ficam fora de "todas" e o validador recusa pista, missão ou troféu
 * que dependa deles.
 */
export function alvosDeVeredito(tema: TemaDoJogo): Set<string> {
  const fora = new Set<string>();
  for (const c of tema.mundo?.construcoes ?? []) if (gatilhoDeVeredito(c.quando)) fora.add(c.id);
  for (const m of tema.mundo?.moradores ?? []) if (gatilhoDeVeredito(m.quando)) fora.add(m.id);
  return fora;
}

/** Os alvos que o tema tem para a casa dela (existindo agora ou não). `casa` ausente: os de todas as casas. */
export function alvosDoTema(tema: TemaDoJogo, casa?: string | null): Set<string> {
  const m = tema.mundo;
  const alvos = new Set<string>();
  for (const c of m?.construcoes ?? []) if (casa === null || !c.casa || c.casa === casa) alvos.add(c.id);
  for (const x of m?.moradores ?? []) alvos.add(x.id);
  for (const x of m?.personagens ?? []) alvos.add(x.id);
  for (const x of m?.aderecos ?? []) alvos.add(x.id);
  for (const d of m?.decoracao ?? []) alvos.add(`enfeite:${d.modelo}`);
  return alvos;
}

/**
 * O gatilho depende de uma escolha dela que pode nunca acontecer (reescrever
 * uma carta, acertar ou errar uma charada)? "todas" nunca exige o que é incerto.
 */
export function gatilhoIncerto(quando: unknown): boolean {
  if (!quando || typeof quando !== "object") return false;
  const q = quando as Record<string, unknown>;
  return q.evento === "reescreveu" || ("charada" in q && q.resultado !== undefined);
}

/**
 * Os alvos que "todas" nunca exige: os que dependem de veredito, os que podem
 * nunca aparecer (gatilho incerto) e os que somem (`ate`).
 */
export function alvosForaDeTodas(tema: TemaDoJogo): Set<string> {
  const fora = alvosDeVeredito(tema);
  const m = tema.mundo;
  for (const c of m?.construcoes ?? []) if (gatilhoIncerto(c.quando)) fora.add(c.id);
  for (const x of [...(m?.moradores ?? []), ...(m?.personagens ?? []), ...(m?.aderecos ?? [])]) {
    if (x.ate || gatilhoIncerto(x.quando)) fora.add(x.id);
  }
  return fora;
}

/**
 * As interações do tema que contam para "todas": alvo dela que não some nem
 * depende de veredito ou de escolha incerta, e interação sem prazo (`ate`) e
 * sem gatilho incerto.
 */
export function interacoesAlcancaveis(tema: TemaDoJogo, casa: string | undefined): Array<{ alvo: string; id: string }> {
  const existem = alvosDoTema(tema, casa);
  const fora = alvosForaDeTodas(tema);
  const lista: Array<{ alvo: string; id: string }> = [];
  for (const [alvo, interacoes] of Object.entries(tema.mundo?.interacoes ?? {})) {
    if (!existem.has(alvo) || fora.has(alvo)) continue;
    for (const i of interacoes) {
      if (i.ate || i.missao || i.carinho || i.racao || gatilhoIncerto(i.quando) || gatilhoDeVeredito(i.quando))
        continue;
      lista.push({ alvo, id: i.id });
    }
  }
  return lista;
}

function totais(estado: EstadoParaOJogo, base: BaseDoJogo, tema: TemaDoJogo, comConstrucoes: boolean): TotaisDoJogo {
  const cartas = fechadasDe(estado, base);
  const semTotais: BaseDosGatilhos = { cartas, total: base.total };
  const jogo = estado.jogo;
  // Pistas: as achadas na vila, mais as que entram direto no caderno (sem `onde`) e já estão liberadas.
  const achadas = new Set<string>();
  for (const p of tema.caso?.pistas ?? []) {
    if (jogo.caso.pistas[p.id]) achadas.add(p.id);
    else if (!p.onde && (!p.quando || gatilhoAtingido(p.quando, estado, semTotais))) achadas.add(p.id);
  }
  const alcancaveis = interacoesAlcancaveis(tema, estado.casa);
  const parcial: TotaisDoJogo = {
    pistasAchadas: achadas,
    pistasTotal: tema.caso?.pistas.length ?? 0,
    missoesTotal: tema.missoes?.itens.length ?? 0,
    interacoesVistas: alcancaveis.filter((i) => jogo.vila.vistas[i.alvo]?.includes(i.id)).length,
    interacoesTotal: alcancaveis.length,
    construcoesFeitas: 0,
    construcoesTotal: 0,
  };
  if (!comConstrucoes) return parcial;
  // Construções: as que não dependem de veredito nem de escolha incerta (o jogo nunca exige uma que dependa).
  const fora = alvosForaDeTodas(tema);
  const doJogo = (tema.mundo?.construcoes ?? []).filter(
    (c) => (!c.casa || c.casa === estado.casa) && !fora.has(c.id) && !("construcoes" in c.quando),
  );
  const feitas = new Set(estado.mundo.feitas);
  const comParcial: BaseDosGatilhos = { ...semTotais, jogo: parcial };
  return {
    ...parcial,
    construcoesTotal: doJogo.length,
    construcoesFeitas: doJogo.filter((c) => feitas.has(c.id) || gatilhoAtingido(c.quando, estado, comParcial)).length,
  };
}

/** As contas do jogo para os gatilhos (ausente quando o tema não tem jogo: nada é calculado). */
export function contextoDoJogo(
  estado: EstadoDosGatilhos & { casa?: string; avancadas?: number; mundo?: { feitas: readonly string[] } },
  base: BaseDoJogo,
  tema: TemaDoJogo,
): TotaisDoJogo | undefined {
  if (!temJogo(tema)) return undefined;
  const completo: EstadoParaOJogo = {
    ...estado,
    avancadas: estado.avancadas ?? 0,
    figurinhas: estado.figurinhas ?? {},
    mundo: estado.mundo ?? { feitas: [] },
    jogo: estado.jogo ?? JOGO_VAZIO,
  };
  return totais(completo, base, tema, true);
}

/** O gatilho vale agora? Com as contas do jogo. Sem gatilho, `padrao`. */
export function vale(
  quando: GatilhoDeEstado | undefined,
  estado: EstadoParaOJogo,
  base: BaseDoJogo,
  tema: TemaDoJogo,
  padrao = true,
): boolean {
  if (!quando) return padrao;
  return gatilhoAtingido(quando, estado, {
    cartas: fechadasDe(estado, base),
    total: base.total,
    jogo: totais(estado, base, tema, true),
  });
}

/* ─── O que existe na vila e o que dá para fazer com cada coisa ───────────── */

export type TipoDeAlvo = "construcao" | "morador" | "personagem" | "adereco" | "enfeite";

export interface AlvoDaVila {
  /** A chave do alvo: o id, ou `enfeite:<modelo>`. */
  ref: string;
  tipo: TipoDeAlvo;
  /** Já com os marcadores trocados quando `nomes` traz o nome pronto. */
  nome: string;
  papel?: string;
}

/** Nome de enfeite sem `nome` no tema: o id do modelo, com cara de palavra ("banco-da-praca" vira "Banco da praca"). */
export function nomeDeEnfeite(modelo: string): string {
  const limpo = modelo.replace(/-/g, " ");
  return limpo.charAt(0).toUpperCase() + limpo.slice(1);
}

/** Personagens e adereços que estão na vila agora (dentro do `quando` e antes do `ate`). */
export function gentesECoisas(
  estado: EstadoParaOJogo,
  base: BaseDoJogo,
  tema: TemaDoJogo,
): { personagens: Set<string>; aderecos: Set<string> } {
  const aqui = (x: { quando?: GatilhoDeEstado | undefined; ate?: GatilhoDeEstado | undefined }) =>
    vale(x.quando, estado, base, tema) && !vale(x.ate, estado, base, tema, false);
  return {
    personagens: new Set((tema.mundo?.personagens ?? []).filter(aqui).map((x) => x.id)),
    aderecos: new Set((tema.mundo?.aderecos ?? []).filter(aqui).map((x) => x.id)),
  };
}

/**
 * Tudo o que existe na vila AGORA, para ela: construções prontas, moradores
 * presentes, personagens e adereços no período deles, e um alvo por tipo de
 * enfeite. `feitas` e `presentes` vêm de quem já fez a conta do mundo.
 */
export function alvosDaVila(
  estado: EstadoParaOJogo,
  base: BaseDoJogo,
  tema: TemaDoJogo,
  mundo: { feitas: ReadonlySet<string>; presentes: ReadonlySet<string>; nomes?: Readonly<Record<string, string>> },
): AlvoDaVila[] {
  const m = tema.mundo;
  if (!m) return [];
  const alvos: AlvoDaVila[] = [];
  const aqui = gentesECoisas(estado, base, tema);
  for (const c of m.construcoes) {
    if ((!c.casa || c.casa === estado.casa) && mundo.feitas.has(c.id)) {
      alvos.push({ ref: c.id, tipo: "construcao", nome: c.nome });
    }
  }
  for (const x of m.personagens ?? []) {
    if (aqui.personagens.has(x.id)) {
      alvos.push({ ref: x.id, tipo: "personagem", nome: x.nome, ...(x.papel ? { papel: x.papel } : {}) });
    }
  }
  for (const x of m.moradores) {
    if (mundo.presentes.has(x.id)) alvos.push({ ref: x.id, tipo: "morador", nome: mundo.nomes?.[x.id] ?? x.nome });
  }
  for (const x of m.aderecos ?? []) {
    if (aqui.aderecos.has(x.id)) alvos.push({ ref: x.id, tipo: "adereco", nome: x.nome });
  }
  const tipos = new Set<string>();
  for (const d of m.decoracao ?? []) {
    if (tipos.has(d.modelo)) continue;
    tipos.add(d.modelo);
    alvos.push({ ref: `enfeite:${d.modelo}`, tipo: "enfeite", nome: d.nome ?? nomeDeEnfeite(d.modelo) });
  }
  return alvos;
}

export const INTERACAO_PADRAO = Object.freeze({ rotulo: "Olhar de perto", falas: ["{alvo}."] });
/** O id da interação que o motor dá a quem não tem nenhuma. */
export const ID_DA_PADRAO = "olhar";

/** Quem não tem nenhuma interação de FALA no tema (só missão, carinho ou ração, ou nada) ganha a padrão. */
const semFalaPropria = (doTema: readonly InteracaoDoTema[]) => !doTema.some((i) => !i.missao && !i.carinho && !i.racao);

export type FaseDaMissao = "fechada" | "disponivel" | "aceita" | "cumprida" | "entregue";

export interface AcaoNaVila {
  alvo: string;
  /** O id da interação (ou `pista-<id>`, ou `missao-<id>` quando o motor é quem oferece). */
  id: string;
  /** O verbo do botão. */
  rotulo: string;
  tipo: "fala" | "pista" | "missao" | "carinho" | "racao";
  /** Ela já viu até o fim (pista e missão em aberto nunca contam como vistas). */
  vista: boolean;
  interacao?: InteracaoDoTema;
  pista?: string;
  missao?: { id: string; fase: FaseDaMissao };
}

/**
 * O que dá para fazer com um alvo agora, na ordem do menu: a pista que espera
 * ali, as missões (entregar antes de ouvir), as interações do tema que ela
 * ainda não viu, e as já vistas. Quem não tem nenhuma ganha a padrão.
 */
export function acoesDoAlvo(
  alvo: string,
  estado: EstadoParaOJogo,
  base: BaseDoJogo,
  tema: TemaDoJogo,
  opcoes: { comBarras?: boolean } = {},
): AcaoNaVila[] {
  const m = tema.mundo;
  const acoes: AcaoNaVila[] = [];
  // Uma pista esperando ali: o verbo do caso. Mais de uma: cada botão diz qual é (o título dela).
  const daqui = pistasNaVila(estado, base, tema).filter((p) => p.onde === alvo);
  for (const p of daqui) {
    acoes.push({
      alvo,
      id: `pista-${p.id}`.slice(0, 40),
      rotulo:
        daqui.length === 1
          ? (tema.caso?.investigar ?? "Investigar")
          : p.titulo.length > 28
            ? `${p.titulo.slice(0, 27).trimEnd()}…`
            : p.titulo,
      tipo: "pista",
      vista: false,
      pista: p.id,
    });
  }
  const vistas = estado.jogo.vila.vistas[alvo] ?? [];
  const situacoes = situacaoDasMissoes(estado, base, tema);
  const daMissao = (id: string) => situacoes.find((s) => s.missao.id === id);
  const doTema = m?.interacoes?.[alvo] ?? [];
  const comMissao = new Set(doTema.map((i) => i.missao).filter(Boolean));
  const ordem = { cumprida: 0, disponivel: 1, aceita: 2, entregue: 3, fechada: 4 } as const;
  const missoes: AcaoNaVila[] = [];
  const falas: AcaoNaVila[] = [];
  for (const i of doTema) {
    if (!vale(i.quando, estado, base, tema) || vale(i.ate, estado, base, tema, false)) continue;
    if (i.missao) {
      const s = daMissao(i.missao);
      if (!s || s.fase === "fechada") continue;
      missoes.push({
        alvo,
        id: i.id,
        rotulo: i.rotulo,
        tipo: "missao",
        vista: s.fase === "entregue",
        interacao: i,
        missao: { id: s.missao.id, fase: s.fase },
      });
      continue;
    }
    if (i.carinho || i.racao) {
      if (opcoes.comBarras === false) continue;
      falas.push({
        alvo,
        id: i.id,
        rotulo: i.rotulo,
        tipo: i.carinho ? "carinho" : "racao",
        vista: true,
        interacao: i,
      });
      continue;
    }
    falas.push({ alvo, id: i.id, rotulo: i.rotulo, tipo: "fala", vista: vistas.includes(i.id), interacao: i });
  }
  // Missão que nenhuma interação do tema oferece: o motor oferece em quem dá.
  for (const s of situacoes) {
    if (s.missao.de !== alvo || comMissao.has(s.missao.id) || s.fase === "fechada") continue;
    missoes.push({
      alvo,
      id: `missao-${s.missao.id}`.slice(0, 40),
      rotulo: s.missao.titulo.slice(0, 28),
      tipo: "missao",
      vista: s.fase === "entregue",
      missao: { id: s.missao.id, fase: s.fase },
    });
  }
  if (semFalaPropria(doTema)) {
    const padrao = m?.interacaoPadrao ?? INTERACAO_PADRAO;
    falas.push({
      alvo,
      id: ID_DA_PADRAO,
      rotulo: padrao.rotulo,
      tipo: "fala",
      vista: vistas.includes(ID_DA_PADRAO),
      interacao: { id: ID_DA_PADRAO, rotulo: padrao.rotulo, falas: [...padrao.falas], repete: "ultima" },
    });
  }
  missoes.sort((a, b) => ordem[a.missao?.fase ?? "fechada"] - ordem[b.missao?.fase ?? "fechada"]);
  acoes.push(...missoes, ...falas.filter((f) => !f.vista), ...falas.filter((f) => f.vista));
  return acoes;
}

export type MarcadorDoAlvo = "pista" | "entregar" | "missao" | "novo";

/** O marcador que flutua sobre o alvo: lupa (pista), missão para entregar, missão para ouvir, ou novidade. */
export function marcadorDoAlvo(acoes: readonly AcaoNaVila[]): MarcadorDoAlvo | undefined {
  if (acoes.some((a) => a.tipo === "pista")) return "pista";
  if (acoes.some((a) => a.missao?.fase === "cumprida")) return "entregar";
  if (acoes.some((a) => a.missao?.fase === "disponivel")) return "missao";
  if (acoes.some((a) => a.tipo === "fala" && !a.vista)) return "novo";
  return undefined;
}

/* ─── Caso: pistas e acusação ─────────────────────────────────────────────── */

type PistaDoTema = CasoDoTema["pistas"][number];

export interface PistaNoCaderno {
  pista: PistaDoTema;
  /** O `quando` dela já vale (ou ela veio de prêmio). */
  liberada: boolean;
  /** Está no caderno. */
  achada: boolean;
}

/** Todas as pistas do caso, na ordem do caderno, com a situação de cada uma. */
export function pistasDoCaso(estado: EstadoParaOJogo, base: BaseDoJogo, tema: TemaDoJogo): PistaNoCaderno[] {
  const caso = tema.caso;
  if (!caso) return [];
  const t = totais(estado, base, tema, false);
  const cartas = fechadasDe(estado, base);
  return caso.pistas.map((pista) => {
    const achada = t.pistasAchadas.has(pista.id);
    const liberada =
      achada || !pista.quando || gatilhoAtingido(pista.quando, estado, { cartas, total: base.total, jogo: t });
    return { pista, liberada, achada };
  });
}

/** As pistas liberadas que esperam por ela na vila (têm `onde` e ainda não foram achadas). */
export function pistasNaVila(estado: EstadoParaOJogo, base: BaseDoJogo, tema: TemaDoJogo): PistaDoTema[] {
  return pistasDoCaso(estado, base, tema)
    .filter((p) => p.liberada && !p.achada && p.pista.onde)
    .map((p) => p.pista);
}

const comCaso = <T extends EstadoParaOJogo>(estado: T, caso: EstadoDoCaso): T => ({
  ...estado,
  jogo: { ...estado.jogo, caso },
});

/** A pista entra no caderno (achada na vila, ou dada por uma interação ou missão). */
export function acharPista<T extends EstadoParaOJogo>(estado: T, id: string, tema: TemaDoJogo, agora: Date): T {
  if (!tema.caso?.pistas.some((p) => p.id === id) || estado.jogo.caso.pistas[id]) return estado;
  return comCaso(estado, { ...estado.jogo.caso, pistas: { ...estado.jogo.caso.pistas, [id]: agora.toISOString() } });
}

/** O que a tela diz quando a acusação libera e o tema não dá `caso.acusacao.chamado`. */
export const CHAMADO_DA_ACUSACAO = "A acusação está liberada";

/** O botão de acusar já aparece? (padrão: fim do lote; depois de resolvido, não) */
export function podeAcusar(estado: EstadoParaOJogo, base: BaseDoJogo, tema: TemaDoJogo): boolean {
  const caso = tema.caso;
  if (!caso || estado.jogo.caso.resolvido) return false;
  return vale(caso.acusacao.quando ?? { fim: true }, estado, base, tema);
}

/** Quantas vezes ela acusou até acertar (ou até agora). */
export function tentativasDoCaso(estado: Pick<EstadoParaOJogo, "jogo">): number {
  return estado.jogo.caso.acusacoes.length + (estado.jogo.caso.resolvido ? 1 : 0);
}

/**
 * O que o motor diz quando ela erra: o texto do suspeito (ou o genérico) e,
 * se ela já tem uma pista que tirava aquele suspeito da lista, o título dela.
 */
export function explicacaoDoErro(
  estado: EstadoParaOJogo,
  base: BaseDoJogo,
  tema: TemaDoJogo,
  suspeito: string,
): { titulo: string; texto: string; pista?: string } | undefined {
  const caso = tema.caso;
  const quem = caso?.suspeitos.find((s) => s.id === suspeito);
  if (!caso || !quem) return undefined;
  const errado = caso.acusacao.errado;
  const texto = (errado.porSuspeito?.[suspeito] ?? errado.texto).replace(/\{suspeito\}/g, quem.nome);
  const dica = pistasDoCaso(estado, base, tema).find((p) => p.achada && p.pista.inocenta?.includes(suspeito));
  return { titulo: errado.titulo, texto, ...(dica ? { pista: dica.pista.titulo } : {}) };
}

/* ─── Missões ─────────────────────────────────────────────────────────────── */

export interface SituacaoDaMissao {
  missao: MissaoDoTema;
  fase: FaseDaMissao;
  feito: number;
  total: number;
}

const respondidas = (estado: EstadoParaOJogo) =>
  Object.values(estado.charadas).filter((r) => r.escolha !== null && r.escolha !== undefined).length;

function andamentoDa(
  missao: MissaoDoTema,
  aceita: MissaoAceita,
  estado: EstadoParaOJogo,
  base: BaseDoJogo,
  achadas: number,
): { feito: number; total: number } {
  const o = missao.objetivo;
  const ate = (feito: number, total: number) => ({ feito: Math.max(0, Math.min(total, feito)), total });
  // Cartas: nunca pede mais do que faltava fechar no lote quando ela aceitou (com zero, nasce cumprida).
  if ("cartas" in o) {
    const faltavam = Math.max(0, Math.floor(base.total) - aceita.base.cartas);
    return ate(fechadasDe(estado, base) - aceita.base.cartas, Math.min(o.cartas, faltavam));
  }
  if ("reescritas" in o) return ate((base.reescritas ?? 0) - aceita.base.reescritas, o.reescritas);
  if ("visitar" in o) return ate(o.visitar.filter((a) => aceita.visitou.includes(a)).length, o.visitar.length);
  if ("enfeites" in o) return ate(aceita.enfeites.length, o.quantos);
  if ("carinho" in o) return ate(estado.jogo.vila.carinhos - aceita.base.carinhos, o.carinho);
  // Ração: as porções acabam (uma por carta), então valem as servidas na temporada inteira.
  if ("racao" in o) return ate(estado.servidas ?? 0, o.racao);
  if ("pistas" in o) return ate(achadas, o.pistas);
  return ate(respondidas(estado), o.charadas);
}

/** Cada missão do tema com a fase dela e o andamento. */
export function situacaoDasMissoes(estado: EstadoParaOJogo, base: BaseDoJogo, tema: TemaDoJogo): SituacaoDaMissao[] {
  const itens = tema.missoes?.itens ?? [];
  if (itens.length === 0) return [];
  const t = totais(estado, base, tema, true);
  const b: BaseDosGatilhos = { cartas: fechadasDe(estado, base), total: base.total, jogo: t };
  return itens.map((missao) => {
    const aceita = estado.jogo.missoes[missao.id];
    if (!aceita) {
      const aberta = !missao.quando || gatilhoAtingido(missao.quando, estado, b);
      return { missao, fase: aberta ? "disponivel" : "fechada", feito: 0, total: 0 };
    }
    const a = andamentoDa(missao, aceita, estado, base, t.pistasAchadas.size);
    const fase: FaseDaMissao = aceita.entregue ? "entregue" : a.feito >= a.total ? "cumprida" : "aceita";
    return { missao, fase, ...a };
  });
}

/* ─── Troféus e platina ───────────────────────────────────────────────────── */

export function progressoDaPlatina(
  estado: Pick<EstadoParaOJogo, "jogo">,
  tema: Pick<Tema, "trofeus">,
): { ganhos: number; total: number; fracao: number; platina: boolean } {
  const itens = tema.trofeus?.itens ?? [];
  const ganhos = itens.filter((t) => estado.jogo.trofeus[t.id]).length;
  return {
    ganhos,
    total: itens.length,
    fracao: itens.length === 0 ? 0 : ganhos / itens.length,
    platina: Boolean(estado.jogo.platina),
  };
}

/**
 * Confere os troféus: quem tem a condição valendo e ainda não ganhou, ganha.
 * Repete até assentar (um troféu pode depender de outro) e, com todos ganhos,
 * dá a platina. Devolve o que é NOVO.
 */
export function conferirTrofeus<T extends EstadoParaOJogo>(
  estado: T,
  base: BaseDoJogo,
  tema: TemaDoJogo,
  agora: Date,
): { estado: T; novos: TrofeuDoTema[]; platina: boolean } {
  const itens = tema.trofeus?.itens ?? [];
  if (itens.length === 0) return { estado, novos: [], platina: false };
  let atual = estado;
  const novos: TrofeuDoTema[] = [];
  for (let volta = 0; volta < 6; volta += 1) {
    const daVez = atual;
    const ganhos = itens.filter((t) => !daVez.jogo.trofeus[t.id] && vale(t.quando, daVez, base, tema));
    if (ganhos.length === 0) break;
    const trofeus = { ...atual.jogo.trofeus };
    for (const t of ganhos) trofeus[t.id] = agora.toISOString();
    atual = { ...atual, jogo: { ...atual.jogo, trofeus } };
    novos.push(...ganhos);
  }
  const fim = atual;
  const todos = itens.every((t) => fim.jogo.trofeus[t.id]);
  const platina = todos && !atual.jogo.platina && Boolean(tema.trofeus?.platina);
  if (platina) atual = { ...atual, jogo: { ...atual.jogo, platina: agora.toISOString() } };
  return { estado: atual, novos, platina };
}

/* ─── As ações dela no jogo ───────────────────────────────────────────────── */

export type AcaoDoJogo =
  /** Viu a interação até o fim (o `enfeite` é qual deles ela clicou, pelo índice na vila). */
  | { tipo: "viu"; alvo: string; interacao: string; enfeite?: number }
  /** Clicou num enfeite (conta para a missão de achar N diferentes). */
  | { tipo: "enfeite"; modelo: string; indice: number }
  | { tipo: "pista"; id: string }
  | { tipo: "caderno" }
  | { tipo: "marca"; suspeito: string; marca?: "suspeito" | "descartado" }
  | { tipo: "fio"; pista: string; suspeito: string }
  | { tipo: "acusar"; suspeito: string }
  | { tipo: "aceitar"; missao: string }
  | { tipo: "entregar"; missao: string };

export interface ResultadoDoJogo<T> {
  estado: T;
  /** Figurinhas a dar (de interação ou de missão): o motor é quem dá. */
  figurinhas: string[];
  /** Pistas que entraram no caderno com esta ação. */
  pistas: string[];
  /** A acusação desta ação: acertou ou errou. */
  acusacao?: { suspeito: string; certo: boolean };
  /** A missão entregue nesta ação. */
  entregue?: string;
}

const comVila = <T extends EstadoParaOJogo>(estado: T, vila: EstadoDaVila): T => ({
  ...estado,
  jogo: { ...estado.jogo, vila },
});

/**
 * Missões de visitar: qualquer interação concluída com o alvo DEPOIS do aceite
 * conta (uma fala vista, uma pista achada ali, um pedido ouvido ou entregue,
 * um carinho).
 */
export function visitarAlvo<T extends EstadoParaOJogo>(estado: T, alvo: string, tema: TemaDoJogo): T {
  const missoes = { ...estado.jogo.missoes };
  let mexeu = false;
  for (const m of tema.missoes?.itens ?? []) {
    const aceita = missoes[m.id];
    if (!aceita || aceita.entregue || !("visitar" in m.objetivo)) continue;
    if (!m.objetivo.visitar.includes(alvo) || aceita.visitou.includes(alvo)) continue;
    missoes[m.id] = { ...aceita, visitou: [...aceita.visitou, alvo] };
    mexeu = true;
  }
  return mexeu ? { ...estado, jogo: { ...estado.jogo, missoes } } : estado;
}

function clicarEnfeite<T extends EstadoParaOJogo>(estado: T, modelo: string, indice: number, tema: TemaDoJogo): T {
  if (!Number.isInteger(indice) || indice < 0 || indice >= 1000) return estado;
  if (!tema.mundo?.decoracao?.some((d) => d.modelo === modelo)) return estado;
  let atual = estado;
  const clicados = atual.jogo.vila.enfeites[modelo] ?? [];
  if (!clicados.includes(indice) && clicados.length < LISTA_MAX) {
    atual = comVila(atual, {
      ...atual.jogo.vila,
      enfeites: { ...atual.jogo.vila.enfeites, [modelo]: [...clicados, indice] },
    });
  }
  // Missões aceitas de "ache N enfeites": contam os clicados DEPOIS de aceitar.
  const missoes = { ...atual.jogo.missoes };
  let mexeu = false;
  for (const m of tema.missoes?.itens ?? []) {
    const aceita = missoes[m.id];
    if (!aceita || aceita.entregue || !("enfeites" in m.objetivo) || m.objetivo.enfeites !== modelo) continue;
    if (aceita.enfeites.includes(indice) || aceita.enfeites.length >= LISTA_MAX) continue;
    missoes[m.id] = { ...aceita, enfeites: [...aceita.enfeites, indice] };
    mexeu = true;
  }
  return mexeu ? { ...atual, jogo: { ...atual.jogo, missoes } } : atual;
}

/**
 * Aplica uma ação dela no jogo. Ação que não vale agora (interação fora do
 * período, pista não liberada, missão não cumprida) não muda nada: o estado
 * volta o mesmo objeto.
 */
export function aplicarAcaoDoJogo<T extends EstadoParaOJogo>(
  estado: T,
  acao: AcaoDoJogo,
  base: BaseDoJogo,
  tema: TemaDoJogo,
  agora: Date,
): ResultadoDoJogo<T> {
  const nada: ResultadoDoJogo<T> = { estado, figurinhas: [], pistas: [] };
  const caso = estado.jogo.caso;
  switch (acao.tipo) {
    case "viu": {
      if (!ALVO_RE.test(acao.alvo) || !ID_RE.test(acao.interacao)) return nada;
      const doTema = tema.mundo?.interacoes?.[acao.alvo] ?? [];
      const interacao = doTema.find((i) => i.id === acao.interacao);
      // Só interação de fala do tema que vale agora, ou a padrão de quem não tem nenhuma.
      const padrao = !interacao && acao.interacao === ID_DA_PADRAO && semFalaPropria(doTema);
      if (!interacao && !padrao) return nada;
      if (interacao) {
        if (interacao.missao || interacao.carinho || interacao.racao) return nada;
        if (!vale(interacao.quando, estado, base, tema) || vale(interacao.ate, estado, base, tema, false)) return nada;
      }
      let atual = estado;
      const figurinhas: string[] = [];
      const pistas: string[] = [];
      const vistas = atual.jogo.vila.vistas[acao.alvo] ?? [];
      if (!vistas.includes(acao.interacao) && vistas.length < 40) {
        atual = comVila(atual, {
          ...atual.jogo.vila,
          vistas: { ...atual.jogo.vila.vistas, [acao.alvo]: [...vistas, acao.interacao] },
        });
        // O presente da interação: uma vez só, na primeira vez que ela vê tudo.
        if (interacao?.da?.figurinha) figurinhas.push(interacao.da.figurinha);
        if (interacao?.da?.pista) {
          const com = acharPista(atual, interacao.da.pista, tema, agora);
          if (com !== atual) pistas.push(interacao.da.pista);
          atual = com;
        }
      }
      atual = visitarAlvo(atual, acao.alvo, tema);
      if (acao.enfeite !== undefined && acao.alvo.startsWith("enfeite:")) {
        atual = clicarEnfeite(atual, acao.alvo.slice("enfeite:".length), acao.enfeite, tema);
      }
      return { estado: atual, figurinhas, pistas };
    }
    case "enfeite":
      return { ...nada, estado: clicarEnfeite(estado, acao.modelo, acao.indice, tema) };
    case "pista": {
      const p = pistasDoCaso(estado, base, tema).find((x) => x.pista.id === acao.id);
      if (!p || !p.liberada || p.achada) return nada;
      const com = acharPista(estado, acao.id, tema, agora);
      // Achar a pista num alvo é ter estado com ele.
      return { estado: p.pista.onde ? visitarAlvo(com, p.pista.onde, tema) : com, figurinhas: [], pistas: [acao.id] };
    }
    case "caderno":
      if (!tema.caso || caso.aberto) return nada;
      return { ...nada, estado: comCaso(estado, { ...caso, aberto: agora.toISOString() }) };
    case "marca": {
      if (!tema.caso?.suspeitos.some((s) => s.id === acao.suspeito)) return nada;
      // O carimbo de inocente é do motor (acusação errada): ela não tira.
      if (caso.marcas[acao.suspeito] === "inocente" || caso.marcas[acao.suspeito] === acao.marca) return nada;
      const { [acao.suspeito]: _antes, ...resto } = caso.marcas;
      const marcas = acao.marca ? { ...resto, [acao.suspeito]: acao.marca } : resto;
      return { ...nada, estado: comCaso(estado, { ...caso, marcas }) };
    }
    case "fio": {
      const temPista = tema.caso?.pistas.some((p) => p.id === acao.pista);
      if (!temPista || !tema.caso?.suspeitos.some((s) => s.id === acao.suspeito)) return nada;
      const tinha = caso.fios.some((f) => f[0] === acao.pista && f[1] === acao.suspeito);
      if (!tinha && caso.fios.length >= LISTA_MAX) return nada;
      const fios: Array<[string, string]> = tinha
        ? caso.fios.filter((f) => !(f[0] === acao.pista && f[1] === acao.suspeito))
        : [...caso.fios, [acao.pista, acao.suspeito]];
      return { ...nada, estado: comCaso(estado, { ...caso, fios }) };
    }
    case "acusar": {
      if (!tema.caso || !podeAcusar(estado, base, tema)) return nada;
      if (!tema.caso.suspeitos.some((s) => s.id === acao.suspeito)) return nada;
      if (acao.suspeito === tema.caso.culpado) {
        return {
          ...nada,
          estado: comCaso(estado, { ...caso, resolvido: agora.toISOString() }),
          acusacao: { suspeito: acao.suspeito, certo: true },
        };
      }
      // Errou: o suspeito ganha o carimbo de inocente e ela tenta de novo, sem limite e sem castigo.
      const acusacoes = caso.acusacoes.includes(acao.suspeito) ? caso.acusacoes : [...caso.acusacoes, acao.suspeito];
      return {
        ...nada,
        estado: comCaso(estado, {
          ...caso,
          acusacoes: acusacoes.slice(0, 12),
          marcas: { ...caso.marcas, [acao.suspeito]: "inocente" },
        }),
        acusacao: { suspeito: acao.suspeito, certo: false },
      };
    }
    case "aceitar": {
      const s = situacaoDasMissoes(estado, base, tema).find((x) => x.missao.id === acao.missao);
      if (!s || s.fase !== "disponivel") return nada;
      const aceita: MissaoAceita = {
        aceita: agora.toISOString(),
        base: {
          cartas: fechadasDe(estado, base),
          reescritas: Math.max(0, Math.floor(base.reescritas ?? 0)),
          carinhos: estado.jogo.vila.carinhos,
          racoes: estado.jogo.vila.racoes,
        },
        visitou: [],
        enfeites: [],
      };
      // Ouvir o pedido é uma conversa com quem pede: conta para as OUTRAS missões de visitar já aceitas.
      const visitado = visitarAlvo(estado, s.missao.de, tema);
      return {
        ...nada,
        estado: {
          ...visitado,
          jogo: { ...visitado.jogo, missoes: { ...visitado.jogo.missoes, [acao.missao]: aceita } },
        },
      };
    }
    case "entregar": {
      const s = situacaoDasMissoes(estado, base, tema).find((x) => x.missao.id === acao.missao);
      const aceita = estado.jogo.missoes[acao.missao];
      if (!s || s.fase !== "cumprida" || !aceita) return nada;
      let atual: T = {
        ...estado,
        jogo: {
          ...estado.jogo,
          missoes: { ...estado.jogo.missoes, [acao.missao]: { ...aceita, entregue: agora.toISOString() } },
        },
      };
      atual = visitarAlvo(atual, s.missao.de, tema);
      const figurinhas = s.missao.premio?.figurinha ? [s.missao.premio.figurinha] : [];
      const pistas: string[] = [];
      if (s.missao.premio?.pista) {
        const com = acharPista(atual, s.missao.premio.pista, tema, agora);
        if (com !== atual) pistas.push(s.missao.premio.pista);
        atual = com;
      }
      return { estado: atual, figurinhas, pistas, entregue: acao.missao };
    }
  }
}

/** Carinho ou ração: entram na conta do jogo (para missões e troféus). */
export function contarAfeto<T extends EstadoParaOJogo>(estado: T, tipo: "carinho" | "racao"): T {
  const vila = estado.jogo.vila;
  return comVila(
    estado,
    tipo === "carinho"
      ? { ...vila, carinhos: Math.min(9999, vila.carinhos + 1) }
      : { ...vila, racoes: Math.min(9999, vila.racoes + 1) },
  );
}
