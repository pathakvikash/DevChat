// Captures the screenshots on the public marketing pages: `npm run marketing:shots`.
// Same sanity server, throwaway DB (prisma/sanity.db) and Playwright setup as e2e/, but outside the e2e testDir so
// `npm run sanity` never runs it. Chats are seeded through the API; where a real reply would need a live model the
// reply is stubbed into the conversation response (the pattern e2e/live-charts.spec.ts uses). Output: public/marketing/<slug>.webp.
import fs from "node:fs";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import os from "node:os";
import { PrismaClient } from "@prisma/client";
import { chromium, expect, test, type APIRequestContext, type Page } from "@playwright/test";
import sharp from "sharp";
import { SANITY_USER } from "../src/lib/sanityMode";

const ROOT = path.join(__dirname, "..");
const OUT = path.join(ROOT, "public/marketing");
// The same SANITY_DB the config gives the server (so a run beside other worktrees uses its own database).
const DB = path.join(ROOT, "prisma", process.env.SANITY_DB || "sanity.db");
const MAX_BYTES = 140 * 1024;

type Model = { id: string; name: string; provider: string; contextWindow: number };
// Ids as src/lib/models.ts lists them: `<provider id>/<provider's own id>`. The Anthropic entry is what the live catalog
// returns for Claude Haiku 5.5 (its context is providers.ts's default for Anthropic); the Ollama tags are published ones.
const HAIKU: Model = { id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5", provider: "Anthropic", contextWindow: 200_000 };
const MODELS: Model[] = [
  HAIKU,
  { id: "ollama/llama3.2:3b", name: "llama3.2:3b", provider: "Ollama", contextWindow: 131072 },
  { id: "ollama/qwen2.5-coder:7b", name: "qwen2.5-coder:7b", provider: "Ollama", contextWindow: 32768 },
  { id: "ollama/mistral:7b", name: "mistral:7b", provider: "Ollama", contextWindow: 32768 },
  { id: "ollama/gemma2:9b", name: "gemma2:9b", provider: "Ollama", contextWindow: 8192 },
  { id: "lmstudio/qwen2.5-7b-instruct", name: "qwen2.5-7b-instruct", provider: "LM Studio", contextWindow: 32768 },
];
const LLAMA = MODELS.find((m) => m.id === "ollama/llama3.2:3b")!;

/** Resets the throwaway DB's data and signs in as a person with an ordinary name. Only ever touches sanity.db. */
async function signIn(page: Page) {
  expect(path.basename(DB)).toMatch(/^sanity(-s\d+)?\.db$/);
  await page.addInitScript(() => localStorage.setItem("vas:theme", "light"));
  // Refuse to run, before any delete, unless this server is in sanity test-auth mode (the button exists only then).
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Sign in as test user" }), "not a sanity test-auth server: refusing to delete anything").toBeVisible({ timeout: 15_000 });
  const login = async () => {
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in as test user" }).click();
    await page.waitForURL("/");
  };
  await login();
  const db = new PrismaClient({ datasourceUrl: `file:${DB}` });
  try {
    await db.user.updateMany({ data: { name: "Maya Patel" } });
  } finally {
    await db.$disconnect();
  }
  await page.context().clearCookies();
  await login();
  const req = page.request;
  for (const c of (await (await req.get("/api/conversations")).json()) as Array<{ id: string }>) await req.delete(`/api/conversations/${c.id}`);
  for (const w of (await (await req.get("/api/workflows")).json()) as Array<{ id: string }>) await req.delete(`/api/workflows/${w.id}`);
  for (const t of (await (await req.get("/api/tables")).json()) as Array<{ id: string }>) await req.delete(`/api/tables/${t.id}`);
  for (const x of ((await (await req.get("/api/apps?all=1")).json()) as { apps: Array<{ id: string }> }).apps) await req.delete(`/api/apps/${x.id}`);
  // Rows the pages below seed straight into the throwaway DB; cleared so a rerun starts clean.
  const db2 = new PrismaClient({ datasourceUrl: `file:${DB}` });
  try {
    await db2.memory.deleteMany({});
    await db2.knowledgeBase.deleteMany({});
    await db2.mcpServer.deleteMany({});
  } finally {
    await db2.$disconnect();
  }
}

/** The model picker lists these instead of the mock models. */
async function stubModels(page: Page, models: Model[] = MODELS) {
  await page.route("**/api/models", (r) =>
    r.fulfill({ json: { models: models.map((m) => ({ ...m, supportsTools: true, supportsVision: false, supportsThinking: false })) } }),
  );
}

type Turn = { user: string; assistant: string; parts?: unknown[] };

/** Saves the turns (text only, as the messages route does) and shows the page the assistant parts in their place. */
async function seedChat(page: Page, request: APIRequestContext, title: string, model: Model, turns: Turn[]): Promise<string> {
  const made = await request.post("/api/conversations", { data: { title, model: model.id } });
  expect(made.status()).toBe(201);
  const id = (await made.json()).id as string;
  for (const t of turns) {
    expect((await request.post(`/api/conversations/${id}/messages`, { data: { role: "user", content: t.user } })).ok()).toBeTruthy();
    expect((await request.post(`/api/conversations/${id}/messages`, { data: { role: "assistant", content: t.assistant } })).ok()).toBeTruthy();
  }
  const partsByIndex = turns.map((t) => t.parts);
  await page.route(`**/api/conversations/${id}`, async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const json = await (await r.fetch()).json();
    let n = -1;
    json.messages = json.messages.map((m: { role: string }) => {
      if (m.role !== "assistant") return m;
      const parts = partsByIndex[++n];
      return parts ? { ...m, parts: JSON.stringify(parts) } : m;
    });
    return r.fulfill({ json });
  });
  return id;
}

