import { describe, expect, it } from "vitest";
import {
  anunciarReuniao,
  avancar,
  CADEIRAS,
  estadoInicial,
  FEED_MAX,
  trabalhando,
  type EstadoDoDiretor,
} from "../../src/lib/outbound/demo-diretor";
import { POSICOES_DA_SALA, POSICOES_DO_DEMO } from "../../src/lib/outbound/team";

const PASSO = 200;

function rodar(ms: number, semente?: number, aCada?: (e: EstadoDoDiretor) => void): EstadoDoDiretor {
  let e = estadoInicial(semente);
  for (let k = 0; k < ms / PASSO; k += 1) {
    e = avancar(e, PASSO);
    aCada?.(e);
  }
  return e;
}

describe("diretor do demo (encenação do Aquário)", () => {
  it("abre com os seis trabalhando e ninguém fica parado por muito tempo", () => {
    expect(trabalhando(estadoInicial())).toBe(6);
    const parado = new Map(CADEIRAS.map((s) => [s, 0]));
    let soma = 0;
    let n = 0;
    rodar(180_000, 46, (e) => {
      soma += trabalhando(e);
      n += 1;
      for (const s of CADEIRAS) {
        const ms = e.tarefas[s] ? 0 : (parado.get(s) ?? 0) + PASSO;
        parado.set(s, ms);
        expect(ms).toBeLessThanOrEqual(1000);
      }
    });
    expect(soma / n).toBeGreaterThan(5);
  });

  it("a linha entrega e-mails o tempo todo, e sozinho o diretor NÃO marca reunião nem comemora", () => {
    const minuto = rodar(60_000).contagem;
    expect(minuto.enviados).toBeGreaterThanOrEqual(8);
    expect(minuto.enviados).toBeLessThanOrEqual(30);
    expect(minuto.respostas).toBeLessThan(minuto.enviados);
    // Dez minutos sem nada vindo do store do demo: nenhuma reunião, nenhuma festa.
    let festas = 0;
    const dez = rodar(10 * 60_000, 46, (e) => {
      if (e.festa) festas += 1;
    });
    expect(dez.contagem.reunioes).toBe(0);
    expect(festas).toBe(0);
  });

  it("reunião que o simulador marcou no store vira cena: a festa traz a empresa e a hora do Pipeline", () => {
    let e = estadoInicial();
    for (let k = 0; k < 20; k += 1) e = avancar(e, PASSO);
    e = anunciarReuniao(e, { empresa: "Empresa do Pipeline Demo", quando: "quinta-feira, 14:00" });
    let festa: EstadoDoDiretor["festa"] = null;
    for (let k = 0; k < 150 && !festa; k += 1) {
      e = avancar(e, PASSO);
      festa = e.festa;
    }
    expect(festa).toMatchObject({ empresa: "Empresa do Pipeline Demo", quando: "quinta-feira, 14:00" });
    expect(e.contagem.reunioes).toBe(1);
    expect(e.reunioesDoStore).toEqual([]);
    // aba que ficou fechada não despeja uma fila de festas
    let cheio = estadoInicial();
    for (let k = 0; k < 9; k += 1) cheio = anunciarReuniao(cheio, { empresa: `Empresa ${k} Demo`, quando: "sexta" });
    expect(cheio.reunioesDoStore.length).toBeLessThanOrEqual(2);
  });

  it("não acumula: filas, viagens, falas e feed ficam pequenos em 20 minutos", () => {
    for (const semente of [1, 46, 999]) {
      rodar(20 * 60_000, semente, (e) => {
        for (const s of CADEIRAS) expect(e.filas[s].length).toBeLessThanOrEqual(8);
        expect(e.viagens.length).toBeLessThanOrEqual(10);
        expect(e.feed.length).toBeLessThanOrEqual(FEED_MAX);
      });
    }
    // Três simulações de 20 minutos: sob carga passava de 5 s.
  }, 30_000);

  it("é puro: não altera o estado recebido e repete com a mesma semente", () => {
    const a = rodar(9_000);
    const copia = JSON.parse(JSON.stringify(a)) as EstadoDoDiretor;
    avancar(a, PASSO);
    expect(a).toEqual(copia);
    expect(rodar(30_000, 7)).toEqual(rodar(30_000, 7));
  });

  it("textos curtos, sem travessão, e-mail ou link", () => {
    const textos = new Set<string>();
    const verbos = new Set<string>();
    rodar(10 * 60_000, 46, (e) => {
      for (const f of Object.values(e.falas)) textos.add(f.texto);
      for (const s of CADEIRAS) if (e.tarefas[s]) verbos.add(e.tarefas[s]!.verbo);
      for (const l of e.feed) textos.add(l.texto);
    });
    for (const t of textos) {
      expect(t.length).toBeLessThanOrEqual(46);
      expect(t).not.toMatch(/[—–@]|https?:/);
    }
    // O crachá tem largura fixa: verbo longo estoura.
    for (const v of verbos) expect(v.length).toBeLessThanOrEqual(17);
  });

  it("aba que dormiu volta de onde parou, sem despejar eventos", () => {
    const a = rodar(10_000);
    const b = avancar(a, 10 * 60_000);
    expect(b.t - a.t).toBeLessThanOrEqual(1000);
  });
});

describe("grades do palco (ninguém encosta em ninguém)", () => {
  // Corpo + crachá de cada agente, em px, no palco mais estreito em que a grade aparece.
  const casos = [
    { nome: "sala", grade: POSICOES_DA_SALA, largura: 300, altura: 300, caixa: { w: 80, h: 78 } },
    { nome: "demo", grade: POSICOES_DO_DEMO, largura: 352, altura: 620, caixa: { w: 96, h: 108 } },
  ];
  for (const { nome, grade, largura, altura, caixa } of casos) {
    it(`${nome}: as caixas não se cruzam`, () => {
      for (const a of CADEIRAS) {
        for (const b of CADEIRAS) {
          if (a === b) continue;
          const dx = (Math.abs(grade[a].x - grade[b].x) / 100) * largura;
          const dy = (Math.abs(grade[a].y - grade[b].y) / 100) * altura;
          expect(dx >= caixa.w || dy >= caixa.h, `${a} x ${b}`).toBe(true);
        }
      }
    });
  }
});
