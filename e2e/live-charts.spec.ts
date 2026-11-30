import type { APIRequestContext, Page } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createChat, openChat } from "./helpers";

const candle = (i: number, c = 1.5) => ({ t: 1_700_000_000_000 + i * 60_000, o: 1, h: 2, l: 0.5, c });
const ohlc = (n: number, last: number) => ({
  orrery: 1,
  type: "ohlc",
  symbol: "BTCUSDT",
  interval: "1m",
  candles: Array.from({ length: n }, (_, i) => candle(i, i === n - 1 ? last : 1.5)),
});

test("a live candle chart shows the Live badge, updates in place, and pauses", async ({ page, request }) => {
  const id = await createChat(request, { title: "Live chart" });
  const art = await request.post(`/api/conversations/${id}/artifacts`, {
    data: {
      type: "data",
      title: "BTCUSDT 1m",
      content: JSON.stringify({ ...ohlc(15, 1.5), app: "trade", refresh: { tool: "klines", args: { symbol: "BTCUSDT" }, everyMs: 2000 } }),
    },
  });
  expect(art.ok()).toBeTruthy();
  const artifactId = (await art.json()).id;
  const patch = (path: string, value: unknown) => ({ type: "data-spec", data: { type: "patch", patch: { op: "add", path, value } } });
  // The messages route stores text only (it drops `parts`), so the saved reply is text and the page is shown the
  // conversation as the server would return it for a reply that carried the chart spec.
  const seeded = await request.post(`/api/conversations/${id}/messages`, { data: { role: "assistant", content: "Here is the chart." } });
  expect(seeded.ok()).toBeTruthy();
  const parts = [
    { type: "text", text: "Here is the chart." },
    patch("/root", "c"),
    patch("/elements/c", { type: "CandleChart", props: { dataArtifactId: artifactId }, children: [] }),
  ];
  await page.route(`**/api/conversations/${id}`, async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const json = await (await r.fetch()).json();
    json.messages = json.messages.map((m: { role: string }) => (m.role === "assistant" ? { ...m, parts: JSON.stringify(parts) } : m));
    return r.fulfill({ json });
  });

  // Only Orrery's own app-result save keeps (and signs) `refresh`; the artifact API strips it from anything a client
  // or the model writes. So the page is shown the artifact as the server would return a signed one.
  await page.route(`**/api/artifacts/${artifactId}`, async (r) => {
    const json = await (await r.fetch()).json();
    const content = JSON.stringify({ ...JSON.parse(json.content), app: "trade", refresh: { tool: "klines", args: { symbol: "BTCUSDT" }, everyMs: 2000 } });
    return r.fulfill({ json: { ...json, content } });
  });

  let calls = 0;
  const bodies: unknown[] = [];
  await page.route("**/api/apps/refresh-result", (r) => {
    calls++;
    bodies.push(r.request().postDataJSON());
    return r.fulfill({ json: ohlc(16 + calls, 2.5) });
  });

  await openChat(page, id);
  const chart = page.getByRole("img", { name: /^Candlestick chart/ });
  await expect(chart).toHaveAccessibleName("Candlestick chart, 15 candles, last close 1.5");
  await expect(page.getByText("Live", { exact: true })).toBeVisible();

  // The stubbed refresh adds candles: the chart name changes without a reload.
  await expect(chart).toHaveAccessibleName(/last close 2\.5/);
  expect(bodies[0]).toEqual({ artifactId }); // only the id is sent: no tool, no args

  await page.getByRole("button", { name: "Pause live updates" }).click();
  await expect(page.getByRole("button", { name: "Resume live updates" })).toBeVisible();
  const paused = calls;
  await page.waitForTimeout(4500);
  expect(calls).toBe(paused);

  await page.getByRole("button", { name: "Resume live updates" }).click();
  await expect(page.getByRole("button", { name: "Pause live updates" })).toBeVisible();
  await expect.poll(() => calls, { timeout: 8000 }).toBeGreaterThan(paused);
});

