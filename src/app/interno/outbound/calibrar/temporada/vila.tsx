"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import {
  acoesDoAlvo,
  CHAMADO_DA_ACUSACAO,
  alvosDaVila,
  construcoesFeitas,
  dadosDoPalco,
  explicacaoDoErro,
  formatarKg,
  gentesECoisas,
  kgDoados,
  marcadorDoAlvo,
  moradoresPresentes,
  nomeDoMorador,
  pistasDoCaso,
  podeAcusar,
  preencherSemSobra,
  progressoDaPlatina,
  situacaoDasMissoes,
  tentativasDoCaso,
  valoresDaTemporada,
  type AcaoNaVila,
  type AlvoDaVila,
  type MarcadorDoAlvo,
  type ModeloDoTema,
  type PistaNoCaderno,
  type SituacaoDaMissao,
} from "@/lib/outbound/temporada";
import { cn } from "@/lib/utils/cn";
import { carregarPalco, temWebGL } from "./cinema";
import { FOCO, useMovimentoReduzido } from "./comum";
import { Arte } from "./efeitos";
import { JanelaDaTemporada } from "./janela";
import type { Temporada } from "./motor-cliente";
import { Diorama3D, type Diorama, type RefDaVila } from "./mundo3d";
import v from "./vila.module.css";

/**
 * JOGO DA VILA na tela (docs/TEMPORADAS.md): a janela grande do mundo com
 * abas. Na VILA, tudo responde ao mouse (etiqueta, realce, clique, balão) e a
 * lista ao lado faz o mesmo pelo teclado; o CADERNO é o quadro de cortiça do
 * caso (suspeitos, pistas, barbante, acusação); MISSÕES e TROFÉUS mostram o
 * andamento. As regras vêm de temporada/jogo.ts; aqui nada lê nem muda nota.
 */

export type AbaDaVila = "vila" | "caderno" | "missoes" | "trofeus";

const SINAL: Record<MarcadorDoAlvo, { texto: string; nome: string }> = {
  pista: { texto: "", nome: "pista esperando aqui" },
  entregar: { texto: "!", nome: "missão pronta para entregar" },
  missao: { texto: "?", nome: "tem missão" },
  novo: { texto: "!", nome: "novidade" },
};

