/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from "vitest";

const create = vi.fn(async (_a: any) => ({ id: "m1" }));
vi.mock("@/lib/db", () => ({
  prisma: { conversation: { create: vi.fn(async () => ({ id: "c1" })), update: vi.fn(async () => ({})), findFirst: vi.fn(async () => ({ id: "c1" })) }, message: { create: (a: any) => create(a) } },
}));
vi.mock("@/lib/settings", () => ({ getSettingsKey: vi.fn(async () => "") }));

import { chatMessageCard } from "@/lib/workflows/cards/chatMessage";
import { parseAgentMessagePart } from "@/lib/chat/agentMessages";
import type { CardCtx } from "@/lib/workflows/cards";

const ctx = (webText?: boolean): CardCtx => ({
  userId: "u1",
  workflowId: "wf1",
  node: { id: "post", type: "chatMessage", fromIds: [], config: {}, ui: { label: "Post", position: { x: 0, y: 0 } } },
  config: { message: "hello", chat: "c1" },
  tctx: { nodes: {}, vars: {}, run: { id: "r", date: "2026-11-30", startedAt: "" }, workflow: { name: "WF" } },
  defaultModel: "m",
  webText,
  signal: new AbortController().signal,
});

beforeEach(() => create.mockClear());

describe("Post to a chat: the webText marker", () => {
  it("is stored on the agent-message part when web or table text fed the card", async () => {
    await chatMessageCard.run(ctx(true));
    const parts = JSON.parse(create.mock.calls[0][0].data.parts);
    expect(parts[0].data.webText).toBe(true);
    expect(parseAgentMessagePart(parts[0])?.webText).toBe(true);
  });
  it("is absent otherwise", async () => {
    await chatMessageCard.run(ctx(false));
    expect(create.mock.calls[0][0].data.parts).not.toContain("webText");
  });
});
