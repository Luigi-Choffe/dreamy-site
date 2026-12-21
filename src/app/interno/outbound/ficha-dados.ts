import {
  COMANDO_RETOMAR,
  JANELAS_PADRAO,
  janelasConfiguradas,
  MAILBOX_CAP_PADRAO,
  pausaDasCartas,
  planejarEnvioDeCartas,
  tetoConfigurado,
  type JanelaDeCartas,
} from "@/lib/outbound/cartas-envio";
import {
  CAMPOS,
  valorAtual,
  valorPadrao,
  type AgenteAjustavel,
  type EntradaDoHistorico,
} from "@/lib/outbound/ajustes-core";
import { avaliadoresDe } from "@/lib/outbound/calibragem";
import { getOutboundEnv } from "@/lib/outbound/config";
import { MEIO_DIA, regrasEfetivas } from "@/lib/outbound/ajustes-core";
import {
  concordanciaDaMira,
  loteParaCriticar,
  marcasDoCalibrador,
  novosDesdeUltimoLote,
  type AgenteEnsinavel,
  type ConcordanciaDaMira,
  type Ensinamento,
} from "@/lib/outbound/ensinar-core";
import {
  entregasDaCadeira,
  filaDaCadeira,
  numerosDaMira,
  numerosDaTay,
  numerosDoMork,
  numerosDoNix,
  numerosDoThao,
  numerosDoZed,
  proximaJanela,
  type EntregaDaFicha,
  type ItemDaFila,
  type NotaDoLote,
  type NumeroDaFicha,
} from "@/lib/outbound/ficha-core";
import { travaDoEnvLocal } from "@/lib/outbound/resposta";
import { seatStatus, TEAM, type SeatSlug } from "@/lib/outbound/team";
import type { DashboardData } from "./data";

/**
 * Monta as seis fichas vivas do Aquário no servidor (docs/AQUARIO-INTERATIVO.md,
 * etapa 1): números de dados reais do store (funções puras de ficha-core.ts),
 * a fila de cada cadeira, as últimas entregas e o estado da trava de cartas.
 * Sai serializável para o painel (client) e SEM PII: nada de e-mail ou nome de
 * lead, só agregados, títulos de demanda e nomes de empresa.
 */

export interface AtalhoDaFicha {
  rotulo: string;
  href: string;
}

export interface FichaDoAgente {
  slug: SeatSlug;
  nome: string;
  cargo: string;
  vivo: boolean;
  estado: string;
  agora: string;
  fila: ItemDaFila[];
  numeros: NumeroDaFicha[];
  entregas: EntregaDaFicha[];
  atalhos: AtalhoDaFicha[];
  /** Kind de demanda que a cadeira recebe (para "Abrir demanda"). */
  kind: string;
  /** THAO: lista curta de empresas sem pesquisa. */
  semPesquisa?: Array<{ empresa: string; contatos: number }>;
  /** MIRA: notas do último lote criticado (empresa, nota, traço que faria apagar). */
  notas?: NotaDoLote[];
  /** MORK: trava das cartas. */
  pausa?: { em: string; por: string; motivo: string; comando: string };
  /** Ensinar (etapa 5, só NIX e MIRA): últimos ensinamentos, novos desde o último lote e as marcas do Calibrador. */
  ensinar?: {
    agente: AgenteEnsinavel;
    itens: Ensinamento[];
    novos: number;
    avaliadores: string[];
    doCalibrador?: { boas: number; ruins: number };
  };
  /** MIRA x avaliadores (etapa 5): concordância e as maiores discordâncias; lote sugerido sem interseção. */
  discordancia?: ConcordanciaDaMira & { corte: number; loteSugerido?: string };
  /** Ajustes da cadeira (etapa 3): valor gravado (ausente = padrão), o padrão e o histórico curto. */
  ajustes?: {
    agente: AgenteAjustavel;
    valores: Record<string, unknown>;
    padroes: Record<string, unknown>;
    historico: EntradaDoHistorico[];
  };
}

