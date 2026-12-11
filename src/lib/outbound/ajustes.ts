import { regrasEfetivas, type RegrasEfetivas } from "./ajustes-core";
import type { OutboundStore } from "./store";

/**
 * As regras efetivas lidas do store (padrão + ajustes do console). A CLI chama
 * ANTES de revisar, importar, criticar ou montar a fila; sem ajuste gravado,
 * devolve exatamente o padrão.
 */
export async function regrasDoStore(store: OutboundStore): Promise<RegrasEfetivas> {
  return regrasEfetivas((await store.state()).ajustes);
}
