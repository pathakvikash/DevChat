"use client";

import { useCallback, useEffect, useState } from "react";
import type { Agents } from "@/lib/teams/runner";

export type TeamRunState = "running" | "queued" | "waiting" | "paused" | "interrupted" | "failed" | "succeeded" | "cancelled";

export interface TeamRunView {
  id: string;
  teamId: string;
  state: TeamRunState;
  error: string | null;
  summary: string | null;
  startedAt: string;
  endedAt: string | null;
  inputTokens: number;
  outputTokens: number;
  activeMs: number;
  budget: { maxTokens: number; maxMinutes: number } | null;
  maxParallel: number | null;
  goal: string | null;
  tableId: string;
  leadConversationId: string;
  agents: Agents;
  /** Desktop roles by name, with the id of each one's desktop on the bridge. */
  desktops?: Record<string, string>;
}

export const STATE_WORD: Record<string, string> = { running: "Running", queued: "Running", waiting: "Needs your OK", paused: "Paused", interrupted: "Interrupted", failed: "Failed", succeeded: "Done", cancelled: "Cancelled" };

/** States where the loop is, or is about to be, doing something. A paused, interrupted or ended run waits for a click. */
export const LIVE_STATES: TeamRunState[] = ["running", "queued", "waiting"];

/**
 * One run's state, polled every 1.5 s while it runs (5 s in a hidden tab) and every 3 s while it waits for an answer.
 * Polling stops when the run is paused or over; `restart` starts it again (after Resume or an answer). Modelled on useWorkflowRun.
 */
export function useTeamRun(runId: string) {
  const [state, setState] = useState<{ id: string; run: TeamRunView | null } | null>(null);
  const [poke, setPoke] = useState(0);
  const restart = useCallback(() => setPoke((n) => n + 1), []);

  useEffect(() => {
    let stop = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function tick() {
      try {
        const res = await fetch(`/api/team-runs/${runId}`);
        if (stop) return;
        if (res.ok) {
          const next = (await res.json()) as TeamRunView;
          setState({ id: runId, run: next });
          if (!LIVE_STATES.includes(next.state)) return;
          if (next.state === "waiting") {
            timer = setTimeout(tick, 3000);
            return;
          }
        } else if (res.status === 404) {
          setState({ id: runId, run: null });
          return;
        }
      } catch {
        // a network blip: try again on the next tick
      }
      if (!stop) timer = setTimeout(tick, document.visibilityState === "hidden" ? 5000 : 1500);
    }
    void tick();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [runId, poke]);

  const loaded = state?.id === runId;
  return { run: loaded ? state!.run : null, loaded, restart };
}
