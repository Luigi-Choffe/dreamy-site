import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import {
  CABECALHOS_DA_TRIAGEM,
  decodificarParteMime,
  enderecoDe,
  messageIdComoVeio,
  normalizarMessageId,
  parsearCabecalhos,
  partesDoRelatorio,
  relatorioDoFonte,
  type Cabecalhos,
  type EstruturaMime,
  type MensagemDaCaixa,
  type Pasta,
} from "./caixa-core";

/**
 * Leitura da caixa por IMAP (ADR-029). SOMENTE LEITURA, por construção:
 * - toda pasta é aberta com EXAMINE (`readOnly: true`) e a sessão é recusada se o
 *   servidor não confirmar o modo somente leitura;
 * - `ImapSomenteLeitura` lista os únicos métodos do `imapflow` que este arquivo
 *   usa, e nenhum deles marca, move, apaga, arquiva ou cria nada;
 * - o conteúdo é sempre pedido com PEEK (é o que o `imapflow` faz em todo FETCH).
 *
 * Pastas são achadas pela função declarada pelo servidor (`\Inbox`, `\Junk`),
 * nunca pelo nome: no Gmail em português elas têm nome traduzido.
 *
 * O registro do `imapflow` fica desligado (`logger: false`): ele imprimiria
 * cabeçalhos de mensagens pessoais. Nenhum erro daqui carrega texto do servidor.
 */

/* ─── Configuração ─────────────────────────────────────────────────────────── */

export const IMAP_HOST_PADRAO = "imap.gmail.com";
export const IMAP_PORT_PADRAO = 993;
/** Teto do que se baixa de UMA mensagem já reconhecida como nossa (resposta com anexo grande não vem inteira). */
export const MAX_BYTES_POR_MENSAGEM = 1_000_000;
/** O IDLE é reiniciado neste intervalo: conexão parada há mais tempo que isso costuma estar morta sem avisar. */
export const IDLE_MAXIMO_MS = 5 * 60_000;

export interface CaixaEnv {
  user: string | null;
  appPassword: string | null;
  host: string;
  port: number;
}

export type CaixaEnvPronta = CaixaEnv & { user: string; appPassword: string };

/** Lê a configuração. Usuário e senha de app são os MESMOS do envio (`pnpm outbound:mailbox setup`). */
export function getCaixaEnv(env: NodeJS.ProcessEnv = process.env): CaixaEnv {
  const portRaw = env.OUTBOUND_IMAP_PORT?.trim();
  const port = portRaw ? Number(portRaw) : IMAP_PORT_PADRAO;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`OUTBOUND_IMAP_PORT inválida: "${portRaw}". Use 993 (TLS direto, padrão).`);
  }
  return {
    user: env.OUTBOUND_SMTP_USER?.trim().toLowerCase() || null,
    // A tela do Google mostra a senha de app em quatro blocos: os espaços não fazem parte dela.
    appPassword: env.OUTBOUND_SMTP_APP_PASSWORD?.replace(/\s+/g, "") || null,
    host: env.OUTBOUND_IMAP_HOST?.trim() || IMAP_HOST_PADRAO,
    port,
  };
}

/** Lança com mensagem acionável se faltar credencial. */
export function assertCaixaPronta(env: CaixaEnv): asserts env is CaixaEnvPronta {
  const faltam: string[] = [];
  if (!env.user) faltam.push("OUTBOUND_SMTP_USER");
  if (!env.appPassword) faltam.push("OUTBOUND_SMTP_APP_PASSWORD");
  if (faltam.length > 0) {
    throw new Error(
      `A caixa não está configurada (falta ${faltam.join(" e ")}). O vigia usa a mesma senha de app do envio. Rode: pnpm outbound:mailbox setup`,
    );
  }
}

/* ─── Erros ────────────────────────────────────────────────────────────────── */

/**
 * - "auth": o servidor recusou o login.
 * - "conexao": não conectou, ou a conexão caiu.
 * - "somente-leitura": o servidor não abriu a pasta em modo somente leitura. O vigia não segue.
 */
