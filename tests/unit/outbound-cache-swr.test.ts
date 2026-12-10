import { describe, expect, it, vi } from "vitest";
import { criarCacheSwr } from "../../src/lib/outbound/cache-swr";

/** Cache "serve o velho e revalida" da Central. */

function relogio(inicio = 1_000_000) {
  let t = inicio;
  return { agora: () => t, andar: (ms: number) => (t += ms) };
}

function adiado<T>() {
  let resolver!: (v: T) => void;
  let rejeitar!: (e: unknown) => void;
  const promessa = new Promise<T>((res, rej) => {
    resolver = res;
    rejeitar = rej;
  });
  return { promessa, resolver, rejeitar };
}

describe("criarCacheSwr", () => {
  it("primeira leitura espera a fonte; dentro do prazo fresco não busca de novo", async () => {
    const r = relogio();
    const carregar = vi.fn(async () => "v1");
    const cache = criarCacheSwr(carregar, { frescoMs: 20_000, velhoMaxMs: 600_000, agora: r.agora });
    expect(await cache.ler()).toMatchObject({ valor: "v1", deCache: false });
    r.andar(10_000);
    expect(await cache.ler()).toMatchObject({ valor: "v1", deCache: true });
    expect(carregar).toHaveBeenCalledTimes(1);
  });

  it("passado o prazo fresco devolve o velho na hora e atualiza por trás", async () => {
    const r = relogio();
    let n = 0;
    const carregar = vi.fn(async () => `v${++n}`);
    const cache = criarCacheSwr(carregar, { frescoMs: 20_000, velhoMaxMs: 600_000, agora: r.agora });
    await cache.ler();
    r.andar(30_000);
    expect(await cache.ler()).toMatchObject({ valor: "v1", deCache: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(await cache.ler()).toMatchObject({ valor: "v2", deCache: true });
  });

  it("velho demais espera a fonte", async () => {
    const r = relogio();
    let n = 0;
    const cache = criarCacheSwr(async () => `v${++n}`, { frescoMs: 20_000, velhoMaxMs: 60_000, agora: r.agora });
    await cache.ler();
    r.andar(61_000);
    expect(await cache.ler()).toMatchObject({ valor: "v2", deCache: false });
  });

  it("pedidos simultâneos compartilham uma leitura", async () => {
    const d = adiado<string>();
    const carregar = vi.fn(() => d.promessa);
    const cache = criarCacheSwr(carregar, { frescoMs: 1, velhoMaxMs: 10 });
    const a = cache.ler();
    const b = cache.ler();
    d.resolver("ok");
    expect((await a).valor).toBe("ok");
    expect((await b).valor).toBe("ok");
    expect(carregar).toHaveBeenCalledTimes(1);
  });

  it("erro na leitura de fundo mantém o velho e avisa", async () => {
    const r = relogio();
    const onErro = vi.fn();
    let falhar = false;
    const cache = criarCacheSwr(
      async () => {
        if (falhar) throw new Error("rede");
        return "v1";
      },
      { frescoMs: 1_000, velhoMaxMs: 600_000, agora: r.agora, onErro },
    );
    await cache.ler();
    falhar = true;
    r.andar(5_000);
    expect((await cache.ler()).valor).toBe("v1");
    await new Promise((res) => setTimeout(res, 0));
    expect(onErro).toHaveBeenCalledTimes(1);
    expect((await cache.ler()).valor).toBe("v1");
  });

  it("invalidar faz a próxima leitura esperar e descarta a leitura que já estava em voo", async () => {
    const r = relogio();
    const antiga = adiado<string>();
    const fontes = [async () => "v1", () => antiga.promessa, async () => "depois-da-gravacao"];
    let i = 0;
    const cache = criarCacheSwr(() => (fontes[i++] as () => Promise<string>)(), {
      frescoMs: 1_000,
      velhoMaxMs: 600_000,
      agora: r.agora,
    });
    await cache.ler();
    r.andar(5_000);
    await cache.ler(); // dispara a leitura de fundo (antiga), ainda em voo
    cache.invalidar();
    expect(await cache.ler()).toMatchObject({ valor: "depois-da-gravacao", deCache: false });
    antiga.resolver("anterior-a-gravacao");
    await new Promise((res) => setTimeout(res, 0));
    expect((await cache.ler()).valor).toBe("depois-da-gravacao");
  });
});
