import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { esperaDeReconexao, type Pasta } from "./caixa-core";
import { ErroDaCaixaImap, IDLE_MAXIMO_MS, type ClienteDaCaixa } from "./caixa-imap";
import type { AvisoDeResposta, OpcoesDaPassada, ResultadoDaPassada } from "./caixa";

/**
 * Vigia permanente (`pnpm outbound:caixa watch`): fica conectado em IMAP IDLE e
 * roda uma passada assim que chega mensagem. Reconecta com espera crescente,
 * nunca derruba o processo por erro de uma passada e avisa o Luigi no Mac a
 * cada resposta de gente, SEM o texto da resposta.
 *
 * Tudo que toca o mundo (conexão, passada, espera, aviso, arquivo de batimento)
 * entra por `DepsDoVigia`, então o laço inteiro roda em teste com relógio falso.
 */

/** A pasta de spam não tem IDLE (só uma pasta fica aberta): é conferida neste intervalo, só para bounce. */
export const INTERVALO_DO_SPAM_MS = 10 * 60_000;
/** Quanto o relógio pode passar da espera do IDLE antes de o vigia concluir que a máquina dormiu. */
export const FOLGA_DE_SONO_MS = 60_000;

export interface DepsDoVigia {
  conectar: () => Promise<ClienteDaCaixa>;
  passar: (cliente: ClienteDaCaixa, opts: OpcoesDaPassada) => Promise<ResultadoDaPassada>;
  notificar: (aviso: AvisoDeResposta) => Promise<void>;
  /** Espera interrompível pelo sinal. */
  dormir: (ms: number, sinal: AbortSignal) => Promise<void>;
  agora: () => Date;
  log: (nivel: "info" | "warn", evento: string, campos?: Record<string, unknown>) => void;
  /** Grava o batimento local (arquivo em `.outbound/`). Falha aqui nunca pára o vigia. */
  batimento?: (estado: { conectado: boolean }) => Promise<void>;
  sinal: AbortSignal;
}

function codigoDoErro(err: unknown): string {
  if (err instanceof ErroDaCaixaImap) return `${err.tipo}:${err.codigo}`;
  // Mensagem de erro livre pode citar endereço: no log vai só o nome do erro.
  return err instanceof Error ? err.name : "erro";
}

/** O laço do vigia. Só retorna quando o sinal é abortado. */
export async function vigiar(deps: DepsDoVigia): Promise<void> {
  let tentativa = 0;
  const bater = async (conectado: boolean) => {
    try {
      await deps.batimento?.({ conectado });
    } catch {
      // arquivo de batimento é conveniência do `status`
    }
  };

  while (!deps.sinal.aborted) {
    let cliente: ClienteDaCaixa | null = null;
    let erro: unknown = null;
    try {
      cliente = await deps.conectar();
      deps.log("info", "outbound.caixa.conectado", {});
      let spamEm = 0;
      while (!deps.sinal.aborted) {
        const comSpam = deps.agora().getTime() - spamEm >= INTERVALO_DO_SPAM_MS;
        // A entrada é sempre a ÚLTIMA pasta aberta: é nela que o IDLE fica esperando.
        const pastas: Pasta[] = comSpam ? ["spam", "entrada"] : ["entrada"];
        try {
          const r = await deps.passar(cliente, { pastas });
          if (comSpam) spamEm = deps.agora().getTime();
          tentativa = 0;
          if (r.gravadas > 0 || r.falhas > 0 || r.recomecos.length > 0) {
            deps.log("info", "outbound.caixa.passada", {
              vistas: r.vistas,
              gravadas: r.gravadas,
              duplicadas: r.duplicadas,
              falhas: r.falhas,
              ...r.contagem,
              recomecos: r.recomecos.map((x) => `${x.pasta}:${x.motivo}`),
            });
          }
          for (const aviso of r.avisos) {
            try {
              await deps.notificar(aviso);
            } catch {
              deps.log("warn", "outbound.caixa.aviso_falhou", {});
            }
          }
        } catch (err) {
          if (err instanceof ErroDaCaixaImap) throw err;
          // Erro que não é da conexão (lock ocupado, banco fora do ar): a conexão fica, a passada repete.
          const espera = esperaDeReconexao(tentativa++);
          deps.log("warn", "outbound.caixa.passada_falhou", { erro: codigoDoErro(err), esperaSeg: espera / 1000 });
          await deps.dormir(espera, deps.sinal);
          continue;
        }
        await bater(true);
        const antes = deps.agora().getTime();
        const motivo = await cliente.esperar(IDLE_MAXIMO_MS, deps.sinal);
        if (motivo === "caiu") throw new ErroDaCaixaImap("conexao", "conexao_caiu", "A conexão com a caixa caiu.");
        // O relógio andou bem mais que a espera: o Mac dormiu, e a conexão antiga está morta sem avisar.
        if (deps.agora().getTime() - antes > IDLE_MAXIMO_MS + FOLGA_DE_SONO_MS && !deps.sinal.aborted) {
          throw new ErroDaCaixaImap("conexao", "maquina_dormiu", "A máquina dormiu: a conexão é refeita.");
        }
      }
    } catch (err) {
      erro = err;
    } finally {
      if (cliente) await cliente.fechar().catch(() => {});
    }
    if (deps.sinal.aborted) break;
    await bater(false);
    const loginRecusado = erro instanceof ErroDaCaixaImap && erro.tipo === "auth";
    const espera = esperaDeReconexao(tentativa++, loginRecusado);
    deps.log("warn", "outbound.caixa.reconectando", {
      motivo: codigoDoErro(erro),
      tentativa,
      esperaSeg: espera / 1000,
    });
    await deps.dormir(espera, deps.sinal);
  }
  await bater(false);
}

