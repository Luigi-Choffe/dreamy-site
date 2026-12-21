import type { Ensinamento } from "./ensinar-core";
import type { TemporadaDoc } from "./temporada";
import fs from "node:fs/promises";
import { readFileSync, unlinkSync } from "node:fs";
import { hostname } from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import { setDefaultResultOrder } from "node:dns";
import { logger } from "../observability/logger";
import { comSinalDeMudanca, ehGravacao, tocarSinal } from "./sinal-de-mudanca";
import { createNeonSqlClient, type SqlClient } from "./sql";
import { comMedidor, registrarUso } from "./uso-do-banco";
import { DEFAULT_STATE, LOCK_STALE_MS, LOCK_WAIT_MS, normalizeEmail } from "./store-common";
import { acquireDbLock, createPgStore, releaseDbLock, renewDbLock } from "./store-pg";
import type {
  AgentActivity,
  AiBriefing,
  CaixaEstado,
  CampaignRuntime,
  Company,
  Contact,
  CrmNote,
  CrmTask,
  Deal,
  Demand,
  Enrollment,
  ImportBatch,
  InboxItem,
  Letter,
  OutboundEvent,
  OutboundState,
  Pesquisa,
  Reply,
  SendRecord,
  Suppression,
  WorkspaceSettings,
} from "./types";

export { DEFAULT_STATE, normalizeEmail };

/**
 * Store do outbound. Duas implementações com a MESMA semântica (coleções lidas e
 * gravadas inteiras):
 * - arquivos JSON em `.outbound/` (ADR-019) — dev, demo e operação sem banco;
 * - Postgres (ADR-023) quando `OUTBOUND_DATABASE_URL` existe — plataforma
 *   hospedada: o console na Vercel e os CLIs na máquina do operador compartilham
 *   o mesmo banco.
 * `openStore()` sem argumento escolhe pela env; `openStore(dir)` força arquivos
 * (demo, backups, testes).
 */

const COLLECTIONS = {
  contacts: "contacts.json",
  companies: "companies.json",
  campaigns: "campaigns.json",
  enrollments: "enrollments.json",
  sends: "sends.json",
  suppressions: "suppressions.json",
  replies: "replies.json",
  imports: "imports.json",
  deals: "deals.json",
  notes: "notes.json",
  tasks: "tasks.json",
  demands: "demands.json",
  agentActivities: "agent-activities.json",
  briefings: "briefings.json",
  settings: "settings.json",
  letters: "letters.json",
  inbox: "inbox.json",
  caixa: "caixa.json",
  pesquisas: "pesquisas.json",
  ensinamentos: "ensinamentos.json",
  temporadas: "temporadas.json",
} as const;

type CollectionName = keyof typeof COLLECTIONS;

const EVENTS_FILE = "events.jsonl";
const STATE_FILE = "config.json";

export function outboundDir(): string {
  return process.env.OUTBOUND_STORE_DIR?.trim() || path.join(process.cwd(), ".outbound");
}

export function databaseUrl(): string | null {
  return process.env.OUTBOUND_DATABASE_URL?.trim() || null;
}

export function newId(): string {
  return randomUUID();
}

async function readJson<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await fs.readFile(file, "utf8");
    return JSON.parse(raw) as T;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return fallback;
    throw err;
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(value, null, 2) + "\n", "utf8");
  await fs.rename(tmp, file);
}

export interface OutboundStore {
  /** Diretório LOCAL (snapshots de plano, relatórios). No Postgres continua sendo local. */
  readonly dir: string;

  contacts(): Promise<Contact[]>;
  saveContacts(rows: Contact[]): Promise<void>;
  contactByEmail(email: string): Promise<Contact | undefined>;

  companies(): Promise<Company[]>;
  saveCompanies(rows: Company[]): Promise<void>;

  campaignRuntimes(): Promise<CampaignRuntime[]>;
  saveCampaignRuntimes(rows: CampaignRuntime[]): Promise<void>;

