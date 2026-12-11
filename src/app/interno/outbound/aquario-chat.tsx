"use client";

import { ChatDoTime } from "./chat-do-time";

/**
 * Chat da sala lateral do console. Desde a etapa 4 do Aquário (docs/AQUARIO-INTERATIVO.md)
 * conversa com qualquer agente do time, com seletor; a lógica mora em chat-do-time.tsx.
 * SÓ leitura: o agente só propõe demanda; criar é clique com confirmação.
 */
export function AquarioChat({
  isDemo,
  iaLigada,
}: {
  isDemo: boolean;
  iaLigada: boolean;
  variante?: "cartao" | "sala";
}) {
  return <ChatDoTime isDemo={isDemo} iaLigada={iaLigada} variante="sala" />;
}
