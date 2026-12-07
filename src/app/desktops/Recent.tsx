"use client";

import Link from "next/link";
import { getRelativeTime } from "@/app/components/MessageActions";
import { STATE_WORD } from "@/app/teams/useTeamRun";

export interface RecentRun {
  id: string;
  state: string;
  goal: string;
  startedAt: string;
}

const LIVE = ["running", "queued", "waiting"];

export default function Recent({ runs }: { runs: RecentRun[] | null }) {
  return (
    <section aria-labelledby="recent-h">
      <h2 id="recent-h" className="mb-3 text-sm font-semibold text-zinc-300">Recent</h2>
      {runs === null ? (
        <p className="text-sm text-zinc-400">Loading…</p>
      ) : runs.length === 0 ? (
        <p className="text-sm text-zinc-400">No computer-use tasks yet. Describe one above and press Start.</p>
      ) : (
        <ul className="space-y-3">
          {runs.map((r) => (
            <li key={r.id} className="glass-card flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--glass-radius-lg)] p-4" data-testid="desktop-run">
              <p className="min-w-0 flex-1 basis-48 truncate text-sm text-zinc-200">{r.goal}</p>
              <span className="rounded-full border border-[var(--glass-border)] px-2 py-0.5 text-[11px] text-zinc-300">{STATE_WORD[r.state] ?? r.state}</span>
              <span className="text-xs text-zinc-400">{getRelativeTime(r.startedAt)}</span>
              {LIVE.includes(r.state) ? (
                <Link href={`/teams/runs/${r.id}?tab=desktop`} className="focus-ring glass-button inline-flex h-8 items-center rounded-[var(--glass-radius-md)] px-3 text-sm font-medium">
                  Watch
                </Link>
              ) : (
                <Link href={`/teams/runs/${r.id}`} className="focus-ring rounded-sm text-xs text-zinc-400 underline">
                  Open
                </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
