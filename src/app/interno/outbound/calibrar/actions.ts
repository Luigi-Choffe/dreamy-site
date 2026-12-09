"use server";

import { logger } from "@/lib/observability/logger";
import { requireSession } from "@/lib/outbound/auth";
import {
  aplicarAvaliacoes,
  validarAvaliador,
  validarOperacoes,
  type OperacaoDeAvaliacao,
} from "@/lib/outbound/calibragem";
import { openStore, runExclusive } from "@/lib/outbound/store";
import { demoDir } from "../data";

/**
 * Server Action do Calibrador (PRD-PROSPECT §12). Mesmo contrato das actions do
 * CRM: sessão obrigatória ANTES do lock, demo opera em `.outbound-demo/`, mutação
 * curta sob `runExclusive`. Só grava a nota do avaliador (`avaliacoes[avaliador]`,
 * e `avaliacao` quando é o Luigi) na coleção `letters`: não muda
 * status de carta, não toca enrollments nem sends e não envia nada.
 *
 * Duas diferenças de propósito em relação a `withCrmContext`:
 * - NÃO chama `revalidatePath`: a tela é otimista e avança no navegador. Revalidar
 *   faria cada nota esperar a releitura do banco (de 4 a 49 s no Neon).
 * - devolve o erro no retorno em vez de lançar: em produção um throw de Server
 *   Action chega mascarado, e a tela precisa da mensagem real para avisar.
 */

export interface ResultadoDaGravacao {
  ok: boolean;
  /** Mensagem acionável em pt-BR quando `ok` é false. */
  error?: string;
  /**
   * Com `ok` false: vale tentar de novo com os mesmos dados (banco ocupado ou fora do ar)?
   * Falso quando o pedido em si está errado: repetir daria o mesmo erro.
   */
  retentavel?: boolean;
  gravadas: number;
  desfeitas: number;
  /** Cartas que não existem mais no store (lote reimportado enquanto a tela estava aberta). */
  naoEncontradas: string[];
}

function requiredString(formData: FormData, name: string): string {
  const value = formData.get(name);
  if (typeof value !== "string" || value.trim() === "") throw new Error(`Campo obrigatório ausente: ${name}.`);
  return value.trim();
}

function isNextControlFlow(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "digest" in err &&
    String((err as { digest: unknown }).digest).startsWith("NEXT_")
  );
}

/**
 * Grava (ou desfaz) uma leva de avaliações. `operacoes` é um JSON com a lista
 * `[{ letterId, avaliacao | null }]`: a tela acumula as notas dadas enquanto a
 * gravação anterior ainda está indo e manda todas de uma vez.
 */
export async function gravarAvaliacoesAction(formData: FormData): Promise<ResultadoDaGravacao> {
  // Aberta pela rede local junto com a tela (rede-local.ts): grava só avaliação, nunca envia.
  const session = await requireSession({ rede: true });
  const vazio = { gravadas: 0, desfeitas: 0, naoEncontradas: [] };
  let operacoes: OperacaoDeAvaliacao[];
  let avaliador: string;
  try {
    const bruto = formData.get("avaliador");
    avaliador = validarAvaliador(typeof bruto === "string" ? bruto : undefined);
    let json: unknown;
    try {
      json = JSON.parse(requiredString(formData, "operacoes"));
    } catch (err) {
      if (err instanceof SyntaxError) throw new Error("As avaliações chegaram fora do formato. Recarregue a página.");
      throw err;
    }
    operacoes = validarOperacoes(json);
  } catch (err) {
    return {
      ok: false,
      retentavel: false,
      error: err instanceof Error ? err.message : "As avaliações chegaram fora do formato. Recarregue a página.",
      ...vazio,
    };
  }
  try {
    const isDemo = formData.get("demo") === "1";
    const dir = isDemo ? demoDir() : undefined;
    const resultado = await runExclusive(
      "calibrar",
      async () => {
        const store = dir ? openStore(dir) : openStore();
        const aplicadas = aplicarAvaliacoes(await store.letters(), operacoes, {
          por: session.email,
          em: new Date().toISOString(),
          avaliador,
        });
        if (aplicadas.gravadas.length + aplicadas.desfeitas.length > 0) await store.saveLetters(aplicadas.rows);
        return aplicadas;
      },
      dir,
    );
    logger.info("outbound.calibrar.avaliar", {
      isDemo,
      gravadas: resultado.gravadas.length,
      desfeitas: resultado.desfeitas.length,
      naoEncontradas: resultado.naoEncontradas.length,
    });
    return {
      ok: true,
      gravadas: resultado.gravadas.length,
      desfeitas: resultado.desfeitas.length,
      naoEncontradas: resultado.naoEncontradas,
    };
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    logger.warn("outbound.calibrar.falhou", { error: err instanceof Error ? err.message : String(err) });
    return {
      ok: false,
      retentavel: true,
      error: err instanceof Error ? err.message : "Não deu para gravar agora. Tente de novo.",
      ...vazio,
    };
  }
}
