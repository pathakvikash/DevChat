import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MarketingPageView, { FeaturesHubView } from "@/app/components/marketing/MarketingPage";
import sitemap from "@/app/sitemap";
import { FEATURES_HUB, MARKETING_PAGES, MARKETING_PATHS, pagePath } from "@/lib/marketing/pages";
import { PRIVATE_SEGMENTS, PUBLIC_PATHS, isPublicPath, siteUrl } from "@/lib/site";
import nextConfig from "../../../next.config";

const unique = (xs: string[]) => new Set(xs).size === xs.length;

describe("marketing pages data", () => {
  it("has a unique path, title and description for every page", () => {
    expect(unique(MARKETING_PATHS.slice())).toBe(true);
    expect(unique(MARKETING_PAGES.map((p) => p.title))).toBe(true);
    expect(unique(MARKETING_PAGES.map((p) => p.description))).toBe(true);
  });

  for (const page of MARKETING_PAGES) {
    describe(pagePath(page), () => {
      it("has a short title and a 140-160 character description", () => {
        expect(page.title.length).toBeLessThan(60);
        expect(page.description.length).toBeGreaterThanOrEqual(140);
        expect(page.description.length).toBeLessThanOrEqual(160);
      });

      it("has sections, 3-4 FAQ items and 2-3 related pages that exist", () => {
        expect(page.sections.length).toBeGreaterThan(0);
        for (const s of page.sections) expect(s.bullets.length).toBeGreaterThan(0);
        expect(page.faq.length).toBeGreaterThanOrEqual(3);
        expect(page.faq.length).toBeLessThanOrEqual(4);
        expect(page.related.length).toBeGreaterThanOrEqual(2);
        expect(page.related.length).toBeLessThanOrEqual(3);
        for (const r of page.related) expect(MARKETING_PATHS).toContain(r);
        expect(page.related).not.toContain(pagePath(page));
      });

      it("renders one h1, a breadcrumb, the sign-in link and escaped JSON-LD", () => {
        const html = renderToStaticMarkup(createElement(MarketingPageView, { page }));
        expect(html.match(/<h1[ >]/g)).toHaveLength(1);
        expect(html).toContain('aria-label="Breadcrumb"');
        expect(html).toContain('href="/login"');
        const ld = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1];
        expect(ld).not.toContain("<");
        const graph = JSON.parse(ld)["@graph"];
        expect(graph.map((n: { "@type": string }) => n["@type"])).toEqual(["BreadcrumbList", "FAQPage"]);
        expect(graph[1].mainEntity).toHaveLength(page.faq.length);
      });

      it("has a real screenshot on disk under 150 KB, with alt text, rendered with explicit size", () => {
        const { src, alt, width, height } = page.screenshot;
        expect(src).toBe(`/marketing/${page.slug}.webp`);
        const file = path.join(process.cwd(), "public", src);
        expect(fs.existsSync(file), file).toBe(true);
        expect(fs.statSync(file).size).toBeLessThan(150 * 1024);
        expect(alt.length).toBeGreaterThan(30);
        expect(alt).not.toMatch(/mock|test|sanity|e2e/i);
        const html = renderToStaticMarkup(createElement(MarketingPageView, { page }));
        expect(html).toContain(`src="${src}"`);
        expect(html).toContain(`width="${width}"`);
        expect(html).toContain(`height="${height}"`);
        expect(html).toContain('loading="lazy"');
      });

      it("is in the sitemap and open to signed-out visitors, with its share images", () => {
        expect(sitemap().map((e) => e.url)).toContain(new URL(pagePath(page), siteUrl()!).href);
        expect(isPublicPath(pagePath(page))).toBe(true);
        expect(isPublicPath(`${pagePath(page)}/opengraph-image`)).toBe(true);
        expect(isPublicPath(`${pagePath(page)}/twitter-image`)).toBe(true);
      });
    });
  }

  it("opens nothing else to signed-out visitors", () => {
    for (const p of [
      "/features/../settings",
      "/featuresX",
      "/features/",
      "/features/unknown",
      "/features/agents/extra",
      "/features/agents/",
      "/use-cases/study/settings",
      "/settings",
      "/api/conversations",
      "/c/abc",
    ]) {
      expect(isPublicPath(p), p).toBe(false);
    }
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/features")).toBe(true); // the hub
    expect(isPublicPath("/features/opengraph-image")).toBe(true);
    expect(isPublicPath("/features/twitter-image-1a2b")).toBe(true);
    expect(isPublicPath("/kb/opengraph-image")).toBe(false);
    expect(isPublicPath("/welcome")).toBe(true);
    expect(isPublicPath("/settings/opengraph-image")).toBe(false);
    expect(isPublicPath("/features/agents/opengraph-image-1a2b")).toBe(true);
  });

  it("the middleware lets signed-out visitors fetch /marketing/ images", async () => {
    // The middleware module needs next-auth at import time, so read the matcher out of the source.
    const src = fs.readFileSync(path.join(process.cwd(), "src/middleware.ts"), "utf8");
    const literal = /matcher: \[\s*(?:\/\/[^\n]*\n\s*)*"((?:[^"\\]|\\.)*)"/.exec(src)![1];
    const re = new RegExp(`^${JSON.parse(`"${literal}"`)}$`);
    expect(re.test("/marketing/agents.webp")).toBe(false); // not matched, so not sent to login
    expect(re.test("/settings")).toBe(true);
    expect(re.test("/marketingx")).toBe(true);
  });

  it("is not covered by robots.txt or the noindex header", async () => {
    const rules = await nextConfig.headers!();
    const noindex = rules.filter((r) => r.headers.some((h) => h.key === "X-Robots-Tag" && /noindex/.test(h.value)));
    const re = new RegExp(`^${noindex[0].source.replace("/:path*", "(/.*)?")}$`);
    for (const p of MARKETING_PATHS) expect(re.test(p), p).toBe(false);
    expect(PRIVATE_SEGMENTS).not.toContain("features");
    expect(PRIVATE_SEGMENTS).not.toContain("use-cases");
  });
});

