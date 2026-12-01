import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  row: null as null | { id: string; userId: null; key: string; value: string },
  findUnique: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
}));
vi.mock("@/lib/db", () => ({
  prisma: {
    appSetting: { findUnique: state.findUnique, create: state.create, update: state.update },
  },
}));

import { GET } from "@/app/.well-known/jwks.json/route";
import { getSigningKey } from "@/lib/apps/signingKey";
import { exportJWK, generateKeyPair } from "jose";
import { decryptValue, encryptValue } from "@/lib/settings";

beforeEach(() => {
  process.env.AUTH_SECRET = "test-key-storage-secret";
  state.row = null;
  state.findUnique.mockReset().mockImplementation(async () => state.row);
  state.create.mockReset().mockImplementation(async ({ data }) => {
    state.row = data;
    return data;
  });
});

describe("Orrery JWKS signing key", () => {
  it("shares one stored key between concurrent first calls", async () => {
    const [a, b] = await Promise.all([getSigningKey(), getSigningKey()]);
    expect(a.kid).toBe(b.kid);
    expect(state.create).toHaveBeenCalledTimes(1);
    expect(state.row?.id).toBe("orrery-signing-key");
    expect(state.row?.userId).toBeNull();
    expect(state.row?.value).not.toContain('"privateKey"');
    expect(decryptValue(state.row!.value)).toContain('"d"');
  });

  it("publishes one ES256 signing key without private fields", async () => {
    const response = await GET();
    const body = await response.json();
    expect(response.headers.get("cache-control")).toBe("public, max-age=300");
    expect(body.keys).toHaveLength(1);
    expect(body.keys[0]).toMatchObject({ kty: "EC", crv: "P-256", alg: "ES256", use: "sig" });
    expect(body.keys[0].kid).toBeTruthy();
    expect(body.keys[0]).not.toHaveProperty("d");
  });

  it("re-reads and returns the winning key after a create unique conflict", async () => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    const winner = {
      id: "orrery-signing-key",
      userId: null,
      key: "orrery-signing-key",
      value: encryptValue(JSON.stringify({ kid: "winner-kid", privateKey: await exportJWK(privateKey) })),
    };
    let lookup = 0;
    state.findUnique.mockReset().mockImplementation(async () => (++lookup === 1 ? null : winner));
    state.create.mockReset().mockRejectedValue(Object.assign(new Error("unique conflict"), { code: "P2002" }));

    vi.resetModules();
    const { getSigningKey: getFreshSigningKey } = await import("@/lib/apps/signingKey");
    const key = await getFreshSigningKey();

    expect(key.kid).toBe("winner-kid");
    expect(lookup).toBe(2);
  });

  it("replaces a stored key that no longer decrypts (AUTH_SECRET rotated)", async () => {
    const { privateKey } = await generateKeyPair("ES256", { extractable: true });
    process.env.AUTH_SECRET = "old-secret";
    state.row = {
      id: "orrery-signing-key",
      userId: null,
      key: "orrery-signing-key",
      value: encryptValue(JSON.stringify({ kid: "old-kid", privateKey: await exportJWK(privateKey) })),
    };
    process.env.AUTH_SECRET = "new-secret";
    state.update.mockReset().mockImplementation(async ({ data }) => {
      state.row = { ...state.row!, ...data };
      return state.row;
    });

    vi.resetModules();
    const { getSigningKey: getFreshSigningKey } = await import("@/lib/apps/signingKey");
    const key = await getFreshSigningKey();

    expect(state.update).toHaveBeenCalledTimes(1);
    expect(key.kid).not.toBe("old-kid");
    expect(JSON.parse(decryptValue(state.row!.value)).kid).toBe(key.kid);
  });
});