/** Espera que termina antes se o sinal abortar. */
export function dormirComSinal(ms: number, sinal: AbortSignal): Promise<void> {
  if (sinal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const fim = () => {
      clearTimeout(relogio);
      sinal.removeEventListener("abort", fim);
      resolve();
    };
    const relogio = setTimeout(fim, ms);
    sinal.addEventListener("abort", fim, { once: true });
  });
}

/* ─── Aviso local (macOS) ──────────────────────────────────────────────────── */

/** Texto curto para caber no aviso; tira quebra de linha e caractere de controle. */
function limpar(valor: string, max: number): string {
  const limpo = valor
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return limpo.length <= max ? limpo : `${limpo.slice(0, max - 1)}…`;
}

/**
 * O que aparece no aviso: primeiro nome e empresa. Nunca o texto da resposta,
 * nunca o e-mail.
 */
export function textoDoAviso(aviso: AvisoDeResposta): { titulo: string; texto: string } {
  const nome = limpar(aviso.primeiroNome, 40) || "Um contato";
  const empresa = limpar(aviso.empresa, 60);
  const quem = empresa ? `${nome} (${empresa})` : nome;
  if (aviso.tipo === "descadastro") {
    return { titulo: "Prospect: pedido de descadastro", texto: `${quem} pediu para sair. Supressão já aplicada.` };
  }
  return {
    titulo: "Prospect: resposta na caixa",
    texto: aviso.revisar ? `${quem} respondeu. Confira: pode ser pedido para sair.` : `${quem} respondeu.`,
  };
}

/** Texto como literal de AppleScript: barra e aspas escapadas (nome de contato vem de planilha, não é confiável). */
function literalAppleScript(valor: string): string {
  return `"${valor.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function scriptDoAviso(aviso: AvisoDeResposta): string {
  const { titulo, texto } = textoDoAviso(aviso);
  return `display notification ${literalAppleScript(texto)} with title ${literalAppleScript(titulo)}`;
}

/** Aviso do macOS via `osascript`, sem shell. Em outro sistema não faz nada. */
export function notificarNoMac(aviso: AvisoDeResposta): Promise<void> {
  if (process.platform !== "darwin") return Promise.resolve();
  return new Promise((resolve, reject) => {
    execFile("/usr/bin/osascript", ["-e", scriptDoAviso(aviso)], { timeout: 10_000 }, (err) => {
      if (err) reject(new Error("osascript falhou"));
      else resolve();
    });
  });
}

/* ─── Batimento local ──────────────────────────────────────────────────────── */

export const ARQUIVO_DO_VIGIA = "caixa-vigia.json";

export interface BatimentoDoVigia {
  pid: number;
  desde: string;
  conectado: boolean;
  /** Última passada concluída (ou última tentativa de reconexão). */
  batimentoEm: string;
}

export async function gravarBatimento(dir: string, dados: BatimentoDoVigia): Promise<void> {
  await fs.mkdir(dir, { recursive: true });
  const arquivo = path.join(dir, ARQUIVO_DO_VIGIA);
  const tmp = `${arquivo}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(dados, null, 2) + "\n", "utf8");
  await fs.rename(tmp, arquivo);
}

export async function lerBatimento(dir: string): Promise<BatimentoDoVigia | null> {
  try {
    const dados = JSON.parse(await fs.readFile(path.join(dir, ARQUIVO_DO_VIGIA), "utf8")) as Partial<BatimentoDoVigia>;
    if (typeof dados.pid !== "number" || typeof dados.batimentoEm !== "string") return null;
    return {
      pid: dados.pid,
      desde: typeof dados.desde === "string" ? dados.desde : dados.batimentoEm,
      conectado: dados.conectado === true,
      batimentoEm: dados.batimentoEm,
    };
  } catch {
    return null;
  }
}

function pidVivo(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

export type SituacaoDoVigia = "rodando" | "reconectando" | "parado";

/**
 * O vigia está rodando NESTA máquina? Vale o processo vivo com batimento recente
 * (duas janelas de IDLE). Processo vivo com batimento velho conta como parado:
 * pid reaproveitado por outro programa não engana o status.
 */
export function situacaoDoVigia(
  batimento: BatimentoDoVigia | null,
  agora: Date,
  vivo: (pid: number) => boolean = pidVivo,
): SituacaoDoVigia {
  if (!batimento || !vivo(batimento.pid)) return "parado";
  // Reconexão espera até 15 minutos (login recusado): a folga cobre isso.
  const idade = agora.getTime() - Date.parse(batimento.batimentoEm);
  if (Number.isNaN(idade) || idade > 20 * 60_000) return "parado";
  return batimento.conectado ? "rodando" : "reconectando";
}
