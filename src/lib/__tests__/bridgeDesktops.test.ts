import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { spawnSync } from "node:child_process";
import { createServer as createHttp, request, type Server } from "node:http";
import { connect } from "node:net";
import { createBridgeServer, type BridgeConfig } from "../../../scripts/bridge";
import { CHANGED_MSG, createDesktops, desktopId, DRIVING_MSG, NEEDS_APPROVAL_MSG, networkArgs, parseOp, runArgs, type DesktopConn, type DesktopPage, type DockerExec } from "@/lib/bridge/desktops";
import { isPublicAddress } from "@/lib/bridge/egress";
import { isSecretField, riskFlags, SECRET_REFUSAL, type RawElement } from "@/lib/bridge/desktopSnapshot";
import { TicketStore, parseViewUrl } from "@/lib/bridge/desktopView";

const ORIGIN = "https://dev-chat-beta.vercel.app";
const TOKEN = "k".repeat(43);

// ─── fakes ─────────────────────────────────────────────────────────────────

function fakeDocker(opts: { webPort?: number; imageMissing?: boolean } = {}) {
  const calls: { args: string[]; env?: Record<string, string> }[] = [];
  const docker: DockerExec = async (args, o) => {
    calls.push({ args, env: o?.env });
    if (args[0] === "image" && opts.imageMissing) throw new Error("No such image");
    if (args[0] === "port") return args[2] === "6080/tcp" ? `127.0.0.1:${opts.webPort ?? 6080}\n` : "127.0.0.1:9223\n";
    return "";
  };
  return {
    docker,
    calls,
    runs: () => calls.filter((c) => c.args[0] === "run"),
    removed: () => calls.filter((c) => c.args[0] === "rm").map((c) => c.args[2]),
    networks: (verb: string) => calls.filter((c) => c.args[0] === "network" && c.args[1] === verb),
  };
}

const rawEl = (over: Partial<RawElement> = {}): RawElement => ({ ref: "e1", tag: "button", role: "button", name: "Go", inForm: false, formHasPassword: false, ...over });

function fakePage(facts: Record<string, Partial<RawElement>> = {}, opts: { hitOk?: boolean; url?: string } = {}) {
  const log: string[] = [];
  const els: Record<string, RawElement> = {
    e1: rawEl({ ref: "e1", tag: "input", role: "textbox", name: "Search" }),
    e2: rawEl({ ref: "e2", tag: "a", role: "link", name: "Docs" }),
    e3: rawEl({ ref: "e3", name: "Buy now" }),
  };
  for (const [k, v] of Object.entries(facts)) els[k] = { ...(els[k] ?? rawEl({ ref: k })), ...v };
  const page: DesktopPage = {
    url: () => opts.url ?? "https://example.com/path?q=1",
    title: async () => "Example",
    goto: async (u) => void log.push(`goto ${u}`),
    evaluate: async () => "page text",
    snapshot: async () => ({ url: "https://example.com/", title: "Example", els: Object.values(els) }),
    inspect: async (ref) => els[ref] ?? null,
    click: async (ref, verify) => (log.push(`click ${ref}`), opts.hitOk !== false && (!verify || verify(els[ref]))),
    focus: async (ref) => (log.push(`focus ${ref}`), true),
    screenshot: async () => Buffer.from("jpg"),
    mouse: { click: async (x, y) => void log.push(`click ${x},${y}`), move: async () => {}, down: async () => {}, up: async () => {} },
    keyboard: { press: async (k) => void log.push(`press ${k}`), type: async (t) => void log.push(`type ${t}`) },
    waitForTimeout: async () => {},
  };
  return { page, log };
}
const connectTo = (page: DesktopPage) => async (): Promise<DesktopConn> => ({ page, close: async () => {} });

// ─── docker run, jobs, lifecycle ───────────────────────────────────────────

describe("desktop docker run", () => {
  it("uses the exact limits from the spec and passes the password by name", () => {
    const a = runArgs("0123456789abcdef");
    expect(a.join(" ")).toBe(
      "run -d --rm --name orrery-desktop-0123456789abcdef --network orrery-desktop-0123456789abcdef --label orrery.desktop=1 --label orrery.desktop.id=0123456789abcdef --cpus 1 --memory 2g --pids-limit 512 --shm-size 1g --read-only --tmpfs /tmp:size=256m --tmpfs /home/agent:size=1g --cap-drop ALL --security-opt no-new-privileges --user 1000 -e VNC_PASSWORD -e GATE_TOKEN -p 127.0.0.1::6080 -p 127.0.0.1::9223 orrery-desktop:1",
    );
  });

  it("gives each desktop its own network, with no container-to-container traffic", () => {
    expect(networkArgs("0123456789abcdef").join(" ")).toBe("network create --driver bridge --opt com.docker.network.bridge.enable_icc=false --label orrery.desktop=1 orrery-desktop-0123456789abcdef");
    expect(runArgs("0123456789abcdef").join(" ")).not.toMatch(/--network (host|bridge)/);
    expect(runArgs("0123456789abcdef")).toEqual(expect.arrayContaining(["-p", "127.0.0.1::6080", "-p", "127.0.0.1::9223"]));
  });

  it("derives the id from runId and role", () => {
    expect(desktopId("r1", "buyer")).toMatch(/^[0-9a-f]{16}$/);
    expect(desktopId("r1", "buyer")).toBe(desktopId("r1", "buyer"));
    expect(desktopId("r1", "buyer")).not.toBe(desktopId("r1", "other"));
  });
});

