"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useResource } from "./useResource";
import type { AppRecord } from "@/lib/apps/types";

const SHARE_MS = 2000;
let shared: { at: number; p: Promise<AppRecord[]> } | null = null;

/** One request serves every caller within 2 s (sidebar, palette and each AppLink mount together); a failure is not shared. */
export function fetchApps(): Promise<AppRecord[]> {
  if (shared && Date.now() - shared.at < SHARE_MS) return shared.p;
  const p = (async () => {
    const res = await fetch("/api/apps");
    if (!res.ok) throw new Error(`Failed to load apps (${res.status})`);
    const data = await res.json();
    return Array.isArray(data) ? data : data.apps ?? [];
  })();
  shared = { at: Date.now(), p };
  p.catch(() => {
    if (shared?.p === p) shared = null;
  });
  return p;
}

/** Apps for the signed-in user; `apps` holds the approved ones. Refetches when the window regains focus. */
export function useApps() {
  // One guard for every caller: /api/apps answers 401 to a signed-out visitor, so wait for a session.
  const status = useSession().status;
  const enabled = status === "authenticated";
  const r = useResource<AppRecord[]>(fetchApps, [], { enabled });
  const { refetch } = r;
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch, enabled]);
  // `pending`: no list yet (session still resolving, or first fetch not back). A focus refetch keeps the old list, so it is not pending.
  const pending = status === "loading" || (enabled && !r.data && !r.error);
  return { ...r, pending, apps: (r.data ?? []).filter((a) => a.approved !== false) };
}
