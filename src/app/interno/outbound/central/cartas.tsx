import Link from "next/link";
import { identidadesDe, preferencias, resumoPorLote } from "@/lib/outbound/calibragem";
import {
  AMOSTRA_MINIMA_ENVIOS,
  respostasDasCartas,
  type GrupoDeResposta,
  type RespostasDasCartas,
} from "@/lib/outbound/central-core";
import type { Contact, InboxItem, Letter, Reply, SendRecord } from "@/lib/outbound/types";
import { consoleHref } from "../data";
import { LeituraCalibragem } from "../calibrar/leitura";
import { Code, EmptyState, fmtInt, plural } from "../ui";
import { CAIXA, ROTULO } from "./secoes";

/**
 * Bloco "Cartas" da Central (PRD-PROSPECT §6.5 e §12): os lotes de carta única,
 * em que pé cada um está e o que o Luigi já ensinou no Calibrador. Só leitura:
 * a avaliação acontece em /interno/outbound/calibrar.
 */

const LINK =
  "rounded-sm font-semibold text-brand-strong underline underline-offset-2 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

function fmtPorMil(g: GrupoDeResposta): string {
  if (g.porMil === null) return "n/d";
  return g.porMil.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

/** Uma tabela de grupos (lote, estratégia ou convite) com a amostra sempre à vista. */
function TabelaDeRespostas({ titulo, coluna, grupos }: { titulo: string; coluna: string; grupos: GrupoDeResposta[] }) {
  return (
    <div className="min-w-0">
      <p className={ROTULO}>{titulo}</p>
      <div
        tabIndex={0}
        role="region"
        aria-label={`Respostas por 1.000 envios, ${titulo.toLowerCase()}`}
        className="mt-2 overflow-x-auto rounded-lg border border-border focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <table className="w-full min-w-[20rem] text-small">
          <thead>
            <tr className="text-left text-xs text-foreground-subtle">
              {[coluna, "Envios", "Respostas", "Por 1.000"].map((c, i) => (
                <th
                  key={c}
                  scope="col"
                  className={`px-3 py-2 font-semibold tracking-wide whitespace-nowrap uppercase ${i > 0 ? "text-right" : ""}`}
                >
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <tr key={g.grupo} className="border-t border-border">
                <th scope="row" className="px-3 py-2 text-left font-semibold whitespace-nowrap text-foreground">
                  {g.grupo}
                  {g.amostraPequena ? (
                    <span className="block text-xs font-normal text-foreground-muted">amostra pequena</span>
                  ) : null}
                </th>
                <td className="px-3 py-2 text-right text-foreground tabular-nums">{fmtInt(g.envios)}</td>
                <td className="px-3 py-2 text-right text-foreground tabular-nums">{fmtInt(g.respostas)}</td>
                <td className="px-3 py-2 text-right font-semibold whitespace-nowrap text-foreground tabular-nums">
                  {fmtPorMil(g)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Respostas de gente por 1.000 envios: a métrica que decide sequência, estratégia e convite. */
function RespostasPorMil({ r }: { r: RespostasDasCartas }) {
  if (r.envios === 0) {
    return (
      <p className="text-small text-foreground-muted">
        Nenhuma carta saiu ainda, então não há resposta por 1.000 envios para medir. A conta começa no primeiro envio
        aprovado: <Code>pnpm outbound:cartas enviar</Code>
      </p>
    );
  }
  return (
    <>
      <p className={ROTULO}>Respostas de gente por 1.000 envios</p>
      <p className="mt-1 max-w-[86ch] text-small text-foreground">
        <span className="font-display text-h4 font-bold tabular-nums">{fmtPorMil(r.geral)}</span>{" "}
        <span className="text-foreground-muted">
          por 1.000 envios: {plural(r.respostas, "carta respondida", "cartas respondidas")} em{" "}
          {plural(r.envios, "envio", "envios")} ({plural(r.cartasEnviadas, "carta", "cartas")}).
          {r.geral.amostraPequena ? " Amostra pequena." : ""}
        </span>
      </p>
      <div className="mt-4 grid grid-cols-1 gap-5 xl:grid-cols-3">
        <TabelaDeRespostas titulo="Por lote" coluna="Lote" grupos={r.porLote} />
        <TabelaDeRespostas titulo="Por estratégia" coluna="Estratégia" grupos={r.porEstrategia} />
        <TabelaDeRespostas titulo="Convite no LinkedIn" coluna="Convite" grupos={r.porConvite} />
      </div>
      <p className="mt-3 max-w-[86ch] text-xs text-foreground-subtle">
        Conta cada carta uma vez, pela primeira resposta de gente (resposta lida pelo vigia ou registrada à mão;
        descadastro, ausência e bounce ficam de fora). Convite feito depois da resposta conta como sem convite. Abaixo
        de {fmtInt(AMOSTRA_MINIMA_ENVIOS)} envios num grupo a taxa é pista, não conclusão.
      </p>
    </>
  );
}

export function BlocoCartas({
  letters,
  contacts,
  sends,
  inbox,
  replies,
  isDemo,
}: {
  letters: Letter[];
  contacts: Contact[];
  sends: SendRecord[];
  inbox: InboxItem[];
  replies: Reply[];
  isDemo: boolean;
}) {
  const lotes = resumoPorLote(letters);
  if (lotes.length === 0) {
    return (
      <EmptyState>
        Nenhuma carta única ainda. Importe um lote escrito em sessão:{" "}
        <Code>pnpm outbound:cartas importar --file .outbound/calibragem --simulada</Code>
      </EmptyState>
    );
  }

  // A leitura mostrada é a do lote mais recente que já tem nota.
  const comNota = lotes.find((l) => l.avaliadas > 0);
  const leitura = comNota
    ? preferencias(
        letters.filter((l) => l.lote === comNota.lote),
        { identidades: identidadesDe(contacts) },
      )
    : null;
  const href = (lote: string, extra: Record<string, string> = {}) =>
    consoleHref("/interno/outbound/calibrar", isDemo, { lote, ...extra });

  return (
    <div className={CAIXA}>
      <div
        tabIndex={0}
        role="region"
        aria-label="Lotes de cartas em tabela"
        className="relative overflow-x-auto rounded-t-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <table className="w-full min-w-[46rem] text-small">
          <thead>
            <tr className="text-left text-xs text-foreground-subtle">
              {["Lote", "Cartas", "Em draft", "Reprovadas", "Aprovadas", "Avaliadas por você", "Enviaria", ""].map(
                (coluna, i) => (
                  <th
                    key={coluna || "acao"}
                    scope="col"
                    className={`px-5 py-3 font-semibold tracking-wide whitespace-nowrap uppercase ${i > 0 && i < 7 ? "text-right" : ""}`}
                  >
                    {coluna || <span className="sr-only">Ação</span>}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {lotes.map((l) => {
              const faltam = l.total - l.avaliadas;
              return (
                <tr key={l.lote} className="border-t border-border">
                  <th scope="row" className="px-5 py-3 text-left font-semibold whitespace-nowrap text-foreground">
                    {l.lote}
                    {l.simuladas > 0 ? (
                      <span
                        className="ml-2 rounded-full bg-background-secondary px-2 py-0.5 text-xs leading-none font-semibold text-foreground-muted"
                        title="Cartas de calibragem: escritas só para receber nota, nunca são enviadas."
                      >
                        {l.simuladas === l.total ? "simulado" : `${fmtInt(l.simuladas)} simuladas`}
                      </span>
                    ) : null}
                  </th>
                  <td className="px-5 py-3 text-right text-foreground tabular-nums">{fmtInt(l.total)}</td>
                  <td className="px-5 py-3 text-right text-foreground tabular-nums">{fmtInt(l.draft)}</td>
                  <td className="px-5 py-3 text-right text-foreground tabular-nums">{fmtInt(l.reprovada)}</td>
                  <td className="px-5 py-3 text-right text-foreground tabular-nums">{fmtInt(l.aprovada)}</td>
                  <td className="px-5 py-3 text-right text-foreground tabular-nums">
                    {fmtInt(l.avaliadas)} de {fmtInt(l.total)}
                  </td>
                  <td className="px-5 py-3 text-right text-foreground tabular-nums">
                    {l.avaliadas === 0 ? "n/d" : `${fmtInt(l.enviaria)} de ${fmtInt(l.avaliadas)}`}
                  </td>
                  <td className="px-5 py-3 text-right whitespace-nowrap">
                    <Link href={faltam > 0 ? href(l.lote) : href(l.lote, { ver: "resumo" })} className={LINK}>
                      {faltam > 0
                        ? l.avaliadas === 0
                          ? "calibrar"
                          : `calibrar (faltam ${fmtInt(faltam)})`
                        : "ver leitura"}
                    </Link>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="border-t border-border px-5 py-4 lg:px-6">
        <RespostasPorMil r={respostasDasCartas({ letters, sends, inbox, replies, contacts })} />
      </div>

      <div className="border-t border-border px-5 py-4 lg:px-6">
        {leitura && comNota ? (
          <>
            <p className={ROTULO}>
              O que você ensinou em {comNota.lote} ({fmtInt(leitura.avaliadas)} de {fmtInt(leitura.total)} avaliadas)
            </p>
            <div className="mt-2 max-w-[86ch]">
              <LeituraCalibragem p={leitura} compacta />
            </div>
            <p className="mt-3 text-xs text-foreground-subtle">
              Gosto destilado de poucas notas, com sinal fraco marcado.{" "}
              <Link href={href(comNota.lote, { ver: "resumo" })} className={LINK}>
                Ver a leitura inteira
              </Link>
            </p>
          </>
        ) : (
          <p className="text-small text-foreground-muted">
            Nenhuma carta avaliada ainda. As notas viram preferência por atributo e exemplos para o guia de voz.
          </p>
        )}
      </div>
    </div>
  );
}
