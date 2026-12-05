import { describe, it, expect, vi, beforeEach } from "vitest";
import { simulateReadableStream, tool, type Tool, type UIMessage } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";

// In-memory run and one worker reply: just the calls answerTeamApproval makes.
const runs = new Map<string, any>();
const messages = new Map<string, { id: string; conversationId: string; role: string; parts: string }>();
vi.mock("@/lib/db", () => ({
  prisma: {
    teamRun: {
      findFirst: vi.fn(async ({ where }: any) => [...runs.values()].find((r) => r.id === where.id && r.userId === where.userId) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        let count = 0;
        for (const r of runs.values()) {
          if (r.id !== where.id || r.userId !== where.userId || (where.state && r.state !== where.state)) continue;
          for (const [k, v] of Object.entries(data)) r[k] = v && typeof v === "object" && "increment" in (v as object) ? r[k] + (v as any).increment : v;
          count++;
        }
        return { count };
      }),
    },
    message: {
      findFirst: vi.fn(async ({ where }: any) => [...messages.values()].find((m) => m.conversationId === where.conversationId && m.role === where.role) ?? null),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const m = messages.get(where.id);
        if (!m || m.conversationId !== where.conversationId || (where.parts !== undefined && m.parts !== where.parts)) return { count: 0 };
        Object.assign(m, data);
        return { count: 1 };
      }),
    },
  },
}));

import { answerTeamApproval, OUTCOME_UNKNOWN, parseParts, settleAnswered } from "@/lib/teams/approvals";
import { parseTeamConfig } from "@/lib/teams/config";
import { runSubAgent } from "@/lib/chat/subAgent";
import type { ModelConfig } from "@/lib/models";

const config = (() => {
  const r = parseTeamConfig({ goal: "g", lead: { model: "mock/team" }, workers: [{ name: "A", model: "mock/team", instructions: "x", tools: [] }] });
  if ("error" in r) throw new Error(r.error);
  return r.config;
})();
const pending = [{ type: "tool-act", toolCallId: "call-1", state: "approval-requested", input: {}, approval: { id: "ap1" } }];

beforeEach(() => {
  runs.clear();
  messages.clear();
  runs.set("run1", {
    id: "run1",
    userId: "u1",
    state: "waiting",
    attempt: 0,
    config: JSON.stringify(config),
    agents: JSON.stringify({ lead: { conversationId: "c-lead", status: "idle", tokens: 0 }, A: { conversationId: "c-A", status: "waiting", tokens: 0 } }),
  });
  messages.set("m1", { id: "m1", conversationId: "c-A", role: "assistant", parts: JSON.stringify(pending) });
});
const answer = (over: Record<string, unknown> = {}) => answerTeamApproval("u1", "run1", { conversationId: "c-A", approvalId: "ap1", approved: true, ...over });
const state = () => parseParts(messages.get("m1")!.parts)[0];

describe("answerTeamApproval", () => {
  it("saves the answer, and puts a waiting run back to running as a new attempt", async () => {
    expect(await answer()).toEqual({ ok: true, runId: "run1" });
    expect(state()).toMatchObject({ state: "approval-responded", approval: { id: "ap1", approved: true } });
    expect(runs.get("run1")).toMatchObject({ state: "running", attempt: 1 });
  });

  it("a repeated or stale answer is a 409, and changes nothing", async () => {
    await answer();
    const again = await answer({ approved: false });
    expect(again).toMatchObject({ ok: false, status: 409 });
    expect(state().approval?.approved).toBe(true);
    expect(runs.get("run1").attempt).toBe(1);
  });

  it("an answer that loses the race to a newer save is a 409", async () => {
    const m = messages.get("m1")!;
    const realParts = m.parts;
    // Another writer changes the row between our read and our write.
    const { prisma } = await import("@/lib/db");
    (prisma.message.findFirst as any).mockImplementationOnce(async () => {
      const seen = { id: m.id, parts: realParts };
      m.parts = JSON.stringify([{ ...pending[0], state: "approval-responded", approval: { id: "ap1", approved: false } }]);
      return seen;
    });
    expect(await answer()).toMatchObject({ ok: false, status: 409 });
  });

  it("refuses an unknown run, agent, approval, and a run that is over", async () => {
    expect(await answerTeamApproval("u2", "run1", { conversationId: "c-A", approvalId: "ap1", approved: true })).toMatchObject({ status: 404 });
    expect(await answer({ conversationId: "c-other" })).toMatchObject({ status: 404 });
    expect(await answer({ approvalId: "nope" })).toMatchObject({ status: 404 });
    runs.get("run1").state = "cancelled";
    expect(await answer()).toMatchObject({ status: 409 });
  });

  it("allowForRun adds the tool to that role's auto-allow list, once; denying never does", async () => {
    await answer({ approved: false, allowForRun: true });
    expect(JSON.parse(runs.get("run1").config).workers[0].autoAllow).toEqual([]);
    messages.set("m1", { id: "m1", conversationId: "c-A", role: "assistant", parts: JSON.stringify(pending) });
    runs.get("run1").state = "waiting";
    await answer({ allowForRun: true });
    expect(JSON.parse(runs.get("run1").config).workers[0].autoAllow).toEqual(["act"]);
  });

  it("a running run stays running: its loop picks the answer up itself", async () => {
    runs.get("run1").state = "running";
    expect(await answer()).toMatchObject({ ok: true });
    expect(runs.get("run1")).toMatchObject({ state: "running", attempt: 0 });
  });
});

