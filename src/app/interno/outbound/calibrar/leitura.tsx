import {
  CONFIANCA,
  MIN_AVALIACOES_SINAL,
  motivoEmFrase,
  rotuloAtributo,
  rotuloValor,
  type Estimativa,
  type LeituraDoAtributo,
  type MotivoNoRanking,
  type PreferenciaAtributo,
  type Preferencias,
} from "@/lib/outbound/calibragem";
import { cn } from "@/lib/utils/cn";

/**
 * A leitura do que o Luigi ensinou (PRD-PROSPECT §12), em peças sem estado: a
 * mesma serve a tela final do Calibrador (no navegador, com as notas locais) e
 * o bloco "Cartas" da Central (no servidor).
 *
 * Regras de desenho: uma cor só para dado (o verde de texto da marca), cinza
 * para sinal fraco, e a diferença entre os dois também na forma (faixa cheia
 * contra faixa tracejada, ponto cheio contra anel). Número sempre em texto.
 */

const CAIXA = "rounded-xl border border-border bg-surface shadow-sm";
const ROTULO = "text-xs font-semibold tracking-wide text-foreground-subtle uppercase";

export function pct(n: number): string {
  return `${Math.round(n * 100)}%`;
}

const ROTULO_LEITURA: Record<LeituraDoAtributo, { texto: string; classe: string }> = {
  preferencia: { texto: "preferência clara", classe: "bg-brand-soft text-brand-strong" },
  tendencia: { texto: "tendência", classe: "border border-border-strong text-foreground" },
  indefinido: { texto: "sem diferença", classe: "bg-background-secondary text-foreground-muted" },
  "poucas-notas": { texto: "poucas notas", classe: "bg-background-secondary text-foreground-muted" },
};

/** Trilho de 0 a 100% com a faixa provável e o ponto da taxa suavizada. */
function Faixa({ e, referencia }: { e: Estimativa; referencia?: number }) {
  // Sem nota nenhuma não há o que desenhar: um ponto no meio pareceria "50%".
  if (e.avaliadas === 0) {
    return (
      <div
        role="img"
        aria-label="Sem nota ainda"
        title="Nenhuma carta com este valor foi avaliada"
        className="relative h-5"
      >
        <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-background-secondary" />
      </div>
    );
  }
  const esquerda = `${(e.min * 100).toFixed(1)}%`;
  const largura = `${Math.max((e.max - e.min) * 100, 1.5).toFixed(1)}%`;
  return (
    <div
      role="img"
      aria-label={`Taxa suavizada de ${pct(e.taxa)}, faixa provável de ${pct(e.min)} a ${pct(e.max)}${e.sinalFraco ? ", sinal fraco" : ""}`}
      title={`${e.aprovadas} de ${e.avaliadas} enviaria · taxa suavizada ${pct(e.taxa)} · faixa de ${pct(e.min)} a ${pct(e.max)}`}
      className="relative h-5"
    >
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-background-secondary" />
      {referencia === undefined ? null : (
        <div
          className="absolute top-0 h-full w-px bg-foreground/35"
          style={{ left: `${(referencia * 100).toFixed(1)}%` }}
        />
      )}
      <div
        className={cn(
          "absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full",
          e.sinalFraco ? "border border-dashed border-foreground-subtle" : "bg-brand-strong/30",
        )}
        style={{ left: esquerda, width: largura }}
      />
      <div
        className={cn(
          "absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white",
          e.sinalFraco ? "border-2 border-foreground-subtle bg-white" : "bg-brand-strong",
        )}
        style={{ left: `${(e.taxa * 100).toFixed(1)}%` }}
      />
    </div>
  );
}

