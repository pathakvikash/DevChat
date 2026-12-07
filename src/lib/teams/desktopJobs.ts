import { createHash } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { isSanityMode } from "@/lib/sanityMode";
import { readTeamConfig } from "./config";

// The desktop job queue (docs/design/agent-teams-phase2.md, section 1). A desktop tool writes a DesktopJob and waits; the user's
// bridge pulls it with POST /api/bridge/poll, runs it in the agent's desktop and posts the result back.

/** The closed list of things a desktop can be asked to do. The bridge refuses anything else. */
export const DESKTOP_OPS = ["snapshot", "read_text", "screenshot", "scroll", "wait", "list_downloads", "navigate", "click", "type", "press", "click_xy"] as const;
export type DesktopOp = (typeof DESKTOP_OPS)[number];

export const DESKTOP_CALL_MS = 45_000;
export const LINK_FRESH_MS = 60_000;
export const MAX_CLAIM = 4;
export const DESKTOP_OFFLINE = "The desktop did not answer (bridge offline?)";
/** 45 s; the sanity suite shortens it (ORRERY_DESKTOP_CALL_MS) to test an offline bridge. */
const callMs = (): number => (isSanityMode() && Number(process.env.ORRERY_DESKTOP_CALL_MS)) || DESKTOP_CALL_MS;
const MAX_RESULT_CHARS = 2_000_000;
const WAIT_STEP_MS = 400;
/** Run states in which a desktop is kept alive; the first three are the ones that long-poll. */
export const RUNNING_STATES = ["running", "queued", "waiting"];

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

/** A link of this user was polled in the last 60 s. */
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

/** The desktops the user's runs need now (a paused run keeps its desktop), and whether any run is live (the bridge then long-polls). */
export async function activeDesktops(userId: string): Promise<{ active: string[]; live: boolean; roles: { runId: string; role: string; id: string }[] }> {
  const runs = await prisma.teamRun.findMany({ where: { userId, state: { in: [...RUNNING_STATES, "paused"] } }, select: { id: true, state: true, config: true } });
  const roles: { runId: string; role: string; id: string }[] = [];
  let live = false;
  for (const r of runs) {
    for (const w of readTeamConfig(r.config)?.workers ?? []) {
      if (!w.desktop) continue;
      roles.push({ runId: r.id, role: w.name, id: desktopId(r.id, w.name) });
      if (RUNNING_STATES.includes(r.state)) live = true;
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
  desktops: z.array(z.object({ id: z.string().min(1).max(64), driving: z.boolean() })).max(20).default([]),
});
export type PollResult = z.infer<typeof pollBody>["results"][number];

/** Writes a bridge's answers. Each is one conditional update: the job must be claimed by this link and not expired, so a stale, repeated or foreign answer matches nothing. */
export async function writeResults(link: { id: string; userId: string }, results: PollResult[], now = Date.now()): Promise<number> {
  let written = 0;
  for (const r of results) {
    const text = r.ok ? (typeof r.value === "string" ? r.value : JSON.stringify(r.value ?? null)) : (r.error ?? "the desktop could not do that");
    const res = await prisma.desktopJob.updateMany({
      where: { id: r.jobId, userId: link.userId, linkId: link.id, state: "claimed", expiresAt: { gt: new Date(now) } },
      data: { state: r.ok ? "done" : "failed", result: text.slice(0, MAX_RESULT_CHARS) },
    });
    written += res.count;
  }
  return written;
}

export interface ClaimedJob {
  id: string;
  runId: string;
  role: string;
  op: string;
  input: unknown;
}

/** Claims up to 4 of the user's queued jobs for this link. Each claim is one conditional update, so two polls never get the same job. */
export async function claimJobs(link: { id: string; userId: string }, now = Date.now()): Promise<ClaimedJob[]> {
  const queued = await prisma.desktopJob.findMany({
    where: { userId: link.userId, state: "queued", expiresAt: { gt: new Date(now) } },
    orderBy: { createdAt: "asc" },
    take: MAX_CLAIM,
  });
  const out: ClaimedJob[] = [];
  for (const j of queued) {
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
