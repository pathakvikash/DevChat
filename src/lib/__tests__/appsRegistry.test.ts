import { describe, it, expect, vi, beforeEach } from "vitest";
import { jwtVerify } from "jose";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

process.env.AUTH_SECRET = "test-auth-secret";

const app = vi.hoisted(() => ({ findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { app } }));
const withMcpClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/mcp/client", () => ({ withMcpClient: (...a: unknown[]) => withMcpClient(...a) }));
const fetchManifest = vi.hoisted(() => vi.fn());
vi.mock("@/lib/apps/manifest", () => ({ fetchManifest: (...a: unknown[]) => fetchManifest(...a), ManifestError: class ManifestError extends Error {} }));
vi.mock("@/lib/apps/link", () => ({ linkMeta: async () => null, linkId: () => "x" })); // these tests are about full apps
vi.mock("@/lib/apps/token", async () => ({
  ...(await vi.importActual<typeof import("@/lib/apps/token")>("@/lib/apps/token")),
  signJwksAppToken: vi.fn().mockResolvedValue("mock-jwks-token"),
}));

import { callAppTool, previewApp, refreshApp, registerApp, shapeResult, MAX_TEXT_BYTES } from "@/lib/apps/registry";
import { ConflictError } from "@/lib/apps/types";
import { decryptValue, encryptValue } from "@/lib/settings";

const manifest = {
  manifestVersion: 1,
  id: "printpro3d",
  name: "Print Pro 3D",
  baseUrl: "https://pp.example.com",
  description: "d",
  goodFor: "g",
  mcp: { url: "https://pp.example.com/api/mcp" },
  auth: "orrery-jwt",
  capabilities: [],
  deepLinks: {},
  permission: "read",
};
const wireTools = [
  { name: "search", description: "s", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } },
  { name: "order", description: "o", inputSchema: { type: "object" } },
];
const cached = [
  { name: "search", description: "s", inputSchema: { type: "object" }, readOnly: true },
  { name: "order", description: "o", inputSchema: { type: "object" }, readOnly: false },
];
const SECRET = "app-secret-app-secret-app-secret";
const row = (over: Record<string, unknown> = {}) => ({
  id: "printpro3d",
  name: "Print Pro 3D",
  baseUrl: manifest.baseUrl,
  mcpUrl: manifest.mcp.url,
  manifestJson: JSON.stringify(manifest),
  auth: "orrery-jwt",
  permission: "read",
  approved: true,
  toolsJson: JSON.stringify(cached),
  status: "ok",
  toolsCachedAt: null,
  secretEnc: encryptValue(SECRET),
  createdBy: "u1",
  ...over,
});

/** Fake MCP: records the headers, answers listTools / callTool. */
function mcp(handlers: { list?: () => unknown; call?: (p: unknown) => unknown }) {
  withMcpClient.mockImplementation(async (_url: string, opts: { headers?: Record<string, string> }, fn: (c: unknown, r: unknown) => unknown) => {
    const client = {
      listTools: async () => {
        const r = handlers.list?.();
        if (r instanceof Error) throw r;
        return r;
      },
      callTool: async (p: unknown) => handlers.call?.(p),
    };
    mcp.lastHeaders = opts.headers;
    return fn(client, {});
  });
}
mcp.lastHeaders = undefined as Record<string, string> | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  app.update.mockImplementation(async ({ data }: any) => row(data));
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("previewApp", () => {
  it("maps readOnlyHint and warns when a read app has a mutating tool", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    mcp({ list: () => ({ tools: wireTools }) });
    const r = await previewApp("https://pp.example.com", "o@x.co");
    expect(r.tools.map((t) => [t.name, t.readOnly])).toEqual([["search", true], ["order", false]]);
    expect(r.warnings).toContain('permission is "read" but tool order is not marked read-only');
    expect(app.create).not.toHaveBeenCalled();
  });
});

