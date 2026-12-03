"use client";

import { useSettings } from "@/app/settings/_sections/SettingsContext";

export default function DefaultModelSection() {
  const { defaultModel, setDefaultModel, modelGroups, settingsLoading, settingsLoadFailed } = useSettings();
  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-4 text-xl font-bold">Default Model</h2>
      <p className="mb-3 text-sm text-zinc-500">Default model used when creating a new conversation. Stored server-side.</p>
      <select value={defaultModel} onChange={(event) => setDefaultModel(event.target.value)} disabled={settingsLoading || settingsLoadFailed} aria-label="Default model" className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm disabled:opacity-50">
        <option value="">None (use per-conversation default)</option>
        {modelGroups.map((group) => <optgroup key={group.provider} label={group.provider}>{group.models.map((model) => <option key={model.id} value={model.id}>{model.name}</option>)}</optgroup>)}
      </select>
      <p className="mt-1 text-xs text-zinc-500">Default model for new conversations.</p>
    </section>
  );
}
