import { describe, it, expect, vi, beforeEach } from "vitest";
import { buildSystemPrompt } from "@/lib/chat/buildSystemPrompt";
import { buildTools, resolveActiveToolIds } from "@/lib/chat/buildTools";
import { DEFAULT_ANSWER_STYLE } from "@/lib/answerStyle";
import { GENERATIVE_UI_STUB, shouldInlineUiGuide, uiGuideText, VISUAL_GUIDE } from "@/lib/generativeUi/guide";
import { TOOL_REGISTRY } from "@/lib/registry";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/rag", () => ({ searchKb: vi.fn(), REINGEST_NOTE: "" }));
vi.mock("@/lib/memory", () => ({ getMemoryBlock: vi.fn().mockResolvedValue("") }));
vi.mock("@/lib/compression", () => ({ getCompressedContext: vi.fn().mockResolvedValue(null) }));
vi.mock("@/lib/chat/loadParentContext", () => ({ loadParentContext: vi.fn() }));
vi.mock("@/lib/settings", () => ({ getSettingsKey: vi.fn() }));

const user = (text: string) => ({ role: "user", parts: [{ type: "text", text }] });
const opts = (o: Record<string, any> = {}) => ({
  useTools: false, skillIds: [], activeToolIds: new Set<string>(), messages: [user("hi")], userId: "u", ...o,
});

describe("shouldInlineUiGuide", () => {
  it("visual style includes knowledge rules without keyword checks", () => {
    expect(shouldInlineUiGuide([user("what is mlflow")], "visual")).toBe(true);
    expect(uiGuideText("visual")).toContain("Title, icon Chips, Intro");
  });
  it("standard keeps keyword checks and omits visual-only rules", () => {
    expect(shouldInlineUiGuide([user("what is mlflow")], "standard")).toBe(false);
    expect(uiGuideText("standard")).not.toContain("Title, icon Chips, Intro");
  });
  it("uses the visual default", () => {
    expect(shouldInlineUiGuide([user("what is mlflow")])).toBe(true);
    expect(uiGuideText()).toContain("Title, icon Chips, Intro");
    expect(DEFAULT_ANSWER_STYLE).toBe("visual");
  });
  it("matches visual keywords in the latest user message", () => {
    expect(shouldInlineUiGuide([user("Compare these two")], "standard")).toBe(true);
    expect(shouldInlineUiGuide([user("show me the numbers")], "standard")).toBe(true);
    expect(shouldInlineUiGuide([user("make two charts")], "standard")).toBe(true);
    expect(shouldInlineUiGuide([user("compare these tables")], "standard")).toBe(true);
    expect(shouldInlineUiGuide([user("what is a platform?")], "standard")).toBe(false);
    expect(shouldInlineUiGuide([user("chart it"), { role: "assistant", parts: [{ type: "text", text: "ok" }] }, user("thanks")], "standard")).toBe(false);
  });
  it("matches an existing spec fence or generative UI part", () => {
    expect(shouldInlineUiGuide([{ role: "assistant", parts: [{ type: "text", text: "```spec\n{}\n```" }] }, user("thanks")], "standard")).toBe(true);
    expect(shouldInlineUiGuide([{ role: "assistant", parts: [{ type: "data-spec" }] }, user("thanks")], "standard")).toBe(true);
  });
  it("standard is false for no messages", () => expect(shouldInlineUiGuide([], "standard")).toBe(false));
});

