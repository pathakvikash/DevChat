import { describe, it, expect, vi, beforeEach } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { POST } from "@/app/api/chat/route";

vi.mock("@/lib/db", () => ({
  prisma: {
    conversation: { findUnique: vi.fn(), update: vi.fn() },
    message: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
    knowledgeBase: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("u1") }));
vi.mock("@/lib/providerDetect", () => ({ detectionAvailable: vi.fn(() => true) }));
vi.mock("@/lib/settings", () => ({ getSettingsKey: vi.fn() }));
vi.mock("@/lib/models", () => ({ getModel: vi.fn() }));
vi.mock("@/lib/chat/resolveModelCandidates", () => ({
  resolveModelCandidates: vi.fn(async ({ requestedModel }: { requestedModel: string }) => ({
    ok: true,
    model: requestedModel,
    candidateModels: [requestedModel],
    creds: {},
  })),
}));
vi.mock("@/lib/chat/buildSystemPrompt", () => ({
  buildSystemPrompt: vi.fn(async () => ({ text: "", sections: {}, mainContext: null })),
}));
vi.mock("@/lib/chat/buildTools", () => ({
  buildTools: vi.fn(async () => ({})),
  resolveActiveToolIds: vi.fn(() => new Set<string>()),
  canStartSubAgents: vi.fn(() => false),
  runAgentTool: vi.fn(),
}));
vi.mock("@/lib/chat/saveUserMessage", () => ({ saveUserMessage: vi.fn() }));
vi.mock("@/lib/chat/persistAssistantMessage", () => ({ safePersistAssistantMessage: vi.fn() }));
vi.mock("@/lib/chat/autoCompress", () => ({ autoCompress: vi.fn(), canAutoCompress: vi.fn(() => false) }));
vi.mock("@/lib/observability", () => ({ recordTrace: vi.fn().mockResolvedValue("t1") }));
vi.mock("@/lib/messageEval", () => ({ recordMessageEval: vi.fn(), afterResponse: vi.fn(), labelMessageEval: vi.fn() }));
vi.mock("@/lib/folders", () => ({ isAllowedFolder: vi.fn(async () => false), folderGoneMessage: () => "" }));
vi.mock("@/lib/cliProviders", () => ({ cliProviderForModel: vi.fn(() => undefined), dropParkedRuns: vi.fn() }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  convertToModelMessages: vi.fn(async () => [{ role: "user", content: "hi" }]),
}));

import { prisma } from "@/lib/db";
import { getModel } from "@/lib/models";
import { recordTrace } from "@/lib/observability";
import { afterResponse, labelMessageEval, recordMessageEval } from "@/lib/messageEval";
import { safePersistAssistantMessage } from "@/lib/chat/persistAssistantMessage";
import { simulateReadableStream } from "ai";
const db = prisma as any;

const row = {
  userId: "u1", compressedAt: null, kind: "main", parent: null, model: "mock/fail", systemPrompt: null,
  temperature: 0.7, kbId: null, contextLength: null, topP: null, maxTokens: null, chatOnlyMode: false,
  memoryDisabled: false, temporary: false, maxToolCalls: 5, fallbackModel: null, reasoningEffort: null,
  workingFolder: null,
};

async function send(model: MockLanguageModelV3) {
  vi.mocked(getModel).mockReturnValue({ supportsTools: true, model, contextWindow: 8192 } as any);
  const res = await POST(
    new Request("http://localhost/api/chat", {
      method: "POST",
      body: JSON.stringify({
        conversationId: "c1",
        model: "mock/fail",
        messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "hi" }] }],
      }),
    }) as any,
  );
  await res.text(); // the trace is written while the body is read
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  db.conversation.findUnique.mockResolvedValue(row);
});

describe("POST /api/chat: a provider that fails before streaming", () => {
  it("records one error trace with the provider's message", async () => {
    await send(new MockLanguageModelV3({ doStream: async () => { throw new Error("Provider returned error"); } }));
    expect(recordTrace).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recordTrace).mock.calls[0][0]).toMatchObject({
      conversationId: "c1",
      status: "error",
      finishReason: "error",
      errorMsg: expect.stringContaining("Provider returned error"),
    });
  });

  it("a successful reply records its eval row against the trace id", async () => {
    vi.mocked(safePersistAssistantMessage).mockResolvedValue(true as any);
    vi.mocked(recordMessageEval).mockResolvedValue(true);
    const parts: any[] = [
      { type: "stream-start", warnings: [] },
      { type: "text-start", id: "t1" },
      { type: "text-delta", id: "t1", delta: "A perfectly fine answer to your question." },
      { type: "text-end", id: "t1" },
      { type: "finish", usage: { inputTokens: { total: 3 }, outputTokens: { total: 5 } }, finishReason: { unified: "stop", raw: undefined } },
    ];
    await send(new MockLanguageModelV3({ doStream: async () => ({ stream: simulateReadableStream({ chunks: parts }) }) }));
    expect(recordTrace).toHaveBeenCalledTimes(1);
    expect(recordMessageEval).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: "c1", traceId: "t1", status: "success" }),
    );
    // The labelling is scheduled after the response, and reads the written flag only when it runs.
    expect(afterResponse).toHaveBeenCalledTimes(1);
    expect(labelMessageEval).not.toHaveBeenCalled();
    await vi.mocked(afterResponse).mock.calls[0][0]();
    const { messageId } = vi.mocked(recordMessageEval).mock.calls[0][0];
    expect(labelMessageEval).toHaveBeenCalledWith(messageId, "u1");
  });
});