  enrollments(): Promise<Enrollment[]>;
  saveEnrollments(rows: Enrollment[]): Promise<void>;

  sends(): Promise<SendRecord[]>;
  saveSends(rows: SendRecord[]): Promise<void>;
  /**
   * Grava UM registro de envio (insere ou substitui pelo `id`), sem regravar a
   * coleção: quem perdeu o lock no meio de uma seção não apaga o que outro
   * processo gravou (auditoria de 2026-12-09, I5).
   */
  upsertSend(row: SendRecord): Promise<void>;

  suppressions(): Promise<Suppression[]>;
  isSuppressed(email: string): Promise<boolean>;
  /** Idempotente: suprimir e-mail já suprimido não duplica. Retorna true se adicionou. */
  suppress(entry: Omit<Suppression, "createdAt">): Promise<boolean>;

  replies(): Promise<Reply[]>;
  saveReplies(rows: Reply[]): Promise<void>;

  imports(): Promise<ImportBatch[]>;
  saveImports(rows: ImportBatch[]): Promise<void>;

  /* CRM piloto (aditivo; o motor de envio nunca lê estas coleções) */
  deals(): Promise<Deal[]>;
  saveDeals(rows: Deal[]): Promise<void>;
  notes(): Promise<CrmNote[]>;
  saveNotes(rows: CrmNote[]): Promise<void>;
  tasks(): Promise<CrmTask[]>;
  saveTasks(rows: CrmTask[]): Promise<void>;
  demands(): Promise<Demand[]>;
  saveDemands(rows: Demand[]): Promise<void>;
  agentActivities(): Promise<AgentActivity[]>;
  saveAgentActivities(rows: AgentActivity[]): Promise<void>;
  /** Acrescenta UMA atividade ao fim do diário, sem reler nem regravar a coleção. */
  appendAgentActivity(row: AgentActivity): Promise<void>;
  briefings(): Promise<AiBriefing[]>;
  saveBriefings(rows: AiBriefing[]): Promise<void>;
  /** Singleton: lista com 0 ou 1 documento (id "workspace"). */
  workspaceSettings(): Promise<WorkspaceSettings[]>;
  saveWorkspaceSettings(rows: WorkspaceSettings[]): Promise<void>;

  /* Carta única por lead (PRD-PROSPECT §6; aditivo: o motor de envio nunca lê esta coleção) */
  letters(): Promise<Letter[]>;
  saveLetters(rows: Letter[]): Promise<void>;

  /* Caixa lida por IMAP (PRD-PROSPECT §6.6; aditivo: o motor de envio nunca lê estas coleções) */
  inbox(): Promise<InboxItem[]>;
  saveInbox(rows: InboxItem[]): Promise<void>;
  /** Singleton: lista com 0 ou 1 documento (id "caixa") com os cursores do vigia. */
  caixaEstado(): Promise<CaixaEstado[]>;
  saveCaixaEstado(rows: CaixaEstado[]): Promise<void>;

  /* Pesquisa da empresa, um documento por domínio (PRD-PROSPECT §14.3; aditivo: o motor de envio nunca lê) */
  pesquisas(): Promise<Pesquisa[]>;
  savePesquisas(rows: Pesquisa[]): Promise<void>;
  /* Ensinamentos do console aos agentes (etapa 5 do Aquário; aditivo: o motor de envio nunca lê) */
  ensinamentos(): Promise<Ensinamento[]>;
  saveEnsinamentos(rows: Ensinamento[]): Promise<void>;

  /* Temporada da Alicia no Calibrador (experiência; nunca lida pela calibragem nem pelo motor) */
  temporadas(): Promise<TemporadaDoc[]>;
  saveTemporadas(rows: TemporadaDoc[]): Promise<void>;

  events(): Promise<OutboundEvent[]>;
  /** Append-only com dedupe por sourceKey. Retorna true se registrou. */
  appendEvent(event: Omit<OutboundEvent, "id" | "recordedAt">): Promise<boolean>;

