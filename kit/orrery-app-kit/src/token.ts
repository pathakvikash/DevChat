// Verifies Orrery service tokens (HS256 or ES256/JWKS). Zero dependencies: node:crypto only.
import { createHmac, createPublicKey, timingSafeEqual, verify as verifySignature, type JsonWebKey as NodeJsonWebKey } from "node:crypto";

const DEFAULT_ORRERY_URL = "https://dev-chat-beta.vercel.app";
const JWKS_TTL_MS = 10 * 60 * 1000;

export class OrreryAuthError extends Error {
  readonly status = 401;
  constructor(message: string) {
    super(message);
    this.name = "OrreryAuthError";
  }
}

export interface VerifyOptions {
  secret?: string;
  /** Opt into public-key verification when no shared secret is configured. */
  jwks?: boolean;
  appId: string;
  issuer?: string;
  skewSeconds?: number;
  orreryUrl?: string;
  jwksUrl?: string;
  /** Optional single-use guard for service tokens. */
  jtiStore?: JtiStore;
}

export interface JtiStore {
  /** Returns true if the jti was already used; otherwise records it and returns false. */
  seen(jti: string): boolean;
}

/**
 * In-memory single-use guard. PER INSTANCE: on serverless (Vercel) each instance has its own
 * memory, so this only blocks replays that hit the same warm instance. Use a shared store
 * (Redis, DB unique key) if you need a hard guarantee.
 */
export function createJtiStore({ ttlSeconds = 120 }: { ttlSeconds?: number } = {}): JtiStore {
  const used = new Map<string, number>();
  return {
    seen(jti) {
      const now = Date.now();
      for (const [k, exp] of used) if (exp <= now) used.delete(k);
      if (used.has(jti)) return true;
      used.set(jti, now + ttlSeconds * 1000);
      return false;
    },
  };
}

