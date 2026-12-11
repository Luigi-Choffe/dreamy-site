"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { PONTOS } from "@/lib/outbound/calibragem-jogo";
import { preencher, type TemaDaTemporada1 } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";

/** O sessionStorage não avisa mudança na mesma aba: não há o que assinar. */
const nadaParaOuvir = () => () => {};

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * Tela curta de boas-vindas para quem não é o Luigi. Com tema LOCAL
 * (docs/TEMPORADAS.md, `temporada1.boasVindas`), o título e o texto vêm de lá.
 * Explica em três passos como avaliar e deixa claro que nada é enviado. Some
 * depois de "Começar" e não volta na mesma aba (sessionStorage), mesmo recarregando.
 */
export function BoasVindas({
  avaliador,
  rotulo,
  porPares,
  temporada1,
  children,
}: {
  avaliador: string;
  rotulo: string;
  porPares: boolean;
  temporada1?: TemaDaTemporada1;
  children: ReactNode;
}) {
  const chave = `calibrar:boas-vindas:${avaliador}`;
  const doTema = temporada1?.boasVindas;
  const convidada = Boolean(doTema);
  const [fechouAgora, setFechouAgora] = useState(false);
  // Já viu nesta aba? Lido do sessionStorage sem efeito (no servidor, ainda não viu).
  const jaViu = useSyncExternalStore(
    nadaParaOuvir,
    () => {
      try {
        return window.sessionStorage.getItem(chave) === "visto";
      } catch {
        return false; // sem sessionStorage (aba privada restrita): a tela aparece, e "Começar" fecha
      }
    },
    () => false,
  );
  const aberta = !fechouAgora && !jaViu;

  if (!aberta) return <>{children}</>;

  const comecar = () => {
    try {
      window.sessionStorage.setItem(chave, "visto");
    } catch {
      // segue sem lembrar
    }
    setFechouAgora(true);
    window.scrollTo({ top: 0 });
  };

  return (
    <main className="pb-16">
      <p className="eyebrow">Calibrador</p>
      <h1 className="mt-1.5 font-display text-h2 font-bold">
        {doTema ? preencher(doTema.titulo, { nome: rotulo }) : `Oi, ${rotulo}. Obrigado por ajudar.`}
      </h1>
      <div className="mt-5 flex max-w-[44rem] flex-col gap-4 text-body text-foreground">
        {doTema ? (
          <p>{preencher(doTema.texto, { nome: rotulo })}</p>
        ) : (
          <p>
            Você vai ler e-mails de prospecção que o Luigi mandaria para gestores de empresas. Queremos saber quais soam
            como gente e quais soam como mala direta.
          </p>
        )}
        {porPares ? (
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            <li>
              Cada tela traz <strong>duas versões, A e B</strong>, escritas para a mesma pessoa. Escolha a que você
              enviaria. Se nenhuma serve, toque em <strong>Nenhuma serve</strong>. A ordem das versões é sorteada.
            </li>
            <li>
              <strong>Toque numa frase</strong> de qualquer uma das duas para marcar: um toque marca como ruim, dois
              toques marcam como boa, três limpam. É o sinal que mais ensina.
            </li>
            <li>
              Se quiser, deixe um comentário. Depois toque em <strong>Próximo</strong>. Dá para voltar ao par anterior.
            </li>
          </ol>
        ) : (
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            <li>
              Leia a carta e diga se <strong>enviaria</strong> ou <strong>não enviaria</strong>.
            </li>
            <li>
              Marque os motivos que quiser e, se der vontade, reescreva do seu jeito em &quot;Eu escreveria assim&quot;.
            </li>
            <li>
              Quando a carta trouxer, toque no <strong>assunto que você abriria</strong> (ou em &quot;nenhum&quot;) e,
              se quiser, abra <strong>as ideias que o NIX considerou</strong> e marque a que você preferiria.
            </li>
            <li>Siga para a próxima. Dá para desfazer. No fim, você vê onde concordou com o Luigi.</li>
          </ol>
        )}
        {porPares ? (
          <div className="rounded-xl border border-border bg-surface px-4 py-3 text-small">
            <p className="font-semibold text-foreground">Como a rodada pontua</p>
            <ul className="mt-1.5 flex flex-col gap-1 text-foreground-muted">
              <li>
                Escolher a carta: <strong className="text-foreground">{PONTOS.escolha} pontos</strong>. Cada frase
                marcada: <strong className="text-foreground">{PONTOS.frase}</strong>. Um comentário de{" "}
                {PONTOS.palavrasDeComentario} palavras ou mais:{" "}
                <strong className="text-foreground">{PONTOS.comentario}</strong>.
              </li>
              <li>Pares seguidos com frase marcada somam bônus de sequência. Cada par planta um canteiro.</li>
              <li>
                Há carimbos para ganhar no caminho. <strong className="text-foreground">Nada conta tempo</strong>:
                rodada boa é rodada pensada.
              </li>
            </ul>
          </div>
        ) : null}
        <p className="rounded-xl border border-brand-strong/40 bg-brand-soft px-4 py-3 text-small">
          <strong>Nada é enviado daqui.</strong> As cartas são simuladas e suas escolhas ficam gravadas só com o seu
          nome, separadas das do Luigi. Leva uns 10 minutos.
        </p>
        <div>
          <button
            type="button"
            onClick={comecar}
            className={cn(
              "inline-flex min-h-12 items-center rounded-2xl bg-foreground px-6 font-display text-body font-bold text-background hover:opacity-90",
              FOCO,
            )}
          >
            {convidada && porPares ? (doTema?.botao ?? "Começar") : "Começar"}
          </button>
        </div>
      </div>
    </main>
  );
}
