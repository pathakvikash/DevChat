// Composer suggestions from apps: limits and helpers shared by the schema, /api/apps/suggest and /api/apps/suggest/fill.

export const SUGGEST_TIMEOUT_MS = 800;
export const FILL_TIMEOUT_MS = 10_000;
export const SUGGEST_MAX_QUERY = 200;
export const SUGGEST_PER_APP = 8;
export const SUGGEST_TOTAL = 20;
export const SUGGEST_INSERT_MAX_BYTES = 16 * 1024;
export const FILL_ARGS_MAX_BYTES = 2048;
export const FILL_MAX_VARIABLES = 10;
export const FILL_VALUE_MAX = 8000;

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

// C0/C1 controls except \t (09) and \n (0a); every format character (bidi overrides and isolates, zero-width
// characters, word joiner, BOM, tag characters); variation selectors. None of them shows, so they could hide text.
// eslint-disable-next-line no-control-regex
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\p{Cf}︀-️\u{E0100}-\u{E01EF}]/gu;

/** App text for the composer and the popover: hidden characters removed, capped at 16 KB (on a character boundary). */
export function cleanSuggestText(s: string): string {
  const out = s.replace(HIDDEN, "");
  if (Buffer.byteLength(out) <= SUGGEST_INSERT_MAX_BYTES) return out;
  // A cut through a multi-byte character decodes to U+FFFD at the end; drop it.
  return Buffer.from(out).subarray(0, SUGGEST_INSERT_MAX_BYTES).toString("utf8").replace(/�$/, "");
}
