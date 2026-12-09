import { describe, expect, it, vi } from "vitest";
import {
  checkDomainDns,
  clayEmailStatus,
  combineVerification,
  createDomainChecker,
  domainsMatch,
  formatMotivo,
  hardBounceDomains,
  hasValidSyntax,
  isRoleEmail,
  mapClayEmailStatus,
  mapWithConcurrency,
  verificaGratis,
  type DnsLike,
} from "@/lib/outbound/verifica-gratis";
import { CLAY_EMAIL_STATUS_HEADERS } from "../../scripts/outbound/import-map";
import type { Suppression } from "@/lib/outbound/types";

// Endereços fictícios em domínios reservados (RFC 2606) ou inventados: nenhum contato real.
const err = (code: string) => Object.assign(new Error(code), { code });

/** DNS falso: tabela por domínio. */
function fakeDns(table: Record<string, { mx?: string[] | "nx" | "nodata" | "timeout"; a?: boolean }>): DnsLike & {
  calls: string[];
} {
  const calls: string[] = [];
  return {
    calls,
    async resolveMx(domain) {
      calls.push(`mx:${domain}`);
      const entry = table[domain];
      if (!entry || entry.mx === "nx") throw err("ENOTFOUND");
      if (entry.mx === "nodata" || entry.mx === undefined) throw err("ENODATA");
      if (entry.mx === "timeout") throw err("ETIMEOUT");
      return entry.mx.map((exchange, i) => ({ exchange, priority: i * 10 }));
    },
    async resolve4(domain) {
      calls.push(`a:${domain}`);
      if (table[domain]?.a) return ["192.0.2.1"];
      throw err("ENODATA");
    },
    async resolve6() {
      throw err("ENODATA");
    },
  };
}

const DNS = fakeDns({
  "acme.example": { mx: ["mx1.acme.example"] },
  "so-a.example": { mx: "nodata", a: true },
  "vazio.example": { mx: "nodata" },
  "nullmx.example": { mx: ["."] },
  "lento.example": { mx: "timeout" },
  "gmail.com": { mx: ["gmail-smtp-in.l.google.com"] },
  "bounce.example": { mx: ["mx.bounce.example"] },
  "rdstation.com": { mx: ["mx.rdstation.com"] },
});

const ctx = (bounce: string[] = []) => ({
  domains: createDomainChecker(DNS, 200),
  bounceDomains: new Set(bounce),
});

describe("sintaxe e função", () => {
  it("aceita e-mail comum e recusa quebrados", () => {
    expect(hasValidSyntax("ana.souza@acme.example")).toBe(true);
    expect(hasValidSyntax("ana@acme")).toBe(false);
    expect(hasValidSyntax("ana@@acme.example")).toBe(false);
    expect(hasValidSyntax("ana souza@acme.example")).toBe(false);
    expect(hasValidSyntax(".ana@acme.example")).toBe(false);
  });

  it("detecta caixa de função, inclusive com sufixo, e não pega nome", () => {
    for (const e of [
      "contato@acme.example",
      "comercial@acme.example",
      "financeiro@acme.example",
      "rh@acme.example",
      "info@acme.example",
      "vendas2@acme.example",
      "comercial.sp@acme.example",
      "Atendimento@acme.example",
      "sac+site@acme.example",
    ]) {
      expect(isRoleEmail(e), e).toBe(true);
    }
    for (const e of ["ana@acme.example", "ti.silva@acme.example", "rhaissa@acme.example", "infante@acme.example"]) {
      expect(isRoleEmail(e), e).toBe(false);
    }
  });
});

describe("domínio do e-mail x domínio da empresa", () => {
  it("considera igual: mesmo domínio, subdomínio e outro TLD do mesmo nome", () => {
    expect(domainsMatch("acme.com.br", "https://www.acme.com.br/")).toBe(true);
    expect(domainsMatch("mail.acme.com", "acme.com")).toBe(true);
    expect(domainsMatch("acme.com", "acme.com.br")).toBe(true);
  });

  it("sinaliza domínio de outra empresa (caso rdstation/Impper)", () => {
    expect(domainsMatch("rdstation.com", "impper.com.br")).toBe(false);
  });
});

