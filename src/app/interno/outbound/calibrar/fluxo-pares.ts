import type { EscolhaDeParEntrada, LadoDoPar, OperacaoDePar, VencedoraDoPar } from "@/lib/outbound/calibragem-pares";
import type { LetterFraseMarcada, LetterMarcaFrase } from "@/lib/outbound/types";

/**
 * O fluxo do modo por pares como função PURA (mesmo desenho de `fluxo.ts`):
 * estado mais ação dá o estado novo e o que gravar. O componente só desenha.
 */

export interface RascunhoDePar {
  vencedora: VencedoraDoPar | null;
  /** Frase marcada por lado: frase -> marca. */
  frases: Record<LadoDoPar, Record<string, LetterMarcaFrase>>;
  comentario: string;
}

export const RASCUNHO_DE_PAR_VAZIO: RascunhoDePar = { vencedora: null, frases: { A: {}, B: {} }, comentario: "" };

export interface ParNoFluxo {
  chave: string;
  /** Id da carta em A e em B (já sorteados para o avaliador). */
  a: string;
  b: string;
  escolha?: EscolhaDeParEntrada;
}

export interface FluxoDePares {
  pares: ParNoFluxo[];
  /** Posição do par na tela. */
  atual: number;
  /** A escolha de cada par como o navegador a conhece (otimista). */
  salvas: Record<string, EscolhaDeParEntrada | undefined>;
  rascunho: RascunhoDePar;
  resumo: boolean;
}

export type AcaoDePar =
  | { tipo: "escolher"; vencedora: VencedoraDoPar }
  /** Toque numa frase: neutra, ruim, boa e de volta a neutra. */
  | { tipo: "marcar"; lado: LadoDoPar; frase: string }
  | { tipo: "comentario"; texto: string }
  | { tipo: "guardar" }
  | { tipo: "proximo" }
  | { tipo: "anterior" }
  | { tipo: "rever"; chave: string }
  | { tipo: "limpar" }
  | { tipo: "resumo"; aberto: boolean };

export interface PassoDePar {
  fluxo: FluxoDePares;
  gravar: OperacaoDePar[];
}

export function entradaDoRascunhoDePar(r: RascunhoDePar): EscolhaDeParEntrada | null {
  if (!r.vencedora) return null;
  const frases: Partial<Record<LadoDoPar, LetterFraseMarcada[]>> = {};
  for (const lado of ["A", "B"] as const) {
    const lista = Object.entries(r.frases[lado]).map(([frase, marca]) => ({ frase, marca }));
    if (lista.length > 0) frases[lado] = lista;
  }
  const comentario = r.comentario.trim();
  return {
    vencedora: r.vencedora,
    ...(Object.keys(frases).length > 0 ? { frases } : {}),
    ...(comentario ? { comentario } : {}),
  };
}

function rascunhoDa(escolha: EscolhaDeParEntrada | undefined): RascunhoDePar {
  if (!escolha) return RASCUNHO_DE_PAR_VAZIO;
  const frases: RascunhoDePar["frases"] = { A: {}, B: {} };
  for (const lado of ["A", "B"] as const) {
    for (const f of escolha.frases?.[lado] ?? []) frases[lado][f.frase] = f.marca;
  }
  return { vencedora: escolha.vencedora, frases, comentario: escolha.comentario ?? "" };
}

export function fluxoDeParesInicial(pares: ParNoFluxo[], abrirNoResumo = false): FluxoDePares {
  const salvas: FluxoDePares["salvas"] = {};
  for (const p of pares) if (p.escolha) salvas[p.chave] = p.escolha;
  const primeiro = pares.findIndex((p) => !p.escolha);
  return {
    pares,
    atual: primeiro >= 0 ? primeiro : 0,
    salvas,
    rascunho: primeiro >= 0 ? RASCUNHO_DE_PAR_VAZIO : rascunhoDa(pares[0]?.escolha),
    resumo: abrirNoResumo || primeiro < 0,
  };
}

const PROXIMA_MARCA: Record<"" | LetterMarcaFrase, LetterMarcaFrase | undefined> = {
  "": "ruim",
  ruim: "boa",
  boa: undefined,
};

