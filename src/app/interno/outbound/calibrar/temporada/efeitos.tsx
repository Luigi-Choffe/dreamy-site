import type { CSSProperties } from "react";
import type { ReacaoDoTema, TemaCarregado } from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { MorkCrt } from "../../mork-crt";
import s from "./temporada.module.css";

/**
 * Os EFEITOS genéricos das temporadas (docs/TEMPORADAS.md). Cada um é uma
 * composição de movimento curto em volta da arte que o tema mandar (SVG já
 * saneado no servidor). Nenhum efeito sabe de quem é o tema. Tudo aria-hidden:
 * o sentido vai no anúncio (aria-live) e no balão do MORK.
 */

type Artes = TemaCarregado["artes"];

/** Uma arte do tema, no tamanho pedido. Sem a arte, nada (o efeito segue com o resto). */
export function Arte({
  nome,
  artes,
  tamanho,
  reduzido = false,
  className,
  style,
}: {
  nome: string | undefined;
  artes: Artes;
  tamanho: number;
  reduzido?: boolean;
  className?: string;
  style?: CSSProperties;
}) {
  const a = nome ? artes[nome] : undefined;
  if (!a) return null;
  return (
    <span
      aria-hidden
      className={cn(s.arte, className)}
      style={{ width: tamanho, height: tamanho, ...style }}
      // SVG saneado no servidor (temporada/svg.ts): sem script, evento, estilo ou link externo.
      dangerouslySetInnerHTML={{ __html: reduzido ? a.estatica : a.svg }}
    />
  );
}

function Estrelinha({ cor }: { cor: string }) {
  return (
    <svg viewBox="0 0 12 12" width={12} height={12} aria-hidden focusable="false">
      <path d="M6 0l1.4 4.6L12 6l-4.6 1.4L6 12l-1.4-4.6L0 6l4.6-1.4z" fill={cor} />
    </svg>
  );
}

function CoracaoPequeno({ cor }: { cor: string }) {
  return (
    <svg viewBox="0 0 16 16" width={18} height={18} aria-hidden focusable="false">
      <path d="M8 14S1.5 9.6 1.5 5.6A3.3 3.3 0 0 1 8 4.2a3.3 3.3 0 0 1 6.5 1.4C14.5 9.6 8 14 8 14z" fill={cor} />
    </svg>
  );
}

/** O carimbo: moldura e texto em duas linhas, na cor de tinta. */
function Carimbo({ texto, cor }: { texto: string; cor: string }) {
  const palavras = texto.split(/\s+/);
  const meio = Math.ceil(palavras.length / 2);
  const linhas = palavras.length > 1 ? [palavras.slice(0, meio).join(" "), palavras.slice(meio).join(" ")] : [texto];
  return (
    <svg viewBox="0 0 120 40" width={120} height={40} aria-hidden focusable="false">
      <rect x="3" y="3" width="114" height="34" rx="5" fill="rgb(255 255 255 / 0.6)" stroke={cor} strokeWidth="2.6" />
      {linhas.map((l, i) => (
        <text
          key={i}
          x="60"
          y={linhas.length === 1 ? 25 : 18 + i * 12}
          textAnchor="middle"
          fontSize="10"
          fontWeight="800"
          letterSpacing="1"
          fontFamily="ui-sans-serif, system-ui"
          fill={cor}
        >
          {l}
        </text>
      ))}
    </svg>
  );
}

