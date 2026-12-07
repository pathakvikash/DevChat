import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// In-memory TeamRun, board and queue: just the calls the runner makes.
const runs = new Map<string, any>();
const rows = new Map<string, { id: string; tableId: string; status: string; data: string }>();
const lastReply = new Map<string, string>(); // conversation id -> parts JSON of its last assistant message
let queued: string[] = []; // conversation ids with an undelivered queued message
const matches = (r: any, where: Record<string, any>) =>
  Object.entries(where).every(([k, v]) => {
    if (v && typeof v === "object" && !(v instanceof Date)) {
      if ("lt" in v) return r[k] < v.lt;
      if ("in" in v) return v.in.includes(r[k]);
      if ("not" in v) return r[k] !== v.not;
    }
    return r[k] === v;
  });
vi.mock("@/lib/db", () => {
  const prisma: any = {
    teamRun: {
      findUnique: vi.fn(async ({ where }: any) => (runs.has(where.id) ? { ...runs.get(where.id) } : null)),
      findFirst: vi.fn(async ({ where }: any) => [...runs.values()].find((r) => matches(r, where)) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of runs.values()) {
          if (!matches(r, where)) continue;
          for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === "object" && "increment" in (v as object) ? r[k] + (v as any).increment : v;
          count++;
        }
        return { count };
      }),
    },
    dataTableRow: {
      findMany: vi.fn(async ({ where }: any) => [...rows.values()].filter((r) => matches(r, where))),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of rows.values()) if (matches(r, where)) (Object.assign(r, data), count++);
        return { count };
      }),
    },
    message: { findFirst: vi.fn(async ({ where }: any) => (lastReply.has(where.conversationId) ? { parts: lastReply.get(where.conversationId) } : null)) },
    queuedMessage: {
      findMany: vi.fn(async ({ where }: any) => queued.filter((c) => where.conversationId.in.includes(c)).map((conversationId) => ({ conversationId }))),
    },
  };
  return { prisma };
});
vi.mock("@/lib/hostAccess", () => ({ canUseHostTools: vi.fn(async () => true), HOST_TOOLS_REFUSED: "This is only available to the server's owner." }));

// The desktop checks read their own tables; these tests set what they answer.
const dj = vi.hoisted(() => ({
  drivingRoles: vi.fn(async (..._a: unknown[]) => new Set<string>()),
  bridgeOffline: vi.fn(async (..._a: unknown[]) => false),
}));
vi.mock("@/lib/teams/desktopJobs", async (orig) => ({ ...(await orig<object>()), ...dj }));

import { BRIDGE_OFFLINE_ERROR, DRIVING_WAIT_MS, advanceTeamRun, cancelTeamRun, claimQueuedRun, pickReady, resetTeamShutdownForTests, resumeTeamRun, roleTools, sweepTeamOrphans, type Agents, type TeamRunnerDeps, type TurnInput, type TurnResult } from "@/lib/teams/runner";
import { parseTeamConfig, type TeamConfig } from "@/lib/teams/config";
import { helperTools } from "@/lib/chat/subAgent";
import { tool, type Tool } from "ai";
import { z } from "zod";

const worker = (name: string) => ({ name, model: "mock/team", instructions: "do it", tools: [] });
const configOf = (over: Record<string, unknown> = {}, workers = ["A", "B", "C"]): TeamConfig => {
  const r = parseTeamConfig({ goal: "g", lead: { model: "mock/team" }, workers: workers.map(worker), maxParallel: 2, ...over });
  if ("error" in r) throw new Error(r.error);
  return r.config;
};
const usage = (n = 10) => ({ inputTokens: n, outputTokens: n });