describe("desktop jobs", () => {
  it("accepts only the closed list with valid input", () => {
    expect(parseOp("click", { ref: "e3", name: "Docs" }).op).toBe("click");
    expect(parseOp("click", { ref: "e3", name: "Docs", approved: true }).input.approved).toBe(true);
    expect(() => parseOp("click", { ref: "e3" })).toThrow(/Bad input/);
    expect(() => parseOp("click", { ref: "e3", name: "x".repeat(201) })).toThrow(/Bad input/);
    expect(parseOp("press", { key: "Tab", approved: true }).op).toBe("press");
    expect(parseOp("click_xy", { x: 1, y: 2, approved: false }).op).toBe("click_xy");
    for (const text of ["a\nb", "a\rb", "a\tb", "a\u0000b", "a\u001bb", "a\u007fb"]) expect(() => parseOp("type", { ref: "e1", name: "Search", text }), JSON.stringify(text)).toThrow(/Text cannot contain line breaks or control characters; use submit/);
    expect(parseOp("type", { ref: "e1", name: "Search", text: "plain ünïcode text", submit: true }).op).toBe("type");
    expect(() => parseOp("eval", { code: "1" })).toThrow(/Unknown desktop operation/);
    expect(() => parseOp("press", { key: "Enter" })).toThrow(/Bad input/);
    expect(() => parseOp("wait", { ms: 10_001 })).toThrow(/Bad input/);
    expect(() => parseOp("navigate", { url: "file:///etc/passwd" })).toThrow(/Bad input/);
    expect(() => parseOp("navigate", { url: "javascript:alert(1)" })).toThrow(/Bad input/);
    expect(() => parseOp("click", { ref: "e1; x", name: "a" })).toThrow(/Bad input/);
    expect(() => parseOp("click", { ref: "e1", name: "a", extra: 1 })).toThrow(/Bad input/);
    expect(() => parseOp("toString", {})).toThrow(/Unknown desktop operation/);
  });

  it("creates a desktop on the first job, with the password in the environment only", async () => {
    const d = fakeDocker();
    const { page } = fakePage();
    const desktops = createDesktops({ docker: d.docker, connect: connectTo(page) });
    const out = (await desktops.run("0123456789abcdef", "snapshot", {})) as { elements: { ref: string; flags: string[] }[] };
    expect(out).toMatchObject({ origin: "https://example.com" });
    expect(out.elements[2]).toMatchObject({ ref: "e3", name: "Buy now" });
    expect(out.elements[2].flags).toContain("risky");
    expect(out.elements[1].flags).toEqual([]);
    expect(d.runs()).toHaveLength(1);
    expect(d.runs()[0].args).toEqual(runArgs("0123456789abcdef"));
    expect(d.runs()[0].env?.VNC_PASSWORD).toMatch(/^[\w-]{8}$/);
    expect(d.runs()[0].args.join(" ")).not.toContain(d.runs()[0].env!.VNC_PASSWORD);
    expect(d.runs()[0].env?.GATE_TOKEN).toMatch(/^[0-9a-f]{32}$/);
    expect(d.runs()[0].args.join(" ")).not.toContain(d.runs()[0].env!.GATE_TOKEN);
    expect(desktops.gateToken("0123456789abcdef")).toBe(d.runs()[0].env!.GATE_TOKEN);
    await desktops.run("0123456789abcdef", "read_text", {});
    expect(d.runs()).toHaveLength(1); // reused
    expect(d.networks("create")[0].args).toEqual(networkArgs("0123456789abcdef"));
    expect(d.calls.findIndex((c) => c.args[0] === "network")).toBeLessThan(d.calls.findIndex((c) => c.args[0] === "run")); // the network exists before the run
    await desktops.destroy("0123456789abcdef");
    expect(d.networks("rm")[0].args[2]).toBe("orrery-desktop-0123456789abcdef");
  });

  it("says how to build the image when it is missing", async () => {
    const d = fakeDocker({ imageMissing: true });
    const desktops = createDesktops({ docker: d.docker, connect: connectTo(fakePage().page) });
    await expect(desktops.run("0123456789abcdef", "snapshot", {})).rejects.toThrow(/--desktops on/);
    expect(d.runs()).toHaveLength(0);
  });

  it("allows at most maxDesktops", async () => {
    const d = fakeDocker();
    const desktops = createDesktops({ docker: d.docker, connect: connectTo(fakePage().page), maxDesktops: () => 2 });
    await desktops.run("aaaaaaaaaaaaaaaa", "wait", { ms: 0 });
    await desktops.run("bbbbbbbbbbbbbbbb", "wait", { ms: 0 });
    await expect(desktops.run("cccccccccccccccc", "wait", { ms: 0 })).rejects.toThrow(/Too many desktops/);
    await desktops.cleanup();
  });

  it("destroys desktops that are not active", async () => {
    const d = fakeDocker();
    const desktops = createDesktops({ docker: d.docker, connect: connectTo(fakePage().page) });
    await desktops.run("aaaaaaaaaaaaaaaa", "wait", { ms: 0 });
    await desktops.run("bbbbbbbbbbbbbbbb", "wait", { ms: 0 });
    await desktops.destroyExcept(["bbbbbbbbbbbbbbbb"]);
    expect(desktops.has("aaaaaaaaaaaaaaaa")).toBe(false);
    expect(desktops.has("bbbbbbbbbbbbbbbb")).toBe(true);
    expect(d.removed()).toContain("orrery-desktop-aaaaaaaaaaaaaaaa");
    await desktops.cleanup();
  });

  it("stops an idle desktop and says the page state was lost on next use", async () => {
    const d = fakeDocker();
    const desktops = createDesktops({ docker: d.docker, connect: connectTo(fakePage().page), idleMs: 30 });
    await desktops.run("aaaaaaaaaaaaaaaa", "wait", { ms: 0 });
    await new Promise((r) => setTimeout(r, 120));
    expect(desktops.has("aaaaaaaaaaaaaaaa")).toBe(false);
    expect(d.removed()).toContain("orrery-desktop-aaaaaaaaaaaaaaaa");
    const out = (await desktops.run("aaaaaaaaaaaaaaaa", "wait", { ms: 0 })) as { note?: string };
    expect(out.note).toMatch(/page state was lost/);
    await desktops.cleanup();
  });

  it("refuses jobs while the user is driving, and again after hand back", async () => {
    const d = fakeDocker();
    const desktops = createDesktops({ docker: d.docker, connect: connectTo(fakePage().page) });
    await desktops.run("aaaaaaaaaaaaaaaa", "wait", { ms: 0 });
    expect(desktops.takeover("aaaaaaaaaaaaaaaa")).toBe(true);
    expect(desktops.state()).toEqual([{ id: "aaaaaaaaaaaaaaaa", driving: true, handedBack: false }]);
    await expect(desktops.run("aaaaaaaaaaaaaaaa", "snapshot", {})).rejects.toThrow(DRIVING_MSG);
    desktops.handback("aaaaaaaaaaaaaaaa");
    await expect(desktops.run("aaaaaaaaaaaaaaaa", "snapshot", {})).resolves.toBeTruthy();
    await desktops.cleanup();
  });

  it("driving lapses 60 s after the last take-over ping", async () => {
    let t = 1_000_000;
    const desktops = createDesktops({ docker: fakeDocker().docker, connect: connectTo(fakePage().page), now: () => t });
    await desktops.run("aaaaaaaaaaaaaaaa", "wait", { ms: 0 });
    desktops.takeover("aaaaaaaaaaaaaaaa");
    t += 59_000;
    expect(desktops.state()[0].driving).toBe(true);
    t += 2_000;
    expect(desktops.state()[0].driving).toBe(false);
    await desktops.cleanup();
  });

  const ID = "aaaaaaaaaaaaaaaa";
  /** Runs a click or type the way the server does: carrying the id of a fresh snapshot. */
  const act = async (d: ReturnType<typeof createDesktops>, op: string, input: Record<string, unknown>) =>
    d.run(ID, op, { ...input, snapshot: ((await d.run(ID, "snapshot", {})) as { snapshot: string }).snapshot });
  async function withPage(f: ReturnType<typeof fakePage>) {
    return createDesktops({ docker: fakeDocker().docker, connect: connectTo(f.page) });
  }

  it("refuses to type into a password field, before focusing or typing, even when approved", async () => {
    const f = fakePage({ e1: { type: "password", name: "Password" } });
    const desktops = await withPage(f);
    await expect(act(desktops, "type", { ref: "e1", name: "Password", text: "hunter2" })).rejects.toThrow(NEEDS_APPROVAL_MSG);
    await expect(act(desktops, "type", { ref: "e1", name: "Password", text: "hunter2", approved: true })).rejects.toThrow(SECRET_REFUSAL);
    expect(f.log.some((l) => l.startsWith("type") || l.startsWith("focus"))).toBe(false);
    await desktops.cleanup();
  });

  it("types into a normal field and presses Enter only for submit", async () => {
    const f = fakePage();
    const desktops = await withPage(f);
    await act(desktops, "type", { ref: "e1", name: "Search", text: "hi", submit: true, approved: true });
    expect(f.log).toEqual(["focus e1", "type hi", "press Enter"]);
    await desktops.cleanup();
  });

  it("refuses a click or type when the element's name is not the one the agent saw, or the ref is gone", async () => {
    const f = fakePage();
    const desktops = await withPage(f);
    await expect(act(desktops, "click", { ref: "e2", name: "Pricing" })).rejects.toThrow(`${CHANGED_MSG}`);
    await expect(act(desktops, "type", { ref: "e1", name: "Other", text: "x" })).rejects.toThrow(CHANGED_MSG);
    await expect(act(desktops, "click", { ref: "e99", name: "Docs" })).rejects.toThrow(CHANGED_MSG);
    expect(f.log).toEqual([]);
    await act(desktops, "click", { ref: "e2", name: "Docs" });
    expect(f.log).toEqual(["click e2"]);
    await desktops.cleanup();
  });

  it("recomputes the risk at action time: a flagged element needs approved:true", async () => {
    const f = fakePage({ e4: { name: "Next", inForm: true }, e5: { name: "Email", tag: "input", role: "textbox", inForm: true, formHasPassword: true }, e6: { name: "Go", tag: "input", type: "submit" } });
    const desktops = await withPage(f);
    for (const [ref, name] of [["e3", "Buy now"], ["e4", "Next"], ["e6", "Go"]]) {
      await expect(act(desktops, "click", { ref, name })).rejects.toThrow(NEEDS_APPROVAL_MSG);
      await expect(act(desktops, "click", { ref, name, approved: false })).rejects.toThrow(NEEDS_APPROVAL_MSG);
    }
    await expect(act(desktops, "type", { ref: "e5", name: "Email", text: "a@b.c" })).rejects.toThrow(NEEDS_APPROVAL_MSG);
    expect(f.log).toEqual([]);
    await act(desktops, "click", { ref: "e3", name: "Buy now", approved: true });
    await act(desktops, "type", { ref: "e5", name: "Email", text: "a@b.c", approved: true });
    expect(f.log).toEqual(["click e3", "focus e5", "type a@b.c"]);
    await desktops.cleanup();
  });

  it("binds a click or type to the newest snapshot: a missing, unknown or older id is refused", async () => {
    const f = fakePage();
    const desktops = await withPage(f);
    const take = async () => ((await desktops.run(ID, "snapshot", {})) as { snapshot: string }).snapshot;
    const first = await take();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    await expect(desktops.run(ID, "click", { ref: "e2", name: "Docs" })).rejects.toThrow(CHANGED_MSG);
    await expect(desktops.run(ID, "type", { ref: "e1", name: "Search", text: "x" })).rejects.toThrow(CHANGED_MSG);
    await expect(desktops.run(ID, "click", { ref: "e2", name: "Docs", snapshot: "0".repeat(32) })).rejects.toThrow(CHANGED_MSG);
    const second = await take();
    expect(second).not.toBe(first);
    await expect(desktops.run(ID, "click", { ref: "e2", name: "Docs", snapshot: first })).rejects.toThrow(CHANGED_MSG);
    expect(f.log).toEqual([]);
    await desktops.run(ID, "click", { ref: "e2", name: "Docs", snapshot: second });
    expect(f.log).toEqual(["click e2"]);
    await desktops.cleanup();
    // A desktop made anew has no snapshot at all.
    const g = await withPage(fakePage());
    await expect(g.run(ID, "click", { ref: "e2", name: "Docs", snapshot: second })).rejects.toThrow(CHANGED_MSG);
    await g.cleanup();
  });

  it("enforces approval itself for sending a form and for a click by coordinates", async () => {
    const f = fakePage();
    const desktops = await withPage(f);
    await expect(act(desktops, "type", { ref: "e1", name: "Search", text: "x", submit: true })).rejects.toThrow(NEEDS_APPROVAL_MSG);
    await expect(act(desktops, "type", { ref: "e1", name: "Search", text: "x", submit: true, approved: false })).rejects.toThrow(NEEDS_APPROVAL_MSG);
    await expect(desktops.run(ID, "click_xy", { x: 5, y: 6 })).rejects.toThrow(NEEDS_APPROVAL_MSG);
    await expect(desktops.run(ID, "click_xy", { x: 5, y: 6, approved: false })).rejects.toThrow(NEEDS_APPROVAL_MSG);
    expect(f.log).toEqual([]); // nothing was focused, typed or clicked
    await act(desktops, "type", { ref: "e1", name: "Search", text: "x" }); // plain typing still needs no approval
    await desktops.run(ID, "click_xy", { x: 5, y: 6, approved: true });
    expect(f.log).toEqual(["focus e1", "type x", "click 5,6"]);
    await desktops.cleanup();
  });

  it("gives the click a recheck of name and risk, run after the mouse has moved", async () => {
    const f = fakePage();
    const verdicts: boolean[] = [];
    f.page.click = async (_ref, verify) => {
      verdicts.push(verify!(rawEl({ ref: "e2", tag: "a", role: "link", name: "Buy now" })), verify!(rawEl({ ref: "e2", tag: "a", role: "link", name: "Docs" })));
      return verdicts[verdicts.length - 1];
    };
    const desktops = await withPage(f);
    await act(desktops, "click", { ref: "e2", name: "Docs" });
    expect(verdicts).toEqual([false, true]); // renamed: no; the same safe element: yes
    await desktops.cleanup();
  });

  it("reports an explicit hand back apart from driving that lapsed", async () => {
    let t = 1_000_000;
    const desktops = createDesktops({ docker: fakeDocker().docker, connect: connectTo(fakePage().page), now: () => t });
    await desktops.run(ID, "wait", { ms: 0 });
    desktops.takeover(ID);
    expect(desktops.state()[0]).toMatchObject({ driving: true, handedBack: false });
    t += 61_000;
    expect(desktops.state()[0]).toMatchObject({ driving: false, handedBack: false }); // no ping for 60 s
    desktops.takeover(ID);
    desktops.handback(ID);
    expect(desktops.state()[0]).toMatchObject({ driving: false, handedBack: true });
    desktops.takeover(ID);
    expect(desktops.state()[0]).toMatchObject({ driving: true, handedBack: false });
    await desktops.cleanup();
  });

  it("does not click when the browser's hit test says something else is on top", async () => {
    const f = fakePage({}, { hitOk: false });
    const desktops = await withPage(f);
    await expect(act(desktops, "click", { ref: "e2", name: "Docs" })).rejects.toThrow(CHANGED_MSG);
    expect(f.log).not.toContain("click 1,1");
    await desktops.cleanup();
  });

  it("puts the page's live origin on every result ('' for an opaque origin)", async () => {
    const f = fakePage();
    const desktops = await withPage(f);
    const ops: [string, Record<string, unknown>][] = [["snapshot", {}], ["read_text", {}], ["screenshot", {}], ["scroll", { direction: "down" }], ["wait", { ms: 0 }], ["list_downloads", {}], ["navigate", { url: "https://example.com/" }], ["click", { ref: "e2", name: "Docs" }], ["type", { ref: "e1", name: "Search", text: "x" }], ["press", { key: "Tab" }], ["click_xy", { x: 1, y: 2, approved: true }]];
    for (const [op, input] of ops) expect(await (op === "click" || op === "type" ? act(desktops, op, input) : desktops.run(ID, op, input)), op).toMatchObject({ origin: "https://example.com" });
    await desktops.cleanup();
    for (const url of ["about:blank", "data:text/html,hi", "not a url"]) {
      const g = await withPage(fakePage({}, { url }));
      expect(await g.run(ID, "wait", { ms: 0 }), url).toMatchObject({ origin: "" });
      await g.cleanup();
    }
  });
});

