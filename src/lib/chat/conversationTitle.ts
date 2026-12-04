import { prisma } from "@/lib/db";

export const BLANK_TITLE = "New Chat";
const MAX_TITLE = 60;

function cap(t: string): string {
  if (t.length <= MAX_TITLE) return t;
  return t.slice(0, MAX_TITLE).replace(/\s+\S*$/, "").trim() || t.slice(0, MAX_TITLE);
}

/** Model output to a one-line title, or "" when nothing usable is left (empty, JSON junk, reasoning only). */
export function sanitizeTitle(raw: string | null | undefined): string {
  let t = (raw ?? "")
    .replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, "")
    .replace(/<\/?(think|thinking|reasoning)>/gi, "") // an unclosed block: drop only the tag
    .trim();
  const fenced = t.match(/^```[a-z]*\n?([\s\S]*?)```$/i);
  if (fenced) t = fenced[1].trim();
  if (/^[{[]/.test(t)) {
    try {
      const j = JSON.parse(t);
      const v = Array.isArray(j) ? j[0] : j && (j.title ?? j.Title ?? j.name);
      t = typeof v === "string" ? v : "";
    } catch {
      return ""; // JSON-looking but not parseable: junk
    }
  }
  t = t.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  t = t
    .replace(/^#+\s*/, "")
    .replace(/[*_`~]+/g, "")
    .replace(/^(title|chat title)\s*:\s*/i, "")
    .replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, "")
    .replace(/[.:;,\s]+$/, "")
    .replace(/\s+/g, " ");
  t = cap(t);
  return t.toLowerCase() === BLANK_TITLE.toLowerCase() ? "" : t;
}

/** Deterministic title from the first user message: first ~6 words, sentence case. "" when the message has no words. */
export function fallbackTitle(text: string | null | undefined): string {
  const words = (text ?? "")
    .replace(/[*_`#>~[\]]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6);
  if (!words.length) return "";
  const t = cap(words.join(" ").replace(/[.:;,!?\s]+$/, ""));
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** Gives a still-blank chat a fallback title from its first user message. Returns the title it set, or null. */
export async function applyFallbackTitle(conversationId: string): Promise<string | null> {
  const [conv, first] = await Promise.all([
    prisma.conversation.findUnique({ where: { id: conversationId }, select: { title: true } }),
    prisma.message.findFirst({ where: { conversationId, role: "user" }, orderBy: { createdAt: "asc" }, select: { content: true } }),
  ]);
  if (!conv || conv.title !== BLANK_TITLE) return null;
  const title = fallbackTitle(first?.content);
  if (!title) return null;
  const { count } = await prisma.conversation.updateMany({ where: { id: conversationId, title: BLANK_TITLE }, data: { title } });
  return count ? title : null;
}

/** One-time repair on list load: blank-titled chats that have a user message get the fallback title. At most `limit`. */
export async function repairBlankTitles(userId: string, limit = 50): Promise<number> {
  const rows = await prisma.conversation.findMany({
    where: { userId, title: BLANK_TITLE, temporary: false, parentId: null, messages: { some: { role: "user" } } },
    select: { id: true },
    take: limit,
  });
  let n = 0;
  for (const r of rows) if (await applyFallbackTitle(r.id)) n++;
  return n;
}