function seedRun(config: TeamConfig, over: Record<string, unknown> = {}, agentOver: Record<string, Partial<Agents[string]>> = {}) {
  const agents: Agents = { lead: { conversationId: "c-lead", status: "idle", tokens: 0 } };
  for (const w of config.workers) agents[w.name] = { conversationId: `c-${w.name}`, status: "idle", tokens: 0 };
  for (const [k, v] of Object.entries(agentOver)) agents[k] = { ...agents[k], ...v };
  runs.set("run1", {
    id: "run1",
    teamId: "team1",
    userId: "u1",
    state: "running",
    config: JSON.stringify(config),
    leadConversationId: "c-lead",
    tableId: "t1",
    agents: JSON.stringify(agents),
    summary: null,
    error: null,
    inputTokens: 0,
    outputTokens: 0,
    activeMs: 0,
    attempt: 0,
    heartbeatAt: new Date(),
    startedAt: new Date(),
    endedAt: null,
    ...over,
  });
  return "run1";
}
const task = (id: string, role: string, status = "todo") => rows.set(id, { id, tableId: "t1", status, data: JSON.stringify({ title: id, brief: "b", role }) });
const run = () => runs.get("run1");
const agentsOf = (): Agents => JSON.parse(run().agents);
const done = (id: string) => (rows.get(id)!.status = "done");

/** A worker that finishes every open task it owns; a lead that finishes the run once nothing is open. */
const scripted = (over: Partial<TeamRunnerDeps> & { onTurn?: (i: TurnInput) => Promise<TurnResult | void> } = {}): TeamRunnerDeps => ({
  runTurn:
    over.runTurn ??
    (async (i) => {
      const custom = await over.onTurn?.(i);
      if (custom) return custom;
      if (i.role === "lead") return { status: "done", usage: usage(), finished: "all done" };
      for (const r of rows.values()) if (JSON.parse(r.data).role === i.role && r.status !== "done") r.status = "done";
      return { status: "done", usage: usage() };
    }),
});

beforeEach(() => {
  runs.clear();
  rows.clear();
  lastReply.clear();
  queued = [];
  resetTeamShutdownForTests();
  delete process.env.VERCEL;
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.VERCEL;
});

