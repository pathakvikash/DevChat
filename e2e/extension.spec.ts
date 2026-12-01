import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, expect, test, type BrowserContext, type FrameLocator, type Page, type Worker } from "@playwright/test";
import { AUTH_FILE } from "./helpers";

// Only used inside `evaluate` callbacks, which run in the extension service worker.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
declare const chrome: any;

// Loads the real connector (extension/) in Chromium and drives Orrery inside its panel page, which is opened as a
// normal tab (Playwright cannot open Chrome's side panel). Contract: docs/design/browser-extension.md.
const EXT_DIR = path.join(__dirname, "..", "extension");
const PANEL = "chrome-extension://mechfdnnlkabgaedohchmkhmolikbibe/panel.html";
const TEST_URL = "https://page.test/article";
const ARTICLE = "Quokkas smile at the camera on Rottnest Island.";

let context: BrowserContext;
let sw: Worker;
let userDataDir: string;
let panel: Page;
let frame: FrameLocator;
const chatBodies: Array<Record<string, unknown>> = [];

test.beforeAll(async ({ baseURL }) => {
  test.setTimeout(120_000);
  userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "orrery-ext-"));
  // channel "chromium": the default headless shell does not run extension service workers.
  context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    args: [`--disable-extensions-except=${EXT_DIR}`, `--load-extension=${EXT_DIR}`],
  });
  await context.addCookies(JSON.parse(fs.readFileSync(AUTH_FILE, "utf8")).cookies);
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await sw.evaluate((server) => chrome.storage.local.set({ server }), baseURL!);
  await context.route("https://page.test/**", (route) =>
    route.fulfill({ contentType: "text/html", body: `<title>Quokka Facts</title><nav>menu junk</nav><article>${ARTICLE}</article>` }),
  );
  await context.route("**/api/chat", (route) => {
    try {
      chatBodies.push(route.request().postDataJSON());
    } catch {}
    return route.fallback();
  });
});

test.afterAll(async () => {
  await context?.close();
  fs.rmSync(userDataDir, { recursive: true, force: true });
});

test.beforeEach(async () => {
  for (const p of context.pages()) await p.close();
  const target = await context.newPage();
  await target.goto(TEST_URL);
  panel = await context.newPage();
  await panel.goto(PANEL);
  frame = panel.frameLocator("#frame");
});

const composerIn = () => frame.getByRole("textbox", { name: "Message", exact: true });
const camera = () => frame.getByRole("button", { name: "Attach a screenshot of the tab" });

/** Calls the connector the way the Orrery client does (browserBridge.callBrowser): a postMessage from the framed page to its parent. */
async function callFromFrame(method: string, params: object = {}) {
  const handle = await panel.locator("#frame").elementHandle();
  const f = (await handle!.contentFrame())!;
  return f.evaluate(
    ([m, p]) =>
      new Promise<{ ok: boolean; value?: unknown; error?: string }>((resolve) => {
        const id = 987654;
        const on = (e: MessageEvent) => {
          if (e.data?.ns === "orrery-ext" && e.data.type === "result" && e.data.id === id) {
            window.removeEventListener("message", on);
            resolve(e.data);
          }
        };
        window.addEventListener("message", on);
        window.parent.postMessage({ ns: "orrery-ext", v: 1, type: "call", id, method: m, params: p }, window.location.ancestorOrigins[0] ?? "*");
      }),
    [method, params] as const,
  );
}

test("the panel frames Orrery, signed in", async () => {
  await expect(panel.locator("#setup")).toBeHidden();
  await expect(composerIn()).toBeVisible({ timeout: 60_000 });
  await expect(panel.locator("#frame")).toHaveAttribute("src", /\/c\/new\?ext=1$/);
});

test("the bridge connects and /api/chat carries browserTools", async () => {
  await expect(camera()).toBeVisible({ timeout: 60_000 });
  chatBodies.length = 0;
  await composerIn().fill("hello bridge");
  await composerIn().press("Enter");
  await expect(frame.getByText("You said: hello bridge")).toBeVisible({ timeout: 60_000 });
  const body = chatBodies.at(-1)!;
  expect(body.browserTools).toBe(true);
  expect(body.browserTab).toMatchObject({ title: "Orrery" });
});

/** Starts a call, waits for the connector's approval bar (in panel.html, outside the frame), and clicks the given button. */
async function callAndAnswer(button: "Allow" | "Deny", method: string, params: object = {}, barText?: RegExp) {
  const result = callFromFrame(method, params);
  const bar = panel.locator("#approval");
  await expect(bar).toBeVisible();
  if (barText) await expect(bar).toHaveText(barText);
  // Focus stays in the framed composer; Allow is inert at first so a stray key or double-click cannot approve.
  await expect(panel.locator("#allow")).not.toBeFocused();
  await expect(panel.locator("#allow")).toBeDisabled();
  await expect(panel.locator("#allow")).toBeEnabled();
  await bar.getByRole("button", { name: button }).click();
  await expect(bar).toBeHidden();
  return result;
}

