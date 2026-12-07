import { execFile, execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { createElementApi, type ElementApi } from "./desktopCdp";
import { isSecretField, riskFlags, SECRET_REFUSAL, takeSnapshot, type RawElement } from "./desktopSnapshot";

// Agent desktops: one Chromium container per agent per run, driven over CDP. Docker is reached only through `DockerExec`
// (execFile, no shell), and the browser only through `DesktopPage`, so tests fake both.

export const DESKTOP_IMAGE = "orrery-desktop:1";
export const DESKTOP_LABEL = "orrery.desktop";
export const DRIVING_MSG = "The user is driving; end your turn";
export const CHANGED_MSG = "The page changed; take a fresh snapshot";
export const NEEDS_APPROVAL_MSG = "This element needs approval; take a fresh snapshot";
export const IDLE_MS = 10 * 60_000;
export const DRIVING_TTL_MS = 60_000;
const DOWNLOADS = "/home/agent/Downloads";

/** Desktop id: sha256(runId:role)[:16] as hex. */
export const desktopId = (runId: string, role: string) => createHash("sha256").update(`${runId}:${role}`).digest("hex").slice(0, 16);

// ─── Jobs: a closed list, checked with zod before anything runs ────────────

export const PRESS_KEYS = ["Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "PageUp", "PageDown"] as const;
const ref = z.string().regex(/^e\d{1,4}$/);
// What the agent saw for the ref, the snapshot it came from (the bridge's latest one, or the ref is stale), and the user's yes for a
// flagged one: all three are checked again here, at action time. `snapshot` is optional in the schema so that a missing one is refused with
// CHANGED_MSG, like a wrong one.
const target = { ref, name: z.string().max(200), snapshot: z.string().regex(/^[0-9a-f]{32}$/).optional(), approved: z.boolean().optional() };
const NO_CONTROL = "Text cannot contain line breaks or control characters; use submit";
const none = z.object({}).strict();
export const OP_SCHEMAS = {
  snapshot: none,
  read_text: none,
  screenshot: none,
  list_downloads: none,
  scroll: z.object({ direction: z.enum(["up", "down"]), amount: z.number().min(0.1).max(10).optional() }).strict(),
  wait: z.object({ ms: z.number().int().min(0).max(10_000) }).strict(),
  navigate: z.object({ url: z.string().max(2000).refine((u) => /^https?:\/\/[^/\s]/i.test(u), "http(s) URLs only") }).strict(),
  click: z.object(target).strict(),
  type: z.object({ ...target, text: z.string().max(5000).regex(/^[^\x00-\x1f\x7f]*$/, NO_CONTROL), submit: z.boolean().optional() }).strict(),
  press: z.object({ key: z.enum(PRESS_KEYS), approved: z.boolean().optional() }).strict(),
  click_xy: z.object({ x: z.number().int().min(0).max(1280), y: z.number().int().min(0).max(800), approved: z.boolean().optional() }).strict(),
} as const;
export type DesktopOpName = keyof typeof OP_SCHEMAS;

export function parseOp(op: unknown, input: unknown): { op: DesktopOpName; input: Record<string, unknown> } {
  if (typeof op !== "string" || !Object.hasOwn(OP_SCHEMAS, op)) throw new Error(`Unknown desktop operation: ${String(op).slice(0, 40)}`);
  const parsed = OP_SCHEMAS[op as DesktopOpName].safeParse(input ?? {});
  if (!parsed.success) throw new Error(`Bad input for ${op}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  return { op: op as DesktopOpName, input: parsed.data as Record<string, unknown> };
}

// ─── Seams ──────────────────────────────────────────────────────────────────

export type DockerExec = (args: string[], opts?: { env?: Record<string, string>; timeoutMs?: number }) => Promise<string>;

export const realDocker: DockerExec = (args, opts) =>
  new Promise((resolve, reject) =>
    execFile("docker", args, { env: { ...process.env, ...opts?.env }, timeout: opts?.timeoutMs ?? 60_000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) =>
      err ? reject(new Error(String(stderr || err.message).trim())) : resolve(stdout),
    ),
  );

/** The slice of Playwright's Page the ops use. */
export interface DesktopPage extends ElementApi {
  evaluate(script: string): Promise<unknown>;
  url(): string;
  title(): Promise<string>;
  goto(url: string, opts: { timeout: number; waitUntil: "domcontentloaded" }): Promise<unknown>;
  screenshot(opts: { type: "jpeg"; quality: number }): Promise<Buffer>;
  mouse: { click(x: number, y: number): Promise<void>; move(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> };
  keyboard: { press(key: string): Promise<void>; type(text: string): Promise<void> };
  waitForTimeout(ms: number): Promise<void>;
}
export type DesktopConn = { page: DesktopPage; close(): Promise<void> };
/** `token` is the desktop's gate token, sent on every request to its DevTools port. */
export type ConnectCdp = (endpoint: string, token?: string) => Promise<DesktopConn>;
export const GATE_HEADER = "x-orrery-token";

export const realConnect: ConnectCdp = async (endpoint, token) => {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.connectOverCDP(endpoint, { timeout: 3000, headers: token ? { [GATE_HEADER]: token } : undefined });
  const ctx = browser.contexts()[0] ?? (await browser.newContext());
  // Chromium's own UI (the omnibox popup) shows up as "pages" too, some of them 1x1: take the real tab.
  const page = ctx.pages().find((p) => /^(about:blank|https?:)/.test(p.url())) ?? (await ctx.newPage());
  const cdp = await ctx.newCDPSession(page);
  const send = (method: string, params?: Record<string, unknown>) => (cdp as unknown as { send(m: string, p?: object): Promise<unknown> }).send(method, params);
  const desktopPage: DesktopPage = {
    ...createElementApi({ send }, page.mouse),
    evaluate: (script) => page.evaluate(script),
    url: () => page.url(),
    title: () => page.title(),
    goto: (url, opts) => page.goto(url, opts),
    screenshot: (opts) => page.screenshot(opts),
    mouse: page.mouse,
    keyboard: page.keyboard,
    waitForTimeout: (ms) => page.waitForTimeout(ms),
  };
  return { page: desktopPage, close: () => browser.close() };
};

// ─── docker run ─────────────────────────────────────────────────────────────

export const containerName = (id: string) => `orrery-desktop-${id}`;
/** One network per desktop (same name as its container): a desktop cannot reach another one's DevTools or VNC port. */
export const networkName = containerName;

/** No traffic between containers on it, and Docker keeps separate bridge networks apart. */
export const networkArgs = (id: string) => ["network", "create", "--driver", "bridge", "--opt", "com.docker.network.bridge.enable_icc=false", "--label", `${DESKTOP_LABEL}=1`, networkName(id)];

/** The exact `docker run` for one desktop. The VNC password and gate token are passed by name, so they are not in the argument list. */
export function runArgs(id: string): string[] {
  return [
    "run", "-d", "--rm", "--name", containerName(id), "--network", networkName(id), "--label", `${DESKTOP_LABEL}=1`, "--label", `${DESKTOP_LABEL}.id=${id}`,
    "--cpus", "1", "--memory", "2g", "--pids-limit", "512", "--shm-size", "1g", "--read-only",
    "--tmpfs", "/tmp:size=256m", "--tmpfs", "/home/agent:size=1g",
    "--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--user", "1000",
    "-e", "VNC_PASSWORD", "-e", "GATE_TOKEN",
    "-p", "127.0.0.1::6080", "-p", "127.0.0.1::9223",
    DESKTOP_IMAGE,
  ];
}

const mappedPort = (out: string) => {
  const m = /:(\d+)\s*$/m.exec(out);
  if (!m) throw new Error("Docker did not report the desktop's port");
  return Number(m[1]);
};

// ─── Manager ────────────────────────────────────────────────────────────────

type Desktop = { id: string; password: string; token: string; webPort: number; cdpPort: number; conn: DesktopConn; drivingUntil: number; handedBack?: boolean; snapshot?: string; idle?: NodeJS.Timeout; queue: Promise<unknown> };

export type DesktopsOptions = {
  docker?: DockerExec;
  connect?: ConnectCdp;
  log?: (line: string) => void;
  maxDesktops?: () => number;
  idleMs?: number;
  readyTimeoutMs?: number;
  now?: () => number;
};

export function createDesktops(o: DesktopsOptions = {}) {
  const docker = o.docker ?? realDocker;
  const connect = o.connect ?? realConnect;
  const log = o.log ?? (() => {});
  const max = o.maxDesktops ?? (() => 2);
  const idleMs = o.idleMs ?? IDLE_MS;
  const now = o.now ?? Date.now;
  const live = new Map<string, Desktop>();
  const starting = new Map<string, Promise<Desktop>>();
  const stopped = new Set<string>(); // idle-stopped: the next use says the page state is gone
  let dockerOk: { at: number; value: boolean } | null = null;

  const touch = (d: Desktop) => {
    clearTimeout(d.idle);
    d.idle = setTimeout(() => void destroy(d.id, true), idleMs);
    d.idle.unref?.();
  };

  /** The container first, then its network (which cannot go while the container is on it). */
  async function removeAll(id: string) {
    await docker(["rm", "-f", containerName(id)], { timeoutMs: 20_000 }).catch(() => {});
    await docker(["network", "rm", networkName(id)], { timeoutMs: 20_000 }).catch(() => {});
  }

  async function destroy(id: string, idle = false) {
    const d = live.get(id);
    live.delete(id);
    starting.delete(id);
    if (idle) stopped.add(id);
    else stopped.delete(id);
    if (d) {
      clearTimeout(d.idle);
      await d.conn.close().catch(() => {});
    }
    await removeAll(id);
    if (d) log(`desktop ${id} ${idle ? "stopped (idle)" : "destroyed"}`);
  }

  async function start(id: string): Promise<Desktop> {
    if (live.size + starting.size >= max()) throw new Error(`Too many desktops are running (the bridge allows ${max()}).`);
    await docker(["image", "inspect", DESKTOP_IMAGE], { timeoutMs: 15_000 }).catch(() => {
      throw new Error("The desktop image is not built. In a terminal run: npm run bridge -- --desktops on");
    });
    const password = randomBytes(6).toString("base64url"); // 8 characters: VNC passwords are cut to 8
    const token = randomBytes(16).toString("hex");
    try {
      await docker(networkArgs(id)).catch((e: Error) => {
        if (!/already exists/i.test(e.message)) throw e; // left by a crash: the run below reuses it
      });
      await docker(runArgs(id), { env: { VNC_PASSWORD: password, GATE_TOKEN: token } });
      const webPort = mappedPort(await docker(["port", containerName(id), "6080/tcp"]));
      const cdpPort = mappedPort(await docker(["port", containerName(id), "9223/tcp"]));
      const deadline = now() + (o.readyTimeoutMs ?? 30_000);
      for (;;) {
        try {
          const conn = await connect(`http://127.0.0.1:${cdpPort}`, token);
          const d: Desktop = { id, password, token, webPort, cdpPort, conn, drivingUntil: 0, queue: Promise.resolve() };
          live.set(id, d);
          touch(d);
          log(`desktop ${id} started`);
          return d;
        } catch (e) {
          if (now() > deadline) throw new Error(`The desktop did not start: ${e instanceof Error ? e.message : "no answer"}`);
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    } catch (e) {
      await removeAll(id);
      throw e;
    }
  }

  async function ensure(id: string): Promise<Desktop> {
    const d = live.get(id);
    if (d) return d;
    let p = starting.get(id);
    if (!p) {
      p = start(id);
      starting.set(id, p);
      void p.then(() => undefined, () => undefined).then(() => starting.delete(id));
    }
    return p;
  }

  const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

  /** The ref must come from this desktop's latest snapshot, its live element must still have the name the agent saw, and a flagged one needs `approved`. */
  async function checked(d: Desktop, input: Record<string, unknown>) {
    if (!d.snapshot || input.snapshot !== d.snapshot) throw new Error(CHANGED_MSG);
    const el = await d.conn.page.inspect(String(input.ref));
    if (!el || el.name !== input.name) throw new Error(CHANGED_MSG);
    if (riskFlags(el).length > 0 && input.approved !== true) throw new Error(NEEDS_APPROVAL_MSG);
    return el;
  }
  /** The same name and approval rules, run again by the click itself after the mouse has moved onto the element. */
  const stillOk = (input: Record<string, unknown>) => (el: RawElement) => el.name === input.name && (riskFlags(el).length === 0 || input.approved === true);

  /** The page's origin after the op, from the browser's own record of the frame URL ("" for opaque origins such as about:blank). */
  const originOf = (page: DesktopPage) => {
    try {
      const o = new URL(page.url()).origin;
      return o === "null" ? "" : o;
    } catch {
      return "";
    }
  };

  async function exec(d: Desktop, op: DesktopOpName, input: Record<string, unknown>): Promise<unknown> {
    const page = d.conn.page;
    const settle = () => page.waitForTimeout(400);
    switch (op) {
      case "snapshot": {
        const snap = await takeSnapshot(page);
        d.snapshot = randomBytes(16).toString("hex"); // 128 bits; only the newest snapshot's refs may be used
        return { ...snap, snapshot: d.snapshot };
      }
      case "read_text":
        return { url: page.url(), text: clip(String(await page.evaluate("document.body ? document.body.innerText : ''")), 20_000) };
      case "screenshot": {
        const buf = await page.screenshot({ type: "jpeg", quality: 70 });
        return { mime: "image/jpeg", width: 1280, height: 800, base64: buf.toString("base64") };
      }
      case "scroll": {
        const sign = input.direction === "up" ? -1 : 1;
        await page.evaluate(`window.scrollBy(0, ${sign * (Number(input.amount ?? 1) || 1)} * innerHeight * 0.8)`);
        return { ok: true };
      }
      case "wait":
        await page.waitForTimeout(Number(input.ms));
        return { ok: true };
      case "list_downloads": {
        const out = await docker(["exec", containerName(d.id), "ls", "-1p", DOWNLOADS], { timeoutMs: 10_000 }).catch(() => "");
        return { files: out.split("\n").filter((f) => f && !f.endsWith("/")) };
      }
      case "navigate":
        await page.goto(String(input.url), { timeout: 20_000, waitUntil: "domcontentloaded" });
        return { url: page.url(), title: await page.title() };
      case "click": {
        await checked(d, input);
        if (!(await page.click(String(input.ref), stillOk(input)))) throw new Error(CHANGED_MSG);
        await settle();
        return { ok: true };
      }
      case "type": {
        const el = await checked(d, input);
        // Checked before anything is focused or typed. `approved` never lifts this one.
        if (isSecretField(el)) throw new Error(SECRET_REFUSAL);
        if (input.submit === true && input.approved !== true) throw new Error(NEEDS_APPROVAL_MSG); // sending always asks
        if (!(await page.focus(String(input.ref)))) throw new Error(CHANGED_MSG);
        await page.keyboard.type(String(input.text));
        if (input.submit === true) await page.keyboard.press("Enter");
        await settle();
        return { ok: true };
      }
      case "press":
        await page.keyboard.press(String(input.key));
        return { ok: true };
      case "click_xy":
        if (input.approved !== true) throw new Error(NEEDS_APPROVAL_MSG); // a click by coordinates always asks
        await page.mouse.click(Number(input.x), Number(input.y));
        await settle();
        return { ok: true };
    }
  }

  return {
    /** Runs one job on a desktop (made on first use). Throws Error with a message the agent can read. */
    async run(id: string, rawOp: unknown, rawInput: unknown): Promise<unknown> {
      const { op, input } = parseOp(rawOp, rawInput);
      if (live.get(id) && live.get(id)!.drivingUntil > now()) throw new Error(DRIVING_MSG);
      const d = await ensure(id);
      const note = stopped.delete(id) ? "The desktop was restarted; the page state was lost." : undefined;
      const job = d.queue.then(async () => {
        if (d.drivingUntil > now()) throw new Error(DRIVING_MSG);
        touch(d);
        try {
          const value = await Promise.race([exec(d, op, input), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("The desktop took too long to answer.")), 40_000).unref?.())]);
          return { ...(value as object), origin: originOf(d.conn.page) };
        } finally {
          touch(d);
        }
      });
      d.queue = job.catch(() => {});
      const value = await job;
      return note ? { ...(value as object), note } : value;
    },
    destroy: (id: string) => destroy(id),
    /** Destroys every desktop the server did not list as active. */
    async destroyExcept(active: readonly string[]) {
      const keep = new Set(active);
      for (const id of [...live.keys(), ...starting.keys()]) if (!keep.has(id)) await destroy(id);
      for (const id of stopped) if (!keep.has(id)) stopped.delete(id);
    },
    has: (id: string) => live.has(id),
    webPort: (id: string) => live.get(id)?.webPort,
    password: (id: string) => live.get(id)?.password,
    /** What the bridge sends (X-Orrery-Token) to get through the desktop's gate. */
    gateToken: (id: string) => live.get(id)?.token,
    /** `handedBack` tells an explicit Hand back from driving that simply lapsed (no ping for 60 s): the server answers the two differently. */
    state: (): { id: string; driving: boolean; handedBack?: boolean }[] => [...live.values()].map((d) => ({ id: d.id, driving: d.drivingUntil > now(), handedBack: d.handedBack === true })),
    /** Take-over, or the page's keep-alive ping while it is driving: driving lasts 60 s from the last call. */
    takeover(id: string) {
      const d = live.get(id);
      if (d) {
        d.drivingUntil = now() + DRIVING_TTL_MS;
        d.handedBack = false;
      }
      return !!d;
    },
    handback(id: string) {
      const d = live.get(id);
      if (d) {
        d.drivingUntil = 0;
        d.handedBack = true;
      }
      return !!d;
    },
    /** Removes every container labelled orrery.desktop (bridge start). */
    async cleanup() {
      for (const id of [...live.keys()]) await destroy(id);
      const ids = (await docker(["ps", "-aq", "--filter", `label=${DESKTOP_LABEL}`], { timeoutMs: 15_000 }).catch(() => "")).split(/\s+/).filter(Boolean);
      if (ids.length) await docker(["rm", "-f", ...ids], { timeoutMs: 30_000 }).catch(() => {});
      const nets = (await docker(["network", "ls", "-q", "--filter", `label=${DESKTOP_LABEL}`], { timeoutMs: 15_000 }).catch(() => "")).split(/\s+/).filter(Boolean);
      if (nets.length) await docker(["network", "rm", ...nets], { timeoutMs: 30_000 }).catch(() => {});
    },
    /** For the process `exit` event, where nothing async can run. */
    cleanupSync() {
      for (const id of new Set([...live.keys(), ...starting.keys()])) {
        try {
          execFileSync("docker", ["rm", "-f", containerName(id)], { stdio: "ignore", timeout: 15_000 });
        } catch {
          // already gone
        }
        try {
          execFileSync("docker", ["network", "rm", networkName(id)], { stdio: "ignore", timeout: 15_000 });
        } catch {
          // already gone
        }
      }
    },
    /** "ready" when the Docker daemon answers; checked at most every 10 s. */
    async dockerStatus(): Promise<"ready" | "no-docker"> {
      if (!dockerOk || now() - dockerOk.at > 10_000) {
        const value = await docker(["version", "--format", "{{.Server.Version}}"], { timeoutMs: 4000 }).then(() => true, () => false);
        dockerOk = { at: now(), value };
      }
      return dockerOk.value ? "ready" : "no-docker";
    },
  };
}
export type Desktops = ReturnType<typeof createDesktops>;
