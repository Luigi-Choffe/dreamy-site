import { z } from "zod";
import { descreverValor, CAMPOS, regrasEfetivas, ROTULO_DO_CAMPO, valorAtual, linhasDosAjustes } from "./ajustes-core";
import type { AgenteAjustavel } from "./ajustes-core";
import { itensDaBandeja, ROTULO_DO_TIPO, type Bandeja, type TipoDoItem } from "./bandeja-core";
import { empresaDoContato } from "./cartas-core";
import { motivoDaPausa, planejarEnvioDeCartas, type JanelaDeCartas } from "./cartas-envio";
import { localParts, sendDateKey, type SendWindow } from "./config";
import { notaDaRubrica } from "./critica";
import {
  filaDaCadeira,
  numerosDaMira,
  numerosDaTay,
  numerosDoNix,
  numerosDoThao,
  numerosDoZed,
  type NumeroDaFicha,
} from "./ficha-core";
import { ganchoDaPesquisa, mapaDePesquisa, noticiaRecente } from "./pesquisa";
import { resumoDosLimites } from "./regras-carta";
import { cadeiraDaDemanda } from "./team-bi";
import { TEAM, type SeatSlug } from "./team";
import type {
  AgentActivity,
  Company,
  Contact,
  CrmTask,
  Deal,
  Demand,
  Enrollment,
  InboxItem,
  Letter,
  OutboundState,
  Pesquisa,
  Reply,
  SendRecord,
  Suppression,
} from "./types";

/**
 * CONVERSAR COM CADA AGENTE (docs/AQUARIO-INTERATIVO.md, etapa 4). Módulo PURO:
 * persona curta de cada cadeira (resumo das definições do time, escrito aqui; os
 * arquivos de agente não são lidos em runtime), o contexto REAL que cada um
 * enxerga (montado das funções da ficha, da bandeja, dos ajustes, da crítica e
 * da pesquisa), o prompt e a leitura da resposta com a proposta de demanda
 * validada (zod). O chat só lê: a proposta vira demanda apenas com clique e
 * confirmação humana.
 *
 * PII: nada de e-mail, telefone ou link chega ao modelo (`redigirPii` em tudo
 * que vem de texto livre); contato só por primeiro nome e empresa.
 */

export { PERSONAS, type PersonaDoAgente } from "./chat-personas";
import { PERSONAS } from "./chat-personas";

/* ─── Redação de PII ──────────────────────────────────────────────────────── */

/** E-mail, telefone e link viram marcadores. Tudo que vem de texto livre passa por aqui. */
export function redigirPii(texto: string): string {
  // Um UUID tem grupos de dígitos com cara de telefone ("1234-4567"): as refs que o chat usa para amarrar
  // a proposta à carta ou à demanda ([carta:<uuid>]) saíam corrompidas. Os UUIDs ficam de fora da troca.
  const uuids: string[] = [];
  const guardado = texto.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, (id) => {
    uuids.push(id);
    return `\u0000${uuids.length - 1}\u0000`;
  });
  return guardado
    .replace(/\S+@\S+/g, "[contato]")
    .replace(/\bhttps?:\/\/\S+|\bwww\.\S+/gi, "[link]")
    .replace(/\+?\(?\d{2,3}\)?[\s.-]?\d{4,5}[\s.-]?\d{4}\b/g, "[telefone]")
    .replace(/\u0000(\d+)\u0000/g, (_, i: string) => uuids[Number(i)] ?? "");
}

function cortar(s: string, n: number): string {
  const limpo = s.replace(/\s+/g, " ").trim();
  return limpo.length <= n ? limpo : `${limpo.slice(0, n - 1).trimEnd()}…`;
}

function quem(contato: Contact | undefined): string {
  if (!contato) return "contato";
  const nome = contato.nome.trim().split(/\s+/)[0] || "contato";
  return contato.empresa?.trim() ? `${nome} (${contato.empresa.trim()})` : nome;
}

const fmtNota = (n: number) => n.toFixed(1).replace(".", ",");

function numeros(lista: readonly NumeroDaFicha[]): string {
  return lista.map((n) => `${n.rotulo}: ${n.valor}${n.detalhe ? ` (${n.detalhe})` : ""}`).join(" · ");
}

