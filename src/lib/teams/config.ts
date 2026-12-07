import { AGENT_TOOL_IDS, isCodexModelId } from "@/lib/workflows/catalog";
import { BRIDGE_MODEL_PREFIX, isChromeAiModel } from "@/lib/bridge/constants";

// A team's saved settings (docs/design/agent-teams-phase1.md, section 2). Stored as JSON text on Team.config and snapshotted on TeamRun.config.

export const DEFAULT_BUDGET_TOKENS = 300_000;
export const DEFAULT_BUDGET_MINUTES = 30;
export const MAX_BUDGET_TOKENS = 5_000_000;
export const MAX_BUDGET_MINUTES = 240;
export const DEFAULT_PARALLEL = 2;
export const MAX_PARALLEL = 3;
export const MAX_WORKERS = 4;
export const LEAD = "lead";

export interface RoleConfig {
  name: string;
  model: string;
  instructions: string;
  /** Built-in tool ids from AGENT_TOOL_IDS. */
  tools: string[];
  /** Owner only: mcp_<server>_<tool> ids, checked at start and before each turn. */
  mcpTools: string[];
  /** Approved app ids; the role gets only these apps. */
  apps: string[];
  /** Tool ids that skip the approval card (only matters for mutating built-ins). */
  autoAllow: string[];
  /** The role works in its own browser desktop on the user's machine (docs/design/agent-teams-phase2.md). */
  desktop: boolean;
  /** Origins the desktop may open without asking (up to 10, like https://example.com). */
  sites: string[];
}

export const MAX_SITES = 10;

export interface TeamConfig {
  goal: string;
  lead: { model: string; instructions: string };
  workers: RoleConfig[];
  budget: { maxTokens: number; maxMinutes: number };
  maxParallel: number;
}

/** Bridge models run in the browser, Chrome AI too, and Codex is blocked: none can run on the server. */
export function teamModelProblem(modelId: string): string | null {
  if (!modelId) return "Pick a model";
  if (modelId.startsWith(BRIDGE_MODEL_PREFIX)) return "That model runs in your browser, so a team can't use it. Pick a server model.";
  if (isChromeAiModel(modelId)) return "Chrome AI runs in your browser, so a team can't use it. Pick a server model.";
  if (isCodexModelId(modelId)) return "Codex can't run team turns yet. Pick another model.";
  return null;
}

/** Whether a role's tools can stop for an approval (so the run needs AUTH_SECRET to sign and check the answers). Any tool can: the untrusted-text gate asks for readChat, searchChats, executeCode and more. */
export const roleNeedsApprovals = (r: RoleConfig): boolean => r.tools.length > 0 || r.mcpTools.length > 0 || r.apps.length > 0 || r.desktop;

/** A link counts as seen for this long after its last poll (the bridge polls at least every 20 s when idle). Shared by the server and the team editor. */
export const LINK_FRESH_MS = 90_000;

const NAME_RE = /^[A-Za-z0-9][\w -]{0,39}$/;
const ID_RE = /^[\w-]{1,200}$/;
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): string | null => (typeof v === "string" && v.trim().length <= max ? v.trim() : null);
const list = (v: unknown, max: number, ok: (s: string) => boolean): string[] | null =>
  v === undefined ? [] : Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string" && ok(x)) ? [...new Set(v as string[])] : null;

const intIn = (v: unknown, lo: number, hi: number, fallback: number): number | null =>
  v === undefined || v === null ? fallback : typeof v === "number" && Number.isInteger(v) && v >= lo && v <= hi ? v : null;

/** A web address reduced to its origin (https://example.com); null when it is not an http(s) address. */
export function siteOrigin(s: string): string | null {
  try {
    const u = new URL(s.trim());
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname ? u.origin : null;
  } catch {
    return null;
  }
}