describe("DNS", () => {
  it("classifica MX, só A, null MX, inexistente e sem resposta", async () => {
    expect(await checkDomainDns(DNS, "acme.example")).toBe("mx");
    expect(await checkDomainDns(DNS, "so-a.example")).toBe("so-a");
    expect(await checkDomainDns(DNS, "nullmx.example")).toBe("null-mx");
    expect(await checkDomainDns(DNS, "vazio.example")).toBe("inexistente");
    expect(await checkDomainDns(DNS, "naoexiste.example")).toBe("inexistente");
    expect(await checkDomainDns(DNS, "lento.example")).toBe("sem-resposta");
  });

  it("respeita o tempo limite quando o resolvedor trava", async () => {
    vi.useFakeTimers();
    try {
      const travado: DnsLike = {
        resolveMx: () => new Promise(() => {}),
        resolve4: () => new Promise(() => {}),
        resolve6: () => new Promise(() => {}),
      };
      const p = checkDomainDns(travado, "acme.example", 1000);
      await vi.advanceTimersByTimeAsync(1001);
      expect(await p).toBe("sem-resposta");
    } finally {
      vi.useRealTimers();
    }
  });

  it("consulta cada domínio uma vez só (cache)", async () => {
    const dns = fakeDns({ "acme.example": { mx: ["mx1.acme.example"] } });
    const checker = createDomainChecker(dns);
    await Promise.all([checker.check("acme.example"), checker.check("ACME.example"), checker.check("acme.example")]);
    expect(dns.calls.filter((c) => c === "mx:acme.example")).toHaveLength(1);
    expect(checker.lookups()).toBe(1);
  });
});

describe("status do Clay", () => {
  it("mapeia o vocabulário dos validadores", () => {
    expect(mapClayEmailStatus("Valid")).toBe("ok");
    expect(mapClayEmailStatus("Invalid")).toBe("invalid");
    expect(mapClayEmailStatus("Catch-all")).toBe("risky");
    expect(mapClayEmailStatus("catch all")).toBe("risky");
    expect(mapClayEmailStatus("Unknown")).toBe("risky");
    expect(mapClayEmailStatus("false")).toBe("risky");
    expect(mapClayEmailStatus("quem sabe")).toBeNull();
  });

  it("lê a coluna em custom pelos nomes comuns (chave normalizada)", () => {
    expect(clayEmailStatus({ "email status": "Invalid" })?.verdict).toBe("invalid");
    expect(clayEmailStatus({ validation: "catch_all" })?.verdict).toBe("risky");
    expect(clayEmailStatus({ "Work Email Status": "valid" })?.verdict).toBe("ok");
    expect(clayEmailStatus({ "email verification": "unknown" })?.verdict).toBe("risky");
    expect(clayEmailStatus({ abertura: "invalid" })).toBeNull();
    expect(CLAY_EMAIL_STATUS_HEADERS).toContain("work email status");
  });
});