export function DesenhoDoEfeito({
  reacao,
  artes,
  cor,
  suave,
  reduzido,
  mork,
}: {
  reacao: ReacaoDoTema;
  artes: Artes;
  /** Acento do tema (ou da casa). */
  cor: string;
  suave: string;
  reduzido: boolean;
  /** Surge de marco com acessório: o MORK aparece usando a arte. */
  mork?: boolean;
}) {
  const anima = (classe: string | undefined) => (reduzido ? undefined : classe);
  const dur = { "--dur": `${reacao.duracaoMs ?? 1300}ms` } as CSSProperties;
  switch (reacao.efeito) {
    case "voo":
      return (
        <div className="relative size-[132px]" style={dur}>
          <span className={cn("absolute bottom-2 left-2", anima(s.voa))}>
            <Arte nome={reacao.objeto ?? "envelope"} artes={artes} tamanho={48} reduzido={reduzido} />
          </span>
          <span className={cn("absolute -top-2 right-0", anima(s.chega))}>
            <Arte nome={reacao.arte} artes={artes} tamanho={92} reduzido={reduzido} />
          </span>
        </div>
      );
    case "carimbo":
      return (
        <div className="relative h-[110px] w-[132px]" style={dur}>
          <span className={cn("absolute top-0 left-1", anima(s.desce))}>
            <Arte nome={reacao.arte} artes={artes} tamanho={112} reduzido={reduzido} />
          </span>
          {reacao.texto ? (
            <span className={cn("absolute right-0 bottom-3 -rotate-[9deg]", anima(s.bate))}>
              <Carimbo texto={reacao.texto} cor="#b3261e" />
            </span>
          ) : null}
        </div>
      );
    case "traco":
      return (
        <div className="relative grid size-[132px] place-items-center" style={dur}>
          {reduzido ? null : (
            <span
              className={cn("absolute size-[96px] rounded-full", s.brilho)}
              style={{ background: cor, filter: "blur(2px)" }}
            />
          )}
          <Arte
            nome={reacao.arte}
            artes={artes}
            tamanho={104}
            reduzido={reduzido}
            className={anima(s.traco)}
            style={{ filter: `drop-shadow(0 0 6px ${cor})` }}
          />
        </div>
      );
    case "varredura":
      return (
        <div className="relative grid size-[132px] place-items-center" style={dur}>
          <span className={anima(s.varre)}>
            <Arte nome={reacao.arte} artes={artes} tamanho={72} reduzido={reduzido} />
          </span>
          {reacao.texto ? (
            <span
              className={cn(
                "absolute bottom-1 rounded-full px-2 py-0.5 text-[0.68rem] font-bold whitespace-nowrap",
                anima(s.etiqueta),
              )}
              style={{ background: suave, color: cor }}
            >
              {reacao.texto}
            </span>
          ) : null}
        </div>
      );
    case "escrita":
      return (
        <div className="relative grid size-[132px] place-items-center" style={dur}>
          <svg viewBox="0 0 120 40" width={110} height={36} className="absolute bottom-6" aria-hidden focusable="false">
            <path
              className={anima(s.linhaEscrita)}
              d="M6 26q10-14 20 0t20 0 20 0 20 0 20 0"
              stroke={cor}
              strokeWidth="2.6"
              fill="none"
              strokeLinecap="round"
            />
          </svg>
          <span className={cn("absolute top-1", anima(s.desliza))}>
            <Arte nome={reacao.arte} artes={artes} tamanho={70} reduzido={reduzido} />
          </span>
          {reduzido
            ? null
            : [0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={cn("absolute", s.faisca)}
                  style={{ left: 24 + i * 22, top: 18 + (i % 2) * 14, animationDelay: `${0.35 + i * 0.12}s` }}
                >
                  <Estrelinha cor="#e3b54a" />
                </span>
              ))}
        </div>
      );
    case "chuva":
      return (
        <div className="relative grid size-[132px] place-items-center" style={dur}>
          {reacao.arte ? <Arte nome={reacao.arte} artes={artes} tamanho={56} reduzido={reduzido} /> : null}
          <svg viewBox="0 0 64 64" width={64} height={64} className="absolute" aria-hidden focusable="false">
            {[
              [18, 0],
              [28, 0.08],
              [36, 0.16],
              [44, 0.04],
              [24, 0.22],
              [40, 0.28],
            ].map(([x, d], i) => (
              <ellipse
                key={i}
                cx={x}
                cy={46}
                rx="3.4"
                ry="2.6"
                fill={i % 2 ? "#a8692c" : "#c9873e"}
                className={anima(s.cai)}
                style={{ animationDelay: `${d}s` }}
              />
            ))}
          </svg>
          {reduzido
            ? null
            : [0, 1].map((i) => (
                <span
                  key={i}
                  className={cn("absolute", s.coracao)}
                  style={{ left: 38 + i * 42, top: 14, animationDelay: `${0.4 + i * 0.2}s` }}
                >
                  <CoracaoPequeno cor={cor} />
                </span>
              ))}
        </div>
      );
    case "surge":
      return (
        <div className={cn("relative grid size-[132px] place-items-center", anima(s.surge))} style={dur}>
          {mork ? (
            <span className="relative">
              <MorkCrt tamanho="sm" px={64} estado="ok" />
              <span className="absolute -top-4 -right-5 rotate-12">
                <Arte nome={reacao.arte} artes={artes} tamanho={40} reduzido={reduzido} />
              </span>
            </span>
          ) : (
            <Arte nome={reacao.arte} artes={artes} tamanho={78} reduzido={reduzido} />
          )}
          {reacao.notas && !reduzido
            ? [0, 1, 2, 3].map((i) => (
                <span
                  key={i}
                  className={cn("absolute", s.nota)}
                  style={{ right: 6 + (i % 2) * 14, top: 26 + i * 8, animationDelay: `${i * 0.18}s` }}
                >
                  <svg viewBox="0 0 12 16" width={12} height={16} aria-hidden focusable="false">
                    <path d="M8 1v10" stroke="#6b5a3a" strokeWidth="1.6" />
                    <circle cx="5.5" cy="12" r="2.6" fill="#6b5a3a" />
                  </svg>
                </span>
              ))
            : null}
          {reacao.texto ? (
            <span className="absolute bottom-0 text-xs font-bold whitespace-nowrap" style={{ color: cor }}>
              {reacao.texto}
            </span>
          ) : null}
        </div>
      );
    case "confete-forma": {
      const n = reacao.copias ?? 5;
      return (
        <div className="relative h-[90px] w-[140px]" style={dur}>
          {Array.from({ length: n }, (_, i) => {
            const t = n === 1 ? 0.5 : i / (n - 1);
            const x = 8 + t * 112;
            const y = 52 - Math.sin(t * Math.PI) * 44;
            const tam = i === Math.floor(n / 2) ? 24 : 18;
            return (
              <span
                key={i}
                className={cn("absolute", anima(s.estrela))}
                style={{ left: x - tam / 2 + 10, top: y, animationDelay: `${i * 0.07}s` }}
              >
                <Arte nome={reacao.arte} artes={artes} tamanho={tam} reduzido={reduzido} />
              </span>
            );
          })}
        </div>
      );
    }
  }
}
