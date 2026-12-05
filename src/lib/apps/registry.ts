import { randomBytes } from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { withMcpClient } from "@/lib/mcp/client";
import { appFetch } from "@/lib/net/safeFetch";
import { decryptValue, encryptValue, SettingsDecryptError } from "@/lib/settings";
import { linkId, linkMeta } from "./link";
import { fetchManifest, ManifestError } from "./manifest";
import { signAppToken, signJwksAppToken } from "./token";
import {
  manifestSchema,
  orreryResultSchema,
  type AppManifest,
  type AppRecord,
  type AppRegistry,
  type AppTool,
  ConflictError,
  type LinkManifest,
  type JobStatus,
  type OrreryResult,
} from "./types";

const decryptSecret = (enc: string): string => {
  try {
    return decryptValue(enc);
  } catch (e) {
    if (e instanceof SettingsDecryptError) throw new SettingsDecryptError(undefined, "This app's saved secret can't be read. Register the app again in Settings > Apps.", e);
    throw e;
  }
};

export const LIST_TIMEOUT_MS = 5000;
export const CALL_TIMEOUT_MS = 30_000;
export const MAX_TEXT_BYTES = 256 * 1024;
export const MAX_STRUCTURED_BYTES = 1024 * 1024;

const db = prisma as any; // the App model needs `prisma generate`; keep the registry usable before then

interface AppRow {
  id: string;
  name: string;
  baseUrl: string;
  mcpUrl: string;
  manifestJson: string;
  auth: string;
  permission: string;
  approved: boolean;
  toolsJson: string;
  status: string;
  toolsCachedAt: Date | null;
  secretEnc: string;
  createdBy: string;
}

function parseTools(json: string): AppTool[] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

const linkRecord = (row: AppRow, m: LinkManifest): AppRecord => ({
  id: row.id,
  kind: "link",
  name: row.name,
  icon: m.icon,
  baseUrl: row.baseUrl,
  description: "",
  goodFor: "",
  mcpUrl: "",
  auth: "none",
  ssoPath: m.sso?.path,
  capabilities: [],
  deepLinks: {},
  permission: "read",
  manifestVersion: 1,
  approved: row.approved,
  status: "ok",
  tools: [],
});

function toRecord(row: AppRow): AppRecord {
  const raw = JSON.parse(row.manifestJson);
  if (raw?.kind === "link") return linkRecord(row, raw);
  const m = manifestSchema.parse(JSON.parse(row.manifestJson));
  return {
    id: row.id,
    name: row.name,
    icon: m.icon,
    baseUrl: row.baseUrl,
    description: m.description,
    goodFor: m.goodFor,
    mcpUrl: row.mcpUrl,
    auth: m.auth,
    ssoPath: m.sso?.path,
    capabilities: m.capabilities,
    deepLinks: m.deepLinks,
    permission: m.permission,
    manifestVersion: m.manifestVersion,
    approved: row.approved,
    status: row.status === "unreachable" ? "unreachable" : "ok",
    tools: parseTools(row.toolsJson),
    toolsCachedAt: row.toolsCachedAt?.toISOString(),
    ...(m.suggest ? { suggest: m.suggest } : {}),
  };
}

/** Why the manifest's `suggest` cannot be used with these tools, or null when it can (or there is none). */
export function suggestProblem(m: Pick<AppManifest, "suggest">, tools: AppTool[]): string | null {
  if (!m.suggest) return null;
  const t = tools.find((x) => x.name === m.suggest!.tool);
  if (!t) return `suggest.tool ${m.suggest.tool} is not one of the listed tools; composer suggestions are off`;
  if (!t.readOnly) return `suggest.tool ${m.suggest.tool} is not marked read-only; composer suggestions are off`;
  return null;
}

/** The manifest as stored: `suggest` is dropped when its tool is missing or not read-only. */
const withValidSuggest = (m: AppManifest, tools: AppTool[]): AppManifest => {
  if (!suggestProblem(m, tools)) return m;
  const { suggest: _s, ...rest } = m;
  return rest;
};

