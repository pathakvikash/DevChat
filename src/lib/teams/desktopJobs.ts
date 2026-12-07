import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { isSanityMode } from "@/lib/sanityMode";
import { LINK_FRESH_MS, readTeamConfig } from "./config";

// The desktop job queue (docs/design/agent-teams-phase2.md, section 1). A desktop tool writes a DesktopJob and waits; the user's
// bridge pulls it with POST /api/bridge/poll, runs it in the agent's desktop and posts the result back.

/** The closed list of things a desktop can be asked to do. The bridge refuses anything else. */
export const DESKTOP_OPS = ["snapshot", "read_text", "screenshot", "scroll", "wait", "list_downloads", "navigate", "click", "type", "press", "click_xy"] as const;
export type DesktopOp = (typeof DESKTOP_OPS)[number];

export const DESKTOP_CALL_MS = 45_000;
export { LINK_FRESH_MS };
export const MAX_CLAIM = 4;
export const DESKTOP_OFFLINE = "The desktop did not answer (bridge offline?)";
/** 45 s; the sanity suite shortens it (ORRERY_DESKTOP_CALL_MS) to test an offline bridge. */
const callMs = (): number => (isSanityMode() && Number(process.env.ORRERY_DESKTOP_CALL_MS)) || DESKTOP_CALL_MS;
const MAX_RESULT_CHARS = 2_000_000;
/** Finished and expired jobs are deleted after this long. */
const JOB_KEEP_MS = 3_600_000;
export const RESULT_TOO_LARGE = "The result was too large to keep.";
export const TYPE_TEXT_ERROR = "Text cannot contain line breaks or control characters; use submit";
/** No C0 control characters or DEL (the regex /^[^\x00-\x1f\x7f]*$/, written as a check so lint stays quiet). */
export const cleanText = (s: string): boolean => Array.from(s).every((c) => c.charCodeAt(0) >= 0x20 && c.charCodeAt(0) !== 0x7f);
const WAIT_STEP_MS = 400;
/** Run states in which a desktop is kept alive. */
export const RUNNING_STATES = ["running", "queued", "waiting"];
/** The bridge long-polls only while a run is actually working (a waiting run is idle until the user answers). */
const LIVE_STATES = ["running", "queued"];

export const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
/** The desktop's id: the first 16 hex characters of sha256(`${runId}:${role}`). The bridge computes the same. */
export const desktopId = (runId: string, role: string): string => sha256(`${runId}:${role}`).slice(0, 16);

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) return resolve();
    const t = setTimeout(done, ms);
    function done() {
      clearTimeout(t);
      signal?.removeEventListener("abort", done);
      resolve();
    }
    signal?.addEventListener("abort", done, { once: true });
  });

/**
 * Asks the agent's desktop to do something and waits for the answer: up to 45 s, then the job is marked expired and the
 * caller gets DESKTOP_OFFLINE. Never throws for a desktop failure; a failed job comes back as "Error: <why>".
 */
export async function desktopCall(
  userId: string,
  runId: string,
  role: string,
  op: DesktopOp,
  input: unknown,
  opts: { timeoutMs?: number; stepMs?: number; signal?: AbortSignal } = {},
): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? callMs();
  const bad = jobInputProblem(op, input);
  if (bad) return `Error: ${bad}`;
  const job = await prisma.desktopJob.create({
    data: { userId, runId, role, op, input: JSON.stringify(input ?? {}), state: "queued", expiresAt: new Date(Date.now() + timeoutMs) },
    select: { id: true },
  });
  const deadline = Date.now() + timeoutMs;
  const read = () => prisma.desktopJob.findFirst({ where: { id: job.id, userId }, select: { state: true, result: true } });
  for (;;) {
    const j = await read();
    if (j?.state === "done") return j.result ?? "";
    if (j?.state === "failed") return `Error: ${j.result ?? "the desktop could not do that"}`;
    if (!j || opts.signal?.aborted || Date.now() >= deadline) break;
    await sleep(opts.stepMs ?? WAIT_STEP_MS, opts.signal);
  }
  // Compare and swap: an answer that landed after the last read wins over the expiry.
  const expired = await prisma.desktopJob.updateMany({ where: { id: job.id, userId, state: { in: ["queued", "claimed"] } }, data: { state: "expired" } });
  if (expired.count === 0) {
    const j = await read();
    if (j?.state === "done") return j.result ?? "";
    if (j?.state === "failed") return `Error: ${j.result ?? "the desktop could not do that"}`;
  }
  return DESKTOP_OFFLINE;
}

