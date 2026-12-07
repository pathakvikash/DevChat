import { describe, it, expect, vi, beforeEach } from "vitest";

// In-memory DesktopJob and BridgeLink: just the calls desktopJobs.ts makes.
type Row = Record<string, any>;
const jobs = new Map<string, Row>();
const links = new Map<string, Row>();
let runs: Row[] = [];
let seq = 0;
const matches = (r: Row, where: Row): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(r[k]);
      if ("gt" in v) return r[k] > v.gt;
      if ("lt" in v) return r[k] < v.lt;
      if ("not" in v) return r[k] !== v.not;
    }
    return r[k] === v;
  });
vi.mock("@/lib/db", () => {
  const prisma: any = {
    desktopJob: {
      create: vi.fn(async ({ data }: any) => {
        const row = { id: `j${++seq}`, linkId: null, result: null, createdAt: new Date(Date.now() + seq), ...data };
        jobs.set(row.id, row);
        return { ...row };
      }),
      findFirst: vi.fn(async ({ where }: any) => [...jobs.values()].find((r) => matches(r, where)) ?? null),
      findMany: vi.fn(async ({ where, orderBy, take }: any) => {
        const all = [...jobs.values()].filter((r) => matches(r, where));
        if (orderBy?.createdAt) all.sort((a, b) => (orderBy.createdAt === "desc" ? b.createdAt - a.createdAt : a.createdAt - b.createdAt));
        return all.slice(0, take ?? all.length).map((r) => ({ ...r }));
      }),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of jobs.values()) if (matches(r, where)) (Object.assign(r, data), count++);
        return { count };
      }),
      deleteMany: vi.fn(async ({ where }: { where: Row }) => {
        let count = 0;
        for (const r of [...jobs.values()]) if (matches(r, where)) {
          jobs.delete(r.id);
          count++;
        }
        return { count };
      }),
    },
    teamRun: { findMany: vi.fn(async () => runs) },
    bridgeLink: {
      findUnique: vi.fn(async ({ where }: any) => [...links.values()].find((l) => l.tokenHash === where.tokenHash) ?? null),
      findFirst: vi.fn(async ({ where }: any) => [...links.values()].find((l) => matches(l, where)) ?? null),
      findMany: vi.fn(async ({ where }: any) => [...links.values()].filter((l) => matches(l, where))),
    },
  };
  return { prisma };
});

import { activeDesktops, bridgeOffline, claimJobs, desktopCall, desktopId, DESKTOP_OFFLINE, drivingRoles, latestOrigin, linkForToken, linkSeenRecently, pruneJobs, RESULT_TOO_LARGE, sha256, TYPE_TEXT_ERROR, writeResults } from "@/lib/teams/desktopJobs";

const linkA = { id: "la", userId: "u1" };
const ACTIVE = [desktopId("run1", "Browser"), desktopId("run1", "R")];
const addLink = (id: string, userId = "u1", extra: Row = {}) => links.set(id, { id, userId, tokenHash: `h${id}`, driving: "[]", revokedAt: null, lastSeenAt: new Date(), ...extra });
const fast = { timeoutMs: 60, stepMs: 5 };

beforeEach(() => {
  jobs.clear();
  links.clear();
  seq = 0;
  addLink("la");
  addLink("lb");
});
const queuedJob = (id: string, over: Row = {}) => jobs.set(id, { id, userId: "u1", runId: "run1", role: "R", op: "wait", input: "{}", state: "queued", linkId: null, result: null, createdAt: new Date(1000 + jobs.size), expiresAt: new Date(Date.now() + 60_000), ...over });