function bandejaDo(bandeja: Bandeja, tipo: TipoDoItem, n = 8): string {
  const itens = bandeja[tipo].filter((i) => !i.naFila).slice(0, n);
  if (itens.length === 0) return `${ROTULO_DO_TIPO[tipo].plural}: nenhuma livre.`;
  return `${ROTULO_DO_TIPO[tipo].plural} (ref para propor demanda): ${itens
    .map((i) => `[${i.ref}] ${i.alvo}${i.detalhe ? `, ${i.detalhe}` : ""}`)
    .join(" · ")}`;
}

/* ─── Dados e contexto ────────────────────────────────────────────────────── */

export interface DadosDoChat {
  contacts: readonly Contact[];
  companies: readonly Company[];
  pesquisas: readonly Pesquisa[];
  letters: readonly Letter[];
  inbox: readonly InboxItem[];
  replies: readonly Reply[];
  tasks: readonly CrmTask[];
  demands: readonly Demand[];
  activities: readonly AgentActivity[];
  sends: readonly SendRecord[];
  suppressions: readonly Suppression[];
  enrollments: readonly Enrollment[];
  deals: readonly Deal[];
  state: OutboundState;
  now: Date;
  utcOffset: string;
  window: SendWindow;
  tetoDoEnv: number;
  janelasDoEnv: readonly JanelaDeCartas[];
}

const ABERTA = new Set(["pendente", "em_andamento"]);

function ultimoLoteReal(letters: readonly Letter[]): string | undefined {
  let lote: string | undefined;
  let mais = "";
  for (const l of letters) if (l.simulada !== true && l.createdAt > mais) [mais, lote] = [l.createdAt, l.lote];
  return lote;
}

function ajustesAtivos(d: DadosDoChat, agente: AgenteAjustavel): string {
  const campos = CAMPOS[agente].filter((c) => valorAtual(d.state.ajustes, agente, c) !== undefined);
  if (campos.length === 0) return "Ajustes do console: nenhum (vale o padrão).";
  return `Ajustes do console (provisórios): ${campos
    .map(
      (c) =>
        `${ROTULO_DO_CAMPO[`${agente}.${c}`] ?? c} = ${descreverValor(agente, c, valorAtual(d.state.ajustes, agente, c))}`,
    )
    .join(" · ")}.`;
}

function contextoDaMira(d: DadosDoChat): string[] {
  const regras = regrasEfetivas(d.state.ajustes);
  const mira = numerosDaMira({ letters: d.letters, contacts: d.contacts });
  const contatos = new Map(d.contacts.map((c) => [c.id, c]));
  const criticadas = d.letters
    .filter((l) => l.lote === mira.lote && l.simulada !== true && l.critica)
    .map((l) => ({ l, nota: notaDaRubrica(l.critica!.rubrica, regras.pesosRubrica) }))
    .sort((a, b) => a.nota - b.nota)
    .slice(0, 12);
  const pesos = Object.entries(regras.pesosRubrica)
    .map(([k, v]) => `${k} ${String(v).replace(".", ",")}`)
    .join(", ");
  return [
    `Rubrica: gente, especifico, fato, pedido, apagaria, corrido, ideia (0 a 10). Pesos: ${pesos}. Nota de corte: ${String(regras.corteCritica).replace(".", ",")}.`,
    `Números: ${numeros(mira.numeros)}.`,
    mira.lote
      ? `Cartas do lote ${mira.lote}, da menor nota para a maior (id curto, para citar):\n` +
        criticadas
          .map(({ l, nota }) => {
            const c = l.critica!;
            const rub = Object.entries(c.rubrica)
              .map(([k, v]) => `${k} ${v}`)
              .join(", ");
            const reescrita = (c.reescrita ?? [])
              .map((t) => `${t.id}: "${cortar(redigirPii(t.corpo), 220)}"`)
              .join(" | ");
            return `- [carta:${l.id}] ${quem(contatos.get(l.contactId))}, status ${l.status}, nota ${fmtNota(nota)} (${rub})${
              c.apagaria ? `; apagaria: "${cortar(redigirPii(c.apagaria), 160)}"` : ""
            }${c.comentario ? `; comentário: "${cortar(redigirPii(c.comentario), 140)}"` : ""}${
              reescrita ? `; reescrita sugerida: ${reescrita}` : ""
            }`;
          })
          .join("\n")
      : "Nenhum lote criticado ainda.",
  ];
}

