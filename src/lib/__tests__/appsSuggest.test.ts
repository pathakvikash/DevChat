import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

process.env.AUTH_SECRET = "test-auth-secret";

const app = vi.hoisted(() => ({ findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), deleteMany: vi.fn() }));
const requireUserId = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: { app, user: { findUnique: vi.fn().mockResolvedValue({ email: "me@x.co" }) } } }));
const Unauthorized = vi.hoisted(() => class UnauthorizedError extends Error {});
vi.mock("@/lib/auth", () => ({ requireUserId, UnauthorizedError: Unauthorized }));
const withMcpClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/mcp/client", () => ({ withMcpClient: (...a: unknown[]) => withMcpClient(...a) }));
const fetchManifest = vi.hoisted(() => vi.fn());
vi.mock("@/lib/apps/manifest", () => ({ fetchManifest: (...a: unknown[]) => fetchManifest(...a), ManifestError: class ManifestError extends Error {} }));
vi.mock("@/lib/apps/link", () => ({ linkMeta: async () => null, linkId: () => "x" })); // these tests are about full apps

import { callAppTool, refreshApp, registerApp, toolWarnings } from "@/lib/apps/registry";
import { suggestionsSchema, manifestSchema } from "@/lib/apps/types";
import { fillSig, verifyRefreshSig } from "@/lib/apps/refreshSig";
import { cleanSuggestText, suggestRateLimited } from "@/lib/apps/suggest";
import { encryptValue } from "@/lib/settings";
import { GET as suggestGET } from "@/app/api/apps/suggest/route";
import { POST as fillPOST } from "@/app/api/apps/suggest/fill/route";

