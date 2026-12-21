"use client";

import { useId, useState, type CSSProperties } from "react";
import {
  cenasVistas,
  construcoesFeitas,
  dataPorExtenso,
  formatarKg,
  montarJornal,
  nomesDosBichos,
  placarDasCharadas,
  progressoDoAlbum,
  type DadosDoJornal,
  type JornalMontado,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { FOCO } from "./comum";
import { JanelaDaTemporada } from "./janela";
import j from "./jornal.module.css";
import type { Temporada } from "./motor-cliente";

/**
 * JORNAL (docs/TEMPORADAS.md): na tela final, um cartão convida a abrir a
 * primeira página, um jornal de mentira montado com os números reais do lote
 * (temporada/jornal.ts). Abre numa janela e imprime sozinho: enquanto está
 * aberto, a impressão da página mostra só o jornal. Recebe só contagens; o
 * conteúdo vem do tema `jornal`.
 */

/** As contagens do lote que o jornal pode citar (calculadas pelo Calibrador). */
export interface NumerosDoLote {
  enviaria: number;
  naoEnviaria: number;
  /** Cartas com "eu escreveria assim" (a mesma conta da doação). */
  reescritas: number;
}

/**
 * Só existe com o jornal aberto. A janela é filha direta do <body>: tudo o que
 * não é ela some, e ela deixa de ser uma camada fixa com rolagem para o papel
 * poder quebrar de página. Os botões ficam com altura zero (e não sem
 * exibição): assim o foco continua dentro da janela depois de imprimir.
 */
const ESTILO_DE_IMPRESSAO = `@media print {
  html, body { overflow: visible !important; height: auto !important; background: #fff !important; }
  body > *:not(:has([data-jornal])) { display: none !important; }
  body > *:has([data-jornal]) { position: static !important; display: block !important; overflow: visible !important; padding: 0 !important; background: none !important; }
  [data-sem-impressao] { height: 0 !important; margin: 0 !important; overflow: hidden !important; }
  @page { size: A4; margin: 13mm; }
}`;

function PrimeiraPagina({ jornal, tituloId, acento }: { jornal: JornalMontado; tituloId: string; acento: string }) {
  const [principal, ...demais] = jornal.materias;
  return (
    <div className={j.folha}>
      <article
        data-jornal=""
        aria-labelledby={tituloId}
        className={j.papel}
        style={{ ["--acento" as string]: acento } as CSSProperties}
      >
        <header className={j.cabecalho}>
          <h2 id={tituloId} className={j.nome}>
            {jornal.nome}
          </h2>
          {jornal.lema ? <p className={j.lema}>{jornal.lema}</p> : null}
          {jornal.edicao ? <p className={j.edicao}>{jornal.edicao}</p> : null}
        </header>
        {jornal.placar.length > 0 ? (
          <ul className={j.placar} aria-label="O lote em números">
            {jornal.placar.map((linha) => (
              <li key={linha}>{linha}</li>
            ))}
          </ul>
        ) : null}

        <div className={j.capa}>
          <h3 className={j.manchete}>{jornal.manchete}</h3>
          {jornal.linhaFina ? <p className={j.linhaFina}>{jornal.linhaFina}</p> : null}
        </div>

        <div className={j.corpo}>
          <div>
            {principal ? (
              <section className={cn(j.materia, j.principal)}>
                {principal.chapeu ? <p className={j.chapeu}>{principal.chapeu}</p> : null}
                {principal.titulo ? <h4 className={j.titulo}>{principal.titulo}</h4> : null}
                <div className={j.colunas}>
                  {principal.paragrafos.map((p) => (
                    <p key={p} className={j.texto}>
                      {p}
                    </p>
                  ))}
                </div>
              </section>
            ) : null}
            {demais.length > 0 ? (
              <div className={j.demais}>
                {demais.map((m) => (
                  <section key={`${m.chapeu}-${m.titulo}`} className={j.materia}>
                    {m.chapeu ? <p className={j.chapeu}>{m.chapeu}</p> : null}
                    {m.titulo ? <h4 className={j.titulo}>{m.titulo}</h4> : null}
                    {m.paragrafos.map((p) => (
                      <p key={p} className={j.texto}>
                        {p}
                      </p>
                    ))}
                  </section>
                ))}
              </div>
            ) : null}
          </div>
          {jornal.notas.length > 0 ? (
            <aside className={j.notas} aria-labelledby={`${tituloId}-notas`}>
              <h4 id={`${tituloId}-notas`}>{jornal.rotuloNotas}</h4>
              <ul>
                {jornal.notas.map((nota) => (
                  <li key={nota}>{nota}</li>
                ))}
              </ul>
            </aside>
          ) : null}
        </div>

        {jornal.expediente ? <p className={j.expediente}>{jornal.expediente}</p> : null}
      </article>
    </div>
  );
}

export function ConviteDoJornal({
  temporada,
  avaliadas,
  total,
  kg,
  numeros,
}: {
  temporada: Temporada;
  avaliadas: number;
  total: number;
  /** Quilos da doação, das notas reais (motor `kgDoados`). */
  kg: number;
  numeros: NumerosDoLote;
}) {
  const tituloId = useId();
  // A data entra quando ela abre o jornal (é a data da edição que ela vai ler ou imprimir).
  const [abertoEm, setAbertoEm] = useState<string | null>(null);
  const { carregado, estado, cores, nome } = temporada;
  const { tema } = carregado;
  if (!tema.jornal) return null;
  const charadas = placarDasCharadas(estado, tema);
  const dados: DadosDoJornal = {
    nome,
    ...(cores.nomeDaCasa ? { casa: cores.nomeDaCasa } : {}),
    data: abertoEm ?? "",
    total,
    avaliadas,
    ...numeros,
    ...(tema.doacao ? { kg: formatarKg(kg) } : {}),
    figurinhas: progressoDoAlbum(estado, tema).tem,
    ...(tema.bichinhos ? { bichos: nomesDosBichos(estado, tema).bichos } : {}),
    ...(estado.ong ? { ong: estado.ong } : {}),
    ...(tema.charadas ? { charadasCertas: charadas.certas, charadasTotal: charadas.total } : {}),
    cenas: cenasVistas(estado, tema),
    ...(tema.mundo
      ? {
          // Na tela final todas as cartas estão fechadas: o mundo é o que o estado garante.
          construcoes: construcoesFeitas(estado, { fechadas: avaliadas, total }, tema).length,
          mundo: tema.mundo.nome,
        }
      : {}),
  };
  const jornal = montarJornal(tema.jornal, dados);
  const fechar = () => setAbertoEm(null);
  return (
    <div className="border-t px-5 py-5 sm:px-7" style={{ borderColor: `${cores.acento}22` }}>
      <div
        data-convite-do-jornal=""
        className={cn(j.dobrado, "mx-auto flex max-w-[40rem] flex-wrap items-center gap-x-5 gap-y-3 px-5 py-4")}
      >
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-[1.45rem] leading-none font-bold tracking-tight break-words">{jornal.nome}</p>
          {jornal.lema ? <p className="mt-1.5 text-xs leading-snug text-[#5a5244] italic">{jornal.lema}</p> : null}
        </div>
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setAbertoEm(dataPorExtenso(new Date()))}
          className={cn(
            "inline-flex min-h-11 items-center rounded-full px-5 font-sans text-small font-semibold text-white",
            FOCO,
          )}
          style={{ background: cores.acento }}
        >
          {jornal.rotuloBotao}
        </button>
      </div>
      {abertoEm !== null ? (
        <JanelaDaTemporada rotuloId={tituloId} aoFechar={fechar} className="max-w-[62rem]">
          <style>{ESTILO_DE_IMPRESSAO}</style>
          <div>
            <div data-sem-impressao="" className="mb-3 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={(e) => {
                  const botao = e.currentTarget;
                  window.print();
                  // A caixa de impressão fecha e o foco volta para dentro da janela (Esc e Tab seguem valendo).
                  botao.focus({ preventScroll: true });
                }}
                className={cn(
                  "inline-flex min-h-10 items-center gap-2 rounded-full bg-white px-4 text-xs font-semibold text-[#1b1813] shadow-sm hover:bg-[#f4eede]",
                  FOCO,
                )}
              >
                <svg viewBox="0 0 20 20" className="size-4" aria-hidden focusable="false">
                  <path
                    d="M6 7V3h8v4M6 14H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-2M6 11h8v6H6z"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                  />
                </svg>
                {jornal.botaoImprimir}
              </button>
              <button
                type="button"
                onClick={fechar}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-full border border-white/50 px-4 text-xs font-semibold text-white hover:bg-white/10",
                  FOCO,
                )}
              >
                Fechar
              </button>
            </div>
            <PrimeiraPagina jornal={jornal} tituloId={tituloId} acento={cores.acento} />
          </div>
        </JanelaDaTemporada>
      ) : null}
    </div>
  );
}
