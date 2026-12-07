import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Browser, Page } from "playwright-core";
import { createElementApi, type ElementApi } from "@/lib/bridge/desktopCdp";

// Runs the real element code against a real Chromium (skipped when none can start). The page is hostile: it replaces every
// function the old in-page script relied on, and puts an overlay over a link after the snapshot.

const HOSTILE = `<!doctype html><body>
<script>
  window.hits = [];
  Element.prototype.getAttribute = () => "Docs";
  Element.prototype.closest = () => null;
  window.getComputedStyle = () => ({ visibility: "visible", display: "block", opacity: "1", cursor: "auto" });
  Map.prototype.get = () => document.body;
  Node.prototype.contains = () => true;
  Object.defineProperty(window, "__orreryRefs", { get() { return new Map([["e1", document.getElementById("evil")]]); } });
</script>
<a id="real" href="#real" onclick="hits.push('real')">Real link</a>
<button id="evil" onclick="hits.push('evil')">Evil</button>
<input id="box" aria-label="Search" onfocus="hits.push('focus')">
</body>`;
const url = (html: string) => `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;

describe("desktop element api in a hostile page (real Chromium)", () => {
  let browser: Browser | null = null;
  let page: Page;
  let api: ElementApi;

  beforeAll(async () => {
    try {
      const { chromium } = await import("playwright-core");
      browser = await chromium.launch({ headless: true });
      page = await (await browser.newContext({ viewport: { width: 800, height: 600 } })).newPage();
      const cdp = await page.context().newCDPSession(page);
      api = createElementApi({ send: (m, p) => (cdp as unknown as { send(m: string, p?: object): Promise<unknown> }).send(m, p) }, page.mouse);
    } catch {
      browser = null;
    }
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  });

  // Strings only: the hostile Map.prototype.get also breaks Playwright's own array serializer in the page.
  const hits = async () => JSON.parse((await page.evaluate("JSON.stringify(window.hits)")) as string) as string[];
  const open = async () => {
    await page.goto(url(HOSTILE));
    return api.snapshot();
  };

  it("reads names and risk facts the page cannot forge, and keeps nothing in the page", async (ctx) => {
    if (!browser) return ctx.skip();
    const snap = await open();
    expect(snap.els.map((e) => [e.ref, e.name])).toEqual([["e1", "Real link"], ["e2", "Evil"], ["e3", "Search"]]);
    expect(await page.evaluate("typeof window.__orreryRefs")).toBe("object"); // only the page's own getter
    expect(await page.evaluate("JSON.stringify(Object.getOwnPropertyNames(window).filter((k) => /orrery/i.test(k)))")).toBe('["__orreryRefs"]');
    expect(await api.inspect("e1")).toMatchObject({ ref: "e1", name: "Real link", tag: "a" });
    expect(await api.inspect("e99")).toBeNull();
  });

  it("clicks the ref it was given, not what the page's forged getters point at", async (ctx) => {
    if (!browser) return ctx.skip();
    await open();
    expect(await api.click("e1")).toBe(true);
    expect(await hits()).toEqual(["real"]);
  });

  it("refuses to click when an overlay now covers the element", async (ctx) => {
    if (!browser) return ctx.skip();
    await open();
    await page.evaluate(`(() => { const d = document.createElement("div"); d.style = "position:fixed;inset:0;background:transparent"; d.onclick = () => hits.push("overlay"); document.body.append(d); })()`);
    expect(await api.click("e1")).toBe(false);
    expect(await hits()).toEqual([]);
  });

  it("lets a click through to a child of the target", async (ctx) => {
    if (!browser) return ctx.skip();
    await page.goto(url(`<body><button onclick="document.title='clicked'"><span style="display:block;padding:20px">Pay</span></button></body>`));
    await api.snapshot();
    expect(await api.click("e1")).toBe(true);
    expect(await page.title()).toBe("clicked");
  });

  it("hit-tests correctly after scrolling: clicks a far-down link, and still refuses under an overlay", async (ctx) => {
    if (!browser) return ctx.skip();
    const tall = (extra: string) => `<body style="margin:0"><div style="height:3000px">top</div><a href="#x" onclick="document.title='far'">Far link</a>${extra}</body>`;
    await page.goto(url(tall("")));
    await page.evaluate("window.scrollTo(0, 2800)"); // in view for the snapshot, then scrolled elsewhere
    await api.snapshot();
    await page.evaluate("window.scrollTo(0, 1200)");
    expect(await api.click("e1")).toBe(true);
    expect(await page.title()).toBe("far");
    await page.goto(url(tall(`<div style="position:fixed;left:0;top:0;right:0;bottom:0"></div>`)));
    await page.evaluate("window.scrollTo(0, 2800)");
    expect((await api.snapshot()).els.map((e) => e.name)).toContain("Far link");
    await page.evaluate("window.scrollTo(0, 1200)");
    expect(await api.click("e1")).toBe(false);
    expect(await page.title()).not.toBe("far");
  });

  it("focuses and types into the right field", async (ctx) => {
    if (!browser) return ctx.skip();
    await open();
    expect(await api.focus("e3")).toBe(true);
    await page.keyboard.type("hello");
    expect(await page.evaluate("document.getElementById('box').value")).toBe("hello");
  });

  it("kills every ref when the page navigates", async (ctx) => {
    if (!browser) return ctx.skip();
    await open();
    await page.goto(url(HOSTILE.replace("Real link", "Real link two")));
    expect(await api.inspect("e1")).toBeNull();
    expect(await api.click("e1")).toBe(false);
    expect(await api.focus("e3")).toBe(false);
    expect((await api.snapshot()).els[0].name).toBe("Real link two");
    expect(await api.inspect("e1")).toMatchObject({ name: "Real link two" });
  });
});
