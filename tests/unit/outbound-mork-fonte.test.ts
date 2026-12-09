import { describe, expect, it } from "vitest";
import { ALTURA_CELULA, glifo, LARGURA_GLIFO, temGlifo } from "../../src/app/interno/outbound/mork-fonte";
import { falaDoMork } from "../../src/lib/outbound/mork-fala";

describe("fonte bitmap do MORK", () => {
  it("todo glifo tem 11 linhas de 5 colunas", () => {
    for (const ch of "AZaz09ãçÉíõú.,:;!?>%") {
      const g = glifo(ch);
      expect(g).toHaveLength(ALTURA_CELULA);
      for (const l of g) expect(l).toMatch(new RegExp(`^[.#]{${LARGURA_GLIFO}}$`));
    }
  });

  it("desenha todo caractere do português que a fala usa", () => {
    const amostra =
      "ÁÀÂÃÉÊÍÓÔÕÚÇ áàâãéêíóôõúç Próximo ciclo amanhã às 09:05. Automação desarmada! Reunião? 4 de 20 (100%)";
    for (const ch of amostra) expect(temGlifo(ch), ch).toBe(true);
  });

  it("cobre as frases reais de falaDoMork", () => {
    const f = falaDoMork({
      agora: new Date("2026-12-09T13:30:00Z"),
      utcOffset: "-03:00",
      nome: "Luigi",
      respostas: { interessados: 1, outras: 2 },
      alertas: {
        breaker: false,
        pendentes: 0,
        cicloPerdido: true,
        ultimoCicloFalhou: false,
        vigiaAtrasado: false,
        vigiaNuncaLeu: false,
      },
      reunioes: 0,
      automacao: { armada: false },
      enviosHoje: { usados: 0, limite: 20 },
      proximoCiclo: new Date("2026-12-10T12:05:00Z"),
    });
    for (const ch of f.frases.join(" ")) expect(temGlifo(ch), ch).toBe(true);
  });

  it("acento de minúscula toma o lugar do pingo do i e a cedilha desce", () => {
    expect(glifo("í")[2]).toBe("...#.");
    expect(glifo("í")[3]).toBe("..#..");
    expect(glifo("ç")[10]).toBe(".##..");
    expect(glifo("É")[0]).toBe("...#.");
    expect(glifo("€")).toEqual(glifo("?"));
  });
});
