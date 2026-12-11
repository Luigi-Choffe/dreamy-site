import {
  aplicarAjuste,
  CASOS_CITAVEIS,
  casoDaReferencia,
  FORMAS_DE_PEDIDO,
  hhmm,
  regrasEfetivas,
  type AgenteAjustavel,
  type AjustesDoTime,
  type RegrasEfetivas,
} from "./ajustes-core";
import { cotaDoDia, janelasDoDia, ritmoDoEnvio, tetoDoDia } from "./cartas-envio";
import { addDaysToDateKey, sendDateKey } from "./config";
import { notaDaRubrica } from "./critica";
import { contarPalavras } from "./dossie";
import { dominioDoContato, noticiaRecente } from "./pesquisa";
import { empresaDoContato } from "./cartas-core";
import type { Company, Contact, InboxItem, Letter, OutboundState, Pesquisa, SendRecord } from "./types";

/**
 * PRÉVIA de um ajuste (etapa 3): o efeito calculado com os dados reais, antes de
 * salvar. Módulo PURO. Toda prévia de carta deixa claro que aprovada e enviada
 * não mudam (as regras novas só valem para quem ainda está na fila do revisor).
 */

export interface EntradaDaPrevia {
  ajustes?: AjustesDoTime;
  letters: readonly Letter[];
  contacts: readonly Contact[];
  companies: readonly Company[];
  pesquisas: readonly Pesquisa[];
  inbox: readonly InboxItem[];
  sends: readonly SendRecord[];
  state: OutboundState;
  now: Date;
  utcOffset: string;
  /** Teto e janelas do .env.local (o console vai por cima). */
  tetoDoEnv: number;
  janelasDoEnv: ReadonlyArray<{ startMin: number; endMin: number }>;
}

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

function ultimoLoteReal(letters: readonly Letter[]): string | undefined {
  let lote: string | undefined;
  let mais = "";
  for (const l of letters) if (l.simulada !== true && l.createdAt > mais) [mais, lote] = [l.createdAt, l.lote];
  return lote;
}

function partesDoLote(letters: readonly Letter[], lote: string) {
  const doLote = letters.filter((l) => l.lote === lote && l.simulada !== true);
  return {
    naFila: doLote.filter((l) => l.status === "draft" || l.status === "reprovada"),
    fixas: doLote.filter((l) => l.status === "aprovada" || l.status === "enviada").length,
  };
}

function avisoDasFixas(fixas: number): string {
  return fixas > 0
    ? ` ${plural(fixas, "carta aprovada ou enviada não muda", "cartas aprovadas ou enviadas não mudam")}.`
    : "";
}

/** Como o t1 de cada carta fica com estes limites: quantas reprovam (acima do teto) e quantas levam aviso. */
function contagemDoT1(letters: readonly Letter[], regras: RegrasEfetivas) {
  let reprova = 0;
  let aviso = 0;
  for (const l of letters) {
    const t1 = l.toques.find((t) => t.id === "t1");
    if (!t1) continue;
    const n = contarPalavras(t1.corpo);
    if (n > regras.palavras.t1.max) reprova += 1;
    else if (regras.palavras.t1.aviso !== undefined && n > regras.palavras.t1.aviso) aviso += 1;
  }
  return { reprova, aviso };
}

/** Quantas cartas da fila batem num caso desligado ou numa forma de pedido desligada. */
function contagemDosAjustesDoNix(letters: readonly Letter[], regras: RegrasEfetivas) {
  const desligados = new Set(regras.casosDesligados);
  let casos = 0;
  let pedidos = 0;
  for (const l of letters) {
    if (
      l.fatosUsados.some((ref) => {
        const c = casoDaReferencia(ref);
        return c !== undefined && desligados.has(c);
      })
    )
      casos += 1;
    const p = l.atributos?.pedido;
    if (p && !(regras.pedidosPermitidos as readonly string[]).includes(p)) pedidos += 1;
  }
  return { casos, pedidos };
}

