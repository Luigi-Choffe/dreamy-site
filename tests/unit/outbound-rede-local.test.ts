// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CAMINHOS_ABERTOS_NA_REDE, caminhoAbertoNaRede, ehAcessoPelaRede, ehLoopback } from "@/lib/outbound/rede-local";
import { proxy } from "@/proxy";

/** Endereços de rede privada de exemplo: nenhum aparelho real. */
const IP_DA_REDE = "192.168.0.20";

function headers(h: Record<string, string>) {
  return new Headers(h);
}

describe("rede-local: de onde veio a request", () => {
  it("reconhece o próprio Mac em todas as formas", () => {
    for (const h of [
      "localhost",
      "localhost:3000",
      "127.0.0.1:3000",
      "[::1]:3000",
      "::1",
      "::ffff:127.0.0.1",
      "app.localhost:3000",
    ]) {
      expect(ehLoopback(h), h).toBe(true);
    }
    for (const h of [`${IP_DA_REDE}:3000`, "10.0.0.5", "meu-mac.local:3000", "::ffff:192.168.0.20", ""]) {
      expect(ehLoopback(h), h).toBe(false);
    }
  });

  it("host de outro aparelho, ou x-forwarded-for de fora, é acesso pela rede (fora de produção)", () => {
    expect(ehAcessoPelaRede(headers({ host: "localhost:3000" }), false)).toBe(false);
    expect(ehAcessoPelaRede(headers({ host: "localhost:3000", "x-forwarded-for": "::1" }), false)).toBe(false);
    expect(ehAcessoPelaRede(headers({ host: `${IP_DA_REDE}:3000` }), false)).toBe(true);
    expect(ehAcessoPelaRede(headers({ host: "meu-mac.local:3000" }), false)).toBe(true);
    expect(
      ehAcessoPelaRede(headers({ host: "localhost:3000", "x-forwarded-for": `::ffff:${IP_DA_REDE}` }), false),
    ).toBe(true);
    // Em produção o console mora num domínio público com login: a regra não vale.
    expect(ehAcessoPelaRede(headers({ host: "www.dreamy.app.br" }), true)).toBe(false);
  });

  it("nenhum caminho do console abre pela rede (decisão de 2026-12-09: a Alicia avalia no Mac do Luigi)", () => {
    expect(CAMINHOS_ABERTOS_NA_REDE).toEqual([]);
    for (const p of [
      "/interno/outbound/calibrar",
      "/interno/outbound/calibrar/",
      "/interno/outbound",
      "/interno/outbound/central",
      "/interno/login",
      "/api/outbound/auth/callback",
    ]) {
      expect(caminhoAbertoNaRede(p), p).toBe(false);
    }
  });
});

describe("proxy: pela rede local nada do console abre", () => {
  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "development");
    // O caso real da rodada 3: login local desligado no Mac do Luigi.
    vi.stubEnv("OUTBOUND_AUTH_DISABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  function pelaRede(path: string, method = "GET") {
    return proxy(new NextRequest(`http://${IP_DA_REDE}:3000${path}`, { method }));
  }

  it("o console inteiro, o Calibrador, o login e a API respondem 403 com o motivo", async () => {
    for (const path of [
      "/interno/outbound/calibrar?avaliador=alicia",
      "/interno/outbound",
      "/interno/outbound/central",
      "/interno/outbound/contatos?demo=1",
      "/interno/login",
    ]) {
      const res = pelaRede(path);
      expect(res.status, path).toBe(403);
      expect(await res.text(), path).toContain("só abre no próprio Mac");
    }
    const post = pelaRede("/interno/outbound/central", "POST");
    expect(post.status).toBe(403);
    // A Server Action do Calibrador é POST no caminho dele: também fechada.
    expect(pelaRede("/interno/outbound/calibrar", "POST").status).toBe(403);
    const api = pelaRede("/api/outbound/auth/callback?token=x");
    expect(api.status).toBe(403);
    expect(await api.json()).toMatchObject({ ok: false, code: "somente-localhost" });
  });

  it("no próprio Mac nada muda", () => {
    const local = proxy(new NextRequest("http://localhost:3000/interno/outbound/central"));
    expect(local.headers.get("x-middleware-next")).toBe("1");
  });

  it("em produção a regra não vale (domínio público com login)", () => {
    vi.stubEnv("NODE_ENV", "production");
    const res = proxy(new NextRequest("https://www.dreamy.app.br/interno/outbound/central"));
    expect(res.status).toBe(307);
  });
});