  state(): Promise<OutboundState>;
  saveState(state: OutboundState): Promise<void>;
}

/** Store em arquivos JSON (sempre local). */
export function openFileStore(dir = outboundDir()): OutboundStore {
  const file = (name: string) => path.join(dir, name);
  const collection = <T>(name: CollectionName) => readJson<T[]>(file(COLLECTIONS[name]), []);
  const saveCollection = (name: CollectionName, rows: unknown[]) => writeJsonAtomic(file(COLLECTIONS[name]), rows);

  let eventKeys: Set<string> | null = null;

  async function readEvents(): Promise<OutboundEvent[]> {
    try {
      const raw = await fs.readFile(file(EVENTS_FILE), "utf8");
      return raw
        .split("\n")
        .filter((line) => line.trim().length > 0)
        .map((line) => JSON.parse(line) as OutboundEvent);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw err;
    }
  }

  return {
    dir,

    contacts: () => collection<Contact>("contacts"),
    saveContacts: (rows) => saveCollection("contacts", rows),
    async contactByEmail(email) {
      const normalized = normalizeEmail(email);
      const rows = await collection<Contact>("contacts");
      return rows.find((c) => c.email === normalized);
    },

    companies: () => collection<Company>("companies"),
    saveCompanies: (rows) => saveCollection("companies", rows),

    campaignRuntimes: () => collection<CampaignRuntime>("campaigns"),
    saveCampaignRuntimes: (rows) => saveCollection("campaigns", rows),

    enrollments: () => collection<Enrollment>("enrollments"),
    saveEnrollments: (rows) => saveCollection("enrollments", rows),

    sends: () => collection<SendRecord>("sends"),
    saveSends: (rows) => saveCollection("sends", rows),
    async upsertSend(row) {
      const rows = await collection<SendRecord>("sends");
      const i = rows.findIndex((s) => s.id === row.id);
      if (i === -1) rows.push(row);
      else rows[i] = row;
      await saveCollection("sends", rows);
    },

    suppressions: () => collection<Suppression>("suppressions"),
    async isSuppressed(email) {
      const rows = await collection<Suppression>("suppressions");
      const normalized = normalizeEmail(email);
      return rows.some((s) => s.email === normalized);
    },
    async suppress(entry) {
      const rows = await collection<Suppression>("suppressions");
      const email = normalizeEmail(entry.email);
      if (rows.some((s) => s.email === email)) return false;
      rows.push({ ...entry, email, createdAt: new Date().toISOString() });
      await saveCollection("suppressions", rows);
      return true;
    },

    replies: () => collection<Reply>("replies"),
    saveReplies: (rows) => saveCollection("replies", rows),

    imports: () => collection<ImportBatch>("imports"),
    saveImports: (rows) => saveCollection("imports", rows),

    deals: () => collection<Deal>("deals"),
    saveDeals: (rows) => saveCollection("deals", rows),
    notes: () => collection<CrmNote>("notes"),
    saveNotes: (rows) => saveCollection("notes", rows),
    tasks: () => collection<CrmTask>("tasks"),
    saveTasks: (rows) => saveCollection("tasks", rows),
    demands: () => collection<Demand>("demands"),
    saveDemands: (rows) => saveCollection("demands", rows),
    agentActivities: () => collection<AgentActivity>("agentActivities"),
    saveAgentActivities: (rows) => saveCollection("agentActivities", rows),
    async appendAgentActivity(row) {
      // Em arquivo não há linha solta: lê e regrava (ler arquivo não custa).
      await saveCollection("agentActivities", [...(await collection<AgentActivity>("agentActivities")), row]);
    },
    briefings: () => collection<AiBriefing>("briefings"),
    saveBriefings: (rows) => saveCollection("briefings", rows),
    workspaceSettings: () => collection<WorkspaceSettings>("settings"),
    saveWorkspaceSettings: (rows) => saveCollection("settings", rows),
    letters: () => collection<Letter>("letters"),
    saveLetters: (rows) => saveCollection("letters", rows),
    inbox: () => collection<InboxItem>("inbox"),
    saveInbox: (rows) => saveCollection("inbox", rows),
    caixaEstado: () => collection<CaixaEstado>("caixa"),
    saveCaixaEstado: (rows) => saveCollection("caixa", rows),
    pesquisas: () => collection<Pesquisa>("pesquisas"),
    savePesquisas: (rows) => saveCollection("pesquisas", rows),
    ensinamentos: () => collection<Ensinamento>("ensinamentos"),
    saveEnsinamentos: (rows) => saveCollection("ensinamentos", rows),
    temporadas: () => collection<TemporadaDoc>("temporadas"),
    saveTemporadas: (rows) => saveCollection("temporadas", rows),

    events: readEvents,
    async appendEvent(event) {
      if (eventKeys === null) {
        eventKeys = new Set((await readEvents()).map((e) => e.sourceKey));
      }
      if (eventKeys.has(event.sourceKey)) return false;
      eventKeys.add(event.sourceKey);
      const full: OutboundEvent = { ...event, id: newId(), recordedAt: new Date().toISOString() };
      await fs.mkdir(dir, { recursive: true });
      await fs.appendFile(file(EVENTS_FILE), JSON.stringify(full) + "\n", "utf8");
      return true;
    },

    state: () => readJson<OutboundState>(file(STATE_FILE), DEFAULT_STATE),
    saveState: (state) => writeJsonAtomic(file(STATE_FILE), state),
  };
}