/** As janelas de `OUTBOUND_CARTAS_JANELAS`; com valor inválido, as padrão (o erro aparece na Central e na CLI). */
function janelasDoAmbiente(): JanelaDeCartas[] {
  try {
    return janelasConfiguradas(process.env.OUTBOUND_CARTAS_JANELAS);
  } catch {
    return JANELAS_PADRAO.map((j) => ({ ...j }));
  }
}

/** O teto de `OUTBOUND_MAILBOX_DAILY_CAP`; com valor inválido, o padrão. */
function tetoDoAmbiente(): number {
  try {
    return tetoConfigurado(process.env.OUTBOUND_MAILBOX_DAILY_CAP);
  } catch {
    return MAILBOX_CAP_PADRAO;
  }
}

export function montarFichas(data: DashboardData, now: Date = new Date()): Record<SeatSlug, FichaDoAgente> {
  const env = getOutboundEnv();
  const statusInput = { demands: data.demands, activities: data.agentActivities, now };
  const nix = numerosDoNix(data.letters);
  const thao = numerosDoThao({ contacts: data.contacts, companies: data.companies, pesquisas: data.pesquisas, now });
  const mira = numerosDaMira({ letters: data.letters, contacts: data.contacts });

  // MORK: a mesma conta do `cartas enviar --dry-run` (plano puro, sem enviar nada).
  // Ambiente com valor inválido não pode derrubar a casca inteira (esta função roda em TODA página, demo
  // incluso): a ficha segue com o padrão, e quem diz qual é o erro é a Central, como já fazia.
  const janelas = janelasDoAmbiente();
  const plano = planejarEnvioDeCartas({
    letters: data.letters,
    contacts: data.contacts,
    sends: data.sends,
    suppressions: data.suppressions,
    replies: data.replies,
    enrollments: data.enrollments,
    inbox: data.inbox,
    state: data.state,
    now,
    utcOffset: env.utcOffset,
    window: env.window,
    tetoConfigurado: tetoDoAmbiente(),
    janelas,
  });
  const pausa = pausaDasCartas(data.state);

  const numeros: Record<SeatSlug, NumeroDaFicha[]> = {
    mork: numerosDoMork({
      usadosHoje: plano.teto.usadosHoje,
      teto: plano.teto.teto,
      janela: proximaJanela(plano.ritmo.janelas, now, env.utcOffset, janelas),
      ativo: !data.isDemo && travaDoEnvLocal(),
      armada: data.state.armed,
      pausa,
      bloqueio: plano.bloqueio,
    }),
    verbo: nix.numeros,
    garimpo: thao.numeros,
    trato: numerosDaTay({
      inbox: data.inbox,
      replies: data.replies,
      tasks: data.tasks,
      now,
      utcOffset: env.utcOffset,
    }),
    forja: numerosDoZed(data.demands, now),
    mira: mira.numeros,
  };

  const calibrar = (extra: Record<string, string>) => `/interno/outbound/calibrar?${new URLSearchParams(extra)}`;
  const atalhos: Record<SeatSlug, AtalhoDaFicha[]> = {
    mork: [{ rotulo: "Abrir o Hoje", href: "/interno/outbound/hoje" }],
    verbo: nix.lote
      ? [
          { rotulo: "Ver cartas do lote", href: calibrar({ lote: nix.lote }) },
          ...(nix.reprovadas > 0
            ? [{ rotulo: "Ver reprovadas", href: calibrar({ lote: nix.lote, ver: "resumo" }) }]
            : []),
        ]
      : [],
    garimpo: [{ rotulo: "Abrir contatos", href: "/interno/outbound/contatos" }],
    trato: [
      { rotulo: "Abrir respostas pendentes", href: "/interno/outbound/central#respostas" },
      { rotulo: "Abrir toques de hoje", href: "/interno/outbound/hoje" },
    ],
    forja: [{ rotulo: "Abrir demandas", href: "/interno/outbound/demandas" }],
    mira: mira.lote ? [{ rotulo: "Abrir o lote no Calibrador", href: calibrar({ lote: mira.lote }) }] : [],
  };

  const out = {} as Record<SeatSlug, FichaDoAgente>;
  for (const seat of TEAM) {
    const status = seatStatus(seat, statusInput);
    const vivo = status.live;
    out[seat.slug] = {
      slug: seat.slug,
      nome: seat.nome,
      cargo: seat.cargo,
      vivo,
      estado: seat.slug === "mork" ? "no comando" : vivo ? "trabalhando" : "em repouso",
      agora: status.label,
      fila: filaDaCadeira(seat.slug, data.demands, now),
      numeros: numeros[seat.slug],
      entregas: entregasDaCadeira(seat.slug, data.agentActivities, data.demands),
      atalhos: atalhos[seat.slug],
      kind: seat.kinds[0] ?? "copy",
      ...(seat.slug === "garimpo" ? { semPesquisa: thao.semPesquisa } : {}),
      ...(seat.slug === "mira" ? { notas: mira.notas.slice(0, 6) } : {}),
      ...(seat.slug === "mork" && pausa ? { pausa: { ...pausa, comando: COMANDO_RETOMAR } } : {}),
      ...(seat.slug in CAMPOS ? { ajustes: ajustesDa(seat.slug as AgenteAjustavel, data) } : {}),
      ...(seat.slug === "verbo" || seat.slug === "mira" ? { ensinar: ensinarDa(seat.slug, data) } : {}),
      ...(seat.slug === "mira" ? { discordancia: discordanciaDa(data) } : {}),
    };
  }
  return out;
}

