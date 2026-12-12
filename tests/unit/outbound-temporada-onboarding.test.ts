// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ALVOS_DO_TOUR,
  ATALHOS_DO_CALIBRADOR,
  avancarOnboarding,
  feitosNoTreino,
  lerEstado,
  lerOnboarding,
  noTreino,
  onboardingSchema,
  paradasDoTour,
  passoAtual,
  passosDoOnboarding,
  posicaoNoOnboarding,
  pularOnboarding,
  revisaveis,
  seletorDoAlvo,
  TEMA_NEUTRO,
  temaSchema,
  TOUR_NEUTRO,
  TREINO_VAZIO,
  voltarOnboarding,
  type EstadoDoOnboarding,
  type OnboardingDoTema,
} from "../../src/lib/outbound/temporada";

/** Onboarding das temporadas (docs/TEMPORADAS.md). Tema FICTÍCIO; nada pessoal. */

const RETORNO = {
  assunto: "assunto ok",
  nenhum: "nenhum ok",
  ideia: "ideia ok",
  enviaria: "enviaria ok",
  nao_enviaria: "nao ok",
  motivo: "motivo ok",
  comentario: "comentario ok",
  reescreveu: "reescreveu ok",
};

const ONBOARDING: OnboardingDoTema = onboardingSchema.parse({
  boasVindas: {
    eyebrow: "Rodada",
    titulo: "Oi, {nome}.",
    fala: "São {total} cartas.",
    fatos: [{ destaque: "{total} cartas", texto: "uma por vez" }],
    botao: "Seguir",
  },
  antesDepois: {
    eyebrow: "O que mudou",
    titulo: "Mudou",
    intro: "Veja.",
    rotuloAntes: "Antes",
    rotuloDepois: "Depois",
    pares: [
      { antes: "a", depois: "b" },
      { antes: "c", depois: "d" },
    ],
    fecho: "Fim.",
    botao: "Seguir",
  },
  tour: { paradas: { carta: { titulo: "Leia", texto: "A carta." }, veredito: { titulo: "Decida", texto: "Aqui." } } },
  treino: {
    convite: { titulo: "Treinar?", texto: "Nada grava.", aceitar: "Sim", recusar: "Não" },
    aviso: "Treino",
    carta: {
      para: "Fulana, Empresa Teste",
      assunto: "um assunto",
      corpo: "Um corpo de teste.",
      gatilho: "Um gatilho.",
      assuntos: ["a", "b", "c"],
      ideias: ["x", "y"],
    },
    retorno: RETORNO,
    fim: "Pronto.",
    botao: "Ir",
  },
});

const COMPLETA = passosDoOnboarding(ONBOARDING, { temporada: true, aberturaVista: false });

