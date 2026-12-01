import { describe, it, expect, vi } from "vitest";
import { builtInPersonas, seedBuiltInPersonas } from "@/lib/builtInPersonas";

describe("seedBuiltInPersonas", () => {
  it("creates each built-in with a fixed id and survives a concurrent create (P2002)", async () => {
    const create = vi.fn().mockRejectedValue(Object.assign(new Error("dup"), { code: "P2002" }));
    const db: any = { persona: { findFirst: vi.fn().mockResolvedValue(null), create } };
    expect(await seedBuiltInPersonas(db)).toBe(builtInPersonas.length);
    const ids = create.mock.calls.map((c) => c[0].data.id);
    expect(new Set(ids).size).toBe(builtInPersonas.length);
    expect(ids.every((i: string) => /^builtin-[a-z0-9-]+$/.test(i))).toBe(true);
  });

  it("rethrows other errors and skips create when the row exists", async () => {
    const db: any = { persona: { findFirst: vi.fn().mockResolvedValue({ id: "x" }), create: vi.fn() } };
    await seedBuiltInPersonas(db);
    expect(db.persona.create).not.toHaveBeenCalled();
    db.persona.findFirst.mockResolvedValue(null);
    db.persona.create.mockRejectedValue(new Error("boom"));
    await expect(seedBuiltInPersonas(db)).rejects.toThrow("boom");
  });
});