// ─── snapshot risk flags (pure) ────────────────────────────────────────────

describe("desktop snapshot risk flags", () => {
  it("flags submit buttons, forms, risky names and password forms", () => {
    expect(riskFlags(rawEl({ tag: "input", type: "submit", name: "Go" }))).toEqual(expect.arrayContaining(["risky", "submit"]));
    expect(riskFlags(rawEl({ tag: "div", role: "clickable", name: "Buy now" }))).toEqual(expect.arrayContaining(["risky", "risky-name"]));
    expect(riskFlags(rawEl({ name: "Next", inForm: true }))).toEqual(expect.arrayContaining(["risky", "in-form"]));
    expect(riskFlags(rawEl({ tag: "input", role: "textbox", name: "Email", inForm: true, formHasPassword: true }))).toEqual(expect.arrayContaining(["risky", "password-form"]));
    expect(riskFlags(rawEl({ name: "Sign in" }))).toContain("risky");
    expect(riskFlags(rawEl({ name: "Log in" }))).toContain("risky");
  });
  it("tests every label, not only the computed name", () => {
    for (const texts of [["Search", "Buy now"], ["Pay"], ["order again"], ["delete account"], ["sign in"]]) {
      expect(riskFlags(rawEl({ name: "Search", texts })), JSON.stringify(texts)).toEqual(expect.arrayContaining(["risky", "risky-name"]));
    }
    expect(riskFlags(rawEl({ tag: "a", role: "link", name: "Home", texts: ["Home", "account delete me"] }))).toContain("risky-name"); // from the link's path
    expect(riskFlags(rawEl({ tag: "a", role: "link", name: "Home", texts: ["Home", "about us"] }))).toEqual([]);
  });
  it("leaves plain links and search boxes alone", () => {
    expect(riskFlags(rawEl({ tag: "a", role: "link", name: "Pricing" }))).toEqual([]);
    expect(riskFlags(rawEl({ tag: "input", role: "textbox", name: "Search posts", inForm: true }))).toEqual([]);
  });
  it("marks password, one-time-code and card fields as secret", () => {
    expect(isSecretField({ type: "password" })).toBe(true);
    expect(isSecretField({ type: "text", autocomplete: "one-time-code" })).toBe(true);
    expect(isSecretField({ type: "text", autocomplete: "cc-number" })).toBe(true);
    expect(isSecretField({ type: "text", autocomplete: "section-x current-password" })).toBe(true);
    expect(isSecretField({ type: "text", autocomplete: "email" })).toBe(false);
    expect(riskFlags(rawEl({ tag: "input", type: "password", role: "textbox", name: "Password" }))).toContain("secret");
  });
});

