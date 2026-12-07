import { test, expect, type APIRequestContext } from "./fixtures";

// The Computer use page (/desktops): setup ticks follow the stubbed bridge (off -> ready -> linked), Start waits for them, a task
// goes through the teams API to the run page with the Desktop tab open, and the Recent list shows the run. The test process
// stubs 127.0.0.1:47321 like team-desktops.spec.ts and plays the link's first poll so the server counts it as seen.
test.describe.configure({ mode: "serial", timeout: 120_000 });

const PAIR_TOKEN = "t".repeat(43);

async function reset(request: APIRequestContext) {
  const { teams } = await (await request.get("/api/teams")).json();
  for (const t of teams) {
    for (const r of t.runs) await request.post(`/api/team-runs/${r.id}/cancel`);
    await request.delete(`/api/teams/${t.id}`);
  }
  const { links } = await (await request.get("/api/bridge/links")).json();
  for (const l of links) await request.delete(`/api/bridge/links?id=${l.id}`);
}

test.beforeEach(async ({ request }) => reset(request));
test.afterAll(async ({ request }) => reset(request));

test("setup ticks follow the bridge, Start waits for them, and a task opens the run's Desktop tab and shows under Recent", async ({ page, request }, testInfo) => {
  let desktops = "off";
  let linkToken = "";
  await page.addInitScript((t) => localStorage.setItem("orrery:bridge-token", t), PAIR_TOKEN);
  await page.route("http://127.0.0.1:47321/**", async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": new URL(page.url()).origin, "access-control-allow-headers": "Authorization, Content-Type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-private-network": "true", vary: "Origin" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    if (req.headers()["authorization"] !== `Bearer ${PAIR_TOKEN}`) return route.fulfill({ status: 401, headers: cors, json: { error: "Missing or wrong token" } });
    if (path === "/health") return route.fulfill({ headers: cors, json: { protocol: 1, version: "0.1.0", claude: true, desktops } });
    if (path === "/models") return route.fulfill({ headers: cors, json: { models: [] } });
    if (path === "/folders") return route.fulfill({ headers: cors, json: { folders: [], hostTools: true, reason: null } });
    if (path === "/link" && req.method() === "POST") {
      linkToken = req.postDataJSON().token;
      return route.fulfill({ headers: cors, json: { ok: true } });
    }
    return route.fulfill({ status: 404, headers: cors, json: { error: "Not found" } });
  });

  await page.goto("/desktops");
  await expect(page.getByRole("heading", { name: "Computer use", level: 1 })).toBeVisible();
  await expect(page.getByRole("link", { name: "Computer use" }).first()).toHaveAttribute("href", "/desktops"); // the sidebar space
  const steps = page.getByTestId("setup-step");
  await expect(steps).toHaveCount(3);
  await expect(page.getByText("The bridge is running with desktops off")).toBeVisible({ timeout: 15_000 });
  await expect(steps.nth(0)).toHaveAttribute("data-done", "false");
  await expect(page.getByText("npm run bridge -- --desktops on").first()).toBeVisible();

  // Start is off, with the reason in plain words, even with a goal written.
  const start = page.getByRole("button", { name: "Start", exact: true });
  await page.getByLabel("What should the agent do?").fill("Open the shop and read the price of the mug.");
  await expect(start).toBeDisabled();
  await expect(page.getByTestId("start-reason")).toHaveText("Finish the setup above first.");

  // The bridge turns desktops on: steps 1 and 2 tick, the link is still missing.
  desktops = "ready";
  await expect(steps.nth(0)).toHaveAttribute("data-done", "true", { timeout: 15_000 });
  await expect(steps.nth(1)).toHaveAttribute("data-done", "true");
  await expect(steps.nth(2)).toHaveAttribute("data-done", "false");
  await expect(start).toBeDisabled();

  // Link this browser: the page hands a link token to the bridge; once the bridge polls with it, the card collapses to Ready.
  await page.getByRole("button", { name: "Link for agent desktops" }).click();
  await expect.poll(() => linkToken, { timeout: 15_000 }).toMatch(/^orl_/);
  expect((await request.post("/api/bridge/poll", { headers: { Authorization: `Bearer ${linkToken}` }, data: { results: [], desktops: [] } })).status()).toBe(200);
  await expect(page.getByTestId("setup-ready")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("setup-card")).toHaveCount(0);

  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await page.screenshot({ path: testInfo.outputPath("desktops-dark.png"), fullPage: true });

  // Start: use the mock team model, then the run page opens on the Desktop tab.
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  await page.getByRole("button", { name: /^Mock Team/ }).click();
  await expect(start).toBeEnabled();
  await start.click();
  await expect(page).toHaveURL(/\/teams\/runs\/[\w-]+\?tab=desktop$/, { timeout: 45_000 });
  await expect(page.getByRole("tab", { name: "Desktop" })).toHaveAttribute("aria-selected", "true", { timeout: 15_000 });
  await expect(page.getByTestId("desktop-pane")).toBeVisible();
  const runId = new URL(page.url()).pathname.split("/").pop()!;

  // One "Computer use" team is kept and reused; the run is listed with its goal and a link to it.
  await page.goto("/desktops");
  const row = page.getByTestId("desktop-run").first();
  await expect(row).toContainText("Open the shop and read the price of the mug.");
  await expect(row.getByRole("link")).toHaveAttribute("href", new RegExp(`/teams/runs/${runId}`));
  const { teams } = await (await request.get("/api/teams")).json();
  expect(teams.map((t: { name: string }) => t.name)).toEqual(["Computer use"]);
});
