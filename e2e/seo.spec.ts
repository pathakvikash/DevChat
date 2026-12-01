import { test, expect } from "./fixtures";
import { AUTH_FILE, composer } from "./helpers";
import { FEATURES_HUB, MARKETING_PAGES, pagePath } from "../src/lib/marketing/pages";

// A signed-out visitor, like a crawler.
test.use({ storageState: { cookies: [], origins: [] } });

test("the landing page is public, with one h1, a sign-in link and JSON-LD", async ({ page }) => {
  const res = await page.goto("/");
  expect(res!.status()).toBe(200);
  expect(res!.request().redirectedFrom()).toBeNull(); // rewritten to /welcome, not redirected
  await expect(page).toHaveURL(/\/$/);
  // The landing is in the first HTML, and the app skeleton is never shown in front of it.
  const html = await res!.text();
  expect(html).toMatch(/<h1[^>]*><span[^>]*>Orrery/); // the same hero as the signed-in home
  expect(html).not.toContain('<aside class="w-64'); // welcome/loading.tsx is empty: no app skeleton is rendered
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Sign in to Orrery" })).toHaveAttribute("href", "/login");
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(1);
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
  expect(ld["@type"]).toBe("SoftwareApplication");
});

test("the signed-out home makes no /api/apps request", async ({ page }) => {
  const calls: string[] = [];
  page.on("request", (r) => r.url().includes("/api/apps") && calls.push(r.url()));
  await page.goto("/");
  await expect(composer(page)).toBeVisible();
  // Hydrated first, or the focus listener is not attached yet and the check proves nothing.
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForLoadState("networkidle");
  expect(calls).toEqual([]);
});

test("a question typed signed out is kept in sessionStorage for after sign-in", async ({ page }) => {
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await composer(page).fill("what is an orrery?");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/login\?callbackUrl=%2F$/);
  expect(await page.evaluate(() => sessionStorage.getItem("orrery:home-draft"))).toBe("what is an orrery?");
});

test("a feature page is public, with one h1, a canonical link and FAQ JSON-LD", async ({ page }) => {
  await page.goto("/features/agents");
  await expect(page).toHaveURL(/\/features\/agents$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/features\/agents$/);
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
  expect(ld["@graph"].map((n: { "@type": string }) => n["@type"])).toEqual(["BreadcrumbList", "FAQPage"]);
  await expect(page.getByRole("link", { name: "Sign in to Orrery" }).first()).toHaveAttribute("href", "/login");
});

test("a feature page shows its screenshot, and signed-out visitors can fetch the image", async ({ page }) => {
  await page.goto("/features/agents");
  const img = page.getByRole("img", { name: /^Orrery in Agent mode/ });
  await expect(img).toHaveAttribute("width", "1280");
  const src = (await img.getAttribute("src"))!;
  const res = await page.request.get(src, { maxRedirects: 0 });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("image/webp");
});

// Every marketing page and the /features hub: public, one h1, a canonical link, the expected JSON-LD, a fetchable screenshot.
for (const p of [{ path: FEATURES_HUB.path, shot: null as string | null, types: ["BreadcrumbList", "ItemList"] }, ...MARKETING_PAGES.map((m) => ({ path: pagePath(m), shot: m.screenshot.src as string | null, types: ["BreadcrumbList", "FAQPage"] }))]) {
  test(`${p.path} is public with one h1, a canonical link, JSON-LD and a screenshot`, async ({ page }) => {
    const res = await page.goto(p.path);
    expect(res!.status()).toBe(200);
    expect(res!.request().redirectedFrom()).toBeNull();
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`${p.path}$`));
    // The served HTML (what a crawler gets) has exactly one JSON-LD script tag.
    const html = await (await page.request.get(p.path)).text();
    const tags = html.match(/<script type="application\/ld\+json">(.*?)<\/script>/gs) ?? [];
    expect(tags).toHaveLength(1);
    const ld = JSON.parse(tags[0]!.replace(/^<script[^>]*>|<\/script>$/g, ""));
    expect(ld["@graph"].map((n: { "@type": string }) => n["@type"])).toEqual(p.types);
    if (p.shot) {
      const img = await page.request.get(p.shot, { maxRedirects: 0 });
      expect(img.status()).toBe(200);
      expect(img.headers()["content-type"]).toContain("image/webp");
    }
  });
}

test("a sign-in button on a public page notes where the visitor came from", async ({ page }) => {
  await page.goto("/features/memory");
  await page.waitForLoadState("networkidle");
  await page.getByRole("link", { name: "Sign in to Orrery" }).first().click();
  await expect(page).toHaveURL(/\/login/);
  expect(await page.evaluate(() => sessionStorage.getItem("orrery:signup-from"))).toBe("/features/memory");
});

test("the landing page shows six feature cards and links to /features", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("heading", { name: "Learn what Orrery can do" }).scrollIntoViewIfNeeded();
  await expect(page.getByRole("link", { name: "All features" })).toHaveAttribute("href", "/features");
  await expect(page.locator("#learn-more + ul > li")).toHaveCount(6);
});

test("marketing pages arrive as static HTML with no skeleton", async ({ request }) => {
  const html = await (await request.get("/features/agents")).text();
  expect(html).toContain("<h1");
  expect(html).not.toContain('<template id="B:0"');
});

test("an unknown marketing slug is not public: a signed-out visitor is sent to login", async ({ request }) => {
  // Only the exact paths in the data file are public; anything else is treated like a private route.
  const res = await request.get("/features/nope", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(res.headers().location).toContain("/login");
});

test("/login is noindex", async ({ page }) => {
  await page.goto("/login");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

test("robots.txt and sitemap.xml are public", async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toMatch(/Disallow: \/api\//);
  expect(robots).toMatch(/Sitemap: .*\/sitemap\.xml/);
  const map = await request.get("/sitemap.xml");
  expect(map.status()).toBe(200);
  expect(await map.text()).toContain("<loc>");
});

test("a private page is not indexable", async ({ request }) => {
  const res = await request.get("/settings", { maxRedirects: 0 });
  expect(res.headers()["x-robots-tag"]).toMatch(/noindex/);
});

// The signed-in "/" is the app home, not the landing page.
test.describe("signed in", () => {
  test.use({ storageState: AUTH_FILE });
  test("/ shows the app home", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("link", { name: "Sign in to Orrery" })).toHaveCount(0);
    await expect(page.getByLabel("Message")).toBeVisible();
  });
  test("a draft kept before sign-in is prefilled once, not sent", async ({ page }) => {
    // Seeded before the first load: set after it, the mount effect could consume the draft before the reload.
    await page.addInitScript(() => {
      if (!sessionStorage.getItem("seeded")) {
        sessionStorage.setItem("seeded", "1");
        sessionStorage.setItem("orrery:home-draft", "what is an orrery?");
      }
    });
    await page.goto("/");
    await expect(composer(page)).toHaveValue("what is an orrery?");
    await expect(page).toHaveURL(/\/$/);
    expect(await page.evaluate(() => sessionStorage.getItem("orrery:home-draft"))).toBeNull();
  });
});
