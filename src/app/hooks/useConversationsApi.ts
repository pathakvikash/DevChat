"use client";

export interface ConversationSummary {
  id: string;
  title: string;
  model: string;
  workingFolder?: string | null;
  pinned: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  _count: { messages: number };
}

export async function fetchConversations(): Promise<ConversationSummary[]> {
  const res = await fetch("/api/conversations");
  if (!res.ok) throw new Error("Failed to fetch conversations");
  return res.json();
}

const storedFlag = (key: string) => {
  try { return localStorage.getItem(key); } catch { return null; }
};

export async function createConversation(payload?: { title?: string; model?: string; temporary?: boolean }): Promise<{ id: string }> {
  const res = await fetch("/api/conversations", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    // vas:settings:memory_enabled is the profile dialog's Memory switch: off means the chat starts with memory off.
    body: JSON.stringify({ title: "New Chat", memoryDisabled: storedFlag("vas:settings:memory_enabled") === "false", ...payload }),
  });
  if (!res.ok) throw new Error("Failed to create conversation");
  const conv = await res.json();
  // The user's starting mode (Settings > Personalization); "chat" is what an unset chat already reads as.
  if (conv.defaultMode && conv.defaultMode !== "chat") {
    try { localStorage.setItem(`vas:mode:${conv.id}`, conv.defaultMode); } catch {}
  }
  // The page shows the note when it opens (a toast from here would be gone before the page changes).
  if (conv.modelReplaced) noteModelReplaced(conv.id, conv.modelReplaced);
  return conv;
}

export const MODEL_NOTE_KEY = "vas:modelNote:";
export const AUTO_MODEL_KEY = "vas:autoModel:";
export const LAST_NOTED_MODEL_KEY = "vas:lastNotedModel";

/** A replaced default is always worth a note; an auto-picked model only when it is not the one this browser was last told about. */
export function shouldNoteModel(r: { from: string | null; to: string }, lastNoted: string | null): boolean {
  return !!r.from || r.to !== lastNoted;
}

/** The server picked (or replaced) this chat's model: remember it was auto-picked, and queue the note. */
export function noteModelReplaced(id: string, r: { from: string | null; to: string }): void {
  try { sessionStorage.setItem(`${AUTO_MODEL_KEY}${id}`, r.to); } catch {}
  let last: string | null = null;
  try { last = localStorage.getItem(LAST_NOTED_MODEL_KEY); } catch {} // unreadable: nothing noted yet
  if (!shouldNoteModel(r, last)) return;
  try {
    sessionStorage.setItem(`${MODEL_NOTE_KEY}${id}`, JSON.stringify(r));
    localStorage.setItem(LAST_NOTED_MODEL_KEY, r.to);
  } catch {}
}

/** True while this chat's model is still the one the server auto-picked (an explicit pick clears it). */
export function isAutoModel(id: string, model: string | undefined): boolean {
  try { return !!model && sessionStorage.getItem(`${AUTO_MODEL_KEY}${id}`) === model; } catch { return false; }
}

/** The one-time "your default model is gone" note for this chat, as text, or null. Reading it removes it. */
export function takeModelNote(id: string): string | null {
  try {
    const raw = sessionStorage.getItem(`${MODEL_NOTE_KEY}${id}`);
    if (!raw) return null;
    sessionStorage.removeItem(`${MODEL_NOTE_KEY}${id}`);
    const { from, to, name } = JSON.parse(raw) as { from: string | null; to: string; name?: string };
    const label = (m: string) => m.split("/").pop() || m;
    if (!from) return `Using ${name || label(to)}. Change it in the model picker or set a default in Settings.`;
    return `Your default model ${label(from)} is not available any more, so this chat uses ${label(to)}. You can change it in Settings.`;
  } catch {
    return null;
  }
}

export async function updateConversation(id: string, data: Record<string, unknown>): Promise<void> {
  await fetch(`/api/conversations/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export async function deleteConversation(id: string): Promise<void> {
  await fetch(`/api/conversations/${id}`, { method: "DELETE" });
}

export async function generateTitle(id: string): Promise<{ title?: string }> {
  const res = await fetch(`/api/conversations/${id}/generate-title`, { method: "POST" });
  if (!res.ok) throw new Error("Failed to generate title");
  return res.json();
}

export function shouldAutoTitle(input: {
  firstAssistantReply: boolean;
  title: string | null | undefined;
  temporary?: boolean;
  side?: boolean;
  subagent?: boolean;
  alreadyStarted?: boolean;
}): boolean {
  return input.firstAssistantReply
    && input.title === "New Chat"
    && !input.temporary
    && !input.side
    && !input.subagent
    && !input.alreadyStarted;
}
