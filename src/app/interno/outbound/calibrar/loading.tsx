/**
 * Enquanto o servidor lê o lote (a leitura do Neon leva de alguns segundos a
 * quase um minuto): diz o que está acontecendo em vez de deixar a tela parada.
 * Depois de aberto, o Calibrador não volta a esperar o banco.
 */
export default function CarregandoCalibrador() {
  return (
    <div data-app="console" className="mx-auto w-full max-w-[76rem] px-4 pt-5 sm:px-6 sm:pt-7 lg:px-10 lg:pt-9">
      <p className="eyebrow">Calibrador</p>
      <h1 className="mt-1 font-display text-h3 font-bold">Você enviaria esta carta?</h1>
      <p role="status" className="mt-4 text-small text-foreground-muted">
        Abrindo o lote. A leitura do banco pode levar alguns segundos; depois disso, avaliar não espera mais nada.
      </p>
      <div
        aria-hidden
        className="mt-5 h-[26rem] max-w-[50rem] rounded-2xl border border-border bg-white/70 motion-safe:animate-pulse"
      />
    </div>
  );
}
