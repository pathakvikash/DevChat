// Shared by the server (CSP, settings validation) and the client (bridge, settings editor): no server-only imports.

/** The unpacked extension's id, fixed by the public `key` in extension/manifest.json. */
export const DEFAULT_EXTENSION_ID = "mechfdnnlkabgaedohchmkhmolikbibe";

const EXTENSION_ID_RE = /^[a-p]{32}$/;

/** The default id plus the valid ones in a comma list (`ORRERY_EXTENSION_IDS`); anything else is dropped. */
export function extensionIds(env: string | undefined = process.env.ORRERY_EXTENSION_IDS): string[] {
  const extra = (env ?? "").split(",").map((s) => s.trim()).filter((s) => EXTENSION_ID_RE.test(s));
  return [...new Set([DEFAULT_EXTENSION_ID, ...extra])];
}

/** The `frame-ancestors` source list: Orrery itself and the allowed extension origins only. */
export function frameAncestors(env?: string): string {
  return ["'self'", ...extensionIds(env).map((id) => `chrome-extension://${id}`)].join(" ");
}

/** The oldest connector this Orrery works well with; older copies get an update nudge. Keep equal to extension/manifest.json when the protocol changes. */
export const MIN_EXTENSION_VERSION = "0.2.0";

/** True when the connector's version is missing, unparseable or below MIN_EXTENSION_VERSION. Compares dotted numeric parts. */
export function isExtensionOutdated(version: string | null): boolean {
  const parse = (v: string) => (/^\d+(\.\d+)*$/.test(v) ? v.split(".").map(Number) : null);
  const have = version === null ? null : parse(version);
  if (!have) return true;
  const min = parse(MIN_EXTENSION_VERSION)!;
  for (let i = 0; i < Math.max(have.length, min.length); i++) {
    const d = (have[i] ?? 0) - (min[i] ?? 0);
    if (d) return d < 0;
  }
  return false;
}

export interface BrowserAction {
  id: string;
  title: string;
  prompt: string;
}

/** Marker part for a message built from page text. Stored as `"webText":true`, which the untrusted gate reads (untrustedGate.ts). */
export const WEB_TEXT_PART = { type: "data-web-text" as const, data: { webText: true as const } };

/** Files taken from the browser panel (a tab screenshot): page content, so the message that carries one is marked as web text. */
const browserFiles = new WeakSet<File>();
export const markBrowserFile = (f: File): File => (browserFiles.add(f), f);
export const isBrowserFile = (f: File): boolean => browserFiles.has(f);

/** The new parts JSON of a rewritten message; a stored web-text marker of the old parts is kept, so an edit can't lift the gate. */
export function keepWebTextMarker(oldParts: string | null, newParts: string | null): string | null {
  if (!oldParts?.includes('"webText":true') || newParts?.includes('"webText":true')) return newParts;
  try {
    const kept = (JSON.parse(oldParts) as { data?: { webText?: unknown } }[]).find((p) => p?.data?.webText === true);
    return kept ? JSON.stringify([...(newParts ? JSON.parse(newParts) : []), WEB_TEXT_PART]) : newParts;
  } catch {
    return newParts;
  }
}

export const MAX_BROWSER_ACTIONS = 12;

export const DEFAULT_BROWSER_ACTIONS: BrowserAction[] = [
  { id: "summarize", title: "Summarize", prompt: "Summarize this in a few short bullet points:\n\n{text}" },
  { id: "explain", title: "Explain", prompt: "Explain this in plain words:\n\n{text}" },
  { id: "rephrase", title: "Rephrase", prompt: "Rephrase this so it reads clearly and naturally. Keep the meaning:\n\n{text}" },
  { id: "translate", title: "Translate to English", prompt: "Translate this to English:\n\n{text}" },
];

/** A clean list, or null when `raw` breaks a limit: at most 12 actions, id [a-z0-9-]{1,24}, unique and not "ask" (reserved for the quote item),
 *  title 1-40 chars, prompt 1-2000 chars containing {text}. */
export function parseBrowserActions(raw: unknown): BrowserAction[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_BROWSER_ACTIONS) return null;
  const out: BrowserAction[] = [];
  const seen = new Set<string>();
  for (const a of raw) {
    if (!a || typeof a !== "object") return null;
    const { id, title, prompt } = a as Record<string, unknown>;
    if (typeof id !== "string" || id === "ask" || !/^[a-z0-9-]{1,24}$/.test(id) || seen.has(id)) return null;
    if (typeof title !== "string" || !title.trim() || title.length > 40) return null;
    if (typeof prompt !== "string" || !prompt.length || prompt.length > 2000 || !prompt.includes("{text}")) return null;
    seen.add(id);
    out.push({ id, title: title.trim(), prompt });
  }
  return out;
}

/** The saved actions (JSON text from the `browserActions` setting), or the defaults when unset or invalid. */
export function actionsFromSetting(value: string | null | undefined): BrowserAction[] {
  if (!value) return DEFAULT_BROWSER_ACTIONS;
  try {
    return parseBrowserActions(JSON.parse(value)) ?? DEFAULT_BROWSER_ACTIONS;
  } catch {
    return DEFAULT_BROWSER_ACTIONS;
  }
}

/** The prompt with every {text} replaced by the selection (a function replacer, so `$&` in the text stays literal). */
export function fillAction(prompt: string, text: string): string {
  return prompt.replace(/\{text\}/g, () => text);
}

/** A tab descriptor from the extension. It contains no query, fragment, or page text. */
export function parseBrowserTab(raw: unknown): { title: string; url: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const { title, url } = raw as Record<string, unknown>;
  if (typeof title !== "string" || typeof url !== "string") return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return { title: title.slice(0, 200), url: `${parsed.origin}${parsed.pathname}` };
  } catch {
    return null;
  }
}
