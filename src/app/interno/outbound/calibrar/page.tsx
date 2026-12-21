import type { Metadata } from "next";
import Link from "next/link";
import { isProductionRuntime, requireSession } from "@/lib/outbound/auth";
import { avaliacaoDe, ordemDeCalibragem, rotuloAvaliador, validarAvaliador } from "@/lib/outbound/calibragem";
import {
  ladosDoPar,
  ordemDosPares,
  paresDoLote,
  progressoDosLotes,
  type EscolhaDeParEntrada,
  type VencedoraDoPar,
} from "@/lib/outbound/calibragem-pares";
import { dossieDoContato } from "@/lib/outbound/cartas-core";
import { resolverFato, type Dossie } from "@/lib/outbound/dossie";
import { ehProvaAprovada } from "@/lib/outbound/revisor";
import { SIGNATURE_TEXT } from "@/lib/outbound/signature";
import { dirDoCalibradorLocal, dossiesLocais } from "@/lib/outbound/calibrador-local";
import { openStore, outboundDir } from "@/lib/outbound/store";
import { storeDeLeitura } from "@/lib/outbound/store-leitura";
import {
  lerEstado,
  temporadaAtiva,
  type EstadoDaTemporada,
  type TemaCarregado,
  type TemaDaTemporada1,
} from "@/lib/outbound/temporada";
import { carregarTemaDaTela } from "@/lib/outbound/temporada/local";
import { AVALIADOR_PADRAO, type Letter } from "@/lib/outbound/types";
import { consoleHref, demoDir, demoRequested, type SearchParams } from "../data";
import { SeloDemo } from "../demo-vivo";
import { Code, EmptyState } from "../ui";
import { BoasVindas } from "./boas-vindas";
import { Calibrador, type CartaNaTela, type RespostasDoOutro } from "./calibrador";
import { CalibradorDePares, type ParNaTela } from "./pares";

/** Quem aparece no seletor "Quem está avaliando". Outro nome continua valendo por `?avaliador=`. */
const AVALIADORES_DO_SELETOR = ["luigi", "alicia"] as const;

/** A escolha do par vista pelo lado da tela (A e B do sorteio deste avaliador). */
function escolhaNaTela(
  a: Pick<Letter, "escolhasPar">,
  b: Pick<Letter, "escolhasPar">,
  avaliador: string,
): EscolhaDeParEntrada | undefined {
  const ea = a.escolhasPar?.[avaliador];
  const eb = b.escolhasPar?.[avaliador];
  if (!ea || !eb) return undefined;
  const vencedora = ea.resultado === "nenhuma" ? "nenhuma" : ea.resultado === "venceu" ? "A" : "B";
  const frases = {
    ...(ea.frases?.length ? { A: ea.frases } : {}),
    ...(eb.frases?.length ? { B: eb.frases } : {}),
  };
  return {
    vencedora,
    ...(Object.keys(frases).length > 0 ? { frases } : {}),
    ...(ea.comentario ? { comentario: ea.comentario } : {}),
  };
}

/** Sempre dinâmico: lê o store a cada abertura. Depois disso a tela anda sozinha no navegador. */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Outbound · calibrar · interno",
  robots: { index: false, follow: false },
};

const LINK = "font-semibold text-brand-strong underline underline-offset-2 hover:text-foreground";

