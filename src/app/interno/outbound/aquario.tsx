import type { CSSProperties } from "react";
import { itensDaBandeja } from "@/lib/outbound/bandeja-core";
import {
  POSICOES_DA_SALA,
  POSICOES_DO_DEMO,
  seatFalas,
  seatStatus,
  TEAM,
  teamGraph,
  type SeatSlug,
  type SeatStatus,
  type TeamSeat,
} from "@/lib/outbound/team";
import { AgenteCorpo } from "./agentes-corpo";
import { PalcoAoVivo } from "./aquario-ao-vivo";
import { AquarioRede } from "./aquario-rede";
import { BandejaDeTrabalho } from "./bandeja";
import { AbrirFicha } from "./ficha-viva";
import { MorkCrt } from "./mork-crt";
import type { DashboardData } from "./data";
import {
  BalaoDoDemo,
  EstiloDoDemo,
  ReunioesDoDemo,
  FeedDoDemo,
  FestaDoDemo,
  LegendaDasPecas,
  LinhaDaSala,
  NoDoDemo,
  ResumoDoDemo,
} from "./palco-demo";
import { plural } from "./ui";

/**
 * AQUÁRIO v5: a rede do time do MORK flutuando na página (lente 9:18, grade
 * equilibrada, crachá de nome e estado em cada nó, conversas numa legenda no pé).
 *
 * Sem tanque: a constelação vive direto sobre o fundo claro do console, como
 * uma projeção. O único material é VIDRO FOSCO claro (base e fichas;
 * aproximação web de "liquid glass" com backdrop-filter, NÃO o material
 * oficial da Apple), e toda a luz é o verde do logo Dreamy (--brand-primary
 * #46eb7e). Sinapses curvas no canvas (aquario-rede.tsx); pulsos fortes SÓ
 * quando há demanda real em andamento; cadeira vazia em tracejado. Nós e
 * fichas são HTML acessível (Tab + hover); o canvas é 100% decorativo.
 * Fallback sólido para prefers-reduced-transparency. Sem PII em lugar nenhum.
 */

