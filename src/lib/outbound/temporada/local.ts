import fs from "node:fs/promises";
import path from "node:path";
import { AVALIADOR_RE } from "../types";
import { artesNeutras } from "./arte-neutra";
import { alvosDoTema, interacoesAlcancaveis, temJogo } from "./jogo";
import { marcadoresDesconhecidos } from "./jornal";
import { medidasDoModelo } from "./modelos";
import { enfeitesPosicionados } from "./palco";
import { sanearSvg } from "./svg";
import { TEMA_NEUTRO, temaSchema, type Tema, type TemaCarregado } from "./tema";

/**
 * Lê o tema LOCAL de um avaliador (só no servidor): `.outbound/temporadas/
 * <avaliador>/tema.json` e `arte/*.svg`. A pasta `.outbound/` é ignorada pelo
 * git: conteúdo pessoal nunca vai para o repositório nem para o build.
 *
 * Sem pasta, com JSON inválido ou arte recusada, nada quebra: vale o tema
 * neutro (ou a arte neutra do mesmo nome). `validarTemaLocal` diz o porquê.
 */

export const PASTA_DOS_TEMAS = path.join(".outbound", "temporadas");
const ARTE_MAX = 40;

export interface ValidacaoDoTema {
  ok: boolean;
  /** Onde procurou. */
  pasta: string;
  existe: boolean;
  erros: string[];
  avisos: string[];
  carregado: TemaCarregado;
}

function neutro(): TemaCarregado {
  return { tema: TEMA_NEUTRO, artes: artesNeutras(), origem: "neutro" };
}

/** Todos os nomes de arte que o tema usa (para avisar das que faltam). */
export function artesUsadas(tema: Tema): string[] {
  const nomes = new Set<string>();
  const reacoes = [
    ...Object.values(tema.eventos),
    ...tema.marcos.map((m) => m.reacao),
    ...(tema.pausa?.reacao ? [tema.pausa.reacao] : []),
  ];
  for (const r of reacoes) {
    if (!r) continue;
    if (r.arte) nomes.add(r.arte);
    if (r.objeto) nomes.add(r.objeto);
  }
  for (const m of tema.marcos) if (m.acessorio) nomes.add(m.acessorio);
  for (const f of tema.figurinhas) nomes.add(f.arte);
  if (tema.pausa?.arte) nomes.add(tema.pausa.arte);
  if (tema.selo?.arte) nomes.add(tema.selo.arte);
  if (tema.charadas?.arte) nomes.add(tema.charadas.arte);
  for (const c of tema.roteiro?.cenas ?? []) if (c.arte) nomes.add(c.arte);
  for (const c of tema.mundo?.construcoes ?? []) nomes.add(c.arte);
  for (const m of tema.mundo?.moradores ?? []) {
    nomes.add(m.arte);
    if (m.arteFeliz) nomes.add(m.arteFeliz);
  }
  if (tema.abertura.seletor) nomes.add(tema.abertura.seletor.arte);
  for (const i of tema.closet?.itens ?? []) if (i.arte) nomes.add(i.arte);
  for (const b of tema.bichinhos?.artes ?? []) {
    nomes.add(b.arte);
    if (b.feliz) nomes.add(b.feliz);
  }
  return [...nomes].sort();
}

/**
 * O que o tema 3D tem de estranho sem ser erro: modelo que ninguém usa, quem
 * vai aparecer como totem, modelo fora do chão, cenas que disputam a mesma
 * ação. (Referência quebrada é erro do esquema, com o caminho.)
 */
