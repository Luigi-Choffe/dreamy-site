"use server";

import { logger } from "@/lib/observability/logger";
import { requireSession } from "@/lib/outbound/auth";
import {
  aplicarAvaliacoes,
  validarAvaliador,
  validarOperacoes,
  type OperacaoDeAvaliacao,
} from "@/lib/outbound/calibragem";
import {
  aplicarEscolhaRapida,
  validarOperacaoDeEscolha,
  type OperacaoDeEscolha,
} from "@/lib/outbound/calibragem-escolhas";
import { aplicarEscolhasDePar, validarOperacoesDePar, type OperacaoDePar } from "@/lib/outbound/calibragem-pares";
import { dirDoCalibradorLocal } from "@/lib/outbound/calibrador-local";
import { openStore, outboundDir, runExclusive } from "@/lib/outbound/store";
import { lerEstado, salvarNaColecao, temporadaAtiva, type EstadoDaTemporada } from "@/lib/outbound/temporada";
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
  // Só no próprio Mac (rede-local.ts): grava só avaliação, nunca envia.
  const session = await requireSession();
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
    const dir = isDemo ? demoDir() : (dirDoCalibradorLocal(outboundDir()) ?? undefined);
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

export interface ResultadoDosPares {
  ok: boolean;
  /** Mensagem acionável em pt-BR quando `ok` é false. */
  error?: string;
  /** Com `ok` false: vale tentar de novo com os mesmos dados? */
  retentavel?: boolean;
  gravados: number;
  desfeitos: number;
  /** Pares com carta que não existe mais (lote reimportado com a tela aberta). */
  naoEncontrados: string[];
  /** Pares que o store não reconhece como par (as duas cartas não combinam). */
  recusados: number;
}

/**
 * Grava (ou desfaz) a escolha de uma leva de pares (calibragem por pares,
 * docs/CALIBRAGEM-PARES.md). `operacoes` é um JSON `[{ a, b, escolha | null }]`.
 * Mesmo contrato de `gravarAvaliacoesAction`: sessão antes do lock, mutação
 * curta, sem revalidar, erro no retorno. Só toca `escolhasPar[avaliador]`.
 */
export async function gravarParesAction(formData: FormData): Promise<ResultadoDosPares> {
  const session = await requireSession();
  const vazio = { gravados: 0, desfeitos: 0, naoEncontrados: [], recusados: 0 };
  let operacoes: OperacaoDePar[];
  let avaliador: string;
  try {
    const bruto = formData.get("avaliador");
    avaliador = validarAvaliador(typeof bruto === "string" ? bruto : undefined);
    let json: unknown;
    try {
      json = JSON.parse(requiredString(formData, "operacoes"));
    } catch (err) {
      if (err instanceof SyntaxError) throw new Error("As escolhas chegaram fora do formato. Recarregue a página.");
      throw err;
    }
    operacoes = validarOperacoesDePar(json);
  } catch (err) {
    return {
      ok: false,
      retentavel: false,
      error: err instanceof Error ? err.message : "As escolhas chegaram fora do formato. Recarregue a página.",
      ...vazio,
    };
  }
  try {
    const isDemo = formData.get("demo") === "1";
    const dir = isDemo ? demoDir() : (dirDoCalibradorLocal(outboundDir()) ?? undefined);
    const resultado = await runExclusive(
      "calibrar",
      async () => {
        const store = dir ? openStore(dir) : openStore();
        const aplicadas = aplicarEscolhasDePar(await store.letters(), operacoes, {
          por: session.email,
          em: new Date().toISOString(),
          avaliador,
        });
        if (aplicadas.gravados.length + aplicadas.desfeitos.length > 0) await store.saveLetters(aplicadas.rows);
        return aplicadas;
      },
      dir,
    );
    logger.info("outbound.calibrar.pares", {
      isDemo,
      gravados: resultado.gravados.length,
      desfeitos: resultado.desfeitos.length,
      naoEncontrados: resultado.naoEncontrados.length,
      recusados: resultado.recusados.length,
    });
    return {
      ok: true,
      gravados: resultado.gravados.length,
      desfeitos: resultado.desfeitos.length,
      naoEncontrados: resultado.naoEncontrados,
      recusados: resultado.recusados.length,
    };
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    logger.warn("outbound.calibrar.pares_falhou", { error: err instanceof Error ? err.message : String(err) });
    return {
      ok: false,
      retentavel: true,
      error: err instanceof Error ? err.message : "Não deu para gravar agora. Tente de novo.",
      ...vazio,
    };
  }
}