describe("advanceTeamRun", () => {
  it("never runs more than maxParallel turns at once, and ends with the lead's summary", async () => {
    const id = seedRun(configOf({ maxParallel: 2 }));
    for (const [t, r] of [["t1", "A"], ["t2", "B"], ["t3", "C"]]) task(t, r);
    let now = 0;
    let peak = 0;
    await advanceTeamRun(id, scripted({
      onTurn: async (i) => {
        now++;
        peak = Math.max(peak, now);
        await new Promise((r) => setTimeout(r, 15));
        now--;
        void i;
      },
    }));
    expect(peak).toBe(2);
    expect(run()).toMatchObject({ state: "succeeded", summary: "all done" });
    expect(run().endedAt).toBeInstanceOf(Date);
    // Tokens are counted per agent and for the run: 3 worker turns and 1 lead turn at 20 each.
    expect(run().inputTokens + run().outputTokens).toBe(80);
    expect([...rows.values()].every((r) => r.status === "done")).toBe(true);
  });

  it("runs local models one at a time, next to a hosted lead", async () => {
    const config = configOf({ maxParallel: 3 }, ["A", "B"]);
    config.workers[0].model = "ollama/llama3";
    config.workers[1].model = "ollama/qwen";
    const id = seedRun(config, {}, { lead: { status: "ready" } });
    task("t1", "A");
    task("t2", "B");
    let local = 0;
    let peakLocal = 0;
    let peakAll = 0;
    let all = 0;
    await advanceTeamRun(id, scripted({
      onTurn: async (i) => {
        all++;
        if (i.role !== "lead") local++;
        peakLocal = Math.max(peakLocal, local);
        peakAll = Math.max(peakAll, all);
        await new Promise((r) => setTimeout(r, 10));
        all--;
        if (i.role !== "lead") local--;
      },
    }));
    expect(peakLocal).toBe(1);
    expect(peakAll).toBe(2); // the lead and one local model together
    expect(run().state).toBe("succeeded");
  });

  it("pauses at the budget with 'Budget reached' and Resume needs a raise", async () => {
    const config = configOf({ budget: { maxTokens: 1000, maxMinutes: 30 } }, ["A"]);
    const id = seedRun(config, {}, { lead: { status: "ready" } });
    await advanceTeamRun(id, scripted({ runTurn: async () => ({ status: "done", usage: { inputTokens: 300, outputTokens: 300 } }) }));
    // Turn 1 (lead) 600 tokens; the lead is not ready again, so the loop nudges it: turn 2 reaches 1200 and the next check pauses.
    expect(run()).toMatchObject({ state: "paused", error: "Budget reached" });
    expect((await resumeTeamRun("u1", id)).ok).toBe(false);
    const raised = await resumeTeamRun("u1", id, { maxTokens: 5000 });
    expect(raised).toMatchObject({ ok: true });
    expect(run()).toMatchObject({ state: "running", attempt: 1 });
    expect(JSON.parse(run().config).budget.maxTokens).toBe(5000);
    // Never lowered.
    run().state = "paused";
    expect(await resumeTeamRun("u1", id, { maxTokens: 10 })).toMatchObject({ ok: false, status: 400 });
  });

  it("pauses when the active time is over the limit", async () => {
    const id = seedRun(configOf({ budget: { maxTokens: 1_000_000, maxMinutes: 1 } }), { activeMs: 60_000 });
    const runTurn = vi.fn();
    await advanceTeamRun(id, { runTurn });
    expect(runTurn).not.toHaveBeenCalled();
    expect(run()).toMatchObject({ state: "paused", error: "Budget reached" });
  });

  it("cancel stops the turns in flight and the loop never writes over the cancelled state", async () => {
    const id = seedRun(configOf({}, ["A"]), {}, { lead: { status: "ready" } });
    let started!: () => void;
    const inFlight = new Promise<void>((r) => (started = r));
    const loop = advanceTeamRun(id, {
      runTurn: (i) =>
        new Promise<TurnResult>((resolve) => {
          started();
          i.signal.addEventListener("abort", () => resolve({ status: "stopped", usage: usage(5) }));
        }),
    });
    await inFlight;
    expect(await cancelTeamRun("u1", id)).toBe(true);
    await loop;
    expect(run()).toMatchObject({ state: "cancelled" });
    expect(await cancelTeamRun("u1", id)).toBe(false); // already over
    // Someone else's run id is not cancelled either.
    run().state = "running";
    expect(await cancelTeamRun("u2", id)).toBe(false);
    expect(run().state).toBe("running");
  });

  it("fences its writes by attempt: a resumed run is not touched by the older loop", async () => {
    const id = seedRun(configOf({}, ["A"]), {}, { lead: { status: "ready" } });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const inFlight = new Promise<void>((r) => (started = r));
    const loop = advanceTeamRun(id, {
      runTurn: async () => {
        started();
        await gate;
        return { status: "done", usage: usage(), finished: "from the old loop" };
      },
    });
    await inFlight;
    // A Resume elsewhere bumped the attempt.
    run().attempt = 1;
    release();
    await loop;
    expect(run()).toMatchObject({ state: "running", attempt: 1, summary: null });
  });

  it("on Vercel it stops starting turns after 150 s, saves, and waits as queued; a poll claims it once", async () => {
    process.env.VERCEL = "1";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-05T10:00:00Z"));
    const id = seedRun(configOf({}, ["A"]), {}, { lead: { status: "ready" } });
    const turns: string[] = [];
    await advanceTeamRun(id, {
      runTurn: async (i) => {
        turns.push(i.role);
        vi.setSystemTime(Date.now() + 151_000);
        return { status: "done", usage: usage() };
      },
    });
    expect(turns).toEqual(["lead"]); // no second turn started
    expect(run().state).toBe("queued");
    expect(await claimQueuedRun("u1", id)).toBe(true);
    expect(run()).toMatchObject({ state: "running", attempt: 1 });
    expect(await claimQueuedRun("u1", id)).toBe(false); // the second poll loses
    expect(await claimQueuedRun("u2", id)).toBe(false);
  });

  it("a turn that ends on an approval request puts the run in waiting", async () => {
    const id = seedRun(configOf({}, ["A"]), {}, { lead: { status: "ready" } });
    task("t1", "A");
    lastReply.set("c-A", JSON.stringify([{ type: "tool-x", state: "approval-requested", approval: { id: "ap1" } }]));
    await advanceTeamRun(id, { runTurn: async (i) => ({ status: "done", usage: usage(), ...(i.role === "A" ? { waiting: true } : {}) }) });
    expect(run().state).toBe("waiting");
    expect(agentsOf().A.status).toBe("waiting");
    // The task shows as waiting on the board until it is answered.
    expect(rows.get("t1")!.status).toBe("waiting");
  });

  it("an answered approval makes the waiting agent ready again, and its task goes back to doing", async () => {
    const id = seedRun(configOf({}, ["A"]), { state: "running" }, { A: { status: "waiting" } });
    task("t1", "A", "waiting");
    lastReply.set("c-A", JSON.stringify([{ type: "tool-x", state: "approval-responded", approval: { id: "ap1", approved: true } }]));
    const turns: string[] = [];
    await advanceTeamRun(id, { runTurn: async (i) => (turns.push(i.role), { status: "done", usage: usage(), ...(i.role === "lead" ? { finished: "ok" } : {}) }) });
    expect(turns).toContain("A");
    expect(rows.get("t1")!.status).toBe("doing");
  });

  it("fails the run when a turn fails, and when the lead idles through two nudges", async () => {
    const id = seedRun(configOf({}, ["A"]), {}, { lead: { status: "ready" } });
    await advanceTeamRun(id, { runTurn: async () => ({ status: "error", usage: usage(), error: "provider down" }) });
    expect(run()).toMatchObject({ state: "failed", error: "The lead: provider down" });

    runs.clear();
    seedRun(configOf({}, ["A"]), {}, { lead: { status: "ready" } });
    const nudges: boolean[] = [];
    await advanceTeamRun("run1", { runTurn: async (i) => (nudges.push(i.nudge), { status: "done", usage: usage() }) });
    // The brief turn, then two nudged turns, then the run fails.
    expect(nudges).toEqual([false, true, true]);
    expect(run()).toMatchObject({ state: "failed", error: expect.stringMatching(/lead stopped/) });
  });

  it("does nothing for a run that is not running", async () => {
    const id = seedRun(configOf(), { state: "paused" });
    const runTurn = vi.fn();
    await advanceTeamRun(id, { runTurn });
    expect(runTurn).not.toHaveBeenCalled();
  });
});