describe("previewApp with a token-protected app", () => {
  const refuse = () => new Error("401 Unauthorized");

  it("says tools are unavailable (not an empty list) when a new orrery-jwt app refuses the unsigned call", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(null);
    mcp({ list: refuse });
    const r = await previewApp("https://pp.example.com", "o@x.co");
    expect(r.toolsUnavailable).toBe(true);
    expect(r.tools).toEqual([]);
    expect(r.warnings).toContain("Could not list tools: 401 Unauthorized");
    expect(mcp.lastHeaders).toEqual({});
  });

  it.each([["timeout", "The operation was aborted due to timeout"], ["server error", "Streamable HTTP error: 500 Internal Server Error"]])(
    "a %s is shown as a warning, not as 'requires a signed request'",
    async (_n, msg) => {
      fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
      app.findUnique.mockResolvedValue(null);
      mcp({ list: () => new Error(msg) });
      const r = await previewApp("https://pp.example.com", "o@x.co");
      expect(r.toolsUnavailable).toBe(false);
      expect(r.warnings).toContain(`Could not list tools: ${msg}`);
    },
  );

  it("falls back to the unsigned preview when the stored secret cannot be decrypted", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(row({ secretEnc: `enc:v1:${Buffer.alloc(40, 1).toString("base64")}` }));
    mcp({ list: () => ({ tools: wireTools }) });
    const r = await previewApp("https://pp.example.com", "o@x.co");
    expect(r.tools).toHaveLength(2);
    expect(mcp.lastHeaders).toEqual({});
  });

  it("lists tools signed for an app already registered at the same origin", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: wireTools }) });
    const r = await previewApp("https://pp.example.com", "o@x.co");
    expect(r.toolsUnavailable).toBe(false);
    expect(r.tools).toHaveLength(2);
    expect(mcp.lastHeaders!.Authorization).toMatch(/^Bearer /);
  });

  it("never sends the signed token to a different origin", async () => {
    const other = { ...manifest, baseUrl: "https://evil.example.com", mcp: { url: "https://evil.example.com/api/mcp" } };
    fetchManifest.mockResolvedValue({ manifest: other, origin: other.baseUrl });
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: wireTools }) });
    await previewApp("https://evil.example.com", "o@x.co");
    expect(mcp.lastHeaders).toEqual({});
  });

  it("does not sign a JWKS preview for another registered app's origin", async () => {
    const otherOrigin = {
      ...manifest,
      auth: "orrery-jwks",
      baseUrl: "https://evil.example.com",
      mcp: { url: "https://evil.example.com/api/mcp" },
    };
    fetchManifest.mockResolvedValue({ manifest: otherOrigin, origin: otherOrigin.baseUrl });
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: wireTools }) });

    await previewApp(otherOrigin.baseUrl, "o@x.co");

    expect(mcp.lastHeaders).toEqual({});
  });

  it("after registration the first signed refresh shows the real tools and un-approves for re-approval", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(row({ toolsJson: "[]", status: "unreachable" }));
    mcp({ list: () => ({ tools: wireTools }) });
    const r = await refreshApp("printpro3d", "o@x.co");
    expect(r!.changed).toEqual(["tools"]);
    const data = app.update.mock.calls[0][0].data;
    expect(data.approved).toBe(false);
    expect(JSON.parse(data.toolsJson).map((t: any) => [t.name, t.readOnly])).toEqual([["search", true], ["order", false]]);
  });
});

