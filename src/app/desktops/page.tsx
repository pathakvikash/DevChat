"use client";

import { useCallback, useEffect, useState } from "react";
import { Computer } from "lucide-react";
import AppShell, { SidebarToggleButton } from "@/app/components/AppShell";
import NewTask from "./NewTask";
import Recent, { type RecentRun } from "./Recent";
import SetupCard, { useDesktopSetup } from "./SetupCard";

export default function DesktopsPage() {
  const setup = useDesktopSetup();
  const [runs, setRuns] = useState<RecentRun[] | null>(null);
  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let stop = false;
    fetch("/api/desktop-runs")
      .then((res) => (res.ok ? res.json() : { runs: [] }))
      .then((d) => !stop && setRuns(d.runs))
      .catch(() => !stop && setRuns([]));
    return () => {
      stop = true;
    };
  }, [tick]);

  // A run in progress changes its row.
  const anyLive = runs?.some((r) => ["running", "queued", "waiting"].includes(r.state));
  useEffect(() => {
    if (!anyLive) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [anyLive, load]);

  return (
    <AppShell>
      <main className="min-h-full p-4 text-[var(--foreground)] sm:p-8">
        <div className="mx-auto max-w-4xl">
          <div className="mb-2 flex items-center gap-3">
            <SidebarToggleButton />
            <Computer size={28} className="shrink-0 text-cyan-400" aria-hidden="true" />
            <h1 className="text-xl font-bold sm:text-2xl md:text-3xl">Computer use</h1>
          </div>
          <p className="mb-6 text-sm text-zinc-400">Give an agent its own computer. It browses in a sandboxed desktop on your machine while you watch, and asks before anything risky.</p>
          <SetupCard setup={setup} />
          <NewTask setupDone={setup.done} onStarted={load} />
          <Recent runs={runs} />
        </div>
      </main>
    </AppShell>
  );
}
