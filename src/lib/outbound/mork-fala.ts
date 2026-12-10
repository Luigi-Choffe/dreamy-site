import { localParts, sendDateKey } from "./config";

/**
 * A fala do MORK no topo da Central: até 3 frases curtas, na voz dele, e a
 * expressão do rosto no monitor. Pura e testável: recebe só contagens e
 * datas que a página já calculou e nunca inventa número (cada número dito
 * vem de um campo da entrada).
 *
 * Ordem de prioridade (pedido do Luigi, 2026-12-09):
 *   1. resposta de interessado esperando você
 *   2. alerta (breaker, envios pendentes, ciclo perdido ou com falha, vigia atrasado)
 *   3. reunião marcada
 *   4. outras respostas esperando classe ou resposta
 *   5. estado da automação (desarmada, fora do horário, armada)
 *   6. próximo passo (próximo ciclo, ou o empurrão para a primeira reunião)
 *
 * O rosto segue o item de maior prioridade que entrou na fala.
 */

/** `apaixonado`: olhos de coração, só no recado especial do Calibrador (nunca sai de `falaDoMork` da Central). */
export type EstadoDoRosto = "ok" | "pensando" | "alerta" | "feliz" | "dormindo" | "apaixonado";

export const ESTADOS_DO_ROSTO: readonly EstadoDoRosto[] = ["ok", "pensando", "alerta", "feliz", "dormindo"];

export interface EntradaDaFala {
  agora: Date;
  utcOffset: string;
  /** Primeiro nome de quem opera (settings.operadorNome). Sem ele, a saudação vai sem nome. */
  nome?: string;
  respostas: {
    /** Interessados (marcados ou sugeridos) esperando a sua resposta. */
    interessados: number;
    /** Demais respostas que pedem alguém: sem classe ou sem resposta. */
    outras: number;
  };
  alertas: {
    breaker: boolean;
    /** Envios pendentes de um run interrompido. */
    pendentes: number;
    /** O ciclo agendado passou sem registro no log. */
    cicloPerdido: boolean;
    /** O último ciclo registrado terminou com falha. */
    ultimoCicloFalhou: boolean;
    vigiaAtrasado: boolean;
    /** O vigia nunca leu a caixa. */
    vigiaNuncaLeu: boolean;
  };
  /** Negócios que já chegaram a reunião marcada (meetingStats.geradas). */
  reunioes: number;
  automacao: { armada: boolean };
  enviosHoje: { usados: number; limite: number };
  /** Próximo ciclo agendado da automação (central-core.nextCycle). */
  proximoCiclo: Date;
}

export interface FalaDoMork {
  estado: EstadoDoRosto;
  /** No máximo 3 frases, cada uma terminada em ponto. */
  frases: string[];
}

export const MAX_FRASES = 3;

const DIAS_DA_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

function plural(n: number, um: string, varios: string): string {
  return `${n} ${n === 1 ? um : varios}`;
}

function hhmm(data: Date, utcOffset: string): string {
  const min = localParts(data, utcOffset).minutesOfDay;
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}

function diferencaEmDias(deKey: string, ateKey: string): number {
  return Math.round((Date.parse(`${ateKey}T00:00:00Z`) - Date.parse(`${deKey}T00:00:00Z`)) / 86_400_000);
}

/** "hoje às 15:05", "amanhã às 09:05", "segunda às 09:05". */
export function quandoFalado(alvo: Date, agora: Date, utcOffset: string): string {
  const dias = diferencaEmDias(sendDateKey(agora, utcOffset), sendDateKey(alvo, utcOffset));
  const hora = hhmm(alvo, utcOffset);
  if (dias <= 0) return `hoje às ${hora}`;
  if (dias === 1) return `amanhã às ${hora}`;
  return `${DIAS_DA_SEMANA[localParts(alvo, utcOffset).dayOfWeek]} às ${hora}`;
}

function saudacao(agora: Date, utcOffset: string, nome: string | undefined): string {
  const hora = Math.floor(localParts(agora, utcOffset).minutesOfDay / 60);
  const base = hora >= 5 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";
  const primeiro = nome?.trim().split(/\s+/)[0];
  return primeiro ? `${base}, ${primeiro}.` : `${base}.`;
}

interface Item {
  estado: EstadoDoRosto;
  frase: string;
}

