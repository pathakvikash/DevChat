import { describe, it, expect, beforeAll, afterAll } from "vitest";
import type { Browser, Page } from "playwright-core";
import { createElementApi, type ElementApi } from "@/lib/bridge/desktopCdp";
import { riskFlags } from "@/lib/bridge/desktopSnapshot";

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

  it("lists a first-screen link and one below the fold, with refs and link paths, without scrolling", async (ctx) => {
    if (!browser) return ctx.skip();
    await page.goto(url(`<body><h1>Example Domain</h1><p>This domain is for use in examples.</p><a href="https://iana.org/domains/example?x=1#y">Learn more</a>
      <div style="height:3000px"></div><a href="https://example.org/far" onclick="document.title='far'">Far link</a><a href="https://example.org/parked" style="position:absolute;left:-9999px">Parked</a></body>`));
    const snap = await api.snapshot();
    expect(snap.els.map((e) => [e.ref, e.name, e.href])).toEqual([["e1", "Learn more", "https://iana.org/domains/example"], ["e2", "Far link", "https://example.org/far"]]);
    expect(await page.evaluate("scrollY")).toBe(0);
    expect(await api.click("e2")).toBe(true); // a ref below the fold works: the click scrolls it in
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
  it("flags a control by every label it carries, shows the visible text as its name, and gives iframes no ref", async (ctx) => {
    if (!browser) return ctx.skip();
    await page.goto(
      url(`<body>
        <button aria-label="Search">Buy now</button>
        <a href="https://example.test/account/delete_me" aria-label="Home">Home</a>
        <button title="Pay"><img alt="" width="20" height="20"></button>
        <button><img alt="Checkout" width="20" height="20"></button>
        <input type="submit" value="Send" aria-label="Go">
        <button aria-label="Close"><span style="display:none">Subscribe</span>X</button>
        <a href="https://example.test/about" aria-label="About us">About</a>
        <iframe src="about:blank" tabindex="0" width="100" height="40" onclick="1"></iframe>
        <object data="about:blank" onclick="1" width="100" height="40"></object>
      </body>`),
    );
    const snap = await api.snapshot();
    expect(snap.els.some((e) => ["iframe", "frame", "object", "embed"].includes(e.tag))).toBe(false);
    const by = (name: string) => snap.els.find((e) => e.name === name)!;
    expect(by("Buy now")).toBeTruthy(); // the visible text wins over aria-label "Search"
    expect(riskFlags(by("Buy now"))).toContain("risky-name");
    expect(riskFlags(by("Home"))).toContain("risky-name"); // from the path word "delete"
    expect(riskFlags(snap.els.find((e) => e.tag === "button" && e.name === "Pay")!)).toContain("risky-name"); // title
    expect(riskFlags(snap.els.find((e) => e.name === "Checkout")!)).toContain("risky-name"); // child image alt
    expect(riskFlags(by("Send"))).toContain("risky-name"); // value
    expect(riskFlags(by("X"))).toContain("risky-name"); // hidden text in the content
    expect(riskFlags(by("About"))).toEqual([]);
    const live = await api.inspect(by("Buy now").ref);
    expect(live?.name).toBe("Buy now"); // the action-time recheck computes the same name
  });

  it("hover race: a page that reacts to the mouse arriving cannot get a click it was not shown", async (ctx) => {
    if (!browser) return ctx.skip();
    const page2 = (extra: string) => url(`<body style="margin:0"><script>window.hits = [];</script><button id="a" style="margin:20px;width:200px;height:60px" onclick="hits.push('a:' + this.textContent)">Safe</button>${extra}</body>`);
    // 1. An overlay appears the moment the pointer arrives.
    await page.goto(page2(`<script>a.onmouseover = () => { const d = document.createElement("div"); d.style = "position:fixed;inset:0"; d.onclick = () => hits.push("overlay"); document.body.append(d); };</script>`));
    await api.snapshot();
    expect(await api.click("e1")).toBe(false);
    expect(await hits()).toEqual([]);
    // 2. The element changes into something else on mouseover: the recheck refuses it.
    await page.goto(page2(`<script>a.onmouseover = () => { a.textContent = "Buy now"; };</script>`));
    await api.snapshot();
    expect(await api.click("e1", (el) => el.name === "Safe")).toBe(false);
    expect(await hits()).toEqual([]);
    // 3. Control: a page that does nothing on mouseover is clicked.
    await page.goto(page2(""));
    await api.snapshot();
    expect(await api.click("e1", (el) => el.name === "Safe")).toBe(true);
    expect(await hits()).toEqual(["a:Safe"]);
  });
  it("delayed swap: an element swapped under the cursor by a timer (50 ms) or an animation frame after mouseover is refused", async (ctx) => {
    if (!browser) return ctx.skip();
    const swapped = (code: string) =>
      url(`<body style="margin:0"><script>window.hits = [];</script><button id="a" style="margin:20px;width:200px;height:60px" onclick="hits.push('a')">Safe</button><script>${code}</script></body>`);
    const overlay = `const d = document.createElement("div"); d.style = "position:fixed;inset:0"; d.onclick = () => hits.push("overlay"); document.body.append(d);`;
    for (const [label, code] of [
      ["setTimeout 50 ms", `a.onmouseover = () => setTimeout(() => { ${overlay} }, 50);`],
      ["requestAnimationFrame", `a.onmouseover = () => requestAnimationFrame(() => { ${overlay} });`],
      ["rename by timer", `a.onmouseover = () => setTimeout(() => { a.textContent = "Buy now"; }, 50);`],
    ] as const) {
      await page.goto(swapped(code));
      await api.snapshot();
      expect(await api.click("e1", (el) => el.name === "Safe"), label).toBe(false); // the caller turns false into "The page changed; take a fresh snapshot"
      expect(await hits(), label).toEqual([]);
    }
  });
});
