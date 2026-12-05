// Per-user pinned apps (AppSetting key "pinnedApps": a JSON array of app ids, in pin order).
export const PINS_KEY = "pinnedApps";
export const MAX_PINS = 100;

type Pinnable = { id: string; kind?: string };

/** Unset (null): every approved full app is pinned, so nothing disappears for existing users. Otherwise the saved ids that still exist, in pin order. */
export function resolvePins(saved: string[] | null, apps: Pinnable[]): string[] {
  if (saved === null) return apps.filter((a) => a.kind !== "link").map((a) => a.id);
  const known = new Set(apps.map((a) => a.id));
  return [...new Set(saved)].filter((id) => known.has(id));
}

export const togglePin = (pinned: string[], id: string): string[] => (pinned.includes(id) ? pinned.filter((p) => p !== id) : [...pinned, id]);

export function movePin(pinned: string[], id: string, by: -1 | 1): string[] {
  const i = pinned.indexOf(id);
  const j = i + by;
  if (i < 0 || j < 0 || j >= pinned.length) return pinned;
  const next = [...pinned];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** A stored or posted value as a clean id list, or undefined when it is not one. */
export function parsePins(v: unknown): string[] | undefined {
  if (!Array.isArray(v) || v.length > MAX_PINS || !v.every((x) => typeof x === "string" && /^[a-z0-9-]{2,32}$/.test(x))) return undefined;
  return [...new Set(v as string[])];
}

export type AppStatus = "ok" | "offline" | "setup";

/** The launcher's status dot: unreachable is offline, an app waiting for approval needs setup. */
export const appStatus = (a: { status: string; approved?: boolean }): AppStatus => (a.approved === false ? "setup" : a.status === "unreachable" ? "offline" : "ok");
