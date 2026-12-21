"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import { casaDoSeletor, preencherSemSobra, type SeletorDoTema, type TemaCarregado } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { MorkCrt } from "../../mork-crt";
import { FOCO, useMovimentoReduzido } from "./comum";
import { Arte } from "./efeitos";
import m from "./mundo.module.css";

/**
 * SELETOR DA CASA (docs/TEMPORADAS.md, `abertura.seletor`): antes dos botões
 * de sempre, um ritual curto. O objeto do tema pousa no mascote, faz as
 * perguntas, pensa (uma fala por vez) e anuncia a casa mais votada: a cor da
 * casa toma o palco, o nome entra grande, confete. Ela aceita, escolhe outra à
 * mão ou pula a qualquer momento. Nada é gravado aqui: quem confirma é a
 * abertura. A conta dos votos é de temporada/mundo.ts (`casaDoSeletor`).
 */

const PENSANDO_MS = 1150;
const FALAS_NO_MAXIMO = 3;

export function SeletorDaCasa({
  carregado,
  nome,
  aoAceitar,
  aoEscolherAMao,
}: {
  carregado: TemaCarregado;
  nome: string;
  /** Fica com a casa anunciada (a abertura marca a casa; nada é gravado ainda). */
  aoAceitar: (casa: string) => void;
  /** "Escolher outra" ou "pular": os botões de sempre. */
  aoEscolherAMao: () => void;
}) {
  const reduzido = useMovimentoReduzido();
  const { tema, artes } = carregado;
  const seletor = tema.abertura.seletor as SeletorDoTema;
  const casas = tema.casas ?? [];
  const [votos, setVotos] = useState<string[]>([]);
  const [fase, setFase] = useState<"perguntas" | "pensando" | "veredito">("perguntas");
  const [fala, setFala] = useState(0);
  const tituloRef = useRef<HTMLParagraphElement>(null);
  const valores = { nome };

  const pergunta = seletor.perguntas[Math.min(votos.length, seletor.perguntas.length - 1)];
  const falas = seletor.pensando.slice(0, FALAS_NO_MAXIMO);
  const eleita = casas.find((c) => c.id === casaDoSeletor(votos, seletor, casas));

  // Pensando: uma fala por vez, depois o anúncio. Com movimento reduzido, uma fala só e rápido.
  useEffect(() => {
    if (fase !== "pensando") return;
    const total = reduzido ? 1 : falas.length;
    const t = window.setTimeout(
      () => {
        if (fala + 1 < total) setFala(fala + 1);
        else setFase("veredito");
      },
      reduzido ? 500 : PENSANDO_MS,
    );
    return () => window.clearTimeout(t);
  }, [fase, fala, falas.length, reduzido]);

  // A cada etapa, e a cada FALA do "pensando", o foco vai para o texto novo (o leitor de tela acompanha o
  // ritual). A fala troca de elemento (`key`): sem ela nas dependências, o foco caía no <body> por até 2,3 s.
  useEffect(() => {
    tituloRef.current?.focus({ preventScroll: true });
  }, [fase, votos.length, fala]);

  const responder = (casa: string) => {
    const novos = [...votos, casa];
    setVotos(novos);
    if (novos.length >= seletor.perguntas.length) {
      setFala(0);
      setFase("pensando");
    }
  };

  const anunciando = fase === "veredito" && eleita;
  return (
    <div
      data-seletor={fase}
      className={cn(m.palco, "mt-5 px-4 pt-3 pb-4 text-center sm:px-5")}
      style={
        anunciando
          ? { background: eleita.acento, color: "#ffffff" }
          : { background: "#fffdf7", color: "#2b2416", boxShadow: "inset 0 0 0 2px #eadfc3" }
      }
    >
      <div className="flex justify-end">
        <button
          type="button"
          data-seletor-pular=""
          onClick={aoEscolherAMao}
          className={cn(
            "rounded-full px-3 py-1.5 text-xs font-semibold underline-offset-2 hover:underline",
            anunciando ? "text-white/90" : "text-[#6f5a2e]",
            FOCO,
          )}
        >
          {preencherSemSobra(seletor.pular, valores)}
        </button>
      </div>

      {/* O mascote com o objeto que escolhe pousado em cima. */}
      <div aria-hidden className="relative mx-auto mt-7 w-fit">
        <MorkCrt tamanho="sm" px={64} estado="ok" />
        <span className={cn(m.chapeu, fase === "pensando" ? m.chapeuPensa : m.chapeuPousa)}>
          <Arte nome={seletor.arte} artes={artes} tamanho={58} reduzido={reduzido || fase === "veredito"} />
        </span>
      </div>

      {fase === "perguntas" && pergunta ? (
        <div className="mt-3">
          {votos.length === 0 ? (
            <p className="text-small leading-snug text-[#4a3f2a]">{preencherSemSobra(seletor.convite, valores)}</p>
          ) : null}
          {seletor.perguntas.length > 1 ? (
            <p className="mt-2 text-[0.66rem] font-bold tracking-[0.18em] text-[#8a7a58] uppercase tabular-nums">
              Pergunta {votos.length + 1} de {seletor.perguntas.length}
            </p>
          ) : null}
          <p
            ref={tituloRef}
            tabIndex={-1}
            key={votos.length}
            className={cn("mt-1 font-[Georgia,serif] text-lg leading-snug font-bold outline-none", m.falaTroca)}
          >
            {preencherSemSobra(pergunta.pergunta, valores)}
          </p>
          <div className="mt-3 grid gap-2 sm:grid-cols-2" role="group" aria-label="Respostas">
            {pergunta.opcoes.map((opcao, i) => (
              <button
                key={`${votos.length}-${i}`}
                type="button"
                data-seletor-opcao=""
                onClick={() => responder(opcao.casa)}
                className={cn(
                  "min-h-11 rounded-xl border-2 border-[#eadfc3] bg-white px-3 py-2 text-small leading-snug font-semibold text-[#2b2416] hover:border-[#c9ab72] hover:bg-[#fffaf0]",
                  FOCO,
                )}
              >
                {preencherSemSobra(opcao.texto, valores)}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {fase === "pensando" ? (
        <div className="mt-3 min-h-24" aria-live="polite">
          <p
            ref={tituloRef}
            tabIndex={-1}
            key={fala}
            className={cn("font-[Georgia,serif] text-lg leading-snug font-bold italic outline-none", m.falaTroca)}
          >
            {preencherSemSobra(falas[fala] ?? falas[0] ?? "", valores)}
          </p>
        </div>
      ) : null}

      {anunciando ? (
        <div className="mt-3">
          {!reduzido
            ? Array.from({ length: 26 }, (_, i) => (
                <span
                  key={i}
                  aria-hidden
                  className={m.confeteDoSeletor}
                  style={
                    {
                      left: `${((i * 37) % 97) + 1.5}%`,
                      background: ["#ffffff", eleita.suave, "#ffd766"][i % 3],
                      "--queda": `${1.5 + ((i * 13) % 9) / 7}s`,
                      "--espera": `${((i * 29) % 11) / 14}s`,
                      "--giro": `${180 + ((i * 53) % 320)}deg`,
                    } as CSSProperties
                  }
                />
              ))
            : null}
          <div role="status" className={m.anuncio}>
            <p ref={tituloRef} tabIndex={-1} className="text-small font-semibold text-white/90 outline-none">
              {preencherSemSobra(seletor.veredito, { ...valores, casa: eleita.nome })}
            </p>
            <p data-seletor-casa={eleita.id} className={cn(m.nomeDaCasa, "mt-1.5 font-display text-white")}>
              {eleita.nome}
            </p>
            <p className="mt-1.5 text-small text-white/90 italic">{eleita.lema}</p>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              data-seletor-aceitar=""
              onClick={() => aoAceitar(eleita.id)}
              className={cn(
                "inline-flex min-h-11 items-center rounded-2xl bg-white px-5 font-display text-body font-bold shadow-lg",
                FOCO,
              )}
              style={{ color: eleita.acento }}
            >
              {preencherSemSobra(seletor.aceitar, { ...valores, casa: eleita.nome })}
            </button>
            <button
              type="button"
              data-seletor-outra=""
              onClick={aoEscolherAMao}
              className={cn(
                "inline-flex min-h-11 items-center rounded-2xl border-2 border-white/60 px-4 text-small font-semibold text-white hover:bg-white/10",
                FOCO,
              )}
            >
              {preencherSemSobra(seletor.outra, { ...valores, casa: eleita.nome })}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