/** Earlier chats, so the sidebar looks lived in. Created first, so the chat being shown is on top. */
async function earlierChats(request: APIRequestContext, model: Model = HAIKU) {
  const rows: Array<[string, string, string]> = [
    ["sourdough starter help", "my starter smells like nail polish, is it dead?", "Not dead, just hungry. That smell means it has run out of food, so feed it and give it a few hours."],
    ["sql join vs subquery", "join or subquery for this report?", "A join is usually the simpler read here, and the database handles both well."],
    ["trip packing list", "packing list for 4 days in lisbon", "Light layers, comfortable shoes for the hills, a small umbrella and a charger that fits the local sockets."],
  ];
  for (const [title, user, assistant] of rows) {
    const id = (await (await request.post("/api/conversations", { data: { title, model: model.id } })).json()).id as string;
    await request.post(`/api/conversations/${id}/messages`, { data: { role: "user", content: user } });
    await request.post(`/api/conversations/${id}/messages`, { data: { role: "assistant", content: assistant } });
  }
}

async function open(page: Page, id: string) {
  await page.goto(`/c/${id}`);
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
  await page.waitForLoadState("networkidle");
}

const patch = (p: string, value: unknown) => ({ type: "data-spec", data: { type: "patch", patch: { op: "add", path: p, value } } });

/** Waits for fonts, moves the pointer away, takes a 2x desktop shot, and writes a WebP under 150 KB. */
async function shoot(page: Page, slug: string, clip?: { x: number; y: number; width: number; height: number }) {
  await page.evaluate(() => document.fonts.ready);
  await page.mouse.move(1270, 790);
  await page.waitForTimeout(600);
  const png = await page.screenshot({ animations: "disabled", caret: "hide", clip });
  fs.mkdirSync(OUT, { recursive: true });
  const meta = await sharp(png).metadata();
  let width = meta.width!;
  let quality = 82;
  let out = await sharp(png).webp({ quality }).toBuffer();
  while (out.length > MAX_BYTES) {
    if (quality > 55) quality -= 5;
    else width = Math.round(width * 0.9);
    out = await sharp(png).resize({ width }).webp({ quality }).toBuffer();
  }
  fs.writeFileSync(path.join(OUT, `${slug}.webp`), out);
  const final = await sharp(out).metadata();
  console.log(`${slug}.webp ${final.width}x${final.height} ${(out.length / 1024).toFixed(0)} KB q${quality}`);
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test("agents", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  const approval = {
    type: "tool-createArtifact",
    toolCallId: "call-offsite",
    state: "approval-requested",
    input: {
      type: "document",
      title: "Offsite checklist",
      content: "# Offsite checklist\n\n- [ ] Book the venue\n- [ ] Send the agenda\n- [ ] Order lunch\n- [ ] Print name badges\n",
    },
    approval: { id: "approval-offsite" },
  };
  const text = "I'll write that up as a document you can keep editing. You have Confirm each change on, so I'm waiting for your OK before I add it.";
  const id = await seedChat(page, request, "offsite prep", HAIKU, [
    { user: "make a checklist for the team offsite and save it as a doc", assistant: text, parts: [{ type: "text", text }, approval] },
  ]);
  await open(page, id);
  await page.getByRole("radiogroup", { name: "Conversation mode" }).first().getByRole("radio", { name: "Agent" }).click();
  const options = page.getByRole("button", { name: "Mode options" }).first();
  await options.click();
  await page.getByLabel("Confirm each change").first().check();
  await options.click();
  await expect(page.getByRole("group", { name: /Needs your OK/ })).toBeVisible();
  await shoot(page, "agents");
});

