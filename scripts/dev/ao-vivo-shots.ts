/**
 * Screenshots do AO VIVO (docs/AQUARIO-INTERATIVO.md, etapa 6), no modo demo.
 * Grava eventos REAIS no store de demo (cartas importadas, uma carta enviada,
 * uma resposta na caixa) e espera o palco ler (~10 s): envelope em trânsito,
 * aviso de resposta, modo foco e modo edição, em 1440 e 390. Grava SÓ no store
 * de demo; rode `pnpm outbound:demo` depois para zerar.
 * Uso: `pnpm exec tsx scripts/dev/ao-vivo-shots.ts [pasta] [base]`
 */
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium, type Page } from "@playwright/test";
import { openStore } from "../../src/lib/outbound/store";
import type { InboxItem, Letter, SendRecord } from "../../src/lib/outbound/types";

const out = process.argv[2] ?? "docs/qa/aquario-interativo/etapa-6";
const base = process.argv[3] ?? "http://localhost:3000";
const store = openStore(path.join(process.cwd(), ".outbound-demo"));

let rodada = 0;

async function importarCartas(n: number): Promise<string> {
  rodada += 1;
  const lote = `ao-vivo-${rodada}`;
  const agora = new Date().toISOString();
  const letters = await store.letters();
  const modelo = letters[0]!;
  const novas: Letter[] = Array.from({ length: n }, (_, i) => ({
    ...modelo,
    id: `demo-ao-vivo-${rodada}-${i}`,
    lote,
    status: "draft",
    createdAt: agora,
    aprovadaEm: undefined,
    aprovadaPor: undefined,
    critica: undefined,
    avaliacao: undefined,
    avaliacoes: undefined,
  }));
  await store.saveLetters([...letters, ...novas]);
  return lote;
}

async function enviarUma(): Promise<void> {
  const letters = await store.letters();
  const carta = letters.find((l) => l.status === "aprovada") ?? letters[0]!;
  const sends = await store.sends();
  rodada += 1;
  const envio: SendRecord = {
    id: `demo-send-ao-vivo-${rodada}`,
    enrollmentId: `carta:${carta.id}`,
    contactId: carta.contactId,
    campaignSlug: `cartas:${carta.lote}`,
    stepId: "t2",
    idempotencyKey: `carta/${carta.id}/t2-ao-vivo-${rodada}`,
    sentAt: new Date().toISOString(),
    status: "sent",
    canal: "mailbox",
    letterId: carta.id,
  };
  await store.saveSends([...sends, envio]);
}

async function chegarResposta(): Promise<void> {
  const inbox = await store.inbox();
  const modelo = inbox[0]!;
  rodada += 1;
  const agora = new Date().toISOString();
  const item: InboxItem = {
    ...modelo,
    id: `demo-inbox-ao-vivo-${rodada}`,
    messageId: `<demo-ao-vivo-${rodada}@lead.example>`,
    recebidaEm: agora,
    registradaEm: agora,
    tipo: "resposta",
    classificacao: undefined,
    classificadaEm: undefined,
    classificadaPor: undefined,
    tratamento: undefined,
    rascunho: undefined,
  };
  await store.saveInbox([...inbox, item]);
}

async function abrir(p: Page) {
  await p.goto(`${base}/interno/outbound/mork?demo=1`, { waitUntil: "networkidle", timeout: 120_000 });
  const palco = p.locator('[data-palco-vivo="coluna"]');
  await palco.scrollIntoViewIfNeeded();
  await p.locator("text=ao vivo").first().waitFor({ timeout: 60_000 });
  return palco;
}

async function envelope(p: Page, nome: string, largo: boolean) {
  await abrir(p);
  await p.waitForTimeout(1200);
  const lote = await importarCartas(6);
  await p.locator(`[data-legenda] >> text=no lote ${lote}`).waitFor({ timeout: 60_000 });
  await p.waitForTimeout(520);
  await p.screenshot({ path: `${out}/${nome}-envelope-em-transito.png` });
  if (largo) {
    // Carta enviada: o envelope sai do MORK pelo conector até "Ações".
    await p.waitForTimeout(2500);
    await enviarUma();
    await p.locator("[data-legenda] >> text=1 carta enviada").waitFor({ timeout: 60_000 });
    await p.waitForTimeout(450);
    await p.screenshot({ path: `${out}/${nome}-envelope-para-acoes.png` });
  }
}

async function aviso(p: Page, nome: string) {
  await abrir(p);
  await p.waitForTimeout(1200);
  await chegarResposta();
  await p.locator('[role="status"]', { hasText: /resposta.*na caixa/i }).waitFor({ timeout: 60_000 });
  await p.waitForTimeout(1000);
  await p.screenshot({ path: `${out}/${nome}-aviso-de-resposta.png` });
}

async function foco(p: Page, nome: string) {
  await abrir(p);
  await p.locator('[data-palco-vivo="coluna"] li[data-seat="verbo"] button').click({ modifiers: ["Alt"] });
  await p.locator("text=Foco · NIX").waitFor({ timeout: 10_000 });
  await p.mouse.move(2, 2);
  await p.waitForTimeout(900);
  await p.screenshot({ path: `${out}/${nome}-modo-foco.png` });
  await p.keyboard.press("Escape");
}

async function edicao(p: Page, nome: string) {
  const palco = await abrir(p);
  await p.getByRole("button", { name: /Editar palco/ }).click();
  const thao = palco.locator('li[data-seat="garimpo"] [data-corpo]');
  const caixa = await thao.boundingBox();
  const area = await palco.boundingBox();
  if (caixa && area) {
    const x0 = caixa.x + caixa.width / 2;
    const y0 = caixa.y + caixa.height / 2;
    await p.mouse.move(x0, y0);
    await p.mouse.down();
    await p.mouse.move(x0 - area.width * 0.08, y0 + area.height * 0.07, { steps: 8 });
    await p.mouse.up();
  }
  await p.waitForTimeout(600);
  await p.screenshot({ path: `${out}/${nome}-modo-edicao.png` });
  await p.getByRole("button", { name: "Restaurar layout" }).click();
  await p.getByRole("button", { name: "Pronto" }).click();
}

async function main() {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  for (const alvo of [
    { nome: "1440", viewport: { width: 1440, height: 900 }, escala: 2, largo: true },
    { nome: "390", viewport: { width: 390, height: 844 }, escala: 3, largo: false },
  ]) {
    const ctx = await b.newContext({ viewport: alvo.viewport, deviceScaleFactor: alvo.escala });
    const p = await ctx.newPage();
    await envelope(p, alvo.nome, alvo.largo);
    await aviso(p, alvo.nome);
    await foco(p, alvo.nome);
    await edicao(p, alvo.nome);
    await ctx.close();
  }
  await b.close();
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
