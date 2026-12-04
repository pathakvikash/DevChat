import { describe, it, expect, vi, beforeEach, type Mock } from "vitest";

vi.mock("@/lib/db", () => ({
  prisma: {
    conversation: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
    message: { findFirst: vi.fn(), findMany: vi.fn() },
  },
}));
vi.mock("@/lib/auth", () => ({ requireUserId: vi.fn().mockResolvedValue("user-1") }));
vi.mock("@/lib/api/conversations", () => ({ getConversationOrNull: vi.fn().mockResolvedValue({ id: "c1", model: "m" }) }));
vi.mock("@/lib/llm", () => ({ resolveModel: vi.fn().mockResolvedValue({ id: "openrouter/free", model: {} }) }));
vi.mock("ai", () => ({ generateText: vi.fn() }));
vi.mock("@/lib/sanityMode", () => ({ isSanityMode: () => false }));

import { prisma } from "@/lib/db";
import { generateText } from "ai";
import { fallbackTitle, sanitizeTitle, repairBlankTitles } from "@/lib/chat/conversationTitle";
import { POST } from "@/app/api/conversations/[id]/generate-title/route";

const db = prisma as unknown as Record<string, Record<string, Mock>>;

describe("sanitizeTitle", () => {
  it("strips quotes, markdown, label and trailing punctuation", () => {
    expect(sanitizeTitle('"Fixing the login bug."')).toBe("Fixing the login bug");
    expect(sanitizeTitle("**Title: Plan a trip**")).toBe("Plan a trip");
    expect(sanitizeTitle("# Weekly report\nmore text")).toBe("Weekly report");
  });
  it("removes think blocks, closed or stray", () => {
    expect(sanitizeTitle("<think>hmm\nlet me see</think>\nSort a list")).toBe("Sort a list");
    expect(sanitizeTitle("<think>only reasoning</think>")).toBe("");
  });
  it("unwraps JSON, and rejects unparseable JSON", () => {
    expect(sanitizeTitle('{"title":"Docker networking"}')).toBe("Docker networking");
    expect(sanitizeTitle('```json\n{"title":"Docker networking"}\n```')).toBe("Docker networking");
    expect(sanitizeTitle('{"oops": ')).toBe("");
  });
  it("caps at 60 chars and rejects empty or New Chat", () => {
    expect(sanitizeTitle("word ".repeat(40)).length).toBeLessThanOrEqual(60);
    expect(sanitizeTitle("   ")).toBe("");
    expect(sanitizeTitle("New Chat")).toBe("");
  });
});

describe("fallbackTitle", () => {
  it("takes the first 6 words in sentence case", () => {
    expect(fallbackTitle("  how do i reverse a linked list in python please")).toBe("How do i reverse a linked");
  });
  it("is empty for blank text", () => {
    expect(fallbackTitle("  \n ")).toBe("");
    expect(fallbackTitle(undefined)).toBe("");
  });
});

describe("repairBlankTitles", () => {
  beforeEach(() => vi.clearAllMocks());
  it("retitles blank chats that have a user message, bounded by take", async () => {
    db.conversation.findMany.mockResolvedValue([{ id: "a" }, { id: "b" }]);
    db.conversation.findUnique.mockResolvedValue({ title: "New Chat" });
    db.message.findFirst.mockResolvedValueOnce({ content: "hello there" }).mockResolvedValueOnce({ content: "" });
    db.conversation.updateMany.mockResolvedValue({ count: 1 });
    expect(await repairBlankTitles("u1")).toBe(1);
    const q = db.conversation.findMany.mock.calls[0][0];
    expect(q.take).toBe(50);
    expect(q.where).toMatchObject({ userId: "u1", title: "New Chat", messages: { some: { role: "user" } } });
    expect(db.conversation.updateMany).toHaveBeenCalledWith({ where: { id: "a", title: "New Chat" }, data: { title: "Hello there" } });
  });
});

describe("POST generate-title when the model fails", () => {
  const ctx = { params: Promise.resolve({ id: "c1" }) };
  const call = () => POST(new Request("http://x", { method: "POST" }) as never, ctx);
  beforeEach(() => {
    vi.clearAllMocks();
    db.message.findMany.mockResolvedValue([{ role: "user", content: "explain rust lifetimes simply" }, { role: "assistant", content: "x" }]);
    db.message.findFirst.mockResolvedValue({ content: "explain rust lifetimes simply" });
    db.conversation.findUnique.mockResolvedValue({ title: "New Chat" });
    db.conversation.updateMany.mockResolvedValue({ count: 1 });
  });

  it("falls back when the call throws", async () => {
    vi.mocked(generateText).mockRejectedValue(new Error("429"));
    const body = await (await call()).json();
    expect(body.title).toBe("Explain rust lifetimes simply");
    expect(db.conversation.updateMany).toHaveBeenCalled();
  });
  it("falls back when the model returns only reasoning", async () => {
    vi.mocked(generateText).mockResolvedValue({ text: "<think>no answer</think>" } as never);
    expect((await (await call()).json()).title).toBe("Explain rust lifetimes simply");
  });
  it("uses the sanitized model title when it is good", async () => {
    vi.mocked(generateText).mockResolvedValue({ text: '"Rust lifetimes"' } as never);
    expect((await (await call()).json()).title).toBe("Rust lifetimes");
    expect(db.conversation.update).toHaveBeenCalledWith({ where: { id: "c1" }, data: { title: "Rust lifetimes" } });
  });
});