function contextoDoNix(d: DadosDoChat): string[] {
  const regras = regrasEfetivas(d.state.ajustes);
  const nix = numerosDoNix(d.letters);
  const lote = ultimoLoteReal(d.letters);
  const contatos = new Map(d.contacts.map((c) => [c.id, c]));
  const doLote = d.letters
    .filter((l) => l.lote === lote && l.simulada !== true)
    .sort(
      (a, b) =>
        Number(b.status === "reprovada") - Number(a.status === "reprovada") || (a.notaFinal ?? 0) - (b.notaFinal ?? 0),
    )
    .slice(0, 14);
  const linhas = doLote.map((l) => {
    const avisos = (l.notas?.lint ?? []).slice(0, 3).map((x) => cortar(redigirPii(x), 120));
    return `- [carta:${l.id}] ${quem(contatos.get(l.contactId))}, ${l.status}, nota do revisor ${
      typeof l.notaFinal === "number" ? fmtNota(l.notaFinal) : "sem nota"
    }${l.notas ? ` (fato ${l.notas.fato}, humanidade ${l.notas.humanidade}, semelhança ${l.notas.semelhanca})` : ""}${
      avisos.length > 0 ? `; achados: ${avisos.join(" | ")}` : ""
    }`;
  });
  return [
    `Regras efetivas: ${resumoDosLimites(regras.palavras)} ${linhasDosAjustes(regras).join(" ")}`.trim(),
    ajustesAtivos(d, "verbo"),
    `Números: ${numeros(nix.numeros)}.`,
    lote ? `Cartas do lote ${lote} (reprovadas primeiro):\n${linhas.join("\n")}` : "Nenhum lote real ainda.",
  ];
}

function contextoDoThao(d: DadosDoChat): string[] {
  const regras = regrasEfetivas(d.state.ajustes);
  const thao = numerosDoThao({ contacts: d.contacts, companies: d.companies, pesquisas: d.pesquisas, now: d.now });
  const mapa = mapaDePesquisa({
    contacts: d.contacts,
    companies: d.companies,
    pesquisas: d.pesquisas,
    empresaDoContato: (c) => empresaDoContato(c, d.companies),
  });
  const porDominio = new Map(d.pesquisas.map((p) => [p.dominio, p]));
  const com = mapa.empresas
    .filter((e) => e.fatos > 0)
    .slice(0, 10)
    .map((e) => {
      const p = porDominio.get(e.dominio);
      const g = ganchoDaPesquisa(p);
      const recente = p?.fatos.some((f) => f.fonte === "noticia" && noticiaRecente(f.data, d.now, regras.mesesNoticia));
      return `- ${e.empresa} (${e.contatos} contatos, ${e.fatos} fatos${recente ? ", notícia recente" : ""})${
        g ? `: gancho "${cortar(redigirPii(g.texto), 160)}"${g.data ? ` (${g.data})` : ""}` : ""
      }`;
    });
  return [
    `Notícia conta como recente até ${regras.mesesNoticia} meses.`,
    `Números: ${numeros(thao.numeros)}.`,
    com.length > 0 ? `Empresas com pesquisa:\n${com.join("\n")}` : "Nenhuma empresa pesquisada ainda.",
  ];
}

function contextoDaTay(d: DadosDoChat): string[] {
  const regras = regrasEfetivas(d.state.ajustes);
  const contatos = new Map(d.contacts.map((c) => [c.id, c]));
  const pendentes = d.inbox
    .filter((i) => i.tipo === "resposta" && !i.classificacao)
    .sort((a, b) => a.recebidaEm.localeCompare(b.recebidaEm))
    .slice(0, 8)
    .map((i) => {
      const horas = Math.floor((d.now.getTime() - Date.parse(i.recebidaEm)) / 3_600_000);
      return `- [resposta:${i.id}] ${quem(contatos.get(i.contactId))}, há ${horas} h${
        horas >= regras.prazoClassificarHoras ? " (PRAZO ESTOURADO)" : ""
      }: "${cortar(redigirPii(i.texto), 300)}"`;
    });
  return [
    `Prazo para classificar: ${regras.prazoClassificarHoras} h; lembrete no Hoje ${regras.lembreteClassificar ? "ligado" : "desligado"}.`,
    `Números: ${numeros(numerosDaTay({ inbox: d.inbox, replies: d.replies, tasks: d.tasks, now: d.now, utcOffset: d.utcOffset }))}.`,
    pendentes.length > 0
      ? `Respostas sem classificação (mais antigas primeiro; texto já sem e-mail, telefone e link):\n${pendentes.join("\n")}`
      : "Nenhuma resposta esperando classificação.",
  ];
}

