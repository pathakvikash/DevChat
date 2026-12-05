"use client";

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { useSession } from "next-auth/react";

// One shared copy, so the launcher and the sidebar's Apps section stay in step. undefined = not loaded yet.
let saved: string[] | null | undefined;
let loading = false;
const listeners = new Set<() => void>();
const set = (v: string[] | null | undefined) => {
  saved = v;
  listeners.forEach((l) => l());
};

async function load() {
  if (saved !== undefined || loading) return;
  loading = true;
  try {
    const res = await fetch("/api/apps/pins");
    if (res.ok) set(((await res.json()) as { pins: string[] | null }).pins);
  } catch {
    /* stays unloaded; the next mount retries */
  } finally {
    loading = false;
  }
}

/** The user's saved pins (null = never chosen, undefined = loading) and a saver that updates at once and rolls back when the server refuses. */
export function usePinnedApps() {
  const enabled = useSession().status === "authenticated";
  const value = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => saved,
    () => undefined,
  );
  useEffect(() => {
    if (enabled) void load();
  }, [enabled]);
  const save = useCallback(async (next: string[]) => {
    const prev = saved;
    set(next);
    try {
      const res = await fetch("/api/apps/pins", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pins: next }) });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      set(prev);
    }
  }, []);
  return { saved: value, save };
}
