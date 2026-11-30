import { createHmac, timingSafeEqual } from "node:crypto";

/** JSON with object keys sorted, so the same value always signs the same. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "null";

/** HMAC-SHA256(AUTH_SECRET, artifactId|app|stableJSON(refresh)). Null without AUTH_SECRET. Only Orrery's own app-result
 *  save signs, so a `refresh` the model wrote into an artifact cannot make the server call an app tool. */
export function refreshSig(artifactId: string, app: string, refresh: unknown): string | null {
  const secret = process.env.AUTH_SECRET;
  return secret ? createHmac("sha256", secret).update(`${artifactId}|${app}|${stable(refresh)}`).digest("hex") : null;
}

const sameSig = (want: string | null, sig: unknown): boolean => {
  if (!want || typeof sig !== "string") return false;
  const a = Buffer.from(sig);
  const b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
};

export function verifyRefreshSig(artifactId: string, app: string, refresh: unknown, sig: unknown): boolean {
  return sameSig(refreshSig(artifactId, app, refresh), sig);
}

/** A composer suggestion's fill as the suggest route got it from the app: tool, args and the declared variable names. */
export interface SignedFill { tool: string; args: unknown; variables: string[] }

/**
 * HMAC-SHA256(K, "fill|" + stableJSON({userId, appId, tool, args, variables})) with K = HMAC-SHA256(AUTH_SECRET, "orrery fill
 * signature v1"). The derived key keeps fill and refresh signatures apart by construction (no message of one format can
 * verify under the other's key), and leaves stored refresh signatures valid. Null without AUTH_SECRET. No expiry: the
 * fill route re-checks approval, `suggest` and read-only on every call; rotating AUTH_SECRET revokes them all.
 */
export function fillSig(userId: string, appId: string, fill: SignedFill): string | null {
  const secret = process.env.AUTH_SECRET;
  if (!secret) return null;
  const key = createHmac("sha256", secret).update("orrery fill signature v1").digest();
  return createHmac("sha256", key).update(`fill|${stable({ userId, appId, tool: fill.tool, args: fill.args, variables: fill.variables })}`).digest("hex");
}

export const verifyFillSig = (userId: string, appId: string, fill: SignedFill, sig: unknown) => sameSig(fillSig(userId, appId, fill), sig);

/** Model- or code-written JSON content must not carry the keys Orrery adds to a saved app result. */
export function stripRefreshKeys(content: string): string {
  try {
    const v = JSON.parse(content);
    if (!v || typeof v !== "object" || Array.isArray(v) || !("refresh" in v || "app" in v || "sig" in v)) return content;
    const { refresh: _r, app: _a, sig: _s, ...rest } = v;
    return JSON.stringify(rest);
  } catch {
    return content;
  }
}
