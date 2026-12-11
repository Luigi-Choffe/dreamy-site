import { addDaysToDateKey } from "./config";
import { ehDiaUtil } from "./cartas-envio";

/**
 * Janela ideal para a mensagem do LinkedIn de uma carta (pedido do Luigi,
 * 2026-12-11: "não quero que recebam mensagem no LinkedIn sem receber o e-mail").
 *
 * Regra (PURA, horário de São Paulo, -03:00, sem horário de verão):
 * - nunca antes de o e-mail sair: a tarefa só nasce com o t1 aceito pela caixa;
 * - começa 1 hora depois do e-mail (tempo de ele aparecer e ser visto), arredondado
 *   para o próximo quarto de hora, e dura 2 horas;
 * - só em horário comercial, das 09:00 às 17:30. Se o início cair depois das 16:00,
 *   ou fora de dia útil, passa para o próximo dia útil, das 09:00 às 11:00.
 */

const OFFSET = "-03:00";
const ABRE = "09:00";
const FECHA = "17:30";
const ULTIMO_INICIO = "16:00";
const ESPERA_MIN = 60;
const DURACAO_MIN = 120;

export type EstadoJanela = "cedo" | "agora" | "passou";

export interface JanelaLinkedin {
  emailEm: Date;
  inicio: Date;
  fim: Date;
  estado: EstadoJanela;
}

function keyEHora(d: Date): { key: string; hhmm: string } {
  const local = new Date(d.getTime() - 3 * 60 * 60 * 1000).toISOString();
  return { key: local.slice(0, 10), hhmm: local.slice(11, 16) };
}

function em(key: string, hhmm: string): Date {
  return new Date(`${key}T${hhmm}:00${OFFSET}`);
}

function proximoDiaUtil(key: string): string {
  let k = addDaysToDateKey(key, 1);
  while (!ehDiaUtil(k)) k = addDaysToDateKey(k, 1);
  return k;
}

export function janelaIdealLinkedin(emailEm: Date, now: Date): JanelaLinkedin {
  const quarto = 15 * 60 * 1000;
  let inicio = new Date(Math.ceil((emailEm.getTime() + ESPERA_MIN * 60 * 1000) / quarto) * quarto);
  const { key, hhmm } = keyEHora(inicio);
  if (!ehDiaUtil(key) || hhmm > ULTIMO_INICIO) {
    inicio = em(proximoDiaUtil(key), ABRE);
  } else if (hhmm < ABRE) {
    inicio = em(key, ABRE);
  }
  const fechaNoDia = em(keyEHora(inicio).key, FECHA);
  const fim = new Date(Math.min(inicio.getTime() + DURACAO_MIN * 60 * 1000, fechaNoDia.getTime()));
  const estado: EstadoJanela = now < inicio ? "cedo" : now <= fim ? "agora" : "passou";
  return { emailEm, inicio, fim, estado };
}

const DIAS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];

/** "hoje às 10:28", "amanhã às 09:00" ou "sex 11/12 às 10:28", no horário de São Paulo. */
export function rotuloQuando(d: Date, now: Date): string {
  const a = keyEHora(d);
  return `${rotuloDia(a.key, now)} às ${a.hhmm}`;
}

function rotuloDia(key: string, now: Date): string {
  const hoje = keyEHora(now).key;
  if (key === hoje) return "hoje";
  if (key === addDaysToDateKey(hoje, 1)) return "amanhã";
  if (key === addDaysToDateKey(hoje, -1)) return "ontem";
  return diaCurto(key);
}

function diaCurto(key: string): string {
  const dia = DIAS[new Date(`${key}T12:00:00Z`).getUTCDay()];
  return `${dia} ${key.slice(8, 10)}/${key.slice(5, 7)}`;
}

/** "hoje, das 11:30 às 13:30" / "seg 14/12, das 09:00 às 11:00". */
export function rotuloJanela(j: JanelaLinkedin, now: Date): string {
  const i = keyEHora(j.inicio);
  const f = keyEHora(j.fim);
  return `${rotuloDia(i.key, now)}, das ${i.hhmm} às ${f.hhmm}`;
}
