import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every page in src/app must be navigated to by an active e2e spec, so the sanity suite grows with the product.
// A route is its static prefix: route-group segments "(g)" are dropped, and the path stops at the first dynamic
// segment, so /settings/mcp and /c/new count on their own and /tables/[id] counts as /tables.
// "Visited" = goto / waitForURL / toHaveURL with a quoted path starting at that route, or a helper call in HELPERS.
// Spec files with no test that runs by default (only test.skip/fixme, or every title tagged @live) are ignored.
// Add an EXEMPT entry only when a route really is covered some other way, and say how.
const EXEMPT: Record<string, string> = {
  "/welcome": 'signed-out "/" is rewritten here; seo.spec.ts checks it through "/", and the page has no path of its own to visit',
  "/claude": "reads the developer's own ~/.claude folder (host data), so a spec would depend on the machine; no test user data to assert on",
};
// Routes reached through a helper from e2e/helpers.ts instead of a literal path in the spec. Only calls in spec files count;
// helpers.ts itself is not scanned, or the paths inside it would satisfy every route it mentions.
const HELPERS: Record<string, RegExp> = { "/c": /\bopenChat\(/ }; // openChat() does page.goto(`/c/${id}`)

const root = path.resolve(__dirname, "../../..");
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

const appDir = path.join(root, "src/app");
const routes = [
  ...new Set(
    walk(appDir)
      .filter((f) => f.endsWith(`${path.sep}page.tsx`))
      .map((f) => {
        const segs = path.relative(appDir, path.dirname(f)).split(path.sep).filter((x) => !/^\(.*\)$/.test(x));
        const i = segs.findIndex((x) => x.startsWith("["));
        return "/" + (i < 0 ? segs : segs.slice(0, i)).join("/");
      })
      .filter((r) => r !== "/"),
  ),
].sort();

const specText = readdirSync(path.join(root, "e2e"))
  .filter((f) => f.endsWith(".spec.ts"))
  .map((f) => readFileSync(path.join(root, "e2e", f), "utf8"))
  .filter((t) => [...t.matchAll(/\btest\(\s*["'`]([^\n]*)/g)].some((m) => !m[1].includes("@live")))
  .join("\n");

// goto("/seg"...), waitForURL(`/seg/...`), toHaveURL('/seg') and so on; "/c" must not match "/claude".
const visits = (route: string) =>
  new RegExp(`(goto|waitForURL|toHaveURL)\\(\\s*["'\`]${route}(?![\\w-])`).test(specText) || !!HELPERS[route]?.test(specText);
const visitsHome = /(goto|waitForURL|toHaveURL)\(\s*["'`]\/["'`]/.test(specText);

describe("e2e coverage of page routes", () => {
  it("finds the app's routes", () => {
    expect(routes).toContain("/settings/mcp");
  });

  it("the home page is visited by a spec", () => {
    expect(visitsHome, 'No e2e spec visits "/". Add an e2e spec that does page.goto("/").').toBe(true);
  });

  for (const r of routes) {
    it(`${r} is visited by an e2e spec or exempt`, () => {
      if (EXEMPT[r]) return;
      expect(
        visits(r),
        `No active e2e spec navigates to ${r}. Add a spec that does page.goto("${r}"), or add "${r}" to EXEMPT in src/lib/__tests__/e2eCoverage.test.ts with a one-line reason.`,
      ).toBe(true);
    });
  }

  it("EXEMPT lists only routes that exist", () => {
    for (const k of Object.keys(EXEMPT)) expect(routes, `${k} is exempt but no page exists`).toContain(k);
  });
});
