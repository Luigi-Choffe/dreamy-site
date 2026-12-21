import { caixaPausada } from "@/lib/outbound/cartas-envio";
import {
  bloqueioDaResposta,
  CLASSES_DE_RESPOSTA,
  dataDeRetomada,
  filaDeRespostas,
  primeiroNomeDe,
  rascunhoDeResposta,
  ROTULO_DA_CLASSE,
  semEnderecos,
  tempoDesde,
  type RespostaNaFila,
} from "@/lib/outbound/resposta-core";
import { estadoDoDemo, travaDoEnvLocal } from "@/lib/outbound/resposta";
import { normalizeEmail } from "@/lib/outbound/store-common";
import type { Contact } from "@/lib/outbound/types";
import type { DashboardData } from "../data";
import { FormComEstado } from "../form-com-estado";
import { PendingPill, SubmitButton } from "../pending";
import { Chip, Code, ContactCell, fmtQuando, REPLY_CLASS_TONES } from "../ui";
import { responderAoLeadAction } from "./respostas-actions";
import { CAIXA, ROTULO, Vazio } from "./secoes";

/**
 * Bloco "Respostas esperando você" da Central (PRD-PROSPECT §6.6, §13.3): cada
 * resposta de gente que o vigia leu, com o texto do lead, a classe sugerida, o
 * rascunho editável e o envio na mesma conversa com UM clique. Interessado no
 * topo, com o tempo desde a chegada (responder em menos de 1 h é o que conta).
 * O e-mail do lead só aparece no tooltip do nome.
 */

/** A partir daqui o tempo de espera fica em destaque: quem responde em menos de 1 h converte mais. */
const META_MIN = 60;

const CONTROLE =
  "w-full rounded-md border border-border bg-surface px-2.5 py-1.5 text-small text-foreground " +
  "hover:border-border-strong focus:border-brand-strong focus:ring-3 focus:ring-brand-strong/20 focus:outline-none";
const PILULA =
  "rounded-full border border-border-strong bg-transparent px-3 py-1.5 text-xs font-semibold text-foreground " +
  "hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus";

const ESTADO: Record<RespostaNaFila["estado"], string> = {
  "a-classificar": "esperando classe",
  "a-responder": "esperando resposta",
  "aguardando-reuniao": "resposta enviada, falta marcar a reunião",
};

