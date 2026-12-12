/**
 * Confere o tema LOCAL de uma temporada (docs/TEMPORADAS.md):
 * `.outbound/temporadas/<avaliador>/tema.json` e `arte/*.svg`.
 * Valida o JSON (zod), as referências (figurinhas, artes) e saneia cada SVG
 * do mesmo jeito que a tela faz. Não grava nada.
 *
 * Uso: `pnpm exec tsx scripts/dev/temporada-tema.ts validar <avaliador>`
 */
import { artesUsadas, validarTemaLocal } from "../../src/lib/outbound/temporada/local";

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