function firstString(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

/** Os fatos que a carta diz ter usado, em texto (já redigido pelo dossiê: sem e-mail, telefone ou link). */
function fatosDaCarta(letter: Letter, dossie: Dossie | undefined): string[] {
  const out: string[] = [];
  for (const ref of letter.fatosUsados) {
    const ids = dossie ? resolverFato(ref, dossie) : [];
    if (ids.length > 0) {
      for (const id of ids) {
        const fato = dossie?.fatos.find((f) => f.id === id);
        if (fato && !out.includes(fato.texto)) out.push(fato.texto);
      }
    } else if (ehProvaAprovada(ref)) {
      out.push(`Caso da casa, sem nome de cliente: ${ref.replace(/^\s*caso\s*:\s*/i, "") || ref}.`);
    } else {
      out.push(`"${ref}" (a carta cita, mas não está no dossiê do lead)`);
    }
  }
  return out;
}

/**
 * Calibrador (PRD-PROSPECT §12): o Luigi avalia as cartas de um lote, uma por
 * vez. O servidor lê o lote UMA vez; avançar, desfazer e resumir acontecem no
 * navegador, e a gravação vai por Server Action sem prender a tela.
 * Tela cheia, fora da casca de abas do console, como a Central.
 */
export default async function CalibrarPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  // Só no próprio Mac (rede-local.ts): a Alicia avalia no Mac do Luigi, com o nome dela no seletor.
  await requireSession();

  const sp = await searchParams;
  const isDemo = demoRequested(sp);
  let avaliador = AVALIADOR_PADRAO;
  let erroDeAvaliador = "";
  try {
    avaliador = validarAvaliador(firstString(sp.avaliador));
  } catch (err) {
    erroDeAvaliador = err instanceof Error ? err.message : "Avaliador inválido.";
  }
  // `?avaliador=` só vai na URL quando não é o padrão, para os links do Luigi ficarem como sempre foram.
  const extraDoAvaliador: Record<string, string> = avaliador === AVALIADOR_PADRAO ? {} : { avaliador };
  // Calibrador local (calibrador-local.ts): com a pasta ativa, a rodada inteira lê e grava em
  // arquivos deste Mac, sem banco. As actions fazem a mesma escolha.
  const local = isDemo ? null : dirDoCalibradorLocal(outboundDir());
  const store = isDemo ? openStore(demoDir()) : local ? openStore(local) : storeDeLeitura();
  const dossiesProntos = local ? await dossiesLocais(local) : null;
  // Só o que a tela usa: cartas, e contatos e empresas para montar "por que esta carta".
  const [letters, contacts, companies, pesquisas] = await Promise.all([
    store.letters(),
    store.contacts(),
    store.companies(),
    store.pesquisas(),
  ]);

  // Progresso por avaliador: "avaliada" é a carta (ou o par) que ESTA pessoa já avaliou.
  const lotes = progressoDosLotes(letters, avaliador);
  const pedido = firstString(sp.lote)?.trim();
  // Sem ?lote=: o lote mais recente que ainda tem carta sem nota; se todos estão completos, o mais recente.
  const lote = pedido || (lotes.find((l) => l.avaliadas < l.total) ?? lotes[0])?.lote;
  const doLote = lote ? letters.filter((l) => l.lote === lote) : [];

  const porId = new Map(contacts.map((c) => [c.id, c]));
  const dossies = new Map<string, Dossie>();
  const dossieDe = (contactId: string): Dossie | undefined => {
    // No modo local o dossiê vem pronto do disco: a ficha local do contato é mínima.
    if (dossiesProntos) return dossiesProntos.get(contactId);
    let dossie = dossies.get(contactId);
    const contact = porId.get(contactId);
    if (!dossie && contact) {
      dossie = dossieDoContato(contact, contacts, companies, pesquisas);
      dossies.set(contactId, dossie);
    }
    return dossie;
  };

  // Lote com pares abre no modo por pares; o resto do lote (cartas sem par) fica de fora dele.
  const agrupados = paresDoLote(doLote);
  const porPares = agrupados.pares.length > 0;
  const pares: ParNaTela[] = ordemDosPares(agrupados.pares, avaliador).map((par) => {
    const { A, B } = ladosDoPar(par, avaliador);
    const contact = porId.get(par.contactId);
    const dossie = dossieDe(par.contactId);
    const lado = (l: Letter) => ({
      id: l.id,
      assunto: l.toques[0]?.assunto ?? "",
      corpo: l.toques[0]?.corpo ?? "",
      estrategia: l.estrategia,
      atributos: l.atributos,
      ...(l.variante ? { variante: l.variante } : {}),
    });
    return {
      chave: par.chave,
      par: par.par,
      primeiroNome: dossie?.primeiroNome ?? "",
      cargo: dossie?.cargo ?? "",
      empresa: dossie?.empresa ?? "",
      foraDaBase: !contact,
      fatos: [...new Set([...fatosDaCarta(A, dossie), ...fatosDaCarta(B, dossie)])],
      A: lado(A),
      B: lado(B),
      escolha: escolhaNaTela(A, B, avaliador),
    };
  });
  const foraDosPares = doLote.length - agrupados.pares.length * 2;

  // A outra pessoa do seletor (Luigi para a Alicia, Alicia para o Luigi): as escolhas dela, já pelos
  // lados A/B desta tela, só aparecem no colofão do fim do lote (antes disso, enviesaria).
  const nomeDoOutro = avaliador === AVALIADOR_PADRAO ? "alicia" : AVALIADOR_PADRAO;
  const escolhasDoOutro: Record<string, VencedoraDoPar> = {};
  for (const par of agrupados.pares) {
    const { A, B } = ladosDoPar(par, avaliador);
    const e = escolhaNaTela(A, B, nomeDoOutro);
    if (e) escolhasDoOutro[par.chave] = e.vencedora;
  }

  const cartas: CartaNaTela[] = (porPares ? [] : ordemDeCalibragem(doLote, avaliador)).map((letter) => {
    const contact = porId.get(letter.contactId);
    const dossie = dossieDe(letter.contactId);
    const [t1, ...demais] = letter.toques;
    const nota = avaliacaoDe(letter, avaliador);
    return {
      id: letter.id,
      contactId: letter.contactId,
      estrategia: letter.estrategia,
      status: letter.status,
      notaFinal: letter.notaFinal,
      assunto: t1?.assunto ?? "",
      corpo: t1?.corpo ?? "",
      demaisToques: demais.map((t) => ({ id: t.id, offsetDays: t.offsetDays, assunto: t.assunto, corpo: t.corpo })),
      primeiroNome: dossie?.primeiroNome ?? "",
      cargo: dossie?.cargo ?? "",
      empresa: dossie?.empresa ?? "",
      foraDaBase: !contact,
      motivo: letter.motivo,
      fatos: fatosDaCarta(letter, dossie),
      atributos: letter.atributos,
      simulada: letter.simulada === true,
      // Guia v4: assuntos alternativos e ideias candidatas (sem PII: é texto da carta).
      ...(letter.assuntosAlternativos?.length === 3 ? { assuntosAlternativos: letter.assuntosAlternativos } : {}),
      ...(letter.ideias?.length ? { ideias: letter.ideias } : {}),
      ...(letter.linkedin?.trim() ? { linkedin: letter.linkedin.trim() } : {}),
      ...(letter.escolhasRapidas?.[avaliador]
        ? {
            escolha: {
              ...(letter.escolhasRapidas[avaliador].assunto !== undefined
                ? { assunto: letter.escolhasRapidas[avaliador].assunto }
                : {}),
              ...(letter.escolhasRapidas[avaliador].ideia !== undefined
                ? { ideia: letter.escolhasRapidas[avaliador].ideia }
                : {}),
            },
          }
        : {}),
      // Só a nota de quem está avaliando, sem `por` nem `em`: a tela não precisa do e-mail de quem avaliou.
      avaliacao: nota
        ? {
            veredito: nota.veredito,
            motivos: nota.motivos,
            comentario: nota.comentario,
            versaoLuigi: nota.versaoLuigi,
            versoesDosToques: nota.versoesDosToques,
            toques: nota.toques,
          }
        : undefined,
    };
  });

  // Temporada (docs/TEMPORADAS.md; só carta única, nunca para o Luigi): o progresso salvo e o
  // tema LOCAL do avaliador (.outbound/temporadas/<avaliador>/, fora do git). Sem tema: o neutro.
  // O Luigi nunca tem tema; os outros leem o local (ou o neutro) uma vez, para as duas temporadas.
  const temaDaTela = avaliador === AVALIADOR_PADRAO ? undefined : await carregarTemaDaTela(avaliador);
  const carregado = temaDaTela?.carregado;
  // Havia um tema local e ele não pôde ser usado NESTA carga (arquivo no meio de uma gravação, erro do
  // esquema): a temporada fica desligada e nada dela é gravado. Montar a neutra sobre o mesmo documento
  // marcaria a abertura como vista e o tema dela, consertado, nunca mais abriria. A avaliação segue igual.
  const temaInvalido = temaDaTela?.invalido;
  // Temporada 1 (modo por pares): só com tema LOCAL. Sem ele, o jogo de sempre.
  const temporada1 = carregado?.origem === "local" ? carregado.tema.temporada1 : undefined;
  let temporada: { estado: EstadoDaTemporada; carregado: TemaCarregado } | undefined;
  if (carregado && !temaInvalido && temporadaAtiva(avaliador, porPares)) {
    const doc = (await store.temporadas()).find((d) => d.id === avaliador);
    temporada = { estado: lerEstado(doc?.estado), carregado };
  }

  // Carta única: o que a outra pessoa respondeu, só para a tela final (antes disso, enviesaria). E "só para
  // a tela final" vale AQUI, no servidor: enquanto este avaliador não tiver nota em TODAS as cartas do lote,
  // as respostas do outro não vão para o navegador. Antes iam sempre, e bastava avaliar uma carta e abrir o
  // resumo para ler "concordaram em 1 de 1", carta a carta.
  const respostasDoOutro: RespostasDoOutro["respostas"] = {};
  const terminouOLote = doLote.length > 0 && doLote.every((letter) => avaliacaoDe(letter, avaliador));
  if (!porPares && terminouOLote) {
    for (const letter of doLote) {
      const v = avaliacaoDe(letter, nomeDoOutro)?.veredito;
      const a = letter.escolhasRapidas?.[nomeDoOutro]?.assunto;
      if (v !== undefined || a !== undefined) {
        respostasDoOutro[letter.id] = { ...(v ? { veredito: v } : {}), ...(a !== undefined ? { assunto: a } : {}) };
      }
    }
  }

  return (
    <div data-app="console" className="mx-auto w-full max-w-[76rem] px-4 pt-5 sm:px-6 sm:pt-7 lg:px-10 lg:pt-9">
      {/* Luz ambiente (decorativa): a mesma do console e da Central. */}
      <div
        aria-hidden
        className="pointer-events-none fixed inset-0 -z-10"
        style={{
          background:
            "radial-gradient(50rem 30rem at 12% -6%, rgb(70 235 126 / 0.08), transparent 60%), radial-gradient(44rem 26rem at 88% 10%, rgb(70 235 126 / 0.05), transparent 65%)",
        }}
      />

      {isDemo ? (
        <div className="mb-4 flex justify-end">
          {/* Selo discreto; sem o pulso do demo vivo: a avaliação não recarrega sozinha. */}
          <SeloDemo sairHref={consoleHref("/interno/outbound/calibrar", false, extraDoAvaliador)} vivo={false} />
        </div>
      ) : null}

      {temaInvalido && !isProductionRuntime() ? (
        // Só no uso local: quem monta o tema vê o que consertar. A avaliação não depende disto.
        <div
          role="alert"
          data-tema-invalido=""
          className="mb-4 rounded-xl border border-warning bg-warning-soft px-4 py-3 text-small text-foreground"
        >
          <p className="font-semibold">
            O tema local de {avaliador} tem erro: a temporada ficou desligada nesta carga e nada dela foi gravado.
          </p>
          <ul className="mt-1.5 list-disc pl-5 text-xs">
            {temaInvalido.erros.slice(0, 8).map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
          <p className="mt-1.5 text-xs">
            Confira com <code>pnpm exec tsx scripts/dev/temporada-tema.ts validar {avaliador}</code> e recarregue. As
            notas das cartas gravam normalmente.
          </p>
        </div>
      ) : null}

      {erroDeAvaliador ? null : (
        <nav
          aria-label="Quem está avaliando"
          className="mb-5 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2"
        >
          <span className="text-xs font-semibold text-foreground">Quem está avaliando:</span>
          {[...new Set<string>([...AVALIADORES_DO_SELETOR, avaliador])].map((nome) => {
            const ativo = nome === avaliador;
            return (
              <Link
                key={nome}
                href={consoleHref("/interno/outbound/calibrar", isDemo, {
                  ...(lote ? { lote } : {}),
                  ...(nome === AVALIADOR_PADRAO ? {} : { avaliador: nome }),
                })}
                aria-current={ativo ? "page" : undefined}
                className={
                  ativo
                    ? "rounded-full bg-foreground px-3 py-1 text-xs font-bold text-background"
                    : "rounded-full border border-border-strong px-3 py-1 text-xs font-semibold text-foreground hover:bg-surface-hover"
                }
              >
                {rotuloAvaliador(nome)}
              </Link>
            );
          })}
          <span className="text-xs text-foreground-muted">
            As notas de cada pessoa ficam separadas{local ? ", salvas neste Mac" : ""}.
          </span>
        </nav>
      )}

      {erroDeAvaliador ? (
        <main className="pb-16">
          <p className="eyebrow">Calibrador</p>
          <h1 className="mt-1.5 font-display text-h2 font-bold">Quem está avaliando?</h1>
          <div className="mt-6 max-w-[52rem]">
            <EmptyState>
              {erroDeAvaliador} Abra de novo com o nome certo, por exemplo{" "}
              <Link href={consoleHref("/interno/outbound/calibrar", isDemo, { avaliador: "alicia" })} className={LINK}>
                <Code>/interno/outbound/calibrar?avaliador=alicia</Code>
              </Link>
              .
            </EmptyState>
          </div>
        </main>
      ) : (cartas.length === 0 && pares.length === 0) || !lote ? (
        <main className="pb-16">
          <p className="eyebrow">Calibrador</p>
          <h1 className="mt-1.5 font-display text-h2 font-bold">Você enviaria esta carta?</h1>
          <div className="mt-6 max-w-[52rem]">
            {lotes.length === 0 ? (
              <EmptyState>
                Ainda não há cartas no banco para avaliar. Importe um lote de calibragem:{" "}
                <Code>pnpm outbound:cartas importar --file .outbound/calibragem --simulada</Code>
              </EmptyState>
            ) : (
              <EmptyState>
                O lote <Code>{lote}</Code> não tem cartas. Lotes que existem:{" "}
                {lotes.map((l, i) => (
                  <span key={l.lote}>
                    {i > 0 ? ", " : ""}
                    <Link
                      href={consoleHref("/interno/outbound/calibrar", isDemo, { lote: l.lote, ...extraDoAvaliador })}
                      className={LINK}
                    >
                      {l.lote}
                    </Link>
                  </span>
                ))}
                .
              </EmptyState>
            )}
          </div>
          <p className="mt-6 text-small">
            <Link href={consoleHref("/interno/outbound/central", isDemo)} className={LINK}>
              Voltar para a Central
            </Link>
          </p>
        </main>
      ) : (
        <BoasVindasSeNaoForLuigi avaliador={avaliador} porPares={porPares} temporada1={temporada1}>
          {porPares ? (
            <CalibradorDePares
              {...(temporada1 ? { temporada1 } : {})}
              key={`${avaliador}:${lote}`}
              lote={lote}
              lotes={lotes.map((l) => ({ lote: l.lote, total: l.total, avaliadas: l.avaliadas }))}
              pares={pares}
              isDemo={isDemo}
              assinatura={SIGNATURE_TEXT}
              abrirNoResumo={firstString(sp.ver) === "resumo"}
              centralHref={consoleHref("/interno/outbound/central", isDemo)}
              avaliador={avaliador}
              rotuloDoAvaliador={rotuloAvaliador(avaliador)}
              foraDosPares={foraDosPares}
              outro={{ nome: nomeDoOutro, rotulo: rotuloAvaliador(nomeDoOutro), escolhas: escolhasDoOutro }}
              hrefDoOutro={consoleHref("/interno/outbound/calibrar", isDemo, {
                lote,
                ...(nomeDoOutro === AVALIADOR_PADRAO ? {} : { avaliador: nomeDoOutro }),
              })}
            />
          ) : (
            <Calibrador
              key={`${avaliador}:${lote}`}
              lote={lote}
              lotes={lotes.map((l) => ({ lote: l.lote, total: l.total, avaliadas: l.avaliadas }))}
              cartas={cartas}
              isDemo={isDemo}
              modoLocal={Boolean(local)}
              assinatura={SIGNATURE_TEXT}
              abrirNoResumo={firstString(sp.ver) === "resumo"}
              centralHref={consoleHref("/interno/outbound/central", isDemo)}
              avaliador={avaliador}
              rotuloDoAvaliador={rotuloAvaliador(avaliador)}
              outro={{
                nome: nomeDoOutro,
                rotulo: rotuloAvaliador(nomeDoOutro),
                respostas: respostasDoOutro,
                // Lote ainda aberto nesta carga: a comparação chega quando ela terminar e a página reler.
                ...(terminouOLote ? {} : { aguardando: true }),
              }}
              {...(temporada ? { temporada } : {})}
            />
          )}
        </BoasVindasSeNaoForLuigi>
      )}
    </div>
  );
}

/** A boas-vindas só aparece para quem não é o Luigi. */
function BoasVindasSeNaoForLuigi({
  avaliador,
  porPares,
  temporada1,
  children,
}: {
  avaliador: string;
  porPares: boolean;
  temporada1?: TemaDaTemporada1;
  children: React.ReactNode;
}) {
  if (avaliador === AVALIADOR_PADRAO) return <>{children}</>;
  // Temporada: a abertura faz as vezes das boas-vindas (com as instruções dentro).
  if (temporadaAtiva(avaliador, porPares)) return <>{children}</>;
  return (
    <BoasVindas
      avaliador={avaliador}
      rotulo={rotuloAvaliador(avaliador)}
      porPares={porPares}
      {...(temporada1 ? { temporada1 } : {})}
    >
      {children}
    </BoasVindas>
  );
}
