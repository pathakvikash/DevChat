// Chrome's built-in Gemini Nano (the Prompt API, `LanguageModel`). It runs in the page, on this device: the only network
// call of a turn is the save POST. Design and sources: docs/design/chrome-ai.md.
import type { UIMessage, UIMessageChunk } from "ai";
import { CHROME_AI_MODEL } from "@/lib/bridge/constants";
import type { ModelInfo } from "@/app/components/conversation/types";

export type ChromeAiState = "checking" | "no-api" | "unavailable" | "downloadable" | "downloading" | "available";

/** The first connector version that lets the side panel frame use `LanguageModel` (extension/panel.html `allow`). */
export const MIN_PANEL_EXTENSION_VERSION = "0.4.0";

type Monitor = { addEventListener(type: "downloadprogress", cb: (e: { loaded: number }) => void): void };
type Session = { promptStreaming(input: string, o?: { signal?: AbortSignal }): ReadableStream<string>; destroy(): void };
type Api = {
  availability(o?: object): Promise<"unavailable" | "downloadable" | "downloading" | "available">;
  create(o?: object): Promise<Session>;
};

const getApi = (): Api | null => (typeof globalThis !== "undefined" ? ((globalThis as { LanguageModel?: Api }).LanguageModel ?? null) : null);

// The same options go to availability() and create(), as Chrome asks. No sampling parameters: they are still an origin trial.
const LANGS = [{ type: "text", languages: ["en"] }];
const OPTIONS = { expectedInputs: LANGS, expectedOutputs: LANGS };

/** What this page's Chrome says about Gemini Nano. Never throws. */
export async function probeChromeAi(): Promise<ChromeAiState> {
  const api = getApi();
  if (!api) return "no-api";
  try {
    return await api.availability(OPTIONS);
  } catch {
    return "unavailable";
  }
}

/** Starts the model download (needs a user click) and reports progress 0..1. Resolves when the model is ready. */
export async function prepareChromeAi(onProgress: (loaded: number) => void): Promise<void> {
  const session = await getApi()?.create({ ...OPTIONS, monitor: (m: Monitor) => m.addEventListener("downloadprogress", (e) => onProgress(e.loaded)) });
  session?.destroy();
}

/** True when `version` is a dotted number below `min`; a missing or unreadable version counts as below. */
export function versionBelow(version: string | null, min: string): boolean {
  if (!version || !/^\d+(\.\d+)*$/.test(version)) return true;
  const a = version.split(".").map(Number);
  const b = min.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

export type ChromeAiContext = { inPanel: boolean; extensionVersion: string | null; progress: number | null };

/** Why Gemini Nano cannot be used right now (one line), or null. */
export function chromeAiReason(state: ChromeAiState, ctx: ChromeAiContext): string | null {
  // An old connector's panel frame has no `language-model` permission, whatever the browser can do.
  if (ctx.inPanel && versionBelow(ctx.extensionVersion, MIN_PANEL_EXTENSION_VERSION)) return "Update the Orrery extension to use Gemini Nano here";
  switch (state) {
    case "no-api":
      return "Needs desktop Chrome 148 or newer";
    case "unavailable":
      return "This device can't run Gemini Nano (needs 22 GB free disk, and a GPU with over 4 GB VRAM or 16 GB RAM)";
    case "downloading":
      return `Downloading Gemini Nano… ${Math.round((ctx.progress ?? 0) * 100)}%`;
    default:
      return null;
  }
}

/** The picker entry. Text only, like the bridge's local models. */
export function chromeAiEntry(state: ChromeAiState, ctx: ChromeAiContext): ModelInfo {
  return {
    id: CHROME_AI_MODEL,
    name: "Gemini Nano",
    provider: "Chrome",
    contextWindow: 0,
    supportsTools: false,
    supportsVision: false,
    disabledReason: chromeAiReason(state, ctx) ?? undefined,
    hint: state === "downloadable" ? "First use downloads the model" : undefined,
  };
}

const textOf = (m: UIMessage) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

// ponytail: the last 12 turns, not a token count; the API drops the oldest itself on overflow, this only avoids a QuotaExceededError on long chats.
const MAX_TURNS = 12;

/** The model's system prompt and earlier turns (text only), and the prompt to answer: the last user message. */
export function toPrompts(messages: UIMessage[], system?: string): { initialPrompts: { role: string; content: string }[]; prompt: string } {
  const last = messages.at(-1);
  if (!last || last.role !== "user") throw new Error("Gemini Nano can only answer a new message");
  const earlier = messages
    .slice(0, -1)
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({ role: m.role as string, content: textOf(m) }))
    .filter((m) => m.content.trim())
    .slice(-MAX_TURNS);
  return { initialPrompts: [...(system?.trim() ? [{ role: "system", content: system }] : []), ...earlier], prompt: textOf(last) };
}

const abortError = () => new DOMException("The request was aborted", "AbortError");

/**
 * Streams one reply as UI message chunks. Chrome's promptStreaming yields deltas (not the text so far). `signal` ends both
 * the model download and the reply; the session is always destroyed.
 */
export function streamChromeAi(o: { messages: UIMessage[]; system?: string; signal?: AbortSignal; onProgress?: (loaded: number) => void }): ReadableStream<UIMessageChunk> {
  const ac = new AbortController();
  o.signal?.addEventListener("abort", () => ac.abort(), { once: true });
  const id = "chrome-ai-text";
  return new ReadableStream<UIMessageChunk>({
    start(c) {
      void (async () => {
        let session: Session | undefined;
        try {
          const api = getApi();
          if (!api) throw new Error("Needs desktop Chrome 148 or newer");
          const { initialPrompts, prompt } = toPrompts(o.messages, o.system);
          if (ac.signal.aborted) throw abortError();
          session = await api.create({
            ...OPTIONS,
            initialPrompts,
            signal: ac.signal,
            monitor: (m: Monitor) => m.addEventListener("downloadprogress", (e) => o.onProgress?.(e.loaded)),
          });
          c.enqueue({ type: "start" });
          c.enqueue({ type: "start-step" });
          c.enqueue({ type: "text-start", id });
          const reader = session.promptStreaming(prompt, { signal: ac.signal }).getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) c.enqueue({ type: "text-delta", id, delta: value });
          }
          c.enqueue({ type: "text-end", id });
          c.enqueue({ type: "finish-step" });
          c.enqueue({ type: "finish" });
          c.close();
        } catch (e) {
          // useChat treats an AbortError as a stop; anything else becomes the chat's error line.
          const aborted = ac.signal.aborted || (e instanceof DOMException && e.name === "AbortError");
          const quota = e instanceof DOMException && e.name === "QuotaExceededError";
          c.error(aborted ? abortError() : quota ? new Error("This chat is too long for Gemini Nano. Start a new chat or shorten the message.") : e);
        } finally {
          session?.destroy();
        }
      })();
    },
    cancel() {
      ac.abort();
    },
  });
}