export function avisosDo3d(tema: Tema): string[] {
  const avisos: string[] = [];
  const modelos = tema.modelos ?? {};
  const ids = Object.keys(modelos);
  const cenas = tema.cinema?.cenas ?? [];
  if (ids.length === 0 && cenas.length === 0) return avisos;
  const usados = new Set<string>();
  for (const c of tema.mundo?.construcoes ?? []) if (c.modelo) usados.add(c.modelo);
  for (const m of tema.mundo?.moradores ?? []) if (m.modelo) usados.add(m.modelo);
  for (const d of tema.mundo?.decoracao ?? []) usados.add(d.modelo);
  for (const x of tema.mundo?.personagens ?? []) usados.add(x.modelo);
  for (const x of tema.mundo?.aderecos ?? []) usados.add(x.modelo);
  for (const x of tema.caso?.pistas ?? []) if (x.modelo) usados.add(x.modelo);
  for (const x of tema.caso?.suspeitos ?? []) if (x.modelo) usados.add(x.modelo);
  if (tema.caso?.vitima?.modelo) usados.add(tema.caso.vitima.modelo);
  for (const cena of cenas) for (const e of cena.elenco) usados.add(e.modelo);
  // Elenco com o id de alguém da vila: no palco os dois disputam o mesmo nome e um some.
  const daVila = new Set([
    ...(tema.mundo?.construcoes ?? []).map((x) => x.id),
    ...(tema.mundo?.moradores ?? []).map((x) => x.id),
    ...(tema.mundo?.personagens ?? []).map((x) => x.id),
    ...(tema.mundo?.aderecos ?? []).map((x) => x.id),
  ]);
  for (const cena of cenas) {
    if (cena.cenario === "vazio") continue;
    const repetidos = cena.elenco.filter((e) => daVila.has(e.id)).map((e) => e.id);
    if (repetidos.length > 0) {
      avisos.push(
        `cutscene "${cena.id}": o elenco usa id que também é de alguém da vila (${repetidos.join(", ")}): na cena, um toma o lugar do outro. Dê outro id ao elenco`,
      );
    }
  }
  const soltos = ids.filter((id) => !usados.has(id));
  if (soltos.length > 0) {
    avisos.push(
      `${soltos.length === 1 ? "modelo definido e não usado" : "modelos definidos e não usados"}: ${soltos.join(", ")}`,
    );
  }
  if (ids.length > 0) {
    const semModelo = (tema.mundo?.construcoes ?? []).filter((c) => !c.modelo).map((c) => c.id);
    if (semModelo.length > 0) {
      avisos.push(
        `${semModelo.length === 1 ? "construção sem modelo (aparece" : "construções sem modelo (aparecem"} no 3D como totem com a arte 2D): ${semModelo.join(", ")}`,
      );
    }
    const moradores = (tema.mundo?.moradores ?? []).filter((m) => !m.modelo).map((m) => m.id);
    if (moradores.length > 0) {
      avisos.push(
        `${moradores.length === 1 ? "morador sem modelo (aparece" : "moradores sem modelo (aparecem"} no 3D como a arte 2D num plano): ${moradores.join(", ")}`,
      );
    }
  }
  // Elenco que começa escondido e nunca entra: a cena passa e ele não aparece.
  for (const cena of cenas) {
    const entram = new Set(cena.acoes.filter((a) => a.tipo === "surgir" || a.tipo === "cair").map((a) => a.quem));
    const presos = cena.elenco.filter((e) => e.visivel === false && !entram.has(e.id)).map((e) => e.id);
    if (presos.length > 0) {
      avisos.push(
        `cutscene "${cena.id}": elenco que começa invisível e não tem ação de entrada ("surgir" ou "cair"): ${presos.join(", ")}. Ele nunca aparece`,
      );
    }
  }
  for (const [id, modelo] of Object.entries(modelos)) {
    const m = medidasDoModelo(modelo);
    // Modelo sem tamanho (peças com medida zero): não aparece e não dá para clicar.
    if (m.largura < 0.01 || m.altura < 0.01) {
      avisos.push(
        `modelo "${id}": sem tamanho (largura ${m.largura.toFixed(2)}, altura ${m.altura.toFixed(2)}): confira os tamanhos das peças, ele não aparece na vila`,
      );
    }
    if (Math.abs(m.min[1]) > 0.06) {
      avisos.push(`modelo "${id}": a base está em y = ${m.min[1].toFixed(2)} (o chão é y = 0)`);
    }
    if (m.altura > 14 || m.raio > 9) {
      avisos.push(`modelo "${id}": grande demais para a vila (${m.largura.toFixed(1)} x ${m.altura.toFixed(1)})`);
    }
  }
  if (cenas.length > 0 && ids.length === 0) {
    avisos.push('cinema sem "modelos": as cenas só terão o chão, o céu e os totens com a arte 2D');
  }
  if (cenas.length > 0 && !tema.mundo) {
    avisos.push('cinema sem "mundo": o cenário das cenas é só o chão e o elenco de cada uma');
  }
  // Duas cenas no mesmo gatilho (para a mesma casa): a tela toca uma por ação; a segunda espera a próxima.
  const porGatilho = new Map<string, string>();
  for (const cena of cenas) {
    const chave = `${JSON.stringify(cena.quando)}|${cena.casa ?? ""}`;
    const antes = porGatilho.get(chave);
    if (antes) {
      avisos.push(`cinema: "${antes}" e "${cena.id}" têm o mesmo gatilho: a segunda só toca na ação seguinte`);
    } else porGatilho.set(chave, cena.id);
  }
  for (const cena of cenas) {
    // "construir" só faz sentido quando a construção nasce no mesmo momento da cena.
    for (const acao of cena.acoes) {
      if (acao.tipo !== "construir") continue;
      const construcao = tema.mundo?.construcoes.find((c) => c.id === acao.quem);
      if (construcao && JSON.stringify(construcao.quando) !== JSON.stringify(cena.quando)) {
        avisos.push(
          `cinema "${cena.id}": "construir" em "${acao.quem}", mas o gatilho dela é outro (na faixa 2D ela nasce em outro momento)`,
        );
      }
    }
    const sobra = cena.legendas.filter((l, i) => cena.legendas.some((o, j) => j > i && o.de < l.ate)).length;
    if (sobra > 0) avisos.push(`cinema "${cena.id}": legendas com janelas sobrepostas (vale a que começou por último)`);
  }
  return avisos;
}

