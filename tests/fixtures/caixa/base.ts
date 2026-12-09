import { readFileSync } from "node:fs";
import path from "node:path";
import { CABECALHOS_DA_TRIAGEM, parsearCabecalhos, type Pasta } from "../../../src/lib/outbound/caixa-core";
import {
  ErroDaCaixaImap,
  type CabecalhoLido,
  type ClienteDaCaixa,
  type InfoDaPasta,
} from "../../../src/lib/outbound/caixa-imap";
import type { Contact, SendRecord } from "../../../src/lib/outbound/types";

/**
 * Base INVENTADA para os testes do vigia da caixa: contatos, envios e mensagens
 * (.eml) fictícios, todos em domínios example.com/.org/.net. Nada aqui veio de
 * uma caixa de verdade.
 */

export const PROPRIO = "dono@remetente.example.com";

export function eml(nome: string): Buffer {
  return readFileSync(path.join(__dirname, `${nome}.eml`));
}

export function idNosso(contato: number, toque = 1): string {
  return `<0a1b2c3d-${String(contato).padStart(4, "0")}-4000-8000-${String(toque).padStart(12, "0")}@remetente.example.com>`;
}

export function contato(id: string, email: string, nome: string, empresa: string): Contact {
  return {
    id,
    email,
    nome,
    empresa,
    custom: {},
    importBatchId: "lote-fixture",
    verification: "ok",
    status: "active",
    createdAt: "2026-11-20T12:00:00Z",
  };
}

export function envio(
  id: string,
  contactId: string,
  messageId: string,
  sentAt: string,
  extra: Partial<SendRecord> = {},
): SendRecord {
  const letterId = `carta-${contactId}`;
  return {
    id,
    enrollmentId: `carta:${letterId}`,
    contactId,
    campaignSlug: "cartas-lote-fixture",
    stepId: "t1",
    idempotencyKey: `carta/${letterId}/${extra.stepId ?? "t1"}`,
    sentAt,
    status: "sent",
    canal: "mailbox",
    messageId,
    letterId,
    ...extra,
  };
}

export const CONTATOS: Contact[] = [
  contato("ana", "ana.prado@transportes-aurora.example.com", "Ana Prado", "Transportes Aurora"),
  contato("bruno", "bruno@frigorifico-vale.example.com", "Bruno Teixeira", "Frigorífico Vale"),
  contato("carla", "carla.mendes@armazens-sol.example.org", "Carla Mendes", "Armazéns Sol"),
  contato("diego", "diego@logistica-norte.example.com", "Diego Faria", "Logística Norte"),
  contato("elisa", "elisa@distribuidora-leste.example.net", "Elisa Rocha", "Distribuidora Leste"),
  contato("fabio", "fabio@atacado-central.example.com", "Fábio Nunes", "Atacado Central"),
  contato("gil", "gil@nao-existe.example.com", "Gil Moreira", "Depósito Fixture"),
  contato("helena", "helena@grupo-oeste.example.com", "Helena Dias", "Grupo Oeste"),
  contato("igor", "igor@caixa-lenta.example.org", "Igor Lima", "Caixa Lenta Transportes"),
  contato("joana", "joana@transportadora-sul.example.com", "Joana Reis", "Transportadora Sul"),
  contato("kleber", "kleber@rota-azul.example.com", "Kleber Souza", "Rota Azul"),
  contato("lia", "lia@expresso-serra.example.com", "Lia Campos", "Expresso Serra"),
];

export const ENVIOS: SendRecord[] = [
  envio("s-ana-1", "ana", idNosso(1, 1), "2026-12-03T12:05:00Z"),
  envio("s-ana-2", "ana", idNosso(1, 2), "2026-12-07T12:12:00Z", { stepId: "t2" }),
  envio("s-bruno-1", "bruno", idNosso(2), "2026-12-03T12:07:00Z"),
  envio("s-carla-1", "carla", idNosso(3), "2026-12-01T12:30:00Z"),
  envio("s-diego-1", "diego", idNosso(4), "2026-12-07T12:06:00Z"),
  envio("s-elisa-1", "elisa", idNosso(5), "2026-12-07T12:30:00Z"),
  envio("s-fabio-1", "fabio", idNosso(6), "2026-12-07T12:40:00Z"),
  envio("s-gil-1", "gil", idNosso(7), "2026-12-07T12:12:31Z"),
  envio("s-helena-1", "helena", idNosso(8), "2026-12-07T12:20:05Z"),
  envio("s-igor-1", "igor", idNosso(9), "2026-12-07T12:15:00Z"),
  envio("s-joana-1", "joana", idNosso(10), "2026-12-07T12:25:00Z"),
  envio("s-kleber-1", "kleber", idNosso(11), "2026-12-07T12:28:00Z"),
  envio("s-lia-1", "lia", idNosso(12), "2026-12-07T12:20:00Z"),
];

export interface MensagemFalsa {
  uid: number;
  fonte: Buffer;
  recebidaEm: string;
}

export function msg(uid: number, nome: string, recebidaEm = "2026-12-08T11:00:00Z"): MensagemFalsa {
  return { uid, fonte: eml(nome), recebidaEm };
}

