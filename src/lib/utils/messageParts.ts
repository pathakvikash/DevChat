import { AGENT_DELIVERED } from "@/lib/utils/agentLink";

/**
 * Shared types and helpers for AI-SDK `parts`. The same `FilePart` /
 * `ToolPart` shape was previously declared inline in five different files
 * (MessageBubble, MessageContent, ToolInvocation, FileAttachments, and the
 * chat route); keeping it here makes the chat UI consistent and lets the
 * `lib` layer reason about messages without depending on the UI.
 */

export interface FilePart {
  type: "file" | "image";
  mediaType?: string;
  url?: string;
  image?: string;
  filename?: string;
}

export interface ToolPart {
  type: string;
  toolCallId?: string;
  state?: string;
  input?: any;
  output?: any;
  errorText?: string;
  /** Set while a call waits for the user, and after an answer (approval states). */
  approval?: { id?: string; approved?: boolean; reason?: string };
  /** Set by the server on a call that can send data out of a chat with a working folder. */
  toolMetadata?: { sendsOut?: boolean; folder?: string };
}

export interface AnyPart {
  type: string;
  [k: string]: unknown;
}

/**
 * Concatenate the text portions of a UIMessage-shaped `parts` array.
 * Accepts either `parts: Part[]` (AI SDK v5) or the older
 * `{ content: string }` shape used by some legacy call sites.
 */
export function extractText(message: unknown): string {
  if (!message || typeof message !== "object") return "";
  const m = message as { content?: unknown; parts?: unknown };
  if (typeof m.content === "string") return m.content;
  if (Array.isArray(m.parts)) {
    return m.parts
      .filter((p: any) => p?.type === "text")
      .map((p: any) => p?.text || "")
      .join("");
  }
  return "";
}

/** Type guard for tool-call parts (type === "tool-<name>"). */
export function isToolPart(part: AnyPart): part is AnyPart & ToolPart {
  return typeof part?.type === "string" && part.type.startsWith("tool-");
}

/** The answer to a `presentPlan` card, sent back to the model as the tool's output. */
export type PlanDecision =
  | { action: "approve"; mode: "ask" | "agent" }
  | { action: "revise"; feedback: string };

/** The id of the plan card still waiting for an answer in the latest message, if any. */
export function waitingPlanCallId(messages: Array<{ role?: string; parts?: unknown }>): string | undefined {
  const last = messages[messages.length - 1];
  if (last?.role !== "assistant" || !Array.isArray(last.parts)) return undefined;
  const plan = (last.parts as any[]).find((p) => p?.type === "tool-presentPlan" && p.state === "input-available");
  return typeof plan?.toolCallId === "string" ? plan.toolCallId : undefined;
}

/** Denial reason for an approval the user never answered (shown as "Not answered"). */
export const NOT_ANSWERED = "The user did not answer this request.";

/** Only the latest message can still be answered. Older approval cards and plan cards show as
 *  settled (the model gets the same denial from normalizeToolParts, so nothing here is sent back). */
export function settleStaleParts<T extends { type?: string; state?: string; approval?: any }>(
  parts: T[],
  isLatest: boolean,
): T[] {
  if (isLatest) return parts;
  return parts.map((p) => {
    if (p?.state === "approval-requested") {
      return { ...p, state: "output-denied", approval: { id: p.approval?.id, approved: false, reason: NOT_ANSWERED } };
    }
    if (p?.type === "tool-presentPlan" && p.state === "input-available") {
      return { ...p, state: "output-denied", approval: { approved: false, reason: "Replaced by a newer plan" } };
    }
    return p;
  });
}

/** Claude Code tools that may be allowed for the rest of a chat. Bash and everything else always asks. */
export const CHAT_ALLOWABLE_TOOLS: ReadonlySet<string> = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** Tools whose card the untrusted gate can raise (a model-built URL, or external text in the chat): the gate ignores the
 *  chat's allow list, so "Allow for this chat" would promise something it cannot keep. HTML artifacts are gated too. */
export function askedByUntrustedGate(toolName: string, input: unknown): boolean {
  if (toolName === "createArtifact" || toolName === "updateArtifact") return (input as { type?: string } | null)?.type === "html";
  return (
    toolName.startsWith("mcp_") ||
    ["fetchUrl", "executeCode", "rememberFact", "forgetFact", "searchChats", "readChat", "sendToChat", "runAgent", "messageAgent"].includes(toolName)
  );
}

