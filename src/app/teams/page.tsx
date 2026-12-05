"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileSearch, Play, Table2, Users } from "lucide-react";
import AppShell, { SidebarToggleButton } from "@/app/components/AppShell";
import FeatureCard, { type Accent } from "@/app/components/FeatureCard";
import { getRelativeTime } from "@/app/components/MessageActions";
import { useToast } from "@/app/components/Toast";
import { fetchModels } from "@/app/hooks/useModelsApi";
import { DEFAULT_BUDGET_MINUTES, DEFAULT_BUDGET_TOKENS, DEFAULT_PARALLEL, teamModelProblem, type TeamConfig } from "@/lib/teams/config";
import { templateConfig, type TeamTemplate } from "@/lib/teams/templates";
import TeamEditor, { blankRole } from "./TeamEditor";

interface RunRow {
  id: string;
  state: string;
  startedAt: string;
}
interface TeamRow {
  id: string;
  name: string;
  config: TeamConfig | null;
  runs: RunRow[];
}

const STATE_WORD: Record<string, string> = { running: "Running", queued: "Running", waiting: "Needs your OK", paused: "Paused", interrupted: "Interrupted", failed: "Failed", succeeded: "Done", cancelled: "Cancelled" };
const CARD: Record<string, { icon: ReactNode; accent: Accent }> = {
  "research-brief": { icon: <FileSearch size={20} />, accent: "blue" },
  "fill-contacts": { icon: <Table2 size={20} />, accent: "emerald" },
};
const btn = "focus-ring glass-button inline-flex h-8 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-3 text-sm font-medium disabled:opacity-50";

const emptyConfig = (model: string): TeamConfig => ({
  goal: "",
  lead: { model, instructions: "" },
  workers: [blankRole(model, 1)],
  budget: { maxTokens: DEFAULT_BUDGET_TOKENS, maxMinutes: DEFAULT_BUDGET_MINUTES },
  maxParallel: DEFAULT_PARALLEL,
});