export type ErroDaCaixaTipo = "auth" | "conexao" | "somente-leitura";

export class ErroDaCaixaImap extends Error {
  readonly tipo: ErroDaCaixaTipo;
  /** Código curto para o log ("AUTHENTICATIONFAILED", "ETIMEDOUT"). Sem PII e sem texto do servidor. */
  readonly codigo: string;

  constructor(tipo: ErroDaCaixaTipo, codigo: string, mensagem: string) {
    super(mensagem);
    this.name = "ErroDaCaixaImap";
    this.tipo = tipo;
    this.codigo = codigo;
  }
}

/**
 * O servidor respondeu NÃO a um pedido sobre UMA mensagem (FETCH de um UID) e a conexão continua de pé.
 * Não é queda de conexão: tratada como queda, a passada recomeçava e parava para sempre na mesma
 * mensagem. Quem chama tenta de novo algumas vezes e depois registra a falha e segue.
 */
export class ErroDaMensagemImap extends Error {
  /** Código curto para o log, sem PII e sem texto do servidor. */
  readonly codigo: string;

  constructor(codigo: string) {
    super("O servidor recusou a leitura desta mensagem.");
    this.name = "ErroDaMensagemImap";
    this.codigo = codigo;
  }
}

interface ErroCru {
  code?: unknown;
  authenticationFailed?: unknown;
  serverResponseCode?: unknown;
  /** "NO" ou "BAD": o servidor recusou o comando (imapflow); queda de rede não traz este campo. */
  responseStatus?: unknown;
}

/** Recusa do servidor a UM comando (NO ou BAD), fora login e limite de uso: a conexão segue utilizável. */
export function ehRecusaDeComando(err: unknown): boolean {
  const cru = (typeof err === "object" && err !== null ? err : {}) as ErroCru;
  if (cru.authenticationFailed === true) return false;
  if (cru.code === "ETHROTTLE") return false;
  return cru.responseStatus === "NO" || cru.responseStatus === "BAD";
}

/** Só letras, números e sublinhado: o código nunca carrega endereço nem frase do servidor. */
function codigoSeguro(valor: unknown): string {
  const texto = typeof valor === "string" ? valor : "";
  return /^[A-Za-z0-9_]{1,40}$/.test(texto) ? texto : "";
}

export function traduzirErroImap(err: unknown, onde: { host: string; port: number }): ErroDaCaixaImap {
  if (err instanceof ErroDaCaixaImap) return err;
  const cru = (typeof err === "object" && err !== null ? err : {}) as ErroCru;
  const codigo = codigoSeguro(cru.serverResponseCode) || codigoSeguro(cru.code) || "erro_desconhecido";
  if (cru.authenticationFailed === true || /^AUTH/i.test(codigo)) {
    return new ErroDaCaixaImap(
      "auth",
      codigo,
      `Login recusado pelo servidor de leitura (${codigo}). Causas prováveis: senha de app revogada ou digitada errada, ou IMAP desligado na conta. Gere outra senha em myaccount.google.com/apppasswords e rode: pnpm outbound:mailbox setup`,
    );
  }
  return new ErroDaCaixaImap(
    "conexao",
    codigo,
    `Não deu para falar com ${onde.host}:${onde.port} (${codigo}). Confira a internet. Nada foi alterado na caixa.`,
  );
}

/* ─── Cliente ──────────────────────────────────────────────────────────────── */

export interface InfoDaPasta {
  uidValidity: string;
  uidNext: number;
}

export interface CabecalhoLido {
  uid: number;
  /** Só os cabeçalhos de `CABECALHOS_DA_TRIAGEM`. */
  cabecalhos: Cabecalhos;
  /** Data de chegada na caixa (INTERNALDATE), ISO. */
  recebidaEm: string;
}

/**
 * Tudo o que o vigia sabe fazer com a caixa. Não existe aqui método que altere
 * qualquer coisa no servidor: o cliente falso dos testes implementa esta mesma interface.
 */