const GLASS_CSS = `
.aqua-glass {
  border: 1px solid rgb(11 11 12 / 0.08);
  background: linear-gradient(150deg, rgb(255 255 255 / 0.78), rgb(255 255 255 / 0.42));
  backdrop-filter: blur(16px) saturate(160%);
  -webkit-backdrop-filter: blur(16px) saturate(160%);
  box-shadow: inset 0 1px 0 rgb(255 255 255 / 0.95), 0 18px 44px -22px rgb(11 11 12 / 0.28);
}
.aqua-ficha {
  background: linear-gradient(150deg, rgb(255 255 255 / 0.95), rgb(255 255 255 / 0.84));
}
/* Crachá do nó: vidro claro discreto atrás do nome, as sinapses passam por baixo. */
.aqua-cracha {
  background: rgb(255 255 255 / 0.62);
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  box-shadow: 0 0 0 1px rgb(11 11 12 / 0.035);
}
@media (prefers-reduced-transparency: reduce) {
  .aqua-glass,
  .aqua-ficha,
  .aqua-cracha {
    background: var(--surface);
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
  }
}
@media (prefers-reduced-motion: no-preference) {
  @keyframes aqua-pulsa {
    0%, 100% { box-shadow: 0 0 0 0 rgb(70 235 126 / 0.55); }
    70% { box-shadow: 0 0 0 6px rgb(70 235 126 / 0); }
  }
  .aqua-viva { animation: aqua-pulsa 2.6s ease-in-out infinite; }
  /* Bandeja (etapa 2): quem aceita o item acende com um anel; ao receber, o corpo quica. */
  @keyframes aqua-alvo { 0%, 100% { opacity: 0.55; } 50% { opacity: 1; } }
  li[data-alvo="sim"] [data-corpo]::after { animation: aqua-alvo 1.4s ease-in-out infinite; }
  @keyframes aqua-recebe {
    0% { transform: scale(1); }
    35% { transform: scale(1.16) translateY(-3px); }
    70% { transform: scale(0.96); }
    100% { transform: scale(1); }
  }
  li[data-recebeu] [data-corpo] { animation: aqua-recebe 700ms cubic-bezier(0.34, 1.56, 0.64, 1); }
  /* Corpo vivo (v4): deriva orgânica do nó e piscada do dot, fase própria por
     cadeira via animation-delay inline (a respiração mora no corpo 3D). */
  @keyframes aqua-deriva {
    0%, 100% { transform: translate(0, 0); }
    25% { transform: translate(2.5px, -3.5px); }
    50% { transform: translate(-2px, 2px); }
    75% { transform: translate(3px, 2.5px); }
  }
  .aqua-corpo { animation: aqua-deriva 12s ease-in-out infinite; }
  @keyframes aqua-pisca {
    0%, 91%, 96%, 100% { opacity: 1; }
    93.5% { opacity: 0.15; }
  }
  .aqua-dot { animation: aqua-pisca 7.3s linear infinite; }
  .aqua-viva.aqua-dot { animation: aqua-pulsa 2.6s ease-in-out infinite, aqua-pisca 7.3s linear infinite; }
}
html[data-arrastando] { cursor: grabbing; user-select: none; }
/* ── Ao vivo (etapa 6) ── */
/* Modo foco: só o agente escolhido; o resto esmaece (o canvas faz o mesmo nas sinapses). */
.aqua-stage[data-foco] li[data-seat]:not([data-focado]) { opacity: 0.22; filter: saturate(0.2); }
.aqua-stage[data-foco] li[data-focado] [data-corpo] { filter: drop-shadow(0 0 14px rgb(70 235 126 / 0.55)); }
/* Editar palco: os nós viram peças; a ficha de hover e a legenda saem da frente. */
.aqua-stage[data-editando] li[data-seat] { touch-action: none; cursor: grab; }
.aqua-stage[data-editando] li[data-seat] button { cursor: grab; }
.aqua-stage[data-editando] li[data-arrastando-no] { z-index: 20; }
.aqua-stage[data-editando] li[data-arrastando-no] button { cursor: grabbing; }
.aqua-stage[data-editando] li[data-seat] [data-corpo]::before {
  content: "";
  position: absolute;
  inset: -8px;
  border-radius: 9999px;
  border: 1.5px dashed rgb(70 235 126 / 0.75);
  pointer-events: none;
}
/* Editando ou em foco, o resumo de hover sai da frente (vence a regra :has do hover). */
.aqua-stage[data-editando] [data-ficha],
.aqua-stage[data-foco] [data-ficha] { visibility: hidden !important; opacity: 0 !important; }
.aqua-stage[data-editando] [data-legenda],
.aqua-stage[data-foco] [data-legenda],
.aqua-stage[data-aviso] [data-legenda] { visibility: hidden; }
.aqua-stage[data-editando] .aqua-corpo,
.aqua-stage[data-editando] li[data-seat] { animation: none; }
@media (prefers-reduced-motion: no-preference) {
  .aqua-stage[data-foco] li[data-seat] { transition: opacity 260ms ease, filter 260ms ease; }
  /* Gesto curto de evento real: um brilho que acende e apaga no corpo. */
  @keyframes aqua-evento {
    0% { filter: drop-shadow(0 0 0 rgb(70 235 126 / 0)); transform: scale(1); }
    30% { filter: drop-shadow(0 0 16px rgb(70 235 126 / 0.85)); transform: scale(1.08); }
    100% { filter: drop-shadow(0 0 0 rgb(70 235 126 / 0)); transform: scale(1); }
  }
  li[data-evento] [data-corpo] { animation: aqua-evento 1.4s cubic-bezier(0.34, 1.56, 0.64, 1); }
  li[data-evento="entrega"] [data-corpo] { animation-duration: 900ms; }
  li[data-evento="recebe"] [data-corpo] { animation-delay: 900ms; }
  @keyframes aqua-aviso { from { opacity: 0; transform: translateY(-6px); } to { opacity: 1; transform: none; } }
  .aqua-aviso { animation: aqua-aviso 320ms cubic-bezier(0.34, 1.56, 0.64, 1); }
}
li[data-seat] { transition: opacity 200ms ease, filter 200ms ease; }
li[data-alvo="nao"] { opacity: 0.3; filter: saturate(0.25); }
li[data-alvo="sim"] [data-corpo]::after {
  content: "";
  position: absolute;
  inset: -10px;
  border-radius: 9999px;
  border: 1.5px solid rgb(70 235 126 / 0.7);
  box-shadow: 0 0 22px rgb(70 235 126 / 0.35), inset 0 0 12px rgb(70 235 126 / 0.18);
  pointer-events: none;
}
li[data-sobre] [data-corpo] { transform: scale(1.12); transition: transform 180ms cubic-bezier(0.34, 1.56, 0.64, 1); }
li[data-sobre] [data-corpo]::after { border-width: 2px; box-shadow: 0 0 30px rgb(70 235 126 / 0.6); }
[data-ficha] {
  opacity: 0;
  visibility: hidden;
  transform: scale(0.96) translateY(5px);
  transition: opacity 200ms ease, visibility 200ms, transform 340ms cubic-bezier(0.34, 1.56, 0.64, 1);
}
`;

