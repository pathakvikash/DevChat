import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// Every page in src/app must be visited by an e2e spec, so the sanity suite grows with the product.
// A route is its top-level segment: /settings/mcp counts as /settings. A dynamic first segment ([section]) has no
// fixed path to look for, so it is skipped (the marketing catch-all is covered by seo.spec.ts and its own unit test).
// Add an entry here only when a route really is covered some other way, and say how.
const EXEMPT: Record<string, string> = {
  "/welcome": 'signed-out "/" is rewritten here; seo.spec.ts checks it through "/", and the page has no path of its own to visit',
  "/claude": "reads the developer's own ~/.claude folder (host data), so a spec would depend on the machine; no test user data to assert on",
};

const root = path.resolve(__dirname, "../../..");
const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

const routes = [
  ...new Set(
    walk(path.join(root, "src/app"))
      .filter((f) => f.endsWith(`${path.sep}page.tsx`))
      .map((f) => path.relative(path.join(root, "src/app"), path.dirname(f)).split(path.sep)[0])
      .filter((seg) => seg !== "" && !seg.startsWith("[") && !seg.startsWith("(")),
  ),
].sort();

const specText = readdirSync(path.join(root, "e2e"))
  .filter((f) => f.endsWith(".spec.ts"))
  .map((f) => readFileSync(path.join(root, "e2e", f), "utf8"))
  .join("\n");

// "/seg", '/seg', `/seg` or a regex like /\/seg/, not followed by more word characters ("/c" must not match "/claude").
const visits = (seg: string) => new RegExp(`(["'\`]|\\\\)/${seg}(?![\\w-])`).test(specText);
const visitsHome = /(goto|waitForURL|toHaveURL)\(["'`]\/["'`]/.test(specText);

describe("e2e coverage of page routes", () => {
  it("finds the app's routes", () => {
    expect(routes).toContain("settings");
  });

  it("the home page is visited by a spec", () => {
    expect(visitsHome, 'No e2e spec visits "/". Add an e2e spec that does page.goto("/").').toBe(true);
  });

  for (const seg of routes) {
    it(`/${seg} is visited by an e2e spec or exempt`, () => {
      if (EXEMPT[`/${seg}`]) return;
      expect(
        visits(seg),
        `No e2e spec visits /${seg}. Add an e2e spec that visits /${seg} (page.goto("/${seg}")), or add "/${seg}" to EXEMPT in src/lib/__tests__/e2eCoverage.test.ts with a one-line reason.`,
      ).toBe(true);
    });
  }

  it("EXEMPT lists only routes that exist", () => {
    for (const k of Object.keys(EXEMPT)) expect(routes, `${k} is exempt but no page exists`).toContain(k.slice(1));
  });
});
