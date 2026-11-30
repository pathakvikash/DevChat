"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { useResource } from "./useResource";
import type { AppRecord } from "@/lib/apps/types";

export async function fetchApps(): Promise<AppRecord[]> {
  const res = await fetch("/api/apps");
  if (!res.ok) throw new Error(`Failed to load apps (${res.status})`);
  const data = await res.json();
  return Array.isArray(data) ? data : data.apps ?? [];
}

/** Apps for the signed-in user; `apps` holds the approved ones. Refetches when the window regains focus. */
export function useApps() {
  // One guard for every caller: /api/apps answers 401 to a signed-out visitor, so wait for a session.
  const enabled = useSession().status === "authenticated";
  const r = useResource<AppRecord[]>(fetchApps, [], { enabled });
  const { refetch } = r;
  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch, enabled]);
  return { ...r, apps: (r.data ?? []).filter((a) => a.approved !== false) };
}
