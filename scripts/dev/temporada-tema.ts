/**
 * Confere o tema LOCAL de uma temporada (docs/TEMPORADAS.md):
 * `.outbound/temporadas/<avaliador>/tema.json` e `arte/*.svg`.
 * Valida o JSON (zod), as referências (figurinhas, artes, a opção `certa` de
 * cada charada, marcadores do jornal, casa e charada citadas pelo roteiro) e
 * saneia cada SVG do mesmo jeito que a tela faz. Não grava nada.
 *
 * Uso: `pnpm exec tsx scripts/dev/temporada-tema.ts validar <avaliador>`
 */
import { artesUsadas, validarTemaLocal } from "../../src/lib/outbound/temporada/local";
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