export async function listApps(userId: string, opts: { includeUnapproved?: boolean } = {}): Promise<AppRecord[]> {
  void userId; // apps are global; the argument keeps the AppRegistry shape
  const rows: AppRow[] = await db.app.findMany({ where: opts.includeUnapproved ? {} : { approved: true }, orderBy: { name: "asc" } });
  return rows.map(toRecord);
}

export async function getApp(userId: string, id: string): Promise<AppRecord | null> {
  void userId;
  const row: AppRow | null = await db.app.findUnique({ where: { id } });
  return row && row.approved ? toRecord(row) : null;
}

export const appRegistry: AppRegistry = { listApps: (u) => listApps(u), getApp };

export async function getAppSecret(id: string): Promise<string | null> {
  const row: Pick<AppRow, "secretEnc"> | null = await db.app.findUnique({ where: { id }, select: { secretEnc: true } });
  return row ? decryptSecret(row.secretEnc) : null;
}

const authHeaders = async (m: { auth: string; id: string }, email: string, secret: string): Promise<Record<string, string>> => {
  if (m.auth === "orrery-jwks") return { Authorization: `Bearer ${await signJwksAppToken({ appId: m.id, email })}` };
  return m.auth === "orrery-jwt" ? { Authorization: `Bearer ${await signAppToken({ appId: m.id, email, secret })}` } : {};
};

/** Lists the app's tools over MCP. readOnly comes from annotations.readOnlyHint (missing = not read-only). */
async function listLive(mcpUrl: string, headers: Record<string, string>): Promise<AppTool[]> {
  return withMcpClient(mcpUrl, { headers, timeoutMs: LIST_TIMEOUT_MS }, async (client, req) => {
    const { tools } = await client.listTools(undefined, req);
    return tools.map((t) => ({
      name: t.name,
      description: t.description ?? "",
      inputSchema: t.inputSchema,
      readOnly: t.annotations?.readOnlyHint === true,
    }));
  });
}

export function toolWarnings(m: Pick<AppManifest, "permission" | "auth" | "suggest">, tools: AppTool[]): string[] {
  const w: string[] = [];
  const s = suggestProblem(m, tools);
  if (s) w.push(s);
  if (m.permission === "read") for (const t of tools) if (!t.readOnly) w.push(`permission is "read" but tool ${t.name} is not marked read-only`);
  if (m.auth === "none") w.push("auth is none: the app will not know which user is calling");
  if (tools.length === 0) w.push("no tools were listed");
  return w;
}

const isAuthRefusal = (e: unknown): boolean => {
  const code = (e as { code?: unknown })?.code;
  const msg = e instanceof Error ? e.message : String(e);
  return code === 401 || code === 403 || (e as Error)?.name === "UnauthorizedError" || /unauthori[sz]ed|forbidden|\b40[13]\b/i.test(msg);
};

/**
 * Fetch the manifest and list tools; stores nothing. A new app has no secret yet, so its tools are listed unsigned and
 * `toolsUnavailable` is set when it refuses. An app already registered at the same origin is listed signed, so
 * re-reviewing it after a change shows the real tools. The signed token never goes to a different origin.
 */
