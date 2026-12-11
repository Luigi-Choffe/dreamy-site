// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildCartaPrompt } from "../../src/lib/outbound/carta";
import type { Dossie } from "../../src/lib/outbound/dossie";
import {
  avisosDasRegras,
  concordanciaDaMira,
  desativar,
  ensinar,
  exemplosParaPrompt,
  loteParaCriticar,
  marcasDoCalibrador,
  novosDesdeUltimoLote,
  redigirTextoEnsinado,
  regrasParaRevisor,
  secaoEnsinadoPeloConsole,
  type Ensinamento,
} from "../../src/lib/outbound/ensinar-core";
import { revisar } from "../../src/lib/outbound/revisor";
import type { Letter } from "../../src/lib/outbound/types";

/** Dados INVENTADOS: nenhuma pessoa, empresa ou caixa real. */
let seq = 0;
const novoId = () => `e${(seq += 1)}`;
const T = (min: number) => new Date(Date.UTC(2026, 11, 14, 12, min));

function base(): Ensinamento[] {
  let lista: Ensinamento[] = [];
  lista = ensinar(
    lista,
    { agente: "verbo", tipo: "ruim", texto: "Espero que esteja bem", por: "luigi" },
    T(1),
    novoId,
  ).lista;
  lista = ensinar(
    lista,
    { agente: "verbo", tipo: "boa", texto: "Vi que vocês abriram o galpão", por: "alicia" },
    T(2),
    novoId,
  ).lista;
  lista = ensinar(
    lista,
    { agente: "verbo", tipo: "regra", texto: 'Nunca diga "numa tela só"', por: "luigi" },
    T(3),
    novoId,
  ).lista;
  lista = ensinar(
    lista,
    { agente: "mira", tipo: "ruim", texto: "Pede reunião cedo demais", por: "alicia" },
    T(4),
    novoId,
  ).lista;
  return lista;
}

describe("ensinar e desativar", () => {
  it("redige PII e corta no limite", () => {
    expect(redigirTextoEnsinado("fala com ana@x.com.br ou (11) 98765-4321, veja https://x.com")).toBe(
      "fala com [contato] ou [telefone], veja [link]",
    );
    expect(redigirTextoEnsinado("a".repeat(400))).toHaveLength(300);
  });

  it("grava com o avaliador, não duplica a mesma frase ativa e valida a entrada", () => {
    const lista = base();
    expect(lista).toHaveLength(4);
    expect(lista[0]).toMatchObject({
      por: "luigi",
      agente: "verbo",
      tipo: "ruim",
      ativo: true,
      origem: { tipo: "digitado" },
    });
    const de_novo = ensinar(
      lista,
      { agente: "verbo", tipo: "ruim", texto: "espero que esteja BEM!", por: "luigi" },
      T(9),
      novoId,
    );
    expect(de_novo.duplicado).toBe(true);
    expect(de_novo.lista).toHaveLength(4);
    const outro = ensinar(
      lista,
      { agente: "verbo", tipo: "ruim", texto: "espero que esteja bem", por: "alicia" },
      T(9),
      novoId,
    );
    expect(outro.duplicado).toBe(false);
    expect(() => ensinar(lista, { agente: "verbo", tipo: "boa", texto: "oi", por: "luigi" }, T(9), novoId)).toThrow(
      /3 caracteres/,
    );
    expect(() =>
      ensinar(lista, { agente: "verbo", tipo: "boa", texto: "frase boa", por: "Luigi C" }, T(9), novoId),
    ).toThrow(/avaliador/);
    const comOrigem = ensinar(
      lista,
      { agente: "verbo", tipo: "boa", texto: "frase da carta", origem: { tipo: "carta", letterId: "L1", toque: "t1" } },
      T(9),
      novoId,
    );
    expect(comOrigem.ensinamento).toMatchObject({
      por: "luigi",
      origem: { tipo: "carta", letterId: "L1", toque: "t1" },
    });
  });

  it("desativar tira do efeito e guarda quem e quando", () => {
    const lista = base();
    const id = lista[0]!.id;
    const nova = desativar(lista, id, "op@exemplo.com", T(10));
    expect(nova.find((x) => x.id === id)).toMatchObject({ ativo: false, desativadoPor: "op@exemplo.com" });
    expect(exemplosParaPrompt(nova, ["verbo"]).join(" ")).not.toContain("Espero que esteja bem");
    expect(() => desativar(lista, "nao-existe", "x", T(10))).toThrow(/não encontrado/);
  });
});