/** A short preview of an edit: at most `max` removed and `max` added lines, each cut side ends in "…". */
export function editPreview(input: unknown, max = 6): { minus: string[]; plus: string[] } {
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof i.old_string !== "string" || typeof i.new_string !== "string") return { minus: [], plus: [] };
  const side = (text: string, mark: string) => {
    const lines = text.split("\n");
    const cut = lines.length > max;
    return [...(cut ? lines.slice(0, max) : lines).map((l) => `${mark} ${l}`), ...(cut ? ["…"] : [])];
  };
  return { minus: side(i.old_string, "-"), plus: side(i.new_string, "+") };
}

// Zero-width, direction and invisible format marks (they reorder or hide text), line/paragraph separators,
// BOM, tag characters, and control characters but for \n and \t.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u061C\u200B-\u200F\u2028-\u202E\u2060-\u2064\u2066-\u2069\uFEFF\u{E0000}-\u{E007F}]/gu;
const escapeChar = (c: string) => {
  const code = c.codePointAt(0) ?? 0;
  return code > 0xffff ? `\\u{${code.toString(16).toUpperCase()}}` : `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`;
};

/** Text with its invisible characters written out (`\u202E`), for a place that cannot style them. */
export function showHidden(text: string): string {
  return text.replace(HIDDEN, escapeChar);
}

/** The same, as runs, so a card can style the written-out characters apart from the text. */
export function hiddenRuns(text: string): Array<{ text: string; hidden: boolean }> {
  const runs: Array<{ text: string; hidden: boolean }> = [];
  let at = 0;
  for (const m of text.matchAll(HIDDEN)) {
    if (m.index > at) runs.push({ text: text.slice(at, m.index), hidden: false });
    runs.push({ text: escapeChar(m[0]), hidden: true });
    at = m.index + m[0].length;
  }
  if (at < text.length) runs.push({ text: text.slice(at), hidden: false });
  return runs;
}

/** One line (or one text) of an approval card's main block. */
export interface ApprovalLine {
  text: string;
  tone?: "add" | "del" | "muted";
}

/** Everything an approval card shows about a call. Nothing is cut and no key is dropped. */
export interface ApprovalDetails {
  /** What will run: a command, a file's path and content, or every edit as a diff. */
  block: ApprovalLine[];
  /** How many lines the block runs to; the card says so above a long one. */
  lines: number;
  /** The model's own account of the call. It is the model's claim, so it is shown apart from what runs. */
  description?: string;
  /** Every key the block does not show. */
  rest: Array<[string, string]>;
}

const asText = (v: unknown) => (typeof v === "string" ? v : (JSON.stringify(v, null, 2) ?? ""));

export function approvalDetails(toolName: string, input: unknown): ApprovalDetails {
  const i = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const shown = new Set<string>();
  const block: ApprovalLine[] = [];
  const diff = (edit: unknown): ApprovalLine[] => {
    const d = editPreview(edit, Infinity);
    return [...d.minus, ...d.plus].map((text) => ({ text, tone: text.startsWith("+") ? "add" : "del" }));
  };
  if (toolName === "Bash" && typeof i.command === "string") {
    shown.add("command");
    block.push({ text: i.command });
  } else if (toolName === "Write" && typeof i.content === "string") {
    shown.add("file_path").add("content");
    block.push({ text: asText(i.file_path), tone: "muted" }, { text: i.content });
  } else if (toolName === "MultiEdit" && Array.isArray(i.edits)) {
    shown.add("edits");
    i.edits.forEach((edit, n, all) => {
      if (all.length > 1) block.push({ text: `Edit ${n + 1} of ${all.length}`, tone: "muted" });
      const lines = diff(edit);
      block.push(...(lines.length ? lines : [{ text: asText(edit) }]));
    });
  } else if (diff(i).length) {
    shown.add("old_string").add("new_string");
    block.push(...diff(i));
  }
  // What leaves the computer is shown in full, in the block, never only in the rows.
  const out = { executeCode: "code", fetchUrl: "url", webSearch: "query", rememberFact: "value", createArtifact: "content", updateArtifact: "content" }[toolName];
  if (out && typeof i[out] === "string") {
    shown.add(out);
    block.push({ text: i[out] as string });
  }
  const description = typeof i.description === "string" && i.description ? i.description : undefined;
  if (description) shown.add("description");
  const lines = block.reduce((n, l) => n + l.text.split("\n").length, 0);
  return { block, lines, description, rest: Object.entries(i).filter(([k]) => !shown.has(k)).map(([k, v]) => [k, asText(v)]) };
}

