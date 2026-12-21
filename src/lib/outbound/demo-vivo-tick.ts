import fs from "node:fs/promises";
import path from "node:path";
import { logger } from "../observability/logger";
import type { EventoAoVivo } from "./ao-vivo-core";
import {
  ARQUIVO_DO_VIVO,
  deveTicar,
  eventosDasConversas,
  lerEstado,
  podeSimular,
  simularTick,
  type ColecaoDoDemo,
  type EstadoDoVivo,
  type MundoDoDemo,
  type Ocorrencia,
} from "./demo-vivo";
import { getOutboundEnv } from "./config";
import { dailyCap } from "./engine";
import { openFileStore, runExclusive, type OutboundStore } from "./store";

/**
 * O tick do DEMO VIVO com disco (a lógica é pura, em demo-vivo.ts). Chamado pelo
 * polling do console em demonstração: `POST /api/outbound/demo-vivo` e
 * `GET /api/outbound/ao-vivo?demo=1`. Barreiras, nesta ordem:
 *
 * 1. `podeSimular`: requisição de demo E diretório de demo (e nunca em produção).
 * 2. Store em ARQUIVO aberto no diretório recebido (`openFileStore(dir)`): o
 *    caminho do Postgres e o store real nem são considerados.
 * 3. Limite por tempo (`deveTicar`), relido DENTRO do lock: dez abas abertas
 *    rendem o mesmo ritmo que uma.
 * 4. Um tick por vez no processo, e nenhum enquanto outro comando segura o lock
 *    do demo (ex.: `pnpm outbound:demo` recriando tudo): pula em vez de esperar.
 *
 * Mutação curta sob `runExclusive` no diretório do demo; nenhuma rede.
 */

export interface ResultadoDoTickNoDisco {
  ok: boolean;
  /** true quando este pedido aplicou um tick (o console recarrega). */
  mudou: boolean;
  /** Ticks já aplicados (o cliente compara para saber se precisa recarregar). */
  versao: number;
  motivo?: string;
  ocorrencias?: Ocorrencia[];
}

const guardado = globalThis as typeof globalThis & { __demoVivoEmCurso?: boolean };

async function lerArquivoDoEstado(dir: string): Promise<EstadoDoVivo> {
  try {
    return lerEstado(JSON.parse(await fs.readFile(path.join(dir, ARQUIVO_DO_VIVO), "utf8")));
  } catch {
    return lerEstado(null);
  }
}

async function gravarEstado(dir: string, estado: EstadoDoVivo): Promise<void> {
  const file = path.join(dir, ARQUIVO_DO_VIVO);
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(estado, null, 2) + "\n", "utf8");
  await fs.rename(tmp, file);
}

async function existe(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

async function lerMundo(store: OutboundStore): Promise<MundoDoDemo> {
  const [
    contacts,
    companies,
    letters,
    sends,
    inbox,
    replies,
    tasks,
    demands,
    deals,
    pesquisas,
    agentActivities,
    briefings,
  ] = await Promise.all([
    store.contacts(),
    store.companies(),
    store.letters(),
    store.sends(),
    store.inbox(),
    store.replies(),
    store.tasks(),
    store.demands(),
    store.deals(),
    store.pesquisas(),
    store.agentActivities(),
    store.briefings(),
  ]);
  return {
    contacts,
    companies,
    letters,
    sends,
    inbox,
    replies,
    tasks,
    demands,
    deals,
    pesquisas,
    agentActivities,
    briefings,
  };
}

const GRAVAR: Record<ColecaoDoDemo, (s: OutboundStore, m: MundoDoDemo) => Promise<void>> = {
  contacts: (s, m) => s.saveContacts(m.contacts),
  companies: (s, m) => s.saveCompanies(m.companies),
  letters: (s, m) => s.saveLetters(m.letters),
  sends: (s, m) => s.saveSends(m.sends),
  inbox: (s, m) => s.saveInbox(m.inbox),
  replies: (s, m) => s.saveReplies(m.replies),
  tasks: (s, m) => s.saveTasks(m.tasks),
  demands: (s, m) => s.saveDemands(m.demands),
  deals: (s, m) => s.saveDeals(m.deals),
  pesquisas: (s, m) => s.savePesquisas(m.pesquisas),
  agentActivities: (s, m) => s.saveAgentActivities(m.agentActivities),
  briefings: (s, m) => s.saveBriefings(m.briefings),
};

/** Um tick, se as guardas deixam e o prazo venceu. Nunca lança: falha vira `ok: false`. */
export async function tickDoDemo(p: { isDemo: boolean; dir: string; agora?: Date }): Promise<ResultadoDoTickNoDisco> {
  const guarda = podeSimular({ isDemo: p.isDemo, dir: p.dir });
  if (!guarda.ok) return { ok: false, mudou: false, versao: 0, motivo: guarda.motivo };
  const dir = path.resolve(p.dir);
  // Demo não semeado: nada para animar (o EmptyState das páginas pede `pnpm outbound:demo`).
  if (!(await existe(path.join(dir, "contacts.json")))) {
    return { ok: false, mudou: false, versao: 0, motivo: "rode pnpm outbound:demo para semear o demo" };
  }
  const antes = await lerArquivoDoEstado(dir);
  const agora = p.agora ?? new Date();
  if (!deveTicar(antes, agora)) return { ok: true, mudou: false, versao: antes.ticks };
  if (guardado.__demoVivoEmCurso || (await existe(path.join(dir, ".lock")))) {
    return { ok: true, mudou: false, versao: antes.ticks };
  }
  guardado.__demoVivoEmCurso = true;
  try {
    return await runExclusive(
      "demo-vivo",
      async () => {
        const estado = await lerArquivoDoEstado(dir);
        if (!deveTicar(estado, agora)) return { ok: true, mudou: false, versao: estado.ticks };
        const store = openFileStore(dir);
        // O simulador respeita o limite diário que a pílula "envios hoje" mostra (a mesma conta do console).
        const env = getOutboundEnv();
        const r = simularTick(await lerMundo(store), estado, agora, {
          limiteDeEnviosHoje: dailyCap(await store.state(), env, agora),
          utcOffset: env.utcOffset,
        });
        for (const k of r.mudou) await GRAVAR[k](store, r.mundo);
        await gravarEstado(dir, r.estado);
        return { ok: true, mudou: true, versao: r.estado.ticks, ocorrencias: r.ocorrencias };
      },
      dir,
    );
  } catch (err) {
    logger.warn("outbound.demo-vivo.tick_falhou", { error: err instanceof Error ? err.message : String(err) });
    return { ok: false, mudou: false, versao: antes.ticks, motivo: "o tick do demo falhou; o próximo tenta de novo" };
  } finally {
    guardado.__demoVivoEmCurso = false;
  }
}

/** Conversas do demo como eventos do Aquário. Só lê; fora do demo devolve vazio. */
export async function conversasDoDemo(p: { isDemo: boolean; dir: string }): Promise<EventoAoVivo[]> {
  if (!podeSimular(p).ok) return [];
  return eventosDasConversas(await lerArquivoDoEstado(path.resolve(p.dir)));
}
