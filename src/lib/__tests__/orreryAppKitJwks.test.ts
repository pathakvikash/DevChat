import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi, beforeEach } from "vitest";

const signing = vi.hoisted(() => ({ getSigningKey: vi.fn() }));
vi.mock("@/lib/apps/signingKey", () => signing);
vi.mock("@/lib/site", () => ({ siteUrl: () => new URL("https://orrery.test/path") }));

import { signAppToken, signJwksAppToken } from "@/lib/apps/token";
import { OrreryAuthError, verifyHandoffToken, verifyOrreryToken } from "../../../kit/orrery-app-kit/src/token";
import { addToOrreryUrl, defineManifest, orreryAuthMode } from "../../../kit/orrery-app-kit/src/manifest";
import { GET as getJwks } from "@/app/.well-known/jwks.json/route";

const APP = "demo-app";
const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const kid = "fixture-kid";
const publicJwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "ES256", use: "sig" };

beforeEach(() => {
  signing.getSigningKey.mockReset().mockResolvedValue({ kid, privateKey, publicJwk });
  vi.restoreAllMocks();
});

describe("kit ES256 verification with Orrery JWKS", () => {
  it("verifies an Orrery-signed token using the mocked JWKS", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ keys: [publicJwk] }));
    const token = await signJwksAppToken({ appId: APP, email: "person@example.com" });
    const result = await verifyOrreryToken(`Bearer ${token}`, { appId: APP, orreryUrl: "https://orrery.test", jwks: true });
    expect(result.email).toBe("person@example.com");
    expect(fetchMock).toHaveBeenCalledWith("https://orrery.test/.well-known/jwks.json", { headers: { Accept: "application/json" } });
  });

  it("rejects a wrong audience and an expired token", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ keys: [publicJwk] }));
    const wrongAudience = await signJwksAppToken({ appId: "other-app", email: "person@example.com" });
    await expect(verifyOrreryToken(`Bearer ${wrongAudience}`, { appId: APP, orreryUrl: "https://orrery.test", jwks: true })).rejects.toThrow(/audience/);

    const now = Math.floor(Date.now() / 1000);
    const expired = await new (await import("jose")).SignJWT({ sub: "person@example.com", jti: "expired" })
      .setProtectedHeader({ alg: "ES256", kid })
      .setIssuer("https://orrery.test")
      .setAudience(APP)
      .setIssuedAt(now - 100)
      .setExpirationTime(now - 40)
      .sign(privateKey);
    await expect(verifyOrreryToken(`Bearer ${expired}`, { appId: APP, orreryUrl: "https://orrery.test", jwks: true })).rejects.toThrow(/expired/);
  });

  it("refetches once for an unknown kid and rejects it", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ keys: [publicJwk] }));
    const token = await new (await import("jose")).SignJWT({ sub: "person@example.com", jti: "unknown-kid" })
      .setProtectedHeader({ alg: "ES256", kid: "unknown-kid" })
      .setIssuer("https://orrery.test")
      .setAudience(APP)
      .setIssuedAt()
      .setExpirationTime("60s")
      .sign(privateKey);
    await expect(verifyOrreryToken(`Bearer ${token}`, { appId: APP, orreryUrl: "https://unknown-kid.test", jwks: true })).rejects.toThrow(/unknown signing key/);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects HS256 tokens when no shared secret is configured", async () => {
    const token = await signAppToken({ appId: APP, email: "person@example.com", secret: "shared-secret" });
    await expect(verifyOrreryToken(`Bearer ${token}`, { appId: APP, orreryUrl: "https://hs256.test", jwks: true })).rejects.toThrow(/unsupported alg/);
  });

  it("verifies JWKS SSO handoffs and kit helpers expose secretless setup", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ keys: [publicJwk] }));
    const token = await (await import("@/lib/apps/token")).signJwksHandoffToken({ appId: APP, email: "person@example.com" });
    expect(await verifyHandoffToken(token, { appId: APP, orreryUrl: "https://orrery.test", jwks: true })).toMatchObject({ email: "person@example.com" });

    vi.stubEnv("ORRERY_APP_SECRET", "");
    expect(orreryAuthMode()).toBe("orrery-jwks");
    const manifest = {
      manifestVersion: 1 as const, id: APP, name: "Demo", baseUrl: "https://demo.example",
      description: "", goodFor: "", mcp: { url: "https://demo.example/mcp" }, auth: "orrery-jwks" as const, permission: "read" as const,
    };
    expect(defineManifest(manifest).auth).toBe("orrery-jwks");
    expect(addToOrreryUrl("https://demo.example", "https://orrery.test")).toBe("https://orrery.test/settings/apps?add=https%3A%2F%2Fdemo.example");
    vi.unstubAllEnvs();
  });

  it("requires explicit JWKS mode when no secret is supplied", () => {
    expect(() => verifyOrreryToken("Bearer x.y.z", { appId: APP })).toThrow(new OrreryAuthError("app secret not configured"));
    expect(() => verifyHandoffToken("x.y.z", { appId: APP })).toThrow(new OrreryAuthError("app secret not configured"));
  });

  it("rejects the wrong issuer and alg none in explicit JWKS mode", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ keys: [publicJwk] }));
    const { SignJWT } = await import("jose");
    const wrongIssuer = await new SignJWT({ sub: "person@example.com", jti: "wrong-issuer" })
      .setProtectedHeader({ alg: "ES256", kid })
      .setIssuer("https://evil.test")
      .setAudience(APP)
      .setIssuedAt()
      .setExpirationTime("60s")
      .sign(privateKey);
    await expect(verifyOrreryToken(`Bearer ${wrongIssuer}`, { appId: APP, orreryUrl: "https://orrery.test", jwks: true })).rejects.toThrow(/issuer/);

    const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
    const none = `${b64({ alg: "none", typ: "JWT" })}.${b64({})}.`;
    await expect(verifyOrreryToken(`Bearer ${none}`, { appId: APP, orreryUrl: "https://orrery.test", jwks: true })).rejects.toThrow(/unsupported alg/);
  });

  it("rejects a JWKS entry with a private field and never publishes it", async () => {
    const privateJwk = privateKey.export({ format: "jwk" });
    const jwkWithPrivateField = { ...publicJwk, d: privateJwk.d };
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ keys: [jwkWithPrivateField] }));
    const token = await signJwksAppToken({ appId: APP, email: "person@example.com" });
    // A fresh JWKS URL so an earlier test's cached public-only key is not reused.
    await expect(
      verifyOrreryToken(`Bearer ${token}`, { appId: APP, orreryUrl: "https://orrery.test", jwksUrl: "https://orrery.test/keys-with-d.json", jwks: true }),
    ).rejects.toThrow(/invalid signing key/);

    signing.getSigningKey.mockResolvedValue({ kid, privateKey, publicJwk: jwkWithPrivateField });
    const response = await getJwks();
    expect((await response.json()).keys[0]).not.toHaveProperty("d");
  });

  it("limits concurrent unknown-kid refetches to one per URL", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return Response.json({ keys: [publicJwk] });
    });
    const { SignJWT } = await import("jose");
    const tokens = await Promise.all(Array.from({ length: 50 }, (_, index) =>
      new SignJWT({ sub: "person@example.com", jti: `random-kid-${index}` })
        .setProtectedHeader({ alg: "ES256", kid: `random-kid-${index}` })
        .setIssuer("https://orrery.test")
        .setAudience(APP)
        .setIssuedAt()
        .setExpirationTime("60s")
        .sign(privateKey),
    ));

    await Promise.all(tokens.map((token) => expect(
      verifyOrreryToken(`Bearer ${token}`, { appId: APP, orreryUrl: "https://kid-flood.test", jwks: true }),
    ).rejects.toThrow(/unknown signing key/)));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