/** Todos os itens que cabem na fala, já na ordem de prioridade. */
function itensDaFala(e: EntradaDaFala): Item[] {
  const itens: Item[] = [];
  const { respostas, alertas } = e;

  // 1. Interessado esperando: é o que vira reunião.
  if (respostas.interessados > 0) {
    itens.push({
      estado: "feliz",
      frase:
        respostas.interessados === 1
          ? "Tem 1 interessado esperando você."
          : `Tem ${respostas.interessados} interessados esperando você.`,
    });
  }

  // 2. Alertas, do mais grave ao mais leve. Só o mais grave entra: a fala é curta, o bloco Agora detalha.
  const alerta = alertas.breaker
    ? "O breaker disparou e eu segurei os envios."
    : alertas.pendentes > 0
      ? `Ficou ${plural(alertas.pendentes, "envio pendente", "envios pendentes")} de um ciclo interrompido.`
      : alertas.ultimoCicloFalhou
        ? "O último ciclo falhou. Vale olhar o log."
        : alertas.cicloPerdido
          ? "Perdi o último ciclo agendado. O Mac dormiu?"
          : alertas.vigiaNuncaLeu
            ? "Ainda não li a caixa de respostas nenhuma vez."
            : alertas.vigiaAtrasado
              ? "Estou atrasado na leitura da caixa."
              : undefined;
  if (alerta) itens.push({ estado: "alerta", frase: alerta });

  // 3. Reunião marcada.
  if (e.reunioes > 0) {
    itens.push({
      estado: "feliz",
      frase: e.reunioes === 1 ? "Já temos 1 reunião marcada." : `Já temos ${e.reunioes} reuniões marcadas.`,
    });
  }

  // 4. Outras respostas pedindo alguém.
  if (respostas.outras > 0) {
    itens.push({
      estado: "pensando",
      frase:
        respostas.outras === 1 ? "Tem 1 resposta esperando você." : `Tem ${respostas.outras} respostas esperando você.`,
    });
  }

  // 5. Estado da automação.
  const proximoHoje = sendDateKey(e.proximoCiclo, e.utcOffset) === sendDateKey(e.agora, e.utcOffset);
  if (!e.automacao.armada) {
    itens.push({ estado: "dormindo", frase: "Automação desarmada. Estou de olho na caixa." });
  } else if (!proximoHoje) {
    itens.push({ estado: "dormindo", frase: "Por hoje os envios acabaram. Volto no próximo ciclo." });
  } else {
    const { usados, limite } = e.enviosHoje;
    itens.push({
      estado: "ok",
      frase:
        usados > 0
          ? `Automação armada, ${usados} de ${limite} envios hoje.`
          : "Automação armada e pronta para o próximo ciclo.",
    });
  }

  // 6. Próximo passo.
  itens.push({ estado: "ok", frase: `Próximo ciclo ${quandoFalado(e.proximoCiclo, e.agora, e.utcOffset)}.` });
  if (e.reunioes === 0 && respostas.interessados === 0) {
    itens.push({ estado: "ok", frase: "Nenhuma reunião ainda. Bora mudar isso." });
  }

  return itens;
}

/**
 * A fala e a expressão do MORK para o momento. A saudação abre a primeira frase
 * ("Bom dia, Luigi. Tem 1 interessado esperando você.") e não conta como frase
 * à parte.
 */
export function falaDoMork(e: EntradaDaFala): FalaDoMork {
  const itens = itensDaFala(e).slice(0, MAX_FRASES);
  const estado = itens[0]?.estado ?? "ok";
  const frases = itens.map((i) => i.frase);
  frases[0] = `${saudacao(e.agora, e.utcOffset, e.nome)} ${frases[0] ?? ""}`.trim();
  return { estado, frases };
}

/**
 * Quebra as frases em linhas do terminal do monitor: cada frase abre com "> ",
 * a continuação recua 2 colunas, palavra longa demais é cortada na marra.
 */
export function linhasDoTerminal(frases: readonly string[], colunas: number): string[] {
  const largura = Math.max(4, Math.floor(colunas)) - 2;
  const linhas: string[] = [];
  for (const frase of frases) {
    const palavras = frase.trim().split(/\s+/).filter(Boolean);
    const daFrase: string[] = [];
    let atual = "";
    for (let palavra of palavras) {
      while (palavra.length > largura) {
        if (atual) {
          daFrase.push(atual);
          atual = "";
        }
        daFrase.push(palavra.slice(0, largura));
        palavra = palavra.slice(largura);
      }
      if (!atual) atual = palavra;
      else if (atual.length + 1 + palavra.length <= largura) atual += ` ${palavra}`;
      else {
        daFrase.push(atual);
        atual = palavra;
      }
    }
    if (atual) daFrase.push(atual);
    daFrase.forEach((l, i) => linhas.push(`${i === 0 ? "> " : "  "}${l}`));
  }
  return linhas;
}