/** Approval reasons the page writes: shown as "Allowed for this chat", "Denied", "Stopped". */
export const ALLOWED_FOR_CHAT = "Allowed for this chat";
export const DENIED_BY_USER = "The user denied this action.";
export const STOPPED_REPLY = "The reply was stopped before this ran.";
export const STOPPED_WHILE_RUNNING = "Stopped while it was running; it may have finished.";

/** Card title by tool, as UX 3.10 lists them. */
export function approvalTitle(toolName: string, input: any, sendsOut = false): string {
  const i = input ?? {};
  // In a chat that asks before sending data out, an artifact only asks when it is a page that runs script.
  // An update carries no type, so it keeps the general title below.
  if (sendsOut && toolName === "createArtifact" && i.type === "html") return "Create an HTML page";
  if (toolName === "createArtifact") return `Create artifact "${i.title ?? "Untitled"}"`;
  if (toolName === "updateArtifact") return `Update artifact "${i.title ?? i.artifactId ?? ""}"`;
  if (toolName === "createTodo" || toolName === "createTodos" || toolName === "updateTodo") return "Update the todo list";
  if (toolName === "rememberFact") return "Remember a fact for other chats";
  if (toolName === "executeCode") return i.language === "python" ? "Run Python code" : "Run JavaScript code";
  if (toolName === "fetchUrl") return `Fetch ${showHidden(String(i.url ?? ""))}`;
  if (toolName === "webSearch") return `Search the web for "${showHidden(String(i.query ?? ""))}"`;
  if (toolName === "forgetFact") return `Forget memory: "${i.key ?? ""}"`;
  // Claude Code's own tools, asked for in Ask mode.
  if (toolName === "Edit" || toolName === "MultiEdit") return `Edit ${showHidden(String(i.file_path ?? ""))}`;
  // Write replaces a file that exists, so it is never worded as creating one.
  if (toolName === "Write") return `Write file ${showHidden(String(i.file_path ?? ""))}`;
  if (toolName === "Bash") return "Run a command";
  if (toolName.startsWith("mcp_")) return `Run ${toolName.replace(/^mcp_[^_]*_/, "")} on an MCP server`;
  return `Run ${toolName}`;
}

/** True for a tool call the server marked to ask first: the browser must not run it when it arrives, the card does. */
export const waitsForApproval = (call: { toolMetadata?: { sendsOut?: boolean; folder?: string } }): boolean => call.toolMetadata?.sendsOut === true;

/** True when a card still waits for an answer or runs after one: the SDK sends once all are done.
 *  A waiting executeCode card is left out: Allow runs it in the browser and adds its result directly, so it never
 *  reaches `approval-responded` and the SDK auto-send would not fire. A Deny does reach it. */
export const hasApprovalCards = (parts: unknown): boolean =>
  Array.isArray(parts) &&
  parts.some((p: any) => p?.state === "approval-responded" || (p?.state === "approval-requested" && p?.type !== "tool-executeCode"));

/** A stopped reply: every card still waiting is denied, so nothing runs when it is resumed. */
export function denyOpenApprovals(parts: any[]): any[] {
  return parts.map((p) => {
    if (p?.state === "approval-responded") {
      if (p.approval?.approved === false) return { ...p, state: "output-denied" };
      const { approval: _approval, ...rest } = p;
      return { ...rest, state: "output-error", errorText: STOPPED_WHILE_RUNNING };
    }
    if (p?.state !== "approval-requested") return p;
    if (!p.approval?.id) return { ...p, state: "output-error", errorText: "Stopped before it ran." };
    return { ...p, state: "output-denied", approval: { id: p.approval.id, approved: false, reason: STOPPED_REPLY } };
  });
}

/** Fire a follow-up after `executeCode`, or after a plan card is revised. Trailing reasoning and
 *  step-start parts don't count as an answer. `askClarification` is excluded: the user's own reply
 *  sends it. An approved plan sends its own visible message, and a waiting card never resumes. */
