import { describe, it, expect, vi, beforeEach } from "vitest";

// In-memory DesktopJob and BridgeLink: just the calls desktopJobs.ts makes.
type Row = Record<string, any>;
const jobs = new Map<string, Row>();
const links = new Map<string, Row>();
let seq = 0;
const matches = (r: Row, where: Row): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("in" in v) return v.in.includes(r[k]);
      if ("gt" in v) return r[k] > v.gt;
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
    },
    bridgeLink: {
      findUnique: vi.fn(async ({ where }: any) => [...links.values()].find((l) => l.tokenHash === where.tokenHash) ?? null),
      findFirst: vi.fn(async ({ where }: any) => [...links.values()].find((l) => matches(l, where)) ?? null),
      findMany: vi.fn(async ({ where }: any) => [...links.values()].filter((l) => matches(l, where))),
    },
  };
  return { prisma };
});

import { bridgeOffline, claimJobs, desktopCall, desktopId, DESKTOP_OFFLINE, drivingRoles, linkForToken, linkSeenRecently, sha256, writeResults } from "@/lib/teams/desktopJobs";

const linkA = { id: "la", userId: "u1" };
const fast = { timeoutMs: 60, stepMs: 5 };

beforeEach(() => {
  jobs.clear();
  links.clear();
  seq = 0;
});

describe("desktopJobs", () => {
  it("a job is claimed once, and only the claiming link can answer it", async () => {
    const call = desktopCall("u1", "run1", "Browser", "snapshot", {}, { timeoutMs: 2000, stepMs: 5 });
    await vi.waitFor(() => expect(jobs.size).toBe(1));
    const first = await claimJobs(linkA);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ runId: "run1", role: "Browser", op: "snapshot", input: {} });
    expect(await claimJobs(linkA)).toHaveLength(0);
    expect(await claimJobs({ id: "lb", userId: "u1" })).toHaveLength(0);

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
    const [j] = await claimJobs(linkA);
    await writeResults(linkA, [{ jobId: j.id, ok: false, error: "No such element" }]);
    expect(await call).toBe("Error: No such element");
  });

  it("an unanswered job expires, and a late result is ignored", async () => {
    expect(await desktopCall("u1", "run1", "Browser", "snapshot", {}, fast)).toBe(DESKTOP_OFFLINE);
    const [j] = [...jobs.values()];
    expect(j.state).toBe("expired");
    expect(await claimJobs(linkA)).toHaveLength(0);
    j.state = "claimed";
    j.linkId = "la";
    expect(await writeResults(linkA, [{ jobId: j.id, ok: true, value: "late" }], Date.now() + 10_000)).toBe(0);
    expect(j.state).toBe("claimed");
  });

  it("a claimed job whose bridge dies expires too", async () => {
    const call = desktopCall("u1", "run1", "Browser", "snapshot", {}, fast);
    await vi.waitFor(() => expect(jobs.size).toBe(1));
    await claimJobs(linkA);
    expect(await call).toBe(DESKTOP_OFFLINE);
    expect([...jobs.values()][0].state).toBe("expired");
  });

  it("another user's link cannot claim or answer the job", async () => {
    const call = desktopCall("u1", "run1", "Browser", "snapshot", {}, fast);
    await vi.waitFor(() => expect(jobs.size).toBe(1));
    expect(await claimJobs({ id: "lx", userId: "u2" })).toHaveLength(0);
    const [j] = [...jobs.values()];
    j.state = "claimed";
    j.linkId = "lx";
    expect(await writeResults({ id: "lx", userId: "u2" }, [{ jobId: j.id, ok: true, value: "x" }])).toBe(0);
    await call;
  });

  it("claims at most four jobs, oldest first", async () => {
    for (let i = 0; i < 6; i++) jobs.set(`q${i}`, { id: `q${i}`, userId: "u1", runId: "run1", role: "R", op: "wait", input: "{}", state: "queued", linkId: null, result: null, createdAt: new Date(1000 + i), expiresAt: new Date(Date.now() + 60_000) });
    const got = await claimJobs(linkA);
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
    expect(await linkSeenRecently("u1")).toBe(false);
    expect((await drivingRoles("u1", "run1", ["Browser"])).size).toBe(0);
  });
});
