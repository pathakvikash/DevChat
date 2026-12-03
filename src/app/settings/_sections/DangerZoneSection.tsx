"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { useSettings } from "@/app/settings/_sections/SettingsContext";

export default function DangerZoneSection() {
  const { refreshAnalytics } = useSettings();
  const [clearError, setClearError] = useState<string | null>(null);
  async function clearAllData() {
    if (!confirm("Delete all data? This cannot be undone.")) return;
    setClearError(null);
    try {
      const response = await fetch("/api/settings/data", { method: "DELETE" });
      if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${response.status})`);
      await refreshAnalytics();
    } catch (error) {
      setClearError(error instanceof Error ? error.message : "Failed to clear data");
    }
  }
  return <section className="glass-card rounded-[var(--glass-radius-xl)] border border-red-900/60 p-6">
    <h2 className="mb-4 text-xl font-bold text-red-400">Danger Zone</h2>
    <button type="button" onClick={() => void clearAllData()} className="flex items-center gap-2 glass-button-danger text-red-600 rounded-[var(--glass-radius-md)] px-4 py-2"><Trash2 size={18} />Clear All Data</button>
    <p className="mt-3 text-sm text-zinc-400">This permanently deletes your conversations, memories, knowledge bases, traces, workflows, tables, personas and MCP servers. Your account and API keys stay.</p>
    {clearError && <p className="mt-2 text-sm text-red-400" role="alert">{clearError}</p>}
  </section>;
}