export default function TeamsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [teams, setTeams] = useState<TeamRow[] | null>(null);
  const [templates, setTemplates] = useState<TeamTemplate[]>([]);
  const [defaultModel, setDefaultModel] = useState("");
  // The open editor: a new team (editing = null) or an existing one.
  const [editing, setEditing] = useState<{ id: string | null; name: string; config: TeamConfig } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let stop = false;
    fetch("/api/teams")
      .then((res) => (res.ok ? res.json() : { teams: [], templates: [] }))
      .then((d) => {
        if (stop) return;
        setTeams(d.teams);
        setTemplates(d.templates);
      })
      .catch(() => !stop && setTeams([]));
    return () => {
      stop = true;
    };
  }, [tick]);

  // The first server model that can use tools; the editor and the templates start from it.
  useEffect(() => {
    fetchModels()
      .then((list) => setDefaultModel(list.find((m) => m.supportsTools !== false && teamModelProblem(m.id) === null)?.id ?? ""))
      .catch(() => {});
  }, []);

  // A run in progress changes its row.
  const anyLive = teams?.some((t) => t.runs.some((r) => ["running", "queued", "waiting"].includes(r.state)));
  useEffect(() => {
    if (!anyLive) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [anyLive, load]);

  function fromTemplate(t: TeamTemplate) {
    const config = templateConfig(t.id, defaultModel) ?? emptyConfig(defaultModel);
    setError("");
    setEditing({ id: null, name: t.name, config });
  }

  async function save(): Promise<string | null> {
    if (!editing) return null;
    setBusy(true);
    setError("");
    const res = await fetch(editing.id ? `/api/teams/${editing.id}` : "/api/teams", {
      method: editing.id ? "PUT" : "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: editing.name, config: editing.config }),
    }).catch(() => null);
    setBusy(false);
    const body = await res?.json().catch(() => ({}));
    if (!res?.ok) {
      setError(body?.error ?? "Couldn't save the team. Try again.");
      return null;
    }
    return editing.id ?? body.id;
  }

  async function start(teamId: string): Promise<boolean> {
    const res = await fetch(`/api/teams/${teamId}/start`, { method: "POST" });
    const body = await res.json().catch(() => ({}));
    if (res.status === 202) {
      router.push(`/teams/runs/${body.runId}`);
      return true;
    }
    const message = body.error ?? "Couldn't start the run.";
    if (editing) setError(message);
    else toast(message, "error", body.runId ? { label: "Open", href: `/teams/runs/${body.runId}` } : undefined);
    return false;
  }

  async function saveOnly() {
    if (await save()) {
      setEditing(null);
      toast("Team saved", "success");
      load();
    }
  }
  async function saveAndRun() {
    const id = await save();
    if (id) {
      setBusy(true);
      if (!(await start(id))) load();
      setBusy(false);
    }
  }
  async function remove(t: TeamRow) {
    const res = await fetch(`/api/teams/${t.id}`, { method: "DELETE" });
    if (res.ok) return load();
    toast((await res.json().catch(() => ({}))).error ?? "Couldn't delete the team.", "error");
  }

  return (
    <AppShell>
      <main className="min-h-full p-4 text-[var(--foreground)] sm:p-8">
        <div className="mx-auto max-w-4xl">
          <div className="mb-2 flex items-center gap-3">
            <SidebarToggleButton />
            <Users size={28} className="shrink-0 text-violet-400" aria-hidden="true" />
            <h1 className="text-xl font-bold sm:text-2xl md:text-3xl">Teams</h1>
          </div>
          <p className="mb-6 text-sm text-zinc-400">A lead plans the work and worker roles do it, on a shared board, on the server. Anything that needs your OK waits for you.</p>

          {editing ? (
            <section aria-labelledby="editor-h" className="mb-8">
              <h2 id="editor-h" className="mb-3 text-sm font-semibold text-zinc-300">{editing.id ? "Edit team" : "New team"}</h2>
              <TeamEditor
                name={editing.name}
                config={editing.config}
                defaultModel={defaultModel}
                error={error}
                onName={(name) => setEditing({ ...editing, name })}
                onConfig={(config) => setEditing({ ...editing, config })}
              />
              <div className="mt-4 flex flex-wrap gap-2">
                <button type="button" onClick={() => void saveAndRun()} disabled={busy} className={btn}>
                  <Play size={14} aria-hidden="true" /> Save and run
                </button>
                <button type="button" onClick={() => void saveOnly()} disabled={busy} className={btn}>
                  Save
                </button>
                <button type="button" onClick={() => setEditing(null)} className={btn}>
                  Cancel
                </button>
              </div>
            </section>
          ) : (
            <section aria-labelledby="start-heading" className="mb-8">
              <h2 id="start-heading" className="mb-3 text-sm font-semibold text-zinc-300">Start from a template</h2>
              <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {templates.map((t) => (
                  <li key={t.id}>
                    <FeatureCard title={t.name} description={t.description} icon={CARD[t.id]?.icon ?? <Users size={20} />} accent={CARD[t.id]?.accent ?? "violet"} onClick={() => fromTemplate(t)} />
                  </li>
                ))}
                <li>
                  <FeatureCard
                    title="Blank team"
                    description="Write the goal and set up the roles yourself."
                    icon={<Users size={20} />}
                    accent="cyan"
                    onClick={() => {
                      setError("");
                      setEditing({ id: null, name: "My team", config: emptyConfig(defaultModel) });
                    }}
                  />
                </li>
              </ul>
            </section>
          )}

          <h2 className="mb-3 text-sm font-semibold text-zinc-300">Your teams</h2>
          {teams === null ? (
            <p className="text-sm text-zinc-400">Loading…</p>
          ) : teams.length === 0 ? (
            <p className="text-sm text-zinc-400">Nothing here yet. Pick a template above.</p>
          ) : (
            <ul className="space-y-3">
              {teams.map((t) => (
                <li key={t.id} className="glass-card rounded-[var(--glass-radius-lg)] p-4" data-testid="team-row">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="truncate text-sm font-medium text-zinc-200">{t.name}</p>
                      <p className="mt-0.5 text-xs text-zinc-400">{t.config ? `${t.config.workers.length} worker ${t.config.workers.length === 1 ? "role" : "roles"}` : "Settings damaged: open and save again"}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button type="button" disabled={!t.config} onClick={() => void start(t.id)} aria-label={`Run ${t.name}`} className={btn}>
                        <Play size={14} aria-hidden="true" /> Run
                      </button>
                      <button type="button" disabled={!t.config} onClick={() => t.config && (setError(""), setEditing({ id: t.id, name: t.name, config: t.config }))} aria-label={`Edit ${t.name}`} className={btn}>
                        Edit
                      </button>
                      <button type="button" onClick={() => void remove(t)} aria-label={`Delete ${t.name}`} className={btn}>
                        Delete
                      </button>
                    </div>
                  </div>
                  {t.runs.length > 0 && (
                    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-[var(--glass-border)] pt-3" aria-label={`Recent runs of ${t.name}`}>
                      {t.runs.map((r) => (
                        <li key={r.id}>
                          <Link href={`/teams/runs/${r.id}`} className="focus-ring rounded-sm text-xs text-zinc-400 underline">
                            {STATE_WORD[r.state] ?? r.state}, {getRelativeTime(r.startedAt)}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
    </AppShell>
  );
}