test("workflows", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  const made = await request.post("/api/workflows", { data: { template: "news", model: "mock/workflow" } });
  expect(made.ok()).toBe(true);
  const id = (await made.json()).id as string;
  const started = await request.post(`/api/workflows/${id}/runs`);
  expect(started.ok()).toBe(true);
  const { runId } = await started.json();
  await expect.poll(async () => (await (await request.get(`/api/workflow-runs/${runId}`)).json()).state, { timeout: 30_000 }).toBe("succeeded");
  // The list view: all seven cards stay readable (the canvas fits them in a row, too small to read in one frame).
  await page.addInitScript(() => localStorage.setItem("vas:workflowView", "list"));
  await page.goto(`/workflows/${id}`);
  await expect(page.getByRole("group", { name: "Post to a chat, Send to chat, Done" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shoot(page, "workflows");
});

test("agent-teams", async ({ page }) => {
  const request = page.request;
  const listed = await request.get("/api/teams");
  expect(listed.ok(), await listed.text()).toBe(true);
  for (const t of ((await listed.json()) as { teams: Array<{ id: string }> }).teams) await request.delete(`/api/teams/${t.id}`);
  const role = (name: string, instructions: string) => ({ name, model: "mock/team", instructions, tools: [] });
  const made = await request.post("/api/teams", {
    data: {
      name: "Study apps brief",
      config: {
        goal: "Compare the best note-taking apps for students and write a one-page brief.",
        lead: { model: "mock/team", instructions: "" },
        workers: [role("Researcher A", "Look at features and price."), role("Researcher B", "Look at reviews and offline use.")],
      },
    },
  });
  expect(made.ok()).toBe(true);
  const started = await request.post(`/api/teams/${(await made.json()).id}/start`);
  expect(started.status()).toBe(202);
  const { runId } = await started.json();
  await expect.poll(async () => (await (await request.get(`/api/team-runs/${runId}`)).json()).state, { timeout: 45_000 }).toBe("succeeded");
  await page.goto(`/teams/runs/${runId}`);
  await expect(page.getByTestId("run-summary")).toBeVisible();
  await expect(page.getByTestId("board-task")).toHaveCount(2);
  await page.waitForLoadState("networkidle");
  await shoot(page, "agent-teams");
});

test("visuals", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  // Real data or no shot: this throws (and the shot is not written) if Binance cannot be reached.
  const res = await fetch("https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=1m&limit=60");
  if (!res.ok) throw new Error(`Binance klines answered ${res.status}: not drawing invented candles`);
  const rows = (await res.json()) as Array<[number, string, string, string, string, ...unknown[]]>;
  if (!Array.isArray(rows) || rows.length < 30) throw new Error("Binance returned too few klines");
  const candles = rows.map(([t, o, h, l, c]) => ({ t, o: +o, h: +h, l: +l, c: +c }));
  const hi = Math.max(...candles.map((c) => c.h));
  const lo = Math.min(...candles.map((c) => c.l));
  const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const text = `Here are the last ${candles.length} one-minute candles for BTC/USDT from Binance. The hour opened near ${fmt(candles[0].o)}, ranged from ${fmt(lo)} to ${fmt(hi)}, and the latest close is ${fmt(candles[candles.length - 1].c)}.`;
  const id = await seedChat(page, request, "btc 1m candles", HAIKU, [{ user: "btc 1m candles", assistant: text }]);
  const art = await request.post(`/api/conversations/${id}/artifacts`, {
    data: { type: "data", title: "BTCUSDT 1m", content: JSON.stringify({ orrery: 1, type: "ohlc", symbol: "BTCUSDT", interval: "1m", candles }) },
  });
  expect(art.ok()).toBeTruthy();
  const artifactId = (await art.json()).id as string;
  const parts = [{ type: "text", text }, patch("/root", "c"), patch("/elements/c", { type: "CandleChart", props: { dataArtifactId: artifactId }, children: [] })];
  await page.unroute(`**/api/conversations/${id}`);
  await page.route(`**/api/conversations/${id}`, async (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    const json = await (await r.fetch()).json();
    json.messages = json.messages.map((m: { role: string }) => (m.role === "assistant" ? { ...m, parts: JSON.stringify(parts) } : m));
    return r.fulfill({ json });
  });
  await open(page, id);
  await expect(page.getByRole("img", { name: /^Candlestick chart/ })).toBeVisible();
  await shoot(page, "visuals");
});

test("study", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  const reply = [
    "Cells divide in a loop called the cell cycle. Most of it is preparation, and the actual split is short.",
    "```mermaid\nflowchart LR\n  G1[Grow] --> S[Copy DNA]\n  S --> G2[Check]\n  G2 --> M[Split the DNA]\n  M --> C[Split the cell]\n  C --> G1\n```",
    "Each daughter cell ends up with the same DNA as the original, then starts the loop again.",
  ].join("\n\n");
  const id = await seedChat(page, request, "cell division", HAIKU, [{ user: "explain how cells divide, with a diagram", assistant: reply }]);
  await open(page, id);
  await expect(page.getByRole("img", { name: "Flowchart diagram" }).locator("svg")).toBeVisible();
  await shoot(page, "study");
});