function ajustesDa(agente: AgenteAjustavel, data: DashboardData): NonNullable<FichaDoAgente["ajustes"]> {
  const campos = CAMPOS[agente];
  const padroes: Record<string, unknown> = Object.fromEntries(campos.map((c) => [c, valorPadrao(agente, c)]));
  if (agente === "mork") {
    // O padrão do MORK é o do .env.local (teto e janelas), não um número fixo.
    padroes.teto = tetoDoAmbiente();
    // Manhã é a janela que começa antes de 12:00 (a mesma regra de `janelasComAjustes`), não "a primeira".
    const doAmbiente = janelasDoAmbiente();
    const manha = doAmbiente.find((j) => j.startMin < MEIO_DIA);
    const tarde = doAmbiente.find((j) => j.startMin >= MEIO_DIA);
    if (manha) padroes.manha = { ligada: true, inicio: manha.startMin, fim: manha.endMin };
    padroes.tarde = tarde
      ? { ligada: true, inicio: tarde.startMin, fim: tarde.endMin }
      : { ...(padroes.tarde as object), ligada: false };
  }
  return {
    agente,
    valores: Object.fromEntries(campos.map((c) => [c, valorAtual(data.state.ajustes, agente, c)])),
    padroes,
    historico: (data.state.ajustes?.historico ?? [])
      .filter((h) => h.agente === agente)
      .slice(-5)
      .reverse(),
  };
}

function ensinarDa(agente: AgenteEnsinavel, data: DashboardData): NonNullable<FichaDoAgente["ensinar"]> {
  const avaliadores = [...new Set(["luigi", "alicia", ...avaliadoresDe(data.letters)])];
  return {
    agente,
    itens: data.ensinamentos
      .filter((x) => x.agente === agente)
      .sort((a, b) => b.em.localeCompare(a.em))
      .slice(0, 6),
    novos: novosDesdeUltimoLote(data.ensinamentos, data.letters, agente),
    avaliadores,
    ...(agente === "verbo" ? { doCalibrador: marcasDoCalibrador(data.letters) } : {}),
  };
}

function discordanciaDa(data: DashboardData): NonNullable<FichaDoAgente["discordancia"]> {
  const corte = regrasEfetivas(data.state.ajustes).corteCritica;
  const c = concordanciaDaMira(data.letters, corte);
  const loteSugerido = c.n === 0 ? loteParaCriticar(data.letters) : undefined;
  return { ...c, corte, ...(loteSugerido ? { loteSugerido } : {}) };
}