/** As empresas (de contatos ativos) com notícia recente segundo `meses`. */
function empresasComNoticia(input: EntradaDaPrevia, meses: number): Set<string> {
  const dominios = new Set<string>();
  for (const c of input.contacts) {
    if (c.status !== "active") continue;
    const d = dominioDoContato(c, empresaDoContato(c, input.companies));
    if (d) dominios.add(d);
  }
  const out = new Set<string>();
  for (const p of input.pesquisas) {
    if (!dominios.has(p.dominio)) continue;
    if (p.fatos.some((f) => f.fonte === "noticia" && noticiaRecente(f.data, input.now, meses))) out.add(p.dominio);
  }
  return out;
}

/** Até quanto sai hoje e na semana (seg a sex desta semana) com este estado. */
function capacidade(input: EntradaDaPrevia, state: OutboundState) {
  const r = ritmoDoEnvio({ state, tetoConfigurado: input.tetoDoEnv, janelas: input.janelasDoEnv });
  const tetoRampa = tetoDoDia(input.sends, input.now, input.utcOffset, r.teto).teto;
  const hoje = sendDateKey(input.now, input.utcOffset);
  const diaHoje = new Date(`${hoje}T12:00:00Z`).getUTCDay();
  const segunda = addDaysToDateKey(hoje, diaHoje === 0 ? -6 : 1 - diaHoje);
  const cota = (dia: string) => {
    const semana = new Date(`${dia}T12:00:00Z`).getUTCDay();
    if (!r.dias.includes(semana) || janelasDoDia(dia, r.janelas).length === 0) return 0;
    return cotaDoDia(dia, tetoRampa);
  };
  let semana = 0;
  for (let i = 0; i < 5; i += 1) semana += cota(addDaysToDateKey(segunda, i));
  return { hoje: cota(hoje), semana, tetoRampa, janelas: r.janelas };
}

/**
 * O efeito de mudar `agente.campo` para `valor` (undefined = restaurar o padrão),
 * em uma ou duas frases curtas. Lança se o valor está fora do limite.
 */
