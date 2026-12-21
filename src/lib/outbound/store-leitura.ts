import { gravacoesDoProcesso, lerSinal } from "./sinal-de-mudanca";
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
 * Três regras que não podem ceder (falha 22, 2026-12-21):
 * - o sinal local e as gravações DESTE processo sempre contam, em qualquer modo:
 *   o modo econômico só estica a conferência POR TEMPO (gravação vinda de fora);
 * - se a consulta das impressões falha com dado em memória, a leitura serve a
 *   memória, diz desde quando não confere (`situacao()`) e tenta de novo com recuo;
 * - uma carga em curso só é reaproveitada por quem conferiu a MESMA impressão.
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

/** O quanto dá para confiar no que a leitura está servindo agora. */
export interface SituacaoDaLeitura {
  /** Quando o banco foi conferido pela última vez com sucesso (0 = nunca). */
  conferidoEm: number;
  /** A última conferência falhou (banco fora, cota estourada): o que sai é a memória, sem conferir. */
  falha?: { desde: number; erro: string; proximaTentativaEm: number };
}

export interface LeituraComMemoria extends LeituraDoStore {
  /** Número que só muda quando algum conteúdo do banco mudou: chave para memória derivada. */
  versao(): Promise<number>;
  /**
   * A impressão digital de cada coleção, depois de conferir (chaves: o nome da coleção no banco,
   * `#events` e `#state`). Para quem guarda memória derivada POR COLEÇÃO e só refaz o que mudou.
   */
  impressoes(): Promise<ReadonlyMap<string, string>>;
  /** A próxima leitura confere o banco de qualquer jeito (quem desconfia que a memória está velha). */
  forcar(): void;
  /** Desde quando o dado não é conferido, e se a última conferência falhou. Não consulta nada. */
  situacao(): SituacaoDaLeitura;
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
   * Cota do mês quase no fim (uso-do-banco.ts)? Em modo econômico a conferência POR TEMPO
   * (a que procura gravação vinda de fora) passa de `conferirAposMs` para `PAUSA_ECONOMICA_MS`.
   * O sinal local e as gravações deste processo continuam valendo: ignorá-los fazia o vigia
   * triar com a base velha e perder resposta de prospect.
   */
  economia?: () => boolean;
  /**
   * Quantas gravações ESTE processo já fez no banco. Mudou desde a última conferência: não está
   * em dia, em qualquer modo. Cobre o hospedado, onde não há sinal gravável em disco.
   */
  gravacoes?: () => number;
  agora?: () => number;
}

/** Recuo entre tentativas quando a consulta das impressões falha: de 30 s a 15 min. */
const RECUO_MS = [30_000, 60_000, 2 * 60_000, 5 * 60_000, 15 * 60_000] as const;

function iguais(a: Map<string, string>, b: Map<string, string>): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

