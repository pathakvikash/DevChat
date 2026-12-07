import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { request, type Server } from "node:http";
import { mkdtempSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBridgeServer, ensureConfig, readConfig, updateConfig } from "../../../scripts/bridge";
import { createPoller, type PollHttp } from "@/lib/bridge/linkPoller";
import { desktopId } from "@/lib/bridge/desktops";

const ORIGIN = "https://dev-chat-beta.vercel.app";
const LINK_TOKEN = "L".repeat(43);

// ─── POST /link ────────────────────────────────────────────────────────────

describe("bridge POST /link", () => {
  let dir = "";
  let server: Server;
  let port = 0;
  let linked = 0;
  let token = "";

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "bridge-link-"));
    const { config } = ensureConfig(dir);
    token = config.token;
    linked = 0;
    server = createBridgeServer(() => readConfig(dir), { log: () => {}, findBins: async () => new Set(), updateConfig: (fn) => updateConfig(dir, fn), onLinked: () => void linked++ });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
  });
  afterEach(async () => {
    server.closeAllConnections?.();
    await new Promise((r) => server.close(r));
  });

  const post = (body: unknown, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; text: string }>((resolve, reject) => {
      const payload = typeof body === "string" ? body : JSON.stringify(body);
      const req = request({ host: "127.0.0.1", port, method: "POST", path: "/link", headers: { Origin: ORIGIN, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...headers } }, (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode!, text }));
      });
      req.on("error", reject);
      req.end(payload);
    });

  it("saves the link with file mode 0600 when server equals the request Origin", async () => {
    const r = await post({ server: ORIGIN, token: LINK_TOKEN });
    expect(r.status).toBe(200);
    expect(linked).toBe(1);
    expect(readConfig(dir).link).toEqual({ server: ORIGIN, token: LINK_TOKEN });
    expect(statSync(join(dir, "config.json")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dir, "config.json"), "utf8")).toContain(LINK_TOKEN);
  });

  it("refuses a server that is not the request Origin", async () => {
    const r = await post({ server: "https://evil.example", token: LINK_TOKEN });
    expect(r.status).toBe(403);
    expect(readConfig(dir).link).toBeUndefined();
    expect(linked).toBe(0);
  });

  it("refuses a server that is not in the allowed origins (Origin itself is refused first)", async () => {
    const r = await post({ server: "https://evil.example", token: LINK_TOKEN }, { Origin: "https://evil.example" });
    expect(r.status).toBe(403);
    expect(readConfig(dir).link).toBeUndefined();
  });

  it("needs the pairing bearer", async () => {
    expect((await post({ server: ORIGIN, token: LINK_TOKEN }, { Authorization: "Bearer wrong" })).status).toBe(401);
    expect(readConfig(dir).link).toBeUndefined();
  });

  it("refuses a short token, a non-canonical server and a bad body", async () => {
    expect((await post({ server: ORIGIN, token: "short" })).status).toBe(400);
    expect((await post({ server: ORIGIN + "/", token: LINK_TOKEN })).status).toBe(403);
    expect((await post({ nope: 1 })).status).toBe(400);
  });
});

// ─── the poller ────────────────────────────────────────────────────────────

type Sent = { url: string; headers: Record<string, string>; body: { results: unknown[]; desktops: unknown[] } };

function fakeServer(answers: ({ status?: number; body?: unknown } | Error)[]) {
  const sent: Sent[] = [];
  const http: PollHttp = async (url, init) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const a = answers.shift() ?? { body: { jobs: [], active: [], longPoll: false } };
    if (a instanceof Error) throw a;
    return { status: a.status ?? 200, json: async () => a.body };
  };
  return { http, sent };
}

const link = () => ({ server: ORIGIN, token: LINK_TOKEN });
const job = (id: string, op = "wait", input: unknown = { ms: 0 }, runId = "run1", role = "buyer") => ({ id, runId, role, op, input });
const BUYER = desktopId("run1", "buyer");
const reply = (jobs: unknown[] = [], active: string[] = [], longPoll = false) => ({ body: { jobs, active, longPoll } });

function desktopsStub(run: (id: string, op: unknown, input: unknown) => Promise<unknown> = async () => ({ ok: true })) {
  return { run: vi.fn(run), destroyExcept: vi.fn(async () => {}), state: vi.fn(() => [{ id: "d1", driving: false }]) };
}