// ─── egress ────────────────────────────────────────────────────────────────

const PUBLIC = ["8.8.8.8", "1.1.1.1", "93.184.216.34", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"];
const PRIVATE = ["127.0.0.1", "127.255.255.255", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "100.127.255.255", "0.0.0.0", "224.0.0.1", "::1", "::", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "64:ff9b::7f00:1", "not-an-ip", "1.2.3", "999.1.1.1"];

describe("egress proxy addresses", () => {
  it("allows public addresses and refuses loopback, private, link-local, CGNAT and ULA", () => {
    for (const ip of PUBLIC) expect(isPublicAddress(ip), ip).toBe(true);
    for (const ip of PRIVATE) expect(isPublicAddress(ip), ip).toBe(false);
  });

  const py = spawnSync("python3", ["-I", "-V"]);
  it.skipIf(py.status !== 0)("desktop/egress.py agrees with the TypeScript table", () => {
    const all = [...PUBLIC, ...PRIVATE.filter((x) => !/not-an-ip|1\.2\.3$|999/.test(x))];
    const r = spawnSync("python3", ["-I", "desktop/egress.py", "check"], { input: all.join("\n"), encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(r.stdout.trim().split("\n").map(Number)).toEqual(all.map((ip) => (isPublicAddress(ip) ? 1 : 0)));
  });
});

describe("desktop/egress.py idle timeout", () => {
  const py = spawnSync("python3", ["-I", "-V"]);
  const script = `
import asyncio, socket, sys, time
sys.path.insert(0, "desktop")
import egress
egress.IDLE_S = 0.3

async def main():
    # a silent tunnel is closed after IDLE_S
    a, b = socket.socketpair(); c, d = socket.socketpair()
    r, w0 = await asyncio.open_connection(sock=a)
    r1, w = await asyncio.open_connection(sock=c)
    t = time.monotonic()
    await asyncio.wait_for(egress.pump(r, w, [time.monotonic()]), 3)
    print("silent", round(time.monotonic() - t, 1) < 2)
    # traffic in the other direction keeps it open (a download with a quiet upload side)
    a, b = socket.socketpair(); c, d = socket.socketpair()
    r, w0 = await asyncio.open_connection(sock=a)
    r1, w = await asyncio.open_connection(sock=c)
    last = [time.monotonic()]
    task = asyncio.create_task(egress.pump(r, w, last))
    for _ in range(5):
        await asyncio.sleep(0.2)
        last[0] = time.monotonic()
    print("kept", not task.done())
    b.close()
    await asyncio.wait_for(task, 3)

asyncio.run(main())`;
  it.skipIf(py.status !== 0)("closes a silent tunnel but not one that is busy in the other direction", () => {
    const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.stdout.trim().split("\n")).toEqual(["silent True", "kept True"]);
  });
});

describe("desktop/gate.py", () => {
  const py = spawnSync("python3", ["-I", "-V"]);
  const script = `
import asyncio, sys
sys.path.insert(0, "desktop")
import gate

async def ask(port, head):
    r, w = await asyncio.open_connection("127.0.0.1", port)
    w.write(head)
    await w.drain()
    data = await asyncio.wait_for(r.read(4096), 5)
    w.close()
    return data.split(b"\\r\\n")[0].decode()

seen = []

async def main():
    async def upstream(r, w):
        got = await r.readuntil(b"\\r\\n\\r\\n")
        seen.append(got)
        w.write(b"HTTP/1.1 200 OK\\r\\nContent-Length: 0\\r\\n\\r\\n"); await w.drain(); w.close()
    up = await asyncio.start_server(upstream, "127.0.0.1", 0)
    g = await asyncio.start_server(gate.make_handler(b"secret", up.sockets[0].getsockname()[1]), "127.0.0.1", 0)
    port = g.sockets[0].getsockname()[1]
    print(await ask(port, b"GET / HTTP/1.1\\r\\nHost: x\\r\\n\\r\\n"))
    print(await ask(port, b"GET / HTTP/1.1\\r\\nHost: x\\r\\nX-Orrery-Token: wrong\\r\\n\\r\\n"))
    print(await ask(port, b"GET / HTTP/1.1\\r\\nHost: x\\r\\nx-orrery-token: secret\\r\\nX-Other: kept\\r\\n\\r\\n"))
    print(seen[0].decode().lower().count("x-orrery-token"), b"X-Other: kept" in seen[0], seen[0].startswith(b"GET / HTTP/1.1\\r\\n"))

asyncio.run(main())`;
  it.skipIf(py.status !== 0)("forwards only requests that carry the token", () => {
    const r = spawnSync("python3", ["-I", "-c", script], { encoding: "utf8" });
    expect(r.stderr).toBe("");
    expect(r.stdout.trim().split("\n")).toEqual(["HTTP/1.1 403 Forbidden", "HTTP/1.1 403 Forbidden", "HTTP/1.1 200 OK", "0 True True"]); // the token header is not forwarded upstream
  });
});

// ─── tickets ───────────────────────────────────────────────────────────────

describe("view tickets", () => {
  it("are single-use on consume, reusable on peek, bound to a desktop, and expire after 60 s", () => {
    let t = 0;
    const s = new TicketStore(() => t);
    const a = s.issue("aaaaaaaaaaaaaaaa");
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(s.peek("aaaaaaaaaaaaaaaa", a)).toBe(true);
    expect(s.peek("aaaaaaaaaaaaaaaa", a)).toBe(true);
    expect(s.peek("bbbbbbbbbbbbbbbb", a)).toBe(false);
    expect(s.consume("aaaaaaaaaaaaaaaa", a)).toBe(true);
    expect(s.consume("aaaaaaaaaaaaaaaa", a)).toBe(false);
    const b = s.issue("aaaaaaaaaaaaaaaa");
    t = 60_001;
    expect(s.consume("aaaaaaaaaaaaaaaa", b)).toBe(false);
  });
  it("parseViewUrl reads the ticket path and refuses traversal", () => {
    const id = "0123456789abcdef";
    const tk = "f".repeat(32);
    expect(parseViewUrl(`/desktops/${id}/v/${tk}/vnc.html?x=1`)).toEqual({ id, ticket: tk, rest: "vnc.html", search: "?x=1" });
    expect(parseViewUrl(`/desktops/${id}/v/${tk}/`)?.rest).toBe("vnc.html");
    expect(parseViewUrl(`/desktops/${id}/v/${tk}/websockify`)?.rest).toBe("websockify");
    expect(parseViewUrl(`/desktops/${id}/v/${tk}/../x`)).toBeNull();
    expect(parseViewUrl(`/desktops/${id}/view`)).toBeNull();
  });
});

// ─── the bridge server: view proxy, take-over, health ──────────────────────

describe("bridge desktop routes", () => {
  let upstream: Server;
  let bridge: Server;
  let port = 0;
  let id = "";
  let cfg: BridgeConfig;
  let drivingCalls = 0;
  let manager: ReturnType<typeof createDesktops>;
  let seenTokens: (string | string[] | undefined)[] = [];
  const socks = new Set<{ destroy(): void }>();

  beforeEach(async () => {
    seenTokens = [];
    upstream = createHttp((req, res) => {
      seenTokens.push(req.headers["x-orrery-token"]);
      res.writeHead(200, { "Content-Type": "text/html", "X-Frame-Options": "DENY", "Set-Cookie": "sid=1", "X-Upstream": "yes", Server: "websockify" });
      res.end(`noVNC ${req.url}`);
    });
    upstream.on("upgrade", (req, socket) => {
      seenTokens.push(req.headers["x-orrery-token"]);
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      socket.on("data", (d) => socket.write(d));
      socket.on("error", () => {});
    });
    upstream.on("connection", (c) => socks.add(c));
    await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
    const webPort = (upstream.address() as { port: number }).port;
    const d = fakeDocker({ webPort });
    const desktops = (manager = createDesktops({ docker: d.docker, connect: connectTo(fakePage().page) }));
    drivingCalls = 0;
    cfg = { token: TOKEN, origins: [ORIGIN], folders: [], maxMode: "plan", confirmShell: true, allowChatWideEdits: false, desktops: true };
    bridge = createBridgeServer(() => cfg, { desktops, log: () => {}, findBins: async () => new Set(), docker: d.docker, onDriving: () => void drivingCalls++ });
    bridge.on("connection", (c) => socks.add(c));
    await new Promise<void>((r) => bridge.listen(0, "127.0.0.1", r));
    port = (bridge.address() as { port: number }).port;
    id = desktopId("run1", "buyer");
    await desktops.run(id, "wait", { ms: 0 });
  });
  afterEach(async () => {
    for (const c of socks) c.destroy(); // upgraded sockets are no longer tracked by the http servers
    socks.clear();
    await new Promise((r) => bridge.close(r));
    await new Promise((r) => upstream.close(r));
  });

  type Res = { status: number; headers: Record<string, string | string[] | undefined>; text: string };
  const call = (method: string, path: string, headers: Record<string, string> = { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" }, body = method === "POST" ? "{}" : undefined) =>
    new Promise<Res>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, method, path, headers }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode!, headers: res.headers, text }));
      });
      req.on("error", reject);
      req.end(body);
    });
  const view = async () => JSON.parse((await call("POST", `/desktops/${id}/view`)).text) as { ticket: string; path: string; websocketPath: string; password: string };

  /** Sends an upgrade request and returns what comes back first (plus an echo of "ping" when it was accepted). */
  const upgrade = (ticket: string, headers: Record<string, string>) =>
    new Promise<string>((resolve) => {
      const s = connect(port, "127.0.0.1");
      let got = "";
      s.on("error", () => resolve(got));
      s.on("data", (d) => {
        got += d;
        if (got.includes("101") && !got.includes("ping")) s.write("ping");
        if (got.includes("ping") || /HTTP\/1.1 (403|404)/.test(got)) s.destroy();
      });
      s.on("close", () => resolve(got));
      const h = { Host: `127.0.0.1:${port}`, Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version": "13", ...headers };
      s.write(`GET /desktops/${id}/v/${ticket}/websockify HTTP/1.1\r\n${Object.entries(h).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n`);
    });

  it("health says ready, or off when the config has desktops off", async () => {
    const h = async () => JSON.parse((await call("GET", "/health", { Origin: ORIGIN, Authorization: `Bearer ${TOKEN}` })).text).desktops;
    expect(await h()).toBe("ready");
    cfg = { ...cfg, desktops: false };
    expect(await h()).toBe("off");
  });

  it("serves the view over the ticket, with frame-ancestors and without the upstream frame header", async () => {
    const v = await view();
    expect(v.password).toMatch(/^[\w-]{8}$/);
    expect(v.websocketPath).toBe(`desktops/${id}/v/${v.ticket}/websockify`);
    const r = await call("GET", v.path, { Host: `127.0.0.1:${port}` });
    expect(r.status).toBe(200);
    expect(r.text).toBe("noVNC /vnc.html");
    expect(r.headers["content-security-policy"]).toBe(`frame-ancestors ${ORIGIN}`);
    expect(r.headers["x-frame-options"]).toBeUndefined();
    expect(r.headers["content-type"]).toBe("text/html");
    for (const h of ["set-cookie", "x-upstream", "server"]) expect(r.headers[h], h).toBeUndefined();
    expect(seenTokens).toEqual([manager.gateToken(id)]); // the gate token goes to the desktop, never to the page
  });

  it("refuses the view without a ticket or with a wrong one, and without the bearer for /view", async () => {
    expect((await call("GET", `/desktops/${id}/v/${"0".repeat(32)}/vnc.html`, { Host: `127.0.0.1:${port}` })).status).toBe(403);
    expect((await call("POST", `/desktops/${id}/view`, { Origin: ORIGIN, "Content-Type": "application/json" })).status).toBe(401);
    expect((await call("POST", `/desktops/${"1".repeat(16)}/view`)).status).toBe(404);
  });

  it("upgrades once: the ticket is consumed, a bad Origin is refused", async () => {
    const bad = await view();
    expect(await upgrade(bad.ticket, { Origin: "https://evil.example" })).toMatch(/403/);
    const none = await view();
    expect(await upgrade(none.ticket, {})).toMatch(/403/);
    // A refused Origin does not use the ticket up... but a valid upgrade does.
    const t = await view();
    const ok = await upgrade(t.ticket, { Origin: ORIGIN });
    expect(ok).toContain("101");
    expect(ok).toContain("ping");
    expect(seenTokens).toEqual([manager.gateToken(id)]);
    expect(await upgrade(t.ticket, { Origin: ORIGIN })).toMatch(/403/);
    // The iframe's own origin (the bridge) is accepted too, since it opens the socket.
    const t2 = await view();
    expect(await upgrade(t2.ticket, { Origin: `http://127.0.0.1:${port}` })).toContain("101");
  });

  it("refuses an upgrade with a bad Host", async () => {
    const t = await view();
    expect(await upgrade(t.ticket, { Origin: ORIGIN, Host: "evil.example" })).toMatch(/403/);
  });

  it("take-over sets driving and hand back clears it", async () => {
    const r = await call("POST", `/desktops/${id}/takeover`);
    expect(JSON.parse(r.text)).toEqual({ ok: true, driving: true });
    const back = await call("POST", `/desktops/${id}/handback`);
    expect(JSON.parse(back.text)).toEqual({ ok: true, driving: false });
    expect(drivingCalls).toBe(2); // each change wakes the poller
    await call("POST", `/desktops/${id}/handback`);
    await call("POST", `/desktops/${id}/takeover`);
    await call("POST", `/desktops/${id}/takeover`); // the page's keep-alive ping is not a change
    expect(drivingCalls).toBe(3);
  });

  it("answers 403 on the desktop routes when desktops are off", async () => {
    cfg = { ...cfg, desktops: false };
    expect((await call("POST", `/desktops/${id}/view`)).status).toBe(403);
  });
});
