"use client";

import { useSettings } from "@/app/settings/_sections/SettingsContext";

export default function AutoCompressSection() {
  const { autoCompressThreshold, setAutoCompressThreshold, settingsLoading, settingsLoadFailed } = useSettings();
  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-4 text-xl font-bold">Auto-Compress</h2>
      <label htmlFor="auto-compress" className="mb-1 block text-sm font-medium text-zinc-300">Compress at {autoCompressThreshold}% context usage</label>
      <input id="auto-compress" type="range" min={50} max={99} value={autoCompressThreshold} onChange={(event) => setAutoCompressThreshold(Number(event.target.value))} disabled={settingsLoading || settingsLoadFailed} className="w-full accent-blue-500 disabled:opacity-50" />
      <div className="mt-1 flex justify-between text-xs text-zinc-500"><span>50% (sooner)</span><span>99% (later)</span></div>
      <p className="mt-2 text-xs text-zinc-500">When the conversation reaches this percentage of the current context window, older messages are summarized to free up space.</p>
    </section>
  );
}
