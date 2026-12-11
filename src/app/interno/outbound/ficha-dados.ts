import {
  COMANDO_RETOMAR,
  janelasConfiguradas,
  pausaDasCartas,
  planejarEnvioDeCartas,
  tetoConfigurado,
} from "@/lib/outbound/cartas-envio";
import { getOutboundEnv } from "@/lib/outbound/config";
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
}

export function montarFichas(data: DashboardData, now: Date = new Date()): Record<SeatSlug, FichaDoAgente> {
  const env = getOutboundEnv();
  const statusInput = { demands: data.demands, activities: data.agentActivities, now };
  const nix = numerosDoNix(data.letters);
  const thao = numerosDoThao({ contacts: data.contacts, companies: data.companies, pesquisas: data.pesquisas, now });
  const mira = numerosDaMira({ letters: data.letters, contacts: data.contacts });

  // MORK: a mesma conta do `cartas enviar --dry-run` (plano puro, sem enviar nada).
  const janelas = janelasConfiguradas(process.env.OUTBOUND_CARTAS_JANELAS);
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
    tetoConfigurado: tetoConfigurado(process.env.OUTBOUND_MAILBOX_DAILY_CAP),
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
      { rotulo: "Abrir respostas pendentes", href: "/interno/outbound/respostas" },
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
    };
  }
  return out;
}