describe("efeito nos prompts", () => {
  it("exemplos só ativos, do agente, mais recentes primeiro e com limite", () => {
    const linhas = exemplosParaPrompt(base(), ["verbo"]);
    expect(linhas[0]).toMatch(/^Exemplos ensinados/);
    expect(linhas.slice(1)).toEqual([
      'Regra (Luigi): Nunca diga "numa tela só"',
      'Diga assim (Alicia): "Vi que vocês abriram o galpão"',
      'Nunca assim (Luigi): "Espero que esteja bem"',
    ]);
    expect(exemplosParaPrompt(base(), ["verbo"], 1)).toHaveLength(2);
    expect(exemplosParaPrompt(base(), ["mira"])[1]).toBe('Nunca assim (Alicia): "Pede reunião cedo demais"');
    expect(exemplosParaPrompt([], ["verbo"])).toEqual([]);
  });

  it("o prompt da API ganha a seção só quando há exemplo", () => {
    const dossie: Dossie = {
      contactId: "c1",
      primeiroNome: "Ana",
      cargo: "Gerente",
      empresa: "Aurora",
      fatos: [],
      colegas: [],
      hash: "h",
    };
    const oferta = { anchor: "sistema" as const, titulo: "Sistemas", descricao: "Sistema sob medida." };
    const sem = buildCartaPrompt(dossie, oferta, "guia");
    expect(buildCartaPrompt(dossie, oferta, "guia", { exemplos: [] })).toEqual(sem);
    const com = buildCartaPrompt(dossie, oferta, "guia", { exemplos: exemplosParaPrompt(base(), ["verbo"]) });
    expect(com.system).toContain("## Ensinado pelo Luigi e pela Alicia");
    expect(com.system).toContain('Diga assim (Alicia): "Vi que vocês abriram o galpão"');
  });
});

describe("regra no revisor", () => {
  it("vira aviso leve (lint) e nunca motivo de reprovação", () => {
    const regras = regrasParaRevisor(base());
    expect(regras).toEqual([{ trecho: "numa tela so", texto: "numa tela só", por: "luigi" }]);
    const toques = [{ id: "t1", assunto: "x", corpo: "Tudo numa tela só, sem planilha. Faz sentido?" }];
    expect(avisosDasRegras(toques, regras)).toEqual([
      't1 aviso ensinado (provisório): usa "numa tela só", que Luigi ensinou a evitar',
    ]);
    const letter: Letter = {
      id: "L1",
      lote: "l",
      contactId: "c1",
      estrategia: "S1",
      motivo: "m",
      fatosUsados: [],
      toques: toques as Letter["toques"],
      status: "draft",
      model: "sessao",
      dossieHash: "h",
      createdAt: "2026-12-10T12:00:00Z",
    };
    const dossie: Dossie = {
      contactId: "c1",
      primeiroNome: "Ana",
      cargo: "Gerente",
      empresa: "Aurora",
      fatos: [],
      colegas: [],
      hash: "h",
    };
    const antes = revisar(letter, dossie, []);
    const depois = revisar(letter, dossie, [], { regrasEnsinadas: regras });
    expect(depois.motivos).toEqual(antes.motivos);
    expect(depois.notas.lint.filter((l) => l.includes("aviso ensinado"))).toHaveLength(1);
    expect(regrasParaRevisor([{ ...base()[2]!, texto: "seja mais caloroso" }])).toEqual([]);
  });
});

