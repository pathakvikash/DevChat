import { approvalTitle, shouldAutoContinue, waitingPlanCallId, type AnyPart, type ToolPart } from "@/lib/utils/messageParts";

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
export const CUE_PLAN = "The plan is on screen; approve or revise it there.";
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
    } else if (rest.length >= CHUNK_MAX) {
      // A long run with no sentence end: release it in pieces rather than hold it back.
      const cut = cutPoint(rest);
      sentence = rest.slice(0, cut);
      at += cut;
    } else {
      return out();
    }
    const clean = speakable(stripMarkdown(sentence));
    if (clean) chunks.push(...capChunk(clean));
  }
}

/** One spoken chunk stays about this long: a very long utterance can stall speechSynthesis. */
export const CHUNK_MAX = 300;

/** Where to cut a long run: after the last comma or space before CHUNK_MAX, else at CHUNK_MAX. */
function cutPoint(s: string): number {
  const head = s.slice(0, CHUNK_MAX);
  const comma = head.lastIndexOf(", ") + 1; // cut after the comma
  const space = head.lastIndexOf(" ");
  const half = CHUNK_MAX / 2;
  return comma > half ? comma : space > half ? space : CHUNK_MAX;
}

function capChunk(s: string): string[] {
  const out: string[] = [];
  while (s.length > CHUNK_MAX) {
    const cut = cutPoint(s);
    out.push(s.slice(0, cut).trim());
    s = s.slice(cut).trim();
  }
  if (s) out.push(s);
  return out.filter(Boolean);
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

/** A tool call with no result yet (and not a card waiting for the user): the reply is still working. */
export function hasPendingTool(parts: unknown): boolean {
  return (Array.isArray(parts) ? (parts as Part[]) : []).some((p) => {
    if (typeof p?.type !== "string" || !p.type.startsWith("tool-")) return false;
    if (p.type === "tool-presentPlan" || p.type === "tool-askClarification") return p.state === "approval-responded";
    return p.state === "input-available" || p.state === "input-streaming" || p.state === "approval-responded";
  });
}

/**
 * Whether the newest reply still has work coming: an auto-continue or a tool call with no result. A reply the
 * user stopped (`stoppedId` is its id, from any Stop button) or that failed (status "error") has none, even
 * though its unfinished tool parts remain in the transcript.
 */
export function pendingWork(
  last: { id: string; role: string; parts: unknown[] } | undefined,
  stoppedId: string | undefined,
  status: string,
): { autoContinues: boolean; toolPending: boolean } {
  if (!last || last.role !== "assistant" || last.id === stoppedId || status === "error") return { autoContinues: false, toolPending: false };
  return { autoContinues: shouldAutoContinue(last.parts as never), toolPending: hasPendingTool(last.parts) };
}

/**
 * The panel's phase. Any card that waits for the user (approval, plan, question) blocks listening: a new
 * message would settle an approval as denied, and a plan is revised on screen, not by a new message.
 */
export function talkPhase(s: {
  status: string;
  speaking: boolean;
  awaiting: Awaiting;
  autoContinues: boolean;
  /** An unresolved tool call in the newest reply. */
  toolPending?: boolean;
  error: boolean;
  paused?: boolean;
}): TalkPhase {
  if (s.error) return "error";
  if (s.speaking) return "speaking";
  if (s.status === "submitted" || s.status === "streaming") return "working";
  if (s.awaiting) return "waiting";
  if (s.autoContinues || s.toolPending) return "working";
  if (s.paused) return "paused";
  return "listening";
}

/** Voice barge-in: the user talks over the reply when the mic is clearly above both a floor and the reply's own
 *  playback level (the speaker leaks into the mic) for this long. Starting values, to tune by ear. */
export const BARGE_FLOOR = 0.25;
export const BARGE_RATIO = 0.8;
export const BARGE_MS = 250;
export const shouldBargeIn = (mic: number, play: number, msAbove: number): boolean =>
  mic > Math.max(BARGE_FLOOR, play * BARGE_RATIO) && msAbove >= BARGE_MS;

/** Mic button: a press longer than this is hold-to-talk (released = stop); a shorter one is a click (toggle). */
export const HOLD_MS = 300;
export const isHoldPress = (pressedMs: number): boolean => pressedMs > HOLD_MS;