test("listTabs and readPage answer from the real tabs once the user allows", async () => {
  await expect(camera()).toBeVisible({ timeout: 60_000 });
  // The panel is opened as a tab here, so its own tab is the "active tab of its window"; the test page is addressed by id.
  const tabs = await callAndAnswer("Allow", "listTabs", {}, /titles and links of the open tabs/);
  expect(tabs.ok).toBe(true);
  const list = tabs.value as Array<{ id: number; title: string; url: string }>;
  const target = list.find((t) => t.url === TEST_URL);
  expect(target?.title).toBe("Quokka Facts");
  const page = await callAndAnswer("Allow", "readPage", { tabId: target!.id }, /read the tab “Quokka Facts” \(page\.test\)/);
  expect(page.ok).toBe(true);
  expect(page.value).toMatchObject({ title: "Quokka Facts", text: ARTICLE, truncated: false });
  // The active tab (here the panel itself, a chrome-extension page) needs no click and reports why it cannot be read.
  const own = await callFromFrame("readPage", {});
  expect(own.ok).toBe(false);
  await expect(panel.locator("#approval")).toBeHidden();
});

test("a click on Allow inside the inert window does not approve", async () => {
  await expect(camera()).toBeVisible({ timeout: 60_000 });
  const result = callFromFrame("listTabs");
  const allow = panel.locator("#allow");
  await expect(panel.locator("#approval")).toBeVisible();
  await expect(allow).toBeDisabled();
  await allow.click({ force: true });
  await expect(panel.locator("#approval")).toBeVisible();
  await expect(allow).toBeEnabled();
  await panel.getByRole("button", { name: "Deny" }).click();
  expect((await result).error).toMatch(/declined/);
});

test("Deny answers 'declined' and reads nothing", async () => {
  await expect(camera()).toBeVisible({ timeout: 60_000 });
  const tabId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].id, TEST_URL);
  const read = await callAndAnswer("Deny", "readPage", { tabId });
  expect(read.ok).toBe(false);
  expect(read.error).toMatch(/declined/);
  const list = await callAndAnswer("Deny", "listTabs");
  expect(list.ok).toBe(false);
  expect(list.error).toMatch(/declined/);
});

test("a pending right-click action reaches the panel of its own window only", async () => {
  await expect(camera()).toBeVisible({ timeout: 60_000 });
  const winId = await sw.evaluate(async (url) => (await chrome.tabs.query({ url }))[0].windowId, PANEL);
  const put = (key: string, actionId: string, text: string) =>
    sw.evaluate(([k, a, t]) => chrome.storage.session.set({ [k]: { actionId: a, text: t, at: Date.now() } }), [key, actionId, text]);

  // Another window's key is ignored and left alone.
  await put(`pending:${winId + 1000}`, "summarize", "not for this window");
  await put(`pending:${winId}`, "summarize", "Quokkas are small.");
  await expect(frame.getByText("Summarize this in a few short bullet points:").first()).toBeVisible({ timeout: 30_000 });
  await expect(frame.getByText("You said: Summarize this in a few short bullet points:")).toBeVisible({ timeout: 30_000 });
  await expect(frame.getByText("not for this window")).toHaveCount(0);
  // The message built from page text carries the untrusted-text marker in the request.
  await expect.poll(() => JSON.stringify(chatBodies.at(-1) ?? {})).toContain('"webText":true');
  expect(JSON.stringify(chatBodies.at(-1))).toContain("data-web-text");
  expect(await sw.evaluate((k) => chrome.storage.session.get(k), `pending:${winId}`)).toEqual({});
  expect(await sw.evaluate((k) => chrome.storage.session.get(k), `pending:${winId + 1000}`)).not.toEqual({});

  // "ask" quotes the selection in the composer and sends nothing.
  await put(`pending:${winId}`, "ask", "Marsupials of Perth.");
  await expect(frame.getByText("Marsupials of Perth.").first()).toBeVisible({ timeout: 30_000 });
  await expect(frame.getByText("You said:", { exact: false })).toHaveCount(1);
});

test("the panel follows Orrery's theme and remembers it", async () => {
  await expect(camera()).toBeVisible({ timeout: 60_000 });
  const root = panel.locator("html");
  await expect(root).toHaveAttribute("data-theme", "dark"); // Orrery's default, sent after the handshake
  const handle = await panel.locator("#frame").elementHandle();
  const f = (await handle!.contentFrame())!;
  await f.evaluate(() => localStorage.setItem("vas:theme", "light"));
  await panel.reload();
  try {
    await expect(root).toHaveAttribute("data-theme", "light", { timeout: 60_000 });
    await expect(panel.locator("header")).toHaveCSS("border-bottom-color", "rgb(212, 212, 216)");
    expect((await sw.evaluate(() => chrome.storage.local.get("theme"))).theme).toBe("light");
  } finally {
    const g = (await (await panel.locator("#frame").elementHandle())!.contentFrame())!;
    await g.evaluate(() => localStorage.removeItem("vas:theme")).catch(() => {});
    await sw.evaluate(() => chrome.storage.local.remove("theme"));
  }
});