describe("painel", () => {
  it("conta os ensinamentos novos desde a carta mais nova do último lote real", () => {
    const letters = [
      { lote: "a", createdAt: "2026-12-14T12:02:30Z", simulada: false },
      { lote: "calib", createdAt: "2026-12-14T12:30:00Z", simulada: true },
    ];
    expect(novosDesdeUltimoLote(base(), letters, "verbo")).toBe(1);
  });

  it("reflete as frases marcadas no Calibrador, por avaliador", () => {
    const l = {
      escolhasPar: {
        luigi: {
          resultado: "venceu" as const,
          contra: "x",
          lado: "A" as const,
          frases: [{ frase: "a", marca: "boa" as const }],
          em: "",
          por: "",
        },
        alicia: {
          resultado: "perdeu" as const,
          contra: "x",
          lado: "B" as const,
          frases: [{ frase: "b", marca: "ruim" as const }],
          em: "",
          por: "",
        },
      },
    };
    expect(marcasDoCalibrador([l])).toEqual({ boas: 1, ruins: 1, porAvaliador: { luigi: 1, alicia: 1 } });
  });
});

describe("MIRA x avaliadores", () => {
  const critica = (nota: number) => ({
    nota,
    rubrica: { gente: nota, especifico: nota, fato: nota, pedido: nota, apagaria: nota },
    textoHash: "x",
    por: "critico",
    em: "2026-12-01T12:00:00Z",
  });
  const av = (veredito: "enviaria" | "nao_enviaria") => ({ veredito, motivos: [], em: "", por: "" });

  it("concordância por avaliador e as maiores discordâncias", () => {
    const letters = [
      { id: "a", lote: "c1", critica: critica(8.5), avaliacoes: { luigi: av("nao_enviaria") } },
      { id: "b", lote: "c1", critica: critica(6), avaliacao: av("nao_enviaria") },
      { id: "c", lote: "c1", critica: critica(9), avaliacoes: { luigi: av("enviaria"), alicia: av("enviaria") } },
      {
        id: "d",
        lote: "c2",
        critica: critica(5),
        escolhasPar: { alicia: { resultado: "venceu" as const, contra: "x", lado: "A" as const, em: "", por: "" } },
      },
      { id: "e", lote: "c1", avaliacao: av("enviaria") },
    ] as unknown as Letter[];
    const c = concordanciaDaMira(letters, 7);
    expect(c.n).toBe(5);
    expect(c.concordam).toBe(3);
    expect(c.taxa).toBeCloseTo(0.6);
    expect(c.porAvaliador).toEqual({ luigi: { n: 3, concordam: 2 }, alicia: { n: 2, concordam: 1 } });
    expect(c.maiores.map((m) => [m.letterId, m.avaliador, m.avaliacao])).toEqual([
      ["a", "luigi", "rejeitou"],
      ["d", "alicia", "aprovou"],
    ]);
  });

  it("sem interseção: n = 0 e o lote de calibragem mais avaliado e sem nota é o sugerido", () => {
    const letters = [
      { id: "x", lote: "calibragem-03", avaliacoes: { alicia: av("enviaria") } },
      { id: "y", lote: "calibragem-03", avaliacoes: { alicia: av("enviaria") } },
      { id: "z", lote: "calibragem-02", avaliacao: av("enviaria") },
    ] as unknown as Letter[];
    expect(concordanciaDaMira(letters, 7)).toMatchObject({ n: 0, maiores: [] });
    expect(loteParaCriticar(letters)).toBe("calibragem-03");
  });
});

describe("aprender", () => {
  it("seção 'Ensinado pelo console' separada por avaliador, só ativos", () => {
    const texto = secaoEnsinadoPeloConsole(base());
    expect(texto).toContain("Ensinado pelo console");
    expect(texto).toContain("  Luigi (2):");
    expect(texto).toContain("  Alicia (2):");
    expect(texto).toContain('[regra, NIX] Nunca diga "numa tela só"');
    expect(secaoEnsinadoPeloConsole(base(), "alicia")).not.toContain("Luigi");
    expect(secaoEnsinadoPeloConsole([])).toBe("");
  });
});
