import { empresaDoContato } from "./cartas-core";
import { mapaDePesquisa } from "./pesquisa";
import type { SeatSlug } from "./team";
import type { Company, Contact, Demand, DemandKind, InboxItem, Letter, Pesquisa } from "./types";

/**
 * BANDEJA "Esperando alguém" do Aquário (docs/AQUARIO-INTERATIVO.md, etapa 2):
 * o trabalho real que ainda não tem dono, pronto para ser arrastado até um
 * agente. Módulo PURO: calcula os itens a partir do store, diz quem aceita cada
 * tipo e monta a demanda da atribuição. Sem PII além de primeiro nome e
 * empresa (que o console já mostra); nunca e-mail.
 *
 * Idempotência: cada item tem uma `ref` estável; com uma demanda ABERTA para
 * aquela ref, o item fica "na fila" e não pode ser atribuído de novo.
 */

import {
  ACEITA,
  aceita,
  ROTULO_DO_TIPO,
  TIPOS_DA_BANDEJA,
  type Bandeja,
  type ItemDaBandeja,
  type TipoDoItem,
} from "./bandeja-tipos";

export { ACEITA, aceita, ROTULO_DO_TIPO, TIPOS_DA_BANDEJA, type Bandeja, type ItemDaBandeja, type TipoDoItem };

/** Kind da demanda pela natureza do item (o BI e a fila seguem a `cadeira` escolhida). */
const KIND_DO_TIPO: Record<TipoDoItem, DemandKind> = {
  empresa: "leads",
  carta: "copy",
  lote: "copy",
  resposta: "resposta",
};

const ABERTA = new Set(["pendente", "em_andamento"]);

/** A demanda aberta que já cuida desta referência, se houver. */
export function demandaAbertaDaRef(ref: string, demands: readonly Demand[]): Demand | undefined {
  return demands.find((d) => d.ref === ref && ABERTA.has(d.status));
}

function quem(contato: Contact | undefined): string {
  if (!contato) return "contato";
  const nome = contato.nome.trim().split(/\s+/)[0] || "contato";
  const empresa = (contato.empresa ?? "").trim();
  return empresa ? `${nome} (${empresa})` : nome;
}

const fmtNota = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtData = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });

/**
 * Os itens da bandeja, por tipo, na ordem de atenção (itens "na fila" vão para o
 * fim de cada tipo). Empresas: de contatos ativos, sem nenhum fato de pesquisa,
 * mais contatos primeiro. Cartas: reprovadas e não simuladas. Lotes: reais, com
 * carta em rascunho ainda sem a nota da MIRA. Respostas: do vigia, sem classe.
 */
export function itensDaBandeja(input: {
  contacts: readonly Contact[];
  companies: readonly Company[];
  pesquisas: readonly Pesquisa[];
  letters: readonly Letter[];
  inbox: readonly InboxItem[];
  demands: readonly Demand[];
}): Bandeja {
  const contatos = new Map(input.contacts.map((c) => [c.id, c]));
  const naFila = (ref: string): ItemDaBandeja["naFila"] => {
    const d = demandaAbertaDaRef(ref, input.demands);
    return d ? { cadeira: d.cadeira ?? "", demandId: d.id } : undefined;
  };
  const comFila = (itens: ItemDaBandeja[]): ItemDaBandeja[] => {
    const marcados = itens.map((i) => {
      const f = naFila(i.ref);
      return f ? { ...i, naFila: f } : i;
    });
    return [...marcados.filter((i) => !i.naFila), ...marcados.filter((i) => i.naFila)];
  };

  const mapa = mapaDePesquisa({
    contacts: input.contacts,
    companies: input.companies,
    pesquisas: input.pesquisas,
    empresaDoContato: (c) => empresaDoContato(c, input.companies),
  });
  const empresas = mapa.empresas
    .filter((e) => e.fatos === 0)
    .sort((a, b) => b.contatos - a.contatos || a.empresa.localeCompare(b.empresa, "pt-BR"))
    .map<ItemDaBandeja>((e) => ({
      ref: `empresa:${e.dominio}`,
      tipo: "empresa",
      alvo: e.empresa,
      detalhe: `${e.contatos} ${e.contatos === 1 ? "contato ativo" : "contatos ativos"}`,
    }));

  const cartas = input.letters
    .filter((l) => l.status === "reprovada" && l.simulada !== true)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .map<ItemDaBandeja>((l) => ({
      ref: `carta:${l.id}`,
      tipo: "carta",
      alvo: quem(contatos.get(l.contactId)),
      detalhe: `lote ${l.lote}${typeof l.notaFinal === "number" ? ` · revisor ${fmtNota.format(l.notaFinal)}` : ""}`,
      contactId: l.contactId,
    }));

  const porLote = new Map<string, { semNota: number; mais: string }>();
  for (const l of input.letters) {
    if (l.simulada === true || l.status !== "draft" || l.critica) continue;
    const atual = porLote.get(l.lote) ?? { semNota: 0, mais: "" };
    atual.semNota += 1;
    if (l.createdAt > atual.mais) atual.mais = l.createdAt;
    porLote.set(l.lote, atual);
  }
  const lotes = [...porLote.entries()]
    .sort((a, b) => b[1].mais.localeCompare(a[1].mais))
    .map<ItemDaBandeja>(([lote, info]) => ({
      ref: `lote:${lote}`,
      tipo: "lote",
      alvo: lote,
      detalhe: `${info.semNota} ${info.semNota === 1 ? "carta sem nota" : "cartas sem nota"} da MIRA`,
    }));

  const respostas = input.inbox
    .filter((i) => i.tipo === "resposta" && !i.classificacao)
    .sort((a, b) => b.recebidaEm.localeCompare(a.recebidaEm))
    .map<ItemDaBandeja>((i) => ({
      ref: `resposta:${i.id}`,
      tipo: "resposta",
      alvo: quem(contatos.get(i.contactId)),
      // Carimbo inválido não pode lançar RangeError no formatador.
      detalhe: Number.isNaN(Date.parse(i.recebidaEm))
        ? "recebida em data desconhecida"
        : `recebida em ${fmtData.format(new Date(i.recebidaEm))}`,
      contactId: i.contactId,
    }));

  return {
    empresa: comFila(empresas),
    carta: comFila(cartas),
    lote: comFila(lotes),
    resposta: comFila(respostas),
  };
}

