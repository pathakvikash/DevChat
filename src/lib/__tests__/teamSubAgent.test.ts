import { describe, it, expect, vi } from "vitest";
import { simulateReadableStream, tool, type Tool, type UIMessage } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { helperTools, runSubAgent } from "@/lib/chat/subAgent";
import type { ModelConfig } from "@/lib/models";

// runSubAgent as a team turn uses it (docs/design/agent-teams-phase1.md, section 4): no new user message, approvals kept.

const usage = {
  inputTokens: { total: 5, noCache: 5, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};
const hasToolMessage = (o: any) => o.prompt.some((m: any) => m.role === "tool");
const offers = (o: any, name: string) => (o.tools ?? []).some((t: any) => t.name === name);

/** Calls the `act` tool when it is offered and no tool message is in the prompt yet; otherwise answers in text. */
function model(): { config: ModelConfig; calls: any[] } {
  const calls: any[] = [];
  const mock = new MockLanguageModelV3({
    provider: "mock",
    modelId: "mock/team",
    doStream: async (options) => {
      calls.push(options);
      const callsTool = offers(options, "act") && !hasToolMessage(options);
      const parts: any[] = [{ type: "stream-start", warnings: [] }];
      if (callsTool) parts.push({ type: "tool-call", toolCallId: "call-1", toolName: "act", input: "{}" });
      else parts.push({ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: "Done after the answer." }, { type: "text-end", id: "t" });
      parts.push({ type: "finish", usage, finishReason: { unified: callsTool ? "tool-calls" : "stop", raw: undefined } });
      return { stream: simulateReadableStream({ chunks: parts, initialDelayInMs: null, chunkDelayInMs: null }) };
    },
  });
  return { config: { id: "mock/team", name: "Mock", provider: "Mock", model: mock, maxTokens: 1000, contextWindow: 8192, supportsTools: true }, calls };
}

const SECRET = "test-secret-test-secret-test-secret";
const gated = (execute = vi.fn(async () => "acted")): Tool => tool({ description: "act", inputSchema: z.object({}), needsApproval: true, execute }) as Tool;
const user = (text: string): UIMessage => ({ id: "u1", role: "user", parts: [{ type: "text", text }] });
const run = (config: ModelConfig, tools: Record<string, Tool>, resume: { history: UIMessage[]; message?: UIMessage }) =>
  runSubAgent({ brief: "", model: config, mode: "agent", tools, abortSignal: new AbortController().signal, resume, keepApprovals: true, toolApprovalSecret: SECRET, keepPrivateWithWeb: true });

const answer = (reply: UIMessage, approved: boolean): UIMessage => ({
  ...reply,
  id: "a1",
  parts: reply.parts.map((p: any) => (p.type === "tool-act" ? { ...p, state: "approval-responded", approval: { ...p.approval, approved, ...(approved ? {} : { reason: "No." }) } } : p)),
});

describe("a team turn through runSubAgent", () => {
  it("continues from the history alone: the model sees no extra user message, and the transcript is just the reply", async () => {
    const { config, calls } = model();
    const res = await run(config, {}, { history: [user("Do the task.")] });
    expect(res.status).toBe("done");
    expect(res.report).toBe("Done after the answer.");
    expect(res.transcript).toHaveLength(1);
    expect(res.transcript[0].role).toBe("assistant");
    expect(calls[0].prompt.filter((m: any) => m.role === "user")).toHaveLength(1);
  });

  it("with a message it still adds it, as before", async () => {
    const { config, calls } = model();
    const res = await run(config, {}, { history: [user("Do the task.")], message: user("Next.") });
    expect(res.transcript.map((m) => m.role)).toEqual(["user", "assistant"]);
    expect(calls[0].prompt.filter((m: any) => m.role === "user")).toHaveLength(2);
  });

  it("ends on an approval request without running the tool, then runs it exactly once after the answer", async () => {
    const { config } = model();
    const execute = vi.fn(async () => "acted");
    const tools = { act: gated(execute) };
    const first = await run(config, tools, { history: [user("Use act.")] });
    expect(first.status).toBe("done");
    expect(execute).not.toHaveBeenCalled();
    expect((first.transcript[0].parts.find((p: any) => p.type === "tool-act") as any).state).toBe("approval-requested");

    // The user answers: the saved part becomes approval-responded; the next turn has no new message and continues that reply.
    const second = await run(config, tools, { history: [user("Use act."), answer(first.transcript[0], true)] });
    expect(second.status).toBe("done");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(second.report).toBe("Done after the answer.");
    // The continued reply is one message: the tool part now has its output, followed by the new text.
    expect(second.transcript).toHaveLength(1);
    expect((second.transcript[0].parts.find((p: any) => p.type === "tool-act") as any).state).toBe("output-available");
  });

  it("a denied call never runs", async () => {
    const { config } = model();
    const execute = vi.fn(async () => "acted");
    const tools = { act: gated(execute) };
    const first = await run(config, tools, { history: [user("Use act.")] });
    const second = await run(config, tools, { history: [user("Use act."), answer(first.transcript[0], false)] });
    expect(second.status).toBe("done");
    expect(execute).not.toHaveBeenCalled();
  });

  it("keepApprovals keeps the approval of MCP tools and fetchUrl; a chat helper or workflow card strips it", () => {
    const needs = async () => true;
    const t = () => tool({ description: "x", inputSchema: z.object({}), needsApproval: needs, execute: async () => "" }) as Tool;
    const tools = { mcp_srv_act: t(), fetchUrl: t(), calculator: t() };
    const helper = helperTools(tools, true); // the workflow cards' setting
    expect(helper.mcp_srv_act.needsApproval).toBeUndefined();
    expect(helper.fetchUrl.needsApproval).toBeUndefined();
    const team = helperTools(tools, true, true);
    expect(team.mcp_srv_act.needsApproval).toBe(needs);
    expect(team.fetchUrl.needsApproval).toBe(needs);
  });
});