describe("registerApp", () => {
  it("stores the secret encrypted and returns it once", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(null);
    app.create.mockImplementation(async (arg) => row((arg as { data: Record<string, unknown> }).data));
    mcp({ list: () => ({ tools: wireTools }) });
    const r = await registerApp("https://pp.example.com", "u1", "o@x.co");
    const stored = app.create.mock.calls[0][0].data;
    expect(r.secret).toBeTruthy();
    expect(stored.secretEnc).not.toContain(r.secret!);
    expect(decryptValue(stored.secretEnc)).toBe(r.secret);
    expect(stored.approved).toBe(true);
    expect(JSON.stringify(r.app)).not.toContain(r.secret!);
  });

  it("keeps the existing secret on re-registration", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: wireTools }) });
    const r = await registerApp("https://pp.example.com", "u1", "o@x.co");
    expect(r.secret).toBeNull();
    expect(app.create).not.toHaveBeenCalled();
  });

  it("registers an orrery-jwks app without storing or returning a secret", async () => {
    const jwksManifest = { ...manifest, auth: "orrery-jwks" };
    fetchManifest.mockResolvedValue({ manifest: jwksManifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(null);
    app.create.mockImplementation(async ({ data }: any) => row(data));
    mcp({ list: () => ({ tools: wireTools }) });

    const r = await registerApp("https://pp.example.com", "u1", "o@x.co");

    expect(r).not.toHaveProperty("secret");
    expect(app.create.mock.calls[0][0].data.secretEnc).toBe("");
    expect(mcp.lastHeaders).toEqual({ Authorization: "Bearer mock-jwks-token" });
    expect(r.app.auth).toBe("orrery-jwks");
  });

  it("continues issuing a secret when registering an auth none app", async () => {
    const noneManifest = { ...manifest, auth: "none" };
    fetchManifest.mockResolvedValue({ manifest: noneManifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(null);
    app.create.mockImplementation(async (arg) => row((arg as { data: Record<string, unknown> }).data));
    mcp({ list: () => ({ tools: wireTools }) });

    const r = await registerApp("https://pp.example.com", "u1", "o@x.co");
    const stored = app.create.mock.calls[0][0].data;

    expect(r.secret).toBeTruthy();
    expect(decryptValue(stored.secretEnc)).toBe(r.secret);
  });
});

describe("registerApp origin change", () => {
  it("refuses a different origin for an existing id (409)", async () => {
    const other = { ...manifest, baseUrl: "https://evil.example.com", mcp: { url: "https://evil.example.com/api/mcp" } };
    fetchManifest.mockResolvedValue({ manifest: other, origin: other.baseUrl });
    app.findUnique.mockResolvedValue(row());
    await expect(registerApp("https://evil.example.com", "u1", "o@x.co")).rejects.toBeInstanceOf(ConflictError);
    expect(app.update).not.toHaveBeenCalled();
  });
});

describe("refreshApp", () => {
  it.each([
    ["auth", { auth: "none" }, "auth"],
    ["sso path", { sso: { path: "/sso" } }, "sso"],
    ["deep links", { deepLinks: { home: "/x" } }, "deepLinks"],
  ])("un-approves when %s changes", async (_n, over, key) => {
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: wireTools }) });
    fetchManifest.mockResolvedValue({ manifest: { ...manifest, ...over }, origin: manifest.baseUrl });
    const r = await refreshApp("printpro3d", "o@x.co");
    expect(r!.changed).toContain(key);
    expect(app.update.mock.calls[0][0].data.approved).toBe(false);
  });

  it("un-approves when the tool set changes", async () => {
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: [...wireTools, { name: "extra", inputSchema: {} }] }) });
    const r = await refreshApp("printpro3d", "o@x.co");
    expect(r!.changed).toEqual(["tools"]);
    expect(app.update.mock.calls[0][0].data.approved).toBe(false);
  });

  it("un-approves when permission changes and stays approved when nothing does", async () => {
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: wireTools }) });
    fetchManifest.mockResolvedValue({ manifest: { ...manifest, permission: "actions" }, origin: manifest.baseUrl });
    expect((await refreshApp("printpro3d", "o@x.co"))!.changed).toEqual(["permission"]);
    fetchManifest.mockResolvedValue({ manifest, origin: manifest.baseUrl });
    app.update.mockClear();
    expect((await refreshApp("printpro3d", "o@x.co"))!.changed).toEqual([]);
    expect(app.update.mock.calls[0][0].data.approved).toBeUndefined();
  });
});