describe("generative UI in the system prompt", () => {
  beforeEach(() => vi.clearAllMocks());

  it("tool models get compact visual guidance and load the full guide on demand", async () => {
    const r = await buildSystemPrompt(opts({ useTools: true }));
    expect(r.sections.generativeUi).toContain(VISUAL_GUIDE);
    expect(r.sections.generativeUi).toContain("call the loadUiGuide tool first");
    expect(r.text).toContain("loadUiGuide");
    expect(r.text).not.toContain(uiGuideText(DEFAULT_ANSWER_STYLE));
    expect(r.text).not.toContain(GENERATIVE_UI_STUB);
  });

  it("non-tool models default to visual rules; standard inlines the full guide only when needed", async () => {
    const { getSettingsKey } = await import("@/lib/settings");
    try {
      vi.mocked(getSettingsKey).mockImplementation(async (_u: string, k: string) => (k === "answerStyle" ? null : null) as never);
      const defaultPrompt = await buildSystemPrompt(opts());
      expect(defaultPrompt.sections.generativeUi).toBe(VISUAL_GUIDE);
      expect(defaultPrompt.sections.generativeUi).toContain("Short answers, code-only and casual chat stay plain.");

      vi.mocked(getSettingsKey).mockImplementation(async (_u: string, k: string) => (k === "answerStyle" ? "standard" : null) as never);
      expect((await buildSystemPrompt(opts())).sections.generativeUi).toBeNull();
      expect((await buildSystemPrompt(opts({ messages: [user("make a chart")] }))).sections.generativeUi).toBe(uiGuideText("standard"));
    } finally {
      vi.mocked(getSettingsKey).mockReset();
    }
  });

  it("reports the size saving", () => {
    const full = uiGuideText(DEFAULT_ANSWER_STYLE).length;
    console.log(`ui guide chars: full=${full} stub=${GENERATIVE_UI_STUB.length}`);
    expect(GENERATIVE_UI_STUB.length).toBeLessThan(full / 10);
  });
});

describe("loadUiGuide tool", () => {
  it("returns the full guide, is read-only and active by default", async () => {
    const def = TOOL_REGISTRY.loadUiGuide;
    expect(def.mutates).toBe(false);
    expect(def.internal).toBe(true);
    expect(await def.execute!({}, {})).toBe(uiGuideText(DEFAULT_ANSWER_STYLE));
    expect(resolveActiveToolIds([], []).has("loadUiGuide")).toBe(true);
  });

  it("uses the saved answer style when loading the guide", async () => {
    const { getSettingsKey } = await import("@/lib/settings");
    const def = TOOL_REGISTRY.loadUiGuide;
    try {
      vi.mocked(getSettingsKey).mockImplementation(async (_u: string, k: string) => (k === "answerStyle" ? "standard" : null) as never);
      expect(await def.execute!({}, { userId: "u" })).toBe(uiGuideText("standard"));
    } finally {
      vi.mocked(getSettingsKey).mockReset();
    }
  });

  it("is offered in every mode", async () => {
    for (const mode of ["chat", "ask", "agent", "plan"] as const) {
      const tools = await buildTools({
        activeToolIds: resolveActiveToolIds([], []), searchProvider: "duckduckgo", userId: "u", contextWindow: 8192, mode,
      });
      expect(tools).toHaveProperty("loadUiGuide");
    }
  });
});

