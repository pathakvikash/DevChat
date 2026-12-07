"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Play } from "lucide-react";
import ModelSelector from "@/app/components/conversation/ModelSelector";
import { fetchModels } from "@/app/hooks/useModelsApi";
import { MAX_SITES, teamModelProblem } from "@/lib/teams/config";
import { sitesProblem } from "@/lib/teams/desktopSetup";
import { templateConfig } from "@/lib/teams/templates";
import { parseSites } from "@/app/teams/TeamEditor";

const inputClass = "focus-ring glass-input w-full rounded-[var(--glass-radius-md)] px-3 py-2 text-sm disabled:opacity-60";
const TEAM_NAME = "Computer use";
const json = { "Content-Type": "application/json" };
const unusable = (m: { id: string }) => teamModelProblem(m.id) !== null;

/** The goal box. Start saves (or updates) one "Computer use" team from the template and starts a run of it. */
export default function NewTask({ setupDone, onStarted }: { setupDone: boolean; onStarted: () => void }) {
  const router = useRouter();
  const [goal, setGoal] = useState("");
  const [sitesText, setSitesText] = useState("");
  const [picked, setPicked] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; runId?: string } | null>(null);
  const model = picked || defaultModel;

  useEffect(() => {
    fetchModels()
      .then((list) => setDefaultModel(list.find((m) => m.supportsTools !== false && !unusable(m))?.id ?? ""))
      .catch(() => {});
  }, []);

  const sites = parseSites(sitesText);
  const reason = !setupDone ? "Finish the setup above first." : !goal.trim() ? "Describe the task first." : teamModelProblem(model) ?? sitesProblem(sites);

  async function start() {
    const config = templateConfig("computer-use", model);
    if (!config) return;
    config.goal = goal.trim();
    config.workers[0].sites = sites;
    setBusy(true);
    setError(null);
    const fail = (text: string, runId?: string) => {
      setError({ text, runId });
      setBusy(false);
      return null;
    };
    const { teams } = await fetch("/api/teams").then((r) => (r.ok ? r.json() : { teams: [] })).catch(() => ({ teams: [] }));
    const existing = (teams as { id: string; name: string }[]).find((t) => t.name === TEAM_NAME);
    const saved = await fetch(existing ? `/api/teams/${existing.id}` : "/api/teams", { method: existing ? "PUT" : "POST", headers: json, body: JSON.stringify({ name: TEAM_NAME, config }) }).catch(() => null);
    const body = await saved?.json().catch(() => ({}));
    if (!saved?.ok) return fail(body?.error ?? "Couldn't save the task. Try again.");
    const started = await fetch(`/api/teams/${existing?.id ?? body.id}/start`, { method: "POST" }).catch(() => null);
    const run = await started?.json().catch(() => ({}));
    if (started?.status !== 202) {
      onStarted();
      return fail(run?.error ?? "Couldn't start the run.", run?.runId);
    }
    router.push(`/teams/runs/${run.runId}?tab=desktop`);
  }

  return (
    <section aria-labelledby="task-h" className="mb-8">
      <h2 id="task-h" className="mb-3 text-sm font-semibold text-zinc-300">New task</h2>
      <div className="glass-card space-y-3 rounded-[var(--glass-radius-lg)] p-4">
        <label className="block text-xs text-zinc-400">
          What should the agent do?
          <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={4} maxLength={4000} placeholder="Find the opening hours of the three nearest pharmacies on maps.example.com" className={`${inputClass} mt-1 resize-y`} />
        </label>
        <label className="block text-xs text-zinc-400">
          Allowed sites (optional, up to {MAX_SITES}, like https://example.com)
          <input value={sitesText} onChange={(e) => setSitesText(e.target.value)} placeholder="https://example.com, https://docs.example.com" spellCheck={false} className={`${inputClass} mt-1`} />
          <span className="mt-1 block text-[11px] text-zinc-500">These open without asking. Any other site, risky clicks and every send ask you first.</span>
        </label>
        <div className="flex flex-wrap items-end gap-3">
          <div className="text-xs text-zinc-400">
            <span id="task-model">Model</span>
            <div className="mt-1" aria-labelledby="task-model">
              <ModelSelector currentModel={model} onModelChange={setPicked} exclude={unusable} size="sm" floating />
            </div>
          </div>
          <button type="button" onClick={() => void start()} disabled={busy || !!reason} className="focus-ring glass-button glass-button-primary inline-flex h-9 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-4 text-sm font-medium text-white disabled:opacity-50">
            <Play size={14} aria-hidden="true" /> Start
          </button>
          {reason && (
            <p className="text-xs text-zinc-400" data-testid="start-reason">
              {reason}
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-red-400">
            {error.text}{" "}
            {error.runId && (
              <Link href={`/teams/runs/${error.runId}?tab=desktop`} className="focus-ring rounded-sm underline">
                Open it
              </Link>
            )}
          </p>
        )}
      </div>
    </section>
  );
}
