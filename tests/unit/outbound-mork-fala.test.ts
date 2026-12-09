import { describe, expect, it } from "vitest";
import {
  falaDoMork,
  linhasDoTerminal,
  MAX_FRASES,
  quandoFalado,
  type EntradaDaFala,
} from "../../src/lib/outbound/mork-fala";

const FUSO = "-03:00";
// Quarta, 09/12/2026, 10:30 em São Paulo.
const AGORA = new Date("2026-12-09T13:30:00Z");

function entrada(over: Partial<EntradaDaFala> = {}): EntradaDaFala {
  return {
    agora: AGORA,
    utcOffset: FUSO,
    nome: "Luigi Choffe",
    respostas: { interessados: 0, outras: 0 },
    alertas: {
      breaker: false,
      pendentes: 0,
      cicloPerdido: false,
      ultimoCicloFalhou: false,
      vigiaAtrasado: false,
      vigiaNuncaLeu: false,
    },
    reunioes: 0,
    automacao: { armada: true },
    enviosHoje: { usados: 4, limite: 20 },
    proximoCiclo: new Date("2026-12-09T15:05:00Z"), // 12:05 local
    ...over,
  };
}

describe("falaDoMork", () => {
  it("abre com a saudação pelo primeiro nome e respeita o fuso", () => {
    const { frases } = falaDoMork(entrada());
    expect(frases[0].startsWith("Bom dia, Luigi. ")).toBe(true);
    const tarde = falaDoMork(entrada({ agora: new Date("2026-12-09T18:00:00Z") }));
    expect(tarde.frases[0].startsWith("Boa tarde, Luigi.")).toBe(true);
    const noite = falaDoMork(entrada({ agora: new Date("2026-12-09T23:30:00Z"), nome: undefined }));
    expect(noite.frases[0].startsWith("Boa noite. ")).toBe(true);
  });

  it("interessado esperando vem antes de tudo, com rosto feliz", () => {
    const f = falaDoMork(
      entrada({
        respostas: { interessados: 1, outras: 2 },
        alertas: { ...entrada().alertas, breaker: true },
        reunioes: 3,
      }),
    );
    expect(f.estado).toBe("feliz");
    expect(f.frases[0]).toBe("Bom dia, Luigi. Tem 1 interessado esperando você.");
    expect(f.frases[1]).toBe("O breaker disparou e eu segurei os envios.");
    expect(f.frases[2]).toBe("Já temos 3 reuniões marcadas.");
  });

  it("alerta vem antes de reunião e só o mais grave entra", () => {
    const f = falaDoMork(
      entrada({
        alertas: { ...entrada().alertas, pendentes: 2, vigiaAtrasado: true },
        reunioes: 1,
      }),
    );
    expect(f.estado).toBe("alerta");
    expect(f.frases[0]).toContain("Ficou 2 envios pendentes de um ciclo interrompido.");
    expect(f.frases.join(" ")).not.toContain("caixa");
    expect(f.frases[1]).toBe("Já temos 1 reunião marcada.");
  });

  it("cobre cada alerta na ordem de gravidade", () => {
    const base = entrada().alertas;
    expect(
      falaDoMork(entrada({ alertas: { ...base, ultimoCicloFalhou: true, cicloPerdido: true } })).frases[0],
    ).toContain("O último ciclo falhou.");
    expect(falaDoMork(entrada({ alertas: { ...base, cicloPerdido: true } })).frases[0]).toContain(
      "Perdi o último ciclo",
    );
    expect(falaDoMork(entrada({ alertas: { ...base, vigiaNuncaLeu: true } })).frases[0]).toContain(
      "Ainda não li a caixa",
    );
    expect(falaDoMork(entrada({ alertas: { ...base, vigiaAtrasado: true } })).estado).toBe("alerta");
  });

  it("reunião marcada sem pendência deixa o rosto feliz", () => {
    const f = falaDoMork(entrada({ reunioes: 1 }));
    expect(f.estado).toBe("feliz");
    expect(f.frases[0]).toBe("Bom dia, Luigi. Já temos 1 reunião marcada.");
    expect(f.frases.join(" ")).not.toContain("Nenhuma reunião");
  });

  it("outras respostas deixam o MORK pensando", () => {
    const f = falaDoMork(entrada({ respostas: { interessados: 0, outras: 1 } }));
    expect(f.estado).toBe("pensando");
    expect(f.frases[0]).toBe("Bom dia, Luigi. Tem 1 resposta esperando você.");
  });

  it("automação desarmada: dorme e avisa que vigia a caixa", () => {
    const f = falaDoMork(entrada({ automacao: { armada: false } }));
    expect(f.estado).toBe("dormindo");
    expect(f.frases).toEqual([
      "Bom dia, Luigi. Automação desarmada. Estou de olho na caixa.",
      "Próximo ciclo hoje às 12:05.",
      "Nenhuma reunião ainda. Bora mudar isso.",
    ]);
  });

  it("armada mas sem ciclo hoje: dorme até o próximo dia útil", () => {
    const f = falaDoMork(
      entrada({
        agora: new Date("2026-12-11T20:00:00Z"), // sexta 17:00
        proximoCiclo: new Date("2026-12-14T12:05:00Z"), // segunda 09:05
      }),
    );
    expect(f.estado).toBe("dormindo");
    expect(f.frases[1]).toBe("Próximo ciclo segunda às 09:05.");
  });

  it("armada e no horário: rosto ok com os números de hoje", () => {
    const f = falaDoMork(entrada());
    expect(f.estado).toBe("ok");
    expect(f.frases[0]).toBe("Bom dia, Luigi. Automação armada, 4 de 20 envios hoje.");
    const zerado = falaDoMork(entrada({ enviosHoje: { usados: 0, limite: 20 } }));
    expect(zerado.frases[0]).toContain("pronta para o próximo ciclo");
  });

  it("nunca passa de 3 frases, nunca usa travessão e só cita números da entrada", () => {
    const cheia = entrada({
      respostas: { interessados: 2, outras: 5 },
      alertas: { ...entrada().alertas, breaker: true },
      reunioes: 7,
    });
    const f = falaDoMork(cheia);
    expect(f.frases.length).toBeLessThanOrEqual(MAX_FRASES);
    const texto = f.frases.join(" ");
    expect(texto).not.toMatch(/[—–]/);
    const permitidos = new Set(["2", "5", "7", "4", "20"]);
    for (const n of texto.match(/\d+/g) ?? []) expect(permitidos.has(n)).toBe(true);
  });
});

