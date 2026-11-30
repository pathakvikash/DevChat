import { describe, it, expect } from "vitest";
import {
  awaitingUser,
  BARGE_FLOOR,
  BARGE_MS,
  shouldBargeIn,
  CHUNK_MAX,
  hasPendingTool,
  HOLD_MS,
  isHoldPress,
  pendingWork,
  CUE_CODE,
  CUE_DETAILS,
  CUE_DIAGRAM,
  CUE_PLAN,
  CUE_REST,
  CUE_TABLE,
  SPEAK_LIMIT,
  takeSpeakable,
  talkPhase,
  turnCue,
} from "@/lib/talk";

/** Feed `text` in pieces the way a stream does, collecting everything released. */
function stream(pieces: string[], offset = 0) {
  const chunks: string[] = [];
  let text = "";
  pieces.forEach((p, i) => {
    text += p;
    const r = takeSpeakable(text, offset, i === pieces.length - 1);
    chunks.push(...r.chunks);
    offset = r.offset;
  });
  return { chunks, offset };
}

describe("takeSpeakable", () => {
  it("holds back a partial sentence and releases it once it is complete", () => {
    expect(takeSpeakable("Hello there. How are", 0, false)).toEqual({ chunks: ["Hello there."], offset: 13 });
    expect(takeSpeakable("Hello there. How are you? ", 13, false).chunks).toEqual(["How are you?"]);
  });

  it("holds a final period until more text or done", () => {
    expect(takeSpeakable("All set.", 0, false).chunks).toEqual([]);
    expect(takeSpeakable("All set.", 0, true).chunks).toEqual(["All set."]);
  });

  it("does not split inside numbers", () => {
    expect(takeSpeakable("Pi is 3.14 today. Next", 0, false).chunks).toEqual(["Pi is 3.14 today."]);
  });

  it("holds an open code fence until it closes, then reads one cue", () => {
    const open = "Here it is.\n```ts\nconst a = 1.\nconst b = 2.\n";
    const r1 = takeSpeakable(open, 0, false);
    expect(r1.chunks).toEqual(["Here it is."]);
    const closed = open + "```\nDone now. ";
    const r2 = takeSpeakable(closed, r1.offset, false);
    expect(r2.chunks).toEqual([CUE_CODE, "Done now."]);
  });

  it("reads a code block as its cue only once, even streamed in small pieces", () => {
    const { chunks } = stream(["Hi. ", "```py\nprint(1)", "\n```", "\nBye. ", "Ok."]);
    expect(chunks).toEqual(["Hi.", CUE_CODE, "Bye.", "Ok."]);
  });

  it("cues a block the reply ended inside of when done", () => {
    expect(takeSpeakable("```js\nlet x", 0, true).chunks).toEqual([CUE_CODE]);
  });

  it("cues mermaid and tables", () => {
    expect(takeSpeakable("```mermaid\ngraph TD\nA-->B\n```\n", 0, true).chunks).toEqual([CUE_DIAGRAM]);
    const t = "| a | b |\n|---|---|\n| 1 | 2 |\n";
    expect(takeSpeakable(t, 0, false).chunks).toEqual([]);
    expect(takeSpeakable(t + "After the table.\n", 0, false).chunks).toEqual([CUE_TABLE, "After the table."]);
    expect(takeSpeakable(t, 0, true).chunks).toEqual([CUE_TABLE]);
  });

  it("turns links into their text and strips markdown", () => {
    const r = takeSpeakable("See [the docs](https://x.dev/a) for **bold** and `code` and https://y.dev now.\n", 0, false);
    expect(r.chunks).toEqual(["See the docs for bold and code and link now."]);
    expect(takeSpeakable("## A heading\n- one item\n", 0, true).chunks).toEqual(["A heading", "one item"]);
  });

  it("keeps offsets right across chunks and across an auto-continue", () => {
    const first = "One. Two. Thr";
    const a = takeSpeakable(first, 0, false);
    expect(a.chunks).toEqual(["One.", "Two."]);
    // The reply stops (a tool ran), then carries on in the same message: the offset still points at "Thr".
    const b = takeSpeakable("One. Two. Three. Four. ", a.offset, false);
    expect(b.chunks).toEqual(["Three.", "Four."]);
    expect(takeSpeakable("One. Two. Three. Four. ", b.offset, true).chunks).toEqual([]);
  });

  it("caps one chunk at about 300 characters, cutting on a comma or space", () => {
    const sentence = Array.from({ length: 120 }, (_, i) => `word${i},`).join(" ") + " end.";
    const r = takeSpeakable(sentence + " ", 0, false);
    expect(r.chunks.length).toBeGreaterThan(2);
    for (const c of r.chunks) expect(c.length).toBeLessThanOrEqual(CHUNK_MAX);
    expect(r.chunks.join(" ").replace(/\s+/g, " ")).toBe(sentence);
  });

  it("prefers the last comma over a later space when it cuts", () => {
    // A comma at about 250, then more words with spaces up to past 300.
    const run = "a".repeat(250) + ", " + "bb ".repeat(40) + "end. ";
    const r = takeSpeakable(run, 0, false);
    expect(r.chunks[0]).toBe("a".repeat(250) + ",");
  });

  it("releases a long run with no sentence end while the stream is still going", () => {
    const run = "alpha beta gamma ".repeat(40);
    const r = takeSpeakable(run, 0, false);
    expect(r.chunks.length).toBeGreaterThan(0);
    expect(r.chunks[0].length).toBeLessThanOrEqual(CHUNK_MAX);
    expect(r.offset).toBeGreaterThan(0);
  });

  it("stops after about 1200 characters with a cue, once", () => {
    const text = "This is a sentence. ".repeat(100);
    const r = takeSpeakable(text, 0, true);
    expect(r.chunks[r.chunks.length - 1]).toBe(CUE_REST);
    expect(r.chunks.length).toBeGreaterThan(10);
    expect(r.chunks.join(" ").length).toBeLessThan(SPEAK_LIMIT + 100);
    expect(r.offset).toBe(Infinity);
    expect(takeSpeakable(text + "More. ", r.offset, true).chunks).toEqual([]);
  });
});

