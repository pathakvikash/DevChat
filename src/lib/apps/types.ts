// Shared types for the apps integration. The contract is documented in docs/design/apps-integration.md.
import { z } from "zod";
import { FILL_ARGS_MAX_BYTES, FILL_MAX_VARIABLES, SUGGEST_INSERT_MAX_BYTES } from "./suggest";

export const RESULT_TYPES = ["table", "timeseries", "ohlc", "model3d", "job", "link"] as const;
export type ResultType = (typeof RESULT_TYPES)[number];

/** A request that conflicts with stored state (HTTP 409). */
export class ConflictError extends Error {}

export type AppPermission = "read" | "actions";
export type AppAuth = "none" | "orrery-jwt" | "orrery-jwks";

export const manifestSchema = z.object({
  manifestVersion: z.literal(1),
  id: z.string().regex(/^[a-z0-9-]{2,32}$/),
  name: z.string().min(1).max(60),
  icon: z.string().url().optional(),
  baseUrl: z.string().url(),
  description: z.string().max(400),
  goodFor: z.string().max(160),
  mcp: z.object({ url: z.string().url() }),
  auth: z.enum(["none", "orrery-jwt", "orrery-jwks"]),
  sso: z.object({ path: z.string().startsWith("/") }).optional(),
  capabilities: z.array(z.enum(RESULT_TYPES)).default([]),
  deepLinks: z.record(z.string(), z.string().startsWith("/")).default({}),
  permission: z.enum(["read", "actions"]),
  /** Composer suggestions: a read-only tool Orrery calls with `{ query, limit }` (see "Composer suggestions" in the contract). */
  suggest: z
    .object({
      tool: z.string().min(1).max(128),
      label: z.string().trim().min(1).max(24).regex(/^[^\u0000-\u001f\u007f-\u009f<>\p{Cf}︀-️]+$/u, "plain text only"),
      minChars: z.number().int().min(0).max(10).default(0),
    })
    .optional(),
});
export type AppManifest = z.infer<typeof manifestSchema>;

/** The optional manifest of a link app: no MCP, no tools. Extra keys are ignored. */
export const linkManifestSchema = z.object({
  manifestVersion: z.literal(1).optional(),
  name: z.string().min(1).max(60),
  icon: z.string().url().optional(),
  baseUrl: z.string().url(),
  sso: z.object({ path: z.string().startsWith("/") }).optional(),
});
export type LinkManifest = z.infer<typeof linkManifestSchema>;
export type AppSuggest = NonNullable<AppManifest["suggest"]>;