function contextoDoZed(d: DadosDoChat): string[] {
  const daCadeira = d.demands.filter((x) => cadeiraDaDemanda(x) === "forja");
  const abertas = daCadeira.filter((x) => ABERTA.has(x.status)).slice(0, 10);
  const feitas = daCadeira
    .filter((x) => x.status === "concluida" && x.doneAt && d.now.getTime() - Date.parse(x.doneAt) <= 7 * 86_400_000)
    .slice(0, 8);
  return [
    `Números: ${numeros(numerosDoZed(d.demands, d.now))}.`,
    `Abertas: ${abertas.map((x) => `[${x.status}${x.priority === "alta" ? ", alta" : ""}] ${x.title}`).join(" · ") || "nenhuma"}.`,
    `Concluídas na semana: ${feitas.map((x) => x.title).join(" · ") || "nenhuma"}.`,
  ];
}

function contextoDoMork(d: DadosDoChat): string[] {
  const hoje = sendDateKey(d.now, d.utcOffset);
  const plano = planejarEnvioDeCartas({
    letters: d.letters,
    contacts: d.contacts,
    sends: d.sends,
    suppressions: d.suppressions,
    replies: d.replies,
    enrollments: d.enrollments,
    inbox: d.inbox,
    state: d.state,
    now: d.now,
    utcOffset: d.utcOffset,
    window: d.window,
    tetoConfigurado: d.tetoDoEnv,
    janelas: d.janelasDoEnv,
  });
  const interessados = d.replies.filter((r) => r.classification === "interested").length;
  const porEstagio = new Map<string, number>();
  for (const deal of d.deals) porEstagio.set(deal.stage, (porEstagio.get(deal.stage) ?? 0) + 1);
  const abertas = d.demands.filter((x) => ABERTA.has(x.status)).slice(0, 10);
  const recentes = [...d.activities].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 10);
  const ajustes = (["mork", "verbo", "mira", "garimpo", "trato"] as const)
    .map((a) => ajustesAtivos(d, a))
    .filter((s) => !s.includes("nenhum"));
  return [
    `Hoje: ${hoje}, ${Math.floor(localParts(d.now, d.utcOffset).minutesOfDay / 60)}h. Automação ${d.state.armed ? "armada" : "desarmada"}${d.state.breakerTrippedAt ? ", circuit breaker DISPARADO" : ""}.`,
    `Cartas hoje: ${plano.teto.usadosHoje} de ${plano.teto.teto} pela caixa; prontas para sair agora: ${plano.elegiveis}; ${
      plano.bloqueio
        ? `nada sai agora: ${cortar(plano.bloqueio, 200)}`
        : `${plano.itens.length} sairiam no próximo gatilho`
    }.`,
    motivoDaPausa(d.state) ? `Envio de cartas PAUSADO: ${motivoDaPausa(d.state)}.` : "Envio de cartas: sem pausa.",
    ajustes.length > 0 ? ajustes.join(" ") : "Nenhum ajuste de agente ativo.",
    `Respostas: ${d.replies.length} (interessados ${interessados}). Pipeline: ${
      [...porEstagio.entries()].map(([e, n]) => `${e} ${n}`).join(", ") || "vazio"
    }.`,
    `Demandas abertas: ${
      abertas
        .map(
          (x) =>
            `[${x.status}${x.priority === "alta" ? ", alta" : ""}] ${x.title} (${TEAM.find((s) => s.slug === cadeiraDaDemanda(x))?.nome})`,
        )
        .join(" · ") || "nenhuma"
    }.`,
    `Últimos registros: ${recentes.map((a) => `${a.at.slice(0, 16)} ${cortar(redigirPii(a.summary), 120)}`).join(" · ") || "nenhum"}.`,
  ];
}

/**
 * O contexto real de um agente, compacto (top N por bloco) e sem PII. Inclui a
 * fila da cadeira e os itens da bandeja que ele aceita, com a `ref` para propor
 * demanda.
 */
