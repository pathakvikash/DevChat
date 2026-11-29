import { describe, it, expect, vi, beforeEach } from "vitest";
import { deriveEval, recordMessageEval, scoreNextTurn, scorePreviousReply } from "@/lib/messageEval";

vi.mock("@/lib/db", () => ({
  prisma: {
    message: { findFirst: vi.fn(), findUnique: vi.fn() },
    messageEval: { upsert: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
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
    await expect(recordMessageEval({ ...args, traceId: null })).resolves.toBe(false);
    expect(db.messageEval.upsert).not.toHaveBeenCalled();
  });

  it("upserts on the message id with the latest user message, and never writes classifier columns", async () => {
    db.message.findFirst.mockResolvedValue({ id: "u9" });
    await expect(recordMessageEval({ ...args, traceId: "t1" })).resolves.toBe(true);
    expect(db.message.findFirst.mock.calls[0][0]).toMatchObject({ where: { conversationId: "c1", role: "user" }, orderBy: { createdAt: "desc" } });
    const call = db.messageEval.upsert.mock.calls[0][0];
    expect(call.where).toEqual({ messageId: "a1" });
    expect(call.update).toMatchObject({ promptMessageId: "u9", traceId: "t1", choice: "answered", completed: true });
    for (const k of ["useCase", "difficulty", "needsCodeExecution", "correctnessScore", "labelModel"]) {
      expect(call.update).not.toHaveProperty(k);
      expect(call.create).not.toHaveProperty(k);
    }
  });

  it("never throws, and resolves false", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.message.findFirst.mockRejectedValue(new Error("db down"));
    await expect(recordMessageEval({ ...args, traceId: "t1" })).resolves.toBe(false);
  });
});

describe("scoreNextTurn", () => {
  it.each([
    ["same text again", "fix the bug", "  Fix   the BUG ", 0.2],
    ["wrong", "q", "That is wrong", 0.3],
    ["not what I asked", "q", "this is not what I asked", 0.3],
    ["doesn't work", "q", "it doesn’t work", 0.3],
    ["traceback", "q", "Traceback (most recent call last)", 0.3],
    ["starts with no", "q", "No, use python", 0.3],
    ["thanks", "q", "Thanks!", 0.8],
    ["that worked", "q", "that worked, perfect", 0.8],
    ["correction beats thanks", "q", "thanks but it still fails", 0.3],
    ["a plain follow-up", "q", "now add a second argument", 0.6],
    ["no as part of a word", "q", "november is next", 0.6],
  ])("%s", (_n, prev, next, want) => {
    expect(scoreNextTurn(prev, next)).toBe(want);
  });
});

describe("scorePreviousReply", () => {
  beforeEach(() => vi.clearAllMocks());
  const at = new Date("2026-01-01T00:00:00Z");
  const prev = { messageId: "a1", promptMessageId: "u1", correctnessScore: null, message: { feedback: null } };

  it("finds the newest earlier reply and writes the score behind a null guard", async () => {
    db.messageEval.findFirst.mockResolvedValue(prev);
    db.message.findUnique.mockResolvedValue({ content: "write it" });
    await scorePreviousReply("c1", "thanks", at);
    expect(db.messageEval.findFirst.mock.calls[0][0]).toMatchObject({
      where: { message: { conversationId: "c1", role: "assistant", createdAt: { lt: at } } },
      orderBy: { message: { createdAt: "desc" } },
    });
    expect(db.messageEval.updateMany).toHaveBeenCalledWith({
      where: { messageId: "a1", correctnessScore: null, message: { feedback: { is: null } } },
      data: { correctnessScore: 0.8 },
    });
  });

  it.each([
    ["no earlier reply", null],
    ["feedback exists", { ...prev, message: { feedback: { id: "f" } } }],
    ["already scored", { ...prev, correctnessScore: 1 }],
  ])("skips: %s", async (_n, row) => {
    db.messageEval.findFirst.mockResolvedValue(row);
    await scorePreviousReply("c1", "thanks", at);
    expect(db.messageEval.updateMany).not.toHaveBeenCalled();
  });

  it("never throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.messageEval.findFirst.mockRejectedValue(new Error("db down"));
    await expect(scorePreviousReply("c1", "x", at)).resolves.toBeUndefined();
  });
});