export const SUGGEST_VAR_NAME = /^[A-Za-z0-9_ -]{1,64}$/;
const fits = (max: number) => (s: string) => Buffer.byteLength(s) <= max;
const suggestionSchema = z
  .object({
    id: z.string().min(1).max(120).optional(),
    title: z.string().min(1).max(120),
    subtitle: z.string().max(200).optional(),
    variables: z
      .array(z.string().regex(SUGGEST_VAR_NAME))
      .max(FILL_MAX_VARIABLES)
      .refine((v) => new Set(v).size === v.length, "variables must be unique")
      .optional(),
    insert: z.string().refine(fits(SUGGEST_INSERT_MAX_BYTES), "insert is over 16 KB").optional(),
    fill: z
      .object({
        tool: z.string().min(1).max(128),
        args: z.record(z.string(), z.unknown()).default({}).refine((a) => fits(FILL_ARGS_MAX_BYTES)(JSON.stringify(a)), "fill.args is over 2 KB"),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine((i) => (i.insert === undefined) !== (i.fill === undefined), "exactly one of insert or fill");

/** What a `suggest` tool returns as structuredContent. Strict: an unknown key or a broken cap rejects the whole reply. */
export const suggestionsSchema = z
  .object({ orrery: z.literal(1), type: z.literal("suggestions"), items: z.array(suggestionSchema).max(50) })
  .strict();

export interface AppTool {
  name: string;
  description: string;
  inputSchema: unknown;
  /** From MCP annotations.readOnlyHint; an `actions` app asks first for every tool where this is not true. */
  readOnly: boolean;
}

/** What the client and the model-facing code see. Never contains the secret. */
export interface AppRecord {
  id: string;
  /** "link": a plain tile (no tools, no MCP, no secret). Missing means a full app. */
  kind?: "link";
  name: string;
  icon?: string;
  baseUrl: string;
  description: string;
  goodFor: string;
  mcpUrl: string;
  auth: AppAuth;
  ssoPath?: string;
  capabilities: ResultType[];
  deepLinks: Record<string, string>;
  permission: AppPermission;
  manifestVersion: number;
  approved: boolean;
  status: "ok" | "unreachable";
  tools: AppTool[];
  toolsCachedAt?: string;
  /** Kept only when the tool is one of the app's cached read-only tools (checked at register and refresh). */
  suggest?: AppSuggest;
}

/** Optional on table, timeseries and ohlc: Orrery re-runs `tool` (one of the same app's read-only tools) to refresh the result. */
export interface RefreshSpec {
  tool: string;
  args?: Record<string, unknown>;
  everyMs?: number;
}

export type OrreryResult =
  | { orrery: 1; type: "table"; title?: string; columns: string[]; rows: unknown[][]; refresh?: RefreshSpec }
  | { orrery: 1; type: "timeseries"; title?: string; series: { name: string; points: [number, number][] }[]; refresh?: RefreshSpec }
  | { orrery: 1; type: "ohlc"; symbol: string; interval: string; candles: { t: number; o: number; h: number; l: number; c: number; v?: number }[]; refresh?: RefreshSpec }
  | { orrery: 1; type: "model3d"; format: "stl"; title?: string; file: string; link?: string; linkParams?: Record<string, string> }
  | { orrery: 1; type: "job"; jobId: string; statusTool: string; title?: string; pollMs?: number }
  | { orrery: 1; type: "link"; label: string; link: string; params?: Record<string, string> };

export interface JobStatus {
  state: "queued" | "running" | "done" | "failed";
  progress?: number;
  result?: OrreryResult;
  error?: string;
}

const refreshSchema = z.object({
  tool: z.string().min(1).max(128),
  args: z.record(z.string(), z.unknown()).optional(),
  everyMs: z.number().finite().positive().optional(),
});

export const orreryResultSchema: z.ZodType<OrreryResult> = z.discriminatedUnion("type", [
  z.object({ orrery: z.literal(1), type: z.literal("table"), title: z.string().optional(), columns: z.array(z.string()), rows: z.array(z.array(z.unknown())), refresh: refreshSchema.optional() }),
  z.object({
    orrery: z.literal(1),
    type: z.literal("timeseries"),
    title: z.string().optional(),
    series: z.array(z.object({ name: z.string(), points: z.array(z.tuple([z.number(), z.number()])) })),
    refresh: refreshSchema.optional(),
  }),
  z.object({
    orrery: z.literal(1),
    type: z.literal("ohlc"),
    symbol: z.string(),
    interval: z.string(),
    candles: z.array(z.object({ t: z.number(), o: z.number(), h: z.number(), l: z.number(), c: z.number(), v: z.number().optional() })),
    refresh: refreshSchema.optional(),
  }),
  z.object({ orrery: z.literal(1), type: z.literal("model3d"), format: z.literal("stl"), title: z.string().optional(), file: z.string(), link: z.string().max(64).optional(), linkParams: z.record(z.string(), z.string()).optional() }),
  z.object({ orrery: z.literal(1), type: z.literal("job"), jobId: z.string(), statusTool: z.string(), title: z.string().optional(), pollMs: z.number().optional() }),
  z.object({ orrery: z.literal(1), type: z.literal("link"), label: z.string(), link: z.string(), params: z.record(z.string(), z.string()).optional() }),
]) as z.ZodType<OrreryResult>;

/** Implemented by src/lib/apps/registry.ts (backend slice); consumed by chat, routes and UI slices. */
export interface AppRegistry {
  listApps(userId: string): Promise<AppRecord[]>;
  getApp(userId: string, id: string): Promise<AppRecord | null>;
}
