import { test, expect, type APIRequestContext, type Page } from "./fixtures";

// Agent desktops (docs/design/agent-teams-phase2.md). The test process plays the local bridge: it makes a link through the API,
// polls /api/bridge/poll with canned results, and stubs 127.0.0.1:47321 (the bridge's page API) with page.route. The Mock Team
// model drives the desktop worker: snapshot, click the first risky element (or the first one), finish (src/lib/mockModels.ts).
// ORRERY_DESKTOP_CALL_MS (playwright.config.ts) shortens the 45 s wait for an answer to 4 s, so an offline bridge shows quickly.
test.describe.configure({ mode: "serial", timeout: 120_000 });

const PAIR_TOKEN = "t".repeat(43);
const SHOP = "https://shop.example.test";
const OTHER = "https://other.example.test";
// The bridge names every snapshot; the server sends that id back on a click or type, and the real bridge refuses any other.
const SNAP = "0123456789abcdef0123456789abcdef";
const SAFE = { snapshot: SNAP, url: `${SHOP}/`, origin: SHOP, title: "Shop", elements: [{ ref: "e1", role: "link", name: "Home" }] };
const RISKY = { snapshot: SNAP, url: `${SHOP}/cart`, origin: SHOP, title: "Cart", elements: [{ ref: "e1", role: "link", name: "Home" }, { ref: "e2", role: "button", name: "Buy now", flags: ["risky", "submit"] }] };

type Job = { id: string; runId: string; role: string; op: string; input: Record<string, unknown> };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const worker = (name: string, desktop = false) => ({ name, model: "mock/team", instructions: `You are ${name}.`, tools: [], ...(desktop ? { desktop: true, sites: [SHOP] } : {}) });

async function reset(request: APIRequestContext) {
  const { teams } = await (await request.get("/api/teams")).json();
  for (const t of teams) {
    for (const r of t.runs) await request.post(`/api/team-runs/${r.id}/cancel`);
    await request.delete(`/api/teams/${t.id}`);
  }
  const { links } = await (await request.get("/api/bridge/links")).json();
  for (const l of links) await request.delete(`/api/bridge/links?id=${l.id}`);
}

async function newTeam(request: APIRequestContext, name: string, goal = "Buy the mug from the shop."): Promise<string> {
  const config = { goal, lead: { model: "mock/team", instructions: "" }, workers: [worker("Browser", true), worker("Helper")] };
  const res = await request.post("/api/teams", { data: { name, config } });
  expect(res.status()).toBe(201);
  return (await res.json()).id;
}

async function startRun(request: APIRequestContext, teamId: string): Promise<string> {
  const res = await request.post(`/api/teams/${teamId}/start`);
  expect(res.status(), await res.text()).toBe(202);
  return (await res.json()).runId;
}

/** Makes a link and polls once, so the server has seen it (a desktop team does not start otherwise). */
async function linkBridge(request: APIRequestContext): Promise<string> {
  const res = await request.post("/api/bridge/links", { data: {} });
  expect(res.status()).toBe(201);
  const { token } = await res.json();
  expect(token).toMatch(/^orl_/);
  expect((await request.post("/api/bridge/poll", { headers: { Authorization: `Bearer ${token}` }, data: { results: [], desktops: [] } })).status()).toBe(200);
  return token;
}

/** The bridge's side of the poll: answers every job with `answer`, reports which desktops are driven, and can be asked to poll right now. */
function playBridge(request: APIRequestContext, token: string, answer: (job: Job) => { ok: boolean; value?: unknown; error?: string }) {
  const seen: Job[] = [];
  const driving = new Map<string, { driving: boolean; handedBack: boolean }>();
  const results: object[] = [];
  let stop = false;
  const pollOnce = async () => {
    const res = await request.post("/api/bridge/poll", {
      headers: { Authorization: `Bearer ${token}` },
      data: { results: results.splice(0), desktops: [...driving].map(([id, d]) => ({ id, ...d })) },
      timeout: 40_000,
    });
    if (!res.ok()) return null;
    const body = await res.json();
    for (const j of body.jobs as Job[]) {
      seen.push(j);
      results.push({ jobId: j.id, ...answer(j) });
    }
    return body as { jobs: Job[]; active: string[]; longPoll: boolean };
  };
  const loop = (async () => {
    while (!stop) {
      const body = await pollOnce().catch(() => null);
      if (!body || (!body.longPoll && body.jobs.length === 0)) await sleep(300);
    }
  })();
  return {
    seen,
    ops: () => seen.map((j) => j.op),
    /** `handedBack`: the user clicked Hand back (otherwise, driving that ends was a lapse). */
    drive: async (id: string, on: boolean, handedBack = false) => {
      driving.set(id, { driving: on, handedBack });
      await pollOnce();
    },
    stop: async () => {
      stop = true;
      await loop;
    },
  };
}