export interface ResultadoDaEscolha {
  ok: boolean;
  /** Mensagem acionável em pt-BR quando `ok` é false. */
  error?: string;
}

/**
 * Grava (ou desfaz) uma escolha rápida do modo carta única (guia v4): qual
 * assunto a pessoa abriria e qual ideia preferiria. `operacao` é um JSON
 * `{ letterId, campo: "assunto" | "ideia", valor }`. Mesmo contrato das outras:
 * sessão antes do lock, mutação curta, sem revalidar, erro no retorno. Só toca
 * `escolhasRapidas[avaliador]`.
 */
export async function gravarEscolhaRapidaAction(formData: FormData): Promise<ResultadoDaEscolha> {
  const session = await requireSession();
  let operacao: OperacaoDeEscolha;
  let avaliador: string;
  try {
    const bruto = formData.get("avaliador");
    avaliador = validarAvaliador(typeof bruto === "string" ? bruto : undefined);
    let json: unknown;
    try {
      json = JSON.parse(requiredString(formData, "operacao"));
    } catch (err) {
      if (err instanceof SyntaxError) throw new Error("A escolha chegou fora do formato. Recarregue a página.");
      throw err;
    }
    operacao = validarOperacaoDeEscolha(json);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "A escolha chegou fora do formato." };
  }
  try {
    const isDemo = formData.get("demo") === "1";
    const dir = isDemo ? demoDir() : (dirDoCalibradorLocal(outboundDir()) ?? undefined);
    await runExclusive(
      "calibrar",
      async () => {
        const store = dir ? openStore(dir) : openStore();
        const { rows } = aplicarEscolhaRapida(await store.letters(), operacao, {
          avaliador,
          por: session.email,
          em: new Date().toISOString(),
        });
        await store.saveLetters(rows);
      },
      dir,
    );
    logger.info("outbound.calibrar.escolha", { isDemo, campo: operacao.campo });
    return { ok: true };
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    logger.warn("outbound.calibrar.escolha_falhou", { error: err instanceof Error ? err.message : String(err) });
    return { ok: false, error: err instanceof Error ? err.message : "Não deu para gravar a escolha. Tente de novo." };
  }
}

/**
 * Grava o progresso da temporada (figurinhas, casa, porções, marcos; docs/TEMPORADAS.md).
 * Nunca para o Luigi (ele não tem temporada): recebe erro e nada muda. Toca SÓ a
 * coleção `temporadas`: nada de carta, veredito, assunto, ideia ou edição.
 * Mesmo contrato das outras: sessão antes do lock, mutação curta, sem revalidar.
 */
export async function gravarTemporadaAction(formData: FormData): Promise<ResultadoDaEscolha> {
  await requireSession();
  let avaliador: string;
  let estado: EstadoDaTemporada;
  try {
    const bruto = formData.get("avaliador");
    avaliador = validarAvaliador(typeof bruto === "string" ? bruto : undefined);
    if (!temporadaAtiva(avaliador, false)) {
      return { ok: false, error: "Este avaliador não tem temporada: nada foi gravado." };
    }
    let json: unknown;
    try {
      json = JSON.parse(requiredString(formData, "estado"));
    } catch (err) {
      if (err instanceof SyntaxError) throw new Error("O progresso chegou fora do formato. Recarregue a página.");
      throw err;
    }
    estado = lerEstado(json);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : "O progresso chegou fora do formato." };
  }
  try {
    const isDemo = formData.get("demo") === "1";
    const dir = isDemo ? demoDir() : (dirDoCalibradorLocal(outboundDir()) ?? undefined);
    await runExclusive(
      "temporada",
      async () => {
        const store = dir ? openStore(dir) : openStore();
        await store.saveTemporadas(salvarNaColecao(await store.temporadas(), avaliador, estado, new Date()));
      },
      dir,
    );
    return { ok: true };
  } catch (err) {
    if (isNextControlFlow(err)) throw err;
    logger.warn("outbound.calibrar.temporada_falhou", { error: err instanceof Error ? err.message : String(err) });
    return { ok: false, error: "Não deu para guardar o progresso agora. A temporada segue e tenta de novo." };
  }
}