/**
 * O que o jogo da vila tem de estranho sem ser erro: coisa sem interação
 * própria (fica com a padrão), pista que pode não liberar neste lote, duas
 * pistas no mesmo lugar na mesma carta, troféu que pede mais do que o tema
 * tem. (Veredito no jogo e referência quebrada são ERRO do esquema.)
 * `cartas`: o tamanho do lote, se quem chama souber.
 */
export function avisosDoJogo(
  tema: Tema,
  cartas?: number,
  artes: Readonly<Record<string, { svg: string; estatica: string }>> = {},
): string[] {
  const avisos: string[] = [];
  if (!temJogo(tema)) return avisos;
  const m = tema.mundo;
  // Enfeites: o que a vila INTEIRA realmente consegue pôr (tudo construído), em cada casa.
  const postos: Record<string, number> = {};
  if (tema.modelos && (m?.decoracao?.length ?? 0) > 0) {
    const casas = tema.casas?.length ? tema.casas.map((c) => c.id) : [undefined];
    for (const casa of casas) {
      for (const [id, n] of Object.entries(enfeitesPosicionados(tema, artes, casa))) {
        postos[id] = Math.min(postos[id] ?? Infinity, n);
      }
    }
    const pedidos = new Map<string, number>();
    for (const d of m?.decoracao ?? []) pedidos.set(d.modelo, (pedidos.get(d.modelo) ?? 0) + d.quantidade);
    for (const [id, pedido] of pedidos) {
      const n = postos[id] ?? 0;
      if (n === 0) {
        avisos.push(
          `enfeite "${id}": a vila não consegue pôr nenhum dos ${pedido} (a faixa está tomada por construções, adereços e passagens): troque a faixa ou diminua a vila`,
        );
      } else if (n < pedido / 2) {
        avisos.push(`enfeite "${id}": o tema pede ${pedido}, mas a vila só chega a pôr ${n} (falta lugar na faixa)`);
      }
    }
  }
  const comAte = new Set(
    [...(m?.moradores ?? []), ...(m?.personagens ?? []), ...(m?.aderecos ?? [])].filter((x) => x.ate).map((x) => x.id),
  );
  for (const x of tema.missoes?.itens ?? []) {
    const o = x.objetivo;
    const trava = (porque: string) => avisos.push(`missão "${x.id}" pode travar: ${porque}`);
    if ("enfeites" in o && tema.modelos && o.quantos > (postos[o.enfeites] ?? 0)) {
      trava(
        `pede ${o.quantos} enfeites "${o.enfeites}" diferentes, mas a vila inteira só põe ${postos[o.enfeites] ?? 0} (a conta é do que o diorama posiciona, não da "quantidade" do tema)`,
      );
    }
    if ("reescritas" in o) {
      trava(
        `pede ${o.reescritas} ${o.reescritas === 1 ? "reescrita" : "reescritas"} DEPOIS do aceite, e reescrever é escolha dela: pode nunca fechar`,
      );
    }
    if ("racao" in o && cartas !== undefined && o.racao > cartas) {
      trava(`pede ${o.racao} porções, mas a ração é uma por carta e o lote tem ${cartas}`);
    }
    if ("cartas" in o && cartas !== undefined) {
      const abre = x.quando && "cartas" in x.quando ? x.quando.cartas : 0;
      if (abre + o.cartas > cartas) {
        avisos.push(
          `missão "${x.id}": pede ${o.cartas} cartas depois do aceite, mas abre na carta ${abre} de ${cartas}: o motor reduz o pedido ao que faltar no lote (com zero, ela nasce cumprida)`,
        );
      }
    }
    if (comAte.has(x.de)) trava(`quem dá e recebe ("${x.de}") vai embora (\`ate\`): depois disso não dá para entregar`);
    if ("visitar" in o) {
      const somem = o.visitar.filter((a) => comAte.has(a));
      if (somem.length > 0) trava(`manda visitar quem vai embora (\`ate\`): ${somem.join(", ")}`);
    }
  }
  const comInteracao = new Set(Object.keys(m?.interacoes ?? {}));
  const mudos = [...alvosDoTema(tema, null)].filter((alvo) => !comInteracao.has(alvo));
  if (mudos.length > 0) {
    avisos.push(
      `${mudos.length === 1 ? "alvo" : "alvos"} da vila sem interação própria (${mudos.length === 1 ? "fica" : "ficam"} com a padrão): ${mudos.join(", ")}`,
    );
  }
  for (const [alvo, interacoes] of Object.entries(m?.interacoes ?? {})) {
    for (const i of interacoes) {
      const missao = i.missao ? tema.missoes?.itens.find((x) => x.id === i.missao) : undefined;
      if (missao && missao.de !== alvo) {
        avisos.push(
          `interação "${alvo}/${i.id}" oferece a missão "${missao.id}", mas quem dá a missão é "${missao.de}"`,
        );
      }
    }
  }
  const pistas = tema.caso?.pistas ?? [];
  for (const p of pistas) {
    const carta = p.quando && "cartas" in p.quando ? p.quando.cartas : 0;
    if (cartas !== undefined && carta > cartas) {
      avisos.push(`pista "${p.id}" libera na carta ${carta}, mas o lote tem ${cartas}: neste lote ela não aparece`);
    }
    if (p.onde && comAte.has(p.onde)) {
      avisos.push(
        `pista "${p.id}" espera em "${p.onde}", que vai embora (\`ate\`): se ela não pegar antes, a pista some da vila`,
      );
    }
  }
  for (const s of tema.caso?.suspeitos ?? []) {
    if (!s.modelo && !s.personagem && !s.arte)
      avisos.push(`suspeito "${s.id}" sem retrato (sem modelo, personagem ou arte): aparece a inicial`);
  }
  if (tema.caso && !pistas.some((p) => p.aponta?.includes(tema.caso?.culpado ?? ""))) {
    avisos.push(
      "caso: nenhuma pista aponta para o culpado (o campo `aponta` é só para o motor, mas ajuda a conferir a história)",
    );
  }
  const alcancaveis = interacoesAlcancaveis(tema, undefined).length;
  const pede = (id: string, o: string, n: number, tem: number) => {
    if (n > tem)
      avisos.push(`troféu "${id}" pede ${n} ${o}, mas o tema só tem ${tem}: ninguém ganha (e a platina não sai)`);
  };
  for (const t of tema.trofeus?.itens ?? []) {
    const q = t.quando;
    if ("interacoes" in q && typeof q.interacoes === "number") pede(t.id, "interações", q.interacoes, alcancaveis);
    if ("pistas" in q && typeof q.pistas === "number") pede(t.id, "pistas", q.pistas, pistas.length);
    if ("missoes" in q && typeof q.missoes === "number")
      pede(t.id, "missões", q.missoes, tema.missoes?.itens.length ?? 0);
    if ("figurinhas" in q) {
      pede(t.id, "figurinhas", q.figurinhas, tema.figurinhas.length);
      avisos.push(
        `troféu "${t.id}" usa {figurinhas: ${q.figurinhas}}: a conta inclui figurinha que vem de veredito (enviaria, nao_enviaria). Prefira um gatilho do jogo, ou confira que dá para chegar lá sem elas`,
      );
    }
    if ("racoes" in q && cartas !== undefined && q.racoes > cartas) {
      avisos.push(`troféu "${t.id}" pede ${q.racoes} porções, mas a ração é uma por carta e o lote tem ${cartas}`);
    }
    if (cartas !== undefined && "cartas" in q && q.cartas > cartas) {
      avisos.push(`troféu "${t.id}" pede ${q.cartas} cartas, mas o lote tem ${cartas}`);
    }
  }
  if (tema.trofeus && !tema.trofeus.platina) avisos.push('troféus sem "platina": não há o prêmio de ganhar todos');
  return avisos;
}