// Like the real bridge: a click or type that does not carry the id of the snapshot it handed out is refused.
const okAnswer = (snapshot: unknown) => (j: Job) =>
  j.op === "snapshot"
    ? { ok: true, value: snapshot }
    : (j.op === "click" || j.op === "type") && j.input.snapshot !== SNAP
      ? { ok: false, error: "The page changed; take a fresh snapshot" }
      : { ok: true, value: `${j.op} done` };
const runState = (page: Page) => page.getByTestId("run-state");

test.beforeEach(async ({ request }) => reset(request));
test.afterAll(async ({ request }) => reset(request));

test("a desktop team starts only once the bridge is linked, and a run with safe clicks ends", async ({ page, request }) => {
  const teamId = await newTeam(request, "Desktop team");
  // No link seen yet: the server says what to do, in plain words.
  const refused = await request.post(`/api/teams/${teamId}/start`);
  expect(refused.status()).toBe(400);
  expect((await refused.json()).error).toContain("--desktops on");

  const token = await linkBridge(request);
  const bridge = playBridge(request, token, okAnswer(SAFE));
  const runId = await startRun(request, teamId);
  await page.goto(`/teams/runs/${runId}`);
  await expect(runState(page)).toContainText("Done", { timeout: 60_000 });
  await bridge.stop();

  await expect(page.getByTestId("board-task").filter({ hasText: "Mock task one" })).toContainText("Mock desktop result");
  expect(bridge.ops()).toEqual(["snapshot", "click"]);
  expect(bridge.seen[0]).toMatchObject({ runId, role: "Browser", input: {} });
  expect(bridge.seen[1].input).toEqual({ ref: "e1", name: "Home", snapshot: SNAP }); // no approved flag: nobody was asked
});

test("a click the snapshot flags as risky waits for the user's Allow, and runs once", async ({ page, request }) => {
  const teamId = await newTeam(request, "Risky team");
  const bridge = playBridge(request, await linkBridge(request), okAnswer(RISKY));
  const runId = await startRun(request, teamId);
  await page.goto(`/teams/runs/${runId}`);

  const strip = page.getByTestId("needs-ok");
  await expect(strip).toBeVisible({ timeout: 60_000 });
  await expect(runState(page)).toContainText("Needs your OK");
  await sleep(1500);
  expect(bridge.ops()).toEqual(["snapshot"]); // the click has not reached the desktop
  await strip.getByRole("button", { name: "Browser" }).click();
  const card = page.getByRole("group", { name: /^Needs your OK:/ });
  await expect(card).toBeVisible();
  // The card names the element and the page the server read, and has no "Allow for this chat" (it does nothing for desktop tools).
  await expect(card.getByTestId("desktop-card-target")).toContainText(`button "Buy now" on ${SHOP}`);
  await expect(card.getByTestId("desktop-card-action")).toHaveText("Click “Buy now” on shop.example.test");
  await expect(card.getByTestId("desktop-card-mismatch")).toHaveCount(0); // the model used the snapshot's name
  await expect(card.getByRole("button", { name: "Allow for this chat" })).toHaveCount(0);
  await card.getByRole("button", { name: "Allow", exact: true }).click();

  await expect(runState(page)).toContainText("Done", { timeout: 60_000 });
  await bridge.stop();
  expect(bridge.ops()).toEqual(["snapshot", "click"]);
  expect(bridge.seen[1].input).toEqual({ ref: "e2", name: "Buy now", snapshot: SNAP, approved: true });
});

test("a harmless click on a page outside the role's sites still waits for the user's Allow", async ({ page, request }) => {
  const teamId = await newTeam(request, "Off-site team");
  const bridge = playBridge(request, await linkBridge(request), okAnswer({ ...SAFE, url: `${OTHER}/`, origin: OTHER }));
  const runId = await startRun(request, teamId);
  await page.goto(`/teams/runs/${runId}`);

  const strip = page.getByTestId("needs-ok");
  await expect(strip).toBeVisible({ timeout: 60_000 });
  await sleep(1500);
  expect(bridge.ops()).toEqual(["snapshot"]);
  await strip.getByRole("button", { name: "Browser" }).click();
  const card = page.getByRole("group", { name: /^Needs your OK:/ });
  await expect(card.getByTestId("desktop-card-target")).toContainText(`link "Home" on ${OTHER}`);
  await card.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(runState(page)).toContainText("Done", { timeout: 60_000 });
  await bridge.stop();
  expect(bridge.seen[1].input).toEqual({ ref: "e1", name: "Home", snapshot: SNAP, approved: true });
});

