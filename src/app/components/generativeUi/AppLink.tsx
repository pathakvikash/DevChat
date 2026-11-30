"use client";
import { ExternalLink } from "lucide-react";
import { useApps } from "@/app/hooks/useApps";
import { validateAppLink } from "@/lib/generativeUi/appData";

interface Props {
  appId: string;
  /** Deep-link name declared by the app's manifest; never a URL. */
  link: string;
  params?: Record<string, string> | null;
  label?: string | null;
}

const cls = "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--glass-radius-md)] text-sm font-medium focus-visible:outline-2 focus-visible:outline-blue-500";

/** Opens an app page through Orrery's /go handoff. Checked against the app's declared deep links (GET /api/apps). */
export default function AppLink({ appId, link, params, label }: Props) {
  // ponytail: every AppLink fetches the app list itself; share it through a context if a page shows many.
  const { apps, loading } = useApps();
  const v = loading ? ({ ok: false, reason: "Loading…" } as const) : validateAppLink(apps, { appId, link, params, label });
  if (v.ok)
    return (
      <a href={v.href} target="_blank" rel="noopener noreferrer" className={`${cls} glass-button-primary text-white`}>
        {v.label} <ExternalLink size={14} aria-hidden />
      </a>
    );
  return (
    <span className="inline-flex items-center gap-2">
      <button type="button" disabled className={`${cls} glass-button text-zinc-500 cursor-not-allowed`}>
        {(label ?? "").slice(0, 60) || "Open app"}
      </button>
      <span className="text-xs text-zinc-500">{v.reason}</span>
    </span>
  );
}
