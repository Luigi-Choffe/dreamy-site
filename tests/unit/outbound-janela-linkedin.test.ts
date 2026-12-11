import { describe, expect, it } from "vitest";
import { janelaIdealLinkedin, rotuloJanela } from "@/lib/outbound/janela-linkedin";

const sp = (s: string) => new Date(`${s}-03:00`);

describe("janela ideal do LinkedIn depois do e-mail", () => {
  it("começa 1 hora depois do e-mail, no quarto de hora seguinte, e dura 2 horas", () => {
    const j = janelaIdealLinkedin(sp("2026-12-11T10:28:00"), sp("2026-12-11T10:40:00"));
    expect(j.inicio).toEqual(sp("2026-12-11T11:30:00"));
    expect(j.fim).toEqual(sp("2026-12-11T13:30:00"));
    expect(j.estado).toBe("cedo");
    expect(rotuloJanela(j, sp("2026-12-11T10:40:00"))).toBe("hoje, das 11:30 às 13:30");
  });

  it("nunca antes do e-mail: na hora certa e depois dela", () => {
    const e = sp("2026-12-11T09:05:00");
    expect(janelaIdealLinkedin(e, sp("2026-12-11T10:30:00")).estado).toBe("agora");
    expect(janelaIdealLinkedin(e, sp("2026-12-11T15:00:00")).estado).toBe("passou");
  });

  it("e-mail no fim da tarde de sexta passa para segunda de manhã", () => {
    const j = janelaIdealLinkedin(sp("2026-12-11T15:30:00"), sp("2026-12-11T15:31:00"));
    expect(j.inicio).toEqual(sp("2026-12-14T09:00:00"));
    expect(j.fim).toEqual(sp("2026-12-14T11:00:00"));
  });

  it("a janela não passa das 17:30", () => {
    const j = janelaIdealLinkedin(sp("2026-12-15T14:50:00"), sp("2026-12-15T14:51:00"));
    expect(j.inicio).toEqual(sp("2026-12-15T16:00:00"));
    expect(j.fim).toEqual(sp("2026-12-15T17:30:00"));
  });
});