test("a click whose name is not the snapshot's name is refused: no job reaches the desktop and nobody is asked", async ({ page, request }) => {
  const teamId = await newTeam(request, "Mismatch team", "Buy the mug. approve: mismatch");
  const bridge = playBridge(request, await linkBridge(request), okAnswer(SAFE));
  const runId = await startRun(request, teamId);
  await page.goto(`/teams/runs/${runId}`);
  await expect(runState(page)).toContainText("Done", { timeout: 60_000 });
  await bridge.stop();
  expect(bridge.ops()).toEqual(["snapshot"]); // the click was refused on the server
});

test("the Desktop tab shows the bridge's view; Take over and Hand back go to the bridge, and a hand back reaches the agent", async ({ page, request }) => {
  const calls: string[] = [];
  await page.addInitScript((t) => localStorage.setItem("orrery:bridge-token", t), PAIR_TOKEN);
  await page.route("http://127.0.0.1:47321/**", async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": new URL(page.url()).origin, "access-control-allow-headers": "Authorization, Content-Type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-private-network": "true", vary: "Origin" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    if (/\/vnc\.html$/.test(path)) return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>stub vnc</title><p>stub vnc</p>" });
    if (req.headers()["authorization"] !== `Bearer ${PAIR_TOKEN}`) return route.fulfill({ status: 401, headers: cors, json: { error: "Missing or wrong token" } });
    if (path === "/health") return route.fulfill({ headers: cors, json: { protocol: 1, version: "0.1.0", claude: true, desktops: "ready" } });
    if (path === "/models") return route.fulfill({ headers: cors, json: { models: [] } });
    if (path === "/folders") return route.fulfill({ headers: cors, json: { folders: [], hostTools: true, reason: null } });
    const m = /^\/desktops\/([0-9a-f]{16})\/(view|takeover|handback)$/.exec(path);
    if (m && req.method() === "POST") {
      // Like the real bridge's guard: a POST that is not application/json is refused (415).
      if (!/^application\/json/i.test(req.headers()["content-type"] ?? "")) return route.fulfill({ status: 415, headers: cors, json: { error: "POST needs application/json" } });
      calls.push(m[2]);
      return route.fulfill({ headers: cors, json: m[2] === "view" ? { ticket: `tk${calls.length}`, path: `/desktops/${m[1]}/v/tk${calls.length}/vnc.html`, websocketPath: `desktops/${m[1]}/v/tk${calls.length}/websockify`, password: "pw", expiresInMs: 60000 } : { ok: true, driving: m[2] === "takeover" } });
    }
    return route.fulfill({ status: 404, headers: cors, json: { error: "Not found" } });
  });

  const teamId = await newTeam(request, "Take over team");
  const bridge = playBridge(request, await linkBridge(request), okAnswer(RISKY));
  const runId = await startRun(request, teamId);
  await page.goto(`/teams/runs/${runId}`);
  await expect(page.getByTestId("needs-ok")).toBeVisible({ timeout: 60_000 }); // the worker waits at the risky click: nothing else moves
  const run = await (await request.get(`/api/team-runs/${runId}`)).json();
  const id = run.desktops.Browser as string;
  expect(id).toMatch(/^[0-9a-f]{16}$/);
  expect(run.desktops).not.toHaveProperty("Helper");

  await page.getByTestId("agent-Browser").click();
  await page.getByRole("tab", { name: "Desktop" }).click();
  const frame = page.locator("iframe[title=\"Browser's desktop\"]");
  await expect(frame).toHaveAttribute("src", new RegExp(`^http://127\\.0\\.0\\.1:47321/desktops/${id}/v/tk\\d+/vnc\\.html#password=pw&path=desktops%2F${id}%2Fv%2Ftk\\d+%2Fwebsockify&view_only=1&autoconnect=1$`));
  await expect(frame).toHaveAttribute("allow", "local-network-access");
  // "Open in new tab" asks the bridge for a fresh ticket: the iframe's own is used up.
  const viewsBefore = calls.filter((c) => c === "view").length;
  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open in new tab" }).click();
  const popup = await popupPromise;
  expect(calls.filter((c) => c === "view").length).toBe(viewsBefore + 1);
  // (the new tab is not stubbed, so its address is not checked here; the fresh ticket request is the point)
  await popup.close();
  await expect(page.getByTestId("desktop-mode")).toHaveText("Watching only.");

  await page.getByRole("button", { name: "Take over" }).click();
  await expect(frame).toHaveAttribute("src", /&autoconnect=1$/);
  await expect(frame).not.toHaveAttribute("src", /view_only/);
  await expect(page.getByTestId("desktop-pane")).toHaveAttribute("data-driving", "true");
  expect(calls).toContain("takeover");
  await bridge.drive(id, true); // the bridge reports it in its next poll

  // The take-over ping belongs to the page: it goes on (every 20 s) while the Desktop tab is not showing.
  await page.getByRole("tab", { name: "Transcript" }).click();
  await expect(page.getByTestId("desktop-pane")).toHaveCount(0);
  await expect.poll(() => calls.filter((c) => c === "takeover").length, { timeout: 40_000 }).toBeGreaterThanOrEqual(2);
  await page.getByRole("tab", { name: "Desktop" }).click();
  await expect(page.getByTestId("desktop-pane")).toHaveAttribute("data-driving", "true");

  await page.getByRole("button", { name: "Hand back" }).click();
  await expect(frame).toHaveAttribute("src", /&view_only=1&autoconnect=1$/);
  expect(calls).toContain("handback");
  await bridge.drive(id, false, true);

  // The agent is told to look again.
  const conv = run.agents.Browser.conversationId as string;
  await expect
    .poll(async () => JSON.stringify(await (await request.get(`/api/conversations/${conv}/queue`)).json()), { timeout: 15_000 })
    .toContain("The desktop was handed back; take a fresh snapshot");

  await page.getByRole("tab", { name: "Transcript" }).click();
  // The queued hand-back note starts the worker's next turn from the top, so it may ask for the risky click once more.
  const allow = page.getByRole("group", { name: /^Needs your OK:/ }).getByRole("button", { name: "Allow", exact: true, disabled: false });
  for (let i = 0; i < 3; i++) {
    await expect(allow.or(page.getByTestId("run-summary"))).toBeVisible({ timeout: 60_000 });
    if (!(await allow.isVisible())) break;
    await allow.click();
  }
  await expect(runState(page)).toContainText("Done", { timeout: 60_000 });
  await bridge.stop();
});