describe("turnCue", () => {
  it("is null for plain text and reasoning or tool parts", () => {
    expect(turnCue([{ type: "text", text: "hi" }, { type: "reasoning", text: "x" }, { type: "tool-webSearch", state: "output-available" }])).toBeNull();
  });
  it("says details are on screen for generative UI and artifacts", () => {
    expect(turnCue([{ type: "data-spec" }])).toBe(CUE_DETAILS);
    expect(turnCue([{ type: "tool-createArtifact", state: "output-available" }])).toBe(CUE_DETAILS);
  });
  it("names the approval", () => {
    const cue = turnCue([{ type: "tool-Bash", state: "approval-requested", input: { command: "ls" }, approval: { id: "a" } }]);
    expect(cue).toBe("Needs your OK: Run a command. Answer on screen.");
  });
  it("cues a plan", () => {
    expect(turnCue([{ type: "tool-presentPlan", state: "input-available", toolCallId: "p" }])).toBe(CUE_PLAN);
  });
});

const asst = (parts: unknown[]) => [{ role: "user", parts: [] }, { role: "assistant", parts }];

describe("awaitingUser", () => {
  it("is null with nothing waiting or when the last message is the user's", () => {
    expect(awaitingUser([])).toBeNull();
    expect(awaitingUser(asst([{ type: "text", text: "x" }]))).toBeNull();
    expect(awaitingUser([{ role: "assistant", parts: [{ type: "tool-Bash", state: "approval-requested" }] }, { role: "user", parts: [] }])).toBeNull();
  });
  it("finds each kind of card", () => {
    expect(awaitingUser(asst([{ type: "tool-Write", state: "approval-requested" }]))).toBe("approval");
    expect(awaitingUser(asst([{ type: "tool-presentPlan", state: "input-available", toolCallId: "p" }]))).toBe("plan");
    expect(awaitingUser(asst([{ type: "tool-askClarification", state: "input-available" }]))).toBe("clarification");
  });
  it("ignores answered cards", () => {
    expect(awaitingUser(asst([{ type: "tool-presentPlan", state: "output-available", toolCallId: "p" }]))).toBeNull();
    expect(awaitingUser(asst([{ type: "tool-Bash", state: "output-denied" }]))).toBeNull();
  });
});

