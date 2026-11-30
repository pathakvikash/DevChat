import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import { decryptValue, encryptValue } from "@/lib/settings";
import { PROVIDERS } from "@/lib/providers";

describe("decryptValue with a changed AUTH_SECRET", () => {
  it("throws a plain message naming the provider, never the crypto error", () => {
    vi.stubEnv("AUTH_SECRET", "old");
    const stored = encryptValue("sk-secret");
    vi.stubEnv("AUTH_SECRET", "new");
    expect(() => decryptValue(stored, PROVIDERS[0].settingKey)).toThrow(
      new RegExp(`saved API key for ${PROVIDERS[0].label} can't be read.*Settings`),
    );
    expect(() => decryptValue(stored)).toThrow(/can't be read/);
    vi.unstubAllEnvs();
  });
});
