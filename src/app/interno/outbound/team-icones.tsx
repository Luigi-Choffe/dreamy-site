import { Compass, Feather, Gem, Inbox, ScanSearch, Wrench, type LucideIcon } from "lucide-react";
import type { SeatSlug } from "@/lib/outbound/team";

/**
 * O ícone de cada agente — a identidade visual da cadeira (pedido do Luigi,
 * 2026-09-02), sempre par do nome curto: MORK dá o rumo (bússola), NIX escreve
 * (pena), THAO garimpa leads (gema), TAY cuida da caixa (inbox), ZED constrói a
 * plataforma (chave), MIRA lê as cartas com lupa. Reserva para espaço pequeno
 * (crachás da gestão); nos nós do Aquário cada um aparece no corpo retrô
 * (agentes-corpo.tsx). O monograma segue para contextos minúsculos (chat).
 */
export const ICONE_DO_AGENTE: Record<SeatSlug, LucideIcon> = {
  mork: Compass,
  verbo: Feather,
  garimpo: Gem,
  trato: Inbox,
  forja: Wrench,
  mira: ScanSearch,
};