/** What is wrong with a job's input, or null. Typed text goes into a field as one line: submitting is a separate flag. */
export function jobInputProblem(op: DesktopOp, input: unknown): string | null {
  const text = (input as { text?: unknown } | null)?.text;
  return op === "type" && (typeof text !== "string" || !cleanText(text)) ? TYPE_TEXT_ERROR : null;
}

/** True when this role's last two desktop jobs both expired: the bridge is not answering. */
export async function bridgeOffline(userId: string, runId: string, role: string): Promise<boolean> {
  const last = await prisma.desktopJob.findMany({ where: { userId, runId, role }, orderBy: { createdAt: "desc" }, take: 2, select: { state: true } });
  return last.length === 2 && last.every((j) => j.state === "expired");
}

// ─── Links ────────────────────────────────────────────────────────────────

/** The link a bearer token belongs to, or null when it is unknown or revoked. Only the sha256 is stored. */
export async function linkForToken(token: string): Promise<{ id: string; userId: string; driving: string[] } | null> {
  if (!token || token.length > 200) return null;
  const link = await prisma.bridgeLink.findUnique({ where: { tokenHash: sha256(token) } });
  if (!link || link.revokedAt) return null;
  return { id: link.id, userId: link.userId, driving: parseIds(link.driving) };
}

