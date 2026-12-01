// First-run setup (/start): the fixed lists, validators and starter prompts. Pure, so the browser and the server share it.

export const USE_CASES = [
  { id: "coding", label: "Coding" },
  { id: "writing", label: "Writing" },
  { id: "research", label: "Research" },
  { id: "data", label: "Data" },
  { id: "learning", label: "Learning" },
  { id: "everyday", label: "Everyday help" },
] as const;
export type UseCaseId = (typeof USE_CASES)[number]["id"];

/** The stored chat modes the setup offers: Answer only, Do things (ask first), Do things on its own. */
export const DEFAULT_MODES = ["chat", "ask", "agent"] as const;
export type DefaultMode = (typeof DEFAULT_MODES)[number];

/** How each starting mode reads in the UI (setup screen and Settings). */
export const MODE_CHOICES: { id: DefaultMode; label: string; hint: string }[] = [
  { id: "chat", label: "Answer only", hint: "Orrery answers and reads, but changes nothing." },
  { id: "ask", label: "Do things, ask me first", hint: "Orrery can make changes and tool calls, and waits for your OK on each one." },
  { id: "agent", label: "Do things on its own", hint: "Orrery runs tools and makes changes without asking you each time." },
];

export const MAX_NAME = 40;

/** localStorage flag: this browser has seen the home page after setup, so the home renders without waiting for /api/profile. */
export const ONBOARDED_KEY = "vas:onboarded";

/** Two starter prompts per use case. */
export const STARTERS: Record<UseCaseId, [string, string]> = {
  coding: ["Explain this error message", "Review my code for bugs"],
  writing: ["Tighten this paragraph", "Draft a short email"],
  research: ["Summarize the main arguments on a topic", "Compare two options with pros and cons"],
  data: ["Help me clean up a messy table", "Which chart fits my data?"],
  learning: ["Explain a concept simply", "Quiz me on a topic"],
  everyday: ["Plan my week", "Help me decide between two choices"],
};

/** A valid name (trimmed, at most 40 characters; empty clears it), else null. */
export function cleanName(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length <= MAX_NAME ? s : null;
}

/** The saved `useCases` value (a JSON array) as known ids: deduped, at most six; anything unreadable is empty. */
export function parseUseCases(raw: unknown): UseCaseId[] {
  const list = typeof raw === "string" ? safeJson(raw) : raw;
  if (!Array.isArray(list)) return [];
  const known = USE_CASES.map((u) => u.id) as string[];
  return [...new Set(list.filter((x): x is UseCaseId => known.includes(x)))].slice(0, 6);
}

/** What the server stores for a `useCases` request value; null rejects it. */
export function cleanUseCases(v: unknown): string | null {
  const list = typeof v === "string" ? safeJson(v) : null;
  return Array.isArray(list) ? JSON.stringify(parseUseCases(list)) : null;
}

function safeJson(s: string): unknown {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

export function cleanDefaultMode(v: unknown): DefaultMode | null {
  return (DEFAULT_MODES as readonly unknown[]).includes(v) ? (v as DefaultMode) : null;
}

/** The saved `defaultMode`; anything unset or unknown is Answer only (chat). */
export const parseDefaultMode = (v: string | null | undefined): DefaultMode => cleanDefaultMode(v) ?? "chat";

/** The setup shows only to someone who never finished it and has no chats yet. */
export function needsFirstRun({ onboardedAt, conversationCount }: { onboardedAt?: string | null; conversationCount: number }): boolean {
  return !onboardedAt && conversationCount === 0;
}

/** Up to six starter prompts for the chosen use cases (two each, in the order chosen). */
export function startersFor(useCases: readonly UseCaseId[]): string[] {
  return useCases.flatMap((u) => STARTERS[u]).slice(0, 6);
}

/** The system-prompt line for the user's name, on one line; null when there is no name. */
export function nameLine(name: string | null | undefined): string | null {
  const one = (name ?? "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim();
  return one ? `The user's name is ${one}.` : null;
}