export interface ClienteDaCaixa {
  /** Abre a pasta em modo somente leitura. null quando a caixa não tem essa pasta (ex.: sem pasta de spam). */
  abrir(pasta: Pasta): Promise<InfoDaPasta | null>;
  /** Cabeçalhos de triagem das mensagens com UID maior que o informado, na pasta aberta. */
  listarCabecalhos(depoisDoUid: number): Promise<CabecalhoLido[]>;
  /** Menor UID entre as mensagens chegadas a partir da data, na pasta aberta. null se não houver. */
  primeiroUidDesde(data: Date): Promise<number | null>;
  /** A mensagem inteira (até `MAX_BYTES_POR_MENSAGEM`). Só é chamado depois que a triagem provou relação. */
  baixar(uid: number): Promise<Buffer | null>;
  /** Só as partes de máquina de um relatório de entrega (status e cabeçalhos do original). */
  sondarRelatorio(uid: number): Promise<{ status?: string; original?: string } | null>;
  /** Espera chegar mensagem na pasta aberta (IMAP IDLE), o tempo acabar ou a conexão cair. */
  esperar(maxMs: number, sinal?: AbortSignal): Promise<"novas" | "tempo" | "caiu">;
  fechar(): Promise<void>;
}

/** Os únicos métodos do `imapflow` que o adaptador usa. Nenhum escreve no servidor. */
export interface ImapSomenteLeitura {
  connect(): Promise<void>;
  list(): Promise<Array<{ path: string; specialUse?: string | undefined }>>;
  mailboxOpen(
    path: string,
    options: { readOnly: true },
  ): Promise<{ uidValidity: bigint; uidNext: number; readOnly?: boolean | undefined }>;
  search(query: { since: Date }, options: { uid: true }): Promise<number[] | false | undefined>;
  fetch(
    range: string,
    query: { uid: true; internalDate: true; headers: string[] },
    options: { uid: true },
  ): AsyncIterable<ImapMensagem>;
  fetchOne(
    seq: string,
    query: {
      uid: true;
      source?: { maxLength: number };
      bodyStructure?: true;
      bodyParts?: string[];
      internalDate?: true;
    },
    options: { uid: true },
  ): Promise<ImapMensagem | false>;
  on(evento: "exists" | "close" | "error", ouvinte: (...args: unknown[]) => void): unknown;
  logout(): Promise<void>;
  close(): void;
}

interface ImapMensagem {
  uid: number;
  headers?: Buffer | undefined;
  source?: Buffer | undefined;
  internalDate?: Date | string | undefined;
  bodyStructure?: EstruturaMime | undefined;
  bodyParts?: Map<string, Buffer> | undefined;
}

function dataIso(valor: Date | string | undefined, reserva: Date): string {
  const data = valor instanceof Date ? valor : valor ? new Date(valor) : reserva;
  return Number.isNaN(data.getTime()) ? reserva.toISOString() : data.toISOString();
}

