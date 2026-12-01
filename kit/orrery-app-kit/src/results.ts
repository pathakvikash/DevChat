// Builders for the Orrery result contract, plus the MCP tool response wrapper.
// Caps keep payloads small; builders throw if you exceed them (Orrery stores big data as an artifact anyway).
export const CAPS = { rows: 1000, points: 5000, candles: 5000, suggestions: 50 } as const;

/** Optional on table, timeseries and ohlc: Orrery re-runs `tool` (one of your read-only tools) to refresh the result. */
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

export interface SuggestionItem {
  id?: string;
  title: string;
  subtitle?: string;
  variables?: string[];
  /** Exactly one of `insert` or `fill`. */
  insert?: string;
  fill?: { tool: string; args?: Record<string, unknown> };
}

/** What a manifest `suggest` tool returns as structuredContent. */
export type SuggestionsResult = { orrery: 1; type: "suggestions"; items: SuggestionItem[] };

const cap = (what: string, n: number, max: number) => {
  if (n > max) throw new Error(`${what}: ${n} exceeds cap of ${max}`);
};

export const table = (columns: string[], rows: unknown[][], title?: string, refresh?: RefreshSpec): OrreryResult => {
  cap("table rows", rows.length, CAPS.rows);
  return { orrery: 1, type: "table", ...(title && { title }), columns, rows, ...(refresh && { refresh }) };
};

export const timeseries = (series: { name: string; points: [number, number][] }[], title?: string, refresh?: RefreshSpec): OrreryResult => {
  for (const s of series) cap(`series "${s.name}" points`, s.points.length, CAPS.points);
  return { orrery: 1, type: "timeseries", ...(title && { title }), series, ...(refresh && { refresh }) };
};

export const ohlc = (symbol: string, interval: string, candles: { t: number; o: number; h: number; l: number; c: number; v?: number }[], refresh?: RefreshSpec): OrreryResult => {
  cap("candles", candles.length, CAPS.candles);
  return { orrery: 1, type: "ohlc", symbol, interval, candles, ...(refresh && { refresh }) };
};

/** `file` is an app-relative file id; Orrery fetches it from your /file route, STL only. */
export const model3d = (file: string, title?: string, opts: { link?: string; linkParams?: Record<string, string> } = {}): OrreryResult => ({
  orrery: 1,
  type: "model3d",
  format: "stl",
  ...(title && { title }),
  file,
  ...(opts.link && { link: opts.link }),
  ...(opts.linkParams && { linkParams: opts.linkParams }),
});

export const job = (jobId: string, statusTool: string, opts: { title?: string; pollMs?: number } = {}): OrreryResult => ({
  orrery: 1,
  type: "job",
  jobId,
  statusTool,
  ...opts,
});

/** `linkKey` is a key of your manifest deepLinks, never a URL. */
export const link = (label: string, linkKey: string, params?: Record<string, string>): OrreryResult => ({
  orrery: 1,
  type: "link",
  label,
  link: linkKey,
  ...(params && { params }),
});

/** Return this from your manifest `suggest` tool. Orrery validates it strictly (one of insert or fill per item). */
export const suggestions = (items: SuggestionItem[]): SuggestionsResult => {
  cap("suggestions", items.length, CAPS.suggestions);
  return { orrery: 1, type: "suggestions", items };
};

/** MCP tool response: short text for models that ignore structured content + the result itself. */
export const toolResult = (result: OrreryResult | SuggestionsResult | Record<string, unknown>, textSummary: string) => ({
  content: [{ type: "text" as const, text: textSummary }],
  structuredContent: result,
});
