import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { isProductionRuntime, requireSession } from "@/lib/outbound/auth";
import {
  avaliacaoDe,
  comoAvaliador,
  ordemDeCalibragem,
  resumoPorLote,
  rotuloAvaliador,
  validarAvaliador,
} from "@/lib/outbound/calibragem";
import { dossieDoContato } from "@/lib/outbound/cartas-core";
import { resolverFato, type Dossie } from "@/lib/outbound/dossie";
import { ehAcessoPelaRede } from "@/lib/outbound/rede-local";
import { ehProvaAprovada } from "@/lib/outbound/revisor";
import { SIGNATURE_TEXT } from "@/lib/outbound/signature";
import { openStore } from "@/lib/outbound/store";
import { AVALIADOR_PADRAO, type Letter } from "@/lib/outbound/types";
import { consoleHref, demoDir, demoRequested, type SearchParams } from "../data";
import { Code, EmptyState } from "../ui";
import { Calibrador, type CartaNaTela } from "./calibrador";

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
      out.push("Prova da casa: o case do galpão, sem nome de cliente.");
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
  // Única tela do console que abre pela rede local (rede-local.ts): a rodada 3 é avaliada de outro aparelho.
  await requireSession({ rede: true });

  const sp = await searchParams;
  const isDemo = demoRequested(sp);
  // Pela rede local o resto do console responde 403: a tela não oferece link para lá.
  const pelaRede = ehAcessoPelaRede(await headers(), isProductionRuntime());
  let avaliador = AVALIADOR_PADRAO;
  let erroDeAvaliador = "";
  try {
    avaliador = validarAvaliador(firstString(sp.avaliador));
  } catch (err) {
    erroDeAvaliador = err instanceof Error ? err.message : "Avaliador inválido.";
  }
  // `?avaliador=` só vai na URL quando não é o padrão, para os links do Luigi ficarem como sempre foram.
  const extraDoAvaliador: Record<string, string> = avaliador === AVALIADOR_PADRAO ? {} : { avaliador };
  const store = isDemo ? openStore(demoDir()) : openStore();
  // Só o que a tela usa: cartas, e contatos e empresas para montar "por que esta carta".
  const [letters, contacts, companies, pesquisas] = await Promise.all([
    store.letters(),
    store.contacts(),
    store.companies(),
    store.pesquisas(),
  ]);

  // Progresso por avaliador: "avaliada" é a carta que ESTA pessoa já avaliou.
  const lotes = resumoPorLote(comoAvaliador(letters, avaliador));
  const pedido = firstString(sp.lote)?.trim();
  // Sem ?lote=: o lote mais recente que ainda tem carta sem nota; se todos estão completos, o mais recente.
  const lote = pedido || (lotes.find((l) => l.avaliadas < l.total) ?? lotes[0])?.lote;
  const doLote = lote ? letters.filter((l) => l.lote === lote) : [];

  const porId = new Map(contacts.map((c) => [c.id, c]));
  const dossies = new Map<string, Dossie>();
  const cartas: CartaNaTela[] = ordemDeCalibragem(doLote).map((letter) => {
    const contact = porId.get(letter.contactId);
    let dossie = dossies.get(letter.contactId);
    if (!dossie && contact) {
      dossie = dossieDoContato(contact, contacts, companies, pesquisas);
      dossies.set(letter.contactId, dossie);
    }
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
      // Só a nota de quem está avaliando, sem `por` nem `em`: a tela não precisa do e-mail de quem avaliou.
      avaliacao: nota
        ? {
            veredito: nota.veredito,
            motivos: nota.motivos,
            comentario: nota.comentario,
            versaoLuigi: nota.versaoLuigi,
            toques: nota.toques,
          }
        : undefined,
    };
  });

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
        <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-lg border border-warning/60 bg-warning/10 px-4 py-2.5 text-small text-foreground">
          <span className="rounded-full bg-warning px-2 py-0.5 text-xs font-bold tracking-wide text-background uppercase">
            Demo
          </span>
          <span>
            Dados simulados por <Code>pnpm outbound:demo</Code>. As notas daqui ficam no store de demonstração.
          </span>
          <Link href={consoleHref("/interno/outbound/calibrar", false, extraDoAvaliador)} className={LINK}>
            Sair do modo demo
          </Link>
        </div>
      ) : null}

      {erroDeAvaliador ? (
        <main className="pb-16">
          <p className="eyebrow">Calibrador</p>
          <h1 className="mt-1.5 font-display text-h2 font-bold">Quem está avaliando?</h1>
          <div className="mt-6 max-w-[52rem]">
            <EmptyState>
              {erroDeAvaliador} Abra de novo com o nome certo, por exemplo{" "}
              <Link href={consoleHref("/interno/outbound/calibrar", isDemo, { avaliador: "alice" })} className={LINK}>
                <Code>/interno/outbound/calibrar?avaliador=alice</Code>
              </Link>
              .
            </EmptyState>
          </div>
        </main>
      ) : cartas.length === 0 || !lote ? (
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
          {pelaRede ? null : (
            <p className="mt-6 text-small">
              <Link href={consoleHref("/interno/outbound/central", isDemo)} className={LINK}>
                Voltar para a Central
              </Link>
            </p>
          )}
        </main>
      ) : (
        <Calibrador
          key={`${avaliador}:${lote}`}
          lote={lote}
          lotes={lotes.map((l) => ({ lote: l.lote, total: l.total, avaliadas: l.avaliadas }))}
          cartas={cartas}
          isDemo={isDemo}
          assinatura={SIGNATURE_TEXT}
          abrirNoResumo={firstString(sp.ver) === "resumo"}
          centralHref={pelaRede ? undefined : consoleHref("/interno/outbound/central", isDemo)}
          avaliador={avaliador}
          rotuloDoAvaliador={rotuloAvaliador(avaliador)}
        />
      )}
    </div>
  );
}