let sharedSqlClient: SqlClient | null = null;
let sharedSqlUrl: string | null = null;

/** Cliente SQL compartilhado do processo (Neon via HTTP — sem pool para gerenciar). */
export function getSqlClient(): SqlClient {
  const url = databaseUrl();
  if (!url) throw new Error("OUTBOUND_DATABASE_URL não definida.");
  if (!sharedSqlClient || sharedSqlUrl !== url) {
    // Falha #19 (2026-10-20): o host do Neon tem AAAA e o Node tentava IPv6
    // primeiro; nesta rede o caminho IPv6 até o Neon estourava o connect timeout
    // do fetch (UND_ERR_CONNECT_TIMEOUT) e TODO ciclo abortava no sync, enquanto
    // o IPv4 conectava normal. IPv4 primeiro, em processo, para não depender de
    // NODE_OPTIONS da máquina (o mesmo vale na Vercel, sem efeito colateral).
    try {
      setDefaultResultOrder("ipv4first");
    } catch {
      // runtime sem node:dns configurável (edge): segue a ordem padrão
    }
    // Toda gravação toca o sinal local: quem só lê fica sabendo sem consultar o banco (sinal-de-mudanca.ts).
    const dir = outboundDir();
    // E toda leitura entra no medidor do mês (uso-do-banco.ts): a cota do plano gratuito não estoura no escuro.
    const medido = comMedidor(createNeonSqlClient(url), (bytes) => registrarUso(dir, bytes));
    // Quem perdeu o lock no meio do trabalho (prazo vencido, outro comando assumiu) não grava mais nada.
    sharedSqlClient = comGuardaDoLock(comSinalDeMudanca(medido, () => tocarSinal(dir)));
    sharedSqlUrl = url;
  }
  return sharedSqlClient;
}

/**
 * Store padrão: `dir` explícito força arquivos (demo, backup); sem `dir`, usa o
 * Postgres se `OUTBOUND_DATABASE_URL` existir, senão arquivos em `.outbound/`.
 */
export function openStore(dir?: string): OutboundStore {
  if (dir) return openFileStore(dir);
  if (databaseUrl()) return createPgStore(getSqlClient(), outboundDir());
  return openFileStore(outboundDir());
}