function Cartao({
  f,
  contato,
  isDemo,
  linkDaAgenda,
  bloqueio,
  agora,
  utcOffset,
}: {
  f: RespostaNaFila;
  contato: Contact | undefined;
  isDemo: boolean;
  linkDaAgenda: string | null;
  bloqueio: string | undefined;
  agora: Date;
  utcOffset: string;
}) {
  const { item } = f;
  const modelo = rascunhoDeResposta({
    classe: f.classe,
    texto: item.texto,
    primeiroNome: primeiroNomeDe(contato),
    linkDaAgenda,
    // "Agora não" ainda sem classe marcada: o rascunho já mostra o mês que a classificação vai gravar.
    retomarEm:
      item.retomarEm ??
      (f.classe === "not_now" ? dataDeRetomada(item.texto, new Date(item.recebidaEm), utcOffset) : undefined),
  });
  const corpo = item.rascunho?.corpo ?? modelo?.corpo ?? "";
  const atrasada = f.estado !== "aguardando-reuniao" && f.minutosDesdeAChegada >= META_MIN;
  const tituloId = `resposta-${item.id}`;
  const demo = isDemo ? <input type="hidden" name="demo" value="1" /> : null;
  // "Aguardando reunião" conta desde o envio da resposta, não desde a chegada.
  const enviadaHa =
    item.tratamento && f.estado === "aguardando-reuniao"
      ? tempoDesde(Math.max(0, Math.floor((agora.getTime() - Date.parse(item.tratamento.em)) / 60_000)))
      : null;

  return (
    <article
      aria-labelledby={tituloId}
      className={`${CAIXA} relative overflow-hidden p-5 lg:p-6 ${f.quente ? "border-brand-strong/40" : ""}`}
    >
      {f.quente ? (
        <span aria-hidden className="absolute inset-y-0 left-0 w-1 bg-brand shadow-[0_0_12px_rgb(70_235_126/0.6)]" />
      ) : null}
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border pb-4">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {f.quente ? <Chip tone="success">interessado</Chip> : null}
          <h3 id={tituloId} className="text-small">
            {contato ? (
              <ContactCell contact={contato} />
            ) : (
              <span className="text-foreground-muted">(fora da base)</span>
            )}
          </h3>
          <Chip tone="outline">{ESTADO[f.estado]}</Chip>
        </div>
        <p className={`text-xs tabular-nums ${atrasada ? "font-semibold text-warning" : "text-foreground-muted"}`}>
          {enviadaHa ? (
            <>resposta enviada há {enviadaHa}</>
          ) : (
            <>
              chegou há {tempoDesde(f.minutosDesdeAChegada)}
              <span className="text-foreground-subtle"> · {fmtQuando(item.recebidaEm)}</span>
              {atrasada ? " · passou de 1 h" : ""}
            </>
          )}
        </p>
      </header>

      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-8">
        <div className="min-w-0">
          <p className={ROTULO}>O que {primeiroNomeDe(contato) || "a pessoa"} escreveu</p>
          <p className="mt-1 truncate text-xs text-foreground-subtle" title={item.assunto}>
            {item.assunto || "(sem assunto)"}
          </p>
          <blockquote className="mt-2.5 max-h-64 overflow-y-auto rounded-lg border-l-2 border-brand bg-background-secondary/60 px-4 py-3 text-small leading-relaxed whitespace-pre-line text-foreground">
            {semEnderecos(item.texto).trim() || "(sem texto legível)"}
          </blockquote>
          <p className="mt-3 text-xs text-foreground-muted">
            {item.classificacao ? (
              <>
                Classe marcada:{" "}
                <Chip tone={REPLY_CLASS_TONES[item.classificacao]}>{ROTULO_DA_CLASSE[item.classificacao]}</Chip>
                {item.classificadaPor ? (
                  <span className="text-foreground-subtle"> por {item.classificadaPor}</span>
                ) : null}
              </>
            ) : (
              <>
                Sugestão: <Chip tone={REPLY_CLASS_TONES[f.sugestao.classe]}>{ROTULO_DA_CLASSE[f.sugestao.classe]}</Chip>{" "}
                {f.sugestao.segura ? "" : <span className="font-semibold text-warning">confira. </span>}
                {f.sugestao.motivo}
              </>
            )}
          </p>
          {item.retomarEm ? (
            <p className="mt-1 text-xs text-foreground-muted">Retomar em {item.retomarEm} (tarefa no CRM).</p>
          ) : null}
        </div>

        <div className="min-w-0">
          {f.estado === "aguardando-reuniao" ? (
            <FormComEstado action={responderAoLeadAction} className="flex flex-col gap-3">
              <input type="hidden" name="inboxId" value={item.id} />
              {demo}
              <p className="text-small text-foreground">
                A proposta com a agenda já saiu. Quando {primeiroNomeDe(contato) || "a pessoa"} marcar, registre aqui e
                o negócio vai para reunião marcada.
              </p>
              <label className="flex flex-col gap-1 text-xs font-semibold text-foreground">
                Data e hora da reunião
                <input
                  type="datetime-local"
                  name="reuniaoEm"
                  required
                  className={`${CONTROLE} max-w-[16rem] font-normal`}
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <SubmitButton size="sm" name="op" value="reuniao" loadingLabel="Salvando">
                  Reunião marcada
                </SubmitButton>
              </div>
            </FormComEstado>
          ) : (
            <FormComEstado action={responderAoLeadAction} className="flex flex-col gap-3">
              <input type="hidden" name="inboxId" value={item.id} />
              {demo}
              <label className="flex flex-col gap-1 text-xs font-semibold text-foreground">
                Classe
                <select name="classe" defaultValue={f.classe} className={`${CONTROLE} max-w-[16rem] font-normal`}>
                  {CLASSES_DE_RESPOSTA.map((c) => (
                    <option key={c} value={c}>
                      {ROTULO_DA_CLASSE[c]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-foreground">
                <span>
                  Resposta{" "}
                  <span className="font-normal text-foreground-subtle">
                    {item.rascunho
                      ? `(rascunho de ${item.rascunho.por})`
                      : modelo
                        ? "(modelo pela classe; edite à vontade)"
                        : "(sem modelo para esta classe: escreva, ou marque a classe e encerre)"}
                  </span>
                </span>
                <textarea
                  // Remonta quando o rascunho ou a classe mudam no servidor; a auto-atualização não apaga o que está sendo digitado.
                  key={`${item.id}:${f.classe}:${item.rascunho?.criadoEm ?? "modelo"}`}
                  name="corpo"
                  rows={11}
                  defaultValue={corpo}
                  className={`${CONTROLE} font-sans leading-relaxed font-normal`}
                />
              </label>
              <p className="text-xs text-foreground-subtle">
                Sai da sua caixa na mesma conversa do lead, com a assinatura de sempre.
              </p>
              {bloqueio ? (
                <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-semibold text-warning">
                  Não sai agora: {bloqueio}
                </p>
              ) : null}
              <div className="flex flex-wrap items-center gap-2">
                <SubmitButton size="sm" name="op" value="enviar" loadingLabel="Enviando" disabled={Boolean(bloqueio)}>
                  Enviar resposta
                </SubmitButton>
                {/* Em pendência os três desabilitam: dois toques seguidos mandavam a mesma ação duas vezes. */}
                <PendingPill name="op" value="classificar" className={PILULA} pendingLabel="Marcando…">
                  Marcar classe
                </PendingPill>
                <PendingPill name="op" value="salvar" className={PILULA} pendingLabel="Salvando…">
                  Salvar rascunho
                </PendingPill>
                <PendingPill name="op" value="gmail" className={PILULA} pendingLabel="Anotando…">
                  Já respondi pelo Gmail
                </PendingPill>
              </div>
            </FormComEstado>
          )}
        </div>
      </div>
    </article>
  );
}

/** Link de agenda fictício do demo (domínio reservado para exemplos: não leva a lugar nenhum). */
export const LINK_DE_AGENDA_DO_DEMO = "https://agenda.exemplo.example/conversa-de-20-minutos";

export function RespostasEsperando({
  data,
  agora,
  utcOffset,
}: {
  data: DashboardData;
  agora: Date;
  utcOffset: string;
}) {
  const fila = filaDeRespostas(data.inbox, data.deals, agora);
  if (fila.length === 0) {
    return (
      <Vazio titulo="Nenhuma resposta esperando você">
        O vigia da caixa grava as novas sozinho e avisa no Mac. Para ver se ele está rodando:{" "}
        <Code>pnpm outbound:caixa status</Code>
      </Vazio>
    );
  }
  const contatos = new Map(data.contacts.map((c) => [c.id, c]));
  // No demo o modelo de resposta leva um link de EXEMPLO (domínio reservado), nunca a agenda de verdade do
  // ambiente: a tela é mostrada a clientes em potencial.
  const linkDaAgenda = data.isDemo ? LINK_DE_AGENDA_DO_DEMO : process.env.OUTBOUND_BOOKING_URL?.trim() || null;
  const suprimidos = new Set(data.suppressions.map((s) => normalizeEmail(s.email)));
  // Na demo nada sai: a trava do .env.local é só do envio real.
  const travaAtiva = data.isDemo ? true : travaDoEnvLocal();
  // Demo: nada sai (canal falso). As travas de processo real não aparecem como aviso nem travam o botão.
  const estado = data.isDemo ? estadoDoDemo(data.state) : data.state;
  const pausa = caixaPausada(estado, agora);

  return (
    <div className="flex flex-col gap-4">
      {/* Aviso de configuração do ambiente real: quem assiste à demonstração não tem o que fazer com ele. */}
      {!linkDaAgenda && !data.isDemo ? (
        <p className="rounded-lg bg-warning-soft px-4 py-2.5 text-small text-warning">
          Sem link de agenda: os rascunhos pedem dois horários. Para incluir o link, defina{" "}
          <Code>OUTBOUND_BOOKING_URL</Code> no .env.local.
        </p>
      ) : null}
      {pausa ? <p className="rounded-lg bg-warning-soft px-4 py-2.5 text-small text-warning">A {pausa}.</p> : null}
      {fila.map((f) => {
        const contato = contatos.get(f.item.contactId);
        // Confere as travas como se a classe da tela já estivesse marcada (o clique marca e envia junto).
        const bloqueio = bloqueioDaResposta(
          { ...f.item, classificacao: f.classe },
          { sends: data.sends, contato, suprimidos, inbox: data.inbox, state: estado, travaAtiva, agora },
        );
        return (
          <Cartao
            key={f.item.id}
            f={f}
            contato={contato}
            isDemo={data.isDemo}
            linkDaAgenda={linkDaAgenda}
            bloqueio={bloqueio}
            agora={agora}
            utcOffset={utcOffset}
          />
        );
      })}
    </div>
  );
}
