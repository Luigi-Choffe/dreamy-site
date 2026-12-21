import { lerSinal } from "./sinal-de-mudanca";
import type { SqlClient } from "./sql";
import { cotaEmBytes, situacaoDaCota, usoDoMes } from "./uso-do-banco";
import { databaseUrl, getSqlClient, openStore, outboundDir, type OutboundStore } from "./store";

/**
 * LEITURA COM MEMÓRIA para quem só lê o store hospedado: as telas do console,
 * o Aquário ao vivo e a triagem do vigia da caixa.
 *
 * O store lê coleções inteiras. Fazer isso a cada atualização de tela estourou
 * a cota do Neon (2026-12-16). Aqui cada coleção fica em memória e só é lida de
 * novo quando o CONTEÚDO dela mudou no banco:
 *
 * 1. Antes de responder, olha o sinal local (`sinal-de-mudanca.ts`). Igual ao
 *    da última conferência e dentro do prazo: responde da memória, zero consultas.
 * 2. Sinal diferente (alguém desta máquina gravou) ou prazo vencido: UMA consulta
 *    pequena pede a impressão digital de cada coleção (um md5 calculado no banco,
 *    poucos bytes de resposta).
 * 3. Só a coleção cuja impressão mudou é baixada de novo.
 *
 * NÃO use em quem lê para gravar em seguida: gravação continua lendo direto do
 * banco, dentro do lock (`openStore()`), como sempre.
 */

const LEITORES = {
  contacts: "contacts",
  companies: "companies",
  campaignRuntimes: "campaigns",
  enrollments: "enrollments",
  sends: "sends",
  suppressions: "suppressions",
  replies: "replies",
  imports: "imports",
  deals: "deals",
  notes: "notes",
  tasks: "tasks",
  demands: "demands",
  agentActivities: "agentActivities",
  briefings: "briefings",
  workspaceSettings: "settings",
  letters: "letters",
  inbox: "inbox",
  caixaEstado: "caixa",
  pesquisas: "pesquisas",
  ensinamentos: "ensinamentos",
  temporadas: "temporadas",
  events: "#events",
  state: "#state",
} as const satisfies Partial<Record<keyof OutboundStore, string>>;

type Leitor = keyof typeof LEITORES;

/** Só os métodos de leitura do store: quem recebe isto não consegue gravar. */
export type LeituraDoStore = Pick<OutboundStore, Leitor>;

export interface LeituraComMemoria extends LeituraDoStore {
  /** Número que só muda quando algum conteúdo do banco mudou: chave para memória derivada. */
  versao(): Promise<number>;
}

/** Uma linha por coleção: md5 do conteúdo em ordem e a contagem. Eventos só crescem; o estado é uma linha. */
export const CONSULTA_DAS_IMPRESSOES = `
  SELECT collection AS chave,
         md5(string_agg(md5(data::text), '' ORDER BY seq)) || ':' || count(*) AS impressao
    FROM outbound_documents GROUP BY collection
  UNION ALL
  SELECT '#events', coalesce(max(seq), 0)::text || ':' || count(*) FROM outbound_events
  UNION ALL
  SELECT '#state', md5(data::text) FROM outbound_state WHERE id = 1`;

export async function impressoesDoBanco(client: SqlClient): Promise<Map<string, string>> {
  const linhas = await client.query<{ chave: string; impressao: string }>(CONSULTA_DAS_IMPRESSOES);
  return new Map(linhas.map((l) => [l.chave, l.impressao]));
}

/** Em modo econômico, o intervalo mínimo entre duas idas ao banco. */
export const PAUSA_ECONOMICA_MS = 6 * 60 * 60_000;

export interface DepsDaLeitura {
  /** Store que lê direto do banco. */
  base: LeituraDoStore;
  impressoes: () => Promise<Map<string, string>>;
  lerSinal: () => Promise<string | null>;
  /** Com o sinal parado, de quanto em quanto tempo conferir o banco mesmo assim (gravação vinda de fora). */
  conferirAposMs: number;
  /**
   * Cota do mês quase no fim (uso-do-banco.ts)? Em modo econômico a leitura para de
   * seguir o sinal: serve o que tem em memória e só confere o banco a cada
   * `PAUSA_ECONOMICA_MS`. A tela fica um pouco atrasada, mas o banco não é bloqueado.
   */
  economia?: () => boolean;
  agora?: () => number;
}