// Shows `element` (a catalog spec element) in a seeded chat, the same way the live chart test does.
async function showElement(page: Page, request: APIRequestContext, title: string, element: object, rewrite = (s: string) => s) {
  const id = await createChat(request, { title });
  await request.post(`/api/conversations/${id}/messages`, { data: { role: "assistant", content: "Here it is." } });
  const patch = (path: string, value: unknown) => ({ type: "data-spec", data: { type: "patch", patch: { op: "add", path, value } } });
  const parts = JSON.stringify([{ type: "text", text: "Here it is." }, patch("/root", "c"), patch("/elements/c", { ...element, children: [] })]);
  await page.route(`**/api/conversations/${id}`, async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const json = await (await r.fetch()).json();
    json.messages = json.messages.map((m: { role: string }) => (m.role === "assistant" ? { ...m, parts: rewrite(parts) } : m));
    return r.fulfill({ json });
  });
  return id;
}

const listedApp = { id: "printpro3d", name: "Print Pro 3D", approved: true, status: "ok", deepLinks: { quote: ["file"] } };

test("an AppLink opens only a declared deep link, through /go; an unknown link is a disabled button", async ({ page, request }) => {
  await page.route("**/api/apps", (r) => r.fulfill({ json: [listedApp] }));
  const good = await showElement(page, request, "App link", { type: "AppLink", props: { appId: "printpro3d", link: "quote", params: { file: "m.stl" }, label: null } });
  await openChat(page, good);
  await expect(page.getByRole("link", { name: /Open in Print Pro 3D/ })).toHaveAttribute("href", /^\/api\/apps\/printpro3d\/go\?link=quote&params=/);

  const bad = await showElement(page, request, "Bad app link", { type: "AppLink", props: { appId: "printpro3d", link: "order", params: null, label: "Order" } });
  await openChat(page, bad);
  await expect(page.getByRole("button", { name: "Order" })).toBeDisabled();
  await expect(page.getByText("Link not offered by this app")).toBeVisible();
});

test("a table with refresh shows the Live badge and updates in place", async ({ page, request }) => {
  const chat = await createChat(request, { title: "Live table" });
  const art = await request.post(`/api/conversations/${chat}/artifacts`, { data: { type: "data", title: "Rates", content: JSON.stringify({ columns: ["k"], rows: [["old"]] }) } });
  const artifactId = (await art.json()).id;
  const id = await showElement(page, request, "Live table view", { type: "Table", props: { dataArtifactId: "ARTIFACT_ID", columns: null, headers: null, rows: null } }, (s) => s.replace("ARTIFACT_ID", artifactId));
  // Only Orrery's own save keeps (and signs) `refresh`, so the page is shown the artifact as a signed one would come back.
  await page.route(`**/api/artifacts/${artifactId}`, async (r) => {
    const json = await (await r.fetch()).json();
    const content = JSON.stringify({ orrery: 1, type: "table", columns: ["k"], rows: [["old"]], app: "trade", refresh: { tool: "rates", everyMs: 2000 } });
    return r.fulfill({ json: { ...json, content } });
  });
  const bodies: unknown[] = [];
  await page.route("**/api/apps/refresh-result", (r) => {
    bodies.push(r.request().postDataJSON());
    return r.fulfill({ json: { orrery: 1, type: "table", columns: ["k"], rows: [["fresh"]] } });
  });

  await openChat(page, id);
  await expect(page.getByText("old", { exact: true })).toBeVisible();
  await expect(page.getByText("Live", { exact: true })).toBeVisible();
  await expect(page.getByText("fresh", { exact: true })).toBeVisible();
  await expect(page.getByText("old", { exact: true })).toHaveCount(0); // replaced in place, not appended
  await expect.poll(() => bodies.length).toBeGreaterThan(0);
  expect(bodies[0]).toEqual({ artifactId });
});