test("research", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  const url = "https://www.sqlite.org/whentouse.html";
  const text = [
    "Short version: SQLite is great when the database lives next to the app, and a poor fit when many machines need to write to it at once.",
    "**Good fit**\n- apps and devices that keep their own data locally\n- websites with low to medium traffic\n- analysis and test data on one machine",
    "**Bad idea**\n- many clients writing over a network (it is not a client/server database)\n- very high write concurrency\n- datasets too big for one machine's disk",
    `Source: [sqlite.org, appropriate uses for SQLite](${url})`,
  ].join("\n\n");
  const fetched = {
    type: "tool-fetchUrl",
    toolCallId: "call-fetch",
    state: "output-available",
    input: { url },
    output: "Appropriate Uses For SQLite\n\nSQLite is not directly comparable to client/server SQL database engines such as MySQL, Oracle, PostgreSQL, or SQL Server since SQLite is trying to solve a different problem.",
  };
  const id = await seedChat(page, request, "when is sqlite a bad idea", HAIKU, [
    {
      user: `can you read this and tell me when sqlite is a bad idea? ${url}`,
      assistant: text,
      parts: [fetched, { type: "text", text }],
    },
  ]);
  await open(page, id);
  await expect(page.getByText("Tool: fetchUrl")).toBeVisible();
  await shoot(page, "research");
});

test("local-models", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request, LLAMA);
  const text = "Here are three ideas:\n\n1. **Leaf & Co.**\n2. **The Potted Fern**\n3. **Green Corner**\n\nWant me to check how each one would look as a shop sign?";
  const id = await seedChat(page, request, "plant shop names", LLAMA, [{ user: "give me 3 name ideas for a small plant shop", assistant: text }]);
  await open(page, id);
  await page.getByRole("button", { name: /llama3\.2:3b/ }).first().click();
  await expect(page.getByRole("button", { name: "Ollama" })).toBeVisible();
  await expect(page.getByText("mistral:7b").first()).toBeVisible();
  await shoot(page, "local-models");
});

