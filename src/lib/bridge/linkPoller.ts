import { z } from "zod";
import { desktopId, type Desktops } from "./desktops";

// The bridge pulls desktop jobs from Orrery. One POST per round:
//   POST {server}/api/bridge/poll        Authorization: Bearer <link token>
//   body     { results: [{ jobId, ok: true, value } | { jobId, ok: false, error }], desktops: [{ id, driving }] }
//   response { jobs: [{ id, runId, role, op, input }], active: [desktopId], longPoll: boolean }
// Results of this round's jobs go out with the next poll. The server holds a poll for up to 20 s when it has no job, so
// while `longPoll` is true the next poll follows at once; otherwise the bridge waits 20 s. A desktop the server does not
// list in `active` is destroyed, and a job for one is refused without starting anything. A 401 means the link was revoked: the poller stops.

const PollResponse = z.object({
  jobs: z.array(z.object({ id: z.string(), runId: z.string(), role: z.string(), op: z.string(), input: z.unknown().optional() })).max(50),
  active: z.array(z.string()),
  longPoll: z.boolean(),
});

export type PollResult = { jobId: string; ok: true; value: unknown } | { jobId: string; ok: false; error: string };
export type PollHttp = (url: string, init: { headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;

export const IDLE_POLL_MS = 20_000;
export const ERROR_RETRY_MS = 5_000;

export const fetchPoll: PollHttp = (url, init) => fetch(url, { method: "POST", headers: init.headers, body: init.body, signal: init.signal ? AbortSignal.any([init.signal, AbortSignal.timeout(45_000)]) : AbortSignal.timeout(45_000) });

export type PollerOptions = {
  /** The saved link, or null when there is none (or desktops are off): the poller idles. */
  getLink: () => { server: string; token: string } | null;
  desktops: Pick<Desktops, "run" | "destroyExcept" | "state">;
  http?: PollHttp;
  log?: (line: string) => void;
  /** Called on a 401, so the revoked link can be dropped from config. */
  onRevoked?: () => void;
  sleep?: (ms: number) => Promise<void>;
  idleMs?: number;
  errorMs?: number;
};

export function createPoller(o: PollerOptions) {
  const http = o.http ?? fetchPoll;
  const log = o.log ?? (() => {});
  const idleMs = o.idleMs ?? IDLE_POLL_MS;
  const errorMs = o.errorMs ?? ERROR_RETRY_MS;
  let pending: PollResult[] = [];
  let running = false;
  let wakeSleep: (() => void) | null = null;
  let offlineLogged = false;
  let inflight: AbortController | null = null;
  let woke = false; // a wake() since this round's request was built

  const sleep =
    o.sleep ??
    ((ms: number) =>
      new Promise<void>((resolve) => {
        const t = setTimeout(done, ms);
        function done() {
          clearTimeout(t);
          wakeSleep = null;
          resolve();
        }
        wakeSleep = done;
      }));

  const runJob = (j: { id: string; runId: string; role: string; op: string; input?: unknown }): Promise<PollResult> =>
    o.desktops.run(desktopId(j.runId, j.role), j.op, j.input ?? {}).then(
      (value): PollResult => ({ jobId: j.id, ok: true, value }),
      (e): PollResult => ({ jobId: j.id, ok: false, error: (e instanceof Error ? e.message : "The desktop failed").slice(0, 2000) }),
    );

  /** One round. Returns how long to wait before the next one, or "stop" after a 401. */
  async function pollOnce(): Promise<number | "stop"> {
    const link = o.getLink();
    if (!link) return idleMs;
    const sent = pending;
    let res: Awaited<ReturnType<PollHttp>>;
    woke = false;
    const ac = (inflight = new AbortController());
    try {
      res = await http(`${link.server}/api/bridge/poll`, {
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${link.token}` },
        body: JSON.stringify({ results: sent, desktops: o.desktops.state() }),
        signal: ac.signal,
      });
    } catch {
      if (ac.signal.aborted) return 0; // wake(): poll again at once, with the new state
      if (!offlineLogged) log("Orrery is not reachable; will keep trying.");
      offlineLogged = true;
      return errorMs;
    }
    offlineLogged = false;
    inflight = null;
    if (res.status === 401) {
      log("link revoked: the desktop link was removed in Orrery's settings. Link again from Settings > Local bridge.");
      o.onRevoked?.();
      return "stop";
    }
    if (res.status < 200 || res.status >= 300) {
      log(`Orrery answered ${res.status} to the desktop poll.`);
      return errorMs;
    }
    const parsed = PollResponse.safeParse(await res.json().catch(() => null));
    if (!parsed.success) {
      log("Orrery sent a desktop poll answer this bridge does not understand.");
      return errorMs;
    }
    pending = pending.slice(sent.length); // delivered
    const { jobs, active, longPoll } = parsed.data;
    await o.desktops.destroyExcept(active);
    // One desktop does its jobs in order; different desktops run side by side.
    const byDesktop = new Map<string, typeof jobs>();
    const live = new Set(active);
    for (const j of jobs) {
      const d = desktopId(j.runId, j.role);
      if (!live.has(d)) {
        pending.push({ jobId: j.id, ok: false, error: "The run is no longer active" });
        continue;
      }
      byDesktop.set(d, [...(byDesktop.get(d) ?? []), j]);
    }
    await Promise.all(
      [...byDesktop.values()].map(async (group) => {
        for (const j of group) pending.push(await runJob(j));
      }),
    );
    if (pending.length > 0) return 0; // results go out at once
    return longPoll ? 0 : idleMs;
  }

  async function loop() {
    try {
      for (;;) {
        const wait = await pollOnce().catch((e): number => {
          log(`desktop poll failed: ${e instanceof Error ? e.message : "error"}`);
          return errorMs;
        });
        if (wait === "stop") return;
        if (wait > 0 && !woke) await sleep(wait);
      }
    } finally {
      running = false;
    }
  }

  return {
    pollOnce,
    /** Starts the loop if it is not running (also after a 401 stopped it). */
    start() {
      if (running) return;
      running = true;
      void loop();
    },
    /** A new link was saved, or the user took over or handed back: poll now (an in-flight long-poll is cut short). */
    wake() {
      woke = true;
      if (!running) this.start();
      else {
        inflight?.abort();
        wakeSleep?.();
      }
    },
    isRunning: () => running,
  };
}
export type Poller = ReturnType<typeof createPoller>;