function parseRole(raw: unknown, i: number): { role: RoleConfig } | { error: string } {
  const at = `Worker ${i + 1}`;
  if (!isObject(raw)) return { error: `${at} must be an object` };
  const name = text(raw.name, 40);
  if (!name || !NAME_RE.test(name)) return { error: `${at}: the name needs 1 to 40 letters, digits, spaces, - or _` };
  if (name.toLowerCase() === LEAD) return { error: `${at}: "lead" is taken by the lead` };
  const model = text(raw.model, 200) ?? "";
  const problem = teamModelProblem(model);
  if (problem) return { error: `${name}: ${problem}` };
  const instructions = text(raw.instructions, 8000);
  if (instructions === null) return { error: `${name}: instructions can be up to 8,000 characters` };
  const tools = list(raw.tools, 10, (s) => (AGENT_TOOL_IDS as readonly string[]).includes(s));
  if (!tools) return { error: `${name}: tools must be from the offered list` };
  const mcpTools = list(raw.mcpTools, 20, (s) => /^mcp_.{1,200}$/.test(s));
  if (!mcpTools) return { error: `${name}: MCP tools must look like mcp_<server>_<tool>` };
  const apps = list(raw.apps, 10, (s) => ID_RE.test(s));
  if (!apps) return { error: `${name}: apps must be app ids` };
  // Every MCP and app tool asks (spec section 4): they can never be on the auto-allow list.
  const autoAllow = list(raw.autoAllow, 20, (s) => ID_RE.test(s) && !s.startsWith("mcp_") && !s.startsWith("app_"));
  if (!autoAllow) return { error: `${name}: the auto-allow list must be built-in tool ids (MCP and app tools always ask)` };
  if (raw.desktop !== undefined && typeof raw.desktop !== "boolean") return { error: `${name}: "desktop" must be true or false` };
  const sitesRaw = list(raw.sites, MAX_SITES, (s) => siteOrigin(s) !== null);
  if (!sitesRaw) return { error: `${name}: sites are up to ${MAX_SITES} web addresses like https://example.com` };
  const sites = [...new Set(sitesRaw.map((s) => siteOrigin(s)!))];
  return { role: { name, model, instructions, tools, mcpTools, apps, autoAllow, desktop: raw.desktop === true, sites } };
}

/** Checks a saved or posted config and fills the defaults. The first problem comes back in plain words. */
export function parseTeamConfig(raw: unknown): { config: TeamConfig } | { error: string } {
  if (!isObject(raw)) return { error: "The team settings must be an object" };
  const goal = text(raw.goal, 4000);
  if (!goal) return { error: "Write the team's goal (up to 4,000 characters)" };
  const lead = isObject(raw.lead) ? raw.lead : {};
  const leadModel = text(lead.model, 200) ?? "";
  const leadProblem = teamModelProblem(leadModel);
  if (leadProblem) return { error: `Lead: ${leadProblem}` };
  const leadInstructions = text(lead.instructions ?? "", 8000);
  if (leadInstructions === null) return { error: "Lead: instructions can be up to 8,000 characters" };
  if (raw.workers !== undefined && !Array.isArray(raw.workers)) return { error: "workers must be a list" };
  const rawWorkers = (raw.workers as unknown[] | undefined) ?? [];
  if (rawWorkers.length === 0) return { error: "Add at least one worker role" };
  if (rawWorkers.length > MAX_WORKERS) return { error: `A team can have up to ${MAX_WORKERS} worker roles` };
  const workers: RoleConfig[] = [];
  for (const [i, w] of rawWorkers.entries()) {
    const r = parseRole(w, i);
    if ("error" in r) return { error: r.error };
    if (workers.some((x) => x.name.toLowerCase() === r.role.name.toLowerCase())) return { error: `Two roles are called "${r.role.name}"` };
    workers.push(r.role);
  }
  const budget = isObject(raw.budget) ? raw.budget : {};
  const maxTokens = intIn(budget.maxTokens, 1_000, MAX_BUDGET_TOKENS, DEFAULT_BUDGET_TOKENS);
  const maxMinutes = intIn(budget.maxMinutes, 1, MAX_BUDGET_MINUTES, DEFAULT_BUDGET_MINUTES);
  if (maxTokens === null) return { error: `The token budget is 1,000 to ${MAX_BUDGET_TOKENS.toLocaleString("en-US")}` };
  if (maxMinutes === null) return { error: `The time budget is 1 to ${MAX_BUDGET_MINUTES} minutes` };
  const maxParallel = intIn(raw.maxParallel, 1, MAX_PARALLEL, DEFAULT_PARALLEL);
  if (maxParallel === null) return { error: `The parallel limit is 1 to ${MAX_PARALLEL}` };
  return { config: { goal, lead: { model: leadModel, instructions: leadInstructions }, workers, budget: { maxTokens, maxMinutes }, maxParallel } };
}

/** A team's name: 1 to 80 characters, trimmed; null when it is not. */
export const teamName = (v: unknown): string | null => (typeof v === "string" && v.trim().length >= 1 && v.trim().length <= 80 ? v.trim() : null);

/** A stored config (already checked on save); null when it is damaged. */
export function readTeamConfig(json: string): TeamConfig | null {
  try {
    const r = parseTeamConfig(JSON.parse(json));
    return "config" in r ? r.config : null;
  } catch {
    return null;
  }
}
