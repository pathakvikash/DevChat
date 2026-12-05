// Link apps: a tile that opens a URL. Metadata comes from an optional small manifest or from the page itself.
import { safeFetch } from "@/lib/net/safeFetch";
import { RESERVED_APP_IDS, assertAllowedUrl, getText, ManifestError, MANIFEST_TIMEOUT_MS, manifestUrlFor, pin, samePath } from "./manifest";
import { linkManifestSchema, type LinkManifest } from "./types";

const PAGE_MAX_BYTES = 256 * 1024;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

const decode = (s: string) =>
  s
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(\w+));/gi, (m, d, h, n) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : (ENTITIES[n.toLowerCase()] ?? m)))
    .replace(/\s+/g, " ")
    .trim();

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined);

/** Title and icon of a page. The icon is the apple-touch-icon, else the favicon link, else /favicon.ico; only on the page's own origin. */
export function parsePageMeta(html: string, pageUrl: string): { title?: string; icon: string } {
  const base = new URL(pageUrl);
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").slice(0, 60) || undefined;
  let best: { rank: number; href: string } | null = null;
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attr(tag, "rel") ?? "").toLowerCase().split(/\s+/);
    const rank = rel.includes("apple-touch-icon") || rel.includes("apple-touch-icon-precomposed") ? 0 : rel.includes("icon") ? 1 : -1;
    const href = attr(tag, "href");
    if (rank < 0 || !href || (best && best.rank <= rank)) continue;
    try {
      const u = new URL(decode(href), base);
      if ((u.protocol === "https:" || u.protocol === "http:") && u.origin === base.origin) best = { rank, href: u.toString() };
    } catch {
      /* unusable href: skip */
    }
  }
  return { title, icon: best?.href ?? new URL("/favicon.ico", base).toString() };
}

/** Fetches the page through the same guard as manifests (safeFetch; plain fetch only for localhost in development). */
async function getPage(u: URL): Promise<{ html: string; url: string }> {
  const local = process.env.NODE_ENV !== "production" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  try {
    if (local) {
      const res = await fetch(u, { signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS), redirect: "error" });
      if (!res.ok) throw new ManifestError(`Page request failed (${res.status})`);
      return { html: (await res.text()).slice(0, PAGE_MAX_BYTES), url: u.toString() };
    }
    const res = await safeFetch(u.toString(), { maxBytes: PAGE_MAX_BYTES, truncate: true, timeoutMs: MANIFEST_TIMEOUT_MS });
    if (!res.ok) throw new ManifestError(`Page request failed (${res.status})`);
    return { html: res.text, url: res.url };
  } catch (e) {
    if (e instanceof ManifestError) throw e;
    throw new ManifestError(`Could not fetch the page: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const hostName = (u: URL) => u.hostname.replace(/^www\./, "");

/**
 * What to store for a link app, or null when the URL publishes a full app manifest (it has `mcp`).
 * With a link manifest only name/icon/baseUrl/sso are used; with none, the page's own title and icon.
 */
export async function linkMeta(input: string): Promise<LinkManifest | null> {
  const manifestUrl = manifestUrlFor(input); // https only (http for localhost in development)
  let json: unknown;
  try {
    json = JSON.parse(await getText(manifestUrl));
  } catch {
    json = undefined; // no manifest, or not JSON: use the page
  }
  if (json && typeof json === "object") {
    if ("mcp" in json) return null;
    const parsed = linkManifestSchema.safeParse(json);
    if (!parsed.success) throw new ManifestError(`Invalid manifest: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const m = parsed.data;
    pin(manifestUrl.origin, m.baseUrl, "baseUrl");
    if (m.icon) pin(manifestUrl.origin, m.icon, "icon");
    if (m.sso && !samePath(m.sso.path)) throw new ManifestError("sso.path must be a path on the app");
    return m;
  }
  const given = new URL(input);
  const pageUrl = given.pathname.endsWith("orrery-app.json") ? new URL(given.origin) : given;
  pageUrl.hash = "";
  const page = await getPage(pageUrl);
  const final = new URL(page.url);
  assertAllowedUrl(final, "Page URL");
  const meta = parsePageMeta(page.html, page.url);
  return { name: meta.title ?? hostName(final), icon: meta.icon, baseUrl: final.toString() };
}

/** An id the App table accepts (a-z, 0-9, hyphen; 2 to 32 characters), from the host name. `n` > 0 adds a suffix when the id is taken. */
export function linkId(baseUrl: string, n = 0): string {
  const slug = hostName(new URL(baseUrl)).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const suffix = n ? `-${n + 1}` : RESERVED_APP_IDS.has(slug) ? "-app" : "";
  return `${(slug || "link").slice(0, 32 - suffix.length).replace(/-$/, "")}${suffix}`.padEnd(2, "0");
}