export async function previewApp(url: string, ownerEmail: string) {
  const link = await linkMeta(url);
  if (link) return { kind: "link" as const, manifest: link, origin: new URL(link.baseUrl).origin, tools: [] as AppTool[], toolsUnavailable: false, warnings: [] as string[] };
  const { manifest, origin } = await fetchManifest(url);
  const warnings: string[] = [];
  let tools: AppTool[] = [];
  let toolsUnavailable = false;
  const existing: AppRow | null = manifest.auth === "none" ? null : await db.app.findUnique({ where: { id: manifest.id } });
  let headers: Record<string, string> = {};
  if (
    manifest.auth === "orrery-jwks" &&
    existing &&
    new URL(existing.baseUrl).origin === new URL(manifest.baseUrl).origin
  ) {
    headers = await authHeaders(manifest, ownerEmail, "");
  } else if (existing && new URL(existing.baseUrl).origin === new URL(manifest.baseUrl).origin) {
    // A secret that cannot be decrypted falls back to the unsigned preview instead of failing the whole preview.
    try {
      headers = await authHeaders(manifest, ownerEmail, decryptSecret(existing.secretEnc));
    } catch {
      headers = {};
    }
  }
  try {
    tools = await listLive(manifest.mcp.url, headers);
  } catch (e) {
    warnings.push(`Could not list tools: ${e instanceof Error ? e.message : String(e)}`);
    // Only an auth refusal means "needs a signed request"; a timeout or a 500 is shown as the warning alone.
    toolsUnavailable = manifest.auth !== "none" && isAuthRefusal(e);
  }
  return { manifest, origin, tools, toolsUnavailable, warnings: [...warnings, ...(tools.length ? toolWarnings(manifest, tools) : [])] };
}

async function liveToolsOrEmpty(m: AppManifest, email: string, secret: string): Promise<AppTool[] | null> {
  try {
    return await listLive(m.mcp.url, await authHeaders(m, email, secret));
  } catch {
    try {
      return await listLive(m.mcp.url, {});
    } catch {
      return null;
    }
  }
}

/** Stores the app (approved, as the owner confirmed in preview). A new app gets a random secret, returned once; re-registering keeps the secret. */
export async function registerApp(url: string, ownerUserId: string, ownerEmail: string): Promise<{ app: AppRecord; secret?: string | null }> {
  const link = await linkMeta(url);
  if (link) return { app: await storeLink(link, ownerUserId) };
  const { manifest } = await fetchManifest(url);
  const existing: AppRow | null = await db.app.findUnique({ where: { id: manifest.id } });
  if (existing && new URL(existing.baseUrl).origin !== new URL(manifest.baseUrl).origin)
    throw new ConflictError(`App "${manifest.id}" is already registered at ${new URL(existing.baseUrl).origin}. Remove it first to register it at a different origin.`);
  const secretIssued = manifest.auth !== "orrery-jwks" && (!existing || !existing.secretEnc);
  const secret = manifest.auth !== "orrery-jwks"
    ? secretIssued ? randomBytes(32).toString("base64url") : decryptSecret(existing!.secretEnc)
    : "";
  const tools = await liveToolsOrEmpty(manifest, ownerEmail, secret);
  const data = {
    name: manifest.name,
    baseUrl: manifest.baseUrl,
    mcpUrl: manifest.mcp.url,
    manifestJson: JSON.stringify(withValidSuggest(manifest, tools ?? parseTools(existing?.toolsJson ?? "[]"))),
    auth: manifest.auth,
    permission: manifest.permission,
    approved: true,
    status: tools ? "ok" : "unreachable",
    ...(tools ? { toolsJson: JSON.stringify(tools), toolsCachedAt: new Date() } : {}),
    ...(manifest.auth === "orrery-jwks" ? { secretEnc: "" } : {}),
    ...(secretIssued && existing ? { secretEnc: encryptValue(secret) } : {}),
  };
  const row: AppRow = existing
    ? await db.app.update({ where: { id: manifest.id }, data })
    : await db.app.create({ data: { ...data, id: manifest.id, secretEnc: manifest.auth === "orrery-jwks" ? "" : encryptValue(secret), createdBy: ownerUserId } });
  return {
    app: toRecord(row),
    ...(manifest.auth === "orrery-jwks" ? {} : { secret: secretIssued ? secret : null }),
  };
}