/** O jogo em números, para o validador: alvos, interações, pistas por carta, missões por doador, troféus. */
export function resumoDoJogo(tema: Tema): string[] {
  if (!temJogo(tema)) return [];
  const m = tema.mundo;
  const linhas: string[] = [];
  const alvos = [...alvosDoTema(tema, null)];
  const comInteracao = alvos.filter((a) => m?.interacoes?.[a]);
  const interacoes = Object.values(m?.interacoes ?? {}).reduce((n, l) => n + l.length, 0);
  linhas.push(
    `vila: ${m?.personagens?.length ?? 0} personagens, ${m?.aderecos?.length ?? 0} adereços; ${alvos.length} alvos (${comInteracao.length} com interação própria, ${alvos.length - comInteracao.length} na padrão), ${interacoes} interações (${interacoesAlcancaveis(tema, undefined).length} contam para "todas").`,
  );
  const caso = tema.caso;
  if (caso) {
    const porCarta = caso.pistas
      .map((p) =>
        !p.quando ? "desde o começo" : "cartas" in p.quando ? `carta ${p.quando.cartas}` : Object.keys(p.quando)[0],
      )
      .join(", ");
    linhas.push(
      `caso: "${caso.titulo}", ${caso.suspeitos.length} suspeitos, ${caso.pistas.length} pistas (${porCarta}); ${caso.pistas.filter((p) => !p.onde).length} entram direto no caderno; acusação ${caso.acusacao.quando ? `em ${JSON.stringify(caso.acusacao.quando)}` : "no fim do lote"}.`,
    );
  }
  if (tema.missoes) {
    const porDoador = new Map<string, number>();
    for (const x of tema.missoes.itens) porDoador.set(x.de, (porDoador.get(x.de) ?? 0) + 1);
    linhas.push(`missões: ${tema.missoes.itens.length} (${[...porDoador].map(([de, n]) => `${de} ${n}`).join(", ")}).`);
  }
  if (tema.trofeus) {
    const secretos = tema.trofeus.itens.filter((t) => t.secreto).length;
    linhas.push(
      `troféus: ${tema.trofeus.itens.length} (${secretos} ${secretos === 1 ? "secreto" : "secretos"}), platina ${tema.trofeus.platina ? "sim" : "não"}.`,
    );
  }
  return linhas;
}