describe("the /features hub and the ranking", () => {
  it("is public and in the sitemap right after the landing page, then the pages in rank order", () => {
    expect(PUBLIC_PATHS).toEqual(["/", FEATURES_HUB.path, ...MARKETING_PATHS]);
    const entries = sitemap();
    expect(entries.map((e) => new URL(e.url).pathname)).toEqual(PUBLIC_PATHS.map((p) => new URL(p, siteUrl()!).pathname));
    const prio = entries.map((e) => e.priority!);
    expect(prio[0]).toBe(1);
    expect(prio[2]).toBe(0.9);
    expect(prio[prio.length - 1]).toBe(0.5);
    for (let i = 3; i < prio.length; i++) expect(prio[i]).toBeLessThanOrEqual(prio[i - 1]);
  });

  it("has a short title and a 140-160 character description", () => {
    expect(FEATURES_HUB.title.length).toBeLessThan(60);
    expect(FEATURES_HUB.description.length).toBeGreaterThanOrEqual(140);
    expect(FEATURES_HUB.description.length).toBeLessThanOrEqual(160);
  });

  it("lists every page once, in rank order, features first", () => {
    const html = renderToStaticMarkup(createElement(FeaturesHubView));
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
    const hrefs = [...html.matchAll(/<main.*<\/main>/gs)][0][0].match(/href="\/(?:features|use-cases)\/[^"]+"/g)!.map((h) => h.slice(6, -1));
    const features = MARKETING_PATHS.filter((p) => p.startsWith("/features/"));
    const useCases = MARKETING_PATHS.filter((p) => p.startsWith("/use-cases/"));
    expect(hrefs).toEqual([...features, ...useCases]);
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)![1]);
    expect(ld["@graph"].map((n: { "@type": string }) => n["@type"])).toEqual(["BreadcrumbList", "ItemList"]);
    expect(ld["@graph"][1].itemListElement).toHaveLength(MARKETING_PAGES.length);
  });

  it("the sign-in buttons on public pages note where the visitor came from", () => {
    const src = fs.readFileSync(path.join(process.cwd(), "src/app/components/marketing/SignInLink.tsx"), "utf8");
    expect(src).toContain('"orrery:signup-from"');
    expect(src).toContain("window.location.pathname");
  });
});

// Keep-it-growing guard: a new top-level app route must be documented by a marketing page (its `appPaths`) or exempted here with a reason.
const UNDOCUMENTED: Record<string, string> = {
  api: "HTTP routes, no page",
  c: "the chat screen itself, which every feature page describes",
  login: "sign-in page, noindex",
  welcome: "the signed-out landing page, rewritten from /",
  settings: "configuration screens; /settings/mcp and /settings/apps are documented through appPaths",
  claude: "Claude Code system file viewer, not documented yet",
  observability: "diagnostics screen, not documented yet",
  "artifact-preview": "sandboxed frame that shows an artifact, no screen of its own",
  "[section]": "the marketing pages' own route",
  features: "the /features hub's own route",
  start: "first-run setup screen, not a feature",
  ".well-known": "machine-readable files for apps (JWKS public key), no screen",
};

describe("every app route is documented", () => {
  const appDir = path.join(process.cwd(), "src/app");
  // Top-level route folders that hold a page or a route handler anywhere below them (components, hooks and contexts do not).
  // A route group "(name)" is not a route: its children are, so look inside it. "_private" and "@slot" folders are skipped.
  const hasRoute = (dir: string) => fs.readdirSync(dir, { recursive: true }).some((f) => /(^|[\\/])(page|route)\.[tj]sx?$/.test(String(f)));
  const routesIn = (dir: string): string[] =>
    fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !/^[_@]/.test(d.name))
      .flatMap((d) => (/^\(.*\)$/.test(d.name) ? routesIn(path.join(dir, d.name)) : hasRoute(path.join(dir, d.name)) ? [d.name] : []));
  const routes = routesIn(appDir);
  const documented = new Set(MARKETING_PAGES.flatMap((p) => p.appPaths ?? []).map((p) => p.split("/")[1]));

  it("finds the routes", () => {
    expect(routes).toEqual(expect.arrayContaining(["kb", "notes", "memory", "tables", "workflows", "settings", "api"]));
  });

  for (const r of routes) {
    it(`/${r} has a docs page (appPaths) or an UNDOCUMENTED reason`, () => {
      expect(
        documented.has(r) || r in UNDOCUMENTED,
        `Add a page in src/lib/marketing/pages.ts with appPaths: ["/${r}"], or list "${r}" in UNDOCUMENTED with a reason.`,
      ).toBe(true);
    });
  }

  it("keeps UNDOCUMENTED honest: no stale entries, none that a page already documents", () => {
    for (const k of Object.keys(UNDOCUMENTED)) {
      expect(routes, `UNDOCUMENTED "${k}" is not a route any more`).toContain(k);
      if (k !== "settings") expect(documented.has(k), `"${k}" is documented, drop it from UNDOCUMENTED`).toBe(false);
    }
  });

  it("every appPath is a real route and the pages do not claim the same one twice", () => {
    const all = MARKETING_PAGES.flatMap((p) => p.appPaths ?? []);
    expect(new Set(all).size).toBe(all.length);
    for (const p of all) expect(fs.existsSync(path.join(appDir, p)), p).toBe(true);
  });
});