describe("pickReady", () => {
  const agents = (over: Record<string, Partial<Agents[string]>> = {}): Agents => ({
    lead: { conversationId: "c-lead", status: "idle", tokens: 0, ...over.lead },
    A: { conversationId: "c-A", status: "idle", tokens: 0, ...over.A },
    B: { conversationId: "c-B", status: "idle", tokens: 0, ...over.B },
  });

  it("the lead is ready when it says so or has a queued message; a worker when it has a task or a queued message", async () => {
    expect(await pickReady("t1", agents())).toEqual([]);
    expect(await pickReady("t1", agents({ lead: { status: "ready" } }))).toEqual(["lead"]);
    queued = ["c-lead", "c-B"];
    expect(await pickReady("t1", agents())).toEqual(["lead", "B"]);
    queued = [];
    task("t1", "A");
    task("t2", "", "todo"); // not assigned: nobody is woken
    expect(await pickReady("t1", agents())).toEqual(["A"]);
  });

  it("a worker with a task still doing is ready again after a cut-off, but not when it parked after a turn", async () => {
    task("t1", "A", "doing");
    expect(await pickReady("t1", agents())).toEqual(["A"]);
    expect(await pickReady("t1", agents({ A: { parked: true } }))).toEqual([]);
    // A new task or a message wakes a parked worker.
    task("t2", "A", "todo");
    expect(await pickReady("t1", agents({ A: { parked: true } }))).toEqual(["A"]);
    expect(await pickReady("t1", agents({ A: { status: "running" } }))).toEqual([]);
    expect(await pickReady("t1", agents({ A: { status: "waiting" } }))).toEqual([]);
  });
});

