/**
 * Prova visual do modo demonstração (`?demo=1`): em quatro larguras, mede o palco
 * por 40 s e falha se o crachá, o balão ou o corpo de um agente encostar em outro
 * (ou no aviso de reunião), se algo sair da tela ou se aparecer erro no console.
 * Ao final salva um print de cada palco visível. Precisa do `pnpm dev` no ar.
 * Uso: `pnpm exec tsx scripts/dev/demo-vivo-shots.ts [pasta]`
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const out = process.argv[2] ?? "docs/qa/demo-vivo";
let falhas = 0;
(async () => {
  await mkdir(out, { recursive: true });
  const b = await chromium.launch();
  for (const [nome, w, h] of [
    ["1728", 1728, 1000],
    ["1440", 1440, 900],
    ["1024", 1024, 800],
    ["390", 390, 844],
  ] as const) {
    const p = await (await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2 })).newPage();
    p.on("console", (m) => {
      if (m.type() !== "error") return;
      falhas += 1;
      console.log(nome, "ERRO", m.text().slice(0, 300));
    });
    p.on("pageerror", (e) => {
      falhas += 1;
      console.log(nome, "ERRO DE PÁGINA", e.message.slice(0, 300));
    });
    await p.goto("http://localhost:3000/interno/outbound/mork?demo=1", { waitUntil: "load", timeout: 120000 });
    await p.locator(".aqua-stage:visible").first().scrollIntoViewIfNeeded();
    // Caça a sobreposições: 40 s medindo crachás, corpos e balões de agentes DIFERENTES, a festa e a linha da sala.
    const achados = await p.evaluate(async () => {
      const casos = new Map<string, number>();
      const fim = performance.now() + 40000;
      let festa = 0;
      let minimo = 6;
      let amostras = 0;
      while (performance.now() < fim) {
        await new Promise((r) => setTimeout(r, 250));
        amostras += 1;
        for (const palco of document.querySelectorAll<HTMLElement>(".aqua-stage")) {
          if (!palco.offsetParent) continue;
          const cx: Array<{ q: string; t: string; r: DOMRect }> = [];
          for (const li of palco.querySelectorAll<HTMLElement>("li[data-seat]")) {
            const q = li.dataset.seat!;
            const c = li.querySelector("[data-corpo]");
            if (c) cx.push({ q, t: "corpo", r: c.getBoundingClientRect() });
            const k = li.querySelector(".aqua-cracha");
            if (k) cx.push({ q, t: "cracha", r: k.getBoundingClientRect() });
            const bl = li.querySelector("[data-balao] > span");
            if (bl) cx.push({ q, t: "balao", r: bl.getBoundingClientRect() });
          }
          const f = palco.querySelector("[role=status]");
          if (f) {
            festa += 1;
            cx.push({ q: "festa", t: "festa", r: f.getBoundingClientRect() });
          }
          const linha = [...palco.children].find((e) => e.className.includes?.("h-5"));
          if (linha) cx.push({ q: "linha", t: "linha", r: linha.getBoundingClientRect() });
          for (let i = 0; i < cx.length; i++)
            for (let j = i + 1; j < cx.length; j++) {
              const A = cx[i]!,
                B = cx[j]!;
              if (A.q === B.q) continue;
              const dx = Math.min(A.r.right, B.r.right) - Math.max(A.r.left, B.r.left);
              const dy = Math.min(A.r.bottom, B.r.bottom) - Math.max(A.r.top, B.r.top);
              if (dx > 2 && dy > 2) {
                const k = `${palco.clientWidth}px ${A.q}.${A.t} x ${B.q}.${B.t}`;
                casos.set(k, Math.max(casos.get(k) ?? 0, Math.round(dy)));
              }
            }
          for (const c of cx)
            if (c.r.left < 0 || c.r.right > innerWidth + 1) casos.set(`fora da tela ${c.q}.${c.t}`, 1);
          const n = Number(palco.closest("section")?.textContent?.match(/(\d) de 6/)?.[1] ?? 6);
          minimo = Math.min(minimo, n);
        }
      }
      return { casos: [...casos], festa, minimo, amostras };
    });
    falhas += achados.casos.length;
    console.log(nome, JSON.stringify(achados));
    for (const s of await p.locator(".aqua-stage:visible").all())
      await s.screenshot({ path: `${out}/${nome}-stage-${Math.round((await s.boundingBox())!.width)}.png` });
    await p.close();
  }
  await b.close();
  process.exitCode = falhas > 0 ? 1 : 0;
})();
