/**
 * Acesso ao console pela rede local.
 *
 * O `next dev` escuta em todas as interfaces: sem esta trava, qualquer aparelho na
 * mesma Wi-Fi abre o console inteiro pelo IP do Mac (e, com OUTBOUND_AUTH_DISABLED,
 * sem login). A regra: fora de produção, quem chega por um endereço que não é o
 * próprio Mac não abre nada do console: 403 no `proxy.ts` e, como segunda
 * barreira, `requireSession()` recusa página e Server Action que não declararam
 * `{ rede: true }`.
 *
 * Decisão de 2026-12-09: a Alicia avalia no próprio Mac do Luigi, então a exceção
 * do Calibrador foi fechada (`CAMINHOS_ABERTOS_NA_REDE` vazio). Para reabrir um
 * caminho, ele entra na lista E a tela declara `{ rede: true }`.
 *
 * Limite honesto: a origem é lida dos cabeçalhos `host` e `x-forwarded-for`, que
 * um cliente pode forjar. É trava contra acesso por engano de quem está na rede,
 * não contra ataque deliberado; por isso a rede só deve ficar aberta durante a
 * sessão de avaliação. Em produção (domínio público com login) nada disto vale.
 *
 * Módulo PURO: sem APIs de request, roda no proxy, no servidor e nos testes.
 */

/** Caminhos que abrem pela rede local. Vazio: todo o console só no próprio Mac. */
export const CAMINHOS_ABERTOS_NA_REDE: readonly string[] = [];

export const MENSAGEM_SO_NO_MAC =
  "Esta página do console só abre no próprio Mac (localhost). Pela rede local nada do console fica disponível.";

interface CabecalhosLegiveis {
  get(nome: string): string | null;
}

function semPorta(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) return h.slice(1, h.indexOf("]") === -1 ? undefined : h.indexOf("]"));
  // IPv6 sem colchetes (x-forwarded-for) tem mais de um ":": não há porta para tirar.
  return (h.match(/:/g) ?? []).length > 1 ? h : (h.split(":")[0] ?? "");
}

/** localhost, *.localhost, 127.0.0.0/8 e ::1, inclusive na forma IPv4 mapeada em IPv6. */
export function ehLoopback(endereco: string): boolean {
  const h = semPorta(endereco).replace(/^::ffff:/, "");
  if (h === "") return false;
  return h === "localhost" || h.endsWith(".localhost") || /^127(?:\.\d{1,3}){3}$/.test(h) || h === "::1";
}

/**
 * A request chegou por outro aparelho? Fora de produção: sim quando o `host` não é
 * o próprio Mac, ou quando o primeiro `x-forwarded-for` aponta para outro endereço.
 */
export function ehAcessoPelaRede(cabecalhos: CabecalhosLegiveis, producao: boolean): boolean {
  if (producao) return false;
  const host = cabecalhos.get("host");
  if (host && !ehLoopback(host)) return true;
  const origem = cabecalhos.get("x-forwarded-for")?.split(",")[0]?.trim();
  return Boolean(origem) && !ehLoopback(origem as string);
}

export function caminhoAbertoNaRede(pathname: string): boolean {
  const limpo = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return CAMINHOS_ABERTOS_NA_REDE.includes(limpo);
}