describe("sequência do onboarding", () => {
  it("monta a ordem: boas-vindas, você falou, abertura, tour, treino, atalhos", () => {
    expect(COMPLETA).toEqual(["boas-vindas", "antes-depois", "abertura", "tour", "treino", "atalhos"]);
  });

  it("sem tema de onboarding: só a abertura, o tour e os atalhos (versão neutra)", () => {
    expect(passosDoOnboarding(undefined, { temporada: true, aberturaVista: false })).toEqual([
      "abertura",
      "tour",
      "atalhos",
    ]);
    expect(passosDoOnboarding(undefined, { temporada: true, aberturaVista: true })).toEqual(["tour", "atalhos"]);
  });

  it("fora da temporada (o Luigi) não há passo automático", () => {
    expect(passosDoOnboarding(ONBOARDING, { temporada: false, aberturaVista: true })).toEqual([]);
    expect(passoAtual(undefined, [])).toBe("fim");
  });

  it("começa do primeiro passo e avança um por vez até o fim", () => {
    let o: EstadoDoOnboarding | undefined;
    const vistos = [passoAtual(o, COMPLETA)];
    for (let i = 0; i < 10 && passoAtual(o, COMPLETA) !== "fim"; i += 1) {
      o = avancarOnboarding(o, COMPLETA);
      vistos.push(passoAtual(o, COMPLETA));
    }
    expect(vistos).toEqual(["boas-vindas", "antes-depois", "abertura", "tour", "treino", "atalhos", "fim"]);
    expect(o).toMatchObject({ concluido: true, pulado: false });
  });

  it("depois da abertura vista, a lista muda e o passo salvo segue valendo", () => {
    const naAbertura: EstadoDoOnboarding = { passo: "abertura", concluido: false, pulado: false, treinou: false };
    const semAbertura = passosDoOnboarding(ONBOARDING, { temporada: true, aberturaVista: true });
    // Recarregou logo depois de abrir, antes de gravar o avanço: segue para o tour.
    expect(passoAtual(naAbertura, semAbertura)).toBe("tour");
    expect(avancarOnboarding(naAbertura, COMPLETA).passo).toBe("tour");
  });

  it("volta de onde parou (persistência) e lê o salvo com defesa", () => {
    const salvo = { passo: "treino", concluido: false, pulado: false, treinou: false };
    expect(passoAtual(lerOnboarding(salvo), COMPLETA)).toBe("treino");
    expect(lerOnboarding({ passo: "inventado" })).toBeUndefined();
    expect(lerOnboarding("x")).toBeUndefined();
    expect(lerOnboarding({ passo: "fim", concluido: true, extra: 1 })).toEqual({
      passo: "fim",
      concluido: true,
      pulado: false,
      treinou: false,
    });
    // O estado da temporada carrega o onboarding (e só quando é válido).
    expect(lerEstado({ onboarding: salvo }).onboarding?.passo).toBe("treino");
    expect(lerEstado({ onboarding: { passo: 3 } }).onboarding).toBeUndefined();
    expect(lerEstado({}).onboarding).toBeUndefined();
  });

  it("pular antes da abertura leva à abertura (a casa) e depois termina", () => {
    const pulou = pularOnboarding(undefined, COMPLETA);
    expect(pulou).toMatchObject({ passo: "abertura", pulado: true, concluido: false });
    expect(passoAtual(pulou, COMPLETA)).toBe("abertura");
    const depois = avancarOnboarding(pulou, COMPLETA);
    expect(depois).toMatchObject({ passo: "fim", concluido: true, pulado: true });
    // Se ela recarregar depois da abertura vista, não volta nada.
    const semAbertura = passosDoOnboarding(ONBOARDING, { temporada: true, aberturaVista: true });
    expect(passoAtual(pulou, semAbertura)).toBe("fim");
  });

  it("pular depois da abertura termina na hora", () => {
    const noTour: EstadoDoOnboarding = { passo: "tour", concluido: false, pulado: false, treinou: false };
    expect(pularOnboarding(noTour, COMPLETA)).toMatchObject({ passo: "fim", concluido: true, pulado: true });
  });

  it("concluído não volta, e voltar um passo funciona", () => {
    expect(passoAtual({ passo: "tour", concluido: true, pulado: false, treinou: false }, COMPLETA)).toBe("fim");
    const voce: EstadoDoOnboarding = { passo: "antes-depois", concluido: false, pulado: false, treinou: false };
    expect(voltarOnboarding(voce, COMPLETA).passo).toBe("boas-vindas");
    expect(voltarOnboarding(undefined, COMPLETA).passo).toBe("boas-vindas");
  });

  it("guarda se treinou", () => {
    const noTreino: EstadoDoOnboarding = { passo: "treino", concluido: false, pulado: false, treinou: false };
    expect(avancarOnboarding(noTreino, COMPLETA, { treinou: true })).toMatchObject({ passo: "atalhos", treinou: true });
  });

  it("diz a posição para os pontinhos do topo", () => {
    expect(posicaoNoOnboarding("tour", COMPLETA)).toEqual({ n: 4, de: 6 });
    expect(posicaoNoOnboarding("fim", COMPLETA)).toBeNull();
  });

  it("o Como usar oferece só o que existe (sem a abertura; tour só com carta na tela)", () => {
    expect(revisaveis(ONBOARDING, { temCarta: true })).toEqual([
      "boas-vindas",
      "antes-depois",
      "tour",
      "treino",
      "atalhos",
    ]);
    expect(revisaveis(undefined, { temCarta: false })).toEqual(["atalhos"]);
  });
});

