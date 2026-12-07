"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import ModelSelector from "@/app/components/conversation/ModelSelector";
import { bridgeFetch, readBridgeToken } from "@/app/hooks/useBridge";
import { AGENT_TOOL_CHOICES } from "@/lib/workflows/catalog";
import { LINK_FRESH_MS, MAX_BUDGET_MINUTES, MAX_BUDGET_TOKENS, MAX_PARALLEL, MAX_SITES, MAX_WORKERS, teamModelProblem, type RoleConfig, type TeamConfig } from "@/lib/teams/config";

export interface AppChoice {
  id: string;
  name: string;
}

const inputClass = "focus-ring glass-input w-full rounded-[var(--glass-radius-md)] px-3 py-2 text-sm disabled:opacity-60";
const btn = "focus-ring glass-button inline-flex h-8 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-3 text-sm font-medium disabled:opacity-50";
// A model the team can't use (it runs in the browser, or is blocked) is not offered; the server refuses it too.
const unusable = (m: { id: string }) => teamModelProblem(m.id) !== null;

export const blankRole = (model: string, n: number): RoleConfig => ({ name: `Worker ${n}`, model, instructions: "", tools: [], mcpTools: [], apps: [], autoAllow: [], desktop: false, sites: [] });

function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="inline-flex items-center gap-2 text-sm text-zinc-300">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="focus-ring h-4 w-4" />
      {label}
    </label>
  );
}

const toggle = (list: string[], id: string, on: boolean) => (on ? [...new Set([...list, id])] : list.filter((x) => x !== id));