export function contextoDoAgente(slug: SeatSlug, d: DadosDoChat): string {
  const bandeja = itensDaBandeja({
    contacts: d.contacts,
    companies: d.companies,
    pesquisas: d.pesquisas,
    letters: d.letters,
    inbox: d.inbox,
    demands: d.demands,
  });
  const fila = filaDaCadeira(slug, d.demands, d.now)
    .slice(0, 8)
    .map((f) => `[${f.status}${f.priority === "alta" ? ", alta" : ""}, ${f.idadeDias} d] ${f.title}`);
  const especificos: Record<SeatSlug, () => string[]> = {
    mira: () => [...contextoDaMira(d), bandejaDo(bandeja, "lote")],
    verbo: () => [...contextoDoNix(d), bandejaDo(bandeja, "carta")],
    garimpo: () => [...contextoDoThao(d), bandejaDo(bandeja, "empresa", 10)],
    trato: () => [...contextoDaTay(d), bandejaDo(bandeja, "resposta")],
    forja: () => contextoDoZed(d),
    mork: () => [
      ...contextoDoMork(d),
      ...(["empresa", "carta", "lote", "resposta"] as const).map((t) => bandejaDo(bandeja, t, 4)),
    ],
  };
  return [...especificos[slug](), `Minha fila: ${fila.join(" · ") || "vazia"}.`].map(redigirPii).join("\n");
}

/* ─── Prompt ──────────────────────────────────────────────────────────────── */

export interface TurnoDoChat {
  papel: "voce" | "agente";
  texto: string;
}

const CADEIRAS = TEAM.filter((s) => s.hired).map((s) => `${s.slug} (${s.nome}, ${s.cargo})`);

export function buildAgentChatPrompt(
  slug: SeatSlug,
  contexto: string,
  historico: readonly TurnoDoChat[],
  pergunta: string,
): string {
  const seat = TEAM.find((s) => s.slug === slug)!;
  const conversa = historico
    .map((t) => `${t.papel === "voce" ? "Usuário" : seat.nome}: ${redigirPii(t.texto)}`)
    .join("\n");
  return [
    `${PERSONAS[slug].papel} Estou respondendo ao Luigi dentro do console interno da Dreamy.`,
    "Responda em primeira pessoa, em português do Brasil, direto e específico, em no máximo 120 palavras.",
    "Use SOMENTE os dados do contexto abaixo. Se o dado não estiver lá, diga que não está à mão e aponte a aba do console mais próxima. Nunca invente número, nota ou carta. Não use travessão.",
    "Você não executa nada. Se a resposta pedir trabalho de alguém do time, proponha UMA demanda; ela só é criada se o Luigi clicar e confirmar.",
    `Cadeiras: ${CADEIRAS.join("; ")}.`,
    'Responda SOMENTE um JSON válido: {"resposta": "texto", "demanda": null} ou {"resposta": "texto", "demanda": {"titulo": "até 90 caracteres", "cadeira": "slug da cadeira", "prioridade": "normal" | "alta", "ref": "a ref entre colchetes do contexto, se houver"}}.',
    "",
    "=== MEU CONTEXTO (agora) ===",
    redigirPii(contexto),
    conversa ? `\n=== CONVERSA ATÉ AQUI ===\n${conversa}` : "",
    "",
    `Usuário: ${redigirPii(pergunta)}`,
  ].join("\n");
}

/* ─── Resposta e proposta ─────────────────────────────────────────────────── */

const SLUGS = TEAM.filter((s) => s.hired).map((s) => s.slug) as [SeatSlug, ...SeatSlug[]];
export const REF_RE = /^(empresa|carta|lote|resposta):[\w.@-]{1,120}$/;

export const propostaSchema = z.object({
  titulo: z.string().trim().min(4).max(90),
  cadeira: z.enum(SLUGS),
  prioridade: z.enum(["normal", "alta"]).default("normal"),
  ref: z.string().trim().regex(REF_RE).optional().catch(undefined),
});

export type PropostaDeDemanda = z.infer<typeof propostaSchema>;

export interface RespostaDoAgente {
  resposta: string;
  demanda?: PropostaDeDemanda;
}

function semTravessao(s: string): string {
  return s
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/ {2,}/g, " ")
    .trim();
}

/**
 * Lê a saída do modelo: JSON com "resposta" e "demanda" (validada por zod). Fora
 * do formato, o texto inteiro vira resposta e não há proposta: nada é criado.
 */