export function previaDoAjuste(
  input: EntradaDaPrevia,
  mudanca: { agente: AgenteAjustavel; campo: string; valor: unknown },
): string {
  const atuais = regrasEfetivas(input.ajustes);
  const novoDoc = aplicarAjuste(input.ajustes, { ...mudanca, por: "previa", agora: input.now });
  const novas = regrasEfetivas(novoDoc);
  const chave = `${mudanca.agente}.${mudanca.campo}`;

  if (chave === "verbo.t1Max" || chave === "verbo.t1Aviso") {
    const lote = ultimoLoteReal(input.letters);
    if (!lote) return "Nenhum lote real ainda: vale para as próximas cartas.";
    const { naFila, fixas } = partesDoLote(input.letters, lote);
    const antes = contagemDoT1(naFila, atuais);
    const depois = contagemDoT1(naFila, novas);
    return (
      `Com teto ${novas.palavras.t1.max} e alvo ${novas.palavras.t1.aviso}, no lote ${lote}: ` +
      `${plural(depois.reprova, "carta da fila reprova", "cartas da fila reprovam")} pelo tamanho e ${plural(depois.aviso, "leva aviso", "levam aviso")} ` +
      `(${depois.reprova === antes.reprova && depois.aviso === antes.aviso ? "como hoje" : `agora: ${antes.reprova} e ${antes.aviso}`}). Vale na próxima revisão.` +
      avisoDasFixas(fixas)
    );
  }
  if (chave === "verbo.pedidos" || chave === "verbo.casosDesligados") {
    const lote = ultimoLoteReal(input.letters);
    if (!lote) return "Nenhum lote real ainda: vale para as próximas cartas e para o prompt.";
    const { naFila, fixas } = partesDoLote(input.letters, lote);
    const depois = contagemDosAjustesDoNix(naFila, novas);
    const n = chave === "verbo.pedidos" ? depois.pedidos : depois.casos;
    const motivo = chave === "verbo.pedidos" ? "pela forma do pedido" : "por citar um caso desligado";
    return `No lote ${lote}: ${plural(n, "carta da fila reprovaria", "cartas da fila reprovariam")} ${motivo} na próxima revisão. O prompt e a fila passam a dizer isso.${avisoDasFixas(fixas)}`;
  }
  if (chave === "verbo.tom") {
    return novas.tom
      ? `O prompt e as instruções da fila pedem tom ${novas.tom}. Nenhuma carta existente muda.`
      : "Sem preferência de tom: o prompt volta ao texto padrão. Nenhuma carta existente muda.";
  }
  if (chave === "mira.corte" || chave === "mira.pesos") {
    let lote: string | undefined;
    let mais = "";
    for (const l of input.letters)
      if (l.simulada !== true && l.critica && l.critica.em > mais) [mais, lote] = [l.critica.em, l.lote];
    if (!lote) return "Nenhum lote criticado ainda: vale para a próxima crítica.";
    const criticadas = input.letters.filter((l) => l.lote === lote && l.simulada !== true && l.critica);
    const abaixo = (r: RegrasEfetivas) =>
      criticadas.filter((l) => notaDaRubrica(l.critica!.rubrica, r.pesosRubrica) < r.corteCritica).length;
    const [a, d] = [abaixo(atuais), abaixo(novas)];
    return `Com corte ${String(novas.corteCritica).replace(".", ",")}${chave === "mira.pesos" ? " e estes pesos" : ""}: ${plural(d, "carta", "cartas")} do lote ${lote} iriam para reescrita (agora: ${a}). As notas gravadas não mudam; vale na próxima crítica.`;
  }
  if (chave === "garimpo.mesesNoticia") {
    const antes = empresasComNoticia(input, atuais.mesesNoticia);
    const depois = empresasComNoticia(input, novas.mesesNoticia);
    const perdem = [...antes].filter((d) => !depois.has(d)).length;
    const ganham = [...depois].filter((d) => !antes.has(d)).length;
    return (
      `Com ${novas.mesesNoticia} meses: ${depois.size} empresas com gancho recente` +
      (perdem > 0 ? `; ${plural(perdem, "empresa deixa", "empresas deixam")} de ter` : "") +
      (ganham > 0 ? `; ${plural(ganham, "empresa passa", "empresas passam")} a ter` : "") +
      `. Vale para o dossiê e para o revisor ("recente") na próxima revisão.`
    );
  }
  if (chave === "trato.prazoHoras" || chave === "trato.lembrete") {
    const prazo = novas.prazoClassificarHoras * 3_600_000;
    const atrasadas = input.inbox.filter(
      (i) => i.tipo === "resposta" && !i.classificacao && input.now.getTime() - Date.parse(i.recebidaEm) >= prazo,
    ).length;
    return (
      `Com ${novas.prazoClassificarHoras} h: ${plural(atrasadas, "resposta já passou", "respostas já passaram")} do prazo. ` +
      (novas.lembreteClassificar
        ? "O vigia cria um lembrete no Hoje para cada uma (uma vez só por resposta)."
        : "Sem lembrete no Hoje.")
    );
  }
  if (chave.startsWith("mork.")) {
    const antes = capacidade(input, input.state);
    const depois = capacidade(input, { ...input.state, ajustes: novoDoc });
    const janelas = depois.janelas.map((j) => `${hhmm(j.startMin)} a ${hhmm(j.endMin)}`).join(" e ");
    return (
      `Hoje sairiam até ${depois.hoje}; na semana até ${depois.semana} (sem esta mudança: ${antes.hoje} e ${antes.semana}). ` +
      `Janelas ${janelas}; a rampa continua valendo (${depois.tetoRampa} por dia agora). ` +
      (chave === "mork.manha" || chave === "mork.tarde" || chave === "mork.dias"
        ? "O plano respeita no próximo gatilho; horário fora dos gatilhos instalados pede reinstalar o agendamento das cartas."
        : "Nada liga envio desligado nem retoma pausa.")
    );
  }
  return "";
}

export { CASOS_CITAVEIS, FORMAS_DE_PEDIDO };