describe("honest replies", () => {
  const BASE = "You are an assistant inside Orrery";

  it("base prompt comes first with no user prompt, naming the real model", async () => {
    const r = await buildSystemPrompt(opts({ modelId: "gpt-test-9" }));
    expect(r.text.startsWith(BASE)).toBe(true);
    expect(r.text).toContain('"gpt-test-9"');
    expect(r.text).toContain("Never invent numbers, quotes, sources, URLs or results");
  });

  it("base prompt goes before the user's system prompt", async () => {
    const r = await buildSystemPrompt(opts({ systemPrompt: "Talk like a pirate", useTools: true, modelId: "m1" }));
    expect(r.text.startsWith(BASE)).toBe(true);
    expect(r.text.indexOf(BASE)).toBeLessThan(r.text.indexOf("Talk like a pirate"));
  });

  it("tool claims follow the request: none without tools", async () => {
    const none = (await buildSystemPrompt(opts())).text;
    expect(none).toContain("no tools in this request");
    expect(none).toContain("attached files and saved memory shown here");
    expect(none).not.toContain("the tools defined in this request");
    const some = (await buildSystemPrompt(opts({ useTools: true }))).text;
    expect(some).toContain("the tools defined in this request");
    expect(some).not.toContain("no tools in this request");
  });

  it("names no specific model when a fallback may serve, and does not promise fetchUrl", async () => {
    const t = (await buildSystemPrompt(opts({ useTools: true, modelId: "primary-1", mayFallBack: true, activeToolIds: new Set(["fetchUrl"]) }))).text;
    expect(t).not.toContain("primary-1");
    expect(t).not.toContain("open it with fetchUrl before answering");
    expect(t).toContain("if you have one; otherwise say you can't open links");
  });

  it("a CLI provider prompt does not list this request's tools", async () => {
    const t = (await buildSystemPrompt(opts({ useTools: true, cli: true, modelId: "cli/x" }))).text;
    expect(t).not.toContain("the tools defined in this request");
    expect(t).not.toContain("no tools in this request");
    expect(t).toContain('"cli/x"');
  });

  it("non-tool models still get honesty lines with or without the inlined guide", async () => {
    for (const messages of [[user("hi")], [user("make a chart")]]) {
      const t = (await buildSystemPrompt(opts({ messages }))).text;
      expect(t).toContain("I can't check that");
    }
  });

  it("link clause: opens with fetchUrl when present, otherwise says it cannot open links", async () => {
    const withTool = (await buildSystemPrompt(opts({ useTools: true, activeToolIds: new Set(["fetchUrl"]) }))).text;
    expect(withTool).toContain("open it with fetchUrl before answering");
    expect(withTool).not.toContain("ask them to paste the content");
    const noTool = (await buildSystemPrompt(opts({ useTools: true, activeToolIds: new Set(["webSearch"]) }))).text;
    expect(noTool).toContain("if you have one; otherwise say you can't open links");
    expect(noTool).toContain("never describe a page from its URL or name");
    const chatOnly = (await buildSystemPrompt(opts())).text;
    expect(chatOnly).toContain("say you can't open links here and ask them to paste the content");
    expect(chatOnly).not.toContain("fetchUrl");
  });

  it("a default tool-model chat includes fetchUrl and the 'open it with fetchUrl' line", async () => {
    const active = resolveActiveToolIds([], []);
    expect(active.has("fetchUrl")).toBe(true);
    const t = (await buildSystemPrompt(opts({ useTools: true, activeToolIds: active }))).text;
    expect(t).toContain("open it with fetchUrl before answering");
  });

  it("persona wording says Orrery, not VAS", async () => {
    expect((await buildSystemPrompt(opts({ useTools: true }))).text).not.toContain("You are VAS");
    expect((await buildSystemPrompt(opts())).text).not.toContain("You are VAS");
  });

  it("sample-data rule is in the stub, the full guide and the artifact tool", () => {
    expect(GENERATIVE_UI_STUB).toContain("Sample data");
    expect(uiGuideText()).toContain("Sample data");
    expect(TOOL_REGISTRY.createArtifact.modelDescription).toContain("Sample data");
  });
});

describe("compact visual guide", () => {
  it("visual style inlines it in the prompt, with or without tools", async () => {
    const { getSettingsKey } = await import("@/lib/settings");
    vi.mocked(getSettingsKey).mockImplementation(async (_u: string, k: string) => (k === "answerStyle" ? "visual" : null) as never);
    try {
      for (const useTools of [true, false]) {
        const r = await buildSystemPrompt(opts({ useTools, messages: [user("what is mlflow")] }));
        expect(r.sections.generativeUi).toContain(VISUAL_GUIDE);
        expect(r.text.length).toBeLessThan(uiGuideText().length);
      }
    } finally {
      vi.mocked(getSettingsKey).mockReset();
    }
  });

  it("stays small and its worked example renders", async () => {
    expect(VISUAL_GUIDE.length).toBeLessThan(3500); // was 3200 before the brand slug line
    expect(VISUAL_GUIDE).toContain("never all neutral");
    expect(VISUAL_GUIDE).toContain("each with a related tone, icon, bold lead and detail");
    const example = VISUAL_GUIDE.slice(VISUAL_GUIDE.indexOf("```spec\n{"));
    const { specErrorInText } = await import("@/lib/generativeUi/composeSubmit");
    expect(specErrorInText(example)).toBeNull();
  });
});
