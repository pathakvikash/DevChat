import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, type APIRequestContext, type Page } from "./fixtures";
import { createChat, openChat } from "./helpers";

const mk = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, name, baseUrl: `https://${id}.example`, goodFor: `${name} tool`, permission: "read", capabilities: [], deepLinks: {}, status: "ok", approved: true, ...extra,
});
const alpha = mk("alpha-app", "Alpha Notes");
const beta = mk("beta-app", "Beta Maps", { status: "unreachable" });
const docs = mk("docs-link", "Docs Site", { kind: "link" });

const resetPins = (request: APIRequestContext) => request.put("/api/apps/pins", { data: { pins: null } });
test.beforeEach(async ({ request }) => void (await resetPins(request)));
test.afterEach(async ({ request }) => void (await resetPins(request)));

const sidebarApps = (page: Page) => page.getByTestId("sidebar-apps").getByRole("link");
const launcher = (page: Page) => page.getByRole("dialog", { name: "App launcher" });

test("launcher: search, keyboard, pin and unpin update the sidebar and survive a reload", async ({ page, request }) => {
  await page.route("**/api/apps", (r) => r.fulfill({ json: [alpha, beta, docs] }));
  await openChat(page, await createChat(request, { title: "Launcher" }));

  // Default: every full app is pinned, a link app is not.
  await expect(sidebarApps(page)).toHaveText([/Alpha Notes/, /Beta Maps/]);

  await page.getByRole("button", { name: "Open app launcher" }).click();
  const box = launcher(page);
  await expect(box).toBeVisible();
  for (const space of ["Chat", "Workflows", "Computer use", "Tables", "Knowledge", "Memory", "Artifacts"]) await expect(box.getByRole("link", { name: space, exact: true })).toBeVisible();
  for (const name of ["Alpha Notes", "Beta Maps", "Docs Site"]) await expect(box.getByRole("link", { name: new RegExp(name) })).toBeVisible();
  await expect(box.getByRole("img", { name: "Offline" })).toHaveCount(1);
  await expect(box.getByRole("img", { name: "Online" })).toHaveCount(1); // the link app has no dot
  await expect(box.getByRole("link", { name: "Add app" })).toHaveAttribute("href", "/settings/apps"); // the test user owns this install

  // Search narrows spaces and apps together.
  await box.getByRole("searchbox", { name: "Search apps" }).fill("map");
  await expect(box.getByRole("link", { name: /Beta Maps/ })).toBeVisible();
  await expect(box.getByRole("link", { name: /Alpha Notes/ })).toHaveCount(0);
  await expect(box.getByRole("link", { name: "Workflows" })).toHaveCount(0);
  await box.getByRole("searchbox", { name: "Search apps" }).fill("zzz");
  await expect(box.getByText("Nothing matches")).toBeVisible();
  await box.getByRole("searchbox", { name: "Search apps" }).fill("");

  // Arrow keys: Down from the search box enters the grid, three columns per row, Up from the top row returns.
  await box.getByRole("searchbox", { name: "Search apps" }).press("ArrowDown");
  await expect(box.getByRole("link", { name: "Chat", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(box.getByRole("link", { name: "Workflows", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(box.getByRole("link", { name: "Tables", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  await expect(box.getByRole("searchbox", { name: "Search apps" })).toBeFocused();

  // Esc closes and gives focus back to the button.
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open app launcher" })).toBeFocused();

  // Unpin Alpha, pin Docs.
  await page.getByRole("button", { name: "Open app launcher" }).click();
  await box.getByRole("button", { name: "Unpin Alpha Notes" }).click();
  await expect(box.getByRole("button", { name: "Pin Alpha Notes" })).toHaveAttribute("aria-pressed", "false");
  await box.getByRole("button", { name: "Pin Docs Site" }).click();
  await expect(sidebarApps(page)).toHaveText([/Beta Maps/, /Docs Site/]);
  await page.keyboard.press("Escape");

  // Reorder with the buttons.
  await page.getByRole("button", { name: "Reorder apps" }).click();
  await expect(page.getByRole("button", { name: "Move Beta Maps up" })).toBeDisabled();
  await page.getByRole("button", { name: "Move Docs Site up" }).click();
  await expect(sidebarApps(page)).toHaveText([/Docs Site/, /Beta Maps/]);

  await page.reload();
  await expect(sidebarApps(page)).toHaveText([/Docs Site/, /Beta Maps/]);
  expect(await (await request.get("/api/apps/pins")).json()).toEqual({ pins: ["docs-link", "beta-app"] });
});

test("unpinning every app hides the sidebar section; the launcher still lists them", async ({ page, request }) => {
  await page.route("**/api/apps", (r) => r.fulfill({ json: [alpha] }));
  await openChat(page, await createChat(request, { title: "Unpin all" }));
  await page.getByRole("button", { name: "Open app launcher" }).click();
  await launcher(page).getByRole("button", { name: "Unpin Alpha Notes" }).click();
  await expect(page.getByTestId("sidebar-apps")).toHaveCount(0);
  await expect(launcher(page).getByRole("link", { name: /Alpha Notes/ })).toBeVisible();
});

test("pins API rejects bad bodies", async ({ request }) => {
  expect((await request.put("/api/apps/pins", { data: { pins: "alpha" } })).status()).toBe(400);
  expect((await request.put("/api/apps/pins", { data: { pins: ["Not An Id"] } })).status()).toBe(400);
  expect(await (await request.get("/api/apps/pins")).json()).toEqual({ pins: null });
});

// A plain page with no Orrery manifest, served on localhost (the dev server accepts http://127.0.0.1).
async function startPage(): Promise<{ server: Server; url: string }> {
  const server = createServer((req, res) => {
    if (req.url === "/") {
      res.setHeader("Content-Type", "text/html");
      return res.end(`<!doctype html><title>E2E Link Page</title><link rel="icon" href="/icon.png">`);
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

test("owner adds a link app by URL with no manifest: Settings shows the Link badge, the launcher opens it", async ({ page, request }) => {
  const upstream = await startPage();
  let id = "";
  try {
    await page.goto("/settings/apps");
    await page.getByLabel("App URL").fill(upstream.url);
    await page.getByRole("button", { name: "Check app" }).click();
    const review = page.getByTestId("app-review");
    await expect(review.getByText("E2E Link Page")).toBeVisible();
    await expect(review.getByText("Link", { exact: true })).toBeVisible();
    await expect(review.getByText("no tools")).toBeVisible();
    await review.getByRole("button", { name: "Approve and add" }).click();

    await expect(page.getByTestId("app-secret-box")).toHaveCount(0); // a link has no secret
    const row = page.locator("[data-testid^='app-row-']", { hasText: "E2E Link Page" });
    await expect(row.getByText("Link", { exact: true })).toBeVisible();
    await expect(row).not.toContainText("tool");
    await page.reload();
    await expect(row.getByText("Link", { exact: true })).toBeVisible();

    const list = (await (await request.get("/api/apps?all=1")).json()).apps as { id: string; name: string; kind?: string }[];
    const mine = list.find((a) => a.name === "E2E Link Page")!;
    id = mine.id;
    expect(mine.kind).toBe("link");

    // No sso: opening it is a plain redirect to its URL.
    const go = await request.get(`/api/apps/${id}/go?link=home`, { maxRedirects: 0 });
    expect(go.status()).toBe(302);
    expect(go.headers().location).toBe(`${upstream.url}/`);

    // Not pinned by default, but in the launcher.
    await openChat(page, await createChat(request, { title: "Link app" }));
    await expect(page.getByTestId("sidebar-apps").getByRole("link", { name: /E2E Link Page/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Open app launcher" }).click();
    const tile = launcher(page).getByRole("link", { name: /E2E Link Page/ });
    await expect(tile).toHaveAttribute("target", "_blank");
    await launcher(page).getByRole("button", { name: "Pin E2E Link Page" }).click();
    await expect(page.getByTestId("sidebar-apps").getByRole("link", { name: /E2E Link Page/ })).toBeVisible();
  } finally {
    if (id) expect((await request.delete(`/api/apps/${id}`)).ok()).toBe(true);
    upstream.server.close();
  }
});

test("a page that cannot be read is refused with a plain message", async ({ page }) => {
  await page.goto("/settings/apps");
  await page.getByLabel("App URL").fill("http://127.0.0.1:9");
  await page.getByRole("button", { name: "Check app" }).click();
  await expect(page.getByTestId("app-url-error")).toContainText(/Could not fetch|failed/);
});