function Lupa({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" className={className} aria-hidden focusable="false">
      <circle cx="8.5" cy="8.5" r="5" fill="none" stroke="currentColor" strokeWidth="2.2" />
      <path d="M12.4 12.4L17 17" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}

const ICONE_DA_PISTA: Record<string, string> = {
  objeto: "M5 7l5-3 5 3v6l-5 3-5-3zM5 7l5 3 5-3M10 10v6",
  testemunho: "M4 5h12v8H9l-3 3v-3H4z",
  documento: "M6 3h6l3 3v11H6zM12 3v3h3M8 10h5M8 13h5",
  foto: "M3 6h14v10H3zM7 6l1-2h4l1 2M10 9a2.5 2.5 0 100 5 2.5 2.5 0 000-5z",
  pegada:
    "M7 4a1.6 2.4 0 100 4.8A1.6 2.4 0 007 4zM12.500 3.500a1.500 2.200 0 100 4.400 1.500 2.200 0 000-4.400zM6 12c0-2 8-2 8 0s-1 5-4 5-4-3-4-5z",
};

/* ─── As contas da tela: o jogo de agora ──────────────────────────────────── */

function useJogo(temporada: Temporada, fechadas: number, total: number) {
  const { estado, carregado, nome } = temporada;
  const { tema, artes } = carregado;
  // As reescritas como estavam quando a janela abriu (o lote não anda com ela aberta).
  const [lote] = useState(() => temporada.contagem());
  return useMemo(() => {
    const base = { fechadas, total, reescritas: lote.reescritas };
    const valores = valoresDaTemporada(estado, tema, {
      nome,
      total,
      ...(tema.doacao ? { kg: formatarKg(kgDoados(lote, tema)) } : {}),
    });
    const feitas = new Set(construcoesFeitas(estado, base, tema).map((c) => c.id));
    const moradores = moradoresPresentes(estado, base, tema);
    const presentes = new Set(moradores.map((x) => x.id));
    const nomes = Object.fromEntries(moradores.map((x) => [x.id, nomeDoMorador(x, valores)]));
    const comBarras = new Set(moradores.filter((x) => tema.mundo?.necessidades && x.necessidades).map((x) => x.id));
    const alvos = alvosDaVila(estado, base, tema, { feitas, presentes, nomes });
    const acoes = new Map<string, AcaoNaVila[]>();
    for (const alvo of alvos) {
      acoes.set(alvo.ref, acoesDoAlvo(alvo.ref, estado, base, tema, { comBarras: comBarras.has(alvo.ref) }));
    }
    const pistas = pistasDoCaso(estado, base, tema);
    const naVila = pistas.filter((p) => p.liberada && !p.achada && p.pista.onde);
    const aqui = gentesECoisas(estado, base, tema);
    // Os objetos das pistas que esperam na vila entram como adereços (somem quando ela pega).
    const aderecos = new Set([...aqui.aderecos, ...naVila.map((p) => `pista-${p.pista.id}`)]);
    return {
      base,
      valores,
      feitas,
      presentes,
      nomes,
      alvos,
      acoes,
      pistas,
      naVila,
      missoes: situacaoDasMissoes(estado, base, tema),
      platina: progressoDaPlatina(estado, tema),
      gente: { personagens: aqui.personagens, aderecos, moradores: presentes, construcoes: feitas },
      podeAcusar: podeAcusar(estado, base, tema),
      artes,
    };
  }, [estado, tema, artes, nome, fechadas, total, lote]);
}
type Jogo = ReturnType<typeof useJogo>;

/** O caso visto de fora da janela (faixa e tela final): pistas esperando na vila, e se já dá para acusar. */
export function situacaoDoCaso(
  temporada: Temporada,
  fechadas: number,
  total: number,
): { esperando: number; podeAcusar: boolean; resolvido: boolean } {
  const { estado, carregado } = temporada;
  const tema = carregado.tema;
  if (!tema.caso) return { esperando: 0, podeAcusar: false, resolvido: false };
  const base = { fechadas, total, reescritas: temporada.contagem().reescritas };
  return {
    esperando: pistasDoCaso(estado, base, tema).filter((p) => p.liberada && !p.achada && p.pista.onde).length,
    podeAcusar: podeAcusar(estado, base, tema),
    resolvido: Boolean(estado.jogo.caso.resolvido),
  };
}

/* ─── A conversa com uma coisa da vila ────────────────────────────────────── */

type Conversa =
  | { tipo: "menu"; ref: RefDaVila; alvo: AlvoDaVila; acoes: AcaoNaVila[] }
  | {
      tipo: "fala";
      ref: RefDaVila;
      alvo: AlvoDaVila;
      quem: string;
      falas: string[];
      i: number;
      /** O botão do fim (aceitar a missão), além de fechar. */
      aceitar?: { missao: string; rotulo: string };
      /** A interação que fica vista quando ela chega à última fala. */
      ver?: string;
    };

interface Aviso {
  id: number;
  texto: string;
  ouro?: boolean;
}

function BalaoDaConversa({
  conversa,
  cor,
  fixo,
  aoEscolher,
  aoAvancar,
  aoAceitar,
  aoFechar,
}: {
  conversa: Conversa;
  cor: string;
  /** Sem a vila 3D por baixo (vista 2D): o balão fica parado no painel. */
  fixo: boolean;
  aoEscolher: (acao: AcaoNaVila) => void;
  aoAvancar: () => void;
  aoAceitar: (missao: string) => void;
  aoFechar: () => void;
}) {
  const primeiro = useRef<HTMLButtonElement>(null);
  const chave = conversa.tipo === "fala" ? `${conversa.alvo.ref}-${conversa.i}-${conversa.falas.length}` : "menu";
  // O foco acompanha a conversa: quem usa o teclado segue de fala em fala sem procurar o botão.
  useEffect(() => {
    primeiro.current?.focus({ preventScroll: true });
  }, [chave]);
  const ultima = conversa.tipo === "fala" && conversa.i >= conversa.falas.length - 1;
  return (
    <div
      role="group"
      aria-label={conversa.alvo.nome}
      data-balao={conversa.alvo.ref}
      className={cn(v.balao, fixo && v.balaoFixo)}
    >
      <p className={v.quem} style={{ color: cor }}>
        {conversa.tipo === "fala" ? conversa.quem : conversa.alvo.nome}
      </p>
      {conversa.tipo === "fala" ? (
        <p key={conversa.i} aria-live="polite" data-fala="" className={v.fala}>
          {conversa.falas[conversa.i]}
        </p>
      ) : conversa.alvo.papel ? (
        <p className="mt-0.5 text-xs text-[#6f5a2e]">{conversa.alvo.papel}</p>
      ) : null}
      <div className={cn(v.botoes, conversa.tipo === "menu" && conversa.acoes.length > 4 && v.botoesDoMenu)}>
        {conversa.tipo === "menu" ? (
          conversa.acoes.map((acao, i) => (
            <button
              key={acao.id}
              ref={i === 0 ? primeiro : undefined}
              type="button"
              data-interacao={acao.id}
              onClick={() => aoEscolher(acao)}
              className={cn(v.botao, i === 0 && v.botaoCheio, FOCO)}
              style={i === 0 ? { background: cor } : { color: cor }}
            >
              {acao.tipo === "pista" ? <Lupa className="size-3.5" /> : null}
              {acao.rotulo}
            </button>
          ))
        ) : (
          <>
            {ultima && conversa.aceitar ? (
              <button
                ref={primeiro}
                type="button"
                data-aceitar-missao={conversa.aceitar.missao}
                onClick={() => conversa.aceitar && aoAceitar(conversa.aceitar.missao)}
                className={cn(v.botao, v.botaoCheio, FOCO)}
                style={{ background: cor }}
              >
                {conversa.aceitar.rotulo}
              </button>
            ) : null}
            <button
              ref={ultima && conversa.aceitar ? undefined : primeiro}
              type="button"
              data-balao-seguir=""
              onClick={ultima ? aoFechar : aoAvancar}
              className={cn(v.botao, !(ultima && conversa.aceitar) && v.botaoCheio, FOCO)}
              style={ultima && conversa.aceitar ? { color: cor } : { background: cor }}
            >
              {ultima ? (conversa.aceitar ? "Agora não" : "Fechar") : "Continuar"}
            </button>
            {conversa.falas.length > 1 ? (
              <span className={v.passos}>
                {conversa.i + 1} de {conversa.falas.length}
              </span>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

/* ─── A aba da vila: o diorama que responde e a lista ao lado ─────────────── */

function AbaDaVilaEm3D({
  temporada,
  jogo,
  em3d,
  corpoEm2D,
  aoFalhar,
  aoAchar,
  aoAvisar,
  festa,
  aoFestejar,
  nome,
}: {
  temporada: Temporada;
  jogo: Jogo;
  em3d: boolean;
  /** A vista 2D de sempre (a janela antiga), para quando não há 3D ou ela prefere. */
  corpoEm2D: ReactNode;
  aoFalhar: () => void;
  /** Achou uma pista: o cartão dela aparece e voa para o caderno. */
  aoAchar: (pista: PistaNoCaderno["pista"]) => void;
  aoAvisar: (texto: string, ouro?: boolean) => void;
  /** A platina acabou de sair: a vila comemora. */
  festa: number;
  aoFestejar: () => void;
  nome: string;
}) {
  const reduzido = useMovimentoReduzido();
  const { estado, carregado, cores } = temporada;
  const { tema, artes } = carregado;
  const [conversa, setConversa] = useState<Conversa | null>(null);
  const [apontado, setApontado] = useState<RefDaVila | undefined>(undefined);
  const dioramaRef = useRef<Diorama | null>(null);
  const [pronto, setPronto] = useState(false);
  const ancoras = useRef(new Map<string, { ref: RefDaVila; el: HTMLElement; balao?: boolean }>());
  const areaDoBalao = useRef<HTMLDivElement>(null);

  // A cena 3D é montada com a vila de agora; quem entra e sai depois chega por `presentes`, sem remontar.
  // Só remonta quando nasce uma coisa que não cabe na ilha montada: aí a ilha cresce com ela.
  const montar = () =>
    dadosDoPalco({
      tema,
      artes,
      casa: estado.casa,
      feitas: jogo.feitas,
      presentes: jogo.presentes,
      nomes: jogo.nomes,
      festa: [cores.acento, cores.suave],
      personagens: jogo.gente.personagens,
      aderecos: jogo.gente.aderecos,
      // Todas as pistas com objeto próprio: cada uma aparece quando é liberada e some quando ela pega.
      pistas: (tema.caso?.pistas ?? []).flatMap((p) =>
        p.modelo && p.onde ? [{ id: p.id, modelo: p.modelo, onde: p.onde }] : [],
      ),
    });
  const [cena, setCena] = useState(() => ({ versao: 0, dados: montar() }));
  const dados = cena.dados;
  const remontar = () => setCena((c) => (c.versao >= 12 ? c : { versao: c.versao + 1, dados: montar() }));

  const alvoDe = useCallback((ref: string) => jogo.alvos.find((a) => a.ref === ref), [jogo.alvos]);
  const texto = useCallback(
    (bruto: string, alvo: AlvoDaVila) => preencherSemSobra(bruto, { ...jogo.valores, alvo: alvo.nome }),
    [jogo.valores],
  );

  /** Reposiciona tudo o que está ancorado na vila (chamado pelo motor depois de cada quadro). */
  const reposicionar = useCallback(() => {
    const d = dioramaRef.current;
    if (!d) return;
    for (const { ref, el, balao } of ancoras.current.values()) {
      const p = d.projetar(ref);
      if (balao && !p) {
        // Quem fala saiu de cena (ou ainda está chegando): o balão espera no pé da vila, sem sumir.
        const caixa = el.parentElement?.getBoundingClientRect();
        el.style.visibility = "visible";
        el.style.transform = `translate(${(caixa?.width ?? 0) / 2}px, ${(caixa?.height ?? 0) - 16}px)`;
        (el.firstElementChild as HTMLElement | null)?.style.setProperty("--desvio", "0px");
        continue;
      }
      if (!p || (!p.visivel && !balao)) {
        el.style.visibility = "hidden";
        continue;
      }
      el.style.visibility = "visible";
      if (balao) {
        // O balão nunca sai do quadro: desliza para dentro e a cauda continua apontando para quem fala.
        const caixa = el.parentElement?.getBoundingClientRect();
        const filho = el.firstElementChild as HTMLElement | null;
        const largura = filho?.offsetWidth ?? 0;
        const alto = filho?.offsetHeight ?? 0;
        const x = Math.max(12, Math.min((caixa?.width ?? 0) - 12, p.x));
        const dentro = Math.max(largura / 2 + 10, Math.min((caixa?.width ?? 0) - largura / 2 - 10, x));
        const y = Math.max(alto + 22, Math.min((caixa?.height ?? 0) - 8, p.y));
        el.style.transform = `translate(${dentro}px, ${y}px)`;
        filho?.style.setProperty("--desvio", `${Math.round(dentro - x)}px`);
      } else {
        el.style.transform = `translate(${p.x}px, ${p.y}px)`;
      }
    }
  }, []);
  const ancorar = useCallback(
    (chave: string, ref: RefDaVila, balao = false) =>
      (el: HTMLElement | null) => {
        if (el) ancoras.current.set(chave, { ref, el, ...(balao ? { balao } : {}) });
        else ancoras.current.delete(chave);
      },
    [],
  );

  // De onde ela abriu a conversa (um botão da lista, a vila): o foco volta para lá quando a conversa fecha.
  // Sem isso o foco caía no <body>, e o Esc e o Tab deixavam de valer dentro da janela.
  const voltarPara = useRef<HTMLElement | null>(null);
  const fechar = useCallback(() => {
    setConversa(null);
    dioramaRef.current?.focar(undefined);
    const alvo = voltarPara.current;
    window.setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return;
      const destino =
        alvo && document.contains(alvo)
          ? alvo
          : areaDoBalao.current?.querySelector<HTMLElement>("[data-diorama-3d], [data-lista-da-vila] button");
      destino?.focus({ preventScroll: true });
    }, 0);
  }, []);

  /** Faz uma interação: o gesto, o efeito, a fala no balão e o que ela muda no jogo. */
  const executar = useCallback(
    (ref: RefDaVila, alvo: AlvoDaVila, acao: AcaoNaVila) => {
      const d = dioramaRef.current;
      const i = acao.interacao;
      const quem = i?.quem ? texto(i.quem, alvo) : alvo.nome;
      const gesto = () => {
        d?.gesto(ref, i?.gesto ?? (alvo.tipo === "construcao" ? "crescer" : "pular"));
        if (i?.efeito) d?.efeito(ref, i.efeito);
      };
      const comemorar = (r: ReturnType<Temporada["jogar"]>) => {
        for (const f of r.novas) aoAvisar(`Figurinha nova: ${f.nome}`);
        for (const id of r.jogo?.trofeus ?? []) {
          const t = tema.trofeus?.itens.find((x) => x.id === id);
          if (t) aoAvisar(`Troféu: ${t.titulo}`, true);
        }
        for (const id of r.jogo?.pistas ?? []) {
          const p = tema.caso?.pistas.find((x) => x.id === id);
          if (p) aoAchar(p);
        }
      };
      if (acao.tipo === "pista" && acao.pista) {
        const pista = tema.caso?.pistas.find((p) => p.id === acao.pista);
        d?.gesto(ref, "tremer");
        d?.efeito(ref, "brilho");
        comemorar(temporada.jogar({ tipo: "pista", id: acao.pista }));
        if (pista?.fala)
          setConversa({
            tipo: "fala",
            ref,
            alvo,
            // Quem conta a pista pode não ser o lugar onde ela está (uma testemunha ao lado do terreno).
            quem: pista.quem ? texto(pista.quem, alvo) : alvo.nome,
            falas: [texto(pista.fala, alvo)],
            i: 0,
          });
        else setConversa(null);
        return;
      }
      if (acao.tipo === "missao" && acao.missao) {
        const s = jogo.missoes.find((x) => x.missao.id === acao.missao?.id);
        if (!s) return;
        const m = s.missao;
        if (acao.missao.fase === "disponivel") {
          gesto();
          setConversa({
            tipo: "fala",
            ref,
            alvo,
            quem,
            falas: m.pedido.map((f) => texto(f, alvo)),
            i: 0,
            aceitar: { missao: m.id, rotulo: m.aceitar ?? "Aceitar" },
          });
        } else if (acao.missao.fase === "cumprida") {
          d?.gesto(ref, "pular");
          d?.efeito(ref, "confete");
          comemorar(temporada.jogar({ tipo: "entregar", missao: m.id }));
          aoAvisar(`Missão cumprida: ${m.titulo}`, true);
          setConversa({ tipo: "fala", ref, alvo, quem, falas: m.feita.map((f) => texto(f, alvo)), i: 0 });
        } else {
          const andamento = preencherSemSobra(m.andamento ?? "{feito} de {total}", { feito: s.feito, total: s.total });
          const falas =
            acao.missao.fase === "entregue" ? [texto(m.feita[m.feita.length - 1] ?? "", alvo)] : [andamento];
          setConversa({ tipo: "fala", ref, alvo, quem, falas, i: 0 });
        }
        return;
      }
      if (acao.tipo === "carinho" || acao.tipo === "racao") {
        d?.gesto(ref, "pular");
        d?.efeito(ref, "coracoes");
        const r = temporada.reagir(
          acao.tipo === "carinho" ? { tipo: "carinho", morador: alvo.ref } : { tipo: "alimentou" },
          null,
        );
        comemorar(r);
        const dita = r.fala || (i?.falas?.[0] ? texto(i.falas[0], alvo) : "");
        if (dita) setConversa({ tipo: "fala", ref, alvo, quem, falas: [dita], i: 0 });
        else setConversa(null);
        return;
      }
      // Fala: um clique, uma fala. Já vista e sem `roda`, fica só a última.
      const todas = (i?.falas ?? []).map((f) => texto(f, alvo));
      const falas = acao.vista && i?.repete !== "roda" ? todas.slice(-1) : todas;
      if (falas.length === 0) return;
      gesto();
      setConversa({ tipo: "fala", ref, alvo, quem, falas, i: 0, ...(falas.length > 1 ? { ver: acao.id } : {}) });
      // Com uma fala só, ela já viu a interação inteira.
      if (falas.length === 1) {
        comemorar(
          temporada.jogar({
            tipo: "viu",
            alvo: alvo.ref,
            interacao: acao.id,
            ...(ref.indice !== undefined ? { enfeite: ref.indice } : {}),
          }),
        );
      }
    },
    [temporada, tema, jogo.missoes, texto, aoAchar, aoAvisar],
  );

  // Pela lista, cada clique num tipo de enfeite vai para o PRÓXIMO deles (é assim que o teclado acha
  // "três flores diferentes"): a câmera chega nele e ele conta como clicado.
  const proximoEnfeite = useRef(new Map<string, number>());
  const daVez = useCallback(
    (alvo: AlvoDaVila): RefDaVila => {
      if (alvo.tipo !== "enfeite") return { ref: alvo.ref };
      const modelo = alvo.ref.slice("enfeite:".length);
      // Os que estão na vila de agora (pelo número de cada um); sem a cena 3D, os que o tema pede.
      const naVila = dioramaRef.current?.enfeitesDe(modelo) ?? [];
      const numeros =
        naVila.length > 0
          ? naVila
          : Array.from(
              {
                length: (tema.mundo?.decoracao ?? [])
                  .filter((d) => d.modelo === modelo)
                  .reduce((n, d) => n + d.quantidade, 0),
              },
              (_, i) => i,
            );
      const vez = proximoEnfeite.current.get(modelo) ?? 0;
      proximoEnfeite.current.set(modelo, vez + 1);
      const indice = numeros[vez % Math.max(1, numeros.length)] ?? 0;
      return { ref: alvo.ref, indice };
    },
    [tema],
  );

  /** Clique numa coisa: a câmera chega perto; com uma interação só ela acontece, com mais abre o menu. */
  const abrir = useCallback(
    (ref: RefDaVila) => {
      const foco = document.activeElement;
      if (foco instanceof HTMLElement && foco !== document.body && !foco.closest("[data-balao]")) {
        voltarPara.current = foco;
      }
      const alvo = alvoDe(ref.ref);
      const acoes = jogo.acoes.get(ref.ref) ?? [];
      if (!alvo || acoes.length === 0) return;
      dioramaRef.current?.focar(ref);
      // Enfeite clicado conta para a missão de achar vários, mesmo sem ela ler a fala.
      if (ref.indice !== undefined && ref.ref.startsWith("enfeite:")) {
        temporada.jogar({ tipo: "enfeite", modelo: ref.ref.slice("enfeite:".length), indice: ref.indice });
      }
      if (acoes.length === 1 && acoes[0]) executar(ref, alvo, acoes[0]);
      else setConversa({ tipo: "menu", ref, alvo, acoes });
    },
    [alvoDe, jogo.acoes, executar, temporada],
  );

  const avancar = () => {
    if (!conversa || conversa.tipo !== "fala") return;
    const i = conversa.i + 1;
    // Chegou à última fala: a interação está vista.
    const viu = i >= conversa.falas.length - 1 ? conversa.ver : undefined;
    const { ver: _vista, ...resto } = conversa;
    setConversa(viu ? { ...resto, i } : { ...conversa, i });
    if (!viu) return;
    const r = temporada.jogar({
      tipo: "viu",
      alvo: conversa.alvo.ref,
      interacao: viu,
      ...(conversa.ref.indice !== undefined ? { enfeite: conversa.ref.indice } : {}),
    });
    for (const f of r.novas) aoAvisar(`Figurinha nova: ${f.nome}`);
    for (const t of r.jogo?.trofeus ?? []) {
      const trofeu = tema.trofeus?.itens.find((x) => x.id === t);
      if (trofeu) aoAvisar(`Troféu: ${trofeu.titulo}`, true);
    }
    for (const p of r.jogo?.pistas ?? []) {
      const pista = tema.caso?.pistas.find((x) => x.id === p);
      if (pista) aoAchar(pista);
    }
  };
  const aceitar = (missao: string) => {
    const r = temporada.jogar({ tipo: "aceitar", missao });
    const m = tema.missoes?.itens.find((x) => x.id === missao);
    if (m) aoAvisar(`Missão aceita: ${m.titulo}`);
    for (const t of r.jogo?.trofeus ?? []) {
      const trofeu = tema.trofeus?.itens.find((x) => x.id === t);
      if (trofeu) aoAvisar(`Troféu: ${trofeu.titulo}`, true);
    }
    if (conversa) dioramaRef.current?.gesto(conversa.ref, "pular");
    fechar();
  };

  // A platina saiu: fogos sobre a vila e todo mundo pulando.
  useEffect(() => {
    if (festa === 0 || !pronto) return;
    dioramaRef.current?.festejar();
    aoFestejar();
    // Uma festa por platina: quem zera o pedido é quem o fez.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [festa, pronto]);

  const apontadoAlvo = apontado ? alvoDe(apontado.ref) : undefined;
  const verboDoApontado = apontado ? (jogo.acoes.get(apontado.ref) ?? [])[0]?.rotulo : undefined;
  const grupos: Array<{ titulo: string; tipo: AlvoDaVila["tipo"] }> = [
    { titulo: "Gente", tipo: "personagem" },
    { titulo: "Moradores", tipo: "morador" },
    { titulo: "Construções", tipo: "construcao" },
    { titulo: "Coisas", tipo: "adereco" },
    { titulo: "Enfeites", tipo: "enfeite" },
  ];
  const marcados = jogo.alvos.flatMap((a) => {
    const marcador = marcadorDoAlvo(jogo.acoes.get(a.ref) ?? []);
    return marcador ? [{ alvo: a, marcador }] : [];
  });
  const sinalDe = (marcador: MarcadorDoAlvo) =>
    marcador === "pista"
      ? "#1f2a44"
      : marcador === "entregar"
        ? "#f5b400"
        : marcador === "missao"
          ? cores.acento
          : "#8a857a";

  const lista = (
    <div className={v.painel} data-lista-da-vila="">
      {/* Sem a vila 3D por baixo, a conversa fica aqui, parada. */}
      {conversa && !em3d ? (
        <BalaoDaConversa
          conversa={conversa}
          cor={cores.acento}
          fixo
          aoEscolher={(acao) => executar(conversa.ref, conversa.alvo, acao)}
          aoAvancar={avancar}
          aoAceitar={aceitar}
          aoFechar={fechar}
        />
      ) : null}
      {grupos.map((g) => {
        const doGrupo = jogo.alvos.filter((a) => a.tipo === g.tipo);
        if (doGrupo.length === 0) return null;
        return (
          <section key={g.tipo} aria-label={g.titulo}>
            <h3 className={v.grupo} style={{ color: cores.acento }}>
              {g.titulo}
            </h3>
            <ul className="mt-1 flex flex-col">
              {doGrupo.map((alvo) => {
                const acoes = jogo.acoes.get(alvo.ref) ?? [];
                const marcador = marcadorDoAlvo(acoes);
                const ref: RefDaVila = { ref: alvo.ref };
                return (
                  <li
                    key={alvo.ref}
                    data-vila-alvo={alvo.ref}
                    {...(marcador ? { "data-vila-marcador": marcador } : {})}
                    className={cn(
                      v.alvo,
                      (apontado?.ref === alvo.ref || conversa?.alvo.ref === alvo.ref) && v.alvoAceso,
                    )}
                    onMouseEnter={() => dioramaRef.current?.realcar(ref)}
                    onMouseLeave={() => dioramaRef.current?.realcar(undefined)}
                  >
                    <span className={v.alvoNome}>
                      {marcador ? (
                        <span
                          className={v.sinal}
                          style={{ background: sinalDe(marcador) }}
                          title={SINAL[marcador].nome}
                        >
                          {marcador === "pista" ? <Lupa className="size-2.5" /> : SINAL[marcador].texto}
                          <span className="sr-only">{SINAL[marcador].nome}</span>
                        </span>
                      ) : null}
                      {/* O nome faz o mesmo que clicar na coisa lá na vila: a câmera chega perto e a conversa abre. */}
                      <button
                        type="button"
                        data-vila-abrir={alvo.ref}
                        {...(alvo.tipo === "construcao" ? { "data-construcao-3d": alvo.ref } : {})}
                        onClick={() => abrir(daVez(alvo))}
                        className={cn("min-w-0 rounded text-left hover:underline", FOCO)}
                      >
                        {alvo.nome}
                      </button>
                      {alvo.papel ? (
                        <span className="text-[0.7rem] font-medium text-foreground-muted">{alvo.papel}</span>
                      ) : null}
                    </span>
                    <span className={v.verbos}>
                      {acoes.map((acao) => (
                        <button
                          key={acao.id}
                          type="button"
                          data-interacao={acao.id}
                          data-tipo={acao.tipo}
                          {...(acao.vista ? { "data-vista": "" } : {})}
                          {...(acao.missao ? { "data-fase": acao.missao.fase } : {})}
                          onClick={() => {
                            const qual = daVez(alvo);
                            dioramaRef.current?.focar(qual);
                            if (qual.indice !== undefined) {
                              temporada.jogar({
                                tipo: "enfeite",
                                modelo: alvo.ref.slice("enfeite:".length),
                                indice: qual.indice,
                              });
                            }
                            executar(qual, alvo, acao);
                          }}
                          className={cn(v.verbo, acao.vista && v.verboVisto, FOCO)}
                          style={{ background: cores.suave, color: cores.acento }}
                        >
                          {acao.rotulo}
                          {acao.vista ? <span className="sr-only"> (já visto)</span> : null}
                        </button>
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );

  if (!em3d) {
    return (
      <div data-vila-em="2d">
        {corpoEm2D}
        {jogo.alvos.length > 0 ? <div className="border-t border-border">{lista}</div> : null}
      </div>
    );
  }
  return (
    <div
      data-vila-em="3d"
      className="grid min-h-0 lg:grid-cols-[minmax(0,1fr)_19rem]"
      onKeyDown={(e) => {
        // Esc fecha primeiro a conversa (e a câmera volta); só depois a janela.
        if (e.key === "Escape" && conversa) {
          e.stopPropagation();
          e.preventDefault();
          fechar();
        }
      }}
    >
      <div ref={areaDoBalao} className="relative min-w-0">
        <Diorama3D
          key={cena.versao}
          dados={dados}
          aoNaoCaber={remontar}
          rotulo={`${nome} em 3D: arraste ou use as setas para girar, mais e menos para aproximar, zero para ver tudo. A lista ao lado tem tudo o que dá para fazer.`}
          parado={reduzido}
          cor={cores.acento}
          presentes={jogo.gente}
          aoPronto={(d) => {
            dioramaRef.current = d;
            setPronto(Boolean(d));
            // A cena foi refeita no meio de uma conversa (nasceu uma construção que não cabia na ilha): a
            // câmera volta para quem fala, senão a vila girava sozinha e o balão ia junto.
            if (d && conversa) d.focar(conversa.ref);
          }}
          aoApontar={setApontado}
          aoClicar={(ref) => (ref ? abrir(ref) : conversa ? fechar() : undefined)}
          aoDesenhar={reposicionar}
          aoFalhar={aoFalhar}
        >
          {/* Marcadores: visíveis de longe, somem quando não há nada novo. */}
          {marcados.map(({ alvo, marcador }) => (
            <div key={alvo.ref} ref={ancorar(`m-${alvo.ref}`, { ref: alvo.ref })} className={v.ancora} aria-hidden>
              <span
                data-marcador={marcador}
                className={cn(
                  v.marcador,
                  marcador === "novo" && v.marcadorNovo,
                  marcador === "entregar" && v.marcadorEntregar,
                  marcador === "pista" && v.marcadorPista,
                )}
                style={marcador === "missao" ? { background: cores.acento } : undefined}
              >
                {marcador === "pista" ? <Lupa className="size-3.5" /> : SINAL[marcador].texto}
              </span>
            </div>
          ))}
          {apontado && apontadoAlvo && !conversa ? (
            <div ref={ancorar("etiqueta", apontado)} className={v.ancora} aria-hidden>
              <span key={`${apontado.ref}-${apontado.indice ?? ""}`} data-etiqueta="" className={v.etiqueta}>
                {apontadoAlvo.nome}
                {apontadoAlvo.papel ? <span className={v.etiquetaPapel}>{apontadoAlvo.papel}</span> : null}
                {verboDoApontado ? <span className={v.etiquetaVerbo}>· {verboDoApontado}</span> : null}
              </span>
            </div>
          ) : null}
          {conversa ? (
            <div ref={ancorar("balao", conversa.ref, true)} className={v.ancora} style={{ zIndex: 3 }}>
              <BalaoDaConversa
                conversa={conversa}
                cor={cores.acento}
                fixo={false}
                aoEscolher={(acao) => executar(conversa.ref, conversa.alvo, acao)}
                aoAvancar={avancar}
                aoAceitar={aceitar}
                aoFechar={fechar}
              />
            </div>
          ) : null}
          {conversa ? (
            <p data-diorama-foco="" className={v.foco}>
              <span>{conversa.alvo.nome}</span>
              <button type="button" onClick={fechar} className={cn(v.focoBotao, FOCO)}>
                Ver tudo
              </button>
            </p>
          ) : null}
        </Diorama3D>
        <p className="px-4 py-2 text-[0.72rem] leading-snug text-foreground-muted">
          Passe o mouse e clique em qualquer coisa da vila. Arraste para girar e role para aproximar.
        </p>
      </div>
      {/* A lista tem a altura da vila e rola por dentro (a janela não cresce com ela). */}
      <div className="relative min-h-0 border-t border-border lg:border-t-0 lg:border-l">
        <div className="max-h-[50dvh] overflow-y-auto lg:absolute lg:inset-0 lg:max-h-none">{lista}</div>
      </div>
    </div>
  );
}

/* ─── O caderno do caso ───────────────────────────────────────────────────── */

const retratosProntos = new Map<string, string>();

/** Os retratos dos suspeitos: cada modelo fotografado uma vez (só com o caderno na tela, sem diorama nem cutscene). */
function useRetratos(modelos: Record<string, ModeloDoTema>, pode: boolean): Record<string, string> {
  const [fotos, setFotos] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      Object.keys(modelos).flatMap((id) => (retratosProntos.has(id) ? [[id, retratosProntos.get(id) as string]] : [])),
    ),
  );
  const faltam = Object.keys(modelos).filter((id) => !retratosProntos.has(id));
  const chave = faltam.join(",");
  useEffect(() => {
    if (!pode || faltam.length === 0 || !temWebGL()) return;
    let vivo = true;
    void carregarPalco()
      .then((motor) => {
        if (!vivo) return;
        const novas = motor.fotografarModelos(
          Object.fromEntries(faltam.map((id) => [id, modelos[id] as ModeloDoTema])),
        );
        for (const [id, url] of Object.entries(novas)) retratosProntos.set(id, url);
        setFotos((f) => ({ ...f, ...novas }));
      })
      .catch(() => {
        // Sem retrato: fica a arte ou a inicial.
      });
    return () => {
      vivo = false;
    };
    // Só quando muda o que falta fotografar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave, pode]);
  return fotos;
}

function Caderno({
  temporada,
  jogo,
  aoAvisar,
  pistaNova,
}: {
  temporada: Temporada;
  jogo: Jogo;
  aoAvisar: (texto: string, ouro?: boolean) => void;
  /** A pista que acabou de entrar (para ela chegar pulando). */
  pistaNova: string | null;
}) {
  const { estado, carregado, cores } = temporada;
  const { tema, artes } = carregado;
  const caso = tema.caso;
  const reduzido = useMovimentoReduzido();
  const [armada, setArmada] = useState<string | null>(null);
  const [acusando, setAcusando] = useState<null | { escolha: string | null }>(null);
  const [veredito, setVeredito] = useState<null | { certo: boolean; suspeito: string }>(null);
  const quadro = useRef<HTMLDivElement>(null);
  const [fios, setFios] = useState<Array<{ chave: string; d: string }>>([]);
  const modelos = useMemo(() => {
    const m: Record<string, ModeloDoTema> = {};
    for (const s of caso?.suspeitos ?? []) {
      const id = s.modelo ?? tema.mundo?.personagens?.find((p) => p.id === s.personagem)?.modelo;
      if (id && tema.modelos?.[id]) m[id] = tema.modelos[id];
    }
    const daVitima = caso?.vitima?.modelo;
    if (daVitima && tema.modelos?.[daVitima]) m[daVitima] = tema.modelos[daVitima];
    return m;
  }, [caso, tema]);
  const retratos = useRetratos(modelos, !temporada.cinema);
  const marcas = estado.jogo.caso.marcas;
  const barbantes = estado.jogo.caso.fios;

  // Os barbantes: de cada pista ao suspeito que ELA ligou, medidos no quadro.
  const medir = useCallback(() => {
    const raiz = quadro.current;
    if (!raiz) return;
    const base = raiz.getBoundingClientRect();
    const centro = (el: Element | null) => {
      if (!el) return undefined;
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2 - base.left, y: r.top + 6 - base.top };
    };
    setFios(
      barbantes.flatMap(([pista, suspeito]) => {
        const a = centro(raiz.querySelector(`[data-pista="${pista}"]`));
        const b = centro(raiz.querySelector(`[data-suspeito="${suspeito}"]`));
        if (!a || !b) return [];
        // O barbante pende um pouco no meio.
        const meio = { x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) + 22 };
        return [{ chave: `${pista}-${suspeito}`, d: `M${a.x} ${a.y} Q${meio.x} ${meio.y} ${b.x} ${b.y}` }];
      }),
    );
  }, [barbantes]);
  useEffect(() => {
    const raiz = quadro.current;
    if (!raiz) return;
    const observador = new ResizeObserver(medir);
    observador.observe(raiz);
    return () => observador.disconnect();
  }, [medir]);

  if (!caso) return null;
  const valores = jogo.valores;
  const resolvido = Boolean(estado.jogo.caso.resolvido);
  const achadas = jogo.pistas.filter((p) => p.achada);
  const esperando = jogo.pistas.filter((p) => p.liberada && !p.achada);
  const nomeDoLugar = (onde: string | undefined) =>
    onde ? (jogo.alvos.find((a) => a.ref === onde)?.nome ?? "um lugar que ainda não existe na vila") : "";
  const ligar = (suspeito: string) => {
    if (!armada) return;
    temporada.jogar({ tipo: "fio", pista: armada, suspeito });
    setArmada(null);
  };
  const acusar = (suspeito: string) => {
    const r = temporada.jogar({ tipo: "acusar", suspeito });
    if (!r.jogo?.acusacao) return;
    setAcusando(null);
    setVeredito({ certo: r.jogo.acusacao.certo, suspeito });
    for (const id of r.jogo.trofeus) {
      const t = tema.trofeus?.itens.find((x) => x.id === id);
      if (t) aoAvisar(`Troféu: ${t.titulo}`, true);
    }
  };
  const explicacao =
    veredito && !veredito.certo ? explicacaoDoErro(estado, jogo.base, tema, veredito.suspeito) : undefined;
  const TORTO = [v.torto1, v.torto2, v.torto3];
  const culpado = caso.suspeitos.find((s) => s.id === caso.culpado);

  return (
    <div ref={quadro} data-caderno="" className={v.cortica}>
      <svg className={v.fios} aria-hidden focusable="false">
        {fios.map((f) => (
          <path key={f.chave} d={f.d} pathLength={1} className={v.fio} />
        ))}
      </svg>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)]">
        {/* O cartão do caso. */}
        <div className="flex flex-col gap-4">
          <article className={cn(v.papel, v.torto3)}>
            {caso.chapeu ? (
              <p className={v.chapeu} style={{ color: "#b3261e" }}>
                {preencherSemSobra(caso.chapeu, valores)}
              </p>
            ) : null}
            <h3 className={cn(v.maquina, "mt-1 text-xl leading-tight font-bold")}>
              {preencherSemSobra(caso.titulo, valores)}
            </h3>
            {caso.detetive ? (
              <p className="mt-1 text-xs font-semibold text-[#6f5a2e]">{preencherSemSobra(caso.detetive, valores)}</p>
            ) : null}
            <p className="mt-2.5 font-[Georgia,serif] text-[0.92rem] leading-relaxed">
              {preencherSemSobra(caso.abertura, valores)}
            </p>
            {caso.vitima ? (
              <div
                data-vitima=""
                className="mt-3 flex items-start gap-3 border-t border-dashed border-[#cdbfa6] pt-2.5"
              >
                {(caso.vitima.modelo && retratos[caso.vitima.modelo]) ||
                (caso.vitima.arte && artes[caso.vitima.arte]) ? (
                  <div className={cn(v.retrato, v.retratoDaVitima)}>
                    {caso.vitima.modelo && retratos[caso.vitima.modelo] ? (
                      // eslint-disable-next-line @next/next/no-img-element -- retrato gerado na hora (data URL), sem rede
                      <img src={retratos[caso.vitima.modelo]} alt="" />
                    ) : (
                      <span>
                        <Arte nome={caso.vitima.arte as string} artes={artes} tamanho={72} reduzido />
                      </span>
                    )}
                  </div>
                ) : null}
                <p className="min-w-0 text-xs leading-relaxed">
                  <strong className="font-bold">{caso.vitima.nome}.</strong>{" "}
                  {preencherSemSobra(caso.vitima.texto, valores)}
                </p>
              </div>
            ) : null}
          </article>
          {/* A acusação: só aparece depois do `quando`; nunca abre sozinha. */}
          {resolvido ? (
            <article data-caso-resolvido="" className={cn(v.papel, v.torto2)}>
              <p className={v.chapeu} style={{ color: "#1d7a45" }}>
                Caso resolvido
              </p>
              <h4 className={cn(v.maquina, "mt-1 text-lg leading-tight font-bold")}>
                {preencherSemSobra(caso.acusacao.certo.titulo, valores)}
              </h4>
              <p className="mt-1.5 font-[Georgia,serif] text-[0.9rem] leading-relaxed">
                {preencherSemSobra(caso.acusacao.certo.texto, { ...valores, suspeito: culpado?.nome ?? "" })}
              </p>
              {caso.acusacao.pena ? (
                <p className="mt-2 text-xs leading-relaxed font-semibold">
                  {preencherSemSobra(caso.acusacao.pena, { ...valores, suspeito: culpado?.nome ?? "" })}
                </p>
              ) : null}
              <p className="mt-2 text-[0.7rem] text-[#6f5a2e] tabular-nums">
                {tentativasDoCaso(estado) === 1
                  ? "Resolvido de primeira."
                  : `Resolvido na ${tentativasDoCaso(estado)}ª tentativa.`}
              </p>
            </article>
          ) : jogo.podeAcusar ? (
            <article className={cn(v.papel, v.torto1)}>
              {veredito && !veredito.certo && explicacao ? (
                <div data-acusacao-errada="" role="status">
                  <p className={v.chapeu} style={{ color: "#b3261e" }}>
                    {explicacao.titulo}
                  </p>
                  <p className="mt-1.5 font-[Georgia,serif] text-[0.9rem] leading-relaxed">{explicacao.texto}</p>
                  {explicacao.pista ? (
                    <p className="mt-1.5 text-xs text-[#6f5a2e]">Releia a pista “{explicacao.pista}”.</p>
                  ) : null}
                </div>
              ) : null}
              {acusando ? (
                <fieldset className={veredito ? "mt-3" : undefined}>
                  <legend className={cn(v.maquina, "text-base font-bold")}>
                    {caso.acusacao.pergunta ?? "Quem foi?"}
                  </legend>
                  {esperando.length > 0 ? (
                    <p className="mt-1 text-xs leading-relaxed text-[#8a5a00]">
                      {caso.acusacao.faltam ??
                        (esperando.length === 1
                          ? "Ainda há 1 pista liberada que você não achou. Dá para acusar assim mesmo."
                          : `Ainda há ${esperando.length} pistas liberadas que você não achou. Dá para acusar assim mesmo.`)}
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-col gap-1.5">
                    {caso.suspeitos.map((s) => (
                      <label
                        key={s.id}
                        className={cn(
                          "flex cursor-pointer items-center gap-2 rounded-lg border-2 px-2.5 py-1.5 text-small font-semibold",
                          marcas[s.id] === "inocente" && "opacity-55",
                        )}
                        style={{ borderColor: acusando.escolha === s.id ? "#b3261e" : "#e2d3ad" }}
                      >
                        <input
                          type="radio"
                          name="acusado"
                          value={s.id}
                          data-acusado={s.id}
                          checked={acusando.escolha === s.id}
                          onChange={() => setAcusando({ escolha: s.id })}
                          className="accent-[#b3261e]"
                        />
                        {s.nome}
                        {marcas[s.id] === "inocente" ? (
                          <span className="text-[0.7rem] font-medium">(inocente)</span>
                        ) : null}
                      </label>
                    ))}
                  </div>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-confirmar-acusacao=""
                      disabled={!acusando.escolha}
                      onClick={() => acusando.escolha && acusar(acusando.escolha)}
                      className={cn(v.botao, v.botaoCheio, "disabled:cursor-not-allowed disabled:opacity-40", FOCO)}
                      style={{ background: "#b3261e" }}
                    >
                      {(caso.acusacao.confirmar ?? "Acusar {suspeito}").replace(
                        /\{suspeito\}/g,
                        caso.suspeitos.find((s) => s.id === acusando.escolha)?.nome ?? "...",
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAcusando(null)}
                      className={cn(v.botao, FOCO)}
                      style={{ color: "#6f5a2e" }}
                    >
                      Ainda não
                    </button>
                  </div>
                </fieldset>
              ) : (
                <button
                  type="button"
                  data-acusar=""
                  onClick={() => setAcusando({ escolha: null })}
                  className={cn(v.botao, v.botaoCheio, veredito && "mt-3", FOCO)}
                  style={{ background: "#b3261e" }}
                >
                  {veredito ? "Tentar de novo" : (caso.acusacao.rotulo ?? "Fazer a acusação")}
                </button>
              )}
            </article>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-5">
          {/* Suspeitos. */}
          <section aria-label="Suspeitos">
            {armada ? (
              <p
                role="status"
                className="mb-2 inline-block rounded-full bg-[#2b2416] px-3 py-1 text-xs font-semibold text-white"
              >
                Escolha um suspeito para esticar (ou tirar) o barbante.
              </p>
            ) : null}
            <ul className={v.suspeitos}>
              {caso.suspeitos.map((s, i) => {
                const marca = resolvido && s.id === caso.culpado ? "culpado" : marcas[s.id];
                const modelo = s.modelo ?? tema.mundo?.personagens?.find((p) => p.id === s.personagem)?.modelo;
                const foto = modelo ? retratos[modelo] : undefined;
                const ligados = barbantes.filter((f) => f[1] === s.id).length;
                return (
                  <li key={s.id}>
                    <article
                      data-suspeito={s.id}
                      {...(marca ? { "data-marca": marca } : {})}
                      className={cn(
                        v.papel,
                        v.suspeito,
                        TORTO[i % 3],
                        marca === "descartado" && v.descartado,
                        armada && v.suspeitoArmado,
                      )}
                      onClick={armada ? () => ligar(s.id) : undefined}
                    >
                      <div className={v.retrato}>
                        {foto ? (
                          // eslint-disable-next-line @next/next/no-img-element -- retrato gerado na hora (data URL), sem rede
                          <img src={foto} alt="" />
                        ) : s.arte && artes[s.arte] ? (
                          <span>
                            <Arte nome={s.arte} artes={artes} tamanho={120} reduzido />
                          </span>
                        ) : (
                          <span aria-hidden>{s.nome.charAt(0)}</span>
                        )}
                        {marca ? (
                          <span
                            key={marca}
                            className={cn(
                              v.carimbo,
                              marca === "suspeito" && v.carimboSuspeito,
                              marca === "descartado" && v.carimboDescartado,
                              marca === "inocente" && v.carimboInocente,
                              marca === "culpado" && v.carimboCulpado,
                            )}
                          >
                            {marca}
                          </span>
                        ) : null}
                      </div>
                      <div>
                        <h4 className={cn(v.maquina, "text-[0.95rem] leading-tight font-bold")}>{s.nome}</h4>
                        {s.papel ? <p className="text-[0.7rem] font-semibold text-[#6f5a2e]">{s.papel}</p> : null}
                      </div>
                      {s.ficha ? (
                        <p className="text-xs leading-relaxed">{preencherSemSobra(s.ficha, valores)}</p>
                      ) : null}
                      {s.alibi ? (
                        <p className="text-xs leading-relaxed">
                          <strong className="font-bold">Álibi:</strong> {preencherSemSobra(s.alibi, valores)}
                        </p>
                      ) : null}
                      {armada ? (
                        <button
                          type="button"
                          data-ligar={s.id}
                          onClick={(e) => {
                            e.stopPropagation();
                            ligar(s.id);
                          }}
                          className={cn(v.marca, v.marcaLigada, FOCO)}
                        >
                          {barbantes.some((f) => f[0] === armada && f[1] === s.id)
                            ? "Tirar o barbante"
                            : "Esticar o barbante"}
                        </button>
                      ) : marca === "inocente" || marca === "culpado" ? null : (
                        <div className={v.marcas}>
                          {(["suspeito", "descartado"] as const).map((m) => (
                            <button
                              key={m}
                              type="button"
                              data-marcar={m}
                              aria-pressed={marca === m}
                              onClick={() =>
                                temporada.jogar({ tipo: "marca", suspeito: s.id, ...(marca === m ? {} : { marca: m }) })
                              }
                              className={cn(v.marca, marca === m && v.marcaLigada, FOCO)}
                            >
                              {m === "suspeito" ? "Suspeito" : "Descartado"}
                            </button>
                          ))}
                        </div>
                      )}
                      {ligados > 0 ? (
                        <p className="sr-only">{ligados === 1 ? "1 pista ligada" : `${ligados} pistas ligadas`}</p>
                      ) : null}
                    </article>
                  </li>
                );
              })}
            </ul>
          </section>

          {/* Pistas. */}
          <section aria-label="Pistas">
            <p className="mb-2 inline-block rounded-full bg-[rgb(43_36_22/0.78)] px-3 py-1 text-xs font-semibold text-white tabular-nums">
              {preencherSemSobra(caso.contagem ?? "{n} de {total} pistas no caderno", {
                ...valores,
                n: achadas.length,
                total: caso.pistas.length,
              })}
              {achadas.length > 0 ? " · clique numa pista e depois num suspeito para ligar os dois" : ""}
            </p>
            <ul className={v.pistas}>
              {achadas.map((p, i) => (
                <li key={p.pista.id}>
                  <button
                    type="button"
                    data-pista={p.pista.id}
                    aria-pressed={armada === p.pista.id}
                    onClick={() => setArmada((a) => (a === p.pista.id ? null : p.pista.id))}
                    className={cn(
                      v.papel,
                      v.pista,
                      TORTO[(i + 1) % 3],
                      armada === p.pista.id && v.pistaArmada,
                      pistaNova === p.pista.id && !reduzido && v.pistaNova,
                      FOCO,
                    )}
                  >
                    <span className="flex items-center gap-1.5">
                      <svg
                        viewBox="0 0 20 20"
                        className="size-4 shrink-0"
                        aria-hidden
                        focusable="false"
                        style={{ color: cores.acento }}
                      >
                        <path
                          d={ICONE_DA_PISTA[p.pista.tipo] ?? ICONE_DA_PISTA.objeto}
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.5"
                          strokeLinejoin="round"
                          strokeLinecap="round"
                        />
                      </svg>
                      <span className={cn(v.maquina, "text-[0.9rem] leading-tight font-bold")}>{p.pista.titulo}</span>
                    </span>
                    <span className="mt-1.5 block font-[Georgia,serif] text-[0.85rem] leading-relaxed">
                      {preencherSemSobra(p.pista.texto, valores)}
                    </span>
                  </button>
                </li>
              ))}
              {/* Liberada e ainda não achada: só a dica de onde procurar. */}
              {esperando.map((p) => (
                <li key={p.pista.id}>
                  <div data-pista-esperando={p.pista.id} className={cn(v.papel, v.incognita)}>
                    <p className={cn(v.maquina, "text-lg font-bold")}>???</p>
                    <p className="mt-1 text-xs leading-relaxed font-semibold">
                      Procure em: {nomeDoLugar(p.pista.onde)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}

/* ─── Missões e troféus ───────────────────────────────────────────────────── */

const FASE: Record<SituacaoDaMissao["fase"], string> = {
  fechada: "Ainda não",
  disponivel: "Nova",
  aceita: "Em andamento",
  cumprida: "Pronta para entregar",
  entregue: "Entregue",
};

function Missoes({ temporada, jogo }: { temporada: Temporada; jogo: Jogo }) {
  const { cores } = temporada;
  const visiveis = jogo.missoes.filter((s) => s.fase !== "fechada");
  const nomeDe = (alvo: string) => jogo.alvos.find((a) => a.ref === alvo)?.nome ?? "alguém que ainda não chegou";
  return (
    <div data-missoes="" className="px-5 py-5 sm:px-6">
      {visiveis.length === 0 ? (
        <p className="text-small text-foreground-muted">
          Ninguém pediu nada ainda. Quem tem um “?” sobre a cabeça na vila tem um pedido.
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-2">
          {visiveis.map((s) => (
            <li
              key={s.missao.id}
              data-missao={s.missao.id}
              data-fase={s.fase}
              className="rounded-2xl border px-4 py-3.5"
              style={{
                borderColor: s.fase === "cumprida" ? "#f5b400" : `${cores.acento}33`,
                background: s.fase === "entregue" ? "#faf8f3" : "#ffffff",
              }}
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-display text-body leading-tight font-bold text-foreground">{s.missao.titulo}</h3>
                <span
                  className="shrink-0 rounded-full px-2.5 py-0.5 text-[0.66rem] font-bold"
                  style={
                    s.fase === "cumprida"
                      ? { background: "#f5b400", color: "#3a2a00" }
                      : { background: cores.suave, color: cores.acento }
                  }
                >
                  {FASE[s.fase]}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-foreground-muted">
                {s.fase === "disponivel" ? "Quem pede" : s.fase === "cumprida" ? "Entregue para" : "De"}:{" "}
                {nomeDe(s.missao.de)}
              </p>
              {s.fase === "aceita" || s.fase === "cumprida" ? (
                <>
                  <div
                    className={cn(v.barra, "mt-2.5")}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={s.total}
                    aria-valuenow={s.feito}
                  >
                    <span style={{ width: `${s.total === 0 ? 0 : (s.feito / s.total) * 100}%` }} />
                  </div>
                  <p className="mt-1 text-xs text-foreground-muted tabular-nums">
                    {preencherSemSobra(s.missao.andamento ?? "{feito} de {total}", { feito: s.feito, total: s.total })}
                  </p>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Taca({ ganho }: { ganho: boolean }) {
  return (
    <svg viewBox="0 0 40 40" className={v.taca} aria-hidden focusable="false">
      <path
        d="M12 6h16v8a8 8 0 01-16 0zM12 9H6v2a6 6 0 006 6M28 9h6v2a6 6 0 01-6 6M17 22h6v6h-6zM13 28h14v5H13z"
        fill={ganho ? "#f5c542" : "#e3ded3"}
        stroke={ganho ? "#b98300" : "#bdb7aa"}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Trofeus({ temporada, jogo, platinaNova }: { temporada: Temporada; jogo: Jogo; platinaNova: boolean }) {
  const { estado, carregado } = temporada;
  const { tema, artes } = carregado;
  const trofeus = tema.trofeus;
  const reduzido = useMovimentoReduzido();
  if (!trofeus) return null;
  const p = jogo.platina;
  const porcento = Math.round(p.fracao * 100);
  return (
    <div data-trofeus="" className="px-5 py-5 sm:px-6">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-display text-body font-bold text-foreground tabular-nums">
          {p.ganhos} de {p.total} troféus
        </p>
        <p data-platina-porcento={porcento} className="text-small font-semibold text-foreground-muted tabular-nums">
          Platina: {porcento}%
        </p>
      </div>
      <div
        className={cn(v.barra, "mt-2")}
        role="progressbar"
        aria-label="Platina"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={porcento}
      >
        <span style={{ width: `${porcento}%` }} />
      </div>
      {p.platina && trofeus.platina ? (
        <div
          data-platina=""
          className={cn(
            v.platina,
            "mt-4 flex items-center gap-4 rounded-2xl px-5 py-4",
            platinaNova && !reduzido && v.platinaNova,
          )}
        >
          {trofeus.platina.arte && artes[trofeus.platina.arte] ? (
            <Arte nome={trofeus.platina.arte} artes={artes} tamanho={56} reduzido />
          ) : (
            <Taca ganho />
          )}
          <div className="min-w-0">
            <h3 className="font-display text-h4 leading-tight font-bold text-[#1f2a44]">{trofeus.platina.titulo}</h3>
            <p className="mt-0.5 text-small leading-relaxed text-[#3d4b66]">
              {preencherSemSobra(trofeus.platina.texto, jogo.valores)}
            </p>
          </div>
        </div>
      ) : null}
      <ul className={cn(v.trofeus, "mt-4")}>
        {trofeus.itens.map((t) => {
          const ganho = Boolean(estado.jogo.trofeus[t.id]);
          const escondido = t.secreto && !ganho;
          return (
            <li
              key={t.id}
              data-trofeu={t.id}
              data-ganho={ganho ? "sim" : "nao"}
              className={cn(v.trofeu, ganho ? v.trofeuGanho : v.trofeuFalta)}
            >
              {ganho && t.arte && artes[t.arte] ? (
                <Arte nome={t.arte} artes={artes} tamanho={42} reduzido />
              ) : (
                <Taca ganho={ganho} />
              )}
              <h3 className="text-small leading-tight font-bold">{escondido ? "???" : t.titulo}</h3>
              <p className="text-xs leading-snug">
                {escondido ? "Troféu secreto." : preencherSemSobra(t.texto, jogo.valores)}
              </p>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/* ─── A janela ────────────────────────────────────────────────────────────── */

export function JanelaDaVila({
  temporada,
  fechadas,
  total,
  aoFechar,
  aba: abaInicial = "vila",
  nome,
  resumo,
  corpoEm2D,
}: {
  temporada: Temporada;
  fechadas: number;
  total: number;
  aoFechar: () => void;
  aba?: AbaDaVila;
  /** O nome do mundo, já com os marcadores. */
  nome: string;
  /** A linha sob o título ("8 de 22 construções · faltam 14"). */
  resumo: string;
  /** A vista 2D de sempre. */
  corpoEm2D: ReactNode;
}) {
  const tituloId = useId();
  const { carregado, cores, estado } = temporada;
  const { tema } = carregado;
  const jogo = useJogo(temporada, fechadas, total);
  const reduzido = useMovimentoReduzido();
  const [aba, setAba] = useState<AbaDaVila>(abaInicial);
  const [pode3d, setPode3d] = useState(() => Boolean(tema.modelos) && temWebGL());
  const [vista, setVista] = useState<"3d" | "2d">("3d");
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [achada, setAchada] = useState<{ pista: PistaNoCaderno["pista"]; voando: boolean } | null>(null);
  const [pistaNova, setPistaNova] = useState<string | null>(null);
  // A festa da platina: acontece uma vez, na vila (se ela estiver em outra aba, quando voltar).
  const [festa, setFesta] = useState(0);
  const [platinaNova, setPlatinaNova] = useState(false);
  const contador = useRef(0);
  const botaoDoCaderno = useRef<HTMLButtonElement>(null);
  const cartaoDaPista = useRef<HTMLDivElement>(null);

  const avisar = useCallback((texto: string, ouro = false) => {
    const id = (contador.current += 1);
    setAvisos((l) => [...l.slice(-3), { id, texto, ...(ouro ? { ouro } : {}) }]);
    window.setTimeout(() => setAvisos((l) => l.filter((a) => a.id !== id)), 3900);
  }, []);
  const achar = useCallback((pista: PistaNoCaderno["pista"]) => {
    setAchada({ pista, voando: false });
    setPistaNova(pista.id);
  }, []);
  /** O cartão da pista voa para a aba do caderno. */
  const anotar = useCallback(() => {
    const cartao = cartaoDaPista.current;
    const destino = botaoDoCaderno.current?.getBoundingClientRect();
    const origem = cartao?.getBoundingClientRect();
    if (cartao && destino && origem) {
      cartao.style.setProperty("--voo-x", `${destino.left + destino.width / 2 - (origem.left + origem.width / 2)}px`);
      cartao.style.setProperty("--voo-y", `${destino.top + destino.height / 2 - (origem.top + origem.height / 2)}px`);
    }
    setAchada((a) => (a ? { ...a, voando: true } : a));
    window.setTimeout(() => setAchada(null), reduzido ? 0 : 600);
  }, [reduzido]);

  // Com a janela aberta, as cenas do roteiro esperam (a página está coberta).
  const vilaAberta = temporada.vilaAberta;
  useEffect(() => {
    vilaAberta(true);
    return () => vilaAberta(false);
    // Só ao abrir e ao fechar a janela.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // O caderno na tela pela primeira vez conta para o jogo (gatilho `caso: "aberto"`), venha ela pela aba
  // ou pelo botão da faixa, que já abre a janela no caderno.
  const jogar = temporada.jogar;
  const cadernoPorAbrir = aba === "caderno" && Boolean(tema.caso) && !estado.jogo.caso.aberto;
  useEffect(() => {
    if (!cadernoPorAbrir) return;
    const r = jogar({ tipo: "caderno" });
    for (const id of r.jogo?.trofeus ?? []) {
      const t = tema.trofeus?.itens.find((x) => x.id === id);
      if (t) avisar(`Troféu: ${t.titulo}`, true);
    }
    // Uma vez: quando o caderno aparece sem nunca ter sido aberto.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cadernoPorAbrir]);

  // A acusação liberou com a janela aberta (a última pista, a missão que faltava): a janela avisa, e a aba
  // do caderno fica com o ponto dourado.
  const acusacaoLivre = jogo.podeAcusar;
  const eraLivre = useRef(acusacaoLivre);
  useEffect(() => {
    if (acusacaoLivre && !eraLivre.current) avisar(tema.caso?.acusacao.chamado ?? CHAMADO_DA_ACUSACAO, true);
    eraLivre.current = acusacaoLivre;
    // Só quando a acusação passa a valer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acusacaoLivre]);

  // A platina saiu agora (com a janela aberta): a vila comemora.
  const platina = Boolean(estado.jogo.platina);
  const [platinaVista, setPlatinaVista] = useState(platina);
  if (platina && !platinaVista) {
    // Ela fica onde está (o cartão do caso resolvido, a grade de troféus): a festa espera na vila.
    setPlatinaVista(true);
    setFesta(1);
    setPlatinaNova(true);
  }
  const tituloDaPlatina = tema.trofeus?.platina?.titulo;

  const abas: Array<{ id: AbaDaVila; rotulo: string; conta?: string; destaque?: boolean }> = [
    { id: "vila", rotulo: "Vila" },
    ...(tema.caso
      ? [
          {
            id: "caderno" as const,
            rotulo: tema.caso.rotuloBotao ?? "Caderno do caso",
            conta: `${jogo.pistas.filter((p) => p.achada).length}/${tema.caso.pistas.length}`,
            destaque: jogo.podeAcusar,
          },
        ]
      : []),
    ...(tema.missoes
      ? [
          {
            id: "missoes" as const,
            rotulo: tema.missoes.rotulo ?? "Missões",
            conta: `${jogo.missoes.filter((s) => s.fase === "entregue").length}/${tema.missoes.itens.length}`,
            destaque: jogo.missoes.some((s) => s.fase === "cumprida"),
          },
        ]
      : []),
    ...(tema.trofeus
      ? [
          {
            id: "trofeus" as const,
            rotulo: tema.trofeus.rotulo ?? "Troféus",
            conta: `${Math.round(jogo.platina.fracao * 100)}%`,
          },
        ]
      : []),
  ];
  const em3d = pode3d && vista === "3d";
  const emCena = Boolean(temporada.cinema);
  const BOTAO = cn(
    "inline-flex min-h-9 shrink-0 items-center rounded-full border border-border-strong px-3.5 text-xs font-semibold text-foreground hover:bg-surface-hover",
    FOCO,
  );

  return (
    <JanelaDaTemporada rotuloId={tituloId} aoFechar={aoFechar} className="max-w-[88rem]" tipo="vila">
      <div
        data-janela-do-mundo=""
        data-janela-da-vila={aba}
        className="relative overflow-hidden rounded-2xl bg-white shadow-2xl"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 pt-3.5 pb-3 sm:px-6">
          <div className="min-w-0">
            <h2 id={tituloId} className="font-display text-h4 leading-tight font-bold text-foreground">
              {nome}
            </h2>
            <p className="mt-0.5 text-xs text-foreground-muted tabular-nums">{resumo}</p>
          </div>
          {abas.length > 1 ? (
            <div role="tablist" aria-label="Partes da vila" className="flex flex-wrap gap-1.5">
              {abas.map((a) => (
                <button
                  key={a.id}
                  ref={a.id === "caderno" ? botaoDoCaderno : undefined}
                  type="button"
                  role="tab"
                  id={`${tituloId}-aba-${a.id}`}
                  aria-selected={aba === a.id}
                  aria-controls={`${tituloId}-painel`}
                  data-aba={a.id}
                  onClick={() => setAba(a.id)}
                  className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-bold", FOCO)}
                  style={
                    aba === a.id
                      ? { background: cores.acento, color: "#ffffff" }
                      : { background: cores.suave, color: cores.acento }
                  }
                >
                  {a.rotulo}
                  {a.conta ? <span className="font-semibold tabular-nums opacity-80">{a.conta}</span> : null}
                  {a.destaque && aba !== a.id ? (
                    <span aria-hidden className="size-2 rounded-full bg-[#f5b400]" />
                  ) : null}
                </button>
              ))}
            </div>
          ) : null}
          <div className="flex shrink-0 items-center gap-2">
            {pode3d && aba === "vila" ? (
              <button
                type="button"
                data-vista-do-mundo={vista}
                aria-pressed={vista === "3d"}
                onClick={() => setVista((x) => (x === "3d" ? "2d" : "3d"))}
                className={BOTAO}
              >
                {vista === "3d" ? "Ver em 2D" : "Ver em 3D"}
              </button>
            ) : null}
            <button type="button" onClick={aoFechar} className={BOTAO}>
              Fechar
            </button>
          </div>
        </div>

        <div
          id={`${tituloId}-painel`}
          role="tabpanel"
          aria-labelledby={abas.length > 1 ? `${tituloId}-aba-${aba}` : tituloId}
          className="relative border-t border-border"
        >
          {aba === "vila" ? (
            emCena && em3d ? (
              // Uma cutscene está tocando por cima: a vila 3D sai (um renderer por vez) e volta quando ela acabar.
              <div aria-hidden className="aspect-video max-h-[62dvh] w-full bg-[#101425]" />
            ) : (
              <AbaDaVilaEm3D
                key={vista}
                temporada={temporada}
                jogo={jogo}
                em3d={em3d}
                corpoEm2D={corpoEm2D}
                aoFalhar={() => setPode3d(false)}
                aoAchar={achar}
                aoAvisar={avisar}
                festa={festa}
                aoFestejar={() => setFesta(0)}
                nome={nome}
              />
            )
          ) : aba === "caderno" ? (
            <Caderno temporada={temporada} jogo={jogo} aoAvisar={avisar} pistaNova={pistaNova} />
          ) : aba === "missoes" ? (
            <Missoes temporada={temporada} jogo={jogo} />
          ) : (
            <Trofeus temporada={temporada} jogo={jogo} platinaNova={platinaNova} />
          )}

          {/* A pista achada: o cartão aparece e voa para o caderno. */}
          {achada ? (
            <div className={cn(v.pistaAchada, achada.voando && v.voando)}>
              <div ref={cartaoDaPista} data-pista-achada={achada.pista.id} role="status" className={v.papel}>
                <p className={v.chapeu} style={{ color: "#b3261e" }}>
                  Pista nova
                </p>
                <h3 className={cn(v.maquina, "mt-0.5 text-base leading-tight font-bold")}>{achada.pista.titulo}</h3>
                <p className="mt-1 font-[Georgia,serif] text-[0.88rem] leading-relaxed">
                  {preencherSemSobra(achada.pista.texto, jogo.valores)}
                </p>
                <div className={v.botoes}>
                  <button
                    type="button"
                    data-anotar-pista=""
                    onClick={anotar}
                    className={cn(v.botao, v.botaoCheio, FOCO)}
                    style={{ background: cores.acento }}
                  >
                    {tema.caso?.anotar ?? "Anotar no caderno"}
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          <div className={v.avisos} aria-live="polite">
            {avisos.map((a) => (
              <p key={a.id} data-aviso-da-vila="" className={cn(v.aviso, a.ouro && v.avisoOuro)}>
                {a.texto}
              </p>
            ))}
            {platinaNova && tituloDaPlatina ? (
              <p data-aviso-de-platina="" className={cn(v.aviso, v.avisoOuro)}>
                {preencherSemSobra(tituloDaPlatina, jogo.valores)}
              </p>
            ) : null}
          </div>
        </div>
      </div>
    </JanelaDaTemporada>
  );
}
