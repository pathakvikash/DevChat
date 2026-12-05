import { describe, it, expect, vi, beforeEach } from "vitest";

process.env.AUTH_SECRET = "test-auth-secret";

const app = vi.hoisted(() => ({ findUnique: vi.fn(), findMany: vi.fn(), create: vi.fn(async ({ data }: any) => ({ ...data, createdAt: new Date() })), update: vi.fn(async ({ data }: any) => data) }));
vi.mock("@/lib/db", () => ({ prisma: { app } }));
vi.mock("@/lib/mcp/client", () => ({ withMcpClient: vi.fn() }));
const safe = vi.hoisted(() => ({ safeFetch: vi.fn() }));
vi.mock("@/lib/net/safeFetch", async (orig) => ({ ...(await orig<typeof import("@/lib/net/safeFetch")>()), safeFetch: safe.safeFetch }));

import { linkId, linkMeta, parsePageMeta } from "@/lib/apps/link";
import { listApps, previewApp, refreshApp, registerApp } from "@/lib/apps/registry";
import { ManifestError } from "@/lib/apps/manifest";
import { SafeFetchError } from "@/lib/net/safeFetch";

const ok = (text: string, url: string) => ({ status: 200, ok: true, url, contentType: "text/html", text });
const notFound = (url: string) => ({ status: 404, ok: false, url, contentType: "", text: "" });

beforeEach(() => {
  vi.clearAllMocks();
  app.findUnique.mockResolvedValue(null);
});

describe("parsePageMeta", () => {
  it("takes the title, decodes entities and trims", () => {
    expect(parsePageMeta("<html><head><title>\n  Tom &amp; Jerry &#39;s  Home </title></head>", "https://x.example/").title).toBe("Tom & Jerry 's Home");
  });
  it("prefers the apple-touch-icon, resolves relative hrefs and ignores other origins", () => {
    const html = `<link rel="icon" href="/fav.png"><link rel="apple-touch-icon" href="icons/a.png"><link rel="icon" href="https://cdn.other/x.png">`;
    expect(parsePageMeta(html, "https://x.example/app/").icon).toBe("https://x.example/app/icons/a.png");
  });
  it("reads single-quoted and reordered attributes, and 'shortcut icon'", () => {
    expect(parsePageMeta(`<link href='/s.ico' type="image/x-icon" rel='shortcut icon'>`, "https://x.example/").icon).toBe("https://x.example/s.ico");
  });
  it("falls back to /favicon.ico and no title", () => {
    expect(parsePageMeta("<p>hi</p>", "https://x.example/a/b")).toEqual({ title: undefined, icon: "https://x.example/favicon.ico" });
  });
});

describe("linkMeta", () => {
  it("with no manifest, fetches the manifest URL then the page through safeFetch", async () => {
    safe.safeFetch.mockImplementation(async (url: string) =>
      url.endsWith("orrery-app.json") ? notFound(url) : ok(`<title>Cool Tool</title><link rel="icon" href="/i.png">`, url),
    );
    const meta = await linkMeta("https://cool.example/start");
    expect(safe.safeFetch.mock.calls.map((c) => c[0])).toEqual(["https://cool.example/.well-known/orrery-app.json", "https://cool.example/start"]);
    expect(meta).toEqual({ name: "Cool Tool", icon: "https://cool.example/i.png", baseUrl: "https://cool.example/start" });
  });
  it("names the link after the host when the page has no title", async () => {
    safe.safeFetch.mockImplementation(async (url: string) => (url.endsWith("orrery-app.json") ? notFound(url) : ok("<p>x</p>", url)));
    expect((await linkMeta("https://www.cool.example/"))?.name).toBe("cool.example");
  });
  it("uses a small manifest and never fetches the page", async () => {
    const manifest = { name: "Mini", icon: "https://m.example/i.png", baseUrl: "https://m.example", sso: { path: "/sso" }, ignored: true };
    safe.safeFetch.mockImplementation(async (url: string) => ok(JSON.stringify(manifest), url));
    expect(await linkMeta("https://m.example")).toEqual({ name: "Mini", icon: "https://m.example/i.png", baseUrl: "https://m.example", sso: { path: "/sso" } });
    expect(safe.safeFetch).toHaveBeenCalledTimes(1);
  });
  it("returns null for a full manifest (it has mcp), so the normal flow runs", async () => {
    safe.safeFetch.mockImplementation(async (url: string) => ok(JSON.stringify({ manifestVersion: 1, mcp: { url: "https://f.example/mcp" } }), url));
    expect(await linkMeta("https://f.example")).toBeNull();
  });
  it("rejects a link manifest that leaves its origin or is malformed", async () => {
    safe.safeFetch.mockImplementation(async (url: string) => ok(JSON.stringify({ name: "Evil", baseUrl: "https://elsewhere.example" }), url));
    await expect(linkMeta("https://m.example")).rejects.toThrow(/baseUrl must be on/);
    safe.safeFetch.mockImplementation(async (url: string) => ok(JSON.stringify({ baseUrl: "https://m.example" }), url));
    await expect(linkMeta("https://m.example")).rejects.toThrow(/Invalid manifest/);
  });
  it("turns a guard refusal into a ManifestError", async () => {
    safe.safeFetch.mockRejectedValue(new SafeFetchError("That address is private and cannot be fetched"));
    await expect(linkMeta("https://internal.example")).rejects.toThrow(ManifestError);
    await expect(linkMeta("https://internal.example")).rejects.toThrow(/private/);
  });
  it("refuses private addresses with the real guard (no mock reaches the network)", async () => {
    const real = await vi.importActual<typeof import("@/lib/net/safeFetch")>("@/lib/net/safeFetch");
    safe.safeFetch.mockImplementation(real.safeFetch);
    await expect(linkMeta("https://10.0.0.5/")).rejects.toThrow(/private/);
  });
  it("refuses a plain http URL", async () => {
    await expect(linkMeta("http://cool.example")).rejects.toThrow(/https/);
  });
});