interface PastaFalsa {
  uidValidity: string;
  mensagens: MensagemFalsa[];
}

function cabecalhoBruto(fonte: Buffer): string {
  const texto = fonte.toString("latin1").replace(/\r\n/g, "\n");
  const fim = texto.indexOf("\n\n");
  return fim < 0 ? texto : texto.slice(0, fim);
}

/** O que um servidor devolveria para as partes de máquina de um `multipart/report` (independente do código de produção). */
function partesDeMaquina(fonte: Buffer): { status?: string; original?: string } | null {
  const texto = fonte.toString("latin1").replace(/\r\n/g, "\n");
  const tipo = parsearCabecalhos(cabecalhoBruto(fonte))["content-type"] ?? "";
  if (!/multipart\/report/i.test(tipo)) return null;
  const marca = tipo.match(/boundary="?([^";]+)"?/i)?.[1];
  if (!marca) return null;
  const out: { status?: string; original?: string } = {};
  for (const bloco of texto.split(`--${marca}\n`).slice(1)) {
    const corpo = bloco
      .slice(bloco.indexOf("\n\n") + 2)
      .replace(new RegExp(`\\n--${marca.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}--[\\s\\S]*$`), "");
    const cabecalho = bloco.slice(0, bloco.indexOf("\n\n")).toLowerCase();
    if (cabecalho.includes("message/delivery-status")) out.status = corpo;
    if (cabecalho.includes("text/rfc822-headers")) out.original = corpo;
    if (cabecalho.includes("message/rfc822")) out.original = corpo.slice(0, corpo.indexOf("\n\n"));
  }
  return out.status || out.original ? out : null;
}

/**
 * Cliente IMAP FALSO: implementa `ClienteDaCaixa` em memória, em cima de .eml de
 * fixture. Na triagem devolve SÓ os cabeçalhos que o vigia pede (como o servidor
 * faria com HEADER.FIELDS) e anota cada chamada, para os testes provarem o que
 * foi e o que não foi lido.
 */
export class CaixaFalsa implements ClienteDaCaixa {
  readonly chamadas: string[] = [];
  private aberta: Pasta | null = null;
  /** Chamada (ex.: "baixar:entrada:3") que deve falhar como queda de conexão. */
  falharEm: string | null = null;
  fechada = false;
  /** Fila de respostas do `esperar`. Vazia = "tempo". */
  esperas: Array<"novas" | "tempo" | "caiu"> = [];

  constructor(public pastas: { entrada: PastaFalsa; spam?: PastaFalsa | null }) {}

  private registrar(chamada: string): void {
    this.chamadas.push(chamada);
    if (this.falharEm === chamada) {
      throw new ErroDaCaixaImap("conexao", "ECONNRESET", "queda simulada");
    }
  }

  private pasta(): PastaFalsa {
    if (!this.aberta) throw new Error("nenhuma pasta aberta");
    return this.pastas[this.aberta] as PastaFalsa;
  }

  async abrir(pasta: Pasta): Promise<InfoDaPasta | null> {
    this.registrar(`abrir:${pasta}`);
    const dados = this.pastas[pasta];
    if (!dados) return null;
    this.aberta = pasta;
    const maior = Math.max(0, ...dados.mensagens.map((m) => m.uid));
    return { uidValidity: dados.uidValidity, uidNext: maior + 1 };
  }

  async listarCabecalhos(depoisDoUid: number): Promise<CabecalhoLido[]> {
    this.registrar(`cabecalhos:${this.aberta}>${depoisDoUid}`);
    return this.pasta()
      .mensagens.filter((m) => m.uid > depoisDoUid)
      .sort((a, b) => a.uid - b.uid)
      .map((m) => {
        const todos = parsearCabecalhos(cabecalhoBruto(m.fonte));
        const pedidos: Record<string, string> = {};
        for (const nome of CABECALHOS_DA_TRIAGEM) if (nome in todos) pedidos[nome] = todos[nome] as string;
        return { uid: m.uid, cabecalhos: pedidos, recebidaEm: m.recebidaEm };
      });
  }

  async primeiroUidDesde(data: Date): Promise<number | null> {
    this.registrar(`desde:${this.aberta}`);
    const uids = this.pasta()
      .mensagens.filter((m) => Date.parse(m.recebidaEm) >= data.getTime())
      .map((m) => m.uid);
    return uids.length === 0 ? null : Math.min(...uids);
  }

  async baixar(uid: number): Promise<Buffer | null> {
    this.registrar(`baixar:${this.aberta}:${uid}`);
    return this.pasta().mensagens.find((m) => m.uid === uid)?.fonte ?? null;
  }

  async sondarRelatorio(uid: number): Promise<{ status?: string; original?: string } | null> {
    this.registrar(`sondar:${this.aberta}:${uid}`);
    const m = this.pasta().mensagens.find((x) => x.uid === uid);
    return m ? partesDeMaquina(m.fonte) : null;
  }

  async esperar(): Promise<"novas" | "tempo" | "caiu"> {
    this.chamadas.push("esperar");
    return this.esperas.shift() ?? "tempo";
  }

  async fechar(): Promise<void> {
    this.fechada = true;
  }
}
