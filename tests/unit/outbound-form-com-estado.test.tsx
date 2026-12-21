import { describe, expect, it } from "vitest";
import { devolverAoForm } from "../../src/app/interno/outbound/form-com-estado";

/** O form não pode perder o que foi digitado quando a action devolve erro (o react-dom 19 limpa o form). */
describe("devolverAoForm", () => {
  it("texto, área de texto, seleção e marcações voltam; campo escondido fica como está", () => {
    document.body.innerHTML = `
      <form id="f">
        <input type="hidden" name="demo" value="1" />
        <input name="titulo" value="" />
        <textarea name="corpo"></textarea>
        <select name="classe"><option value="a">A</option><option value="b">B</option></select>
        <input type="checkbox" name="avisar" value="sim" />
        <input type="radio" name="tom" value="direto" /><input type="radio" name="tom" value="leve" />
        <input name="item" value="" /><input name="item" value="" />
      </form>`;
    const form = document.getElementById("f") as HTMLFormElement;
    const enviado = new FormData();
    enviado.set("demo", "0");
    enviado.set("titulo", "Assunto digitado");
    enviado.set("corpo", "Texto longo da resposta.");
    enviado.set("classe", "b");
    enviado.set("avisar", "sim");
    enviado.set("tom", "leve");
    enviado.append("item", "primeiro");
    enviado.append("item", "segundo");
    form.reset();
    devolverAoForm(form, enviado);
    const valor = (nome: string) => (form.elements.namedItem(nome) as HTMLInputElement).value;
    expect(valor("titulo")).toBe("Assunto digitado");
    expect(valor("corpo")).toBe("Texto longo da resposta.");
    expect(valor("classe")).toBe("b");
    expect(valor("demo")).toBe("1");
    expect((form.querySelector('[name="avisar"]') as HTMLInputElement).checked).toBe(true);
    expect([...form.querySelectorAll<HTMLInputElement>('[name="tom"]')].map((r) => r.checked)).toEqual([false, true]);
    expect([...form.querySelectorAll<HTMLInputElement>('[name="item"]')].map((i) => i.value)).toEqual([
      "primeiro",
      "segundo",
    ]);
  });
});
