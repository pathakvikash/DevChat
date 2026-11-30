import { describe, it, expect, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { appSetting: { findMany, findUnique: vi.fn() } } }));

import { decryptValue, encryptValue, getSettingsKeys } from "@/lib/settings";
import { PROVIDERS } from "@/lib/providers";

describe("settings written under another AUTH_SECRET", () => {
  it("decryptValue throws a plain message naming the provider, never the crypto error", () => {
    vi.stubEnv("AUTH_SECRET", "old");
    const stored = encryptValue("sk-secret");
    vi.stubEnv("AUTH_SECRET", "new");
    expect(() => decryptValue(stored, PROVIDERS[0].settingKey)).toThrow(
      new RegExp(`saved API key for ${PROVIDERS[0].label} can't be read.*Settings`),
    );
    expect(() => decryptValue(stored)).toThrow(/can't be read/);
    vi.unstubAllEnvs();
  });

  it("getSettingsKeys skips the unreadable row, loads the rest and names it", async () => {
    vi.stubEnv("AUTH_SECRET", "old");
    const bad = encryptValue("sk-old");
    vi.stubEnv("AUTH_SECRET", "new");
    findMany.mockResolvedValue([
      { key: "a", value: bad },
      { key: "b", value: encryptValue("ok") },
    ]);
    const unreadable: string[] = [];
    expect(await getSettingsKeys("u", ["a", "b"], unreadable)).toEqual({ b: "ok" });
    expect(unreadable).toEqual(["a"]);
    vi.unstubAllEnvs();
  });
});