export function lerRespostaDoAgente(raw: string): RespostaDoAgente {
  const inicio = raw.indexOf("{");
  const fim = raw.lastIndexOf("}");
  if (inicio >= 0 && fim > inicio) {
    try {
      const obj = JSON.parse(raw.slice(inicio, fim + 1)) as { resposta?: unknown; demanda?: unknown };
      if (typeof obj.resposta === "string" && obj.resposta.trim()) {
        const proposta = obj.demanda ? propostaSchema.safeParse(obj.demanda) : null;
        return {
          resposta: semTravessao(redigirPii(obj.resposta)),
          ...(proposta?.success ? { demanda: { ...proposta.data, titulo: semTravessao(proposta.data.titulo) } } : {}),
        };
      }
    } catch {
      // cai no texto puro abaixo
    }
  }
  return { resposta: semTravessao(redigirPii(raw)) };
}

/* ─── Demo (sem IA): resposta montada do próprio contexto ─────────────────── */

const ROTULO_DEMO = " (Resposta de demonstração, montada dos dados do console sem IA.)";

/** No modo demo o chat não chama API externa: cada agente responde com o dado mais útil dele. */
export function respostaDeDemo(slug: SeatSlug, d: DadosDoChat): RespostaDoAgente {
  const regras = regrasEfetivas(d.state.ajustes);
  const contatos = new Map(d.contacts.map((c) => [c.id, c]));
  if (slug === "mira") {
    const mira = numerosDaMira({ letters: d.letters, contacts: d.contacts });
    const pior = d.letters
      .filter((l) => l.lote === mira.lote && l.critica && l.simulada !== true)
      .sort((a, b) => a.critica!.nota - b.critica!.nota)[0];
    if (!pior) return { resposta: `Ainda não li nenhum lote.${ROTULO_DEMO}` };
    const c = pior.critica!;
    return {
      // Só diz "abaixo do corte" quando está: com o lote inteiro acima do corte, a pior nota ainda passa.
      resposta: `A que mais me preocupa é a carta de ${quem(contatos.get(pior.contactId))}: nota ${fmtNota(c.nota)}, ${
        c.nota < regras.corteCritica
          ? `abaixo do corte de ${regras.corteCritica}`
          : `a mais baixa do lote (o corte é ${regras.corteCritica}, ela passa)`
      }. ${
        c.apagaria ? `O que faria apagar: ${c.apagaria}. ` : ""
      }A nota mais baixa foi em "${Object.entries(c.rubrica).sort((a, b) => (a[1] as number) - (b[1] as number))[0]?.[0]}". ${c.nota < regras.corteCritica ? "Vale o NIX reescrever o t1 antes do aprovo." : "Se sobrar tempo, vale o NIX olhar o t1 dela."}${ROTULO_DEMO}`,
      demanda: {
        titulo: `Reescrever carta: ${quem(contatos.get(pior.contactId))}`,
        cadeira: "verbo",
        prioridade: c.nota < 6 ? "alta" : "normal",
        ref: `carta:${pior.id}`,
      },
    };
  }
  if (slug === "verbo") {
    const nix = numerosDoNix(d.letters);
    return { resposta: `No lote ${nix.lote ?? "atual"}: ${numeros(nix.numeros)}.${ROTULO_DEMO}` };
  }
  if (slug === "garimpo") {
    const thao = numerosDoThao({ contacts: d.contacts, companies: d.companies, pesquisas: d.pesquisas, now: d.now });
    const primeira = thao.semPesquisa[0];
    return {
      resposta: `${numeros(thao.numeros)}. ${primeira ? `Começaria por ${primeira.empresa}, que tem ${primeira.contatos} contatos ativos sem gancho.` : ""}${ROTULO_DEMO}`,
    };
  }
  if (slug === "trato") {
    return {
      resposta: `${numeros(numerosDaTay({ inbox: d.inbox, replies: d.replies, tasks: d.tasks, now: d.now, utcOffset: d.utcOffset }))}.${ROTULO_DEMO}`,
    };
  }
  if (slug === "forja") return { resposta: `${numeros(numerosDoZed(d.demands, d.now))}.${ROTULO_DEMO}` };
  return {
    resposta: `No demo o funil tem ${d.replies.filter((r) => r.classification === "interested").length} interessados e ${d.demands.filter((x) => ABERTA.has(x.status)).length} demandas abertas. A ação mais importante é responder o interessado mais recente (aba Hoje).${ROTULO_DEMO}`,
  };
}
