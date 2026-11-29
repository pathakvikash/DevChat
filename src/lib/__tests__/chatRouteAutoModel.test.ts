import { describe, it, expect, vi, beforeEach } from "vitest";
import { POST } from "@/app/api/chat/route";

vi.mock("@/lib/db", () => ({
  prisma: {
    conversation: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
    message: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn().mockResolvedValue(null) },
    knowledgeBase: { findUnique: vi.fn() },
    user: { findUnique: vi.fn() },
  },
}));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("u1") }));
vi.mock("@/lib/providerDetect", () => ({ detectionAvailable: vi.fn(() => true) }));
vi.mock("@/lib/settings", () => ({ getSettingsKey: vi.fn() }));
vi.mock("@/lib/models", () => ({
  getModel: vi.fn(() => ({ supportsTools: true, model: {}, contextWindow: 8192 })),
}));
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
vi.mock("@/lib/observability", () => ({ recordTrace: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/folders", () => ({ isAllowedFolder: vi.fn(async () => false), folderGoneMessage: (f: string) => `${f} isn't one of your folders any more.` }));
vi.mock("@/lib/cliProviders", () => ({
  cliProviderForModel: vi.fn((id: string) => (id.startsWith("claude-code/") ? { id: "claude-code" } : undefined)),
  dropParkedRuns: vi.fn(),
}));
const served = vi.hoisted(() => ({ calls: [] as Promise<unknown>[], model: undefined as any, ui: undefined as any }));
vi.mock("ai", async (importOriginal) => ({
  ...(await importOriginal<typeof import("ai")>()),
  // Drives the wrapped model like the real stream would, so withFallback runs and reports which candidate served.
  streamText: vi.fn((opts: any) => {
    served.model = opts.model;
    served.calls.push(opts.model.doStream({ prompt: [] }).catch(() => undefined));
    return { toUIMessageStream: (o: unknown) => { served.ui = o; return new ReadableStream({ start: (c) => c.close() }); } };
  }),
  convertToModelMessages: vi.fn(async () => []),
}));

import { prisma } from "@/lib/db";
import { getModel } from "@/lib/models";
import { resolveModelCandidates } from "@/lib/chat/resolveModelCandidates";
const db = prisma as any;

const row = (extra: Record<string, unknown> = {}) => ({
  userId: "u1", compressedAt: null, kind: "main", parent: null, model: "a/x", systemPrompt: null,
  temperature: 0.7, kbId: null, contextLength: null, topP: null, maxTokens: null, chatOnlyMode: false,
  memoryDisabled: false, temporary: false, maxToolCalls: 5, fallbackModel: null, reasoningEffort: null,
  workingFolder: null, ...extra,
});
const userMessage = { id: "m1", role: "user", content: "hi", parts: [{ type: "text", text: "hi" }] };
const lm = (doStream: unknown) => ({ specificationVersion: "v3", provider: "p", modelId: "m", supportedUrls: {}, doStream, doGenerate: vi.fn() });

async function send(modelAuto: boolean, bodyModel = "a/x") {
  const post = POST(new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ conversationId: "c1", model: bodyModel, modelAuto, messages: [userMessage] }) }) as any);
  const res = await post;
  await Promise.all(served.calls);
  return res;
}

beforeEach(() => {
  vi.clearAllMocks();
  served.calls = [];
  db.conversation.findUnique.mockResolvedValue(row());
  db.user.findUnique.mockResolvedValue({ email: "someone@example.com" });
  const models: Record<string, ReturnType<typeof lm>> = {
    "a/x": lm(vi.fn().mockRejectedValue(new Error("429 rate limit"))),
    "b/y": lm(vi.fn().mockResolvedValue({ stream: new ReadableStream({ start: (c) => c.close() }) })),
  };
  vi.mocked(getModel).mockImplementation(((id: string) => ({ supportsTools: true, model: models[id], contextWindow: 8192 })) as any);
});

const candidates = (autoPicked: boolean) =>
  vi.mocked(resolveModelCandidates).mockResolvedValueOnce({ ok: true, model: "a/x", candidateModels: ["a/x", "b/y"], creds: {}, autoPicked });

describe("POST /api/chat: an auto-picked model that fails moves to the next candidate", () => {
  it("saves the model that answered, guarded by the model the chat had", async () => {
    candidates(true);
    expect((await send(true)).status).toBe(200);
    expect(db.conversation.updateMany).toHaveBeenCalledWith({ where: { id: "c1", model: "a/x" }, data: { model: "b/y" } });
  });

  it("leaves the chat's model alone when the model was not auto-picked", async () => {
    candidates(false);
    await send(false);
    expect(db.conversation.updateMany).not.toHaveBeenCalled();
  });

  it("passes autoPicked only while the page's model is the chat's saved one", async () => {
    await send(true, "a/x");
    expect(vi.mocked(resolveModelCandidates).mock.calls[0][0]).toMatchObject({ requestedModel: "a/x", autoPicked: true });
    vi.mocked(resolveModelCandidates).mockClear();
    await send(true, "other/z");
    expect(vi.mocked(resolveModelCandidates).mock.calls[0][0]).toMatchObject({ autoPicked: false });
    vi.mocked(resolveModelCandidates).mockClear();
    await send(false, "a/x");
    expect(vi.mocked(resolveModelCandidates).mock.calls[0][0]).toMatchObject({ autoPicked: false });
  });

  it("a later tool-loop step that starts from the primary again keeps the replacement: one save, metadata names b/y", async () => {
    const a = (getModel("a/x" as never, {} as never, false) as any).model.doStream as ReturnType<typeof vi.fn>;
    a.mockReset().mockRejectedValueOnce(new Error("429 rate limit")).mockRejectedValueOnce(new Error("429 rate limit")).mockResolvedValue({ stream: new ReadableStream({ start: (c) => c.close() }) });
    candidates(true);
    await send(true);
    await served.model.doStream({ prompt: [] }); // step 2: a/x serves
    expect(a).toHaveBeenCalledTimes(3);
    expect(db.conversation.updateMany).toHaveBeenCalledTimes(1);
    expect(served.ui.messageMetadata({ part: { type: "finish" } })).toEqual({ modelReplaced: { from: null, to: "b/y" } });
    expect(served.ui.messageMetadata({ part: { type: "text-delta" } })).toBeUndefined();
  });
});