/**
 * Uma regra :has por cadeira: hover/foco no nó acende a ficha correspondente no
 * painel central. A ficha vive DENTRO da lente e nunca mais é cortada por
 * rolagem ou borda de tela (P0 #1 de docs/MELHORIAS-CONSOLE.md).
 */
const FICHA_CSS = TEAM.map(
  (seat) =>
    `.aqua-stage:has(li[data-seat="${seat.slug}"]:hover) [data-ficha="${seat.slug}"], ` +
    `.aqua-stage:has(li[data-seat="${seat.slug}"] :focus-visible) [data-ficha="${seat.slug}"] ` +
    `{ opacity: 1; visibility: visible; transform: none; }`,
).join("\n");

const dateTimeShort = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

function CadeiraIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-4"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      aria-hidden
      focusable="false"
    >
      <path d="M4 2.5v7" />
      <path d="M4 6.5h8" />
      <path d="M12 6.5v3" />
      <path d="M4 9.5h8" />
      <path d="M4.5 9.5 4 13.5M11.5 9.5l.5 4" />
    </svg>
  );
}

/** Lado do avatar de cada nó (px), por variante: a sala lateral é mais baixa e usa corpos menores. */
const LADOS = {
  coluna: { mork: 60, agente: 56, vaga: 40 },
  sala: { mork: 46, agente: 42, vaga: 32 },
} as const;

type Variante = keyof typeof LADOS;

/** Rótulo curto do estado, sempre em texto (cor nunca é o único sinal). */
function estadoDoNo(seat: TeamSeat, status: SeatStatus): { texto: string; vivo: boolean } {
  if (!seat.hired) return { texto: "vaga aberta", vivo: false };
  if (seat.slug === "mork") return { texto: "no comando", vivo: status.live };
  return status.live ? { texto: "trabalhando", vivo: true } : { texto: "em repouso", vivo: false };
}