const manifest = {
  manifestVersion: 1, id: "prompts", name: "Prompt Manager", baseUrl: "https://pm.example.com", description: "d", goodFor: "g",
  mcp: { url: "https://pm.example.com/api/mcp" }, auth: "orrery-jwt", capabilities: [], deepLinks: {}, permission: "actions",
  suggest: { tool: "suggest_prompts", label: "Prompts", minChars: 0 },
};
const tools = [
  { name: "suggest_prompts", description: "s", inputSchema: { type: "object" }, readOnly: true },
  { name: "render_prompt", description: "r", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"] }, readOnly: true },
  { name: "delete_prompt", description: "x", inputSchema: { type: "object" }, readOnly: false },
];
const wire = (ts: typeof tools) => ts.map(({ readOnly, ...t }) => ({ ...t, ...(readOnly ? { annotations: { readOnlyHint: true } } : {}) }));
const row = (over: Record<string, unknown> = {}) => ({
  id: "prompts", name: "Prompt Manager", baseUrl: manifest.baseUrl, mcpUrl: manifest.mcp.url, manifestJson: JSON.stringify(manifest),
  auth: "orrery-jwt", permission: "actions", approved: true, toolsJson: JSON.stringify(tools), status: "ok", toolsCachedAt: null,
  secretEnc: encryptValue("app-secret-app-secret-app-secret"), createdBy: "u1", ...over,
});

function mcp(handlers: { list?: () => unknown; call?: (p: any) => unknown }) {
  withMcpClient.mockImplementation(async (_u: string, _o: unknown, fn: (c: unknown, r: unknown) => unknown) =>
    fn({ listTools: async () => handlers.list?.(), callTool: async (p: unknown) => handlers.call?.(p) }, {}),
  );
}

let n = 0;
let user = "u0";
beforeEach(() => {
  vi.clearAllMocks();
  user = `user-${++n}`; // the rate limit is per user and module-wide, so each test gets its own user
  requireUserId.mockResolvedValue(user);
  app.update.mockImplementation(async ({ data }: any) => row(data));
  app.findUnique.mockResolvedValue(row());
  app.findMany.mockResolvedValue([row()]);
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("suggestionsSchema", () => {
  const ok = (items: unknown[]) => suggestionsSchema.safeParse({ orrery: 1, type: "suggestions", items }).success;
  it("accepts insert items and fill items", () => {
    expect(ok([{ id: "a", title: "A", insert: "hello" }])).toBe(true);
    expect(ok([{ id: "b", title: "B", subtitle: "s", variables: ["lang", "my var"], fill: { tool: "render_prompt", args: { name: "B" } } }])).toBe(true);
  });
  it("rejects neither or both, unknown keys, bad variables and broken caps", () => {
    expect(ok([{ id: "a", title: "A" }])).toBe(false);
    expect(ok([{ id: "a", title: "A", insert: "x", fill: { tool: "t", args: {} } }])).toBe(false);
    expect(ok([{ id: "a", title: "A", insert: "x", html: "<b>" }])).toBe(false);
    expect(ok([{ id: "a", title: "A", fill: { tool: "t", args: {} }, variables: ["bad/name"] }])).toBe(false);
    expect(ok([{ id: "a", title: "A", fill: { tool: "t", args: {} }, variables: Array.from({ length: 11 }, (_, i) => `v${i}`) }])).toBe(false);
    expect(ok([{ id: "x".repeat(121), title: "A", insert: "x" }])).toBe(false);
    expect(ok([{ id: "a", title: "x".repeat(121), insert: "x" }])).toBe(false);
    expect(ok([{ id: "a", title: "A", subtitle: "x".repeat(201), insert: "x" }])).toBe(false);
    expect(ok([{ id: "a", title: "A", insert: "x".repeat(16 * 1024 + 1) }])).toBe(false);
    expect(ok([{ title: "A", fill: { tool: "t", args: { big: "x".repeat(2048) } } }])).toBe(false);
    expect(ok([{ title: "A", fill: { tool: "t", args: {} }, variables: ["lang", "lang"] }])).toBe(false);
    expect(ok([{ title: "no id is fine", insert: "x" }])).toBe(true);
    expect(suggestionsSchema.safeParse({ orrery: 1, type: "suggestions", items: [], extra: 1 }).success).toBe(false);
  });
  it("manifest: label at most 24 plain characters, minChars 0-10", () => {
    const m = (suggest: unknown) => manifestSchema.safeParse({ ...manifest, suggest }).success;
    expect(m({ tool: "t", label: "Prompts" })).toBe(true);
    expect(m({ tool: "t", label: "x".repeat(25) })).toBe(false);
    expect(m({ tool: "t", label: "<b>hi</b>" })).toBe(false);
    expect(m({ tool: "t", label: "P", minChars: 11 })).toBe(false);
  });
});

describe("manifest suggest check", () => {
  const stored = () => JSON.parse(app.create.mock.calls[0][0].data.manifestJson);
  beforeEach(() => {
    fetchManifest.mockResolvedValue({ manifest: manifestSchema.parse(manifest), origin: manifest.baseUrl });
    app.findUnique.mockResolvedValue(null);
    app.create.mockImplementation(async ({ data }: any) => row(data));
  });

  it("keeps suggest when the tool is listed and read-only", async () => {
    mcp({ list: () => ({ tools: wire(tools) }) });
    await registerApp(manifest.baseUrl, "u1", "o@x.co");
    expect(stored().suggest).toEqual(manifest.suggest);
  });

  it.each([
    ["missing", tools.filter((t) => t.name !== "suggest_prompts")],
    ["not read-only", tools.map((t) => (t.name === "suggest_prompts" ? { ...t, readOnly: false } : t))],
  ])("drops suggest when the tool is %s, and the review card warns", async (_n, ts) => {
    mcp({ list: () => ({ tools: wire(ts) }) });
    const { app: rec } = await registerApp(manifest.baseUrl, "u1", "o@x.co");
    expect(stored().suggest).toBeUndefined();
    expect(rec.suggest).toBeUndefined();
    expect(toolWarnings(manifestSchema.parse(manifest), ts).some((w) => w.includes("suggest_prompts"))).toBe(true);
  });

  it("a changed suggest needs re-approval; an unchanged one does not", async () => {
    app.findUnique.mockResolvedValue(row());
    mcp({ list: () => ({ tools: wire(tools) }) });
    expect((await refreshApp("prompts", "o@x.co"))!.changed).toEqual([]);
    fetchManifest.mockResolvedValue({ manifest: manifestSchema.parse({ ...manifest, suggest: { ...manifest.suggest, label: "Snippets" } }), origin: manifest.baseUrl });
    const r = await refreshApp("prompts", "o@x.co");
    expect(r!.changed).toEqual(["suggest"]);
    expect(app.update.mock.calls.at(-1)![0].data.approved).toBe(false);
  });
});

describe("callAppTool suggest option", () => {
  const call = (signal?: AbortSignal) => callAppTool("u1", "a@b.co", "prompts", "suggest_prompts", { query: "", limit: 8 }, { suggest: true, timeoutMs: 800, signal });

  it.each<[string, () => unknown]>([
    ["DOMException TimeoutError", () => new DOMException("timed out", "TimeoutError")],
    ["MCP request timeout", () => new McpError(ErrorCode.RequestTimeout, "Request timed out")],
    ["AbortError", () => new DOMException("aborted", "AbortError")],
  ])("a %s writes no unreachable status", async (_n, make) => {
    withMcpClient.mockRejectedValue(make());
    await expect(call()).rejects.toBeDefined();
    expect(app.update).not.toHaveBeenCalled();
  });

  it("an aborted request writes no status", async () => {
    const c = new AbortController();
    c.abort();
    withMcpClient.mockRejectedValue(new TypeError("fetch failed"));
    await expect(call(c.signal)).rejects.toBeDefined();
    expect(app.update).not.toHaveBeenCalled();
  });

  it("returns the raw structured content and refuses a non-read-only tool", async () => {
    const sc = { orrery: 1, type: "suggestions", items: [] };
    mcp({ call: () => ({ content: [], structuredContent: sc }) });
    expect((await call()).raw).toEqual(sc);
    await expect(callAppTool("u1", "a@b.co", "prompts", "delete_prompt", {}, { suggest: true })).rejects.toThrow(/not read-only/);
  });
});

describe("rate limit and text cleaning", () => {
  it("allows 10 requests per user per 5 s", () => {
    const t = 1_000_000;
    for (let i = 0; i < 10; i++) expect(suggestRateLimited("rl", t + i)).toBe(false);
    expect(suggestRateLimited("rl", t + 10)).toBe(true);
    expect(suggestRateLimited("rl-other", t + 10)).toBe(false);
    expect(suggestRateLimited("rl", t + 5011)).toBe(false);
  });

  it("strips control characters except newline and tab, and caps at 16 KB", () => {
    expect(cleanSuggestText("a\u0000b\u0007c\r\n\td\u001b[31m\u007f\u0085")).toBe("abc\n\td[31m");
    const long = cleanSuggestText("é".repeat(10_000));
    expect(Buffer.byteLength(long)).toBeLessThanOrEqual(16 * 1024);
    expect(long.endsWith("é")).toBe(true);
  });

  it.each([
    ["bidi embeddings and overrides U+202A-202E", "‪‫‬‭‮"],
    ["bidi isolates U+2066-2069", "⁦⁧⁨⁩"],
    ["zero-width and direction marks U+200B-200F", "​‌‍‎‏"],
    ["word joiner U+2060 and BOM U+FEFF", "⁠﻿"],
    ["tag characters U+E0000-E007F", "\u{E0001}\u{E0041}\u{E007F}"],
    ["variation selectors U+FE00-FE0F", "︀️"],
    ["supplementary variation selectors U+E0100-E01EF", "\u{E0100}\u{E01EF}"],
  ])("strips hidden %s", (_n, hidden) => {
    expect(cleanSuggestText(`a${hidden}b\n\tc`)).toBe("ab\n\tc");
  });
});

describe("GET /api/apps/suggest", () => {
  const get = (q: string) => suggestGET(new NextRequest(`http://localhost/api/apps/suggest?q=${encodeURIComponent(q)}`) as any);

  it("sends only q, signs each fill, and hides a failed app's error text", async () => {
    app.findMany.mockResolvedValue([row(), row({ id: "other", name: "Other", manifestJson: JSON.stringify({ ...manifest, id: "other" }) })]);
    const calls: any[] = [];
    withMcpClient.mockImplementation(async (url: string, _o: unknown, fn: any) => {
      if (url.includes("other")) throw new Error("secret stack trace at db.js:1");
      return fn({ callTool: async (p: any) => (calls.push(p), { content: [], structuredContent: { orrery: 1, type: "suggestions", items: [
        { id: "a", title: "A‮", subtitle: "s​", insert: "hi\u0000" },
        { id: "b", title: "B", variables: ["lang"], fill: { tool: "render_prompt", args: { name: "B" } } },
      ] } }) }, {});
    });
    app.findUnique.mockImplementation(async ({ where }: any) => (where.id === "other" ? row({ id: "other", mcpUrl: "https://other.example.com/api/mcp" }) : row()));
    const res = await get("rev");
    const body = await res.json();
    expect(calls[0]).toEqual({ name: "suggest_prompts", arguments: { query: "rev", limit: 8 } });
    const [g, bad] = body.groups;
    expect(g.items[0]).toEqual({ id: "a", title: "A", subtitle: "s", insert: "hi" });
    expect(g.items[1].sig).toBe(fillSig(user, "prompts", { tool: "render_prompt", args: { name: "B" }, variables: ["lang"] }));
    expect(bad).toEqual({ appId: "other", appName: "Other", label: "Prompts", items: [], error: "unavailable" });
    expect(JSON.stringify(body)).not.toContain("stack");
  });

  it("refuses a query over 200 characters", async () => {
    expect((await get("x".repeat(201))).status).toBe(400);
  });

  it("is a 401 when signed out", async () => {
    requireUserId.mockRejectedValue(new Unauthorized());
    expect((await get("x")).status).toBe(401);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("the rate limit answers 429 before any app call", async () => {
    mcp({ call: () => ({ content: [], structuredContent: { orrery: 1, type: "suggestions", items: [] } }) });
    for (let i = 0; i < 10; i++) expect((await get("x")).status).toBe(200);
    const calls = withMcpClient.mock.calls.length;
    expect((await get("x")).status).toBe(429);
    expect(withMcpClient.mock.calls.length).toBe(calls);
  });

  it("leaves fill items out when AUTH_SECRET is unset", async () => {
    const saved = process.env.AUTH_SECRET;
    // Unset only once the app secret is decrypted (that needs AUTH_SECRET too), so signing is what sees it missing.
    mcp({ call: () => (delete process.env.AUTH_SECRET, { content: [], structuredContent: { orrery: 1, type: "suggestions", items: [
      { title: "A", insert: "hi" },
      { title: "B", fill: { tool: "render_prompt", args: { name: "B" } } },
    ] } }) });
    try {
      expect((await (await get("")).json()).groups[0].items).toEqual([{ title: "A", insert: "hi" }]);
    } finally {
      process.env.AUTH_SECRET = saved;
    }
  });

  it("fill signatures are not refresh signatures", () => {
    const f = { tool: "render_prompt", args: { name: "B" }, variables: [] };
    expect(verifyRefreshSig(`fill|${user}`, "prompts", f, fillSig(user, "prompts", f))).toBe(false);
  });
});

describe("POST /api/apps/suggest/fill", () => {
  const fill = { tool: "render_prompt", args: { name: "B" } };
  const post = (body: Record<string, unknown>) =>
    fillPOST(new NextRequest("http://localhost/api/apps/suggest/fill", { method: "POST", body: JSON.stringify(body) }) as any);
  const sigFor = (u: string, appId: string, f: { tool: string; args: unknown }, declared: string[]) => fillSig(u, appId, { ...f, variables: declared });
  const signed = (over: Record<string, unknown> = {}) => ({
    appId: "prompts", ...fill, declared: ["lang"], variables: { lang: "ts" }, sig: sigFor(user, "prompts", fill, ["lang"]), ...over,
  });

  it("is a 401 when signed out", async () => {
    requireUserId.mockRejectedValue(new Unauthorized());
    expect((await post(signed())).status).toBe(401);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("the rate limit answers 429 before any app call", async () => {
    mcp({ call: () => ({ content: [{ type: "text", text: "x" }] }) });
    for (let i = 0; i < 10; i++) expect((await post(signed())).status).toBe(200);
    const calls = withMcpClient.mock.calls.length;
    expect((await post(signed())).status).toBe(429);
    expect(withMcpClient.mock.calls.length).toBe(calls);
  });

  it("refuses a signature replayed for another user or another app", async () => {
    expect((await post(signed({ sig: sigFor("someone-else", "prompts", fill, ["lang"]) }))).status).toBe(400);
    app.findUnique.mockResolvedValue(row({ id: "other" }));
    expect((await post(signed({ appId: "other" }))).status).toBe(400);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("refuses an undeclared variable name, and declared names the app did not sign", async () => {
    expect((await post(signed({ variables: { lang: "ts", extra: "x" } }))).status).toBe(400);
    expect((await post(signed({ declared: ["lang", "extra"], variables: { extra: "x" } }))).status).toBe(400);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("is a 404 once the app is un-approved or its suggest is dropped", async () => {
    app.findUnique.mockResolvedValue(row({ approved: false }));
    expect((await post(signed())).status).toBe(404);
    const { suggest: _s, ...noSuggest } = manifest;
    app.findUnique.mockResolvedValue(row({ manifestJson: JSON.stringify(noSuggest) }));
    expect((await post(signed())).status).toBe(404);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("checks {...args, variables} against the tool's cached input schema", async () => {
    const noName = { tool: "render_prompt", args: {} };
    expect((await post(signed({ ...noName, sig: sigFor(user, "prompts", noName, ["lang"]) }))).status).toBe(400);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("renders the text with the variables, cleaned", async () => {
    let got: any;
    mcp({ call: (p) => ((got = p), { content: [{ type: "text", text: "Review this ts\u0007 code" }] }) });
    const res = await post(signed());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ text: "Review this ts code" });
    expect(got.arguments).toEqual({ name: "B", variables: { lang: "ts" } });
  });

  it("refuses an unsigned or tampered {tool, args}", async () => {
    mcp({ call: () => ({ content: [{ type: "text", text: "x" }] }) });
    expect((await post(signed({ sig: undefined }))).status).toBe(400);
    expect((await post(signed({ args: { name: "C" } }))).status).toBe(400);
    expect((await post(signed({ tool: "suggest_prompts" }))).status).toBe(400);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("refuses a non-read-only tool even when signed", async () => {
    const del = { tool: "delete_prompt", args: {} };
    expect((await post({ appId: "prompts", ...del, variables: {}, sig: sigFor(user, "prompts", del, []) })).status).toBe(400);
    expect(withMcpClient).not.toHaveBeenCalled();
  });

  it("refuses oversize values, too many variables and big args", async () => {
    expect((await post(signed({ variables: { lang: "x".repeat(8001) } }))).status).toBe(400);
    expect((await post(signed({ variables: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`v${i}`, "x"])) }))).status).toBe(400);
    const big = { tool: "render_prompt", args: { name: "x".repeat(2100) } };
    expect((await post({ appId: "prompts", ...big, variables: {}, sig: sigFor(user, "prompts", big, []) })).status).toBe(400);
  });

  it("an app error is a 422 with a short generic message", async () => {
    withMcpClient.mockRejectedValue(new Error("boom at secret.js:42"));
    const res = await post(signed());
    expect(res.status).toBe(422);
    const { error } = await res.json();
    expect(error.length).toBeLessThanOrEqual(200);
    expect(error).not.toContain("secret.js");
  });

  it("caps the text at 16 KB", async () => {
    mcp({ call: () => ({ content: [{ type: "text", text: "a".repeat(20_000) }] }) });
    expect(Buffer.byteLength((await (await post(signed())).json()).text)).toBe(16 * 1024);
  });
});
