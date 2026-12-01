import { describe, expect, it, vi, beforeEach } from "vitest";

const { store } = vi.hoisted(() => ({ store: new Map<string, string>() }));
vi.mock("@/lib/settings", () => ({
  getSettingsKey: vi.fn(async (_u: string, k: string) => store.get(k) ?? null),
  getSettingsKeys: vi.fn(async () => ({})),
  setSettingsKey: vi.fn(async (_u: string, k: string, v: string) => void store.set(k, v)),
  deleteSettingsKey: vi.fn(),
  maskKey: (k: string) => k,
}));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("u1") }));
vi.mock("@/lib/providerDetect", () => ({ detectionAvailable: () => false }));
vi.mock("@/lib/hostAccess", () => ({ canUseHostTools: vi.fn(), hostToolsReason: vi.fn() }));

import { PUT } from "@/app/api/settings/keys/route";
import { cleanSignupSource, PUBLIC_PATHS } from "@/lib/site";

const put = (body: object) => PUT(new Request("http://x/api/settings/keys", { method: "PUT", body: JSON.stringify(body) }) as never);

beforeEach(() => store.clear());

describe("signupSource", () => {
  it("accepts only public paths", () => {
    expect(cleanSignupSource("/")).toBe("/");
    expect(cleanSignupSource(PUBLIC_PATHS[1])).toBe(PUBLIC_PATHS[1]);
    for (const bad of ["/settings", "/features/nope", "https://evil.test/", "", 5, null]) expect(cleanSignupSource(bad)).toBeNull();
  });

  it("is saved once; later values are ignored, bad values are rejected", async () => {
    expect((await (await put({ signupSource: "/settings" })).json()).updated).toEqual([]);
    expect(store.has("signupSource")).toBe(false);
    expect((await (await put({ signupSource: PUBLIC_PATHS[1] })).json()).updated).toEqual(["signupSource"]);
    expect((await (await put({ signupSource: "/" })).json()).updated).toEqual([]);
    expect(store.get("signupSource")).toBe(PUBLIC_PATHS[1]);
  });
});
