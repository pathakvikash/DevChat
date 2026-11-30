import { afterEach, describe, it, expect, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
const findUnique = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { appSetting: { findMany, findUnique } } }));

import { decryptValue, encryptValue, getSettingsKey, getSettingsKeys } from "@/lib/settings";
import { PROVIDERS } from "@/lib/providers";

/** A value encrypted under AUTH_SECRET "old", with the server now running under "new". */
function staleValue() {
  vi.stubEnv("AUTH_SECRET", "old");
  const stored = encryptValue("sk-old");
  vi.stubEnv("AUTH_SECRET", "new");
  return stored;
}

describe("settings written under another AUTH_SECRET", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("decryptValue throws a plain message naming the provider, never the crypto error", () => {
    const stored = staleValue();
    expect(() => decryptValue(stored, PROVIDERS[0].settingKey)).toThrow(
      new RegExp(`saved API key for ${PROVIDERS[0].label} can't be read.*Settings`),
    );
    expect(() => decryptValue(stored)).toThrow(/can't be read/);
  });

  it("keeps the crypto error out of the message but in cause", () => {
    const stored = staleValue();
    let err: Error | undefined;
    try {
      decryptValue(stored);
    } catch (e) {
      err = e as Error;
    }
    expect(err?.message).not.toMatch(/authenticate/);
    expect(String(err?.cause)).toMatch(/authenticate/);
  });

  it("getSettingsKeys skips the unreadable row, loads the rest and names it", async () => {
    const bad = staleValue();
    findMany.mockResolvedValue([
      { key: "a", value: bad },
      { key: "b", value: encryptValue("ok") },
    ]);
    const unreadable: string[] = [];
    expect(await getSettingsKeys("u", ["a", "b"], unreadable)).toEqual({ b: "ok" });
    expect(unreadable).toEqual(["a"]);
  });

  it("getSettingsKey returns null for an unreadable row", async () => {
    findUnique.mockResolvedValue({ value: staleValue() });
    expect(await getSettingsKey("u", "a")).toBeNull();
  });
});