/**
 * Lock de processo para os CLIs e actions mutantes: o store faz read-modify-write
 * de coleções inteiras, então dois comandos simultâneos perderiam atualizações.
 * Arquivos: lockfile em `.outbound/.lock`. Postgres: linha em `outbound_locks`
 * com TTL — mesma semântica (lock órfão > 10 min é roubado).
 */
export async function runExclusive<T>(label: string, fn: () => Promise<T>, dirOverride?: string): Promise<T> {
  try {
    process.loadEnvFile(".env.local"); // OUTBOUND_STORE_DIR/OUTBOUND_DATABASE_URL podem vir do .env.local
  } catch {
    // sem .env.local — vale a env do shell
  }
  if (!dirOverride && databaseUrl()) return runExclusiveDb(label, fn);
  return runExclusiveFile(label, fn, dirOverride ?? outboundDir());
}

/** Backoff do retry de release: o Neon via HTTP tem falha transitória com alguma frequência. */
const LOCK_RELEASE_RETRY_DELAYS_MS: readonly number[] = [250, 500, 1000];

/**
 * Release confiável do lock distribuído. Uma falha transitória de rede aqui era
 * engolida em silêncio e deixava o lock órfão por LOCK_STALE_MS (10 min),
 * bloqueando todo comando seguinte. Tenta de novo com backoff curto; se ainda
 * falhar, registra aviso e NUNCA lança: o resultado da operação protegida não
 * pode ser perdido por falha de release (estamos num finally).
 */