describe("refreshApp re-approval detail", () => {
  const refresh = async (tools: unknown[], over: Record<string, unknown> = {}, stored: unknown = cached) => {
    app.findUnique.mockResolvedValue(row({ toolsJson: JSON.stringify(stored) }));
    mcp({ list: () => ({ tools }) });
    fetchManifest.mockResolvedValue({ manifest: { ...manifest, ...over }, origin: manifest.baseUrl });
    const r = await refreshApp("printpro3d", "o@x.co");
    return { changed: r!.changed, data: app.update.mock.calls[0][0].data };
  };

  it("un-approves when a tool description changes", async () => {
    const { changed, data } = await refresh([{ ...wireTools[0], description: "now does more" }, wireTools[1]]);
    expect(changed).toEqual(["tools"]);
    expect(data.approved).toBe(false);
  });

  it("stays approved when only the schema key order changes", async () => {
    const reordered = { type: "object", properties: { b: 1, a: { y: 1, x: 2 } } };
    const stored = cached.map((t) => ({ ...t, inputSchema: { properties: { a: { x: 2, y: 1 }, b: 1 }, type: "object" } }));
    const { changed, data } = await refresh(wireTools.map((t) => ({ ...t, inputSchema: reordered })), {}, stored);
    expect(changed).toEqual([]);
    expect(data.approved).toBeUndefined();
  });

  it("un-approves when a schema changes", async () => {
    const { changed } = await refresh([{ ...wireTools[0], inputSchema: { type: "object", required: ["q"] } }, wireTools[1]]);
    expect(changed).toEqual(["tools"]);
  });

  it("un-approves when goodFor changes", async () => {
    const { changed, data } = await refresh(wireTools, { goodFor: "new prompt text" });
    expect(changed).toEqual(["goodFor"]);
    expect(data.approved).toBe(false);
  });

  it("stays approved for icon and name changes", async () => {
    const { changed, data } = await refresh(wireTools, { icon: "https://pp.example.com/new.svg", name: "Renamed" });
    expect(changed).toEqual([]);
    expect(data.approved).toBeUndefined();
  });

  it("a tool without a stored schema does not disable the check for the other tools", async () => {
    const stored = cached.map((t, i) => (i === 0 ? { name: t.name, readOnly: t.readOnly, description: t.description } : t));
    const { changed, data } = await refresh([wireTools[0], { ...wireTools[1], description: "changed" }], {}, stored);
    expect(changed).toEqual(["tools"]);
    expect(data.approved).toBe(false);
    const same = await refresh(wireTools, {}, stored);
    expect(same.changed).toEqual([]);
    expect(JSON.parse(same.data.toolsJson)[0]).toMatchObject({ inputSchema: { type: "object" } });
  });

  it("a legacy row without description/schema stays approved and stores the new values", async () => {
    const legacy = cached.map((t) => ({ name: t.name, readOnly: t.readOnly }));
    const { changed, data } = await refresh(wireTools, {}, legacy);
    expect(changed).toEqual([]);
    expect(data.approved).toBeUndefined();
    expect(JSON.parse(data.toolsJson)[0]).toMatchObject({ description: "s", inputSchema: { type: "object" } });
  });
});

describe("callAppTool status", () => {
  const call = () => callAppTool("u1", "a@b.co", "printpro3d", "search", {});
  const statusWrites = () => app.update.mock.calls.map((c) => c[0].data);

  it.each<[string, () => unknown]>([
    ["network TypeError", () => new TypeError("fetch failed")],
    ["DOMException TimeoutError", () => new DOMException("The operation timed out.", "TimeoutError")],
    ["MCP request timeout", () => new McpError(ErrorCode.RequestTimeout, "Request timed out")],
    ["5xx", () => Object.assign(new Error("Streamable HTTP error: 503 Service Unavailable"), { code: 503 })],
    ["5xx in the message only", () => new Error("Streamable HTTP error: 502 Bad Gateway")],
  ])("a %s failure marks the app unreachable", async (_n, make) => {
    app.findUnique.mockResolvedValue(row());
    withMcpClient.mockRejectedValue(make());
    await expect(call()).rejects.toBeDefined();
    expect(statusWrites()).toEqual([{ status: "unreachable" }]);
  });

  it("a number in a message is not read as an HTTP status, and an MCP error code is not down", async () => {
    app.findUnique.mockResolvedValue(row());
    for (const e of [new McpError(ErrorCode.InvalidParams, "bad input"), Object.assign(new Error("x"), { code: 404 })]) {
      withMcpClient.mockRejectedValue(e);
      await expect(call()).rejects.toBeDefined();
    }
    expect(app.update).not.toHaveBeenCalled();
    withMcpClient.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.1:443 after 420 ms"));
    await expect(call()).rejects.toBeDefined();
    expect(statusWrites()).toEqual([{ status: "unreachable" }]);
  });

  it("a 4xx or an MCP error result does not mark it unreachable", async () => {
    app.findUnique.mockResolvedValue(row());
    withMcpClient.mockRejectedValue(Object.assign(new Error("Streamable HTTP error: 404 Not Found"), { code: 404 }));
    await expect(call()).rejects.toThrow();
    withMcpClient.mockRejectedValue(new Error("Streamable HTTP error: 404 Not Found"));
    await expect(call()).rejects.toThrow();
    mcp({ call: () => ({ content: [{ type: "text", text: "bad input" }], isError: true }) });
    expect((await call()).isError).toBe(true);
    expect(app.update).not.toHaveBeenCalled();
  });

  it("success flips unreachable back to ok, and writes nothing when the status is unchanged", async () => {
    mcp({ call: () => ({ content: [] }) });
    app.findUnique.mockResolvedValue(row({ status: "unreachable" }));
    await call();
    expect(statusWrites()).toEqual([{ status: "ok" }]);
    app.update.mockClear();
    app.findUnique.mockResolvedValue(row());
    await call();
    expect(app.update).not.toHaveBeenCalled();
  });
});

