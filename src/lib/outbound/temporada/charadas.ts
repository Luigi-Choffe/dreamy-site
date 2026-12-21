import type { FigurinhaDoTema, Tema } from "./tema";

/**
 * CHARADAS (docs/TEMPORADAS.md): uma pergunta rápida de múltipla escolha em
 * pontos do lote. É decoração: nunca lê nem grava veredito, assunto, ideia ou
 * edição, e nunca bloqueia (pular está sempre à mão). O conteúdo vem do tema;
 * aqui só a ordem, a correção e a leitura com defesa. PURO.
 */

export type ItemDaCharada = NonNullable<Tema["charadas"]>["itens"][number];

/** O que fica salvo de cada charada já vista. `escolha` nula = pulou. */
export interface RespostaDaCharada {
  escolha: number | null;
  certa: boolean;
}

type ComCharadas = { charadas: Readonly<Record<string, RespostaDaCharada>> };
type ComFigurinhas = { figurinhas: Record<string, number> };

const ID_RE = /^[a-z0-9-]{1,40}$/;
const CHARADAS_MAX = 40;

/** Lê o salvo com defesa: id fora do formato cai; escolha estranha vira "pulou". */
export function lerCharadas(raw: unknown): Record<string, RespostaDaCharada> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, RespostaDaCharada> = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>).slice(0, CHARADAS_MAX)) {
    if (!ID_RE.test(id) || !v || typeof v !== "object" || Array.isArray(v)) continue;
    const r = v as Record<string, unknown>;
    const escolha =
      typeof r.escolha === "number" && Number.isInteger(r.escolha) && r.escolha >= 0 && r.escolha <= 3
        ? r.escolha
        : null;
    out[id] = { escolha, certa: escolha !== null && r.certa === true };
  }
  return out;
}

/** As charadas do tema na ordem em que aparecem: pelo `depoisDe`; empate, a ordem do tema. */
export function charadasEmOrdem(tema: Pick<Tema, "charadas">): ItemDaCharada[] {
  return (tema.charadas?.itens ?? [])
    .map((item, i) => ({ item, i }))
    .sort((a, b) => a.item.depoisDe - b.item.depoisDe || a.i - b.i)
    .map((x) => x.item);
}

/**
 * A charada que entra na fila agora: a primeira ainda não vista cujo
 * `depoisDe` a contagem de cartas avaliadas já alcançou. Uma por "Próxima":
 * a que ficou para trás (página recarregada, tema novo no meio do lote) vem na
 * carta seguinte, nunca duas juntas.
 */
export function charadaDaVez(
  estado: ComCharadas,
  avaliadas: number,
  tema: Pick<Tema, "charadas">,
): ItemDaCharada | undefined {
  return charadasEmOrdem(tema).find((c) => c.depoisDe <= avaliadas && !estado.charadas[c.id]);
}

export interface ResultadoDaCharada<T> {
  estado: T;
  item: ItemDaCharada;
  certa: boolean;
  /** Figurinhas que entraram AGORA no álbum (primeiro acerto, todas certas). */
  novas: FigurinhaDoTema[];
}

/**
 * Responder: guarda a escolha, diz se acertou e dá as figurinhas do tema (a do
 * primeiro acerto e a de todas certas). Charada já respondida não muda: nula.
 */
export function responderCharada<T extends ComCharadas & ComFigurinhas>(
  estado: T,
  id: string,
  escolha: number,
  tema: Pick<Tema, "charadas" | "figurinhas">,
): ResultadoDaCharada<T> | null {
  const cfg = tema.charadas;
  const item = cfg?.itens.find((c) => c.id === id);
  if (!cfg || !item) return null;
  if (!Number.isInteger(escolha) || escolha < 0 || escolha >= item.opcoes.length) return null;
  if (typeof estado.charadas[id]?.escolha === "number") return null;
  const certa = escolha === item.certa;
  const charadas = { ...estado.charadas, [id]: { escolha, certa } };
  let figurinhas = estado.figurinhas;
  const novas: FigurinhaDoTema[] = [];
  const ganhar = (figId: string | undefined) => {
    const f = figId ? tema.figurinhas.find((x) => x.id === figId) : undefined;
    if (!f) return;
    const antes = figurinhas[f.id] ?? 0;
    figurinhas = { ...figurinhas, [f.id]: antes + 1 };
    if (antes === 0) novas.push(f);
  };
  if (certa) {
    const acertosAntes = Object.values(estado.charadas).filter((r) => r.certa).length;
    if (acertosAntes === 0) ganhar(cfg.figurinha);
    if (cfg.itens.every((c) => charadas[c.id]?.certa)) ganhar(cfg.figurinhaTodas);
  }
  return { estado: { ...estado, charadas, figurinhas }, item, certa, novas };
}

/** Pular: a charada conta como vista (não volta sozinha) e fica sem resposta. */
export function pularCharada<T extends ComCharadas>(estado: T, id: string, tema: Pick<Tema, "charadas">): T {
  if (!tema.charadas?.itens.some((c) => c.id === id) || estado.charadas[id]) return estado;
  return { ...estado, charadas: { ...estado.charadas, [id]: { escolha: null, certa: false } } };
}

/** O placar da tela final: certas e respondidas de quantas, e as que ainda dá para responder. */
export function placarDasCharadas(
  estado: ComCharadas,
  tema: Pick<Tema, "charadas">,
): { certas: number; respondidas: number; total: number; faltam: ItemDaCharada[] } {
  const itens = charadasEmOrdem(tema);
  const respondida = (c: ItemDaCharada) => typeof estado.charadas[c.id]?.escolha === "number";
  return {
    certas: itens.filter((c) => estado.charadas[c.id]?.certa).length,
    respondidas: itens.filter(respondida).length,
    total: itens.length,
    faltam: itens.filter((c) => !respondida(c)),
  };
}
