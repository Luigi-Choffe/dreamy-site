/**
 * Confere o tema LOCAL de uma temporada (docs/TEMPORADAS.md):
 * `.outbound/temporadas/<avaliador>/tema.json` e `arte/*.svg`.
 * Valida o JSON (zod), as referências (figurinhas, artes, a opção `certa` de
 * cada charada, marcadores do jornal, casa e charada citadas pelo roteiro) e
 * saneia cada SVG do mesmo jeito que a tela faz. Não grava nada.
 *
 * Uso: `pnpm exec tsx scripts/dev/temporada-tema.ts validar <avaliador> [cartas do lote]`
 */
import { artesUsadas, avisosDoJogo, resumoDoJogo, validarTemaLocal } from "../../src/lib/outbound/temporada/local";
import { GATILHOS_DA_CENA, gatilhoDe } from "../../src/lib/outbound/temporada/roteiro";

async function main() {
  const [comando, avaliador] = process.argv.slice(2);
  if (comando !== "validar" || !avaliador) {
    console.error("Uso: pnpm exec tsx scripts/dev/temporada-tema.ts validar <avaliador>");
    process.exit(2);
  }
  const v = await validarTemaLocal(avaliador);
  console.log(`Tema de "${avaliador}" em ${v.pasta || "(avaliador inválido)"}`);
  if (!v.existe) {
    console.log("  sem tema local: a tela usa o tema neutro (nada quebra).");
  } else {
    const { tema, artes } = v.carregado;
    if (v.ok) {
      console.log(`  ${tema.nome}: ${tema.figurinhas.length} figurinhas, ${tema.marcos.length} marcos,`);
      console.log(
        `  ${tema.casas?.length ?? 0} casas, pausa ${tema.pausa ? "sim" : "não"}, bichinhos ${tema.bichinhos ? "sim" : "não"}, doação ${tema.doacao ? `${tema.doacao.kgPorAvaliacao} kg por carta e ${tema.doacao.kgPorReescrita} kg por reescrita` : "não"},`,
      );
      console.log(
        `  temporada 1 ${tema.temporada1 ? "sim" : "não"}; artes usadas: ${artesUsadas(tema).length}, carregadas: ${Object.keys(artes).length}.`,
      );
      const ob = tema.onboarding;
      console.log(
        ob
          ? `  onboarding: boas-vindas ${ob.boasVindas ? "sim" : "não"}, você falou ${ob.antesDepois?.pares.length ?? 0} pares, tour ${Object.keys(ob.tour?.paradas ?? {}).length || "neutro"}, treino ${ob.treino ? "sim" : "não"}, atalhos ${ob.atalhos ? "do tema" : "neutros"}.`
          : "  onboarding: só o neutro (tour e atalhos).",
      );
      const ch = tema.charadas;
      console.log(
        ch
          ? `  charadas: ${ch.itens.length} (depois das cartas ${ch.itens
              .map((c) => c.depoisDe)
              .sort((x, y) => x - y)
              .join(
                ", ",
              )}), figurinha do primeiro acerto ${ch.figurinha ?? "não"}, de todas certas ${ch.figurinhaTodas ?? "não"}.`
          : "  charadas: não.",
      );
      const j = tema.jornal;
      console.log(
        j
          ? `  jornal: "${j.nome}", ${j.materias.length} ${j.materias.length === 1 ? "matéria" : "matérias"}, ${j.notas?.length ?? 0} notas, faixa de números ${j.placar === false ? "desligada" : "ligada"}.`
          : "  jornal: não.",
      );
      const ro = tema.roteiro;
      if (ro) {
        const porGatilho = GATILHOS_DA_CENA.map(
          (g) => [g, ro.cenas.filter((c) => gatilhoDe(c.quando) === g).length] as const,
        )
          .filter(([, n]) => n > 0)
          .map(([g, n]) => `${g} ${n}`)
          .join(", ");
        const capitulos = new Set(ro.cenas.map((c) => c.capitulo).filter(Boolean)).size;
        const porCasa = ro.cenas.filter((c) => c.casa).length;
        console.log(
          `  roteiro: ${ro.cenas.length} ${ro.cenas.length === 1 ? "cena" : "cenas"} (${porGatilho}), ${capitulos} ${capitulos === 1 ? "capítulo" : "capítulos"}, ${porCasa} só de uma casa; diário ${ro.rotuloBotao ? `pelo botão "${ro.rotuloBotao}" e na tela final` : "só na tela final (sem rotuloBotao)"}.`,
        );
      } else console.log("  roteiro: não.");
      const mu = tema.mundo;
      if (mu) {
        const tipoDe = (q: Record<string, unknown>) =>
          Object.keys(q).find((k) => k !== "vez" && k !== "resultado") ?? "?";
        const porGatilho = [...new Set(mu.construcoes.map((c) => tipoDe(c.quando)))]
          .map((g) => `${g} ${mu.construcoes.filter((c) => tipoDe(c.quando) === g).length}`)
          .join(", ");
        const comBarras = mu.moradores.filter((m) => m.necessidades).length;
        const ligados = mu.moradores.filter((m) => m.bichinho !== undefined).length;
        console.log(
          `  mundo: "${mu.nome}", ${mu.construcoes.length} ${mu.construcoes.length === 1 ? "construção" : "construções"} (${porGatilho}), ${mu.construcoes.filter((c) => c.casa).length} só de uma casa; ${mu.moradores.length} moradores (${comBarras} com barras${mu.necessidades ? "" : ", mas falta o bloco necessidades"}, ${ligados} ligados a bichinho), losango ${mu.marcador ? "sim" : "não"}, festa ${mu.festa ? "sim" : "não"}.`,
        );
      } else console.log("  mundo: não.");
      const mo = Object.entries(tema.modelos ?? {});
      if (mo.length > 0) {
        const pecas = mo.reduce((n, [, m]) => n + m.pecas.length, 0);
        const emissivos = mo.filter(([, m]) => m.pecas.some((p) => p.emissivo)).length;
        const animados = mo.filter(([, m]) => m.pecas.some((p) => p.anima)).length;
        const de = mu?.decoracao ?? [];
        console.log(
          `  modelos 3D: ${mo.length} (${pecas} peças ao todo; ${emissivos} com peça que acende, ${animados} com peça que se mexe); usados por ${mu?.construcoes.filter((c) => c.modelo).length ?? 0} de ${mu?.construcoes.length ?? 0} construções e ${mu?.moradores.filter((m) => m.modelo).length ?? 0} de ${mu?.moradores.length ?? 0} moradores; decoração ${de.length > 0 ? `${de.reduce((n, d) => n + d.quantidade, 0)} enfeites de ${de.length} tipos` : "neutra (tufos e pedrinhas)"}; vila em ${mu?.terreno?.forma ?? "praca"}.`,
        );
      } else console.log("  modelos 3D: não (o mundo fica só em 2D).");
      const ci = tema.cinema;
      if (ci) {
        const gatilho = (q: Record<string, unknown>) =>
          Object.keys(q).find((k) => k !== "vez" && k !== "resultado") ?? "?";
        const lista = ci.cenas
          .map(
            (c) =>
              `${c.id} (${gatilho(c.quando)}${"cartas" in c.quando ? ` ${c.quando.cartas}` : ""}, ${(c.duracaoMs / 1000).toFixed(1)} s, ${c.ceu}${c.casa ? `, só ${c.casa}` : ""})`,
          )
          .join("; ");
        console.log(`  cinema: ${ci.cenas.length} ${ci.cenas.length === 1 ? "cutscene" : "cutscenes"}: ${lista}.`);
        console.log(
          `  para ver: pnpm exec tsx scripts/dev/temporada-modelos-shots.ts ${avaliador} (folha de contato dos modelos e 5 quadros de cada cutscene).`,
        );
      } else console.log("  cinema: não.");
      for (const linha of resumoDoJogo(tema)) console.log(`  ${linha}`);
      if (resumoDoJogo(tema).length === 0) console.log("  jogo da vila: não.");
      const se = tema.abertura.seletor;
      console.log(
        se
          ? `  seletor da casa: ${se.perguntas.length} ${se.perguntas.length === 1 ? "pergunta" : "perguntas"}, casas que podem sair: ${[...new Set(se.perguntas.flatMap((q) => q.opcoes.map((o) => o.casa)))].join(", ")}; desempate ${se.desempate ?? "a primeira empatada"}.`
          : "  seletor da casa: não (as casas são botões).",
      );
    }
  }
  // Com o tamanho do lote (terceiro argumento), o que não cabe nele vira aviso.
  const cartas = Number(process.argv[4]);
  if (v.ok && Number.isInteger(cartas) && cartas > 0) {
    for (const a of avisosDoJogo(v.carregado.tema, cartas, v.carregado.artes)) {
      if (!v.avisos.includes(a)) v.avisos.push(a);
    }
  }
  for (const e of v.erros) console.log(`  erro: ${e}`);
  for (const a of v.avisos) console.log(`  aviso: ${a}`);
  console.log(v.ok ? "OK" : "COM ERROS: a tela vai usar o tema neutro até corrigir.");
  process.exit(v.ok ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