/** Acha um item pela ref (o servidor recalcula a bandeja dentro do lock e confere). */
export function itemDaRef(bandeja: Bandeja, ref: string): ItemDaBandeja | undefined {
  for (const tipo of TIPOS_DA_BANDEJA) {
    const item = bandeja[tipo].find((i) => i.ref === ref);
    if (item) return item;
  }
  return undefined;
}

export interface DemandaDaAtribuicao {
  title: string;
  details: string;
  kind: DemandKind;
  cadeira: SeatSlug;
  ref: string;
  contactId?: string;
  priority: "normal" | "alta";
}

/**
 * A demanda que nasce ao soltar um item num agente. Para o MORK, vira demanda
 * geral "Distribuir: ..." (ele escolhe quem faz). Lança se o agente não aceita.
 */
export function demandaDaAtribuicao(
  item: Pick<ItemDaBandeja, "ref" | "tipo" | "alvo" | "detalhe" | "contactId">,
  slug: SeatSlug,
  priority: "normal" | "alta" = "normal",
): DemandaDaAtribuicao {
  if (!aceita(item.tipo, slug)) {
    throw new Error(`Este agente não aceita ${ROTULO_DO_TIPO[item.tipo].singular}.`);
  }
  const verbo: Record<TipoDoItem, string> = {
    empresa: "Pesquisar",
    carta: "Reescrever carta",
    lote: "Dar nota ao lote",
    resposta: "Classificar resposta",
  };
  const base = `${verbo[item.tipo]}: ${item.alvo}`;
  return {
    title: slug === "mork" ? `Distribuir: ${base.charAt(0).toLowerCase()}${base.slice(1)}` : base,
    details: [
      `Atribuída pela bandeja do Aquário (${ROTULO_DO_TIPO[item.tipo].singular}).`,
      item.detalhe ? `Contexto: ${item.detalhe}.` : "",
      `Referência: ${item.ref}`,
    ]
      .filter(Boolean)
      .join("\n"),
    kind: KIND_DO_TIPO[item.tipo],
    cadeira: slug,
    ref: item.ref,
    ...(item.contactId ? { contactId: item.contactId } : {}),
    priority,
  };
}

/** Frase do diário: "Luigi atribuiu ao THAO: pesquisar Acme". */
export function fraseDaAtribuicao(
  quemAtribuiu: string,
  nomeDoAgente: string,
  item: Pick<ItemDaBandeja, "tipo" | "alvo">,
  priority: "normal" | "alta",
): string {
  const artigo = nomeDoAgente === "MIRA" ? "à" : "ao";
  return `${quemAtribuiu} atribuiu ${artigo} ${nomeDoAgente}: ${ROTULO_DO_TIPO[item.tipo].acao} ${item.alvo}${
    priority === "alta" ? " (prioridade alta)" : ""
  }`;
}

/** Nome curto de quem está na sessão, para o diário: "luigi.choffe@x" vira "Luigi". */
export function nomeDaSessao(email: string): string {
  const local = email.split("@")[0] ?? "";
  const primeiro = local.split(/[._+-]/)[0] ?? "";
  return primeiro ? primeiro.charAt(0).toUpperCase() + primeiro.slice(1) : "Console";
}