export function passoDePar(fluxo: FluxoDePares, acao: AcaoDePar): PassoDePar {
  const par = fluxo.pares[fluxo.atual];
  const nada: PassoDePar = { fluxo, gravar: [] };
  /** Rascunho novo; grava quando já existe uma escolha (sem escolha ainda não há o que gravar). */
  const comRascunho = (rascunho: RascunhoDePar): PassoDePar => {
    const entrada = entradaDoRascunhoDePar(rascunho);
    if (!par || !entrada) return { fluxo: { ...fluxo, rascunho }, gravar: [] };
    return {
      fluxo: { ...fluxo, rascunho, salvas: { ...fluxo.salvas, [par.chave]: entrada } },
      gravar: [{ a: par.a, b: par.b, escolha: entrada }],
    };
  };

  switch (acao.tipo) {
    case "escolher": {
      if (!par || fluxo.resumo) return nada;
      const vencedora = fluxo.rascunho.vencedora === acao.vencedora ? null : acao.vencedora;
      if (vencedora === null) {
        const r = fluxo.rascunho;
        const escreveu =
          r.comentario.trim() !== "" || Object.keys(r.frases.A).length > 0 || Object.keys(r.frases.B).length > 0;
        // Tocar de novo na mesma escolha desfaz SÓ a vencedora. Com frases marcadas ou comentário, o que
        // já está no banco fica como está (antes ia `null` e apagava as frases e o comentário do store);
        // a tela volta a pedir a escolha, e escolher de novo regrava tudo.
        if (escreveu) return { fluxo: { ...fluxo, rascunho: { ...r, vencedora: null } }, gravar: [] };
        // Sem nada escrito: o par volta a ficar sem escolha no banco.
        const { [par.chave]: _fora, ...salvas } = fluxo.salvas;
        return {
          fluxo: { ...fluxo, salvas, rascunho: { ...r, vencedora: null } },
          gravar: fluxo.salvas[par.chave] ? [{ a: par.a, b: par.b, escolha: null }] : [],
        };
      }
      return comRascunho({ ...fluxo.rascunho, vencedora });
    }
    case "marcar": {
      if (!par || fluxo.resumo) return nada;
      const doLado = { ...fluxo.rascunho.frases[acao.lado] };
      const proxima = PROXIMA_MARCA[doLado[acao.frase] ?? ""];
      if (proxima) doLado[acao.frase] = proxima;
      else delete doLado[acao.frase];
      return comRascunho({ ...fluxo.rascunho, frases: { ...fluxo.rascunho.frases, [acao.lado]: doLado } });
    }
    case "comentario":
      return { fluxo: { ...fluxo, rascunho: { ...fluxo.rascunho, comentario: acao.texto } }, gravar: [] };
    case "guardar":
      return par ? comRascunho(fluxo.rascunho) : nada;
    case "limpar": {
      if (!par) return nada;
      const { [par.chave]: _fora, ...salvas } = fluxo.salvas;
      return {
        fluxo: { ...fluxo, salvas, rascunho: RASCUNHO_DE_PAR_VAZIO },
        gravar: fluxo.salvas[par.chave] ? [{ a: par.a, b: par.b, escolha: null }] : [],
      };
    }
    case "proximo": {
      const entrada = entradaDoRascunhoDePar(fluxo.rascunho);
      if (!par || !entrada) return nada;
      const salvas = { ...fluxo.salvas, [par.chave]: entrada };
      // O próximo sem escolha depois deste; dando a volta, o primeiro que faltou. Sem nenhum, resumo.
      const n = fluxo.pares.length;
      let proximo = -1;
      for (let i = 1; i <= n; i += 1) {
        const candidato = fluxo.pares[(fluxo.atual + i) % n];
        if (candidato && !salvas[candidato.chave]) {
          proximo = (fluxo.atual + i) % n;
          break;
        }
      }
      return {
        fluxo: {
          ...fluxo,
          salvas,
          atual: proximo >= 0 ? proximo : fluxo.atual,
          rascunho: proximo >= 0 ? RASCUNHO_DE_PAR_VAZIO : rascunhoDa(entrada),
          resumo: proximo < 0,
        },
        gravar: [{ a: par.a, b: par.b, escolha: entrada }],
      };
    }
    case "anterior": {
      if (fluxo.atual === 0 || fluxo.resumo) return nada;
      const atual = fluxo.atual - 1;
      const anterior = fluxo.pares[atual];
      return {
        fluxo: { ...fluxo, atual, rascunho: rascunhoDa(anterior ? fluxo.salvas[anterior.chave] : undefined) },
        gravar: [],
      };
    }
    case "rever": {
      const i = fluxo.pares.findIndex((p) => p.chave === acao.chave);
      if (i < 0) return nada;
      return {
        fluxo: { ...fluxo, atual: i, rascunho: rascunhoDa(fluxo.salvas[acao.chave]), resumo: false },
        gravar: [],
      };
    }
    case "resumo": {
      if (!acao.aberto) {
        const faltando = fluxo.pares.findIndex((p) => !fluxo.salvas[p.chave]);
        const atual = faltando >= 0 ? faltando : fluxo.atual;
        const alvo = fluxo.pares[atual];
        return {
          fluxo: {
            ...fluxo,
            resumo: false,
            atual,
            rascunho: rascunhoDa(alvo ? fluxo.salvas[alvo.chave] : undefined),
          },
          gravar: [],
        };
      }
      return { fluxo: { ...fluxo, resumo: true }, gravar: [] };
    }
  }
}