function iguais(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

export function criarLeitura(deps: DepsDaLeitura): LeituraComMemoria {
  const agora = deps.agora ?? Date.now;
  const guardado = new Map<Leitor, { impressao: string; valor: unknown }>();
  const carregando = new Map<Leitor, Promise<unknown>>();
  let impressoes = new Map<string, string>();
  let sinalVisto: string | null | undefined;
  let conferidoEm = 0;
  let versao = 0;
  let conferindo: Promise<void> | null = null;

  const emDia = (sinal: string | null) => {
    if (sinalVisto === undefined) return false;
    if (deps.economia?.()) return agora() - conferidoEm < PAUSA_ECONOMICA_MS;
    return sinal === sinalVisto && agora() - conferidoEm < deps.conferirAposMs;
  };

  async function consultar(sinal: string | null): Promise<void> {
    const novas = await deps.impressoes();
    if (versao === 0 || !iguais(novas, impressoes)) versao += 1;
    impressoes = novas;
    // O sinal lido ANTES da consulta: gravação que caiu no meio faz a próxima leitura conferir de novo.
    sinalVisto = sinal;
    conferidoEm = agora();
  }

  async function conferir(): Promise<void> {
    for (let volta = 0; volta < 3; volta += 1) {
      const sinal = await deps.lerSinal();
      if (emDia(sinal)) return;
      conferindo ??= consultar(sinal).finally(() => {
        conferindo = null;
      });
      await conferindo;
    }
  }

  async function ler<K extends Leitor>(nome: K): Promise<Awaited<ReturnType<OutboundStore[K]>>> {
    type Valor = Awaited<ReturnType<OutboundStore[K]>>;
    await conferir();
    const impressao = impressoes.get(LEITORES[nome]) ?? "";
    const tem = guardado.get(nome);
    // Cópia a cada leitura: quem recebe pode ordenar ou mexer sem estragar a memória dos outros.
    if (tem && tem.impressao === impressao) return structuredClone(tem.valor) as Valor;
    let carga = carregando.get(nome) as Promise<Valor> | undefined;
    if (!carga) {
      carga = (deps.base[nome]() as Promise<Valor>)
        .then((valor) => {
          guardado.set(nome, { impressao, valor });
          return valor;
        })
        .finally(() => carregando.delete(nome));
      carregando.set(nome, carga);
    }
    return structuredClone(await carga);
  }

  const leitores = Object.fromEntries(
    (Object.keys(LEITORES) as Leitor[]).map((nome) => [nome, () => ler(nome)]),
  ) as unknown as LeituraDoStore;

  return {
    ...leitores,
    async versao() {
      await conferir();
      return versao;
    },
  };
}

/** Local: o sinal cobre tudo, a conferência por tempo é rede de segurança. Hospedado: não há sinal. */
function prazoDeConferencia(): number {
  return process.env.VERCEL ? 60_000 : 30 * 60_000;
}

// No globalThis: o `next dev` recarrega módulos a cada edição e a memória sobrevive a isso.
const processo = globalThis as typeof globalThis & { __outboundLeitura?: { url: string; leitura: LeituraComMemoria } };

/** A leitura com memória deste processo. Só existe com banco (`OUTBOUND_DATABASE_URL`). */
export function abrirLeitura(): LeituraComMemoria {
  const url = databaseUrl();
  if (!url) throw new Error("OUTBOUND_DATABASE_URL não definida.");
  if (processo.__outboundLeitura?.url !== url) {
    const dir = outboundDir();
    processo.__outboundLeitura = {
      url,
      leitura: criarLeitura({
        base: openStore(),
        impressoes: () => impressoesDoBanco(getSqlClient()),
        lerSinal: () => lerSinal(dir),
        conferirAposMs: prazoDeConferencia(),
        economia: () => situacaoDaCota(usoDoMes(dir).bytes, cotaEmBytes()) === "economia",
      }),
    };
  }
  return processo.__outboundLeitura.leitura;
}

/** Para telas: com banco, a leitura com memória; sem banco, os arquivos locais (ler arquivo não custa). */
export function storeDeLeitura(): LeituraDoStore {
  return databaseUrl() ? abrirLeitura() : openStore();
}