describe("verificaGratis", () => {
  it("ok: domínio com MX, pessoa, sem bounce", async () => {
    const r = await verificaGratis({ email: "ana@acme.example", custom: {}, dominio: "acme.example" }, ctx());
    expect(r).toMatchObject({ status: "ok", motivos: [], sinais: [], dns: "mx" });
  });

  it("invalid: sintaxe, domínio inexistente, null MX e Clay invalid", async () => {
    expect((await verificaGratis({ email: "ana@", custom: {} }, ctx())).motivos).toEqual(["sintaxe-invalida"]);
    expect((await verificaGratis({ email: "ana@vazio.example", custom: {} }, ctx())).status).toBe("invalid");
    expect((await verificaGratis({ email: "ana@nullmx.example", custom: {} }, ctx())).status).toBe("invalid");
    const clay = await verificaGratis({ email: "ana@acme.example", custom: { "email status": "invalid" } }, ctx());
    expect(clay).toMatchObject({ status: "invalid", motivos: ["clay-invalid"] });
  });

  it("risky: função, só A, DNS sem resposta, domínio com bounce, Clay catch-all", async () => {
    const funcao = await verificaGratis({ email: "contato@acme.example", custom: {} }, ctx());
    expect(funcao).toMatchObject({ status: "risky", motivos: ["email-de-funcao"] });
    expect((await verificaGratis({ email: "ana@so-a.example", custom: {} }, ctx())).motivos).toEqual([
      "dominio-sem-mx-so-a",
    ]);
    expect((await verificaGratis({ email: "ana@lento.example", custom: {} }, ctx())).status).toBe("risky");
    const bounce = await verificaGratis({ email: "bia@bounce.example", custom: {} }, ctx(["bounce.example"]));
    expect(bounce).toMatchObject({ status: "risky", motivos: ["dominio-com-bounce"] });
    const catchAll = await verificaGratis({ email: "ana@acme.example", custom: { validation: "Catch-all" } }, ctx());
    expect(catchAll).toMatchObject({ status: "risky", motivos: ["clay-risky"] });
  });

  it("sinaliza sem bloquear: domínio pessoal e domínio diferente do da empresa", async () => {
    const pessoal = await verificaGratis({ email: "ana@gmail.com", custom: {}, dominio: "acme.example" }, ctx());
    expect(pessoal).toMatchObject({ status: "ok", sinais: ["dominio-pessoal"] });
    const outra = await verificaGratis({ email: "ana@rdstation.com", custom: {}, dominio: "impper.com.br" }, ctx());
    expect(outra).toMatchObject({ status: "ok", sinais: ["dominio-diferente-da-empresa"] });
  });

  it("nunca abre conversa SMTP: só consulta DNS", async () => {
    const dns = fakeDns({ "acme.example": { mx: ["mx1.acme.example"] } });
    await verificaGratis(
      { email: "ana@acme.example", custom: {} },
      { domains: createDomainChecker(dns), bounceDomains: new Set() },
    );
    expect(dns.calls).toEqual(["mx:acme.example"]);
  });
});

describe("combinação, supressão e motivo", () => {
  it("só rebaixa: risky/invalid de verificador externo nunca voltam a ok", () => {
    expect(combineVerification("ok", "risky")).toBe("risky");
    expect(combineVerification("unverified", "ok")).toBe("ok");
    expect(combineVerification("risky", "ok")).toBe("risky");
    expect(combineVerification("invalid", "risky")).toBe("invalid");
  });

  it("domínios de hard_bounce ignoram outros motivos e domínios pessoais", () => {
    const s = (email: string, reason: Suppression["reason"]): Suppression => ({
      email,
      reason,
      createdAt: "2026-12-01T00:00:00.000Z",
    });
    const set = hardBounceDomains([
      s("x@bounce.example", "hard_bounce"),
      s("y@gmail.com", "hard_bounce"),
      s("z@acme.example", "unsubscribe"),
    ]);
    expect([...set]).toEqual(["bounce.example"]);
  });

  it("motivo gravado traz só códigos, sem o e-mail", async () => {
    const r = await verificaGratis({ email: "contato@acme.example", custom: {}, dominio: "outra.example" }, ctx());
    const texto = formatMotivo(r, new Date("2026-12-08T12:00:00Z"));
    expect(texto).toBe("gratis 2026-12-08: risky (email-de-funcao, sinal:dominio-diferente-da-empresa)");
    expect(texto).not.toContain("@");
  });

  it("mapWithConcurrency preserva a ordem e respeita o limite", async () => {
    let ativos = 0;
    let pico = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (n) => {
      ativos++;
      pico = Math.max(pico, ativos);
      await new Promise((r) => setTimeout(r, 5));
      ativos--;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50, 60]);
    expect(pico).toBeLessThanOrEqual(2);
  });
});