describe("desktopJobs", () => {
  it("a job is claimed once, and only the claiming link can answer it", async () => {
    const call = desktopCall("u1", "run1", "Browser", "snapshot", {}, { timeoutMs: 2000, stepMs: 5 });
    await vi.waitFor(() => expect(jobs.size).toBe(1));
    const first = await claimJobs(linkA, ACTIVE);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ runId: "run1", role: "Browser", op: "snapshot", input: {} });
    expect(await claimJobs(linkA, ACTIVE)).toHaveLength(0);
    expect(await claimJobs({ id: "lb", userId: "u1" }, ACTIVE)).toHaveLength(0);

    // Another link of the same user did not claim it: its answer matches nothing.
    expect(await writeResults({ id: "lb", userId: "u1" }, [{ jobId: first[0].id, ok: true, value: "nope" }])).toBe(0);
    expect(await writeResults(linkA, [{ jobId: first[0].id, ok: true, value: { url: "https://example.com" } }])).toBe(1);
    expect(await call).toBe('{"url":"https://example.com"}');
    // A repeated answer is ignored.
    expect(await writeResults(linkA, [{ jobId: first[0].id, ok: true, value: "again" }])).toBe(0);
  });

  it("a failed job comes back as an error line", async () => {
    const call = desktopCall("u1", "run1", "Browser", "click", { ref: "e1" }, { timeoutMs: 2000, stepMs: 5 });
    await vi.waitFor(() => expect(jobs.size).toBe(1));
    const [j] = await claimJobs(linkA, ACTIVE);
    await writeResults(linkA, [{ jobId: j.id, ok: false, error: "No such element" }]);
    expect(await call).toBe("Error: No such element");
  });

  it("an unanswered job expires, and a late result is ignored", async () => {
    expect(await desktopCall("u1", "run1", "Browser", "snapshot", {}, fast)).toBe(DESKTOP_OFFLINE);
    const [j] = [...jobs.values()];
    expect(j.state).toBe("expired");
    expect(await claimJobs(linkA, ACTIVE)).toHaveLength(0);
    j.state = "claimed";
    j.linkId = "la";
    expect(await writeResults(linkA, [{ jobId: j.id, ok: true, value: "late" }], Date.now() + 10_000)).toBe(0);
    expect(j.state).toBe("claimed");
  });

  it("a claimed job whose bridge dies expires too", async () => {
    const call = desktopCall("u1", "run1", "Browser", "snapshot", {}, fast);
    await vi.waitFor(() => expect(jobs.size).toBe(1));
    await claimJobs(linkA, ACTIVE);
    expect(await call).toBe(DESKTOP_OFFLINE);
    expect([...jobs.values()][0].state).toBe("expired");
  });

  it("another user's link cannot claim or answer the job", async () => {
    const call = desktopCall("u1", "run1", "Browser", "snapshot", {}, fast);
    await vi.waitFor(() => expect(jobs.size).toBe(1));
    expect(await claimJobs({ id: "lx", userId: "u2" }, ACTIVE)).toHaveLength(0);
    const [j] = [...jobs.values()];
    j.state = "claimed";
    j.linkId = "lx";
    expect(await writeResults({ id: "lx", userId: "u2" }, [{ jobId: j.id, ok: true, value: "x" }])).toBe(0);
    await call;
  });

  it("claims at most four jobs, oldest first", async () => {
    for (let i = 0; i < 6; i++) jobs.set(`q${i}`, { id: `q${i}`, userId: "u1", runId: "run1", role: "R", op: "wait", input: "{}", state: "queued", linkId: null, result: null, createdAt: new Date(1000 + i), expiresAt: new Date(Date.now() + 60_000) });
    const got = await claimJobs(linkA, ACTIVE);
    expect(got.map((g) => g.id)).toEqual(["q0", "q1", "q2", "q3"]);
  });

  it("a revoked or unknown token gets no link", async () => {
    links.set("la", { id: "la", userId: "u1", tokenHash: sha256("tok-a"), driving: "[]", revokedAt: null });
    expect(await linkForToken("tok-a")).toMatchObject({ id: "la", userId: "u1" });
    expect(await linkForToken("other")).toBeNull();
    expect(await linkForToken("")).toBeNull();
    links.get("la")!.revokedAt = new Date();
    expect(await linkForToken("tok-a")).toBeNull();
  });

  it("two expired jobs in a row mean the bridge is offline", async () => {
    await desktopCall("u1", "run1", "Browser", "snapshot", {}, fast);
    expect(await bridgeOffline("u1", "run1", "Browser")).toBe(false);
    await desktopCall("u1", "run1", "Browser", "snapshot", {}, fast);
    expect(await bridgeOffline("u1", "run1", "Browser")).toBe(true);
    expect(await bridgeOffline("u1", "run1", "Other")).toBe(false);
  });

  it("a recent poll counts as seen, and the driving list names the role", async () => {
    const id = desktopId("run1", "Browser");
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    links.set("la", { id: "la", userId: "u1", tokenHash: "h", driving: JSON.stringify([id]), revokedAt: null, lastSeenAt: new Date() });
    expect(await linkSeenRecently("u1")).toBe(true);
    expect(await linkSeenRecently("u2")).toBe(false);
    expect([...(await drivingRoles("u1", "run1", ["Browser", "Other"]))]).toEqual(["Browser"]);
    links.get("la")!.lastSeenAt = new Date(Date.now() - 120_000);
    links.get("lb")!.lastSeenAt = new Date(Date.now() - 120_000);
    expect(await linkSeenRecently("u1")).toBe(false);
    links.get("la")!.lastSeenAt = new Date(Date.now() - 80_000); // still fresh: the bridge idles for 20 s, the window is 90 s
    expect(await linkSeenRecently("u1")).toBe(true);
    links.get("la")!.lastSeenAt = new Date(Date.now() - 120_000);
    expect((await drivingRoles("u1", "run1", ["Browser"])).size).toBe(0);
  });

  it("a revoked token cannot claim, even in the middle of a long poll", async () => {
    queuedJob("q1");
    links.get("la")!.revokedAt = new Date(); // revoked after the poll began
    expect(await claimJobs(linkA, ACTIVE)).toHaveLength(0);
    expect(jobs.get("q1")!.state).toBe("queued");
  });

  it("claims only jobs of the active desktops (a cancelled or ended run's jobs stay queued)", async () => {
    queuedJob("q1", { runId: "ended" });
    queuedJob("q2", { runId: "run1", role: "Other" });
    queuedJob("q3");
    expect((await claimJobs(linkA, ACTIVE)).map((j) => j.id)).toEqual(["q3"]);
    expect(jobs.get("q1")!.state).toBe("queued");
    expect(await claimJobs(linkA, [])).toHaveLength(0);
  });

  it("once a live link has a desktop's jobs, a second link does not split them; a dead link does not hold them", async () => {
    queuedJob("q1");
    expect(await claimJobs(linkA, ACTIVE)).toHaveLength(1);
    queuedJob("q2");
    expect(await claimJobs({ id: "lb", userId: "u1" }, ACTIVE)).toHaveLength(0);
    expect((await claimJobs(linkA, ACTIVE)).map((j) => j.id)).toEqual(["q2"]);
    queuedJob("q3");
    links.get("la")!.lastSeenAt = new Date(Date.now() - 120_000);
    expect((await claimJobs({ id: "lb", userId: "u1" }, ACTIVE)).map((j) => j.id)).toEqual(["q3"]);
  });

  it("finished and expired jobs older than an hour are deleted, newer ones and queued ones are kept", async () => {
    const old = new Date(Date.now() - 2 * 3_600_000);
    queuedJob("done-old", { state: "done", createdAt: old });
    queuedJob("exp-old", { state: "expired", createdAt: old });
    queuedJob("done-new", { state: "done", createdAt: new Date() });
    queuedJob("queued-old", { createdAt: old });
    queuedJob("other-user", { state: "done", createdAt: old, userId: "u2" });
    expect(await pruneJobs("u1")).toBe(2);
    expect([...jobs.keys()].sort()).toEqual(["done-new", "other-user", "queued-old"]);
  });

  it("a JSON result over the size cap becomes an error instead of being cut mid-way; plain text is cut", async () => {
    queuedJob("big", { state: "claimed", linkId: "la" });
    queuedJob("txt", { state: "claimed", linkId: "la" });
    const huge = "x".repeat(2_100_000);
    await writeResults(linkA, [{ jobId: "big", ok: true, value: { base64: huge } }, { jobId: "txt", ok: true, value: huge }]);
    expect(jobs.get("big")).toMatchObject({ state: "failed", result: RESULT_TOO_LARGE });
    expect(jobs.get("txt")!.state).toBe("done");
    expect(jobs.get("txt")!.result).toHaveLength(2_000_000);
  });

  it("the latest origin is the origin of the newest done job that reports one", async () => {
    expect(await latestOrigin("u1", "run1", "R")).toBeNull();
    queuedJob("a", { state: "done", result: JSON.stringify({ url: "https://a.test/x", origin: "https://a.test" }) });
    queuedJob("b", { state: "done", result: "click done" });
    expect(await latestOrigin("u1", "run1", "R")).toBe("https://a.test");
    queuedJob("c", { state: "done", result: JSON.stringify({ origin: "" }) });
    expect(await latestOrigin("u1", "run1", "R")).toBe(""); // no page: not a known site
    queuedJob("d", { state: "failed", result: JSON.stringify({ origin: "https://z.test" }) });
    expect(await latestOrigin("u1", "run1", "R")).toBe("");
  });

  it("the latest origin never loads a screenshot result (megabytes of base64)", async () => {
    queuedJob("a", { op: "wait", state: "done", result: JSON.stringify({ origin: "https://a.test" }) });
    queuedJob("shot", { op: "screenshot", state: "done", result: JSON.stringify({ base64: "x".repeat(1000), origin: "https://shot.test" }) });
    expect(await latestOrigin("u1", "run1", "R")).toBe("https://a.test");
  });

  it("typed text with a line break or control character is refused before a job is made", async () => {
    for (const text of ["a\nb", "a\rb", "a\tb", "a\u0000b", "a\u007fb"]) expect(await desktopCall("u1", "run1", "R", "type", { ref: "e1", name: "Q", text }, fast)).toBe(`Error: ${TYPE_TEXT_ERROR}`);
    expect(jobs.size).toBe(0);
  });

  it("the bridge long-polls only while a desktop run is running or queued, not while it waits for the user", async () => {
    const cfg = JSON.stringify({ goal: "g", lead: { model: "m", instructions: "" }, workers: [{ name: "Browser", model: "m", instructions: "", tools: [], mcpTools: [], apps: [], autoAllow: [], desktop: true, sites: [] }] });
    for (const [state, live] of [["running", true], ["queued", true], ["waiting", false], ["paused", false]] as const) {
      runs = [{ id: "r1", state, config: cfg }];
      const a = await activeDesktops("u1");
      expect(a.live, state).toBe(live);
      expect(a.active, state).toEqual([desktopId("r1", "Browser")]); // the desktop is kept in every one of these
    }
    runs = [];
  });
});