export function shouldAutoContinue(parts: AnyPart[] | undefined): boolean {
  const list = (parts ?? []).filter((p) => p?.type !== "reasoning" && p?.type !== "step-start");
  if (list.some((p) => (p as ToolPart).state === "approval-requested")) return false;
  const tail = list.pop();
  if (tail?.type === "tool-presentPlan") {
    const { state, output } = tail as ToolPart;
    return (state === "output-available" || state === "result") && (output as PlanDecision | undefined)?.action === "revise";
  }
  // A delivered sendToChat goes back to the model so it can carry on. The first refusal in a reply also
  // goes back so the model can answer the user; a second one ends the turn, so retries can't loop.
  if (tail?.type === "tool-sendToChat") {
    const { state, output } = tail as ToolPart;
    if (state !== "output-available" && state !== "result") return false;
    if (output === AGENT_DELIVERED) return true;
    return [...list, tail].filter((p) => p.type === "tool-sendToChat" && (p as ToolPart).output !== AGENT_DELIVERED).length === 1;
  }
  // The page's answer from the browser panel goes back to the model, once every call of the step has one.
  if (tail?.type === "tool-browserReadPage" || tail?.type === "tool-browserListTabs") {
    // Capped like sendToChat: a page that keeps asking for another read can't loop.
    if (list.filter((p) => p.type === "tool-browserReadPage" || p.type === "tool-browserListTabs").length + 1 > 8) return false;
    return !list.some((p) => (p as ToolPart).state === "input-available") && ((tail as ToolPart).state === "output-available" || (tail as ToolPart).state === "result");
  }
  if (tail?.type !== "tool-executeCode") return false;
  const { state } = tail as ToolPart;
  return state === "output-available" || state === "result";
}

/**
 * Synthetic marker inserted by `buildMessagesFromConversation` so the
 * chat timeline can show a `CompressionEvent` card at the right point.
 * Not a real AI-SDK role; UI-only.
 */
export interface CompressionEventPart {
  type: "compression-event";
  summary: string;
  compressedAt: string;
  beforeTokens?: number;
  afterTokens?: number;
  reductionPercent?: number;
  beforeMessages?: number;
}

export function findCompressionEvent(
  parts: AnyPart[],
): CompressionEventPart | null {
  const p = parts.find((x) => x?.type === "compression-event");
  return (p as CompressionEventPart | undefined) ?? null;
}

/** Stable id for a tool part: prefer the SDK-assigned `toolCallId`, fall
 *  back to its position in the array so React keys never collide. */
function toolKey(part: AnyPart & ToolPart, index: number): string {
  return part.toolCallId || `tool-${index}`;
}

/**
 * Group adjacent tool parts by `toolCallId` so a single tool call (the
 * `output-available` part and the later `result` part) renders as one
 * `<ToolInvocation />` instead of two.
 *
 * Pure function, no React. Returns a flat list of either tool-groups or
 * non-tool parts in their original order, suitable for `messages.map`.
 */
export type GroupedItem =
  | { type: "tool-group"; key: string; parts: Array<AnyPart & ToolPart> }
  | { type: "other"; key: string; part: AnyPart; index: number };

export function groupToolParts(parts: AnyPart[]): GroupedItem[] {
  const groups = new Map<string, Array<AnyPart & ToolPart>>();
  const out: GroupedItem[] = [];
  // Claude Code's second card is asked in a later step that announces its call again, so the reply holds the call
  // twice. The earlier one only ever says "input-available": skipped, so the call shows once, where it is answered.
  const lastAt = new Map<string, number>();
  parts.forEach((p, i) => isToolPart(p) && p.toolCallId && lastAt.set(p.toolCallId, i));

  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (isToolPart(p)) {
      if (p.state === "input-available" && p.toolCallId && (lastAt.get(p.toolCallId) ?? i) > i) continue;
      const key = toolKey(p, i);
      if (!groups.has(key)) {
        groups.set(key, []);
        out.push({ type: "tool-group", key, parts: groups.get(key)! });
      }
      groups.get(key)!.push(p);
    } else {
      out.push({ type: "other", key: `part-${i}`, part: p, index: i });
    }
  }

  return out;
}

/**
 * Build the AI-SDK `parts` array (and a list of lightweight attachment
 * metadata) for a new user message given the current input text and a
 * set of files the user has attached.
 *
 * Images are converted to data URLs in-browser. Text-y files are read
 * with `FileReader`-equivalent APIs and inlined as code blocks. PDFs and
 * DOCX files are sent to /api/files/extract and the extracted text is
 * appended to the message. Unsupported files get a friendly placeholder
 * line in the prompt.
 *
 * Extracted from `app/c/[id]/page.tsx` so the rule for "how does an
 * attachment turn into model input" lives in one place.
 */

