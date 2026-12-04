import { afterEach, describe, expect, it, vi } from "vitest";
import type { UIMessage } from "ai";
import { chromeAiEntry, chromeAiReason, probeChromeAi, streamChromeAi, toPrompts, versionBelow } from "@/lib/chromeAi";
import { buildSavePayload } from "@/lib/bridge/client";

const msg = (role: "user" | "assistant", text: string): UIMessage => ({ id: `${role}-${text}`, role, parts: [{ type: "text", text }] });
const page = { inPanel: false, extensionVersion: null, progress: null };

afterEach(() => vi.unstubAllGlobals());

describe("chromeAiReason", () => {
  it("says why Gemini Nano cannot be used, one line each", () => {
    expect(chromeAiReason("no-api", page)).toBe("Needs desktop Chrome 148 or newer");
    expect(chromeAiReason("unavailable", page)).toMatch(/22 GB/);
    expect(chromeAiReason("downloading", { ...page, progress: 0.426 })).toBe("Downloading Gemini Nano… 43%");
    expect(chromeAiReason("available", page)).toBeNull();
    expect(chromeAiReason("downloadable", page)).toBeNull();
  });

  it("asks for an extension update in the panel below 0.4.0, whatever Chrome says", () => {
    const panel = (extensionVersion: string | null) => ({ inPanel: true, extensionVersion, progress: null });
    for (const v of [null, "0.2.0", "0.3.9"]) expect(chromeAiReason("available", panel(v))).toBe("Update the Orrery extension to use Gemini Nano here");
    expect(chromeAiReason("available", panel("0.4.0"))).toBeNull();
    expect(chromeAiReason("available", panel("0.10.0"))).toBeNull();
  });

  it("makes a text-only entry that downloads on first use", () => {
    const e = chromeAiEntry("downloadable", page);
    expect(e).toMatchObject({ id: "chrome/gemini-nano", provider: "Chrome", supportsTools: false, supportsVision: false, hint: "First use downloads the model" });
    expect(e.disabledReason).toBeUndefined();
  });

  it("compares dotted versions", () => {
    expect(versionBelow("0.3.0", "0.4.0")).toBe(true);
    expect(versionBelow("0.4", "0.4.0")).toBe(false);
    expect(versionBelow("x", "0.4.0")).toBe(true);
  });
});

describe("probeChromeAi", () => {
  it("reports no-api without the global, and the availability otherwise", async () => {
    expect(await probeChromeAi()).toBe("no-api");
    vi.stubGlobal("LanguageModel", { availability: vi.fn(async () => "downloadable") });
    expect(await probeChromeAi()).toBe("downloadable");
    vi.stubGlobal("LanguageModel", { availability: vi.fn(async () => { throw new Error("blocked"); }) });
    expect(await probeChromeAi()).toBe("unavailable");
  });
});

describe("toPrompts", () => {
  it("keeps the system prompt and earlier text turns, and answers the last user message", () => {
    const m: UIMessage = { id: "a", role: "assistant", parts: [{ type: "step-start" }, { type: "text", text: "two" }] };
    expect(toPrompts([msg("user", "one"), m, msg("user", "three")], "Be brief")).toEqual({
      initialPrompts: [{ role: "system", content: "Be brief" }, { role: "user", content: "one" }, { role: "assistant", content: "two" }],
      prompt: "three",
    });
  });

  it("refuses a chat that does not end with a user message", () => {
    expect(() => toPrompts([msg("user", "a"), msg("assistant", "b")])).toThrow();
  });

  it("keeps only the last 12 earlier turns", () => {
    const many = Array.from({ length: 30 }, (_, i) => msg(i % 2 ? "assistant" : "user", `m${i}`));
    expect(toPrompts([...many, msg("user", "now")]).initialPrompts).toHaveLength(12);
  });
});

const fakeModel = (chunks: string[], hold?: Promise<void>) => {
  const destroy = vi.fn();
  const create = vi.fn(async (o: { signal?: AbortSignal; monitor?: (m: EventTarget) => void }) => {
    const mon = new EventTarget();
    o.monitor?.(Object.assign(mon, { addEventListener: mon.addEventListener.bind(mon) }));
    mon.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: 1 }));
    return {
      destroy,
      promptStreaming: (_: string, p: { signal?: AbortSignal }) =>
        new ReadableStream<string>({
          async start(c) {
            for (const ch of chunks) c.enqueue(ch);
            if (hold) {
              await hold;
              return p.signal?.aborted ? c.error(new DOMException("aborted", "AbortError")) : c.close();
            }
            c.close();
          },
        }),
    };
  });
  vi.stubGlobal("LanguageModel", { availability: vi.fn(async () => "available"), create });
  return { create, destroy };
};

const drain = async (s: ReadableStream<{ type: string; delta?: string }>) => {
  const out: { type: string; delta?: string }[] = [];
  const r = s.getReader();
  for (;;) {
    const { done, value } = await r.read();
    if (done) return out;
    out.push(value);
  }
};

describe("streamChromeAi", () => {
  it("wraps the deltas in UI message chunks and destroys the session", async () => {
    const { create, destroy } = fakeModel(["Hel", "lo"]);
    const progress: number[] = [];
    const chunks = await drain(streamChromeAi({ messages: [msg("user", "hi")], onProgress: (p) => progress.push(p) }));
    expect(chunks.map((c) => c.type)).toEqual(["start", "start-step", "text-start", "text-delta", "text-delta", "text-end", "finish-step", "finish"]);
    expect(chunks.filter((c) => c.type === "text-delta").map((c) => c.delta).join("")).toBe("Hello");
    expect(create.mock.calls[0][0]).toMatchObject({ expectedInputs: [{ type: "text" }], initialPrompts: [] });
    expect(progress).toEqual([1]);
    expect(destroy).toHaveBeenCalledOnce();
  });

  it("ends with an AbortError when the signal aborts, and still destroys the session", async () => {
    let release!: () => void;
    const { destroy } = fakeModel(["a"], new Promise<void>((r) => (release = r)));
    const ac = new AbortController();
    const reader = streamChromeAi({ messages: [msg("user", "hi")], signal: ac.signal }).getReader();
    expect((await reader.read()).value).toMatchObject({ type: "start" });
    ac.abort();
    release();
    await expect(
      (async () => {
        for (;;) if ((await reader.read()).done) return;
      })(),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(destroy).toHaveBeenCalled();
  });

  it("turns a too-long prompt into a readable error", async () => {
    vi.stubGlobal("LanguageModel", { create: vi.fn(async () => { throw new DOMException("too big", "QuotaExceededError"); }) });
    await expect(drain(streamChromeAi({ messages: [msg("user", "hi")] }))).rejects.toThrow(/too long for Gemini Nano/);
  });
});

describe("buildSavePayload for Gemini Nano", () => {
  it("drops a tool part and keeps the model id", () => {
    const messages = [msg("user", "hi"), { id: "a1", role: "assistant", parts: [{ type: "text", text: "yo" }, { type: "dynamic-tool", toolName: "x", toolCallId: "t", state: "output-available" }] }];
    const p = buildSavePayload({ messages, model: "chrome/gemini-nano", continuing: false, savedUserIds: new Set() });
    expect(p?.assistant.model).toBe("chrome/gemini-nano");
    expect(p?.assistant.parts.map((x) => x.type)).toEqual(["text"]);
  });
});
