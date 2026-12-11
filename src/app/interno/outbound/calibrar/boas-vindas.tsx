"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { AVALIADORA_DAS_PISCADELAS, PONTOS } from "@/lib/outbound/calibragem-jogo";
import { cn } from "@/lib/utils/cn";

/** O sessionStorage não avisa mudança na mesma aba: não há o que assinar. */
const nadaParaOuvir = () => () => {};

const FOCO = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

/**
 * Tela curta de boas-vindas para quem não é o Luigi (a Alicia, nas rodadas 3 e 4).
 * Explica em três passos como avaliar e deixa claro que nada é enviado. Some
 * depois de "Começar" e não volta na mesma aba (sessionStorage), mesmo recarregando.
 */
export function BoasVindas({
  avaliador,
  rotulo,
  porPares,
  children,
}: {
  avaliador: string;
  rotulo: string;
  porPares: boolean;
  children: ReactNode;
}) {
  const chave = `calibrar:boas-vindas:${avaliador}`;
  const convidada = avaliador === AVALIADORA_DAS_PISCADELAS;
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
        {convidada ? `Oi, ${rotulo}. A caneta é sua.` : `Oi, ${rotulo}. Obrigado por ajudar.`}
      </h1>
      <div className="mt-5 flex max-w-[44rem] flex-col gap-4 text-body text-foreground">
        {convidada ? (
          <p>
            Você é a primeira pessoa com ouvido de redatora a ler estas cartas. São e-mails que o Luigi mandaria para
            gestores de empresas, e a gente quer saber quais soam como gente e quais soam como mala direta. O MORK vai
            ficar do seu lado comentando cada gesto, e ele é seu fã.
          </p>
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
            {convidada && porPares ? "Abrir o primeiro par" : "Começar"}
          </button>
        </div>
      </div>
    </main>
  );
}