const parseIds = (json: string): string[] => {
  try {
    const v = JSON.parse(json || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
};

/** A link of this user was polled within LINK_FRESH_MS. */
export async function linkSeenRecently(userId: string, now = Date.now()): Promise<boolean> {
  return !!(await prisma.bridgeLink.findFirst({ where: { userId, revokedAt: null, lastSeenAt: { gt: new Date(now - LINK_FRESH_MS) } }, select: { id: true } }));
}

/** The roles of this run whose desktop the user is driving right now, from the bridges' last polls. */
export async function drivingRoles(userId: string, runId: string, roles: string[], now = Date.now()): Promise<Set<string>> {
  if (roles.length === 0) return new Set();
  const links = await prisma.bridgeLink.findMany({ where: { userId, revokedAt: null, lastSeenAt: { gt: new Date(now - LINK_FRESH_MS) } }, select: { driving: true } });
  const driving = new Set(links.flatMap((l) => parseIds(l.driving)));
  return new Set(roles.filter((r) => driving.has(desktopId(runId, r))));
}

/** The desktops the user's runs need now (a paused run keeps its desktop), and whether any run is working (the bridge then long-polls). */
export async function activeDesktops(userId: string): Promise<{ active: string[]; live: boolean; roles: { runId: string; role: string; id: string }[] }> {
  const runs = await prisma.teamRun.findMany({ where: { userId, state: { in: [...RUNNING_STATES, "paused"] } }, select: { id: true, state: true, config: true } });
  const roles: { runId: string; role: string; id: string }[] = [];
  let live = false;
  for (const r of runs) {
    for (const w of readTeamConfig(r.config)?.workers ?? []) {
      if (!w.desktop) continue;
      roles.push({ runId: r.id, role: w.name, id: desktopId(r.id, w.name) });
      if (LIVE_STATES.includes(r.state)) live = true;
    }
  }
  return { active: roles.map((x) => x.id), live, roles };
}

// ─── The poll ─────────────────────────────────────────────────────────────

export const pollBody = z.object({
  results: z
    .array(z.object({ jobId: z.string().min(1).max(64), ok: z.boolean(), value: z.unknown().optional(), error: z.string().max(4000).optional() }))
    .max(20)
    .default([]),
  // `handedBack`: the user clicked Hand back (true), as opposed to driving that lapsed with no keep-alive ping. Missing means lapsed.
  desktops: z.array(z.object({ id: z.string().min(1).max(64), driving: z.boolean(), handedBack: z.boolean().optional() })).max(20).default([]),
});
export type PollResult = z.infer<typeof pollBody>["results"][number];

/** Writes a bridge's answers. Each is one conditional update: the job must be claimed by this link and not expired, so a stale, repeated or foreign answer matches nothing. */
export async function writeResults(link: { id: string; userId: string }, results: PollResult[], now = Date.now()): Promise<number> {
  let written = 0;
  for (const r of results) {
    let ok = r.ok;
    let text = r.ok ? (typeof r.value === "string" ? r.value : JSON.stringify(r.value ?? null)) : (r.error ?? "the desktop could not do that");
    // Plain text may be cut; JSON (a screenshot) cut mid-way would be damaged, so it becomes an error instead.
    if (text.length > MAX_RESULT_CHARS) {
      if (r.ok && typeof r.value === "string") text = text.slice(0, MAX_RESULT_CHARS);
      else {
        ok = false;
        text = RESULT_TOO_LARGE;
      }
    }
    const res = await prisma.desktopJob.updateMany({
      where: { id: r.jobId, userId: link.userId, linkId: link.id, state: "claimed", expiresAt: { gt: new Date(now) } },
      data: { state: ok ? "done" : "failed", result: text },
    });
    written += res.count;
  }
  return written;
}

/** Deletes this user's finished and expired jobs older than an hour. */
export async function pruneJobs(userId: string, now = Date.now()): Promise<number> {
  const r = await prisma.desktopJob.deleteMany({ where: { userId, state: { in: ["done", "failed", "expired"] }, createdAt: { lt: new Date(now - JOB_KEEP_MS) } } });
  return r.count;
}

export interface ClaimedJob {
  id: string;
  runId: string;
  role: string;
  op: string;
  input: unknown;
}

/**
 * Claims up to 4 of the user's queued jobs for this link. Each claim is one conditional update, so two polls never get the same job.
 * Only jobs of the `active` desktops are claimed (a cancelled or ended run's jobs stay put), only while the link is not revoked, and a
 * desktop whose jobs another live link already took stays with that link.
 */
export async function claimJobs(link: { id: string; userId: string }, active: string[], now = Date.now()): Promise<ClaimedJob[]> {
  if (active.length === 0) return [];
  // A token revoked during a long poll claims nothing more.
  if (!(await prisma.bridgeLink.findFirst({ where: { id: link.id, userId: link.userId, revokedAt: null }, select: { id: true } }))) return [];
  const queued = await prisma.desktopJob.findMany({
    where: { userId: link.userId, state: "queued", expiresAt: { gt: new Date(now) } },
    orderBy: { createdAt: "asc" },
    take: 50,
  });
  const mine = new Map<string, boolean>();
  const mayClaim = async (j: { runId: string; role: string }): Promise<boolean> => {
    const key = `${j.runId}:${j.role}`;
    if (!mine.has(key)) {
      const recent = await prisma.desktopJob.findMany({ where: { userId: link.userId, runId: j.runId, role: j.role }, orderBy: { createdAt: "desc" }, take: 20, select: { linkId: true } });
      const owner = recent.find((x) => x.linkId)?.linkId;
      const taken = !!owner && owner !== link.id && !!(await prisma.bridgeLink.findFirst({ where: { id: owner, userId: link.userId, revokedAt: null, lastSeenAt: { gt: new Date(now - LINK_FRESH_MS) } }, select: { id: true } }));
      mine.set(key, !taken);
    }
    return mine.get(key)!;
  };
  const out: ClaimedJob[] = [];
  for (const j of queued) {
    if (out.length >= MAX_CLAIM) break;
    if (!active.includes(desktopId(j.runId, j.role)) || !(await mayClaim(j))) continue;
    const c = await prisma.desktopJob.updateMany({ where: { id: j.id, userId: link.userId, state: "queued", expiresAt: { gt: new Date(now) } }, data: { state: "claimed", linkId: link.id } });
    if (c.count === 0) continue;
    let input: unknown = {};
    try {
      input = JSON.parse(j.input);
    } catch {
      // stays {}
    }
    out.push({ id: j.id, runId: j.runId, role: j.role, op: j.op, input });
  }
  return out;
}

/** The latest finished snapshot of this agent's desktop (the risk flags are read from it), or null. */
export async function latestSnapshot(userId: string, runId: string, role: string): Promise<string | null> {
  const j = await prisma.desktopJob.findFirst({ where: { userId, runId, role, op: "snapshot", state: "done" }, orderBy: { createdAt: "desc" }, select: { result: true } });
  return j?.result ?? null;
}

/** The page origin after the newest finished job that reported one (every successful bridge result carries `origin`; "" means none), or null when no job has. */
export async function latestOrigin(userId: string, runId: string, role: string): Promise<string | null> {
  // Never load a screenshot (megabytes of base64): it carries `origin` too, but the job before it is as good.
  const jobs = await prisma.desktopJob.findMany({ where: { userId, runId, role, state: "done", op: { not: "screenshot" } }, orderBy: { createdAt: "desc" }, take: 10, select: { result: true } });
  for (const j of jobs) {
    try {
      const v = JSON.parse(j.result ?? "");
      if (v && typeof v === "object" && typeof v.origin === "string") return v.origin;
    } catch {
      // not an object result
    }
  }
  return null;
}