// The turn that follows an answer, through runSubAgent as the runner calls it.
const usage = { inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } };
function model(): ModelConfig {
  const mock = new MockLanguageModelV3({
    provider: "mock",
    modelId: "mock/team",
    doStream: async (o: any) => {
      const call = (o.tools ?? []).some((t: any) => t.name === "act") && !o.prompt.some((m: any) => m.role === "tool");
      const parts: any[] = [{ type: "stream-start", warnings: [] }];
      if (call) parts.push({ type: "tool-call", toolCallId: "call-1", toolName: "act", input: "{}" });
      else parts.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Done." }, { type: "text-end", id: "t" });
      parts.push({ type: "finish", usage, finishReason: { unified: call ? "tool-calls" : "stop", raw: undefined } });
      return { stream: simulateReadableStream({ chunks: parts, initialDelayInMs: null, chunkDelayInMs: null }) };
    },
  });
  return { id: "mock/team", name: "Mock", provider: "Mock", model: mock, maxTokens: 1000, contextWindow: 8192, supportsTools: true };
}
const SECRET = "test-secret-test-secret-test-secret";
const turn = (execute: () => Promise<string>, history: UIMessage[]) =>
  runSubAgent({
    brief: "",
    model: model(),
    mode: "agent",
    tools: { act: tool({ description: "act", inputSchema: z.object({}), needsApproval: true, execute }) as Tool },
    abortSignal: new AbortController().signal,
    resume: { history },
    keepApprovals: true,
    keepPrivateWithWeb: true,
    toolApprovalSecret: SECRET,
  });
const user: UIMessage = { id: "u1", role: "user", parts: [{ type: "text", text: "Use act." }] };
const asReply = (parts: unknown[]) => ({ id: "a1", role: "assistant", parts }) as unknown as UIMessage;

describe("the turn after an answer", () => {
  it("an approved call runs once, a denied one never runs", async () => {
    const execute = vi.fn(async () => "acted");
    const first = await turn(execute, [user]);
    expect(execute).not.toHaveBeenCalled();
    const [reply] = first.transcript;
    const answered = (approved: boolean) => ({ ...reply, id: "a1", parts: reply.parts.map((p: any) => (p.type === "tool-act" ? { ...p, state: "approval-responded", approval: { ...p.approval, approved } } : p)) });
    await turn(execute, [user, answered(false)]);
    expect(execute).not.toHaveBeenCalled();
    await turn(execute, [user, answered(true)]);
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("settleAnswered stamps an approved call the first time and reports 'outcome unknown' the second, leaving denied calls alone", () => {
    const approved = { type: "tool-act", state: "approval-responded", approval: { id: "a", approved: true } };
    const denied = { type: "tool-act", state: "approval-responded", approval: { id: "b", approved: false } };
    const first = settleAnswered([approved, denied], 123);
    expect(first.parts[0]).toMatchObject({ state: "approval-responded", runStartedAt: 123 });
    expect(first.parts[1]).toBe(denied);
    const second = settleAnswered(first.parts);
    expect(second.parts[0]).toMatchObject({ state: "output-error", errorText: OUTCOME_UNKNOWN });
  });

  it("an answered call with no saved result is not run again: the model is told the outcome is unknown", async () => {
    const execute = vi.fn(async () => "acted");
    const first = await turn(execute, [user]);
    const answered = first.transcript[0].parts.map((p: any) => (p.type === "tool-act" ? { ...p, state: "approval-responded", approval: { ...p.approval, approved: true } } : p));
    // The process died after stamping: the next try finds the stamp.
    const stamped = settleAnswered(settleAnswered(answered as any, 1).parts).parts;
    const res = await turn(execute, [user, asReply(stamped)]);
    expect(res.status).toBe("done");
    expect(execute).not.toHaveBeenCalled();
  });
});