describe("quandoFalado", () => {
  it("diz hoje, amanhã ou o dia da semana", () => {
    expect(quandoFalado(new Date("2026-12-09T18:05:00Z"), AGORA, FUSO)).toBe("hoje às 15:05");
    expect(quandoFalado(new Date("2026-12-10T12:05:00Z"), AGORA, FUSO)).toBe("amanhã às 09:05");
    expect(quandoFalado(new Date("2026-12-14T12:05:00Z"), AGORA, FUSO)).toBe("segunda às 09:05");
  });
});

describe("linhasDoTerminal", () => {
  it("abre cada frase com o prompt e recua a continuação", () => {
    expect(linhasDoTerminal(["Bom dia, Luigi. Tem 1 interessado esperando você.", "Oi."], 20)).toEqual([
      "> Bom dia, Luigi.",
      "  Tem 1 interessado",
      "  esperando você.",
      "> Oi.",
    ]);
  });

  it("nenhuma linha passa da largura, nem com palavra gigante", () => {
    const linhas = linhasDoTerminal(["supercalifragilisticoexpialidoso ok"], 12);
    for (const l of linhas) expect(l.length).toBeLessThanOrEqual(12);
    expect(linhas.join("").replace(/[> ]/g, "")).toBe("supercalifragilisticoexpialidosook");
  });
});