export async function validarTemaLocal(avaliador: string, baseDir: string = process.cwd()): Promise<ValidacaoDoTema> {
  const erros: string[] = [];
  const avisos: string[] = [];
  if (!AVALIADOR_RE.test(avaliador)) {
    return { ok: false, pasta: "", existe: false, erros: ["avaliador fora do formato"], avisos, carregado: neutro() };
  }
  const pasta = path.join(baseDir, PASTA_DOS_TEMAS, avaliador);
  let bruto: string;
  try {
    bruto = await fs.readFile(path.join(pasta, "tema.json"), "utf8");
  } catch (err) {
    const semArquivo = (err as NodeJS.ErrnoException).code === "ENOENT";
    return {
      ok: semArquivo,
      pasta,
      existe: false,
      erros: semArquivo ? [] : [`não deu para ler tema.json: ${(err as Error).message}`],
      avisos: semArquivo ? ["sem tema local: vale o tema neutro"] : [],
      carregado: neutro(),
    };
  }
  let json: unknown;
  try {
    json = JSON.parse(bruto);
  } catch {
    return { ok: false, pasta, existe: true, erros: ["tema.json não é JSON válido"], avisos, carregado: neutro() };
  }
  const lido = temaSchema.safeParse(json);
  if (!lido.success) {
    for (const i of lido.error.issues.slice(0, 12)) erros.push(`${i.path.join(".") || "raiz"}: ${i.message}`);
    return { ok: false, pasta, existe: true, erros, avisos, carregado: neutro() };
  }
  const tema = lido.data;
  const ignoradas = chavesIgnoradas(json, tema);
  if (ignoradas.length > 0) {
    avisos.push(
      `${ignoradas.length === 1 ? "chave que o motor não conhece (foi ignorada)" : "chaves que o motor não conhece (foram ignoradas)"}: ${ignoradas.join(", ")}`,
    );
  }
  for (const aviso of avisosDePrazo(tema)) avisos.push(aviso);

  // Referências internas: figurinha citada precisa existir; casa com cores próprias.
  const ids = new Set(tema.figurinhas.map((f) => f.id));
  const citadas = [
    ...Object.values(tema.eventos).map((r) => r?.figurinha),
    ...tema.marcos.map((m) => m.reacao.figurinha),
    tema.pausa?.reacao?.figurinha,
    ...(tema.bichinhos?.figurinhas.map((f) => f.figurinha) ?? []),
    tema.paraquedas?.figurinha,
    ...(tema.closet?.itens.map((i) => i.figurinha) ?? []),
    tema.caneca?.conquista?.figurinha,
    ...(tema.caneca?.conquista?.exige.figurinhas ?? []),
    tema.caneta?.selo.figurinha,
    tema.charadas?.figurinha,
    tema.charadas?.figurinhaTodas,
  ].filter((x): x is string => Boolean(x));
  for (const id of citadas) if (!ids.has(id)) erros.push(`figurinha "${id}" citada mas não definida em "figurinhas"`);

  // Charadas: duas no mesmo ponto não quebram nada, mas a segunda só aparece na carta seguinte.
  const pontos = new Map<number, string>();
  for (const c of tema.charadas?.itens ?? []) {
    const antes = pontos.get(c.depoisDe);
    if (antes) {
      avisos.push(
        `charadas "${antes}" e "${c.id}" têm o mesmo depoisDe (${c.depoisDe}): a segunda aparece na carta seguinte`,
      );
    } else pontos.set(c.depoisDe, c.id);
  }

  if (tema.jornal) {
    for (const m of marcadoresDesconhecidos(tema.jornal)) {
      avisos.push(`jornal: marcador {${m}} desconhecido (na tela ele some)`);
    }
  }

  for (const aviso of avisosDo3d(tema)) avisos.push(aviso);

  // Artes: as do tema local por cima das neutras. A pasta tem teto, mas o corte nunca tira arte que o
  // tema USA: as usadas vêm primeiro, depois as outras, em ordem (o mesmo resultado em toda carga).
  const artes = artesNeutras();
  const usadas = new Set(artesUsadas(tema));
  let arquivos: string[] = [];
  try {
    const todos = (await fs.readdir(path.join(pasta, "arte"))).filter((f) => f.endsWith(".svg")).sort();
    const daVez = (f: string) => usadas.has(f.replace(/\.svg$/, ""));
    arquivos = [...todos.filter(daVez), ...todos.filter((f) => !daVez(f))].slice(0, ARTE_MAX * 2);
    if (todos.length > arquivos.length) {
      avisos.push(
        `arte/: ${todos.length} arquivos, o teto é ${ARTE_MAX * 2}: ficaram de fora ${todos.length - arquivos.length} que o tema não usa`,
      );
    }
  } catch {
    avisos.push("sem pasta arte/: só as artes neutras");
  }
  for (const arquivo of arquivos) {
    const nome = arquivo.replace(/\.svg$/, "");
    if (!/^[a-z0-9-]{1,40}$/.test(nome)) {
      avisos.push(`arte/${arquivo}: nome fora do formato (letras minúsculas, números e hífen), ignorada`);
      continue;
    }
    const conteudo = await fs.readFile(path.join(pasta, "arte", arquivo), "utf8");
    const saneado = sanearSvg(conteudo);
    if (!saneado) {
      // Só derruba o tema o SVG ruim que o tema USA; um arquivo solto na pasta vira aviso.
      const recusa = `arte/${arquivo}: SVG recusado (sem <svg> raiz, acima de 64 KB ou malformado)`;
      if (usadas.has(nome)) erros.push(recusa);
      else avisos.push(`${recusa}; o tema não usa esta arte, então ela só foi ignorada`);
      continue;
    }
    if (saneado.svg.length < conteudo.replace(/<!--[\s\S]*?-->/g, "").replace(/\s+/g, " ").length * 0.5) {
      avisos.push(`arte/${arquivo}: muita coisa saiu no saneamento (script, link, estilo?); confira o desenho`);
    }
    artes[nome] = saneado;
  }
  for (const nome of artesUsadas(tema)) {
    if (!artes[nome]) avisos.push(`arte "${nome}" usada pelo tema mas não existe (nem em arte/ nem entre as neutras)`);
  }
  // Os avisos do jogo usam as artes (o tamanho do totem de quem não tem modelo entra na conta dos lugares).
  try {
    for (const aviso of avisosDoJogo(tema, undefined, artes)) avisos.push(aviso);
  } catch (err) {
    avisos.push(`não deu para conferir o jogo: ${err instanceof Error ? err.message : String(err)}`);
  }
  const ok = erros.length === 0;
  return { ok, pasta, existe: true, erros, avisos, carregado: ok ? { tema, artes, origem: "local" } : neutro() };
}