describe("sweep and resume", () => {
  it("a running run with a stale heartbeat becomes interrupted; resuming makes it run again", async () => {
    const id = seedRun(configOf({}, ["A"]), { heartbeatAt: new Date(Date.now() - 120_000) }, { A: { status: "running" } });
    expect(await sweepTeamOrphans("u1")).toBe(1);
    expect(run().state).toBe("interrupted");
    expect(await resumeTeamRun("u1", id)).toMatchObject({ ok: true });
    expect(run()).toMatchObject({ state: "running", attempt: 1 });
    // The cut-off worker is run again.
    expect(agentsOf().A.status).toBe("ready");
    expect(await resumeTeamRun("u1", id)).toMatchObject({ ok: false, status: 409 });
  });

  it("resuming a run that failed on idle nudges gives the lead a clean count", async () => {
    const id = seedRun(configOf({}, ["A"]), { state: "failed", error: "The lead stopped" }, { lead: { status: "idle", nudges: 2 } });
    expect(await resumeTeamRun("u1", id)).toMatchObject({ ok: true });
    expect(agentsOf().lead).toMatchObject({ status: "ready", nudges: 0 });
  });

  it("finish_run while a worker waits for an answer keeps the run waiting, then ends it with that summary", async () => {
    const id = seedRun(configOf({}, ["A"]), {}, { lead: { status: "ready" } });
    task("t1", "A", "doing");
    lastReply.set("c-A", JSON.stringify([{ type: "tool-x", state: "approval-requested", approval: { id: "ap1" } }]));
    await advanceTeamRun(id, { runTurn: async (i) => ({ status: "done", usage: usage(), ...(i.role === "A" ? { waiting: true } : { finished: "All done." }) }) });
    // Lead and worker ran in one batch? The lead goes first; if the worker had not run yet the lead is simply not finished.
    expect(["waiting", "succeeded"]).toContain(run().state);
    if (run().state === "waiting") {
      expect(run().summary).toBe("All done.");
      // Answered: the next loop ends the run with the held summary.
      lastReply.set("c-A", JSON.stringify([{ type: "tool-x", state: "approval-responded", approval: { id: "ap1", approved: false } }]));
      run().state = "running";
      run().attempt = 1;
      await advanceTeamRun(id, { runTurn: async () => ({ status: "done", usage: usage() }) });
      expect(run()).toMatchObject({ state: "succeeded", summary: "All done." });
    }
  });

  it("only one team runs at a time per user", async () => {
    seedRun(configOf(), { state: "running" });
    runs.set("run2", { ...run(), id: "run2", state: "interrupted" });
    expect(await resumeTeamRun("u1", "run2")).toMatchObject({ ok: false, status: 429 });
  });
});