export async function releaseDbLockReliably(
  client: SqlClient,
  name: string,
  holder: string,
  delaysMs: readonly number[] = LOCK_RELEASE_RETRY_DELAYS_MS,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await releaseDbLock(client, name, holder);
      return;
    } catch (err) {
      const delay = delaysMs[attempt];
      if (delay === undefined) {
        logger.warn("outbound.lock.release_falhou", {
          lock: name,
          holder,
          tentativas: attempt + 1,
          error: err instanceof Error ? `${err.name}: ${err.message}` : String(err),
        });
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0); // sinal 0 = só checa existência (funciona em Windows e POSIX)
    return true;
  } catch (err) {
    // EPERM: o processo existe mas não temos permissão — tratamos como vivo.
    // Qualquer outro erro (ESRCH): não há processo com esse pid.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Segunda linha de defesa contra lock órfão: se o holder atual é
 * "<host>:<pid>:<sufixo>" desta MESMA máquina e o pid não existe mais (o caso
 * clássico é CLI que morreu ou saiu por process.exit(), que pula o finally),
 * remove a linha. O DELETE é condicionado ao holder lido — se outro processo
 * pegou o lock nesse meio-tempo, vira no-op. Reuso de pid só causa falso
 * "vivo" (seguro: espera o TTL, como hoje); falso "morto" exigiria outra
 * máquina com o mesmo hostname, por isso a defesa fica DESLIGADA em serverless
 * (VERCEL), onde hostname/pid não identificam um processo observável.
 */
export async function stealDeadLocalDbLock(
  client: SqlClient,
  name: string,
  opts: { isAlive?: (pid: number) => boolean } = {},
): Promise<boolean> {
  if (process.env.VERCEL) return false;
  const rows = await client.query<{ holder: string }>("SELECT holder FROM outbound_locks WHERE name = $1", [name]);
  const current = rows[0]?.holder;
  if (!current) return false;
  const [host, pidRaw] = current.split(":");
  const pid = Number(pidRaw);
  if (host !== hostname() || !Number.isInteger(pid) || pid <= 0) return false;
  if ((opts.isAlive ?? isPidAlive)(pid)) return false;
  await client.query("DELETE FROM outbound_locks WHERE name = $1 AND holder = $2", [name, current]);
  logger.warn("outbound.lock.orfao_removido", { lock: name, holder: current });
  return true;
}

/** De quanto em quanto tempo o dono renova o prazo do lock enquanto trabalha. */
export const LOCK_RENEW_MS = 2 * 60_000;

/** O lock que protege o trabalho em curso NESTA cadeia assíncrona (quem está dentro de `runExclusive`). */
interface LockEmUso {
  holder: string;
  /** O prazo venceu e outro comando assumiu (ou não deu para renovar até o prazo acabar). */
  perdido: boolean;
}
const lockEmUso = new AsyncLocalStorage<LockEmUso>();

/** Erro de quem tentou gravar depois de perder o lock: a foto que ele tem em memória pode estar velha. */
export class LockPerdido extends Error {
  constructor() {
    super(
      'o lock "outbound" venceu durante o trabalho e outro comando pode ter gravado: nada mais foi gravado por este. Rode o comando de novo.',
    );
    this.name = "LockPerdido";
  }
}

/**
 * O mesmo cliente SQL, recusando GRAVAÇÃO de quem está dentro de `runExclusive` e perdeu o lock. Sem
 * isto, um comando lento (rede dentro do lock) voltava depois de 10 min e regravava a coleção inteira com
 * a foto de antes, por cima do que o comando seguinte tinha gravado.
 */
export function comGuardaDoLock(client: SqlClient): SqlClient {
  const conferir = (ehEscrita: boolean) => {
    if (ehEscrita && lockEmUso.getStore()?.perdido) throw new LockPerdido();
  };
  return {
    async query<T>(text: string, params?: unknown[]): Promise<T[]> {
      conferir(ehGravacao(text));
      return client.query<T>(text, params);
    },
    async transaction(statements) {
      conferir(statements.some((s) => ehGravacao(s.text)));
      return client.transaction(statements);
    },
  };
}

/**
 * Roda `fn` com o lock já pego, renovando o prazo a cada `renovarMs`. Se a renovação descobre que o lock
 * não é mais deste dono, ou se não consegue renovar até o prazo acabar, o lock fica marcado como perdido e
 * as gravações seguintes de `fn` são recusadas (`comGuardaDoLock`).
 */
export async function comLockRenovado<T>(
  client: SqlClient,
  name: string,
  holder: string,
  fn: () => Promise<T>,
  opts: { ttlMs?: number; renovarMs?: number; agora?: () => number } = {},
): Promise<T> {
  const ttlMs = opts.ttlMs ?? LOCK_STALE_MS;
  const agora = opts.agora ?? Date.now;
  const estado: LockEmUso = { holder, perdido: false };
  let renovadoEm = agora();
  let renovando = false;
  const relogio = setInterval(() => {
    if (renovando || estado.perdido) return;
    renovando = true;
    renewDbLock(client, name, holder, ttlMs)
      .then((meu) => {
        if (meu) renovadoEm = agora();
        else estado.perdido = true;
      })
      .catch(() => {
        // Rede fora: tenta de novo na próxima volta. Passado o prazo sem renovar, o lock já pode ser de outro.
        if (agora() - renovadoEm >= ttlMs) estado.perdido = true;
      })
      .finally(() => {
        renovando = false;
        if (estado.perdido) logger.warn("outbound.lock.perdido", { lock: name, holder });
      });
  }, opts.renovarMs ?? LOCK_RENEW_MS);
  // O relógio não segura o processo aberto (CLI que termina sai normalmente).
  relogio.unref?.();
  try {
    return await lockEmUso.run(estado, fn);
  } finally {
    clearInterval(relogio);
  }
}

async function runExclusiveDb<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const client = getSqlClient();
  const holder = `${hostname()}:${process.pid}:${randomUUID().slice(0, 8)}`;
  const started = Date.now();
  while (!(await acquireDbLock(client, "outbound", holder, LOCK_STALE_MS))) {
    if (Date.now() - started > LOCK_WAIT_MS) {
      throw new Error(
        `outro comando outbound está rodando (${label}: lock "outbound" ocupado no banco) — aguarde terminar`,
      );
    }
    // Lock órfão de processo morto desta máquina? Remove e tenta de novo já.
    if (await stealDeadLocalDbLock(client, "outbound").catch(() => false)) continue;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  try {
    return await comLockRenovado(client, "outbound", holder, fn);
  } finally {
    await releaseDbLockReliably(client, "outbound", holder);
  }
}

/** O token gravado no arquivo de lock, ou null se o arquivo sumiu ou não é legível. */
function tokenDoLockSync(lockPath: string): string | null {
  try {
    const lido = JSON.parse(readFileSync(lockPath, "utf8")) as { token?: unknown };
    return typeof lido.token === "string" ? lido.token : null;
  } catch {
    return null;
  }
}

/**
 * Tira do caminho um lock VENCIDO. O roubo é por `rename`, que é atômico: de dois processos que viram o
 * mesmo lock vencido, só um consegue levá-lo (antes os dois apagavam "o lock vencido" e o segundo apagava
 * o lock NOVO do primeiro). Quem levou confere a idade do que tem na mão: se era um lock novo (criado
 * entre a conferência e o roubo), devolve.
 */
async function roubarLockVencido(lockPath: string, token: string): Promise<void> {
  const roubado = `${lockPath}.${token}.vencido`;
  try {
    await fs.rename(lockPath, roubado);
  } catch {
    return; // outro processo levou primeiro (ou o dono liberou)
  }
  try {
    const stat = await fs.stat(roubado);
    if (Date.now() - stat.mtimeMs <= LOCK_STALE_MS) {
      // `link` falha se já existe outro lock no lugar: aí não há o que devolver.
      await fs.link(roubado, lockPath).catch(() => {});
    }
  } catch {
    // sumiu da nossa mão: nada a fazer
  }
  await fs.unlink(roubado).catch(() => {});
}

async function runExclusiveFile<T>(label: string, fn: () => Promise<T>, dir: string): Promise<T> {
  const lockPath = path.join(dir, ".lock");
  await fs.mkdir(dir, { recursive: true });
  const started = Date.now();
  // O token diz de quem é o lock: a liberação e a renovação só mexem no arquivo que tem o NOSSO token.
  const token = randomUUID();
  for (;;) {
    try {
      const handle = await fs.open(lockPath, "wx");
      await handle.writeFile(
        JSON.stringify({ pid: process.pid, label, at: new Date().toISOString(), token }) + "\n",
        "utf8",
      );
      await handle.close();
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      try {
        const stat = await fs.stat(lockPath);
        if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
          await roubarLockVencido(lockPath, token);
          continue;
        }
      } catch {
        continue; // lock sumiu entre o open e o stat — tente de novo
      }
      if (Date.now() - started > LOCK_WAIT_MS) {
        throw new Error(
          `outro comando outbound está rodando (lock em ${lockPath}) — aguarde terminar; se tiver certeza de que não há outro processo, apague o arquivo de lock`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  // CLIs usam process.exit() em caminhos de erro — isso pula o finally, então a
  // limpeza do lock também fica registrada no evento "exit" (síncrono).
  const releaseOnExit = () => {
    try {
      // Só o NOSSO lock: se ele venceu e outro processo assumiu, o arquivo é dele.
      if (tokenDoLockSync(lockPath) === token) unlinkSync(lockPath);
    } catch {
      // já liberado
    }
  };
  process.once("exit", releaseOnExit);
  // O lock de arquivo vence pela idade (10 min): quem ainda trabalha renova a data a cada 2 min.
  const relogio = setInterval(() => {
    if (tokenDoLockSync(lockPath) !== token) {
      logger.warn("outbound.lock.perdido", { lock: "arquivo", label });
      return;
    }
    const agora = new Date();
    void fs.utimes(lockPath, agora, agora).catch(() => {});
  }, LOCK_RENEW_MS);
  relogio.unref?.();
  try {
    return await fn();
  } finally {
    clearInterval(relogio);
    process.removeListener("exit", releaseOnExit);
    releaseOnExit();
  }
}
