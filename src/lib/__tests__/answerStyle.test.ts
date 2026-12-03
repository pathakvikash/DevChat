import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildSystemPrompt, honestyBase, styleSection } from "@/lib/chat/buildSystemPrompt";
import { parseAnswerStyle } from "@/lib/answerStyle";
import { shouldAutoTitle } from "@/app/hooks/useConversationsApi";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/rag", () => ({ searchKb: vi.fn() }));
vi.mock("@/lib/memory", () => ({ getMemoryBlock: vi.fn() }));
vi.mock("@/lib/compression", () => ({ getCompressedContext: vi.fn() }));
vi.mock("@/lib/chat/loadParentContext", () => ({ loadParentContext: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/settings", () => ({ getSettingsKey: vi.fn() }));
vi.mock("@/lib/registry", () => ({
  TOOL_REGISTRY: {},
  getSkill: vi.fn().mockReturnValue({ name: "S", systemPrompt: "SKILL-TEXT" }),
}));

import { getSettingsKey } from "@/lib/settings";

const LEAD = "Lead with the answer in the first sentence, then the reasons.";
const WORDS = "Use plain words; define a technical term in a few words the first time you use it.";
const REST =
  "Give numbers with units and say where they come from. Mark anything you are unsure of or could not check as unverified instead of filling the gap. If the user, a persona or an active skill asks for a different format, follow that.";

const settings = (v: Record<string, string>) =>
  vi.mocked(getSettingsKey).mockImplementation(async (_u, k) => v[k] ?? null);

const build = () =>
  buildSystemPrompt({ useTools: false, skillIds: ["s"], activeToolIds: new Set(), messages: [], userId: "u1", systemPrompt: "PERSONA" });

beforeEach(() => vi.clearAllMocks());

describe("styleSection", () => {
  it("standard", () => expect(styleSection("standard")).toBe(`${LEAD} ${WORDS} ${REST}`));
  it("plain adds short sentences", () =>
    expect(styleSection("plain")).toBe(`${LEAD} ${WORDS} ${REST} Short sentences; one concrete example when it helps.`));
  it("expert swaps the plain-words sentence", () =>
    expect(styleSection("expert")).toBe(`${LEAD} Be terse; field terms are fine. ${REST}`));
  it("off gives nothing", () => expect(styleSection("off")).toBeNull());
  it("visual uses knowledge blocks", () => {
    expect(styleSection("visual")).toContain("Takeaway");
    expect(styleSection("visual")).toContain("Expandable");
  });
});

describe("parseAnswerStyle", () => {
  it.each([undefined, null, "", "loud"])("%s -> standard", (v) => expect(parseAnswerStyle(v)).toBe("standard"));
  it.each(["plain", "standard", "expert", "visual", "off"])("keeps %s", (v) => expect(parseAnswerStyle(v)).toBe(v));
});

describe("shouldAutoTitle", () => {
  it("allows only the first reply in a default-title main chat", () => {
    expect(shouldAutoTitle({ firstAssistantReply: true, title: "New Chat" })).toBe(true);
    expect(shouldAutoTitle({ firstAssistantReply: false, title: "New Chat" })).toBe(false);
    expect(shouldAutoTitle({ firstAssistantReply: true, title: "Renamed" })).toBe(false);
  });
  it("excludes temporary, side, sub-agent and already-started chats", () => {
    expect(shouldAutoTitle({ firstAssistantReply: true, title: "New Chat", temporary: true })).toBe(false);
    expect(shouldAutoTitle({ firstAssistantReply: true, title: "New Chat", side: true })).toBe(false);
    expect(shouldAutoTitle({ firstAssistantReply: true, title: "New Chat", subagent: true })).toBe(false);
    expect(shouldAutoTitle({ firstAssistantReply: true, title: "New Chat", alreadyStarted: true })).toBe(false);
  });
});

describe("buildSystemPrompt style", () => {
  it("unset uses standard, placed after the honesty block and before persona and skills", async () => {
    settings({});
    const { text, sections } = await build();
    expect(sections.style).toBe(styleSection("standard"));
    const honesty = text.indexOf(honestyBase({ useTools: false }).split("\n")[0]);
    const style = text.indexOf(LEAD);
    expect(honesty).toBe(0);
    expect(style).toBeGreaterThan(text.indexOf("Never invent numbers"));
    expect(style).toBeLessThan(text.indexOf("PERSONA"));
    expect(style).toBeLessThan(text.indexOf("SKILL-TEXT"));
  });
  it("uses the saved level", async () => {
    settings({ answerStyle: "expert" });
    expect((await build()).sections.style).toBe(styleSection("expert"));
  });
  it("invalid value falls back to standard", async () => {
    settings({ answerStyle: "bogus" });
    expect((await build()).sections.style).toBe(styleSection("standard"));
  });
  it("off adds no block", async () => {
    settings({ answerStyle: "off" });
    const { text, sections } = await build();
    expect(sections.style).toBeNull();
    expect(text).not.toContain(LEAD);
  });
});
