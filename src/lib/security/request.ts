import { randomUUID } from "node:crypto";

/** ID de request para correlação de logs (usa o do proxy/host quando existir). */
export function getRequestId(headers: Headers): string {
  return headers.get("x-request-id") ?? headers.get("x-vercel-id") ?? randomUUID();
}

/** IP do cliente atrás de proxies confiáveis (Vercel/Cloudflare) — usado só para rate limit. */
export function getClientIp(headers: Headers): string {
  const xff = headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0]!.trim();
  return headers.get("x-real-ip") ?? headers.get("cf-connecting-ip") ?? "unknown";
}

/**
 * O pedido veio da própria página? Toda rota POST (`route.ts`) confere isto: Server Actions já nascem com
 * a conferência de origem, rotas não. Vale o `Origin` igual ao host do pedido; sem `Origin` (alguns
 * navegadores em pedido do mesmo site), vale `Sec-Fetch-Site: same-origin`. Sem nenhum dos dois, recusa.
 */
export function pedidoDaMesmaOrigem(h: Pick<Headers, "get">): boolean {
  const origem = h.get("origin");
  const host = h.get("x-forwarded-host") ?? h.get("host");
  if (origem) {
    try {
      return Boolean(host) && new URL(origem).host === host;
    } catch {
      return false;
    }
  }
  return h.get("sec-fetch-site") === "same-origin";
}