/** Adaptador do `imapflow` para `ClienteDaCaixa`. `imap` já vem conectado. */
export function criarClienteDaCaixa(
  imap: ImapSomenteLeitura,
  onde: { host: string; port: number },
  agora: () => Date = () => new Date(),
): ClienteDaCaixa {
  let caminhos: Record<Pasta, string | null> | null = null;
  let caiu = false;
  let novas = false;
  let acordar: ((motivo: "novas" | "caiu") => void) | null = null;

  imap.on("exists", () => {
    novas = true;
    acordar?.("novas");
  });
  const aoCair = () => {
    caiu = true;
    acordar?.("caiu");
  };
  imap.on("close", aoCair);
  imap.on("error", aoCair);

  async function seguro<T>(fn: () => Promise<T>): Promise<T> {
    if (caiu) throw new ErroDaCaixaImap("conexao", "conexao_fechada", "A conexão com a caixa caiu.");
    try {
      return await fn();
    } catch (err) {
      throw traduzirErroImap(err, onde);
    }
  }

  /** Pedido sobre UMA mensagem: a recusa do servidor não derruba a passada (`ErroDaMensagemImap`). */
  async function porMensagem<T>(fn: () => Promise<T>): Promise<T> {
    if (caiu) throw new ErroDaCaixaImap("conexao", "conexao_fechada", "A conexão com a caixa caiu.");
    try {
      return await fn();
    } catch (err) {
      if (!caiu && ehRecusaDeComando(err)) {
        const cru = err as ErroCru;
        throw new ErroDaMensagemImap(
          codigoSeguro(cru.serverResponseCode) || codigoSeguro(cru.responseStatus) || "recusada",
        );
      }
      throw traduzirErroImap(err, onde);
    }
  }

  return {
    async abrir(pasta) {
      return seguro(async () => {
        if (!caminhos) {
          const lista = await imap.list();
          caminhos = {
            // INBOX é o único nome fixo do protocolo; as demais pastas só pela função declarada.
            entrada: lista.find((p) => p.specialUse === "\\Inbox")?.path ?? "INBOX",
            spam: lista.find((p) => p.specialUse === "\\Junk")?.path ?? null,
          };
        }
        const caminho = caminhos[pasta];
        if (!caminho) return null;
        const aberta = await imap.mailboxOpen(caminho, { readOnly: true });
        if (aberta.readOnly !== true) {
          throw new ErroDaCaixaImap(
            "somente-leitura",
            "sem_modo_somente_leitura",
            "O servidor não confirmou a abertura da pasta em modo somente leitura. O vigia não lê a caixa sem essa garantia.",
          );
        }
        novas = false;
        return { uidValidity: String(aberta.uidValidity), uidNext: aberta.uidNext };
      });
    },

    async listarCabecalhos(depoisDoUid) {
      return seguro(async () => {
        const out: CabecalhoLido[] = [];
        const consulta = { uid: true, internalDate: true, headers: [...CABECALHOS_DA_TRIAGEM] } as const;
        for await (const msg of imap.fetch(
          `${depoisDoUid + 1}:*`,
          { ...consulta, headers: [...consulta.headers] },
          { uid: true },
        )) {
          // "n:*" sempre devolve a última mensagem da pasta, mesmo com UID menor que n.
          if (msg.uid <= depoisDoUid) continue;
          out.push({
            uid: msg.uid,
            cabecalhos: parsearCabecalhos((msg.headers ?? Buffer.alloc(0)).toString("latin1")),
            recebidaEm: dataIso(msg.internalDate, agora()),
          });
        }
        return out.sort((a, b) => a.uid - b.uid);
      });
    },

    async primeiroUidDesde(data) {
      return seguro(async () => {
        const uids = await imap.search({ since: data }, { uid: true });
        if (!uids || uids.length === 0) return null;
        return Math.min(...uids);
      });
    },

    async baixar(uid) {
      return porMensagem(async () => {
        const msg = await imap.fetchOne(
          String(uid),
          { uid: true, source: { maxLength: MAX_BYTES_POR_MENSAGEM } },
          { uid: true },
        );
        return msg && msg.source ? msg.source : null;
      });
    },

    async sondarRelatorio(uid) {
      return porMensagem(async () => {
        const estrutura = await imap.fetchOne(String(uid), { uid: true, bodyStructure: true }, { uid: true });
        if (!estrutura) return null;
        const partes = partesDoRelatorio(estrutura.bodyStructure);
        const pedir = [partes.status?.parte, partes.original?.parte].filter((p): p is string => p !== undefined);
        if (pedir.length === 0) return null;
        const msg = await imap.fetchOne(String(uid), { uid: true, bodyParts: pedir }, { uid: true });
        if (!msg || !msg.bodyParts) return null;
        const conteudo = (parte: { parte: string; codificacao?: string } | undefined): string | undefined => {
          if (!parte) return undefined;
          for (const [chave, valor] of msg.bodyParts ?? []) {
            if (chave.toLowerCase() === parte.parte.toLowerCase()) {
              return decodificarParteMime(valor.toString("latin1"), parte.codificacao);
            }
          }
          return undefined;
        };
        const status = conteudo(partes.status);
        const original = conteudo(partes.original);
        if (status === undefined && original === undefined) return null;
        return { ...(status !== undefined ? { status } : {}), ...(original !== undefined ? { original } : {}) };
      });
    },

    esperar(maxMs, sinal) {
      if (caiu) return Promise.resolve("caiu");
      if (novas) {
        novas = false;
        return Promise.resolve("novas");
      }
      if (sinal?.aborted) return Promise.resolve("tempo");
      return new Promise((resolve) => {
        const terminar = (motivo: "novas" | "tempo" | "caiu") => {
          clearTimeout(relogio);
          sinal?.removeEventListener("abort", aoAbortar);
          acordar = null;
          if (motivo === "novas") novas = false;
          resolve(motivo);
        };
        const aoAbortar = () => terminar("tempo");
        const relogio = setTimeout(() => terminar("tempo"), maxMs);
        sinal?.addEventListener("abort", aoAbortar, { once: true });
        acordar = terminar;
      });
    },

    async fechar() {
      if (caiu) return;
      caiu = true;
      try {
        await imap.logout();
      } catch {
        try {
          imap.close();
        } catch {
          // já fechada
        }
      }
    },
  };
}