describe("alvos do tour", () => {
  it("cada alvo tem seletor estável por data-attr", () => {
    for (const a of ALVOS_DO_TOUR) expect(seletorDoAlvo(a)).toBe(`[data-tour="${a}"]`);
  });

  it("usa as falas do tema na ordem canônica, só para alvos que existem", () => {
    const todos = paradasDoTour(ONBOARDING, () => true);
    expect(todos.map((p) => p.alvo)).toEqual(["carta", "veredito"]);
    expect(paradasDoTour(ONBOARDING, (a) => a !== "veredito").map((p) => p.alvo)).toEqual(["carta"]);
  });

  it("sem tema, vale o tour neutro e curto; sem cantinho fora da temporada", () => {
    const neutro = paradasDoTour(undefined, (a) => a !== "cantinho");
    expect(neutro.length).toBeGreaterThanOrEqual(5);
    expect(neutro.length).toBeLessThanOrEqual(7);
    expect(neutro.map((p) => p.alvo)).not.toContain("cantinho");
    expect(neutro[0]).toEqual({ alvo: "carta", ...TOUR_NEUTRO.carta });
  });

  it("todo alvo tem marcação na tela do Calibrador", () => {
    const raiz = path.join(process.cwd(), "src/app/interno/outbound/calibrar");
    const fontes = ["calibrador.tsx", "escolhas-carta.tsx", "temporada/motor-cliente.tsx", "temporada/onboarding.tsx"]
      .map((f) => readFileSync(path.join(raiz, f), "utf8"))
      .join("\n");
    for (const a of ALVOS_DO_TOUR) expect(fontes, a).toContain(`data-tour="${a}"`);
  });

  it("os atalhos do cartão batem com as teclas que o Calibrador ouve", () => {
    const teclas = ATALHOS_DO_CALIBRADOR.flatMap((a) => a.teclas);
    expect(teclas).toEqual(expect.arrayContaining(["J", "K", "C", "E", "I", "Enter", "U"]));
  });
});

describe("carta de treino", () => {
  it("cada ação dá um retorno curto e muda só o estado da tela", () => {
    let e = TREINO_VAZIO;
    let r = noTreino(e, { tipo: "assunto", valor: 1 }, RETORNO);
    expect(r.retorno).toBe("assunto ok");
    e = r.estado;
    r = noTreino(e, { tipo: "motivo", id: "parece-eu" }, RETORNO);
    expect(r).toEqual({ estado: e, retorno: "" }); // motivo só depois do veredito
    r = noTreino(e, { tipo: "veredito", valor: "enviaria" }, RETORNO);
    expect(r.retorno).toBe("enviaria ok");
    e = r.estado;
    e = noTreino(e, { tipo: "motivo", id: "parece-eu" }, RETORNO).estado;
    expect(e.motivos).toEqual(["parece-eu"]);
    // Trocar o veredito limpa os motivos do outro lado.
    e = noTreino(e, { tipo: "veredito", valor: "nao_enviaria" }, RETORNO).estado;
    expect(e.motivos).toEqual([]);
    e = noTreino(e, { tipo: "reescreveu", corpo: "Minha versão." }, RETORNO).estado;
    expect(feitosNoTreino(e)).toEqual({ assunto: true, ideia: false, veredito: true, porque: false, reescreveu: true });
    // Tocar de novo no assunto desfaz.
    expect(noTreino(e, { tipo: "assunto", valor: 1 }, RETORNO).estado.assunto).toBeUndefined();
    // O vazio de partida não é mutado.
    expect(TREINO_VAZIO).toEqual({ motivos: [], comentario: "" });
  });

  it("a carta de treino NÃO grava nada nem conta ração (o componente não chama gravação nem a temporada)", () => {
    const fonte = readFileSync(
      path.join(process.cwd(), "src/app/interno/outbound/calibrar/temporada/onboarding.tsx"),
      "utf8",
    );
    expect(fonte).not.toMatch(/from "\.\.\/actions"/);
    expect(fonte).not.toMatch(/Action\(/);
    expect(fonte).not.toMatch(/\.reagir\(/);
    const treino = fonte.slice(fonte.indexOf("function CartaDeTreino"), fonte.indexOf("function CartaoDeAtalhos"));
    expect(treino).not.toMatch(/mudar|memoriaLocal|fetch\(/);
  });
});

describe("tema", () => {
  it("o onboarding é opcional no tema e o neutro não tem nada pessoal", () => {
    expect(TEMA_NEUTRO.onboarding).toBeUndefined();
    expect(temaSchema.parse({ ...TEMA_NEUTRO, onboarding: ONBOARDING }).onboarding?.antesDepois?.pares).toHaveLength(2);
  });

  it("recusa tema com pares de menos ou treino sem três assuntos", () => {
    const ruim = { ...ONBOARDING, antesDepois: { ...ONBOARDING.antesDepois, pares: [{ antes: "a", depois: "b" }] } };
    expect(onboardingSchema.safeParse(ruim).success).toBe(false);
    const treino = ONBOARDING.treino!;
    const semAssuntos = { treino: { ...treino, carta: { ...treino.carta, assuntos: ["a"] } } };
    expect(onboardingSchema.safeParse(semAssuntos).success).toBe(false);
  });
});
