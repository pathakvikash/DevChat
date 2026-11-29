import { describe, it, expect, vi, beforeEach } from "vitest";
import { deriveEval, recordMessageEval } from "@/lib/messageEval";

vi.mock("@/lib/db", () => ({
  prisma: {
    message: { findFirst: vi.fn() },
    messageEval: { upsert: vi.fn() },
  },
}));
import { prisma } from "@/lib/db";
const db = prisma as any;

const text = { type: "text", text: "Here you go." };
const tool = (name: string, state = "output-available") => ({ type: `tool-${name}`, state });

describe("deriveEval", () => {
  it.each([
    ["answered", [text], "success", null, { choice: "answered", issueType: "none", usedCodeExecution: false, completed: true }],
    ["used_tools", [tool("searchWeb"), text], "success", null, { choice: "used_tools", issueType: "none" }],
    ["delegated via runAgent", [tool("runAgent"), tool("searchWeb")], "success", null, { choice: "delegated" }],
    ["delegated via a dynamic tool", [{ type: "dynamic-tool", toolName: "Task" }], "success", null, { choice: "delegated" }],
    ["asked_question via askClarification", [tool("askClarification")], "success", null, { choice: "asked_question" }],
    ["executeCode", [tool("executeCode")], "success", null, { choice: "used_tools", usedCodeExecution: true }],
    ["Bash", [{ type: "dynamic-tool", toolName: "Bash" }], "success", null, { usedCodeExecution: true }],
    ["tool error", [tool("searchWeb", "output-error"), text], "success", null, { issueType: "tool_error", completed: true }],
    ["provider error", [], "error", "Provider returned error", { issueType: "provider_error", completed: false }],
    ["timeout message", [text], "error", "Request timed out", { issueType: "timeout" }],
    ["ETIMEDOUT", [], "error", "connect ETIMEDOUT 1.2.3.4", { issueType: "timeout" }],
    ["truncated", [text], "truncated", null, { issueType: "truncated", completed: false }],
    ["aborted", [text], "aborted", null, { issueType: "none", completed: false }],
    ["empty parts", [], "success", null, { choice: null }],
  ] as const)("%s", (_n, parts, status, err, want) => {
    expect(deriveEval(parts as any, status, err)).toMatchObject(want);
  });
});

describe("recordMessageEval", () => {
  beforeEach(() => vi.clearAllMocks());
  const args = { messageId: "a1", conversationId: "c1", parts: [text], status: "success" as const };

  it("does nothing without a trace id", async () => {
    await recordMessageEval({ ...args, traceId: null });
    expect(db.messageEval.upsert).not.toHaveBeenCalled();
  });

  it("upserts on the message id with the latest user message, and never writes classifier columns", async () => {
    db.message.findFirst.mockResolvedValue({ id: "u9" });
    await recordMessageEval({ ...args, traceId: "t1" });
    expect(db.message.findFirst.mock.calls[0][0]).toMatchObject({ where: { conversationId: "c1", role: "user" }, orderBy: { createdAt: "desc" } });
    const call = db.messageEval.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ messageId: "a1" });
    expect(call.update).toMatchObject({ promptMessageId: "u9", traceId: "t1", choice: "answered", completed: true });
    for (const k of ["useCase", "difficulty", "needsCodeExecution", "correctnessScore", "labelModel"]) {
      expect(call.update).not.toHaveProperty(k);
      expect(call.create).not.toHaveProperty(k);
    }
  });

  it("never throws", async () => {
    db.message.findFirst.mockRejectedValue(new Error("db down"));
    await expect(recordMessageEval({ ...args, traceId: "t1" })).resolves.toBeUndefined();
  });
});
