import { approvalTitle, waitingPlanCallId, type AnyPart, type ToolPart } from "@/lib/utils/messageParts";

/**
 * Pure rules for Talk mode: what part of a reply is read aloud, what the page says instead of reading
 * (code, tables, cards), and which phase the voice panel is in. No browser APIs here.
 */

/** About how much of one reply is read; the rest stays on screen. */
export const SPEAK_LIMIT = 1200;
export const CUE_CODE = "code shown on screen";
export const CUE_DIAGRAM = "diagram shown on screen";
export const CUE_TABLE = "table shown on screen";
export const CUE_REST = "the rest is on screen";
export const CUE_DETAILS = "details are on screen";
export const CUE_PLAN = "The plan is on screen; approve there or say what to change.";
export const CUE_CLARIFY = "A question is waiting. Answer on screen.";
export const CUE_ERROR = "Something went wrong, see the screen.";

/** Markdown out, words in: links become their text, code spans lose their ticks, bare URLs become "link". */
export function stripMarkdown(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<https?:[^>]*>/g, "link")
    .replace(/https?:\/\/\S+/g, "link")
    .replace(/<[^>\n]+>/g, "")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>+|[-*+]|\d+[.)])\s+/, "")
    .replace(/[*~]+/g, "")
    .replace(/(^|\s)_+|_+(?=\s|$)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

const speakable = (s: string) => (/[\p{L}\p{N}]/u.test(s) ? s : "");

/**
 * Releases the next speakable pieces of a growing reply. `offset` is how much of `text` has been consumed
 * (start at 0, feed the returned offset back). Only complete sentences go out; a code fence stays held until it
 * closes, then becomes one cue. `done` releases whatever is left. After SPEAK_LIMIT characters the reply is
 * cut with a cue and the offset becomes Infinity, so nothing more is released for that message.
 */
export function takeSpeakable(text: string, offset: number, done: boolean): { chunks: string[]; offset: number } {
  const chunks: string[] = [];
  if (offset === Infinity) return { chunks, offset };
  let at = offset;
  const out = () => ({ chunks, offset: at });

  for (;;) {
    // Whitespace between pieces is consumed with no output.
    while (at < text.length && /\s/.test(text[at])) at++;
    if (at >= text.length) return out();
    if (at >= SPEAK_LIMIT) {
      chunks.push(CUE_REST);
      at = Infinity;
      return out();
    }
    const rest = text.slice(at);
    const lineStart = text.lastIndexOf("\n", at - 1) + 1;
    const atLineStart = !text.slice(lineStart, at).trim();

    // A fence may follow a sentence on the same line when the model streams "Hi. ```py".
    const fence = /^(```|~~~)([^\n]*)(\n|$)/.exec(rest);
    if (fence) {
      if (!fence[3] && !done) return out();
      const bodyFrom = fence[0].length;
      const close = /\n[ \t]*(```|~~~)[ \t]*(\n|$)/.exec(rest.slice(bodyFrom - (fence[3] ? 1 : 0)));
      if (!close && !done) return out();
      const lang = fence[2].trim().toLowerCase();
      chunks.push(lang.startsWith("mermaid") ? CUE_DIAGRAM : CUE_CODE);
      at = close ? at + bodyFrom - (fence[3] ? 1 : 0) + close.index + close[0].length : text.length;
      continue;
    }

    if (atLineStart && rest.startsWith("|")) {
      // A table: every following line that starts with "|". It is complete once a line that does not follows.
      let end = 0;
      let closed = false;
      while (end < rest.length) {
        const nl = rest.indexOf("\n", end);
        const line = rest.slice(end, nl === -1 ? undefined : nl);
        if (nl === -1) {
          end = rest.length;
          break;
        }
        if (!line.trim().startsWith("|")) {
          closed = true;
          break;
        }
        end = nl + 1;
      }
      if (!closed && !done) return out();
      chunks.push(CUE_TABLE);
      at += end;
      continue;
    }

    // Prose: up to a sentence end followed by space, or a line end.
    const m = /([.!?…]+["')\]]*)\s|\n/.exec(rest);
    let sentence: string;
    if (m) {
      sentence = rest.slice(0, m.index + (m[1]?.length ?? 0));
      at += m.index + m[0].length;
    } else if (done) {
      sentence = rest;
      at = text.length;
    } else {
      return out();
    }
    const clean = speakable(stripMarkdown(sentence));
    if (clean) chunks.push(clean);
  }
}

type Part = AnyPart & ToolPart;
type Msg = { role?: string; parts?: unknown };

const lastAssistantParts = (messages: Msg[]): Part[] => {
  const last = messages[messages.length - 1];
  return last?.role === "assistant" && Array.isArray(last.parts) ? (last.parts as Part[]) : [];
};

/** One short cue for the turn, said instead of reading what only the screen can show. Null when there is none. */
export function turnCue(parts: unknown): string | null {
  const list = Array.isArray(parts) ? (parts as Part[]) : [];
  const waiting = list.find((p) => p?.state === "approval-requested");
  if (waiting) {
    const tool = String(waiting.type).replace(/^tool-/, "");
    return `Needs your OK: ${stripMarkdown(approvalTitle(tool, waiting.input, waiting.toolMetadata?.sendsOut === true))}. Answer on screen.`;
  }
  if (waitingPlanCallId([{ role: "assistant", parts: list }])) return CUE_PLAN;
  if (list.some((p) => p?.type === "tool-askClarification" && p.state === "input-available")) return CUE_CLARIFY;
  if (list.some((p) => p?.type === "data-spec" || p?.type === "tool-createArtifact" || p?.type === "tool-updateArtifact")) return CUE_DETAILS;
  return null;
}

export type Awaiting = "approval" | "plan" | "clarification" | null;

/** Which card, if any, the newest reply is waiting on the user for. */
export function awaitingUser(messages: Msg[]): Awaiting {
  const parts = lastAssistantParts(messages);
  if (parts.some((p) => p?.state === "approval-requested")) return "approval";
  if (waitingPlanCallId(messages)) return "plan";
  if (parts.some((p) => p?.type === "tool-askClarification" && p.state === "input-available")) return "clarification";
  return null;
}

export type TalkPhase = "listening" | "working" | "speaking" | "waiting" | "paused" | "error";

/**
 * The panel's phase. A plan card does not block listening (what is said becomes the revise feedback);
 * an approval or question card does, because a new message would settle an approval as denied.
 */
export function talkPhase(s: {
  status: string;
  speaking: boolean;
  awaiting: Awaiting;
  autoContinues: boolean;
  error: boolean;
  paused?: boolean;
}): TalkPhase {
  if (s.error) return "error";
  if (s.speaking) return "speaking";
  if (s.status === "submitted" || s.status === "streaming") return "working";
  if (s.awaiting === "approval" || s.awaiting === "clarification") return "waiting";
  if (s.autoContinues) return "working";
  if (s.paused) return "paused";
  return "listening";
}
