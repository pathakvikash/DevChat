import { describe, it, expect, vi, beforeEach } from "vitest";

// Start: what the run is made of (chats, board, run row) and what stops it before any of that exists.
const created: { conversations: any[]; messages: any[]; tables: any[]; runs: any[]; deleted: any[] } = { conversations: [], messages: [], tables: [], runs: [], deleted: [] };
let team: any = null;
let running: any = null;
let oldRuns: any[] = [];
vi.mock("@/lib/db", () => {
  const prisma: any = {
    team: { findFirst: vi.fn(async () => team) },
    teamRun: {
      updateMany: vi.fn(async () => ({ count: 0 })),
      findFirst: vi.fn(async () => running),
      count: vi.fn(async () => 2),
      findMany: vi.fn(async () => oldRuns),
      create: vi.fn(async ({ data }: any) => (created.runs.push(data), { id: "run1", ...data })),
      deleteMany: vi.fn(async ({ where }: any) => (created.deleted.push(["run", where.id.in]), { count: where.id.in.length })),
    },
    conversation: {
      create: vi.fn(async ({ data }: any) => (created.conversations.push(data), { id: `c${created.conversations.length}` })),
      deleteMany: vi.fn(async ({ where }: any) => (created.deleted.push(["conversation", where.id.in ?? where.id]), { count: 1 })),
    },
    message: { create: vi.fn(async ({ data }: any) => (created.messages.push(data), data)) },
    desktopJob: { deleteMany: vi.fn(async ({ where }: { where: { runId: { in: string[] } } }) => (created.deleted.push(["desktopJobs", where.runId.in]), { count: 1 })) },
    dataTable: {
      create: vi.fn(async ({ data }: any) => (created.tables.push(data), { id: "table1" })),
      deleteMany: vi.fn(async ({ where }: any) => (created.deleted.push(["table", where.id.in ?? where.id]), { count: 1 })),
    },
  };
  return { prisma };
});
vi.mock("@/lib/hostAccess", () => ({ canUseHostTools: vi.fn(async () => true), HOST_TOOLS_REFUSED: "This is only available to the server's owner." }));
vi.mock("@/lib/apps/registry", () => ({ listApps: vi.fn(async () => [{ id: "shop" }]) }));
vi.mock("@/lib/workflows/cards/agent", async (orig) => ({
  ...(await orig<object>()),
  resolveAgentModel: vi.fn(async (_u: string, id: string) => {
    if (id === "mock/notools") return { id, name: "No Tools", supportsTools: false };
    return { id, name: id, supportsTools: true };
  }),
}));

const linkSeen = vi.hoisted(() => vi.fn(async (..._a: unknown[]) => true));
vi.mock("@/lib/teams/desktopJobs", async (orig) => ({ ...(await orig<object>()), linkSeenRecently: linkSeen }));

import { DESKTOP_NOT_LINKED, startTeamRun } from "@/lib/teams/runner";
import { templateConfig } from "@/lib/teams/templates";

const saved = (over: Record<string, unknown> = {}) => ({ id: "team1", userId: "u1", name: "Brief team", config: JSON.stringify({ ...templateConfig("research-brief", "mock/team"), ...over }) });

beforeEach(() => {
  created.conversations = [];
  created.messages = [];
  created.tables = [];
  created.runs = [];
  created.deleted = [];
  team = saved();
  running = null;
  oldRuns = [];
  process.env.AUTH_SECRET = "test-secret"; // the templates' researchers use fetchUrl, which can stop for an answer
});