/**
 * As chaves que o arquivo traz e o esquema não conhece (somem caladas na
 * leitura): "quanto" no lugar de "quando" deixa o morador presente desde o
 * começo sem ninguém perceber. Compara o JSON cru com o tema lido.
 */
export function chavesIgnoradas(cru: unknown, lido: unknown, caminho = "", teto = 24): string[] {
  const achadas: string[] = [];
  const andar = (a: unknown, b: unknown, onde: string) => {
    if (achadas.length >= teto || a === null || typeof a !== "object") return;
    if (Array.isArray(a)) {
      if (Array.isArray(b)) a.forEach((item, i) => andar(item, b[i], `${onde}.${i}`));
      return;
    }
    if (b === null || typeof b !== "object" || Array.isArray(b)) return;
    for (const [chave, valor] of Object.entries(a as Record<string, unknown>)) {
      const ali = onde ? `${onde}.${chave}` : chave;
      if (!(chave in (b as Record<string, unknown>))) {
        if (achadas.length < teto) achadas.push(ali);
      } else andar(valor, (b as Record<string, unknown>)[chave], ali);
    }
  };
  andar(cru, lido, caminho);
  return achadas;
}

/** Em que carta um gatilho de cartas acontece (ausente quando o gatilho é de outro tipo). */
const cartaDo = (q: unknown): number | undefined =>
  q && typeof q === "object" && "cartas" in q && typeof (q as { cartas: unknown }).cartas === "number"
    ? (q as { cartas: number }).cartas
    : q && typeof q === "object" && "abertura" in q
      ? 0
      : undefined;

