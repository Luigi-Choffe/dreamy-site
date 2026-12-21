// @vitest-environment node
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { criarLeitura, PAUSA_ECONOMICA_MS } from "../../src/lib/outbound/store-leitura";
import {
  ARQUIVO_DE_USO,
  comMedidor,
  COTA_PADRAO_BYTES,
  cotaEmBytes,
  gravarUso,
  registrarUso,
  situacaoDaCota,
  tamanhoDasLinhas,
  usoDoMes,
} from "../../src/lib/outbound/uso-do-banco";

/** Medidor da cota do banco e o modo econômico da leitura. */

const pasta = () => mkdtempSync(path.join(tmpdir(), "uso-banco-"));
const DEZ = new Date("2026-12-20T12:00:00Z");
const JAN = new Date("2027-01-02T12:00:00Z");

describe("medidor de uso do banco", () => {
  it("soma por mês, junta com o que já estava em disco e vira o mês sozinho", () => {
    const dir = pasta();
    registrarUso(dir, 1000, DEZ);
    registrarUso(dir, 500, DEZ);
    expect(usoDoMes(dir, DEZ)).toMatchObject({ bytes: 1500, consultas: 2 });
    gravarUso(dir, DEZ);
    expect(JSON.parse(readFileSync(path.join(dir, ARQUIVO_DE_USO), "utf8"))["2026-12"].bytes).toBe(1500);

    // Outro processo (ou este, mais tarde) soma em cima do arquivo.
    registrarUso(dir, 250, DEZ);
    gravarUso(dir, DEZ);
    expect(usoDoMes(dir, DEZ).bytes).toBe(1750);

    registrarUso(dir, 40, JAN);
    expect(usoDoMes(dir, JAN)).toMatchObject({ bytes: 40, consultas: 1 });
    expect(usoDoMes(dir, DEZ).bytes).toBe(1750);
  });

  it("pasta que não deixa gravar não derruba nada", () => {
    registrarUso("/dev/null/nao-existe", 10, DEZ);
    expect(() => gravarUso("/dev/null/nao-existe", DEZ)).not.toThrow();
  });

  it("faixas: avisa em 50% e entra em economia em 80% da cota", () => {
    expect(cotaEmBytes({})).toBe(COTA_PADRAO_BYTES);
    expect(cotaEmBytes({ OUTBOUND_DB_COTA_MB: "100" })).toBe(100 * 1024 ** 2);
    expect(situacaoDaCota(49, 100)).toBe("ok");
    expect(situacaoDaCota(50, 100)).toBe("atencao");
    expect(situacaoDaCota(80, 100)).toBe("economia");
  });

  it("conta o que as consultas trazem; gravação não conta", async () => {
    const linhas = [{ data: { id: "c1", nome: "Ana" } }];
    let total = 0;
    let transacoes = 0;
    const medido = comMedidor(
      {
        query: async <T>() => linhas as T[],
        transaction: async () => {
          transacoes += 1;
        },
      },
      (bytes) => {
        total += bytes;
      },
    );
    await medido.query("SELECT data FROM outbound_documents");
    await medido.transaction([{ text: "DELETE FROM outbound_documents" }]);
    expect(total).toBe(tamanhoDasLinhas(linhas));
    expect(total).toBeGreaterThan(20);
    expect(transacoes).toBe(1);
  });
});

describe("modo econômico da leitura com memória", () => {
  it("com a cota no fim, só a conferência por tempo estica; o sinal local continua valendo (falha 22)", async () => {
    let conferencias = 0;
    let cargas = 0;
    let sinal = "a";
    let economia = false;
    let relogio = 1_000_000;
    let conteudo = "v1";
    const leitura = criarLeitura({
      base: {
        contacts: async () => {
          cargas += 1;
          return [{ id: conteudo }];
        },
      } as never,
      impressoes: async () => {
        conferencias += 1;
        return new Map([["contacts", conteudo]]);
      },
      lerSinal: async () => sinal,
      conferirAposMs: 30 * 60_000,
      economia: () => economia,
      agora: () => relogio,
    });
    expect((await leitura.contacts())[0]!.id).toBe("v1");

    // Normal: gravação local (sinal novo) é vista na hora.
    conteudo = "v2";
    sinal = "b";
    expect((await leitura.contacts())[0]!.id).toBe("v2");
    expect([conferencias, cargas]).toEqual([2, 2]);

    // Econômico, gravação de FORA (o sinal não muda): uma hora depois a leitura segura o que tem.
    economia = true;
    conteudo = "v3";
    relogio += 60 * 60_000;
    expect((await leitura.contacts())[0]!.id).toBe("v2");
    expect([conferencias, cargas]).toEqual([2, 2]);

    // Só depois da pausa longa ela volta ao banco por conta própria.
    relogio += PAUSA_ECONOMICA_MS;
    expect((await leitura.contacts())[0]!.id).toBe("v3");
    expect([conferencias, cargas]).toEqual([3, 3]);

    // Econômico, gravação DESTA máquina (o sinal mudou): vale na hora. Ignorar o sinal fazia o vigia
    // triar com a base velha e perder a resposta de quem tinha acabado de receber a carta.
    conteudo = "v4";
    sinal = "c";
    expect((await leitura.contacts())[0]!.id).toBe("v4");
    expect([conferencias, cargas]).toEqual([4, 4]);
  });
});