test("apps", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  // Real price or no shot, as in "visuals".
  const res = await fetch("https://api.binance.com/api/v3/ticker/price?symbol=BTCUSDT");
  if (!res.ok) throw new Error(`Binance ticker answered ${res.status}: not showing an invented price`);
  const ticker = (await res.json()) as { symbol: string; price: string };
  if (!(+ticker.price > 0)) throw new Error("Binance returned no price");
  // Two small upstream apps on localhost (a manifest plus a stateless MCP endpoint, as in e2e/apps-settings.spec.ts),
  // registered through the real routes, so the sidebar lists what a real registration lists. The shot is the chat
  // (no app address shows), not Settings > Apps, whose rows show the localhost URLs.
  const upstreams = [
    await startApp(4101, "trade", "Trade MVP", "Public market data", "Looking up prices and candles", [
      ["get_klines", "Candlestick data for a symbol"],
      ["get_ticker", "Latest price for a symbol"],
      ["list_symbols", "Symbols that can be charted"],
    ]),
    await startApp(4102, "printpro3d", "Print Pro 3D", "3D models for printing", "Finding printable models", [
      ["find_models", "Search the model library"],
      ["get_model_stl", "Return a model as an STL file"],
    ]),
  ];
  try {
    for (const u of upstreams) {
      await page.goto("/settings/apps");
      await page.getByLabel("App URL").fill(u.url);
      await page.getByRole("button", { name: "Check app" }).click();
      await page.getByTestId("app-review").getByRole("button", { name: "Approve and add" }).click();
      await page.getByTestId("app-secret-box").getByRole("button", { name: "I have saved it" }).click();
    }
    const price = (+ticker.price).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const text = `BTC/USDT is at ${price} right now, from Trade MVP's public market data.`;
    const call = {
      type: "tool-app_trade_get_ticker",
      toolCallId: "call-ticker",
      state: "output-available",
      input: { symbol: "BTCUSDT" },
      output: JSON.stringify(ticker),
    };
    const id = await seedChat(page, request, "btc price check", HAIKU, [
      { user: "what's btc at right now?", assistant: text, parts: [call, { type: "text", text }] },
    ]);
    await open(page, id);
    await expect(page.getByTestId("sidebar-apps").getByText("Trade MVP")).toBeVisible();
    await expect(page.getByText("Tool: app_trade_get_ticker")).toBeVisible();
    await shoot(page, "apps");
  } finally {
    for (const u of upstreams) {
      await request.delete(`/api/apps/${u.id}`);
      u.server.close();
    }
  }
});

