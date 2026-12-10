import { describe, expect, it } from "vitest";
import { loteForaDoDescanso, separarContatosEmDescanso } from "@/lib/outbound/descanso";

describe("exceção ao descanso por lote", () => {
  const now = new Date("2026-12-14T12:00:00-03:00");
  const historico = {
    enrollments: [
      { id: "e1", contactId: "c1", campaignSlug: "construcao-nova-receita", status: "finished" },
    ] as never[],
    sends: [],
  };

  it("só o lote registrado passa", () => {
    expect(loteForaDoDescanso("reenvio-2026-12")).toBe(true);
    expect(loteForaDoDescanso("outro-lote")).toBe(false);
    expect(loteForaDoDescanso(undefined)).toBe(false);
  });

  it("carta do lote liberado segue; a de outro lote continua em descanso", () => {
    const r = separarContatosEmDescanso(
      [
        { id: "l1", contactId: "c1", lote: "reenvio-2026-12" },
        { id: "l2", contactId: "c1", lote: "outro-lote" },
      ],
      historico,
      now,
    );
    expect(r.seguem.map((l) => l.id)).toEqual(["l1"]);
    expect(r.pulados.map((p) => p.letterId)).toEqual(["l2"]);
  });
});