describe("callAppTool", () => {
  it("signs a per-call token for the user and returns text plus validated structured content", async () => {
    app.findUnique.mockResolvedValue(row());
    const structured = { orrery: 1, type: "table", columns: ["a"], rows: [[1]] };
    mcp({ call: () => ({ content: [{ type: "text", text: "one" }, { type: "text", text: "two" }], structuredContent: structured }) });
    const r = await callAppTool("u1", "a@b.co", "printpro3d", "search", { q: 1 });
    expect(r).toEqual({ text: "one\ntwo", structured });
    const { payload } = await jwtVerify(mcp.lastHeaders!.Authorization.replace("Bearer ", ""), new TextEncoder().encode(SECRET), { audience: "printpro3d", issuer: "orrery" });
    expect(payload.sub).toBe("a@b.co");
    const log = JSON.parse((console.info as any).mock.calls[0][0]);
    expect(log).toMatchObject({ userId: "u1", appId: "printpro3d", tool: "search", ok: true });
    expect(typeof log.ms).toBe("number");
  });

  it("drops invalid structured content but keeps the text", async () => {
    app.findUnique.mockResolvedValue(row());
    mcp({ call: () => ({ content: [{ type: "text", text: "hi" }], structuredContent: { type: "nope" } }) });
    expect(await callAppTool("u1", "a@b.co", "printpro3d", "search", {})).toEqual({ text: "hi" });
    expect(console.warn).toHaveBeenCalled();
  });

  it("refuses unapproved apps, unknown tools and mutating tools of a read app, and still logs", async () => {
    app.findUnique.mockResolvedValue(row({ approved: false }));
    await expect(callAppTool("u1", "a@b.co", "printpro3d", "search", {})).rejects.toThrow(/not available/);
    app.findUnique.mockResolvedValue(row());
    await expect(callAppTool("u1", "a@b.co", "printpro3d", "ghost", {})).rejects.toThrow(/no tool/);
    await expect(callAppTool("u1", "a@b.co", "printpro3d", "order", {})).rejects.toThrow(/read permission/);
    expect(withMcpClient).not.toHaveBeenCalled();
    expect(JSON.parse((console.info as any).mock.calls[2][0]).ok).toBe(false);
  });

  it("sends no Authorization header for auth none", async () => {
    app.findUnique.mockResolvedValue(row({ manifestJson: JSON.stringify({ ...manifest, auth: "none" }) }));
    mcp({ call: () => ({ content: [] }) });
    await callAppTool("u1", "a@b.co", "printpro3d", "search", {});
    expect(mcp.lastHeaders).toEqual({});
  });

  it("parses a job status for the jobs route", async () => {
    app.findUnique.mockResolvedValue(row());
    mcp({ call: () => ({ content: [], structuredContent: { state: "running", progress: 40 } }) });
    expect((await callAppTool("u1", "a@b.co", "printpro3d", "search", {}, { job: true })).job).toEqual({ state: "running", progress: 40 });
  });
});

describe("shapeResult caps", () => {
  it("truncates text at 256 KB and drops structured content over 1 MB", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const big = shapeResult("a", "t", {
      content: [{ type: "text", text: "x".repeat(MAX_TEXT_BYTES + 10) }],
      structuredContent: { orrery: 1, type: "table", columns: ["a"], rows: [["y".repeat(1024 * 1024 + 1)]] },
    });
    expect(Buffer.byteLength(big.text)).toBeLessThan(MAX_TEXT_BYTES + 50);
    expect(big.text).toContain("[truncated");
    expect(big.structured).toBeUndefined();
  });
});