/** One line that says what stands between this team and a working desktop: the bridge, Docker, the link, or nothing. */
function DesktopCheck() {
  const [line, setLine] = useState("Checking the bridge…");
  useEffect(() => {
    let stop = false;
    (async () => {
      const health = readBridgeToken() ? await bridgeFetch("/health", { signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : null;
      let next: string;
      if (!health?.version) next = "The local bridge isn't running or isn't paired. Start it with: npm run bridge, and pair it in Settings > Local bridge.";
      else if (health.desktops === "no-docker") next = "Install Docker, then run: npm run bridge -- --desktops on";
      else if (health.desktops !== "ready") next = "Run: npm run bridge -- --desktops on";
      else {
        const links = await fetch("/api/bridge/links").then((r) => (r.ok ? r.json() : { links: [] })).catch(() => ({ links: [] }));
        const seen = (links.links as { lastSeenAt: string | null }[]).some((l) => l.lastSeenAt && Date.now() - new Date(l.lastSeenAt).getTime() < LINK_FRESH_MS);
        next = seen ? "Desktops are ready." : "Link in Settings > Local bridge (Link for agent desktops), then check again.";
      }
      if (!stop) setLine(next);
    })();
    return () => {
      stop = true;
    };
  }, []);
  return (
    <p role="status" className="glass-card rounded-[var(--glass-radius-md)] p-3 text-sm text-zinc-300" data-testid="desktop-check">
      {line}
    </p>
  );
}

export const parseSites = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);

function Role({ role, apps, canRemove, onChange, onRemove, index }: { role: RoleConfig; apps: AppChoice[]; canRemove: boolean; onChange: (r: RoleConfig) => void; onRemove: () => void; index: number }) {
  const at = `Worker ${index + 1}`;
  const [sitesText, setSitesText] = useState(role.sites.join(", "));
  return (
    <fieldset className="glass-card space-y-3 rounded-[var(--glass-radius-lg)] p-4" data-testid="role-editor">
      <legend className="px-1 text-sm font-semibold text-zinc-300">{at}</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-xs text-zinc-400">
          Name
          <input value={role.name} onChange={(e) => onChange({ ...role, name: e.target.value })} maxLength={40} className={`${inputClass} mt-1`} />
        </label>
        <div className="text-xs text-zinc-400">
          <span id={`m-${index}`}>Model</span>
          <div className="mt-1" aria-labelledby={`m-${index}`}>
            <ModelSelector currentModel={role.model} onModelChange={(model) => onChange({ ...role, model })} exclude={unusable} size="sm" floating />
          </div>
        </div>
      </div>
      <label className="block text-xs text-zinc-400">
        Instructions
        <textarea value={role.instructions} onChange={(e) => onChange({ ...role, instructions: e.target.value })} rows={3} maxLength={8000} className={`${inputClass} mt-1 resize-y`} />
      </label>
      <div role="group" aria-label={`${at} tools`}>
        <p className="mb-1 text-xs text-zinc-400">Tools</p>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {AGENT_TOOL_CHOICES.map((t) => (
            <Check key={t.id} label={t.label} checked={role.tools.includes(t.id)} onChange={(on) => onChange({ ...role, tools: toggle(role.tools, t.id, on), autoAllow: on ? role.autoAllow : role.autoAllow.filter((x) => x !== t.id) })} />
          ))}
        </div>
      </div>
      {apps.length > 0 && (
        <div role="group" aria-label={`${at} apps`}>
          <p className="mb-1 text-xs text-zinc-400">Apps</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {apps.map((a) => (
              <Check key={a.id} label={a.name} checked={role.apps.includes(a.id)} onChange={(on) => onChange({ ...role, apps: toggle(role.apps, a.id, on) })} />
            ))}
          </div>
          <p className="mt-1 text-[11px] text-zinc-500">App actions always ask you first.</p>
        </div>
      )}
      {role.tools.length > 0 && (
        <div role="group" aria-label={`${at} auto-allow`}>
          <p className="mb-1 text-xs text-zinc-400">Allow without asking</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {AGENT_TOOL_CHOICES.filter((t) => role.tools.includes(t.id)).map((t) => (
              <Check key={t.id} label={t.label} checked={role.autoAllow.includes(t.id)} onChange={(on) => onChange({ ...role, autoAllow: toggle(role.autoAllow, t.id, on) })} />
            ))}
          </div>
        </div>
      )}
      <div role="group" aria-label={`${at} desktop`} className="space-y-2">
        <Check label="Needs a desktop" checked={role.desktop} onChange={(on) => onChange({ ...role, desktop: on })} />
        {role.desktop && (
          <label className="block text-xs text-zinc-400">
            Sites it may open without asking (up to {MAX_SITES}, like https://example.com)
            <input
              value={sitesText}
              onChange={(e) => {
                setSitesText(e.target.value);
                onChange({ ...role, sites: parseSites(e.target.value) });
              }}
              placeholder="https://example.com, https://docs.example.com"
              spellCheck={false}
              className={`${inputClass} mt-1`}
            />
            <span className="mt-1 block text-[11px] text-zinc-500">The role works in its own browser on your computer. Any other site, risky clicks and every send ask you first.</span>
          </label>
        )}
      </div>
      {canRemove && (
        <button type="button" onClick={onRemove} className={btn}>
          <Trash2 size={14} aria-hidden="true" /> Remove {role.name || at}
        </button>
      )}
    </fieldset>
  );
}

/** The team form: name, goal, lead, up to four worker roles, budget and parallel limit. No canvas. */
export default function TeamEditor({
  name,
  config,
  onName,
  onConfig,
  error,
  defaultModel,
}: {
  name: string;
  config: TeamConfig;
  onName: (n: string) => void;
  onConfig: (c: TeamConfig) => void;
  error: string;
  defaultModel: string;
}) {
  const [apps, setApps] = useState<AppChoice[]>([]);
  useEffect(() => {
    fetch("/api/apps")
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => Array.isArray(list) && setApps(list.map((a: AppChoice) => ({ id: a.id, name: a.name }))))
      .catch(() => {});
  }, []);

  const setRole = (i: number, r: RoleConfig) => onConfig({ ...config, workers: config.workers.map((w, j) => (j === i ? r : w)) });
  // Workers that use the lead's model follow it when the lead's changes.
  const setLeadModel = (model: string) =>
    onConfig({ ...config, lead: { ...config.lead, model }, workers: config.workers.map((w) => (w.model === config.lead.model ? { ...w, model } : w)) });
  const num = (v: string) => (v === "" ? 0 : Number(v));

  return (
    <div className="space-y-4">
      <label className="block text-xs text-zinc-400">
        Team name
        <input value={name} onChange={(e) => onName(e.target.value)} maxLength={80} className={`${inputClass} mt-1`} />
      </label>
      <label className="block text-xs text-zinc-400">
        Goal
        <textarea value={config.goal} onChange={(e) => onConfig({ ...config, goal: e.target.value })} rows={4} maxLength={4000} className={`${inputClass} mt-1 resize-y`} />
      </label>

      <fieldset className="glass-card space-y-3 rounded-[var(--glass-radius-lg)] p-4">
        <legend className="px-1 text-sm font-semibold text-zinc-300">Lead</legend>
        <div className="text-xs text-zinc-400">
          <span id="lead-model">Model</span>
          <div className="mt-1" aria-labelledby="lead-model">
            <ModelSelector currentModel={config.lead.model || defaultModel} onModelChange={setLeadModel} exclude={unusable} size="sm" floating />
          </div>
        </div>
        <label className="block text-xs text-zinc-400">
          Instructions
          <textarea value={config.lead.instructions} onChange={(e) => onConfig({ ...config, lead: { ...config.lead, instructions: e.target.value } })} rows={3} maxLength={8000} className={`${inputClass} mt-1 resize-y`} />
        </label>
      </fieldset>

      {config.workers.map((w, i) => (
        <Role key={i} index={i} role={w} apps={apps} canRemove={config.workers.length > 1} onChange={(r) => setRole(i, r)} onRemove={() => onConfig({ ...config, workers: config.workers.filter((_, j) => j !== i) })} />
      ))}
      {config.workers.some((w) => w.desktop) && <DesktopCheck />}
      {config.workers.length < MAX_WORKERS && (
        <button type="button" onClick={() => onConfig({ ...config, workers: [...config.workers, blankRole(config.lead.model || defaultModel, config.workers.length + 1)] })} className={btn}>
          <Plus size={14} aria-hidden="true" /> Add worker role
        </button>
      )}

      <fieldset className="glass-card grid gap-3 rounded-[var(--glass-radius-lg)] p-4 sm:grid-cols-3">
        <legend className="px-1 text-sm font-semibold text-zinc-300">Limits</legend>
        <label className="block text-xs text-zinc-400">
          Token budget
          <input type="number" min={1000} max={MAX_BUDGET_TOKENS} value={config.budget.maxTokens || ""} onChange={(e) => onConfig({ ...config, budget: { ...config.budget, maxTokens: num(e.target.value) } })} className={`${inputClass} mt-1`} />
        </label>
        <label className="block text-xs text-zinc-400">
          Minutes
          <input type="number" min={1} max={MAX_BUDGET_MINUTES} value={config.budget.maxMinutes || ""} onChange={(e) => onConfig({ ...config, budget: { ...config.budget, maxMinutes: num(e.target.value) } })} className={`${inputClass} mt-1`} />
        </label>
        <label className="block text-xs text-zinc-400">
          Agents at once
          <select value={config.maxParallel} onChange={(e) => onConfig({ ...config, maxParallel: Number(e.target.value) })} className={`${inputClass} mt-1`}>
            {Array.from({ length: MAX_PARALLEL }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      {error && (
        <p role="alert" className="rounded-[var(--glass-radius-md)] border border-red-900/60 bg-red-950/40 p-3 text-sm text-red-200" data-testid="team-error">
          {error}
        </p>
      )}
    </div>
  );
}