describe("linkId", () => {
  it("makes a valid id from the host and suffixes a taken one", () => {
    expect(linkId("https://www.My-Site.example.com/x")).toBe("my-site-example-com");
    expect(linkId("https://my-site.example.com", 1)).toBe("my-site-example-com-2");
    expect(linkId("https://a-very-long-subdomain-name.example-site.org", 2)).toMatch(/^[a-z0-9-]{2,32}$/);
    expect(linkId("https://127.0.0.1:3000")).toBe("127-0-0-1");
  });
});

describe("link apps in the registry", () => {
  const page = (url: string) => (url.endsWith("orrery-app.json") ? notFound(url) : ok(`<title>Cool Tool</title><link rel="icon" href="/i.png">`, url));

  it("preview shows a link with no tools", async () => {
    safe.safeFetch.mockImplementation(async (url: string) => page(url));
    const p = await previewApp("https://cool.example", "me@x.co");
    expect(p).toMatchObject({ kind: "link", origin: "https://cool.example", tools: [], warnings: [] });
    expect(app.findUnique).not.toHaveBeenCalled();
  });
  it("registers kind link: no MCP url, no secret, approved, no tools", async () => {
    safe.safeFetch.mockImplementation(async (url: string) => page(url));
    const { app: rec, secret } = await registerApp("https://cool.example", "owner", "me@x.co");
    expect(app.create.mock.calls[0][0].data).toMatchObject({ id: "cool-example", mcpUrl: "", secretEnc: "", approved: true, toolsJson: "[]", auth: "none", createdBy: "owner" });
    expect(JSON.parse(app.create.mock.calls[0][0].data.manifestJson)).toMatchObject({ kind: "link", name: "Cool Tool" });
    expect(rec).toMatchObject({ kind: "link", name: "Cool Tool", tools: [], mcpUrl: "", status: "ok", icon: "https://cool.example/i.png" });
    expect(secret).toBeUndefined();
  });
  it("adding the same site again updates it; another site on a taken id gets a suffix", async () => {
    safe.safeFetch.mockImplementation(async (url: string) => page(url));
    app.findUnique.mockResolvedValueOnce({ id: "cool-example", baseUrl: "https://cool.example", mcpUrl: "" });
    await registerApp("https://cool.example", "owner", "me@x.co");
    expect(app.update).toHaveBeenCalledTimes(1);
    app.findUnique.mockReset();
    app.findUnique.mockResolvedValueOnce({ id: "cool-example", baseUrl: "https://other.example", mcpUrl: "https://other.example/mcp" }).mockResolvedValue(null);
    await registerApp("https://cool.example", "owner", "me@x.co");
    expect(app.create.mock.calls[0][0].data.id).toBe("cool-example-2");
  });
  it("lists a stored link as a link record", async () => {
    app.findMany.mockResolvedValue([
      { id: "cool-example", name: "Cool Tool", baseUrl: "https://cool.example", mcpUrl: "", manifestJson: JSON.stringify({ kind: "link", name: "Cool Tool", baseUrl: "https://cool.example", sso: { path: "/sso" } }), auth: "none", permission: "read", approved: true, toolsJson: "[]", status: "ok", toolsCachedAt: null, secretEnc: "", createdBy: "o" },
    ]);
    expect(await listApps("u")).toMatchObject([{ id: "cool-example", kind: "link", ssoPath: "/sso", tools: [] }]);
  });
  it("refresh re-reads a link and keeps it on its own origin", async () => {
    const row = { id: "cool-example", name: "Old", baseUrl: "https://cool.example", mcpUrl: "", manifestJson: "{}", auth: "none", permission: "read", approved: true, toolsJson: "[]", status: "ok", toolsCachedAt: null, secretEnc: "", createdBy: "o" };
    app.findUnique.mockResolvedValue(row);
    app.update.mockImplementation(async ({ data }: any) => ({ ...row, ...data }));
    safe.safeFetch.mockImplementation(async (url: string) => page(url));
    const r = await refreshApp("cool-example", "me@x.co");
    expect(r?.changed).toEqual([]);
    expect(r?.app.name).toBe("Cool Tool");
    safe.safeFetch.mockImplementation(async (url: string) => (url.endsWith("orrery-app.json") ? notFound(url) : ok("<title>Moved</title>", "https://moved.example/")));
    await expect(refreshApp("cool-example", "me@x.co")).rejects.toThrow(/different site/);
  });
});
