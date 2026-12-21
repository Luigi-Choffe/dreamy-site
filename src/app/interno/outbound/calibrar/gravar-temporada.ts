import { logger } from "@/lib/observability/logger";
import { validarAvaliador } from "@/lib/outbound/calibragem";
import { dirDoCalibradorLocal } from "@/lib/outbound/calibrador-local";
import { openStore, outboundDir, runExclusive } from "@/lib/outbound/store";
import { lerEstado, salvarNaColecao, temporadaAtiva, type EstadoDaTemporada } from "@/lib/outbound/temporada";
import { demoDir } from "../data";

/**
 * A gravação do progresso da temporada, sem a sessão: quem chama (a Server
 * Action e a rota de saída da página) confere a sessão ANTES. Toca SÓ a coleção
 * `temporadas`: nada de carta, veredito, assunto, ideia ou edição. Mutação curta
 * sob `runExclusive`, sem rede dentro do lock.
 *
 * O documento salvo nunca perde o que só cresce (jogo da vila e figurinhas): com
 * duas abas abertas, a gravação mais velha é unida à salva (`salvarNaColecao`).
 */
export async function gravarTemporada(formData: FormData): Promise<{ ok: boolean; error?: string }> {
  let avaliador: string;
  let estado: EstadoDaTemporada;
  try {
    const bruto = formData.get("avaliador");
    avaliador = validarAvaliador(typeof bruto === "string" ? bruto : undefined);
    if (!temporadaAtiva(avaliador, false)) {
      return { ok: false, error: "Este avaliador não tem temporada: nada foi gravado." };
    }
    const texto = formData.get("estado");
    if (typeof texto !== "string" || texto.trim() === "") throw new Error("Campo obrigatório ausente: estado.");
    let json: unknown;
    try {
      json = JSON.parse(texto);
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
    logger.warn("outbound.calibrar.temporada_falhou", { error: err instanceof Error ? err.message : String(err) });
    return { ok: false, error: "Não deu para salvar o progresso agora. A temporada segue e tenta de novo." };
  }
}
