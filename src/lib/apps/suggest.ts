// Composer suggestions from apps: shared by /api/apps/suggest and /api/apps/suggest/fill.
import { SUGGEST_INSERT_MAX_BYTES } from "./types";

export const SUGGEST_TIMEOUT_MS = 800;
export const FILL_TIMEOUT_MS = 10_000;
export const SUGGEST_MAX_QUERY = 200;
export const SUGGEST_PER_APP = 8;
export const SUGGEST_TOTAL = 20;

const WINDOW_MS = 5000;
const MAX_PER_WINDOW = 10;
// ponytail: per-instance map (like refresh-result); a multi-instance deploy needs a shared store. Swept on each call.
const hits = new Map<string, number[]>();

/** 10 requests per user per 5 s, suggest and fill together. True when this request is over the limit. */
export function suggestRateLimited(userId: string, now = Date.now()): boolean {
  for (const [k, ts] of hits) {
    const keep = ts.filter((t) => now - t < WINDOW_MS);
    if (keep.length) hits.set(k, keep);
    else hits.delete(k);
  }
  const ts = hits.get(userId) ?? [];
  if (ts.length >= MAX_PER_WINDOW) return true;
  hits.set(userId, [...ts, now]);
  return false;
}

/** App text for the composer: control characters except \n and \t removed, capped at 16 KB (on a character boundary). */
export function cleanSuggestText(s: string): string {
  // eslint-disable-next-line no-control-regex
  const out = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
  if (Buffer.byteLength(out) <= SUGGEST_INSERT_MAX_BYTES) return out;
  // A cut through a multi-byte character decodes to U+FFFD at the end; drop it.
  return Buffer.from(out).subarray(0, SUGGEST_INSERT_MAX_BYTES).toString("utf8").replace(/�$/, "");
}
