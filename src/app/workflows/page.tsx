"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Briefcase, FileText, FolderSearch, GitFork, Megaphone, Newspaper, Play, Repeat, Workflow } from "lucide-react";
import AppShell, { SidebarToggleButton } from "@/app/components/AppShell";
import { getRelativeTime } from "@/app/components/MessageActions";
import FeatureCard, { type Accent } from "@/app/components/FeatureCard";
import { useToast } from "@/app/components/Toast";
import { TEMPLATE_OPTIONS, type TemplateKind } from "@/lib/workflows/templates";
import { runStatus, StatusBadge } from "./components/RunStatus";
import type { RunState } from "@/lib/workflows/graph";

interface Row {
  id: string;
  name: string;
  cardCount: number;
  updatedAt: string;
  lastRun: { id: string; state: RunState; startedAt: string } | null;
}

const CARD: Record<TemplateKind, { icon: ReactNode; accent: Accent }> = {
  blank: { icon: <FileText size={20} />, accent: "cyan" },
  news: { icon: <Newspaper size={20} />, accent: "blue" },
  jobs: { icon: <Briefcase size={20} />, accent: "emerald" },
  gtm: { icon: <Megaphone size={20} />, accent: "rose" },
  "gtm-followups": { icon: <Repeat size={20} />, accent: "amber" },
  "explain-repo": { icon: <GitFork size={20} />, accent: "violet" },
  "explain-folder": { icon: <FolderSearch size={20} />, accent: "cyan" },
};

export default function WorkflowsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);
  // Whether command-line models and folders can be used here; the local templates are disabled when not.
  const [hostTools, setHostTools] = useState(false);
  const [hostWhy, setHostWhy] = useState("");
  useEffect(() => {
    fetch("/api/settings/keys")
      .then((res) => (res.ok ? res.json() : null))
      .then((k) => {
        if (!k) return;
        setHostTools(k.hostTools === true);
        setHostWhy(typeof k.hostToolsReason === "string" ? k.hostToolsReason : "");
      })
      .catch(() => {});
  }, []);

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let stop = false;
    fetch("/api/workflows")
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => !stop && setRows(list))
      .catch(() => !stop && setRows([]));
    return () => {
      stop = true;
    };
  }, [tick]);

  // A run in progress changes its row, so keep the list fresh while one runs.
  const anyRunning = rows?.some((r) => r.lastRun?.state === "running");
  useEffect(() => {
    if (!anyRunning) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [anyRunning, load]);

  async function create(template: TemplateKind) {
    const res = await fetch("/api/workflows", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ template }) });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      return toast(res.status === 403 && body.error ? body.error : "Couldn't create the workflow. Try again.", "error");
    }
    router.push(`/workflows/${(await res.json()).id}`);
  }

  async function run(row: Row) {
    const res = await fetch(`/api/workflows/${row.id}/runs`, { method: "POST" });
    if (res.status === 202) {
      toast("Run started", "success");
      load();
      return;
    }
    const body = await res.json().catch(() => ({}));
    toast(`Couldn't start the run. ${body.error ?? "Try again."}`, "error", { label: "Open", href: `/workflows/${row.id}` });
  }

  return (
    <AppShell>
      <main className="min-h-full p-4 text-[var(--foreground)] sm:p-8">
        <div className="mx-auto max-w-4xl">
          <div className="mb-2 flex items-center gap-3">
            <SidebarToggleButton />
            <Workflow size={28} className="shrink-0 text-blue-400" aria-hidden="true" />
            <h1 className="text-xl font-bold sm:text-2xl md:text-3xl">Workflows</h1>
          </div>
          <p className="mb-6 text-sm text-zinc-400">Flows of connected cards that run on the server, even with this page closed.</p>

          <section aria-labelledby="start-heading" className="mb-8">
            <h2 id="start-heading" className="mb-3 text-sm font-semibold text-zinc-300">Start from a template</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {TEMPLATE_OPTIONS.map((t) => {
                const off = !!t.local && !hostTools;
                return (
                  <li key={t.kind}>
                    <FeatureCard
                      title={t.label}
                      description={off ? `Not available here. ${hostWhy}`.trim() : t.description}
                      icon={CARD[t.kind].icon}
                      accent={CARD[t.kind].accent}
                      badge={t.local ? "Local" : undefined}
                      disabled={off}
                      onClick={() => void create(t.kind)}
                    />
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-zinc-500">
              Saving to Google Sheets? <Link href="/settings/connectors" className="focus-ring rounded-sm underline">Connect Google Sheets in Settings → Connectors</Link>.
            </p>
          </section>

          <h2 className="mb-3 text-sm font-semibold text-zinc-300">Your workflows</h2>
          {rows === null ? (
            <p className="text-sm text-zinc-400">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-zinc-400">Nothing here yet. Pick a template above, and it opens ready to run.</p>
          ) : (
            <ul className="space-y-3">
              {rows.map((r) => (
                <li key={r.id} className="glass-card flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--glass-radius-lg)] p-4">
                  <div className="min-w-0 flex-1 basis-48">
                    <Link href={`/workflows/${r.id}`} className="focus-ring block truncate rounded-sm text-sm font-medium text-zinc-200 hover:underline">
                      {r.name}
                    </Link>
                    <p className="mt-0.5 text-xs text-zinc-400">
                      {r.cardCount} {r.cardCount === 1 ? "card" : "cards"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-zinc-400">
                    {r.lastRun ? (
                      <>
                        <StatusBadge status={runStatus(r.lastRun.state)} />
                        <span>{getRelativeTime(r.lastRun.startedAt)}</span>
                      </>
                    ) : (
                      <span>Not run</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {r.lastRun?.state === "waiting" && (
                      <Link href={`/workflows/${r.id}`} className="focus-ring glass-button inline-flex h-8 items-center rounded-[var(--glass-radius-md)] px-3 text-sm">
                        Open
                      </Link>
                    )}
                    <button type="button" onClick={() => void run(r)} aria-label={`Run ${r.name}`} className="focus-ring glass-button inline-flex h-8 items-center gap-1.5 rounded-[var(--glass-radius-md)] px-3 text-sm font-medium">
                      <Play size={14} aria-hidden="true" /> Run
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
    </AppShell>
  );
}