describe("link poller", () => {
  it("claims a job, runs it, and posts the result on the next poll", async () => {
    const s = fakeServer([reply([job("j1", "snapshot", {})], [desktopId("run1", "buyer")], true), reply()]);
    const d = desktopsStub(async () => ({ elements: [] }));
    const p = createPoller({ getLink: link, desktops: d, http: s.http });
    expect(await p.pollOnce()).toBe(0); // result pending: poll again at once
    expect(d.run).toHaveBeenCalledWith(desktopId("run1", "buyer"), "snapshot", {});
    await p.pollOnce();
    expect(s.sent[0].url).toBe(`${ORIGIN}/api/bridge/poll`);
    expect(s.sent[0].headers.Authorization).toBe(`Bearer ${LINK_TOKEN}`);
    expect(s.sent[0].body).toEqual({ results: [], desktops: [{ id: "d1", driving: false }] });
    expect(s.sent[1].body.results).toEqual([{ jobId: "j1", ok: true, value: { elements: [] } }]);
  });

  it("reports a failing job as ok:false with the message, and the result is sent once", async () => {
    const s = fakeServer([reply([job("j1")], [BUYER]), reply(), reply()]);
    const d = desktopsStub(async () => {
      throw new Error("The user is driving; end your turn");
    });
    const p = createPoller({ getLink: link, desktops: d, http: s.http });
    await p.pollOnce();
    await p.pollOnce();
    await p.pollOnce();
    expect(s.sent[1].body.results).toEqual([{ jobId: "j1", ok: false, error: "The user is driving; end your turn" }]);
    expect(s.sent[2].body.results).toEqual([]);
  });

  it("destroys desktops the server does not list as active", async () => {
    const s = fakeServer([reply([], ["keep1"])]);
    const d = desktopsStub();
    await createPoller({ getLink: link, desktops: d, http: s.http }).pollOnce();
    expect(d.destroyExcept).toHaveBeenCalledWith(["keep1"]);
  });

  it("waits 20 s when the server says no long-poll, and polls again at once when it says so", async () => {
    const d = desktopsStub();
    expect(await createPoller({ getLink: link, desktops: d, http: fakeServer([reply([], [], false)]).http }).pollOnce()).toBe(20_000);
    expect(await createPoller({ getLink: link, desktops: d, http: fakeServer([reply([], [], true)]).http }).pollOnce()).toBe(0);
  });

  it("refuses a job for a desktop that is not active, without running it", async () => {
    const s = fakeServer([reply([job("j1"), job("j2", "wait", {}, "run1", "other")], [BUYER]), reply()]);
    const d = desktopsStub();
    const p = createPoller({ getLink: link, desktops: d, http: s.http });
    await p.pollOnce();
    await p.pollOnce();
    expect(d.run).toHaveBeenCalledTimes(1);
    expect(d.run.mock.calls[0][0]).toBe(BUYER);
    expect(s.sent[1].body.results).toEqual([{ jobId: "j2", ok: false, error: "The run is no longer active" }, { jobId: "j1", ok: true, value: { ok: true } }]);
  });

  it("wake() cuts an in-flight long-poll short and polls again at once with the new state", async () => {
    const sent: { body: { desktops: unknown[] } }[] = [];
    let driving = false;
    const http: PollHttp = (_url, init) => {
      sent.push({ body: JSON.parse(init.body) });
      if (sent.length > 1) return Promise.resolve({ status: 200, json: async () => ({ jobs: [], active: [], longPoll: false }) });
      return new Promise((_res, rej) => init.signal?.addEventListener("abort", () => rej(new Error("aborted")))); // the first long-poll hangs
    };
    const d = { ...desktopsStub(), state: vi.fn(() => [{ id: "d1", driving }]) };
    const p = createPoller({ getLink: link, desktops: d, http, sleep: () => new Promise<void>(() => {}), errorMs: 60_000 });
    p.start();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    driving = true;
    p.wake();
    await vi.waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].body.desktops).toEqual([{ id: "d1", driving: true }]);
  });

  it("on 401 stops, logs link revoked and drops the link; it can be started again", async () => {
    const logs: string[] = [];
    const onRevoked = vi.fn();
    const s = fakeServer([{ status: 401 }, reply()]);
    const p = createPoller({ getLink: link, desktops: desktopsStub(), http: s.http, log: (l) => logs.push(l), onRevoked, sleep: () => new Promise<void>(() => {}) });
    p.start();
    await vi.waitFor(() => expect(p.isRunning()).toBe(false));
    expect(s.sent).toHaveLength(1); // no second poll
    expect(logs.join("\n")).toContain("link revoked");
    expect(onRevoked).toHaveBeenCalledTimes(1);
    p.start(); // a fresh link restarts it
    await vi.waitFor(() => expect(s.sent.length).toBeGreaterThan(1));
  });

  it("keeps results when Orrery is unreachable and sends them on the retry", async () => {
    const s = fakeServer([reply([job("j1")], [BUYER]), new Error("offline"), reply()]);
    const p = createPoller({ getLink: link, desktops: desktopsStub(), http: s.http, errorMs: 7 });
    await p.pollOnce();
    expect(await p.pollOnce()).toBe(7);
    await p.pollOnce();
    expect(s.sent[1].body.results).toHaveLength(1);
    expect(s.sent[2].body.results).toHaveLength(1);
    await p.pollOnce();
    expect(s.sent[3].body.results).toHaveLength(0);
  });

  it("idles without a link, and ignores a malformed answer", async () => {
    const s = fakeServer([{ body: { nope: true } }]);
    const idle = createPoller({ getLink: () => null, desktops: desktopsStub(), http: s.http, idleMs: 123 });
    expect(await idle.pollOnce()).toBe(123);
    expect(s.sent).toHaveLength(0);
    const p = createPoller({ getLink: link, desktops: desktopsStub(), http: s.http, errorMs: 9 });
    expect(await p.pollOnce()).toBe(9);
  });

  it("runs one desktop's jobs in order and different desktops side by side", async () => {
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const d = desktopsStub(async (id, op) => {
      order.push(`start ${id.slice(0, 2)}:${String(op)}`);
      if (op === "slow") await gate;
      order.push(`end ${id.slice(0, 2)}:${String(op)}`);
      return null;
    });
    const a = desktopId("run1", "a");
    const b = desktopId("run1", "b");
    const s = fakeServer([reply([job("j1", "slow", {}, "run1", "a"), job("j2", "wait", {}, "run1", "a"), job("j3", "wait", {}, "run1", "b")], [a, b])]);
    const p = createPoller({ getLink: link, desktops: d, http: s.http });
    const round = p.pollOnce();
    await vi.waitFor(() => expect(order).toContain(`end ${b.slice(0, 2)}:wait`));
    expect(order).not.toContain(`start ${a.slice(0, 2)}:wait`); // j2 waits for j1
    release();
    await round;
    expect(order.indexOf(`end ${a.slice(0, 2)}:slow`)).toBeLessThan(order.indexOf(`start ${a.slice(0, 2)}:wait`));
  });
});
