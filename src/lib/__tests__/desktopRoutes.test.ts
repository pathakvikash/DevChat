import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// The poll route and the links route: the body limit, the hand-back that must not start a second loop, claims, and re-linking.
const afters = vi.hoisted(() => [] as (() => unknown)[]);
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), after: (fn: () => unknown) => void afters.push(fn) }));

const db = vi.hoisted(() => ({ updated: [] as { where: unknown; data: { revokedAt: unknown } }[] }));
vi.mock("@/lib/db", () => {
  const prisma = {
    bridgeLink: {
      updateMany: vi.fn(async (a: { where: unknown; data: { revokedAt: unknown } }) => (db.updated.push(a), { count: 1 })),
      count: vi.fn(async () => 0),
      create: vi.fn(async ({ data }: { data: { name: string } }) => ({ id: "new", name: data.name, createdAt: new Date() })),
    },
    teamRun: { findMany: vi.fn(async () => []) },
  };
  return { prisma };
});
vi.mock("@/lib/workflows/http", () => ({ withUser: async (fn: (u: string) => Promise<Response>) => fn("u1") }));

const dj = vi.hoisted(() => ({
  linkForToken: vi.fn(async (t: string) => (t === "good" ? { id: "la", userId: "u1", driving: ["d1"] } : null)),
  writeResults: vi.fn(async () => 0),
  pruneJobs: vi.fn(async () => 0),
  activeDesktops: vi.fn(async () => ({ active: ["d1"], live: false, roles: [] })),
  claimJobs: vi.fn(async (..._a: unknown[]) => [] as unknown[]),
}));
vi.mock("@/lib/teams/desktopJobs", async (orig) => ({ ...(await orig<object>()), ...dj }));
const hb = vi.hoisted(() => ({ handBackDesktop: vi.fn(async (..._a: unknown[]) => false), roleOfDesktop: vi.fn(async () => ({ runId: "run1", role: "Browser" })) }));
vi.mock("@/lib/teams/desktopHandBack", () => hb);
const rn = vi.hoisted(() => ({ advanceTeamRun: vi.fn(async (..._a: unknown[]) => {}), claimQueuedRun: vi.fn(async () => false) }));
vi.mock("@/lib/teams/runner", () => rn);

import { POST as poll } from "@/app/api/bridge/poll/route";
import { POST as makeLink } from "@/app/api/bridge/links/route";

const pollReq = (body: unknown, headers: Record<string, string> = {}) =>
  new NextRequest("http://localhost/api/bridge/poll", { method: "POST", headers: { authorization: "Bearer good", "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

beforeEach(() => {
  afters.length = 0;
  db.updated = [];
  vi.clearAllMocks();
  hb.handBackDesktop.mockResolvedValue(false);
});

describe("POST /api/bridge/poll", () => {
  it("refuses a body over 3 MB by its declared length before reading it", async () => {
    const res = await poll(pollReq({ results: [], desktops: [] }, { "content-length": "3000001" }));
    expect(res.status).toBe(413);
    expect(dj.writeResults).not.toHaveBeenCalled();
    expect((await poll(pollReq({ results: [], desktops: [] }))).status).toBe(200);
  });

  it("a hand back starts a loop only when it moved a waiting run back to running", async () => {
    const handed = { results: [], desktops: [{ id: "d1", driving: false }] };
    hb.handBackDesktop.mockResolvedValue(false); // the run was running: its own loop sees the answer
    expect((await poll(pollReq(handed))).status).toBe(200);
    expect(afters).toHaveLength(0);
    hb.handBackDesktop.mockResolvedValue(true);
    await poll(pollReq(handed));
    expect(afters).toHaveLength(1);
    await afters[0]();
    expect(rn.advanceTeamRun).toHaveBeenCalledTimes(1);
    expect(rn.advanceTeamRun).toHaveBeenCalledWith("run1");
  });

  it("tells a hand back from driving that lapsed: only an explicit handedBack:true is explicit (fails closed)", async () => {
    await poll(pollReq({ results: [], desktops: [{ id: "d1", driving: false, handedBack: true }] }));
    expect(hb.handBackDesktop).toHaveBeenLastCalledWith("u1", "run1", "Browser", true);
    await poll(pollReq({ results: [], desktops: [{ id: "d1", driving: false }] }));
    expect(hb.handBackDesktop).toHaveBeenLastCalledWith("u1", "run1", "Browser", false);
    await poll(pollReq({ results: [], desktops: [{ id: "d1", driving: false, handedBack: false }] }));
    expect(hb.handBackDesktop).toHaveBeenLastCalledWith("u1", "run1", "Browser", false);
  });

  it("claims only from the active desktops it answers with, prunes old jobs, and an unknown token gets 401", async () => {
    await poll(pollReq({ results: [], desktops: [] }));
    expect(dj.claimJobs).toHaveBeenCalledWith({ id: "la", userId: "u1", driving: ["d1"] }, ["d1"]);
    expect(dj.pruneJobs).toHaveBeenCalledWith("u1");
    expect((await poll(pollReq({}, { authorization: "Bearer nope" }))).status).toBe(401);
  });
});

describe("POST /api/bridge/links", () => {
  it("a new link revokes the user's older active links of the same name first", async () => {
    const res = await makeLink(new NextRequest("http://localhost/api/bridge/links", { method: "POST", body: JSON.stringify({ name: "Laptop" }) }));
    expect(res.status).toBe(201);
    expect(db.updated).toHaveLength(1);
    expect(db.updated[0].where).toEqual({ userId: "u1", name: "Laptop", revokedAt: null });
    expect(db.updated[0].data.revokedAt).toBeInstanceOf(Date);
  });
});