/** Quem tem `quando` e `ate` de cartas com o `ate` antes (ou junto) do `quando`: nunca aparece. */
export function avisosDePrazo(tema: Tema): string[] {
  const avisos: string[] = [];
  const conferir = (onde: string, quando: unknown, ate: unknown) => {
    const de = quando === undefined ? 0 : cartaDo(quando);
    const fim = cartaDo(ate);
    if (de !== undefined && fim !== undefined && fim <= de) {
      avisos.push(`${onde}: o \`ate\` (carta ${fim}) acontece antes do \`quando\` (carta ${de}): nunca aparece`);
    }
  };
  const m = tema.mundo;
  for (const x of m?.moradores ?? []) if (x.ate) conferir(`morador "${x.id}"`, x.quando, x.ate);
  for (const x of m?.personagens ?? []) if (x.ate) conferir(`personagem "${x.id}"`, x.quando, x.ate);
  for (const x of m?.aderecos ?? []) if (x.ate) conferir(`adereço "${x.id}"`, x.quando, x.ate);
  for (const [alvo, lista] of Object.entries(m?.interacoes ?? {})) {
    for (const i of lista) if (i.ate) conferir(`interação "${alvo}/${i.id}"`, i.quando, i.ate);
  }
  return avisos;
}

/** O tema para a tela: o local quando válido, senão o neutro. Nunca lança. */
export async function carregarTema(avaliador: string, baseDir?: string): Promise<TemaCarregado> {
  return (await carregarTemaDaTela(avaliador, baseDir)).carregado;
}

/**
 * O tema para a tela, dizendo se HAVIA um tema local e ele não pôde ser usado
 * (JSON no meio de uma gravação, erro do esquema, arte usada recusada). "Sem
 * tema" e "tema inválido" não são a mesma coisa: sem tema, vale o neutro; com
 * tema inválido, a página NÃO monta a temporada nem grava nada nesta carga
 * (montar a neutra sobre o mesmo documento queimaria a abertura do tema dela
 * para sempre). Nunca lança.
 */
export async function carregarTemaDaTela(
  avaliador: string,
  baseDir?: string,
): Promise<{ carregado: TemaCarregado; invalido?: { pasta: string; erros: string[] } }> {
  try {
    const v = await validarTemaLocal(avaliador, baseDir);
    // `existe` falso com erro: o arquivo está lá mas não deu para ler (não é "sem tema").
    if (!v.ok && v.erros.length > 0) return { carregado: neutro(), invalido: { pasta: v.pasta, erros: v.erros } };
    return { carregado: v.carregado };
  } catch (err) {
    return {
      carregado: neutro(),
      invalido: { pasta: "", erros: [`não deu para ler o tema: ${err instanceof Error ? err.message : String(err)}`] },
    };
  }
}