const TEXTY_NAME_RE =
  /\.(md|txt|json|csv|tsv|js|ts|tsx|jsx|py|rb|go|rs|java|c|cpp|h|hpp|html|css|yml|yaml|xml|sh|sql|toml)$/i;
const SERVER_EXTRACT_NAME_RE = /\.(pdf|docx)$/i;

export interface AttachmentMeta {
  name: string;
  size: number;
  type: string;
}

export interface BuiltMessageParts {
  parts: any[];
  attachments: AttachmentMeta[];
}

function isImage(file: File): boolean {
  return file.type.startsWith("image/");
}

function isTexty(file: File): boolean {
  return file.type.startsWith("text/") || TEXTY_NAME_RE.test(file.name);
}

function needsServerExtract(file: File): boolean {
  return (
    SERVER_EXTRACT_NAME_RE.test(file.name) ||
    file.type === "application/pdf" ||
    file.type ===
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
  );
}

function readFile(file: File, mode: "dataUrl" | "text"): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error || new Error("Failed to read file"));
    if (mode === "dataUrl") r.readAsDataURL(file);
    else r.readAsText(file);
  });
}

function readAsDataUrl(file: File): Promise<string> {
  return readFile(file, "dataUrl");
}

function readAsText(file: File): Promise<string> {
  return readFile(file, "text");
}

export async function buildMessageParts(
  input: string,
  files: File[],
  modelId?: string,
): Promise<BuiltMessageParts> {
  const parts: any[] = [];
  const attachments: AttachmentMeta[] = [];
  let extractedText = "";

  for (const file of files) {
    attachments.push({ name: file.name, size: file.size, type: file.type });

    if (isImage(file)) {
      if (file.size > 20 * 1024 * 1024) {
        console.warn(`Image '${file.name}' exceeds 20MB limit, skipping.`);
        continue;
      }
      const dataUrl = await readAsDataUrl(file);
      parts.push({ type: "file", mediaType: file.type, url: dataUrl });
    } else if (needsServerExtract(file)) {
      try {
        const fd = new FormData();
        fd.append("file", file);
        if (modelId) fd.append("modelId", modelId);
        const res = await fetch("/api/files/extract", {
          method: "POST",
          body: fd,
        });
        if (!res.ok) throw new Error(`Extract failed: ${res.status}`);
        const data = await res.json();
        const note = data.truncated ? " (truncated)" : "";
        extractedText += `\n\n--- Attached file: ${file.name}${note} ---\n${data.text}\n--- end of ${file.name} ---`;
      } catch (err: any) {
        extractedText += `\n\n[Attached: ${file.name} — extraction failed: ${err?.message || "unknown error"}]`;
      }
    } else if (isTexty(file)) {
      if (file.size > 5 * 1024 * 1024) {
        console.warn(`Text file '${file.name}' exceeds 5MB limit, skipping.`);
        continue;
      }
      const txt = await readAsText(file);
      extractedText += `\n\n--- Attached file: ${file.name} ---\n\`\`\`\n${txt}\n\`\`\``;
    } else {
      extractedText += `\n\n[Attached: ${file.name} (${file.type || "unknown"}, ${file.size} bytes) — unsupported file type]`;
    }
  }

  const fullText = (input + extractedText).trim();
  if (fullText) {
    parts.unshift({ type: "text", text: fullText });
  }

  return { parts, attachments };
}

/**
 * Strip file/image data URLs from parts for DB persistence.
 * File parts are converted to a text placeholder to avoid storing
 * stale base64 data URLs that providers fail to process on re-send.
 */
export function stripFileParts(parts: any[]): any[] {
  return parts.map((p: any) => {
    if (p.type === "file" || p.type === "image") {
      return { type: "text", text: `[Attached image: ${p.mediaType || "unknown"}]` };
    }
    return p;
  });
}

/** Format a context-window number into a compact human-readable string. */
export function formatContext(n: number): string {
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1) + "B";
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, "") + "M";
  if (n >= 1_000) return (n / 1_000).toFixed(1).replace(/\.0$/, "") + "k";
  return String(n);
}