/** Stores a link app (approved, no tools, no secret). The same site added again updates its row; a taken id gets a suffix. */
async function storeLink(link: LinkManifest, ownerUserId: string): Promise<AppRecord> {
  const origin = new URL(link.baseUrl).origin;
  for (let n = 0; n < 20; n++) {
    const id = linkId(link.baseUrl, n);
    const existing: AppRow | null = await db.app.findUnique({ where: { id } });
    if (existing && (existing.mcpUrl || new URL(existing.baseUrl).origin !== origin)) continue;
    const data = linkData(link);
    const row: AppRow = existing
      ? await db.app.update({ where: { id }, data })
      : await db.app.create({ data: { ...data, id, secretEnc: "", createdBy: ownerUserId } });
    return toRecord(row);
  }
  throw new ConflictError("Too many apps share this host name.");
}

const linkData = (link: LinkManifest) => ({
  name: link.name,
  baseUrl: link.baseUrl,
  mcpUrl: "",
  manifestJson: JSON.stringify({ kind: "link", name: link.name, icon: link.icon, baseUrl: link.baseUrl, sso: link.sso }),
  auth: "none",
  permission: "read",
  approved: true,
  status: "ok",
  toolsJson: "[]",
});

/** JSON with sorted object keys, so key order alone never counts as a change. */
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

const toolKey = (tools: AppTool[]) => tools.map((t) => `${t.name}:${t.readOnly}`).sort().join(",");

/**
 * Name and readOnly always count. Description and inputSchema count per tool, and only when the stored tool has the
 * field (legacy rows lack it; one such tool never disables the check for the others).
 */
const toolsChanged = (fresh: AppTool[], stored: AppTool[]) =>
  toolKey(fresh) !== toolKey(stored) ||
  fresh.some((t) => {
    const s = stored.find((x) => x.name === t.name);
    return !!s && ((s.description !== undefined && stable(t.description) !== stable(s.description)) || (s.inputSchema !== undefined && stable(t.inputSchema) !== stable(s.inputSchema)));
  });

const linksKey = (l: Record<string, string> | undefined) => JSON.stringify(Object.entries(l ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));

/** Re-fetch manifest and tools. A changed origin, permission, auth, sso path, deep links, goodFor, suggest or tool set (name, readOnly, description, schema) sets approved=false until the owner re-approves. */
export async function refreshApp(id: string, ownerEmail: string): Promise<{ app: AppRecord; changed: string[] } | null> {
  const row: AppRow | null = await db.app.findUnique({ where: { id } });
  if (!row) return null;
  if (!row.mcpUrl) {
    const link = await linkMeta(row.baseUrl);
    if (!link) throw new ManifestError("This site now publishes an app manifest with tools. Remove the link and add it again.");
    if (new URL(link.baseUrl).origin !== new URL(row.baseUrl).origin) throw new ConflictError("This link now points to a different site. Remove it and add it again.");
    return { app: toRecord(await db.app.update({ where: { id }, data: linkData(link) })), changed: [] };
  }
  const { manifest } = await fetchManifest(row.baseUrl);
  if (manifest.id !== id) throw new Error(`The manifest at ${row.baseUrl} now has id "${manifest.id}", not "${id}"`);
  const secret = decryptSecret(row.secretEnc);
  const tools = await liveToolsOrEmpty(manifest, ownerEmail, secret);
  const changed: string[] = [];
  if (new URL(manifest.baseUrl).origin !== new URL(row.baseUrl).origin || new URL(manifest.mcp.url).origin !== new URL(row.mcpUrl).origin) changed.push("origin");
  if (manifest.permission !== row.permission) changed.push("permission");
  let old: Partial<AppManifest> = {};
  try { old = JSON.parse(row.manifestJson); } catch {}
  if (manifest.auth !== row.auth) changed.push("auth");
  if (manifest.sso?.path !== old.sso?.path) changed.push("sso");
  if (linksKey(manifest.deepLinks) !== linksKey(old.deepLinks)) changed.push("deepLinks");
  const stored = parseTools(row.toolsJson);
  if (tools && toolsChanged(tools, stored)) changed.push("tools");
  if (manifest.goodFor !== old.goodFor) changed.push("goodFor"); // goodFor goes into the system prompt
  const effective = withValidSuggest(manifest, tools ?? stored);
  if (stable(effective.suggest ?? null) !== stable(old.suggest ?? null)) changed.push("suggest"); // compared after the read-only check drops a bad one
  const updated: AppRow = await db.app.update({
    where: { id },
    data: {
      name: manifest.name,
      baseUrl: manifest.baseUrl,
      mcpUrl: manifest.mcp.url,
      manifestJson: JSON.stringify(effective),
      auth: manifest.auth,
      permission: manifest.permission,
      status: tools ? "ok" : "unreachable",
      ...(changed.length ? { approved: false } : {}),
      ...(tools ? { toolsJson: JSON.stringify(tools), toolsCachedAt: new Date() } : {}),
    },
  });
  return { app: toRecord(updated), changed };
}

