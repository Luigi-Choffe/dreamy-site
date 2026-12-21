// @vitest-environment node
import { EventEmitter } from "node:events";
import { mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { AvisoDeResposta, OpcoesDaPassada, ResultadoDaPassada } from "../../src/lib/outbound/caixa";
import { CABECALHOS_DA_TRIAGEM } from "../../src/lib/outbound/caixa-core";
import {
  assertCaixaPronta,
  criarClienteDaCaixa,
  ErroDaCaixaImap,
  getCaixaEnv,
  traduzirErroImap,
  type ClienteDaCaixa,
  type ImapSomenteLeitura,
} from "../../src/lib/outbound/caixa-imap";
import {
  gravarBatimento,
  INTERVALO_DO_SPAM_MS,
  lerBatimento,
  scriptDoAviso,
  situacaoDoVigia,
  textoDoAviso,
  vigiar,
  type DepsDoVigia,
} from "../../src/lib/outbound/caixa-vigia";
import { CaixaFalsa, eml } from "../fixtures/caixa/base";

const RAIZ = path.resolve(__dirname, "../..");

/* ─── imapflow falso ─────────────────────────────────────────────────────── */

interface MsgImap {
  uid: number;
  fonte: Buffer;
  internalDate: Date;
}

const PERMITIDOS = new Set(["connect", "list", "mailboxOpen", "search", "fetch", "fetchOne", "on", "logout", "close"]);

/** Simula o pedaço do `imapflow` que o adaptador usa. Qualquer outro método acessado derruba o teste. */
function imapFalso(opts: {
  pastas: Array<{ path: string; specialUse?: string }>;
  caixas: Record<string, { uidValidity: bigint; mensagens: MsgImap[] }>;
  ignoraReadOnly?: boolean;
}) {
  const emissor = new EventEmitter();
  const chamadas: Array<{ metodo: string; args: unknown[] }> = [];
  let aberta = "";
  const alvo = {
    async connect() {},
    async list() {
      chamadas.push({ metodo: "list", args: [] });
      return opts.pastas;
    },
    async mailboxOpen(caminho: string, options: { readOnly: true }) {
      chamadas.push({ metodo: "mailboxOpen", args: [caminho, options] });
      const caixa = opts.caixas[caminho];
      if (!caixa)
        throw Object.assign(new Error("Mailbox doesn't exist: segredo@example.com"), {
          serverResponseCode: "NONEXISTENT",
        });
      aberta = caminho;
      const maior = Math.max(0, ...caixa.mensagens.map((m) => m.uid));
      return {
        uidValidity: caixa.uidValidity,
        uidNext: maior + 1,
        readOnly: opts.ignoraReadOnly ? false : options.readOnly === true,
      };
    },
    async search(query: { since: Date }, options: { uid: true }) {
      chamadas.push({ metodo: "search", args: [query, options] });
      return (opts.caixas[aberta]?.mensagens ?? []).filter((m) => m.internalDate >= query.since).map((m) => m.uid);
    },
    async *fetch(range: string, query: { headers: string[] }, options: { uid: true }) {
      chamadas.push({ metodo: "fetch", args: [range, query, options] });
      const inicio = Number(range.split(":")[0]);
      const todas = [...(opts.caixas[aberta]?.mensagens ?? [])].sort((a, b) => a.uid - b.uid);
      // esquisitice do protocolo: "n:*" sempre inclui a última mensagem, mesmo com UID menor que n
      const escolhidas = todas.filter((m, i) => m.uid >= inicio || i === todas.length - 1);
      for (const m of escolhidas) {
        const cabecalho = m.fonte.toString("latin1").split(/\r?\n\r?\n/)[0] as string;
        const linhas: string[] = [];
        let manter = false;
        for (const linha of cabecalho.split(/\r?\n/)) {
          if (!/^[ \t]/.test(linha)) manter = query.headers.includes(linha.split(":")[0]?.toLowerCase() ?? "");
          if (manter) linhas.push(linha);
        }
        yield {
          uid: m.uid,
          headers: Buffer.from(`${linhas.join("\r\n")}\r\n\r\n`, "latin1"),
          internalDate: m.internalDate,
        };
      }
    },
    async fetchOne(seq: string, query: Record<string, unknown>, options: { uid: true }) {
      chamadas.push({ metodo: "fetchOne", args: [seq, query, options] });
      const m = opts.caixas[aberta]?.mensagens.find((x) => x.uid === Number(seq));
      if (!m) return false as const;
      if (query.source) return { uid: m.uid, source: m.fonte };
      if (query.bodyStructure) {
        return {
          uid: m.uid,
          bodyStructure: {
            type: "multipart/report",
            childNodes: [
              { part: "1", type: "text/plain" },
              { part: "2", type: "message/delivery-status", encoding: "7bit" },
              { part: "3", type: "text/rfc822-headers", encoding: "7bit" },
            ],
          },
        };
      }
      const texto = m.fonte.toString("latin1");
      const status = texto.slice(texto.indexOf("Reporting-MTA"), texto.indexOf("\n--", texto.indexOf("Reporting-MTA")));
      const original = texto.slice(texto.indexOf("Return-Path: <dono"), texto.lastIndexOf("\n--"));
      // o servidor devolve a chave como pediu, em minúsculas
      return {
        uid: m.uid,
        bodyParts: new Map([
          ["2", Buffer.from(status)],
          ["3", Buffer.from(original)],
        ]),
      };
    },
    on(evento: string, ouvinte: (...args: unknown[]) => void) {
      emissor.on(evento, ouvinte);
      return alvo;
    },
    async logout() {
      chamadas.push({ metodo: "logout", args: [] });
    },
    close() {},
  };
  const imap = new Proxy(alvo, {
    get(obj, prop, receptor) {
      if (typeof prop === "string" && prop !== "then" && !PERMITIDOS.has(prop)) {
        throw new Error(`o adaptador acessou um método fora da lista somente leitura: ${prop}`);
      }
      return Reflect.get(obj, prop, receptor);
    },
  }) as unknown as ImapSomenteLeitura;
  return { imap, chamadas, emissor };
}

const ONDE = { host: "imap.example.com", port: 993 };

/** Pastas com nome em português, como o Gmail do dono da caixa lista. */
const PASTAS_PT = [
  { path: "INBOX", specialUse: "\\Inbox" },
  { path: "[Gmail]/E-mails enviados", specialUse: "\\Sent" },
  { path: "[Gmail]/Rascunhos", specialUse: "\\Drafts" },
  { path: "[Gmail]/Todos os e-mails", specialUse: "\\All" },
  { path: "[Gmail]/Lixo eletrônico", specialUse: "\\Junk" },
  { path: "[Gmail]/Lixeira", specialUse: "\\Trash" },
  { path: "Spam", specialUse: undefined },
];

function m(uid: number, nome: string, quando = "2026-12-08T11:00:00Z"): MsgImap {
  return { uid, fonte: eml(nome), internalDate: new Date(quando) };
}

describe("adaptador IMAP: somente leitura por construção", () => {
  it("acha as pastas pela função declarada (nome traduzido) e abre sempre com readOnly", async () => {
    const { imap, chamadas } = imapFalso({
      pastas: PASTAS_PT,
      caixas: {
        INBOX: { uidValidity: BigInt(1700000001), mensagens: [m(5, "resposta-citacao-gmail")] },
        "[Gmail]/Lixo eletrônico": { uidValidity: BigInt(1700000002), mensagens: [m(9, "bounce-gmail")] },
      },
    });
    const cliente = criarClienteDaCaixa(imap, ONDE);
    expect(await cliente.abrir("spam")).toEqual({ uidValidity: "1700000002", uidNext: 10 });
    expect(await cliente.abrir("entrada")).toEqual({ uidValidity: "1700000001", uidNext: 6 });
    const aberturas = chamadas.filter((c) => c.metodo === "mailboxOpen").map((c) => c.args);
    expect(aberturas).toEqual([
      ["[Gmail]/Lixo eletrônico", { readOnly: true }],
      ["INBOX", { readOnly: true }],
    ]);
    // a pasta que só se CHAMA "Spam" não é aberta: vale a flag \Junk
    expect(aberturas.some((a) => a[0] === "Spam")).toBe(false);
    expect(chamadas.filter((c) => c.metodo === "list")).toHaveLength(1);
  });

  it("sem pasta com a flag de spam devolve null, sem tentar adivinhar pelo nome", async () => {
    const { imap, chamadas } = imapFalso({
      pastas: [{ path: "INBOX", specialUse: "\\Inbox" }, { path: "Spam" }, { path: "Junk" }],
      caixas: { INBOX: { uidValidity: BigInt(1), mensagens: [] }, Spam: { uidValidity: BigInt(2), mensagens: [] } },
    });
    const cliente = criarClienteDaCaixa(imap, ONDE);
    expect(await cliente.abrir("spam")).toBeNull();
    expect(chamadas.filter((c) => c.metodo === "mailboxOpen")).toEqual([]);
  });

  it("recusa seguir se o servidor não confirmar o modo somente leitura", async () => {
    const { imap } = imapFalso({
      pastas: PASTAS_PT,
      caixas: { INBOX: { uidValidity: BigInt(1), mensagens: [] } },
      ignoraReadOnly: true,
    });
    const cliente = criarClienteDaCaixa(imap, ONDE);
    await expect(cliente.abrir("entrada")).rejects.toMatchObject({ name: "ErroDaCaixaImap", tipo: "somente-leitura" });
  });

  it("na triagem pede SÓ os cabeçalhos da lista, por UID, e descarta a última mensagem repetida do n:*", async () => {
    const { imap, chamadas } = imapFalso({
      pastas: PASTAS_PT,
      caixas: {
        INBOX: { uidValidity: BigInt(1), mensagens: [m(3, "pessoal-sem-relacao"), m(4, "resposta-citacao-gmail")] },
      },
    });
    const cliente = criarClienteDaCaixa(imap, ONDE);
    await cliente.abrir("entrada");
    const lidos = await cliente.listarCabecalhos(3);
    expect(lidos.map((l) => l.uid)).toEqual([4]);
    expect(lidos[0]?.recebidaEm).toBe("2026-12-08T11:00:00.000Z");
    expect(Object.keys(lidos[0]?.cabecalhos ?? {}).sort()).toEqual([
      "content-type",
      "from",
      "in-reply-to",
      "references",
    ]);
    expect(await cliente.listarCabecalhos(4)).toEqual([]);
    const fetch = chamadas.find((c) => c.metodo === "fetch");
    expect(fetch?.args).toEqual([
      "4:*",
      { uid: true, internalDate: true, headers: [...CABECALHOS_DA_TRIAGEM] },
      { uid: true },
    ]);
    // nada de assunto nem corpo na triagem
    expect(JSON.stringify(fetch?.args)).not.toMatch(/subject|source|bodyParts/i);
  });

  it("baixa a mensagem com teto de tamanho e sonda só as partes de máquina do relatório", async () => {
    const { imap, chamadas } = imapFalso({
      pastas: PASTAS_PT,
      caixas: {
        INBOX: { uidValidity: BigInt(1), mensagens: [m(1, "resposta-outlook"), m(2, "bounce-postfix-sem-vinculo")] },
      },
    });
    const cliente = criarClienteDaCaixa(imap, ONDE);
    await cliente.abrir("entrada");
    expect((await cliente.baixar(1))?.equals(eml("resposta-outlook"))).toBe(true);
    expect(await cliente.baixar(99)).toBeNull();
    expect(chamadas.find((c) => c.metodo === "fetchOne")?.args).toEqual([
      "1",
      { uid: true, source: { maxLength: 1_000_000 } },
      { uid: true },
    ]);

    const partes = await cliente.sondarRelatorio(2);
    expect(partes?.status).toContain("Status: 5.1.1");
    expect(partes?.original).toContain("Message-ID: <0a1b2c3d-0010-4000-8000-000000000001@remetente.example.com>");
    const pedidos = chamadas.filter((c) => c.metodo === "fetchOne").map((c) => c.args[1]);
    expect(pedidos.slice(-2)).toEqual([
      { uid: true, bodyStructure: true },
      { uid: true, bodyParts: ["2", "3"] },
    ]);
    // a parte 1 (o texto para gente) nunca é pedida
    expect(JSON.stringify(pedidos.slice(-2))).not.toContain('"1"');
    expect(await cliente.primeiroUidDesde(new Date("2026-12-01T00:00:00Z"))).toBe(1);
    expect(await cliente.primeiroUidDesde(new Date("2027-01-01T00:00:00Z"))).toBeNull();
  });

  it("esperar acorda com mensagem nova, com queda e por tempo; mensagem que chega durante a passada não se perde", async () => {
    const { imap, emissor } = imapFalso({
      pastas: PASTAS_PT,
      caixas: { INBOX: { uidValidity: BigInt(1), mensagens: [] } },
    });
    const cliente = criarClienteDaCaixa(imap, ONDE);
    await cliente.abrir("entrada");
    expect(await cliente.esperar(5)).toBe("tempo");
    emissor.emit("exists", { path: "INBOX", count: 1, prevCount: 0 });
    expect(await cliente.esperar(60_000)).toBe("novas");
    const espera = cliente.esperar(60_000);
    emissor.emit("exists", {});
    expect(await espera).toBe("novas");
    const abortar = new AbortController();
    const interrompida = cliente.esperar(60_000, abortar.signal);
    abortar.abort();
    expect(await interrompida).toBe("tempo");
    const caindo = cliente.esperar(60_000);
    emissor.emit("close");
    expect(await caindo).toBe("caiu");
    expect(await cliente.esperar(60_000)).toBe("caiu");
    await expect(cliente.abrir("entrada")).rejects.toMatchObject({ tipo: "conexao" });
  });

  it("erro do servidor vira código curto: a mensagem nunca carrega texto do servidor", async () => {
    const { imap } = imapFalso({ pastas: [{ path: "INBOX", specialUse: "\\Inbox" }], caixas: {} });
    const cliente = criarClienteDaCaixa(imap, ONDE);
    const erro = await cliente.abrir("entrada").catch((e: unknown) => e);
    expect(erro).toBeInstanceOf(ErroDaCaixaImap);
    expect((erro as ErroDaCaixaImap).codigo).toBe("NONEXISTENT");
    expect((erro as Error).message).not.toMatch(/segredo|@example/);

    const auth = traduzirErroImap(
      Object.assign(new Error("Invalid credentials for dono@remetente.example.com"), {
        authenticationFailed: true,
        serverResponseCode: "AUTHENTICATIONFAILED",
      }),
      ONDE,
    );
    expect(auth.tipo).toBe("auth");
    expect(auth.message).toContain("pnpm outbound:mailbox setup");
    expect(auth.message).not.toContain("dono@");
    const rede = traduzirErroImap(Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" }), ONDE);
    expect(rede).toMatchObject({ tipo: "conexao", codigo: "ENOTFOUND" });
    expect(
      traduzirErroImap(Object.assign(new Error("x"), { code: "texto livre com dono@remetente.example.com" }), ONDE)
        .codigo,
    ).toBe("erro_desconhecido");
  });

  it("o código do vigia não chama nenhum método de escrita do imapflow, e só caixa-imap.ts o importa", () => {
    const fonte = readFileSync(path.join(RAIZ, "src/lib/outbound/caixa-imap.ts"), "utf8");
    for (const proibido of [
      "messageFlagsAdd",
      "messageFlagsSet",
      "messageFlagsRemove",
      "messageDelete",
      "messageMove",
      "messageCopy",
      "setFlagColor",
      "mailboxCreate",
      "mailboxDelete",
      "mailboxRename",
      "mailboxSubscribe",
      ".append(",
      "readOnly: false",
      "getMailboxLock",
    ]) {
      expect(fonte, proibido).not.toContain(proibido);
    }
    expect(fonte.match(/mailboxOpen\(/g)).toHaveLength(2); // a declaração da interface e a única chamada
    expect(fonte).toContain("imap.mailboxOpen(caminho, { readOnly: true })");
    expect(fonte).toContain("logger: false");
    expect(fonte).toContain("secure: true");

    const importam: string[] = [];
    const varrer = (dir: string) => {
      for (const nome of readdirSync(dir)) {
        const alvo = path.join(dir, nome);
        if (statSync(alvo).isDirectory()) varrer(alvo);
        else if (/\.(ts|tsx)$/.test(nome) && /from "imapflow"/.test(readFileSync(alvo, "utf8")))
          importam.push(path.relative(RAIZ, alvo));
      }
    };
    varrer(path.join(RAIZ, "src"));
    varrer(path.join(RAIZ, "scripts"));
    expect(importam).toEqual(["src/lib/outbound/caixa-imap.ts"]);
  });
});

describe("configuração", () => {
  it("reaproveita usuário e senha de app do envio; host e porta têm padrão do Gmail", () => {
    const env = getCaixaEnv({
      OUTBOUND_SMTP_USER: " Dono@Remetente.example.com ",
      OUTBOUND_SMTP_APP_PASSWORD: "abcd efgh ijkl mnop",
    } as unknown as NodeJS.ProcessEnv);
    expect(env).toEqual({
      user: "dono@remetente.example.com",
      appPassword: "abcdefghijklmnop",
      host: "imap.gmail.com",
      port: 993,
    });
    expect(
      getCaixaEnv({
        OUTBOUND_IMAP_HOST: "imap.example.com",
        OUTBOUND_IMAP_PORT: "1993",
      } as unknown as NodeJS.ProcessEnv),
    ).toMatchObject({
      host: "imap.example.com",
      port: 1993,
      user: null,
    });
    expect(() => getCaixaEnv({ OUTBOUND_IMAP_PORT: "abc" } as unknown as NodeJS.ProcessEnv)).toThrow(
      "OUTBOUND_IMAP_PORT inválida",
    );
  });

  it("sem credencial o erro diz o comando que resolve e não mostra segredo", () => {
    expect(() => assertCaixaPronta(getCaixaEnv({} as unknown as NodeJS.ProcessEnv))).toThrow(
      "falta OUTBOUND_SMTP_USER e OUTBOUND_SMTP_APP_PASSWORD",
    );
    expect(() =>
      assertCaixaPronta(
        getCaixaEnv({ OUTBOUND_SMTP_USER: "dono@remetente.example.com" } as unknown as NodeJS.ProcessEnv),
      ),
    ).toThrow("pnpm outbound:mailbox setup");
  });
});

/* ─── laço do vigia ──────────────────────────────────────────────────────── */

function passadaVazia(extra: Partial<ResultadoDaPassada> = {}): ResultadoDaPassada {
  return {
    vistas: 0,
    contagem: { ignorar: 0, resposta: 0, descadastro: 0, ausencia: 0, bounce: 0 },
    gravadas: 0,
    duplicadas: 0,
    falhas: 0,
    seguradas: 0,
    avisos: [],
    recomecos: [],
    ...extra,
  };
}

interface Palco {
  deps: DepsDoVigia;
  controle: AbortController;
  dormidas: number[];
  logs: Array<{ nivel: string; evento: string; campos?: Record<string, unknown> }>;
  avisos: AvisoDeResposta[];
  passadas: OpcoesDaPassada[];
  batimentos: boolean[];
  relogio: { ms: number };
}

function palco(parcial: Partial<DepsDoVigia> & Pick<DepsDoVigia, "conectar">): Palco {
  const controle = new AbortController();
  const p: Palco = {
    controle,
    dormidas: [],
    logs: [],
    avisos: [],
    passadas: [],
    batimentos: [],
    relogio: { ms: Date.parse("2026-12-08T12:00:00Z") },
    deps: undefined as unknown as DepsDoVigia,
  };
  p.deps = {
    passar: async (_cliente, opts) => {
      p.passadas.push(opts);
      return passadaVazia();
    },
    notificar: async (aviso) => void p.avisos.push(aviso),
    dormir: async (ms) => {
      p.dormidas.push(ms);
      p.relogio.ms += ms;
    },
    agora: () => new Date(p.relogio.ms),
    log: (nivel, evento, campos) => void p.logs.push({ nivel, evento, campos }),
    batimento: async ({ conectado }) => void p.batimentos.push(conectado),
    sinal: controle.signal,
    ...parcial,
  };
  return p;
}

function caixaQueEspera(palcoRef: () => Palco, respostas: Array<"novas" | "tempo" | "caiu">): CaixaFalsa {
  const caixa = new CaixaFalsa({ entrada: { uidValidity: "1", mensagens: [] } });
  caixa.esperar = async () => {
    const proxima = respostas.shift();
    if (proxima === undefined) {
      palcoRef().controle.abort();
      return "tempo";
    }
    return proxima;
  };
  return caixa;
}

describe("vigia permanente", () => {
  it("roda uma passada a cada mensagem que chega e avisa a cada resposta de gente", async () => {
    const caixa = caixaQueEspera(() => p, ["novas", "novas"]);
    const resultados = [
      passadaVazia(),
      passadaVazia({
        gravadas: 1,
        avisos: [{ tipo: "resposta", primeiroNome: "Ana", empresa: "Transportes Aurora", revisar: false }],
      }),
      passadaVazia(),
    ];
    const p: Palco = palco({
      conectar: async () => caixa,
      passar: async (_c, opts) => {
        p.passadas.push(opts);
        return resultados.shift() ?? passadaVazia();
      },
    });
    await vigiar(p.deps);
    expect(p.passadas).toHaveLength(3);
    expect(p.avisos).toEqual([
      { tipo: "resposta", primeiroNome: "Ana", empresa: "Transportes Aurora", revisar: false },
    ]);
    expect(p.dormidas).toEqual([]);
    expect(caixa.fechada).toBe(true);
    expect(p.batimentos.at(-1)).toBe(false);
    expect(p.batimentos.slice(0, 3)).toEqual([true, true, true]);
    expect(p.logs.map((l) => l.evento)).toEqual(["outbound.caixa.conectado", "outbound.caixa.passada"]);
  });

  it("confere o spam na primeira passada e depois só a cada intervalo; a entrada é sempre a última pasta", async () => {
    const caixa = caixaQueEspera(() => p, ["novas", "tempo", "tempo"]);
    const p: Palco = palco({
      conectar: async () => caixa,
      passar: async (_c, opts) => {
        p.passadas.push(opts);
        // a segunda passada "demora" o intervalo do spam
        if (p.passadas.length === 2) p.relogio.ms += INTERVALO_DO_SPAM_MS;
        return passadaVazia();
      },
    });
    await vigiar(p.deps);
    expect(p.passadas.map((o) => o.pastas)).toEqual([
      ["spam", "entrada"],
      ["entrada"],
      ["spam", "entrada"],
      ["entrada"],
    ]);
  });

  it("o Mac dormiu durante a espera: a conexão antiga é descartada e refeita na hora", async () => {
    let conexoes = 0;
    const caixas: CaixaFalsa[] = [];
    const p: Palco = palco({
      conectar: async () => {
        conexoes += 1;
        const caixa = caixaQueEspera(() => p, conexoes === 1 ? ["tempo"] : []);
        if (conexoes === 1) {
          const esperar = caixa.esperar.bind(caixa);
          caixa.esperar = async () => {
            p.relogio.ms += 3 * 60 * 60_000; // três horas de tampa fechada
            return esperar();
          };
        }
        caixas.push(caixa);
        return caixa;
      },
    });
    await vigiar(p.deps);
    expect(conexoes).toBe(2);
    expect(caixas[0]?.fechada).toBe(true);
    expect(p.logs.find((l) => l.evento === "outbound.caixa.reconectando")?.campos?.motivo).toBe(
      "conexao:maquina_dormiu",
    );
    expect(p.dormidas).toEqual([5000]);
  });

  it("reconecta com espera crescente e zera a conta depois de uma passada boa", async () => {
    let tentativas = 0;
    const caixas: CaixaFalsa[] = [];
    const p: Palco = palco({
      conectar: async () => {
        tentativas += 1;
        if (tentativas <= 3) throw new ErroDaCaixaImap("conexao", "ETIMEDOUT", "sem rede");
        // 4ª conexão funciona e cai depois de uma passada; a 5ª encerra o teste
        const caixa = caixaQueEspera(() => p, tentativas === 4 ? ["caiu"] : []);
        caixas.push(caixa);
        return caixa;
      },
    });
    await vigiar(p.deps);
    expect(tentativas).toBe(5);
    expect(p.dormidas).toEqual([5000, 15_000, 30_000, 5000]);
    expect(caixas.every((c) => c.fechada)).toBe(true);
    const reconexoes = p.logs.filter((l) => l.evento === "outbound.caixa.reconectando");
    expect(reconexoes.map((l) => l.campos?.motivo)).toEqual([
      "conexao:ETIMEDOUT",
      "conexao:ETIMEDOUT",
      "conexao:ETIMEDOUT",
      "conexao:conexao_caiu",
    ]);
    expect(p.batimentos).toContain(false);
  });

  it("login recusado espera 15 minutos em vez de martelar o servidor", async () => {
    let n = 0;
    const p: Palco = palco({
      conectar: async () => {
        if (++n === 1) throw new ErroDaCaixaImap("auth", "AUTHENTICATIONFAILED", "login recusado");
        return caixaQueEspera(() => p, []);
      },
    });
    await vigiar(p.deps);
    expect(p.dormidas).toEqual([900_000]);
  });

  it("erro de uma passada que não é de conexão (lock ocupado) não derruba nem reconecta: espera e repete", async () => {
    let conexoes = 0;
    let n = 0;
    const p: Palco = palco({
      conectar: async () => {
        conexoes += 1;
        return caixaQueEspera(() => p, []);
      },
      passar: async () => {
        if (++n <= 2) throw new Error("outro comando outbound está rodando: contato fulano@example.com");
        return passadaVazia();
      },
    });
    await vigiar(p.deps);
    expect(conexoes).toBe(1);
    expect(n).toBe(3);
    expect(p.dormidas).toEqual([5000, 15_000]);
    const falhas = p.logs.filter((l) => l.evento === "outbound.caixa.passada_falhou");
    expect(falhas).toHaveLength(2);
    // mensagem de erro livre não vai para o log: só o nome do erro
    expect(JSON.stringify(p.logs)).not.toMatch(/fulano|@example/);
  });

  it("falha no aviso do Mac ou no arquivo de batimento não pára o vigia", async () => {
    const caixa = caixaQueEspera(() => p, ["novas"]);
    let n = 0;
    const p: Palco = palco({
      conectar: async () => caixa,
      passar: async () => {
        n += 1;
        return passadaVazia({ avisos: [{ tipo: "resposta", primeiroNome: "Ana", empresa: "", revisar: false }] });
      },
      notificar: async () => Promise.reject(new Error("osascript falhou")),
      batimento: async () => Promise.reject(new Error("disco cheio")),
    });
    await vigiar(p.deps);
    expect(n).toBe(2);
    expect(p.logs.filter((l) => l.evento === "outbound.caixa.aviso_falhou")).toHaveLength(2);
  });

  it("sinal já abortado: não conecta", async () => {
    let conectou = false;
    const p = palco({
      conectar: async () => {
        conectou = true;
        return new CaixaFalsa({ entrada: { uidValidity: "1", mensagens: [] } }) as ClienteDaCaixa;
      },
    });
    p.controle.abort();
    await vigiar(p.deps);
    expect(conectou).toBe(false);
  });
});

describe("aviso no Mac", () => {
  it("leva primeiro nome e empresa, nunca o texto da resposta nem e-mail", () => {
    const aviso: AvisoDeResposta = {
      tipo: "resposta",
      primeiroNome: "Ana",
      empresa: "Transportes Aurora",
      revisar: false,
    };
    expect(textoDoAviso(aviso)).toEqual({
      titulo: "Prospect: resposta na caixa",
      texto: "Ana (Transportes Aurora) respondeu.",
    });
    // o tipo do aviso nem tem campo de texto ou de e-mail para vazar
    expect(Object.keys(aviso).sort()).toEqual(["empresa", "primeiroNome", "revisar", "tipo"]);
    expect(textoDoAviso({ ...aviso, revisar: true }).texto).toBe(
      "Ana (Transportes Aurora) respondeu. Confira: pode ser pedido para sair.",
    );
    expect(textoDoAviso({ tipo: "descadastro", primeiroNome: "Elisa", empresa: "", revisar: false })).toEqual({
      titulo: "Prospect: pedido de descadastro",
      texto: "Elisa pediu para sair. Supressão já aplicada.",
    });
    expect(textoDoAviso({ tipo: "resposta", primeiroNome: "", empresa: "", revisar: false }).texto).toBe(
      "Um contato respondeu.",
    );
    for (const t of [aviso, { ...aviso, revisar: true }, { ...aviso, tipo: "descadastro" as const }]) {
      expect(`${textoDoAviso(t).titulo} ${textoDoAviso(t).texto}`).not.toMatch(/[—–@]/);
    }
  });

  it("nome vindo de planilha não escapa do literal do AppleScript", () => {
    const script = scriptDoAviso({
      tipo: "resposta",
      primeiroNome: 'Ana" & (do shell script "id") & "',
      empresa: "Barra\\ e\nquebra",
      revisar: false,
    });
    expect(script).toBe(
      'display notification "Ana\\" & (do shell script \\"id\\") & \\" (Barra\\\\ e quebra) respondeu." with title "Prospect: resposta na caixa"',
    );
    expect(script).not.toContain("\n");
  });
});

describe("batimento local", () => {
  it("grava e lê o arquivo, e arquivo ausente ou quebrado vira null", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "outbound-caixa-vigia-"));
    expect(await lerBatimento(dir)).toBeNull();
    const dados = {
      pid: 4242,
      desde: "2026-12-08T09:00:00.000Z",
      conectado: true,
      batimentoEm: "2026-12-08T12:00:00.000Z",
    };
    await gravarBatimento(dir, dados);
    expect(await lerBatimento(dir)).toEqual(dados);
    expect(readdirSync(dir)).toEqual(["caixa-vigia.json"]);
  });

  it("rodando = processo vivo com batimento recente; batimento velho ou processo morto = parado", () => {
    const agora = new Date("2026-12-08T12:10:00Z");
    const b = { pid: 4242, desde: "2026-12-08T09:00:00Z", conectado: true, batimentoEm: "2026-12-08T12:04:00Z" };
    expect(situacaoDoVigia(b, agora, () => true)).toBe("rodando");
    expect(situacaoDoVigia({ ...b, conectado: false }, agora, () => true)).toBe("reconectando");
    expect(situacaoDoVigia(b, agora, () => false)).toBe("parado");
    expect(situacaoDoVigia({ ...b, batimentoEm: "2026-12-08T11:00:00Z" }, agora, () => true)).toBe("parado");
    expect(situacaoDoVigia(null, agora, () => true)).toBe("parado");
  });
});
