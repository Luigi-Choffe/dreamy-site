import type { OutboundState } from "./types";

/** Compartilhado pelos dois stores (arquivos e Postgres) — evita import circular. */
export const DEFAULT_STATE: OutboundState = { armed: false };

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Chave para COMPARAR dois endereços (supressão, duplicata), nunca para enviar nem para gravar: a mesma
 * caixa escrita de outro jeito tem de bater. `gmail.com` e `googlemail.com` são a mesma caixa, e nela os
 * pontos e o sufixo `+algo` não contam; nos demais domínios só o `+algo` é ignorado. Sem isso, quem pediu
 * para sair como `ana.silva@gmail.com` voltava a receber como `anasilva+dreamy@googlemail.com`.
 */
export function chaveDeEmail(email: string): string {
  const limpo = normalizeEmail(email);
  const arroba = limpo.lastIndexOf("@");
  if (arroba <= 0) return limpo;
  let local = limpo.slice(0, arroba);
  let dominio = limpo.slice(arroba + 1);
  if (dominio === "googlemail.com") dominio = "gmail.com";
  const mais = local.indexOf("+");
  if (mais > 0) local = local.slice(0, mais);
  if (dominio === "gmail.com") local = local.replace(/\./g, "");
  return `${local}@${dominio}`;
}

/** Lock considerado obsoleto (processo morto) depois deste prazo. */
export const LOCK_STALE_MS = 10 * 60_000;
/** Tempo máximo esperando outro comando terminar. */
export const LOCK_WAIT_MS = 60_000;