function Atributo({ a, referencia }: { a: PreferenciaAtributo; referencia: number }) {
  const leitura = ROTULO_LEITURA[a.leitura];
  return (
    <section aria-label={a.rotulo} className={cn(CAIXA, "px-5 py-4")}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 className="font-display text-body font-bold">{a.rotulo}</h3>
        <span className={cn("rounded-full px-2 py-0.5 text-xs leading-none font-semibold", leitura.classe)}>
          {leitura.texto}
        </span>
      </div>
      <p className="mt-1 text-small text-foreground-muted">{a.frase}</p>
      <ul className="mt-3 flex flex-col gap-3.5 sm:gap-2.5">
        {a.valores.map((v) => (
          <li
            key={v.valor}
            className="grid grid-cols-[minmax(0,1fr)_auto_3rem] items-center gap-x-3 gap-y-0.5 sm:grid-cols-[9.5rem_minmax(0,1fr)_4.75rem_3rem]"
          >
            <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-small font-medium text-foreground">
              <span className="truncate">{v.rotulo}</span>
              {v.sinalFraco ? (
                <span className="rounded-full bg-background-secondary px-1.5 py-0.5 text-[0.6875rem] leading-none font-semibold text-foreground-muted">
                  sinal fraco
                </span>
              ) : null}
            </span>
            <span className="order-last col-span-3 sm:order-none sm:col-span-1">
              <Faixa e={v} referencia={referencia} />
            </span>
            <span className="text-right text-xs text-foreground-muted tabular-nums">
              {v.aprovadas} de {v.avaliadas}
            </span>
            <span className="text-right text-small font-semibold text-foreground tabular-nums">
              {v.avaliadas === 0 ? "n/d" : pct(v.taxa)}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Ranking({ titulo, itens, vazio }: { titulo: string; itens: MotivoNoRanking[]; vazio: string }) {
  const usados = itens.filter((m) => m.vezes > 0);
  const teto = Math.max(1, ...usados.map((m) => m.vezes));
  return (
    <section aria-label={titulo} className={cn(CAIXA, "px-5 py-4")}>
      <h3 className="font-display text-body font-bold">{titulo}</h3>
      {usados.length === 0 ? (
        <p className="mt-2 text-small text-foreground-muted">{vazio}</p>
      ) : (
        <ol className="mt-3 flex flex-col gap-2">
          {usados.map((m) => (
            <li key={m.id} className="grid grid-cols-[8.5rem_minmax(0,1fr)_1.75rem] items-center gap-x-3">
              <span className="truncate text-small font-medium text-foreground">{m.rotulo}</span>
              <span aria-hidden className="h-2">
                <span
                  className="block h-2 min-w-1 rounded-full bg-brand-strong"
                  style={{ width: `${((m.vezes / teto) * 100).toFixed(1)}%` }}
                />
              </span>
              <span
                className="text-right text-small font-semibold text-foreground tabular-nums"
                title={`em ${pct(m.parte)} das cartas com este veredito`}
              >
                {m.vezes}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function ListaDeFrases({ titulo, frases }: { titulo: string; frases: string[] }) {
  if (frases.length === 0) return null;
  return (
    <div>
      <p className={ROTULO}>{titulo}</p>
      <ul className="mt-1 flex flex-col gap-1 text-small text-foreground">
        {frases.map((f, i) => (
          <li key={i} className="border-l-2 border-border-strong pl-2.5">
            {f}
          </li>
        ))}
      </ul>
    </div>
  );
}

function linhaDeAtributos(atributos: Record<string, string> | undefined): string {
  if (!atributos) return "";
  return Object.entries(atributos)
    .map(([k, v]) => `${rotuloAtributo(k).toLowerCase()}: ${rotuloValor(k, v)}`)
    .join(" · ");
}

/** "T2: 5 de 8 enviaria (60%)" por toque. Só aparece quando o lote tem mais de um toque. */
function frasesPorToque(p: Preferencias): string[] {
  if (p.porToque.length < 2) return [];
  return p.porToque.map((t) =>
    t.avaliadas === 0
      ? `${t.toque.toUpperCase()}: sem nota ainda (${t.cartas} com o toque)`
      : `${t.toque.toUpperCase()}: ${t.enviaria} de ${t.avaliadas} enviaria (${pct(t.estimativa.taxa)}${t.estimativa.sinalFraco ? ", sinal fraco" : ""})`,
  );
}

function PorToque({ p, className }: { p: Preferencias; className?: string }) {
  const frases = frasesPorToque(p);
  if (frases.length === 0) return null;
  return (
    <p className={cn("text-foreground", className)}>
      <span className="font-semibold">Por toque:</span> {frases.join(" · ")}.
      {p.sequenciaPiora > 0 ? (
        <span className="text-foreground-muted">
          {" "}
          Em {p.sequenciaPiora} {p.sequenciaPiora === 1 ? "carta" : "cartas"} o primeiro e-mail passou e um seguinte
          não.
        </span>
      ) : null}
    </p>
  );
}

/** Só os números de cima: serve de resumo na Central e de abertura na tela final. */
export function PlacarDaCalibragem({ p }: { p: Preferencias }) {
  return (
    <dl className={cn(CAIXA, "grid grid-cols-2 divide-border sm:grid-cols-4 sm:divide-x")}>
      {[
        { rotulo: "Avaliadas", valor: `${p.avaliadas} de ${p.total}`, detalhe: "cartas com nota" },
        { rotulo: "Enviaria", valor: String(p.enviaria), detalhe: "do jeito que veio" },
        { rotulo: "Não enviaria", valor: String(p.naoEnviaria), detalhe: "precisa mudar" },
        {
          rotulo: "Taxa de enviaria",
          valor: p.avaliadas === 0 ? "n/d" : pct(p.geral.taxa),
          detalhe: p.avaliadas === 0 ? "sem nota ainda" : `faixa de ${pct(p.geral.min)} a ${pct(p.geral.max)}`,
        },
      ].map((item) => (
        <div key={item.rotulo} className="px-5 py-4">
          <dt className={ROTULO}>{item.rotulo}</dt>
          <dd className="mt-1 font-display text-h3 font-bold text-foreground tabular-nums">{item.valor}</dd>
          <dd className="text-xs text-foreground-muted">{item.detalhe}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A leitura inteira. `compacta` (Central) fica no placar, nas frases por atributo
 * e nos motivos mais marcados; a versão cheia traz faixas, versões e exemplos.
 */
export function LeituraCalibragem({ p, compacta = false }: { p: Preferencias; compacta?: boolean }) {
  if (p.avaliadas === 0) {
    return (
      <p className="text-small text-foreground-muted">
        Nenhuma carta avaliada ainda neste lote. A leitura aparece depois da primeira nota.
      </p>
    );
  }
  const grupos = [...p.atributos, ...(p.estrategia && p.estrategia.valores.length <= 6 ? [p.estrategia] : [])];

  if (compacta) {
    const top = (lista: MotivoNoRanking[]) =>
      lista
        .filter((m) => m.vezes > 0)
        .slice(0, 3)
        .map((m) => `${motivoEmFrase(m.id)} (${m.vezes})`)
        .join(", ");
    return (
      <div className="flex flex-col gap-2 text-small">
        {grupos.length === 0 ? (
          <p className="text-foreground-muted">
            As cartas deste lote não trazem atributos: dá para ler os motivos, não a preferência por atributo.
          </p>
        ) : (
          <ul className="flex flex-col gap-1">
            {grupos.map((a) => (
              <li key={a.atributo} className="text-foreground">
                <span className="font-semibold">{a.rotulo}.</span>{" "}
                <span className={a.leitura === "poucas-notas" ? "text-foreground-muted" : undefined}>{a.frase}</span>
              </li>
            ))}
          </ul>
        )}
        {top(p.motivos.nao_enviaria) ? (
          <p className="text-foreground">
            <span className="font-semibold">Mais reprova por:</span> {top(p.motivos.nao_enviaria)}.
          </p>
        ) : null}
        {top(p.motivos.enviaria) ? (
          <p className="text-foreground">
            <span className="font-semibold">Mais aprova por:</span> {top(p.motivos.enviaria)}.
          </p>
        ) : null}
        <PorToque p={p} />
      </div>
    );
  }

  const v = p.versoesResumo;
  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="leitura-atributos">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <h2 id="leitura-atributos" className="font-display text-h4 font-bold">
            Preferência por atributo
          </h2>
          <p className="text-xs text-foreground-subtle">
            ponto: taxa suavizada · barra: faixa de {Math.round(CONFIANCA * 100)}% · risco vertical: média do lote (
            {pct(p.geral.taxa)})
          </p>
        </div>
        {grupos.length === 0 ? (
          <p className="mt-3 text-small text-foreground-muted">
            As cartas deste lote não trazem atributos, então não há preferência por atributo para ler. Os motivos e as
            suas versões, abaixo, valem do mesmo jeito.
          </p>
        ) : (
          <>
            <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
              {grupos.map((a) => (
                <Atributo key={a.atributo} a={a} referencia={p.geral.taxa} />
              ))}
            </div>
            <p className="mt-3 max-w-[78ch] text-xs text-foreground-subtle">
              Com poucas dezenas de notas isto é gosto destilado, não estatística. Valor com menos de{" "}
              {MIN_AVALIACOES_SINAL} notas é sinal fraco: vale como pista para o próximo lote, não como regra. Quando
              houver resposta real de lead, ela pesa mais do que esta tela.
            </p>
          </>
        )}
      </section>

      <section aria-labelledby="leitura-motivos">
        <h2 id="leitura-motivos" className="font-display text-h4 font-bold">
          Motivos
        </h2>
        <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
          <Ranking
            titulo="Por que não enviaria"
            itens={p.motivos.nao_enviaria}
            vazio="Nenhum motivo marcado nas cartas reprovadas."
          />
          <Ranking
            titulo="Por que enviaria"
            itens={p.motivos.enviaria}
            vazio="Nenhum motivo marcado nas cartas aprovadas."
          />
        </div>
        {p.revisor.comparadas > 0 ? (
          <p className="mt-3 max-w-[78ch] text-small text-foreground-muted">
            Contra o revisor de código: vocês concordam em{" "}
            <strong className="font-semibold text-foreground tabular-nums">
              {p.revisor.concordam} de {p.revisor.comparadas}
            </strong>
            . Você enviaria {p.revisor.luigiEnviariaRevisorReprovou} que ele reprovou e não enviaria{" "}
            {p.revisor.luigiNaoEnviariaRevisorAprovou} que ele deixou passar. É dessa segunda conta que saem regras
            novas para o revisor.
          </p>
        ) : null}
        <PorToque p={p} className="mt-3 max-w-[78ch] text-small" />
      </section>

      <section aria-labelledby="leitura-versoes">
        <h2 id="leitura-versoes" className="font-display text-h4 font-bold">
          Eu escreveria assim
        </h2>
        {v.total === 0 ? (
          <p className="mt-3 text-small text-foreground-muted">
            Nenhuma versão sua neste lote. É o sinal mais rico que existe: quando uma carta estiver quase boa, reescreva
            em vez de só reprovar.
          </p>
        ) : (
          <>
            <p className="mt-3 max-w-[78ch] text-small text-foreground">
              <strong className="font-semibold tabular-nums">
                {v.total} {v.total === 1 ? "versão" : "versões"}
              </strong>
              . No total, {v.palavrasAntes} palavras viraram {v.palavrasDepois}. Você cortou {v.frasesCortadas}{" "}
              {v.frasesCortadas === 1 ? "frase" : "frases"}, trocou {v.frasesTrocadas} e acrescentou{" "}
              {v.frasesAcrescentadas}. Assunto trocado em {v.assuntosTrocados}.
            </p>
            <div className="mt-3 flex flex-col gap-3">
              {p.versoes.map((versao, i) => (
                <details key={i} className={cn(CAIXA, "group px-5 py-3")}>
                  <summary className="cursor-pointer rounded-sm text-small font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                    Versão {i + 1}: {versao.palavrasAntes} palavras viraram {versao.palavrasDepois}
                    {versao.assuntoMudou ? ", assunto trocado" : ""}
                    {versao.atributos ? (
                      <span className="font-normal text-foreground-muted"> ({linhaDeAtributos(versao.atributos)})</span>
                    ) : null}
                  </summary>
                  <div className="mt-3 flex flex-col gap-3">
                    {versao.assunto ? (
                      <div>
                        <p className={ROTULO}>Assunto</p>
                        <p className="mt-1 text-small text-foreground">
                          <span className="text-foreground-muted line-through">{versao.assunto.de}</span>{" "}
                          <span className="font-semibold">{versao.assunto.para}</span>
                        </p>
                      </div>
                    ) : null}
                    <ListaDeFrases titulo="Cortou" frases={versao.cortou} />
                    {versao.trocou.length > 0 ? (
                      <div>
                        <p className={ROTULO}>Trocou</p>
                        <ul className="mt-1 flex flex-col gap-2 text-small">
                          {versao.trocou.map((t, j) => (
                            <li key={j} className="border-l-2 border-border-strong pl-2.5">
                              <span className="block text-foreground-muted line-through">{t.de}</span>
                              <span className="block font-medium text-foreground">{t.para}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    <ListaDeFrases titulo="Acrescentou" frases={versao.acrescentou} />
                  </div>
                </details>
              ))}
            </div>
          </>
        )}
      </section>

      {p.pares.length > 0 ? (
        <section aria-labelledby="leitura-pares">
          <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
            <h2 id="leitura-pares" className="font-display text-h4 font-bold">
              Pares de exemplo
            </h2>
            <p className="text-xs text-foreground-subtle">
              uma que você enviaria ao lado de uma que não, o mais parecidas possível
            </p>
          </div>
          <div className="mt-3 flex flex-col gap-3">
            {p.pares.map((par, i) => (
              <details key={i} className={cn(CAIXA, "px-5 py-3")}>
                <summary className="cursor-pointer rounded-sm text-small font-semibold text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus">
                  Par {i + 1}: {par.criterio === "mesmo-lead" ? "mesmo lead" : "atributos próximos"}
                  {par.difere.length > 0 ? (
                    <span className="font-normal text-foreground-muted">
                      {" "}
                      (diferem em {par.difere.map((d) => rotuloAtributo(d).toLowerCase()).join(", ")})
                    </span>
                  ) : null}
                </summary>
                <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
                  {(
                    [
                      ["Enviaria", par.aprovada],
                      ["Não enviaria", par.reprovada],
                    ] as const
                  ).map(([titulo, exemplo]) => (
                    <div key={titulo} className="min-w-0">
                      <p className={ROTULO}>{titulo}</p>
                      <p className="mt-1 text-small font-semibold text-foreground">{exemplo.assunto}</p>
                      <p className="mt-1 text-small whitespace-pre-wrap text-foreground">{exemplo.corpo}</p>
                      {exemplo.motivos.length > 0 ? (
                        <p className="mt-2 text-xs text-foreground-muted">
                          Motivos: {exemplo.motivos.map(motivoEmFrase).join(", ")}
                        </p>
                      ) : null}
                      {exemplo.comentario ? (
                        <p className="mt-1 text-xs text-foreground-muted">Comentário: {exemplo.comentario}</p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </details>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}