describe("pendingWork", () => {
  const tool = { type: "tool-calculator", state: "input-available" };
  const reply = { id: "a1", role: "assistant", parts: [tool] };
  it("reports an unresolved tool call while the reply is live", () => {
    expect(pendingWork(reply, undefined, "ready")).toEqual({ autoContinues: false, toolPending: true });
  });
  it("is quiet once that reply was stopped, by id, from any Stop button", () => {
    expect(pendingWork(reply, "a1", "ready")).toEqual({ autoContinues: false, toolPending: false });
    const phase = talkPhase({ status: "ready", speaking: false, awaiting: null, error: false, ...pendingWork(reply, "a1", "ready") });
    expect(phase).toBe("listening");
  });
  it("is quiet after an error mid tool call", () => {
    expect(pendingWork(reply, undefined, "error")).toEqual({ autoContinues: false, toolPending: false });
  });
  it("a newer reply is not covered by an older stop", () => {
    expect(pendingWork({ ...reply, id: "a2" }, "a1", "ready").toolPending).toBe(true);
  });
  it("is quiet when the last message is the user's", () => {
    expect(pendingWork({ id: "u", role: "user", parts: [] }, undefined, "ready")).toEqual({ autoContinues: false, toolPending: false });
  });
});

describe("talkPhase", () => {
  const base = { status: "ready", speaking: false, awaiting: null, autoContinues: false, error: false } as const;
  it("listens when idle", () => expect(talkPhase(base)).toBe("listening"));
  it("works while the stream runs, and keeps working through a tool run", () => {
    expect(talkPhase({ ...base, status: "submitted" })).toBe("working");
    expect(talkPhase({ ...base, status: "streaming" })).toBe("working");
  });
  it("speaks while the reply is read, even if the stream is still going", () => {
    expect(talkPhase({ ...base, speaking: true })).toBe("speaking");
    expect(talkPhase({ ...base, status: "streaming", speaking: true })).toBe("speaking");
  });
  it("waits when ready but an approval or question card waits", () => {
    expect(talkPhase({ ...base, awaiting: "approval" })).toBe("waiting");
    expect(talkPhase({ ...base, awaiting: "clarification" })).toBe("waiting");
  });
  it("waits with a plan card waiting: it is revised on screen", () => {
    expect(talkPhase({ ...base, awaiting: "plan" })).toBe("waiting");
  });
  it("is working, not listening, while a tool call has no result", () => {
    expect(talkPhase({ ...base, toolPending: true })).toBe("working");
  });
  it("hasPendingTool: unresolved calls count, finished calls and waiting cards do not", () => {
    expect(hasPendingTool([{ type: "tool-calculator", state: "input-available" }])).toBe(true);
    expect(hasPendingTool([{ type: "tool-Bash", state: "approval-responded" }])).toBe(true);
    expect(hasPendingTool([{ type: "tool-calculator", state: "output-available" }, { type: "text", text: "x" }])).toBe(false);
    expect(hasPendingTool([{ type: "tool-presentPlan", state: "input-available" }])).toBe(false);
    expect(hasPendingTool([{ type: "tool-askClarification", state: "input-available" }])).toBe(false);
    expect(hasPendingTool(undefined)).toBe(false);
  });
  it("is not listening when ready but the reply auto-continues", () => {
    expect(talkPhase({ ...base, autoContinues: true })).toBe("working");
  });
  it("is paused when the user paused the mic and nothing else is going on", () => {
    expect(talkPhase({ ...base, paused: true })).toBe("paused");
    expect(talkPhase({ ...base, paused: true, speaking: true })).toBe("speaking");
  });
  it("error wins over everything", () => {
    expect(talkPhase({ ...base, error: true, speaking: true, awaiting: "approval", status: "streaming" })).toBe("error");
  });
});

describe("shouldBargeIn", () => {
  it("fires only when the mic beats the floor and the playback level for long enough", () => {
    expect(shouldBargeIn(0.5, 0, BARGE_MS)).toBe(true);
    expect(shouldBargeIn(0.5, 0, BARGE_MS - 1)).toBe(false);
    expect(shouldBargeIn(BARGE_FLOOR, 0, 1000)).toBe(false);
    expect(shouldBargeIn(0.5, 0.7, 1000)).toBe(false); // the speaker leaking into the mic
    expect(shouldBargeIn(0.9, 0.7, 1000)).toBe(true);
  });
});

describe("isHoldPress", () => {
  it("a press longer than HOLD_MS is a hold, anything up to it is a click", () => {
    expect(isHoldPress(0)).toBe(false);
    expect(isHoldPress(HOLD_MS)).toBe(false);
    expect(isHoldPress(HOLD_MS + 1)).toBe(true);
  });
});