export function criarLeitura(deps: DepsDaLeitura): LeituraComMemoria {
  const agora = deps.agora ?? Date.now;
  const gravacoes = deps.gravacoes ?? (() => 0);
  const guardado = new Map<Leitor, { impressao: string; valor: unknown }>();
  const carregando = new Map<Leitor, { impressao: string; carga: Promise<unknown> }>();
  let impressoes = new Map<string, string>();
  let sinalVisto: string | null | undefined;
  let gravacoesVistas = 0;
  let conferidoEm = 0;
  let versao = 0;
  let forcado = false;
  let conferindo: Promise<void> | null = null;
  let falha: { desde: number; erro: string; tentativas: number; proximaTentativaEm: number } | null = null;

  const emDia = (sinal: string | null) => {
    if (sinalVisto === undefined || forcado) return false;
    // Alguém desta máquina (sinal) ou este processo (contador) gravou: nunca está em dia, em nenhum modo.
    if (sinal !== sinalVisto || gravacoes() !== gravacoesVistas) return false;
    const prazo = deps.economia?.() ? Math.max(PAUSA_ECONOMICA_MS, deps.conferirAposMs) : deps.conferirAposMs;
    return agora() - conferidoEm < prazo;
  };

  async function consultar(sinal: string | null, feitas: number): Promise<void> {
    const novas = await deps.impressoes();
    if (versao === 0 || !iguais(novas, impressoes)) versao += 1;
    impressoes = novas;
    // O sinal e o contador lidos ANTES da consulta: gravação que caiu no meio faz a próxima leitura conferir de novo.
    sinalVisto = sinal;
    gravacoesVistas = feitas;
    conferidoEm = agora();
    forcado = false;
    falha = null;
  }

  async function conferir(): Promise<void> {
    for (let volta = 0; volta < 3; volta += 1) {
      const sinal = await deps.lerSinal();
      if (emDia(sinal)) return;
      // O banco não respondeu há pouco e há memória para servir: espera o recuo antes de tentar de novo.
      if (falha && agora() < falha.proximaTentativaEm) return;
      conferindo ??= consultar(sinal, gravacoes())
        .catch((err: unknown) => {
          // Nunca conferiu: não há o que servir, o erro sobe. Já conferiu: serve a memória, marcada.
          if (sinalVisto === undefined) throw err;
          const tentativas = (falha?.tentativas ?? 0) + 1;
          const recuo = RECUO_MS[Math.min(tentativas, RECUO_MS.length) - 1] ?? 30_000;
          falha = {
            desde: falha?.desde ?? agora(),
            erro: err instanceof Error ? err.message : String(err),
            tentativas,
            proximaTentativaEm: agora() + recuo,
          };
        })
        .finally(() => {
          conferindo = null;
        });
      await conferindo;
      if (falha) return;
    }
  }

  async function ler<K extends Leitor>(nome: K): Promise<Awaited<ReturnType<OutboundStore[K]>>> {
    type Valor = Awaited<ReturnType<OutboundStore[K]>>;
    await conferir();
    // Quem forçou a conferência (o vigia, diante de uma mensagem suspeita) precisa do dado de agora:
    // se o banco não respondeu, a leitura falha em vez de servir a memória como se estivesse conferida.
    if (forcado && falha) throw new Error(`banco sem resposta na conferência forçada: ${falha.erro}`);
    const chave = LEITORES[nome];
    const impressao = impressoes.get(chave) ?? "";
    const tem = guardado.get(nome);
    // Cópia a cada leitura: quem recebe pode ordenar ou mexer sem estragar a memória dos outros.
    if (tem && tem.impressao === impressao) return structuredClone(tem.valor) as Valor;
    // Banco fora e a coleção está em memória (de uma impressão anterior): serve o que tem, sem conferir.
    if (tem && falha) return structuredClone(tem.valor) as Valor;
    // A carga em curso só serve a quem conferiu a MESMA impressão: quem conferiu depois de uma gravação
    // não pode receber a foto de antes dela.
    const emCurso = carregando.get(nome);
    let carga = emCurso?.impressao === impressao ? (emCurso.carga as Promise<Valor>) : undefined;
    if (!carga) {
      const minha: Promise<Valor> = (deps.base[nome]() as Promise<Valor>)
        .then((valor) => {
          // Só entra na memória se a impressão ainda é a de agora: uma carga antiga que termina depois
          // não passa por cima da mais nova.
          if ((impressoes.get(chave) ?? "") === impressao) guardado.set(nome, { impressao, valor });
          return valor;
        })
        .finally(() => {
          if (carregando.get(nome)?.carga === minha) carregando.delete(nome);
        });
      carga = minha;
      carregando.set(nome, { impressao, carga });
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
    async impressoes() {
      await conferir();
      if (forcado && falha) throw new Error(`banco sem resposta na conferência forçada: ${falha.erro}`);
      return impressoes;
    },
    forcar() {
      forcado = true;
      // Quem força quer o dado de agora: o recuo de uma falha anterior não segura esta tentativa.
      if (falha) falha = { ...falha, proximaTentativaEm: 0 };
    },
    situacao() {
      return {
        conferidoEm,
        ...(falha
          ? { falha: { desde: falha.desde, erro: falha.erro, proximaTentativaEm: falha.proximaTentativaEm } }
          : {}),
      };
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
        gravacoes: gravacoesDoProcesso,
      }),
    };
  }
  return processo.__outboundLeitura.leitura;
}

/** Para telas: com banco, a leitura com memória; sem banco, os arquivos locais (ler arquivo não custa). */
export function storeDeLeitura(): LeituraDoStore {
  return databaseUrl() ? abrirLeitura() : openStore();
}