async function startApp(
  port: number,
  id: string,
  name: string,
  description: string,
  goodFor: string,
  tools: Array<[string, string]>,
): Promise<{ server: Server; url: string; id: string }> {
  const origin = `http://127.0.0.1:${port}`;
  const server = createServer(async (req, res) => {
    if (req.url === "/.well-known/orrery-app.json") {
      res.setHeader("Content-Type", "application/json");
      return res.end(JSON.stringify({
        manifestVersion: 1, id, name, baseUrl: origin, description, goodFor, mcp: { url: `${origin}/api/mcp` },
        auth: "none", capabilities: [], deepLinks: {}, permission: "read",
      }));
    }
    if (req.url === "/api/mcp") {
      const mcp = new McpServer({ name: id, version: "1.0.0" });
      for (const [tool, text] of tools) {
        mcp.registerTool(tool, { description: text, annotations: { readOnlyHint: true } }, async () => ({ content: [{ type: "text", text: "ok" }] }));
      }
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => { void transport.close(); void mcp.close(); });
      await mcp.connect(transport);
      let raw = "";
      for await (const chunk of req) raw += chunk;
      return transport.handleRequest(req, res, raw ? JSON.parse(raw) : undefined);
    }
    res.statusCode = 404;
    res.end();
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return { server, url: origin, id };
}

// ── Feature pages (no live model needed: data is seeded, as above) ─────────────────────────────────────────────

/** Runs `fn` with a Prisma client on the throwaway DB and the signed-in user's id. */
async function withDb<T>(fn: (db: PrismaClient, userId: string) => Promise<T>): Promise<T> {
  const db = new PrismaClient({ datasourceUrl: `file:${DB}` });
  try {
    return await fn(db, (await db.user.findUniqueOrThrow({ where: { email: SANITY_USER.email } })).id);
  } finally {
    await db.$disconnect();
  }
}

test("memory", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  const facts: Array<[string, string, string, boolean]> = [
    ["role", "Product designer at a small studio", "profile", true],
    ["answer_style", "Likes short answers that end with a clear next step", "preference", true],
    ["current_project", "Planning a team offsite for March", "project", false],
    ["tools", "Sketches in Figma and keeps notes in Markdown", "context", false],
    ["location", "Lives in Lisbon, so give times in local time", "profile", false],
  ];
  for (const [key, value, category, pinned] of facts) {
    expect((await request.post("/api/memory", { data: { key, value, category, pinned } })).ok()).toBeTruthy();
  }
  await page.goto("/memory");
  await expect(page.getByText("Planning a team offsite for March")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shoot(page, "memory");
});

test("knowledge-base", async ({ page }) => {
  await stubModels(page);
  // Real uploads need a local embedding model (Ollama), so the documents are saved straight into the throwaway DB.
  await withDb(async (db, userId) => {
    const kb = await db.knowledgeBase.create({ data: { userId, name: "Team handbook", description: "Policies and how-tos for the team" } });
    await db.knowledgeBase.create({ data: { userId, name: "Product research", description: "Interview notes and survey results" } });
    for (const [filename, content] of [
      ["Remote work policy.pdf", "Everyone may work remotely up to three days a week. Agree the days with your manager."],
      ["Expense guide.docx", "Submit expenses within 30 days with a receipt. Travel is booked through the office manager."],
      ["Onboarding checklist.md", "# Onboarding\n\n- Laptop and accounts\n- Meet your buddy\n- First-week plan"],
    ]) {
      await db.document.create({ data: { kbId: kb.id, filename, content, chunks: "[]" } });
    }
  });
  await page.goto("/kb");
  await page.getByText("Team handbook", { exact: true }).first().click();
  await expect(page.getByText("Remote work policy.pdf")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shoot(page, "knowledge-base");
});

test("mcp", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  const up = await startApp(4103, "docs", "Docs", "", "", [
    ["search_docs", "Search the documentation"],
    ["get_page", "Read one documentation page"],
    ["list_spaces", "List documentation spaces"],
  ]);
  try {
    const made = await request.post("/api/mcp/servers", { data: { name: "docs", url: `${up.url}/api/mcp`, authType: "none" } });
    expect(made.ok(), await made.text()).toBeTruthy();
    expect((await request.patch(`/api/mcp/servers/${(await made.json()).id}`, { data: { enabled: true } })).ok()).toBeTruthy();
    // The page shows the server's address, which here is a localhost port: show a plain example address instead.
    await page.route("**/api/mcp/servers", async (r) => {
      if (r.request().method() !== "GET") return r.fallback();
      const list = (await (await r.fetch()).json()) as Array<{ url: string }>;
      return r.fulfill({ json: list.map((s) => ({ ...s, url: "https://mcp.example.com/mcp" })) });
    });
    await page.goto("/settings/mcp");
    await expect(page.getByText("docs", { exact: true }).first()).toBeVisible();
    await page.waitForLoadState("networkidle");
    await shoot(page, "mcp");
  } finally {
    await withDb((db) => db.mcpServer.deleteMany({}));
    up.server.close();
  }
});

test("notes", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  const rows: Array<[string, string]> = [
    ["offsite prep", "Venue shortlist: the lakeside house and the old mill.\nAsk Priya about the budget before Friday."],
    ["sql join vs subquery", "Use a join for the weekly report. Revisit if the table passes a few million rows."],
    ["trip packing list", "Passport, charger with a local plug, small umbrella.\nBook the airport train in advance."],
  ];
  for (const [title, note] of rows) {
    const id = (await (await request.post("/api/conversations", { data: { title, model: HAIKU.id } })).json()).id as string;
    expect((await request.patch(`/api/conversations/${id}`, { data: { note } })).ok()).toBeTruthy();
  }
  await page.goto("/notes");
  await expect(page.getByText("Venue shortlist")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shoot(page, "notes");
});

test("tables", async ({ page }) => {
  await stubModels(page);
  // A workflow's Save to table card makes these; the same rows are saved directly so no web search is needed.
  await withDb(async (db, userId) => {
    const columns = JSON.stringify([
      { key: "title", label: "Talk", type: "text" },
      { key: "topic", label: "Topic", type: "text" },
      { key: "length", label: "Length", type: "text" },
    ]);
    const t = await db.dataTable.create({ data: { userId, name: "Talks to watch", columns, statuses: JSON.stringify(["new", "watching", "done"]) } });
    const data: Array<[string, string, string, string]> = [
      ["Designing for slow connections", "Performance", "28 min", "new"],
      ["What we learned from a year of incidents", "Operations", "35 min", "watching"],
      ["A gentle introduction to embeddings", "AI", "22 min", "done"],
      ["Writing docs people read", "Writing", "18 min", "new"],
      ["Accessible colour on a budget", "Design", "25 min", "done"],
    ];
    for (const [i, [title, topic, length, status]] of data.entries()) {
      await db.dataTableRow.create({ data: { tableId: t.id, key: `talk-${i}`, status, data: JSON.stringify({ title, topic, length }) } });
    }
    await db.dataTable.create({ data: { userId, name: "Job leads", columns, statuses: JSON.stringify(["new"]) } });
  });
  await page.goto("/tables");
  await page.getByRole("link", { name: "Talks to watch" }).click();
  await expect(page.getByText("A gentle introduction to embeddings")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await shoot(page, "tables");
});

test("voice", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  // Headless Chromium has no speech service: a recognizer that just listens stands in, so Talk mode opens as it does in a real browser.
  await page.addInitScript(() => {
    class Listening extends EventTarget {
      continuous = false; interimResults = false; lang = "";
      onresult = null; onerror = null; onend = null; onspeechstart = null; onspeechend = null;
      start() {} stop() {} abort() {}
    }
    (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = Listening;
  });
  const text = "Sure. Start with the venue and the date, because everything else depends on them. Then book travel, and send the agenda a week before.";
  const id = await seedChat(page, request, "offsite prep", HAIKU, [{ user: "what should I plan first for the team offsite?", assistant: text }]);
  await open(page, id);
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect(page.getByRole("region", { name: "Voice conversation" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Interrupt" })).toBeVisible();
  await shoot(page, "voice");
});

test("folders", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  // A copy of the fixture project in a fresh temp folder (the picker shows its path), removed in `finally`.
  const parent = fs.realpathSync(fs.mkdtempSync(path.join("/tmp", "orrery-shot-")));
  const folder = path.join(parent, "project");
  fs.cpSync(path.join(ROOT, "e2e/fixtures/project"), folder, { recursive: true });
  try {
  expect((await request.post("/api/folders", { data: { path: folder } })).ok()).toBeTruthy();
  const text = "The project has a src folder with a notes module. I read it: it exports a function that returns the saved notes, sorted by date.";
  const list = { type: "tool-listFiles", toolCallId: "call-list", state: "output-available", input: {}, output: "README.md (1 KB)\nsrc/notes.ts (1 KB)" };
  const read = { type: "tool-readFile", toolCallId: "call-read", state: "output-available", input: { path: "src/notes.ts" }, output: "1\texport function notes() {\n2\t  return [];\n3\t}" };
  const id = await seedChat(page, request, "what is in this project", HAIKU, [
    { user: "what is in this project folder?", assistant: text, parts: [list, read, { type: "text", text }] },
  ]);
  expect((await request.patch(`/api/conversations/${id}`, { data: { workingFolder: folder } })).ok()).toBeTruthy();
  await open(page, id);
  await expect(page.getByText("Tool: readFile")).toBeVisible();
  await shoot(page, "folders");
  } finally {
    await request.delete("/api/folders", { data: { path: folder } });
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test("side-chats", async ({ page }) => {
  const request = page.request;
  await stubModels(page);
  await earlierChats(request);
  const mainText = "A good first step is to fix the date and the venue. Do you want a checklist for the rest?";
  const main = await seedChat(page, request, "offsite prep", HAIKU, [{ user: "help me plan a team offsite for 12 people", assistant: mainText }]);
  await open(page, main);
  await page.keyboard.press("ControlOrMeta+Backslash");
  let side = "";
  await expect.poll(async () => {
    const kids = (await (await request.get(`/api/conversations/${main}/children?kind=side`)).json()) as Array<{ id: string }>;
    side = kids[0]?.id ?? "";
    return side;
  }).not.toBe("");
  const sideText = "For 12 people, a house with a shared kitchen usually works better than a hotel: it is cheaper per head and easier to eat together.";
  for (const [role, content] of [["user", "quick question: house or hotel for 12?"], ["assistant", sideText]]) {
    expect((await request.post(`/api/conversations/${side}/messages`, { data: { role, content } })).ok()).toBeTruthy();
  }
  await page.goto(`/c/${main}?split=${side}`);
  await expect(page.getByText("house or hotel for 12?").last()).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("button", { name: "Send to main" })).toBeVisible();
  await shoot(page, "side-chats");
});

test("browser", async ({ page, baseURL }) => {
  test.setTimeout(120_000);
  const request = page.request;
  await stubModels(page);
  const article = "Quokkas are small marsupials found on Rottnest Island, off the coast of Western Australia. They are known for looking as if they are smiling.";
  const text = "The page is about quokkas: small marsupials that live on Rottnest Island in Western Australia, famous for looking as if they are smiling.";
  const read = { type: "tool-browserReadPage", toolCallId: "call-page", state: "output-available", input: {}, output: JSON.stringify({ url: "https://page.test/quokkas", title: "Quokka facts", text: article, selection: "", truncated: false }) };
  const id = await seedChat(page, request, "about this page", HAIKU, [{ user: "what is this page about?", assistant: text, parts: [read, { type: "text", text }] }]);
  const extDir = path.join(ROOT, "extension");
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "orrery-shot-"));
  // The real connector, loaded the way e2e/extension.spec.ts does. Playwright cannot open Chrome's own side panel,
  // so panel.html is captured as a tab at side-panel size.
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    viewport: { width: 400, height: 800 },
    deviceScaleFactor: 2,
    colorScheme: "light",
    locale: "en-US",
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  try {
    await context.addCookies(await page.context().cookies());
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await sw.evaluate((server) => (globalThis as unknown as { chrome: { storage: { local: { set(o: object): Promise<void> } } } }).chrome.storage.local.set({ server }), baseURL!);
    await context.route("https://page.test/**", (r) => r.fulfill({ contentType: "text/html", body: `<title>Quokka facts</title><article>${article}</article>` }));
    await (await context.newPage()).goto("https://page.test/quokkas");
    const panel = await context.newPage();
    await panel.addInitScript(() => localStorage.setItem("vas:theme", "light"));
    await stubModels(panel);
    await panel.goto("chrome-extension://mechfdnnlkabgaedohchmkhmolikbibe/panel.html");
    await panel.route(`**/api/conversations/${id}`, async (r) => {
      if (r.request().method() !== "GET") return r.fallback();
      const json = await (await r.fetch()).json();
      json.messages = json.messages.map((m: { role: string }) => (m.role === "assistant" ? { ...m, parts: JSON.stringify([read, { type: "text", text }]) } : m));
      return r.fulfill({ json });
    });
    const frame = panel.frameLocator("#frame");
    // The panel loads /c/new itself once it has checked the sign-in; only then point its frame at the seeded chat.
    await expect(frame.getByRole("textbox", { name: "Message", exact: true })).toBeVisible({ timeout: 60_000 });
    await panel.evaluate((src) => ((document.getElementById("frame") as HTMLIFrameElement).src = src), `${baseURL}/c/${id}?ext=1`);
    await expect(frame.getByText("what is this page about?")).toBeVisible({ timeout: 30_000 });
    await expect(frame.getByRole("textbox", { name: "Message", exact: true })).toBeVisible();
    await panel.waitForTimeout(1500);
    await shoot(panel, "browser");
  } finally {
    await context.close();
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
});