const b64urlToBuf = (s: string) => Buffer.from(s, "base64url");
const parseJson = (buf: Buffer): Record<string, unknown> => {
  try {
    const v = JSON.parse(buf.toString("utf8"));
    if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new OrreryAuthError("malformed token");
};

interface CachedJwks {
  expires: number;
  keys: Record<string, unknown>[];
}

const jwksCache = new Map<string, CachedJwks>();
const jwksPending = new Map<string, Promise<CachedJwks>>();
const jwksForcedPending = new Map<string, Promise<CachedJwks>>();
const lastForcedFetch = new Map<string, number>();

function jwksEndpoint(o: VerifyOptions): { url: string; issuer: string } {
  const orreryUrl = o.orreryUrl ?? process.env.ORRERY_URL ?? DEFAULT_ORRERY_URL;
  let base: URL;
  try {
    base = new URL(orreryUrl);
  } catch {
    throw new OrreryAuthError("invalid Orrery URL");
  }
  if (base.protocol !== "https:" && !(base.protocol === "http:" && ["localhost", "127.0.0.1"].includes(base.hostname)))
    throw new OrreryAuthError("Orrery URL must use https");
  return {
    issuer: base.origin,
    url: o.jwksUrl ?? process.env.ORRERY_JWKS_URL ?? new URL("/.well-known/jwks.json", base).toString(),
  };
}

async function fetchJwks(url: string, force = false): Promise<CachedJwks> {
  const current = jwksCache.get(url);
  if (!force && current && current.expires > Date.now()) return current;
  if (force) {
    const pending = jwksForcedPending.get(url);
    if (pending) return pending;
    const last = lastForcedFetch.get(url);
    if (last !== undefined && Date.now() - last < 60_000) {
      return current ?? fetchJwks(url);
    }
    lastForcedFetch.set(url, Date.now());
  } else {
    const pending = jwksPending.get(url);
    if (pending) return pending;
  }
  const request = (async () => {
    let response: Response;
    try {
      response = await fetch(url, { headers: { Accept: "application/json" } });
    } catch (error) {
      throw new OrreryAuthError(`could not fetch Orrery JWKS: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!response.ok) throw new OrreryAuthError(`Orrery JWKS request failed (${response.status})`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new OrreryAuthError("Orrery JWKS is not valid JSON");
    }
    const keys = (body as { keys?: unknown })?.keys;
    if (!Array.isArray(keys)) throw new OrreryAuthError("Orrery JWKS has no keys array");
    const entry = { expires: Date.now() + JWKS_TTL_MS, keys: keys.filter((k): k is Record<string, unknown> => !!k && typeof k === "object" && !Array.isArray(k)) };
    jwksCache.set(url, entry);
    return entry;
  })();
  if (force) jwksForcedPending.set(url, request);
  else jwksPending.set(url, request);
  try {
    return await request;
  } finally {
    if (jwksPending.get(url) === request) jwksPending.delete(url);
    if (jwksForcedPending.get(url) === request) jwksForcedPending.delete(url);
  }
}

async function jwkFor(kid: string, url: string): Promise<Record<string, unknown>> {
  let keys = await fetchJwks(url);
  let found = keys.keys.find((k) => k.kid === kid);
  if (!found) {
    keys = await fetchJwks(url, true);
    found = keys.keys.find((k) => k.kid === kid);
  }
  if (!found) throw new OrreryAuthError("unknown signing key");
  if (found.kty !== "EC" || found.crv !== "P-256" || typeof found.x !== "string" || typeof found.y !== "string" || found.d !== undefined)
    throw new OrreryAuthError("invalid signing key");
  return found;
}

function verifyHs256(parts: string[], header: Record<string, unknown>, o: VerifyOptions): Record<string, unknown> {
  if (header.alg !== "HS256") throw new OrreryAuthError("unsupported alg");
  const expected = createHmac("sha256", o.secret ?? "").update(`${parts[0]}.${parts[1]}`).digest();
  const given = b64urlToBuf(parts[2]);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new OrreryAuthError("bad signature");
  return parseJson(b64urlToBuf(parts[1]));
}

async function verifyEs256(parts: string[], header: Record<string, unknown>, o: VerifyOptions): Promise<Record<string, unknown>> {
  if (header.alg !== "ES256") throw new OrreryAuthError("unsupported alg");
  if (typeof header.kid !== "string" || !header.kid) throw new OrreryAuthError("missing signing key id");
  const { url } = jwksEndpoint(o);
  const jwk = await jwkFor(header.kid, url);
  let publicKey;
  try {
    publicKey = createPublicKey({ key: jwk as NodeJsonWebKey, format: "jwk" });
  } catch {
    throw new OrreryAuthError("invalid signing key");
  }
  const valid = verifySignature("sha256", Buffer.from(`${parts[0]}.${parts[1]}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, b64urlToBuf(parts[2]));
  if (!valid) throw new OrreryAuthError("bad signature");
  return parseJson(b64urlToBuf(parts[1]));
}

function verifyClaims(c: Record<string, unknown>, o: VerifyOptions, issuer: string): Record<string, unknown> {
  const skew = o.skewSeconds ?? 30;
  const now = Math.floor(Date.now() / 1000);
  if (c.iss !== issuer) throw new OrreryAuthError("bad issuer");
  const aud = Array.isArray(c.aud) ? c.aud : [c.aud];
  if (!aud.includes(o.appId)) throw new OrreryAuthError("bad audience");
  if (typeof c.exp !== "number" || c.exp + skew < now) throw new OrreryAuthError("token expired");
  if (typeof c.iat !== "number" || c.iat - skew > now) throw new OrreryAuthError("token issued in the future");
  if (typeof c.sub !== "string" || !c.sub) throw new OrreryAuthError("missing subject");
  if (typeof c.jti !== "string" || !c.jti) throw new OrreryAuthError("missing jti");
  return c;
}

function tokenParts(token: string): { parts: string[]; header: Record<string, unknown> } {
  const parts = token.split(".");
  if (parts.length !== 3) throw new OrreryAuthError("malformed token");
  return { parts, header: parseJson(b64urlToBuf(parts[0])) };
}

function verifiedClaims(token: string, o: VerifyOptions): Record<string, unknown> | Promise<Record<string, unknown>> {
  const { parts, header } = tokenParts(token);
  if (o.secret) {
    return verifyClaims(verifyHs256(parts, header, o), o, o.issuer ?? "orrery");
  }
  if (!o.jwks) throw new OrreryAuthError("app secret not configured");
  const { issuer } = jwksEndpoint(o);
  return verifyEs256(parts, header, o).then((claims) => verifyClaims(claims, o, issuer));
}

type TokenResult = { email: string; jti: string };
type MaybePromise<T> = T | Promise<T>;

/** Verify `Authorization: Bearer <jwt>`. Returns the user's email (`sub`) and token id. */
export function verifyOrreryToken(authorizationHeader: string | null | undefined, o: VerifyOptions & { secret: string }): TokenResult;
export function verifyOrreryToken(authorizationHeader: string | null | undefined, o: VerifyOptions): Promise<TokenResult>;
export function verifyOrreryToken(authorizationHeader: string | null | undefined, o: VerifyOptions): MaybePromise<TokenResult> {
  const m = /^Bearer\s+(\S+)$/i.exec(authorizationHeader ?? "");
  if (!m) throw new OrreryAuthError("missing bearer token");
  if (!o.secret && !o.jwks) throw new OrreryAuthError("app secret not configured");
  const finish = (c: Record<string, unknown>): TokenResult => {
    if (c.purpose !== undefined) throw new OrreryAuthError("handoff token cannot be used as a service token");
    if (o.jtiStore?.seen(c.jti as string)) throw new OrreryAuthError("token already used");
    return { email: c.sub as string, jti: c.jti as string };
  };
  const claims = verifiedClaims(m[1], o);
  return claims instanceof Promise ? claims.then(finish) : finish(claims);
}

const defaultHandoffStore = createJtiStore({ ttlSeconds: 120 });

/** Verify the 60 s single-use SSO handoff token from `?token=`. purpose must be "sso". */
export function verifyHandoffToken(token: string, o: VerifyOptions & { secret: string }): TokenResult;
export function verifyHandoffToken(token: string | null | undefined, o: VerifyOptions): Promise<TokenResult>;
export function verifyHandoffToken(token: string | null | undefined, o: VerifyOptions): MaybePromise<TokenResult> {
  if (!token) throw new OrreryAuthError("missing token");
  if (!o.secret && !o.jwks) throw new OrreryAuthError("app secret not configured");
  const finish = (c: Record<string, unknown>): TokenResult => {
    if (c.purpose !== "sso") throw new OrreryAuthError("wrong token purpose");
    if ((c.exp as number) - (c.iat as number) > 60) throw new OrreryAuthError("handoff token lifetime too long");
    if ((o.jtiStore ?? defaultHandoffStore).seen(c.jti as string)) throw new OrreryAuthError("token already used");
    return { email: c.sub as string, jti: c.jti as string };
  };
  const claims = verifiedClaims(token, o);
  return claims instanceof Promise ? claims.then(finish) : finish(claims);
}