describe("startTeamRun", () => {
  it("makes the lead chat, one worker chat per role under it, the board and the run", async () => {
    expect(await startTeamRun("u1", "team1")).toEqual({ ok: true, runId: "run1" });
    expect(created.conversations.map((c) => [c.kind, c.parentId ?? null, c.model])).toEqual([
      ["team-lead", null, "mock/team"],
      ["team-worker", "c1", "mock/team"],
      ["team-worker", "c1", "mock/team"],
    ]);
    expect(created.conversations.map((c) => c.title)).toEqual(["Brief team · lead", "Brief team · Researcher A", "Brief team · Researcher B"]);
    expect(created.tables[0]).toMatchObject({ userId: "u1", name: "Team · Brief team · 3" });
    expect(JSON.parse(created.tables[0].columns).map((c: any) => c.key)).toEqual(["title", "brief", "role", "output"]);
    // The goal is the lead's first message.
    expect(created.messages).toHaveLength(1);
    expect(created.messages[0]).toMatchObject({ conversationId: "c1", role: "user" });
    expect(created.messages[0].content).toContain("Research the topic");
    // The run: lead ready, workers idle, the board and the lead chat recorded.
    const run = created.runs[0];
    expect(run).toMatchObject({ teamId: "team1", userId: "u1", state: "running", leadConversationId: "c1", tableId: "table1" });
    expect(JSON.parse(run.agents)).toEqual({
      lead: { conversationId: "c1", status: "ready", tokens: 0 },
      "Researcher A": { conversationId: "c2", status: "idle", tokens: 0 },
      "Researcher B": { conversationId: "c3", status: "idle", tokens: 0 },
    });
  });

  it("keeps the 20 newest runs: older ones go with their chats and boards", async () => {
    oldRuns = [{ id: "old1", leadConversationId: "oldc", tableId: "oldt" }];
    await startTeamRun("u1", "team1");
    expect(created.deleted).toContainEqual(["conversation", ["oldc"]]);
    expect(created.deleted).toContainEqual(["table", ["oldt"]]);
    expect(created.deleted).toContainEqual(["run", ["old1"]]);
    expect(created.deleted).toContainEqual(["desktopJobs", ["old1"]]); // a deleted run takes its desktop jobs with it
  });

  it("refuses before creating anything: unknown team, a second running team, a model without tools, a browser model, approvals without AUTH_SECRET, an unapproved app", async () => {
    team = null;
    expect(await startTeamRun("u1", "nope")).toMatchObject({ ok: false, status: 404 });

    team = saved();
    running = { id: "other" };
    expect(await startTeamRun("u1", "team1")).toMatchObject({ ok: false, status: 429, runId: "other" });
    running = null;

    team = saved({ lead: { model: "mock/notools", instructions: "" } });
    expect(await startTeamRun("u1", "team1")).toMatchObject({ ok: false, status: 400, error: expect.stringMatching(/^Lead: .*can't use tools/) });

    // The editor refuses a browser-run model at save; a config edited behind its back reads as damaged and is stopped at start.
    team = saved({ lead: { model: "claude-code/opus", instructions: "" } });
    expect(await startTeamRun("u1", "team1")).toMatchObject({ ok: false, status: 400, error: expect.stringMatching(/damaged/) });

    // fetchUrl can stop for an answer, and an answer can't be checked without the secret.
    delete process.env.AUTH_SECRET;
    team = saved();
    expect(await startTeamRun("u1", "team1")).toMatchObject({ ok: false, status: 400, error: expect.stringMatching(/AUTH_SECRET/) });
    expect(created.conversations).toEqual([]);
    process.env.AUTH_SECRET = "test-secret";
    team = saved({ workers: [{ ...templateConfig("research-brief", "mock/team")!.workers[0], apps: ["unknown"] }] });
    expect(await startTeamRun("u1", "team1")).toMatchObject({ ok: false, status: 400, error: expect.stringMatching(/"unknown" is not approved/) });
    expect(created.conversations).toEqual([]);
  });

  it("refuses a desktop team unless a bridge link was seen in the last minute", async () => {
    const [first, ...rest] = templateConfig("research-brief", "mock/team")!.workers;
    team = saved({ workers: [{ ...first, desktop: true, sites: ["https://example.com"] }, ...rest] });
    linkSeen.mockResolvedValue(false);
    expect(await startTeamRun("u1", "team1")).toMatchObject({ ok: false, status: 400, error: DESKTOP_NOT_LINKED });
    expect(created.conversations).toEqual([]);
    linkSeen.mockResolvedValue(true);
    expect(await startTeamRun("u1", "team1")).toEqual({ ok: true, runId: "run1" });
    // A team with no desktop role never asks.
    linkSeen.mockClear();
    team = saved();
    await startTeamRun("u1", "team1");
    expect(linkSeen).not.toHaveBeenCalled();
  });
});