export async function removeApp(id: string): Promise<boolean> {
  const { count } = await db.app.deleteMany({ where: { id } });
  return count > 0;
}

export interface AppCallResult {
  text: string;
  structured?: OrreryResult;
  /** Only with `opts.job`: the validated job status (structuredContent, or JSON in the text). */
  job?: JobStatus;
  /** Only with `opts.suggest`: the unvalidated structuredContent (up to 1 MB), for the suggestions parser. */
  raw?: unknown;
  isError?: boolean;
}

const jobStatusSchema: z.ZodType<JobStatus> = z.object({
  state: z.enum(["queued", "running", "done", "failed"]),
  progress: z.number().min(0).max(100).optional(),
  result: orreryResultSchema.optional(),
  error: z.string().optional(),
}) as z.ZodType<JobStatus>;

function parseJob(r: AppCallResult, structuredContent: unknown): JobStatus | undefined {
  let raw = structuredContent;
  if (raw === undefined) {
    try { raw = JSON.parse(r.text); } catch { return undefined; }
  }
  const p = jobStatusSchema.safeParse(raw);
  return p.success ? p.data : undefined;
}

/** For the file route: the app's file as a raw fetch Response, signed for this user. Null when the app is not available. */
export async function openAppFile(appId: string, email: string, name: string, signal?: AbortSignal): Promise<Response | null> {
  const row: AppRow | null = await db.app.findUnique({ where: { id: appId } });
  if (!row || !row.approved || !row.mcpUrl) return null;
  const m = manifestSchema.parse(JSON.parse(row.manifestJson));
  const url = new URL("/api/orrery/file", row.baseUrl);
  url.searchParams.set("name", name);
  const headers = await authHeaders(m, email, decryptSecret(row.secretEnc));
  // appFetch: redirect "error" keeps the signed bearer on the app's origin; production also blocks private hosts.
  return appFetch(url, { headers, signal: AbortSignal.any([AbortSignal.timeout(CALL_TIMEOUT_MS), ...(signal ? [signal] : [])]) });
}

function capText(s: string): string {
  return Buffer.byteLength(s) > MAX_TEXT_BYTES ? `${Buffer.from(s).subarray(0, MAX_TEXT_BYTES).toString("utf8")}\n[truncated at 256 KB]` : s;
}

/** Validates and size-caps an MCP tool result into the shape the rest of Orrery uses. Exported for tests. */
export function shapeResult(appId: string, tool: string, result: { content?: unknown[]; structuredContent?: unknown; isError?: boolean }, skipStructured = false): AppCallResult {
  const text = capText(
    (result.content ?? [])
      .filter((c: any) => c?.type === "text" && typeof c.text === "string")
      .map((c: any) => c.text)
      .join("\n"),
  );
  let structured: OrreryResult | undefined;
  if (result.structuredContent !== undefined && !result.isError && !skipStructured) {
    const size = Buffer.byteLength(JSON.stringify(result.structuredContent));
    const parsed = size > MAX_STRUCTURED_BYTES ? null : orreryResultSchema.safeParse(result.structuredContent);
    if (parsed?.success) structured = parsed.data;
    else console.warn(`[apps] ${appId}.${tool}: structuredContent dropped (${size > MAX_STRUCTURED_BYTES ? "over 1 MB" : "not a valid orrery result"})`);
  }
  return { text, ...(structured ? { structured } : {}), ...(result.isError ? { isError: true } : {}) };
}