function NoDaRede({
  seat,
  status,
  x,
  y,
  fase,
  variante,
  demoNomes,
}: {
  seat: TeamSeat;
  status: SeatStatus;
  x: number;
  y: number;
  /** Índice da cadeira: dá a cada nó a própria fase de deriva/respiração. */
  fase: number;
  variante: Variante;
  /** Só no demo: os nomes do time, para o diretor (palco-demo.tsx) assumir corpo, crachá e balão. */
  demoNomes?: Record<string, string>;
}) {
  const isMork = seat.slug === "mork";
  const lados = LADOS[variante];
  const lado = isMork ? lados.mork : seat.hired ? lados.agente : lados.vaga;
  const estado = estadoDoNo(seat, status);
  return (
    <li
      data-seat={seat.slug}
      // Hover/foco acende o rosto do agente (agentes-corpo.module.css) enquanto a ficha está aberta.
      data-acorda=""
      // O CENTRO do avatar fica no ponto do grafo (o canvas desenha halos e sinapses ali);
      // o crachá do nome pendura embaixo.
      // Posição em variáveis: o modo "Editar palco" (etapa 6) move o nó só trocando --x/--y.
      style={
        {
          "--x": `${x}%`,
          "--y": `${y}%`,
          left: "var(--x)",
          top: `calc(var(--y) - ${lado / 2}px)`,
        } as CSSProperties
      }
      className="group absolute -translate-x-1/2"
    >
      {/* Clique, Enter ou Espaço abre a FICHA VIVA (ficha-viva.tsx); hover/foco mostra o resumo. */}
      <AbrirFicha
        slug={seat.slug}
        rotulo={`${seat.hired ? seat.nome : "vaga aberta"}, ${estado.texto}: ${seat.cargo}. Abrir a ficha`}
        descritoPor={`ficha-${seat.slug}`}
        className="block cursor-pointer rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-[#46eb7e]/70 focus-visible:ring-offset-4 focus-visible:ring-offset-transparent"
      >
        <span
          className="aqua-corpo relative flex flex-col items-center"
          style={{ animationDuration: `${10.5 + fase * 1.1}s`, animationDelay: `${fase * -2.3}s` }}
        >
          {demoNomes ? (
            <NoDoDemo slug={seat.slug} nome={seat.nome} lado={lado} fase={fase} compacto={variante === "sala"} />
          ) : isMork ? (
            // O MORK em pessoa (mork-crt.tsx): o monitor de tubo.
            <span aria-hidden data-corpo="" className="relative inline-flex shrink-0">
              <MorkCrt tamanho="sm" px={lado} estado={status.live ? "ok" : "dormindo"} />
            </span>
          ) : seat.hired && seat.slug !== "mork" ? (
            // Cada agente no próprio corpo (agentes-corpo.tsx), da família do MORK.
            <span aria-hidden data-corpo="" className="relative inline-flex shrink-0">
              <AgenteCorpo slug={seat.slug} ativo={status.live} px={lado} fase={fase} />
            </span>
          ) : (
            <span
              aria-hidden
              className="inline-flex shrink-0 items-center justify-center rounded-full border border-dashed border-border-strong bg-white/50 text-foreground-subtle"
              style={{ width: lado, height: lado }}
            >
              <CadeiraIcon />
            </span>
          )}
          {/* Crachá: vidro claro atrás do texto, para nenhuma sinapse cruzar o nome. */}
          {demoNomes ? null : (
            <span
              aria-hidden
              className="aqua-cracha pointer-events-none mt-1 flex flex-col items-center rounded-lg px-1.5 pt-0.5 pb-1 text-center whitespace-nowrap"
            >
              <span className="block font-display text-[0.64rem] leading-tight font-bold tracking-[0.08em] text-foreground">
                {seat.hired ? seat.nome : "VAGA"}
              </span>
              <span
                className={`mt-px flex items-center gap-1 text-[0.54rem] leading-none font-semibold ${
                  estado.vivo ? "text-brand-strong" : "text-foreground-subtle"
                }`}
              >
                <span
                  className={`aqua-dot inline-block size-1.5 rounded-full ${
                    estado.vivo ? "aqua-viva bg-[#46eb7e]" : "border border-border-strong"
                  }`}
                  style={{ animationDelay: `${fase * -1.9}s` }}
                />
                {estado.texto}
              </span>
            </span>
          )}
        </span>
      </AbrirFicha>
      {demoNomes && variante === "coluna" ? <BalaoDoDemo slug={seat.slug} nomes={demoNomes} /> : null}
    </li>
  );
}

