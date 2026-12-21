// @vitest-environment node
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARQUIVO_DO_VIVO,
  deveTicar,
  dentroDaJanela,
  estadoInicial,
  eventosDasConversas,
  lerEstado,
  PREFIXO,
  podeSimular,
  rotuloDaConversa,
  simularTick,
  TETO_CARTAS,
  TETO_CONVERSAS,
  TICK_MAX_MS,
  TICK_MIN_MS,
  type EstadoDoVivo,
  type MundoDoDemo,
  type TipoDeAcao,
} from "../../src/lib/outbound/demo-vivo";
import { tickDoDemo } from "../../src/lib/outbound/demo-vivo-tick";
import type { Contact, Letter } from "../../src/lib/outbound/types";

/** Simulador do demo vivo. Tudo inventado; nenhum teste toca o `.outbound-demo` do repositório. */

const sessao = vi.hoisted(() => ({ atual: { email: "operador@exemplo.com" } as { email: string } | null }));
vi.mock("@/lib/outbound/auth", () => ({ getSession: async () => sessao.atual }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function mundoVazio(): MundoDoDemo {
  return {
    contacts: [],
    companies: [],
    letters: [],
    sends: [],
    inbox: [],
    replies: [],
    tasks: [],
    demands: [],
    deals: [],
    pesquisas: [],
    agentActivities: [],
    briefings: [],
  };
}

/** Um contato e uma carta "semeados" (sem o prefixo do simulador): nunca podem mudar. */
function mundoSemeado(): MundoDoDemo {
  const m = mundoVazio();
  const c: Contact = {
    id: "demo-contact-01",
    email: "contato01@empresa-demo-01.example",
    nome: "Ana",
    sobrenome: "Demo 01",
    empresa: "Empresa Demo 01",
    custom: {},
    importBatchId: "demo-import-01",
    verification: "ok",
    status: "active",
    createdAt: "2026-12-01T12:00:00.000Z",
  };
  const l: Letter = {
    id: "demo-letter-x",
    lote: "lote-2026-12-c",
    contactId: c.id,
    estrategia: "S1",
    motivo: "semeada",
    fatosUsados: [],
    toques: [{ id: "t1", offsetDays: 0, assunto: "a", corpo: "b" }],
    status: "aprovada",
    model: "sessao",
    dossieHash: "x",
    createdAt: "2026-12-01T12:00:00.000Z",
  };
  m.contacts.push(c);
  m.letters.push(l);
  return m;
}

/** Terça-feira, 14:00 em São Paulo (dentro da janela de envio). */
const INICIO = new Date("2026-12-15T17:00:00.000Z");

function rodar(ticks: number, inicio = INICIO, passoMs = 11_000) {
  let mundo = mundoSemeado();
  let estado: EstadoDoVivo = estadoInicial(7);
  const contagem = new Map<TipoDeAcao, number>();
  const porTick: number[] = [];
  let agora = inicio;
  for (let i = 0; i < ticks; i += 1) {
    const r = simularTick(mundo, estado, agora);
    mundo = r.mundo;
    estado = r.estado;
    porTick.push(r.ocorrencias.length);
    for (const o of r.ocorrencias) contagem.set(o.tipo, (contagem.get(o.tipo) ?? 0) + 1);
    agora = new Date(agora.getTime() + passoMs);
  }
  return { mundo, estado, contagem, porTick };
}

describe("podeSimular: as duas checagens e as travas de ambiente", () => {
  const cwd = "/repo";
  const env = { NODE_ENV: "development" };

  it("libera só com requisição de demo E diretório de demo", () => {
    expect(podeSimular({ isDemo: true, dir: "/repo/.outbound-demo", cwd, env })).toEqual({ ok: true });
    expect(podeSimular({ isDemo: false, dir: "/repo/.outbound-demo", cwd, env }).ok).toBe(false);
    expect(podeSimular({ isDemo: true, dir: "/repo/.outbound", cwd, env }).ok).toBe(false);
    expect(podeSimular({ isDemo: true, dir: "/outro/.outbound-demo", cwd, env }).ok).toBe(false);
    expect(podeSimular({ isDemo: true, dir: "/repo/.outbound-demo/../.outbound", cwd, env }).ok).toBe(false);
  });

  it("nunca em produção, na Vercel ou com o interruptor desligado", () => {
    const dir = "/repo/.outbound-demo";
    expect(podeSimular({ isDemo: true, dir, cwd, env: { NODE_ENV: "production" } }).ok).toBe(false);
    expect(podeSimular({ isDemo: true, dir, cwd, env: { NODE_ENV: "development", VERCEL: "1" } }).ok).toBe(false);
    expect(podeSimular({ isDemo: true, dir, cwd, env: { NODE_ENV: "development", OUTBOUND_DEMO_VIVO: "0" } }).ok).toBe(
      false,
    );
  });

  it("recusa quando OUTBOUND_STORE_DIR (o store real) aponta para o diretório do demo", () => {
    const r = podeSimular({
      isDemo: true,
      dir: "/repo/.outbound-demo",
      cwd,
      env: { NODE_ENV: "development", OUTBOUND_STORE_DIR: "/repo/.outbound-demo" },
    });
    expect(r.ok).toBe(false);
  });
});

describe("simularTick: puro, determinístico e com ritmo", () => {
  it("cada tick gera 1 ou 2 acontecimentos e marca o próximo prazo entre 8 e 15 s", () => {
    let mundo = mundoSemeado();
    let estado = estadoInicial(3);
    let agora = INICIO;
    for (let i = 0; i < 200; i += 1) {
      const r = simularTick(mundo, estado, agora);
      expect(r.ocorrencias.length).toBeGreaterThanOrEqual(1);
      expect(r.ocorrencias.length).toBeLessThanOrEqual(2);
      const prazo = Date.parse(r.estado.proximoTickEm!) - agora.getTime();
      expect(prazo).toBeGreaterThanOrEqual(TICK_MIN_MS);
      expect(prazo).toBeLessThanOrEqual(TICK_MAX_MS);
      expect(deveTicar(r.estado, new Date(agora.getTime() + 1000))).toBe(false);
      expect(deveTicar(r.estado, new Date(agora.getTime() + TICK_MAX_MS))).toBe(true);
      expect(r.estado.ticks).toBe(estado.ticks + 1);
      mundo = r.mundo;
      estado = r.estado;
      agora = new Date(agora.getTime() + 11_000);
    }
  });

  it("não muta o mundo de entrada e é determinístico pelo estado", () => {
    const { mundo, estado } = rodar(40);
    const copia = structuredClone(mundo);
    const a = simularTick(mundo, estado, new Date(INICIO.getTime() + 600_000));
    const b = simularTick(mundo, estado, new Date(INICIO.getTime() + 600_000));
    expect(mundo).toEqual(copia);
    expect(a.mundo).toEqual(b.mundo);
    expect(a.estado).toEqual(b.estado);
  });

  it("todo tipo de acontecimento aparece; envio é o mais comum e reunião é rara", () => {
    const { contagem } = rodar(900);
    for (const tipo of [
      "importar",
      "criticar",
      "pesquisar",
      "aprovar",
      "enviar",
      "responder",
      "classificar",
      "linkedin",
      "reuniao",
      "demanda",
      "briefing",
    ] as TipoDeAcao[]) {
      expect(contagem.get(tipo) ?? 0, tipo).toBeGreaterThan(0);
    }
    const enviar = contagem.get("enviar")!;
    for (const [tipo, n] of contagem) if (tipo !== "enviar") expect(n, tipo).toBeLessThanOrEqual(enviar);
    expect(contagem.get("reuniao")!).toBeLessThan(enviar / 5);
  });

  it("respostas são classificadas pelo TAY alguns ticks depois (interessado, agora não, descadastro)", () => {
    const { mundo, contagem } = rodar(900);
    const geradas = mundo.inbox.filter((i) => i.id.startsWith(PREFIXO));
    expect(geradas.length).toBeGreaterThan(0);
    for (const i of geradas.filter((x) => x.classificacao)) {
      expect(i.classificadaPor).toBe("tay");
      expect(Date.parse(i.classificadaEm!) - Date.parse(i.registradaEm)).toBeGreaterThanOrEqual(20_000);
    }
    const classes = new Set(geradas.map((i) => i.classificacao));
    expect(classes.has("interested")).toBe(true);
    expect(classes.has("not_now")).toBe(true);
    expect(geradas.some((i) => i.tipo === "descadastro")).toBe(true);
    // Toda resposta classificada vira Reply (a visão geral conta) e todo interessado abre negócio.
    const replies = new Set(mundo.replies.map((r) => r.inboxId));
    for (const i of geradas.filter((x) => x.classificacao)) expect(replies.has(i.id)).toBe(true);
    // A reunião é conferida pelo acontecimento: o negócio sai junto quando o lote antigo é reciclado.
    expect(contagem.get("reuniao") ?? 0).toBeGreaterThan(0);
  });

  it("envios são falsos: canal da caixa, domínio .example, sempre com carta gerada pelo simulador", () => {
    const { mundo } = rodar(400);
    const envios = mundo.sends.filter((s) => s.id.startsWith(PREFIXO));
    expect(envios.length).toBeGreaterThan(20);
    const cartas = new Map(mundo.letters.map((l) => [l.id, l]));
    for (const s of envios) {
      expect(s.canal).toBe("mailbox");
      expect(s.messageId).toMatch(/@demo\.example>$/);
      expect(cartas.get(s.letterId!)?.lote.startsWith(PREFIXO)).toBe(true);
    }
    for (const c of mundo.contacts.filter((x) => x.id.startsWith(PREFIXO))) expect(c.email).toMatch(/\.example$/);
  });

  it("menos envios fora da janela (madrugada) do que dentro", () => {
    const dia = rodar(500).contagem.get("enviar") ?? 0;
    const noite = rodar(500, new Date("2026-12-16T05:00:00.000Z")).contagem.get("enviar") ?? 0;
    expect(dentroDaJanela(INICIO)).toBe(true);
    expect(dentroDaJanela(new Date("2026-12-16T05:00:00.000Z"))).toBe(false);
    expect(noite).toBeLessThan(dia);
  });

  it("dados semeados por pnpm outbound:demo nunca mudam", () => {
    const semeado = mundoSemeado();
    const { mundo } = rodar(500);
    expect(mundo.contacts.find((c) => c.id === "demo-contact-01")).toEqual(semeado.contacts[0]);
    expect(mundo.letters.find((l) => l.id === "demo-letter-x")).toEqual(semeado.letters[0]);
    expect(mundo.sends.some((s) => s.letterId === "demo-letter-x")).toBe(false);
  });
});

describe("teto e reciclagem", () => {
  it("passou do teto, o lote mais antigo é enxugado (saem as cartas) e NENHUM total do console cai", () => {
    let mundo = mundoSemeado();
    let estado: EstadoDoVivo = estadoInicial(7);
    let agora = INICIO;
    const maior = { contatos: 0, envios: 0, respostas: 0, caixa: 0, negocios: 0 };
    for (let i = 0; i < 3500; i += 1) {
      const r = simularTick(mundo, estado, agora);
      mundo = r.mundo;
      estado = r.estado;
      agora = new Date(agora.getTime() + 11_000);
      const agoraTem = {
        contatos: mundo.contacts.length,
        envios: mundo.sends.length,
        respostas: mundo.replies.length,
        caixa: mundo.inbox.length,
        negocios: mundo.deals.length,
      };
      for (const k of Object.keys(maior) as Array<keyof typeof maior>) {
        expect(agoraTem[k], `${k} no tick ${i}`).toBeGreaterThanOrEqual(maior[k]);
        maior[k] = agoraTem[k];
      }
    }
    const geradas = mundo.letters.filter((l) => l.lote.startsWith(PREFIXO));
    expect(geradas.length).toBeLessThanOrEqual(TETO_CARTAS);
    expect(estado.lote).toBeGreaterThan(20);
    // O lote 1 já foi enxugado: as cartas saíram, os envios dele continuam contando.
    expect(geradas.some((l) => l.lote === `${PREFIXO}1`)).toBe(false);
    expect(mundo.sends.some((x) => x.campaignSlug === `cartas:${PREFIXO}1`)).toBe(true);
    const cartas = new Set(mundo.letters.map((l) => l.id));
    const contatos = new Set(mundo.contacts.map((c) => c.id));
    for (const t of mundo.tasks.filter((x) => x.id.startsWith(PREFIXO))) expect(cartas.has(t.letterId!)).toBe(true);
    for (const d of mundo.deals.filter((x) => x.id.startsWith(PREFIXO))) expect(contatos.has(d.contactId)).toBe(true);
    for (const x of mundo.sends) expect(contatos.has(x.contactId)).toBe(true);
    expect(estado.conversas.length).toBeLessThanOrEqual(TETO_CONVERSAS);
    expect(mundo.demands.filter((d) => d.id.startsWith(PREFIXO)).length).toBeLessThanOrEqual(40);
    expect(mundo.agentActivities.filter((a) => a.id.startsWith(PREFIXO)).length).toBeLessThanOrEqual(80);
  }, 60_000);

  it("o simulador respeita o limite diário da pílula e não manda follow-up para quem respondeu", () => {
    let mundo = mundoSemeado();
    let estado: EstadoDoVivo = estadoInicial(7);
    let agora = INICIO;
    const doDia = () =>
      mundo.sends.filter((x) => (x.sentAt ?? x.scheduledAt ?? "").slice(0, 10) === INICIO.toISOString().slice(0, 10))
        .length;
    for (let i = 0; i < 900; i += 1) {
      const r = simularTick(mundo, estado, agora, { limiteDeEnviosHoje: 12, utcOffset: "-03:00" });
      mundo = r.mundo;
      estado = r.estado;
      agora = new Date(agora.getTime() + 11_000); // 900 ticks de 11 s: menos de 3 h, mesmo dia em São Paulo
      expect(doDia()).toBeLessThanOrEqual(12);
    }
    expect(doDia()).toBe(12);
    // Nenhum t2 para carta ou contato com resposta, descadastro ou bounce na caixa.
    const semLimite = rodar(1200).mundo;
    const responderam2 = new Map(
      semLimite.inbox.filter((x) => x.tipo !== "ausencia").map((x) => [x.contactId, x.recebidaEm] as const),
    );
    for (const t2 of semLimite.sends.filter((x) => x.stepId === "t2")) {
      const respondeuEm = responderam2.get(t2.contactId);
      if (respondeuEm) expect(t2.sentAt! <= respondeuEm, `t2 para ${t2.contactId} depois da resposta`).toBe(true);
    }
  }, 60_000);
});

describe("conversas entre agentes: sem PII", () => {
  it("nenhum e-mail, link, nome de contato ou travessão; viram eventos 'conversa' do Aquário", () => {
    const { mundo, estado } = rodar(600);
    expect(estado.conversas.length).toBeGreaterThan(10);
    const nomes = mundo.contacts.map((c) => `${c.nome} ${c.sobrenome ?? ""}`.trim());
    const emails = mundo.contacts.map((c) => c.email);
    for (const c of estado.conversas) {
      expect(c.texto).not.toMatch(/@|https?:\/\/|www\.|—/);
      for (const n of nomes) expect(c.texto).not.toContain(n);
      for (const e of emails) expect(c.texto).not.toContain(e);
      expect(c.de).not.toBe(c.para);
    }
    const eventos = eventosDasConversas(estado);
    expect(eventos.every((e) => e.tipo === "conversa" && e.id.startsWith("conversa:"))).toBe(true);
    expect(rotuloDaConversa("verbo", "mork")).toBe("NIX → MORK");
    // Pelo menos uma das falas do roteiro (NIX → MORK ao importar).
    expect(estado.conversas.some((c) => c.de === "verbo" && c.para === "mork")).toBe(true);
  });

  it("lerEstado tolera arquivo estranho", () => {
    expect(lerEstado(null)).toEqual(estadoInicial());
    expect(lerEstado({ versao: 2 })).toEqual(estadoInicial());
    expect(lerEstado({ versao: 1, rng: 5, seq: 3, ticks: 2, lote: 4, conversas: "x" }).conversas).toEqual([]);
  });
});

describe("tickDoDemo: nunca escreve fora do demo", () => {
  function repoFalso() {
    const raiz = mkdtempSync(path.join(tmpdir(), "demo-vivo-"));
    const demo = path.join(raiz, ".outbound-demo");
    const real = path.join(raiz, ".outbound");
    mkdirSync(demo);
    mkdirSync(real);
    writeFileSync(path.join(demo, "contacts.json"), "[]\n");
    writeFileSync(path.join(real, "contacts.json"), "[]\n");
    vi.spyOn(process, "cwd").mockReturnValue(raiz);
    vi.stubEnv("OUTBOUND_STORE_DIR", real);
    vi.stubEnv("OUTBOUND_DATABASE_URL", "");
    vi.stubEnv("NODE_ENV", "test");
    return { raiz, demo, real };
  }

  it("store real: recusa e não grava nada", async () => {
    const { real } = repoFalso();
    const r = await tickDoDemo({ isDemo: true, dir: real });
    expect(r.ok).toBe(false);
    expect(readdirSync(real)).toEqual(["contacts.json"]);
    expect(readFileSync(path.join(real, "contacts.json"), "utf8")).toBe("[]\n");
  });

  it("requisição fora do demo: recusa e não grava nada", async () => {
    const { demo } = repoFalso();
    const r = await tickDoDemo({ isDemo: false, dir: demo });
    expect(r.ok).toBe(false);
    expect(readdirSync(demo)).toEqual(["contacts.json"]);
  });

  it("produção: recusa mesmo com demo e diretório certos", async () => {
    const { demo } = repoFalso();
    vi.stubEnv("NODE_ENV", "production");
    const r = await tickDoDemo({ isDemo: true, dir: demo });
    expect(r.ok).toBe(false);
    expect(existsSync(path.join(demo, ARQUIVO_DO_VIVO))).toBe(false);
  });

  it("demo: grava só no .outbound-demo, com limite por tempo e pulando quando há lock", async () => {
    const { demo, real } = repoFalso();
    const t0 = new Date("2026-12-15T17:00:00.000Z");
    const a = await tickDoDemo({ isDemo: true, dir: demo, agora: t0 });
    expect(a).toMatchObject({ ok: true, mudou: true, versao: 1 });
    expect(existsSync(path.join(demo, ARQUIVO_DO_VIVO))).toBe(true);
    // Gravou alguma coleção do demo além do estado (qual depende do sorteio).
    expect(readdirSync(demo).filter((f) => f.endsWith(".json") && f !== ARQUIVO_DO_VIVO).length).toBeGreaterThan(1);

    // Outra aba, logo depois: o prazo não venceu, nada muda.
    const b = await tickDoDemo({ isDemo: true, dir: demo, agora: new Date(t0.getTime() + 2000) });
    expect(b).toMatchObject({ ok: true, mudou: false, versao: 1 });

    // Outro comando segurando o lock do demo: pula sem esperar.
    writeFileSync(path.join(demo, ".lock"), "{}\n");
    const c = await tickDoDemo({ isDemo: true, dir: demo, agora: new Date(t0.getTime() + 20_000) });
    expect(c.mudou).toBe(false);

    // O store real ficou intocado o tempo todo.
    expect(readdirSync(real)).toEqual(["contacts.json"]);
    expect(readFileSync(path.join(real, "contacts.json"), "utf8")).toBe("[]\n");
  });
});

/** O navegador manda a origem em todo POST da própria página; a rota recusa pedido sem ela. */
const MESMA_ORIGEM = { origin: "http://localhost", host: "localhost" };

describe("POST /api/outbound/demo-vivo", () => {
  it("sem sessão: 401; sem demo=1: 400 e nada roda", async () => {
    const { POST } = await import("../../src/app/api/outbound/demo-vivo/route");
    sessao.atual = null;
    expect(
      (
        await POST(
          new NextRequest("http://localhost/api/outbound/demo-vivo?demo=1", { method: "POST", headers: MESMA_ORIGEM }),
        )
      ).status,
    ).toBe(401);
    sessao.atual = { email: "operador@exemplo.com" };
    const res = await POST(
      new NextRequest("http://localhost/api/outbound/demo-vivo", { method: "POST", headers: MESMA_ORIGEM }),
    );
    expect(res.status).toBe(400);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
});