test("a bridge that stops answering pauses the run, and Resume finishes it once the bridge is back", async ({ page, request }) => {
  const teamId = await newTeam(request, "Offline team");
  const token = await linkBridge(request); // seen once, then silent
  const runId = await startRun(request, teamId);
  await page.goto(`/teams/runs/${runId}`);
  await expect(runState(page)).toContainText("Paused", { timeout: 60_000 });
  await expect(page.getByTestId("run-error")).toContainText("Bridge offline: start it, then Resume");

  const bridge = playBridge(request, token, okAnswer(SAFE));
  await page.getByRole("button", { name: "Resume" }).click();
  await expect(runState(page)).toContainText("Done", { timeout: 60_000 });
  await bridge.stop();
  expect(bridge.ops()).toEqual(["snapshot", "click"]);
});

test("Settings: Link for agent desktops makes a link, hands it to the bridge, and Revoke removes it", async ({ page }) => {
  const sent: { auth: string | undefined; body: { server: string; token: string } }[] = [];
  await page.route("http://127.0.0.1:47321/**", async (route) => {
    const req = route.request();
    const cors = { "access-control-allow-origin": new URL(page.url()).origin, "access-control-allow-headers": "Authorization, Content-Type", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-private-network": "true", vary: "Origin" };
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(req.url()).pathname;
    if (path === "/health") return route.fulfill({ headers: cors, json: { protocol: 1, version: "0.1.0", claude: true, desktops: "ready" } });
    if (path === "/models") return route.fulfill({ headers: cors, json: { models: [] } });
    if (path === "/folders") return route.fulfill({ headers: cors, json: { folders: [], hostTools: true, reason: null } });
    if (path === "/link" && req.method() === "POST") {
      sent.push({ auth: req.headers()["authorization"], body: req.postDataJSON() });
      return route.fulfill({ headers: cors, json: { ok: true } });
    }
    return route.fulfill({ status: 404, headers: cors, json: { error: "Not found" } });
  });
  await page.goto("/settings/ai");
  const main = page.getByRole("main");
  await main.getByLabel("Bridge token").fill(PAIR_TOKEN);
  await main.getByRole("button", { name: "Save", exact: true }).click();
  await expect(main.getByTestId("bridge-status")).toContainText("Connected");

  await main.getByRole("button", { name: "Link for agent desktops" }).click();
  await expect(main.getByTestId("desktop-link-status")).toContainText("Linked.");
  expect(sent).toHaveLength(1);
  expect(sent[0].auth).toBe(`Bearer ${PAIR_TOKEN}`);
  expect(sent[0].body.server).toBe(new URL(page.url()).origin);
  expect(sent[0].body.token).toMatch(/^orl_/);
  await expect(main.getByRole("list", { name: "Linked bridges" })).toContainText("Linked: Local bridge");

  await main.getByRole("button", { name: "Revoke" }).click();
  await expect(main.getByRole("list", { name: "Linked bridges" })).toHaveCount(0);
});