/**
 * Conecta de verdade. TLS direto sempre (a senha nunca passa em claro), registro
 * do `imapflow` desligado. É o ÚNICO ponto do projeto que abre conexão IMAP.
 */
export async function conectarCaixa(env: CaixaEnvPronta): Promise<ClienteDaCaixa> {
  const onde = { host: env.host, port: env.port };
  const imap = new ImapFlow({
    host: env.host,
    port: env.port,
    secure: true,
    auth: { user: env.user, pass: env.appPassword },
    logger: false,
    emitLogs: false,
    maxIdleTime: IDLE_MAXIMO_MS,
    // O vigia roda uma rajada de comandos e fica parado: entra em IDLE logo, para a chegada ser avisada em segundos.
    autoIdleDelay: 3000,
    connectionTimeout: 30_000,
    clientInfo: { name: "prospect-caixa" },
  });
  // Sem ouvinte de "error" o Node derruba o processo. O adaptador registra o definitivo logo abaixo.
  imap.on("error", () => {});
  try {
    await imap.connect();
  } catch (err) {
    try {
      imap.close();
    } catch {
      // nunca abriu
    }
    throw traduzirErroImap(err, onde);
  }
  return criarClienteDaCaixa(imap as unknown as ImapSomenteLeitura, onde);
}

/* ─── Parse da mensagem ────────────────────────────────────────────────────── */

export interface MensagemLida {
  mensagem: MensagemDaCaixa;
  /** `Message-ID` da mensagem recebida, normalizado. "" quando ela não tem. */
  messageId: string;
  /** O mesmo id como veio no cabeçalho (maiúsculas preservadas), para responder na conversa. "" sem id. */
  messageIdOriginal: string;
}

function blocoDeCabecalhos(fonte: Buffer): string {
  const texto = fonte.toString("latin1");
  const fim = texto.search(/\r?\n\r?\n/);
  return fim < 0 ? texto : texto.slice(0, fim);
}

/**
 * Parseia uma mensagem JÁ reconhecida como nossa: cabeçalhos de primeiro nível,
 * assunto e texto pelo `mailparser` (charset, quoted-printable, HTML sem parte de
 * texto) e, se for relatório de entrega, os campos de máquina.
 */
export async function parsearMensagem(fonte: Buffer, recebidaEm: string): Promise<MensagemLida> {
  const cabecalhos = parsearCabecalhos(blocoDeCabecalhos(fonte));
  const parsed = await simpleParser(fonte, { skipImageLinks: true, skipTextToHtml: true, skipTextLinks: true });
  const relatorio = relatorioDoFonte(fonte.toString("latin1"));
  return {
    mensagem: {
      cabecalhos,
      remetente: enderecoDe(cabecalhos.from),
      recebidaEm,
      assunto: (parsed.subject ?? "").trim(),
      texto: parsed.text ?? "",
      ...(relatorio ? { relatorio } : {}),
    },
    messageId: normalizarMessageId(cabecalhos["message-id"]),
    messageIdOriginal: messageIdComoVeio(cabecalhos["message-id"]),
  };
}