/** Records reachability, writing only when it changes. Best effort: a failed write never breaks the call. */
async function setStatus(row: AppRow, status: "ok" | "unreachable") {
  if (row.status === status) return;
  await db.app.update({ where: { id: row.id }, data: { status } }).catch(() => {});
}

/**
 * Network failure, timeout (DOMException TimeoutError, or MCP RequestTimeout -32001) or HTTP 5xx. A 4xx, an MCP error
 * code or an MCP error result means the app answered, so it is reachable. A message is read as an HTTP status only
 * in an explicit "HTTP ... 502" / "status 502" form, never from a stray number.
 */
/** A timeout or abort (DOMException TimeoutError / AbortError, MCP RequestTimeout -32001). */
export const isTimeout = (e: unknown): boolean => {
  const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
  return name === "TimeoutError" || name === "AbortError" || code === -32001;
};

const isDown = (e: unknown): boolean => {
  const { name, code } = (e ?? {}) as { name?: unknown; code?: unknown };
  if (name === "TimeoutError" || code === -32001) return true;
  if (typeof code === "number") return code >= 100 && code <= 599 ? code >= 500 : false;
  const status = /\b(?:HTTP(?: error)?|status)\b\D{0,3}([1-5]\d\d)\b/i.exec(e instanceof Error ? e.message : String(e));
  return status ? Number(status[1]) >= 500 : true;
};

export async function callAppTool(
  userId: string,
  email: string,
  appId: string,
  toolName: string,
  args: Record<string, unknown>,
  /** `suggest`: composer suggest/fill calls. The tool must be read-only whatever the app's permission, the raw
   *  structuredContent comes back in `raw`, and a timeout or abort never marks the app unreachable (short timeouts). */
  opts: { signal?: AbortSignal; timeoutMs?: number; job?: boolean; suggest?: boolean } = {},
): Promise<AppCallResult> {
  const t0 = Date.now();
  let ok = false;
  try {
    const row: AppRow | null = await db.app.findUnique({ where: { id: appId } });
    if (!row || !row.approved) throw new Error(`App "${appId}" is not available`);
    const tool = parseTools(row.toolsJson).find((t) => t.name === toolName);
    if (!tool) throw new Error(`App "${appId}" has no tool "${toolName}"`);
    if (row.permission === "read" && !tool.readOnly) throw new Error(`Tool "${toolName}" is not read-only and app "${appId}" only has read permission`);
    if (opts.suggest && !tool.readOnly) throw new Error(`Tool "${toolName}" is not read-only`);
    const m = manifestSchema.parse(JSON.parse(row.manifestJson));
    const headers = await authHeaders(m, email, decryptSecret(row.secretEnc));
    let result;
    try {
      result = await withMcpClient(row.mcpUrl, { headers, timeoutMs: opts.timeoutMs ?? CALL_TIMEOUT_MS, signal: opts.signal }, (client, req) =>
        client.callTool({ name: toolName, arguments: args }, undefined, req),
      );
    } catch (e) {
      if (!opts.signal?.aborted && isDown(e) && !(opts.suggest && isTimeout(e))) await setStatus(row, "unreachable");
      throw e;
    }
    await setStatus(row, "ok");
    const shaped = shapeResult(appId, toolName, result as any, opts.job || opts.suggest);
    ok = !shaped.isError;
    if (opts.job && ok) shaped.job = parseJob(shaped, (result as any).structuredContent);
    const sc = (result as any).structuredContent;
    if (opts.suggest && ok && sc !== undefined && Buffer.byteLength(JSON.stringify(sc)) <= MAX_STRUCTURED_BYTES) shaped.raw = sc;
    return shaped;
  } finally {
    console.info(JSON.stringify({ evt: "app_call", userId, appId, tool: toolName, ms: Date.now() - t0, ok }));
  }
}