describe("what a role is given", () => {
  const t = (name: string, approval?: boolean): Tool => tool({ description: name, inputSchema: z.object({}), execute: async () => name, ...(approval ? { needsApproval: true } : {}) }) as Tool;
  const built = {
    webSearch: t("webSearch"),
    executeCode: t("executeCode"),
    runAgent: t("runAgent"),
    sendToChat: t("sendToChat"),
    browserReadPage: t("browserReadPage"),
    loadAppTools: t("loadAppTools"),
    mcp_gh_create_issue: t("mcp", true),
    app_shop_order: t("app", true),
    app_other_x: t("other app"),
  };

  it("blocked and unticked tools are stripped, ticked ones kept", () => {
    const got = roleTools(built, { tools: ["webSearch", "executeCode", "runAgent"] }, ["mcp_gh_create_issue", "mcp_gh_unticked"], ["app_shop_order"]);
    expect(Object.keys(got).sort()).toEqual(["app_shop_order", "mcp_gh_create_issue", "webSearch"]);
    // Another app's tool is not offered, and the app loader is never handed out.
    expect(got).not.toHaveProperty("app_other_x");
    expect(got).not.toHaveProperty("loadAppTools");
  });

  it("MCP and app tools keep their approval in a team turn, and lose it in a chat helper", () => {
    const got = roleTools(built, { tools: [] }, ["mcp_gh_create_issue"], ["app_shop_order"]);
    expect(helperTools(got, true, true).mcp_gh_create_issue.needsApproval).toBe(true);
    expect(helperTools(got, true, true).app_shop_order.needsApproval).toBe(true);
    expect(helperTools({ mcp_gh_create_issue: tool({ description: "m", inputSchema: z.object({}), needsApproval: async () => true, execute: async () => "" }) as Tool }).mcp_gh_create_issue.needsApproval).toBeUndefined();
    expect(typeof helperTools({ mcp_gh_create_issue: tool({ description: "m", inputSchema: z.object({}), needsApproval: async () => true, execute: async () => "" }) as Tool }, false, true).mcp_gh_create_issue.needsApproval).toBe("function");
  });
});

describe("agent desktops in the loop", () => {
  const desktopConfig = () => {
    const c = configOf({}, ["A"]);
    c.workers[0].desktop = true;
    return c;
  };
  beforeEach(() => {
    dj.drivingRoles.mockReset().mockResolvedValue(new Set());
    dj.bridgeOffline.mockReset().mockResolvedValue(false);
  });

  it("two expired jobs in a row pause the run with the bridge message, and Resume runs the worker again", async () => {
    const id = seedRun(desktopConfig());
    task("t1", "A");
    dj.bridgeOffline.mockImplementation(async (...a: unknown[]) => a[2] === "A");
    await advanceTeamRun(id, scripted());
    expect(run()).toMatchObject({ state: "paused", error: BRIDGE_OFFLINE_ERROR });
    // Not a report: the worker is ready for Resume and the lead was not woken for it.
    expect(agentsOf().A).toMatchObject({ status: "ready", parked: false });
    expect(agentsOf().lead.status).not.toBe("ready");

    dj.bridgeOffline.mockResolvedValue(false);
    expect(await resumeTeamRun("u1", id)).toMatchObject({ ok: true });
    await advanceTeamRun(id, scripted());
    expect(run().state).toBe("succeeded");
  });

  it("a role that is not a desktop role never asks about the bridge", async () => {
    const id = seedRun(configOf({}, ["A"]));
    task("t1", "A");
    await advanceTeamRun(id, scripted());
    expect(dj.bridgeOffline).not.toHaveBeenCalled();
    expect(dj.drivingRoles).not.toHaveBeenCalled();
    expect(run().state).toBe("succeeded");
  });

  it("pickReady skips an agent whose desktop the user is driving", async () => {
    const agents: Agents = { lead: { conversationId: "c-lead", status: "idle", tokens: 0 }, A: { conversationId: "c-A", status: "idle", tokens: 0 } };
    task("t1", "A");
    expect(await pickReady("t1", agents)).toEqual(["A"]);
    expect(await pickReady("t1", agents, new Set(["A"]))).toEqual([]);
  });

  it("the loop holds a driven agent's work until the user hands the desktop back", async () => {
    vi.useFakeTimers();
    const id = seedRun(desktopConfig());
    task("t1", "A");
    dj.drivingRoles.mockResolvedValueOnce(new Set(["A"])).mockResolvedValue(new Set());
    const turns: string[] = [];
    const p = advanceTeamRun(id, scripted({ onTurn: async (i) => void turns.push(i.role) }));
    await vi.advanceTimersByTimeAsync(10);
    expect(turns).toEqual([]);
    expect(run().state).toBe("running"); // held, not failed or nudged
    await vi.advanceTimersByTimeAsync(DRIVING_WAIT_MS + 50);
    await p;
    expect(turns[0]).toBe("A");
    expect(run().state).toBe("succeeded");
  });
});