const quandoDaReuniao = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Sao_Paulo",
  weekday: "long",
  hour: "2-digit",
  minute: "2-digit",
});

/** As reuniões marcadas no store do demo, do jeito que o palco mostra (empresa e "quinta-feira, 14:00"). */
function reunioesParaOPalco(data: DashboardData): Array<{ id: string; empresa: string; quando: string }> {
  const empresaDe = new Map(data.contacts.map((c) => [c.id, c.empresa ?? ""]));
  return data.deals
    .filter((d) => d.stage === "reuniao_marcada")
    .map((d) => {
      const em = d.reuniaoEm ? new Date(d.reuniaoEm) : null;
      return {
        id: d.id,
        empresa: d.empresa || empresaDe.get(d.contactId) || "Conta do demo",
        quando: em && !Number.isNaN(em.getTime()) ? quandoDaReuniao.format(em) : "data a combinar",
      };
    });
}

export function Aquario({
  data,
  variante = "coluna",
}: {
  data: DashboardData;
  /** "coluna": lente completa (aba MORK). "sala": preenche o slot da sala lateral, sem rodapé. */
  variante?: Variante;
}) {
  const now = new Date();
  const statusInput = { demands: data.demands, activities: data.agentActivities, now };
  const statuses = new Map(TEAM.map((seat) => [seat.slug, seatStatus(seat, statusInput)] as const));
  const demo = data.isDemo;
  const grafo = teamGraph(statusInput);
  // A sala lateral e o demo têm grades próprias. No demo o estado dos nós é do diretor:
  // props constantes, para o canvas não reiniciar a cada atualização dos números.
  const posicoes = variante === "sala" ? POSICOES_DA_SALA : demo ? POSICOES_DO_DEMO : null;
  const graph = {
    nodes: grafo.nodes.map((n) => ({ ...n, ...(posicoes?.[n.slug] ?? {}), live: demo || n.live })),
    links: demo ? grafo.links.map((l) => ({ ...l, active: false })) : grafo.links,
  };
  const nodeBySlug = new Map(graph.nodes.map((n) => [n.slug, n]));
  const nomes = new Map(TEAM.map((seat) => [seat.slug, seat.nome] as const));
  const redeNodes = graph.nodes.map((n) => ({ ...n, big: n.slug === "mork", nome: nomes.get(n.slug) ?? n.slug }));
  const falas = seatFalas(statusInput);
  // Bandeja "Esperando alguém" (etapa 2): trabalho real sem dono, pronto para arrastar.
  const bandeja = itensDaBandeja({
    contacts: data.contacts,
    companies: data.companies,
    pesquisas: data.pesquisas,
    letters: data.letters,
    inbox: data.inbox,
    demands: data.demands,
  });
  const nomesDoTime = Object.fromEntries(TEAM.map((seat) => [seat.slug, seat.nome])) as Record<SeatSlug, string>;
  // Posições padrão do palco (o "Restaurar layout" do modo edição volta para elas).
  const padrao = Object.fromEntries(graph.nodes.map((n) => [n.slug, { x: n.x, y: n.y }]));

  const ultimas = [...data.agentActivities].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 3);
  const tarefasAbertas = data.tasks.filter((t) => t.status === "aberta").length;
  const demandasPendentes = data.demands.filter((d) => d.status === "pendente").length;
  const sinapsesAtivas = graph.links.filter((l) => l.active).length;
  const trabalhando = TEAM.filter((seat) => seat.slug !== "mork" && statuses.get(seat.slug)?.live).length;

  return (
    <section
      aria-label="Aquário: a rede viva do time do MORK"
      className={
        variante === "sala"
          ? "relative h-full w-full select-none"
          : demo
            ? "relative w-[22rem] max-w-full select-none xl:w-[25rem]"
            : "relative aspect-[9/19] w-[22rem] max-w-full select-none"
      }
    >
      <style>{GLASS_CSS + FICHA_CSS}</style>
      {demo ? <EstiloDoDemo /> : null}
      {/* O palco só comemora reunião que o simulador marcou no store do demo (a empresa está no Pipeline). */}
      {demo ? <ReunioesDoDemo reunioes={reunioesParaOPalco(data)} /> : null}

      {/* Luz ambiente (decorativa): a projeção se assenta num brilho da marca. */}
      <div
        aria-hidden
        className="absolute inset-x-0 top-10 bottom-4 opacity-60 blur-3xl"
        style={{
          background:
            "radial-gradient(55% 40% at 50% 36%, rgb(70 235 126 / 0.16), transparent 70%), radial-gradient(45% 18% at 50% 94%, rgb(70 235 126 / 0.1), transparent 75%)",
        }}
      />

      <div className="relative flex h-full flex-col">
        {/* Cabeçalho: título, contagem honesta e a legenda curta dos sinais. */}
        <header className="px-1">
          <div className="flex items-baseline justify-between gap-3">
            <div className="flex items-baseline gap-2.5">
              <h3 className="font-display text-[0.68rem] font-bold tracking-[0.24em] text-foreground-muted uppercase">
                Aquário
              </h3>
              {/* Ao vivo (etapa 6): na lente completa; a sala lateral só acende no demo vivo. */}
              {variante === "coluna" ? (
                <PalcoAoVivo palco="coluna" isDemo={data.isDemo} padrao={padrao} nomes={nomesDoTime} />
              ) : data.isDemo ? (
                // Demo vivo: a sala lateral também acende (conversas e coreografias simuladas).
                <PalcoAoVivo palco="sala" isDemo padrao={padrao} nomes={nomesDoTime} compacto />
              ) : null}
            </div>
            {demo ? (
              <ResumoDoDemo />
            ) : (
              <p
                className={`text-[0.66rem] tabular-nums ${
                  sinapsesAtivas > 0 ? "font-semibold text-brand-strong" : "text-foreground-subtle"
                }`}
              >
                {sinapsesAtivas > 0 ? plural(sinapsesAtivas, "sinapse ativa", "sinapses ativas") : "rede em repouso"}
              </p>
            )}
          </div>
          {variante === "sala" ? null : demo ? (
            <LegendaDasPecas />
          ) : (
            <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.6rem] text-foreground-subtle">
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="inline-block size-1.5 rounded-full bg-[#46eb7e]" />
                {plural(trabalhando, "agente trabalhando", "agentes trabalhando")}
              </span>
              <span className="inline-flex items-center gap-1">
                <span aria-hidden className="inline-block size-1.5 rounded-full border border-border-strong" />
                em repouso
              </span>
              <span>pulso forte = trabalho real</span>
            </p>
          )}
        </header>

        {/* Palco: canvas da rede atrás, nós acessíveis na frente, legenda das conversas no pé. */}
        <div
          className={`aqua-stage relative mt-3 ${demo && variante === "coluna" ? "h-[39rem] shrink-0" : "min-h-0 flex-1"}`}
        >
          <AquarioRede
            nodes={redeNodes}
            links={graph.links}
            {...(demo ? {} : { falas })}
            palco={variante}
            demo={demo}
          />
          {demo ? variante === "sala" ? <LinhaDaSala nomes={nomesDoTime} /> : <FestaDoDemo /> : null}
          <ol aria-label="Rede do time do MORK" className="absolute inset-0">
            {TEAM.map((seat, i) => {
              const node = nodeBySlug.get(seat.slug);
              const status = statuses.get(seat.slug);
              if (!node || !status) return null;
              return (
                <NoDaRede
                  key={seat.slug}
                  seat={seat}
                  status={status}
                  x={node.x}
                  y={node.y}
                  fase={i}
                  variante={variante}
                  {...(demo ? { demoNomes: nomesDoTime } : {})}
                />
              );
            })}
          </ol>
          {/* Fichas DENTRO da lente (imunes a clipping): acendem no hover/foco do nó
              (FICHA_CSS) do lado oposto ao do agente, para nunca cobrir quem foi apontado. */}
          {TEAM.map((seat) => {
            const status = statuses.get(seat.slug);
            const node = nodeBySlug.get(seat.slug);
            if (!status || !node) return null;
            const emBaixo = node.y < 45;
            return (
              <div
                key={seat.slug}
                id={`ficha-${seat.slug}`}
                data-ficha={seat.slug}
                role="note"
                className={`aqua-glass aqua-ficha pointer-events-none absolute inset-x-1 z-40 rounded-2xl p-3.5 ${
                  emBaixo ? "bottom-1" : "top-1"
                }`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-sm font-bold text-foreground">
                    {seat.hired ? seat.nome : "Cadeira vazia"}
                  </span>
                  <span
                    className={`text-[0.62rem] font-semibold ${status.live ? "text-brand-strong" : "text-foreground-subtle"}`}
                  >
                    {estadoDoNo(seat, status).texto}
                  </span>
                </span>
                <span className="mt-0.5 block text-[0.62rem] font-semibold tracking-[0.14em] text-brand-strong uppercase">
                  {seat.cargo}
                </span>
                <span className="mt-2 block text-[0.72rem] leading-relaxed text-foreground-muted">
                  <span className="font-semibold text-foreground">Função: </span>
                  {seat.funcao}
                </span>
                <span className="mt-1.5 block text-[0.72rem] leading-relaxed text-foreground-muted">
                  <span className="font-semibold text-foreground">Por que existe: </span>
                  {seat.motivo}
                </span>
                <span className="mt-1.5 block text-[0.72rem] leading-relaxed text-foreground-muted">
                  <span className="font-semibold text-foreground">Agora: </span>
                  {status.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Bandeja "Esperando alguém": recolhida numa barra; abre por cima do palco. */}
        <div className="mt-3">
          <BandejaDeTrabalho
            bandeja={bandeja}
            nomes={nomesDoTime}
            isDemo={data.isDemo}
            compacta={variante === "sala"}
          />
        </div>

        {/* Base em vidro fosco: o "pé" da projeção (só na lente completa; na sala, o chat assume). */}
        <footer className={variante === "sala" ? "hidden" : "aqua-glass mt-3 rounded-2xl px-3.5 py-3"}>
          <div className="flex items-baseline justify-between gap-2">
            <h4 className="text-[0.6rem] font-bold tracking-[0.18em] text-foreground-subtle uppercase">
              {demo ? "Acontecendo agora" : "Últimas atividades"}
            </h4>
            <p className="text-[0.6rem] text-foreground-subtle tabular-nums">
              {plural(tarefasAbertas, "tarefa aberta", "tarefas abertas")} · {demandasPendentes} na fila
            </p>
          </div>
          {demo ? (
            <FeedDoDemo nomes={nomesDoTime} />
          ) : ultimas.length === 0 ? (
            <p className="mt-2 text-[0.7rem] leading-snug text-foreground-muted">
              Silêncio na rede. A primeira ação registrada acende as sinapses.
            </p>
          ) : (
            <ol className="mt-2 flex flex-col divide-y divide-[rgb(11_11_12/0.05)]">
              {ultimas.map((a) => (
                <li key={a.id} className="grid grid-cols-[4.6rem_minmax(0,1fr)] items-baseline gap-2 py-1.5">
                  <span className="text-[0.62rem] text-foreground-subtle tabular-nums">
                    {dateTimeShort.format(new Date(a.at))}
                  </span>
                  <span className="truncate text-[0.7rem] leading-snug text-foreground" title={a.summary}>
                    {a.summary}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </footer>
      </div>
    </section>
  );
}
