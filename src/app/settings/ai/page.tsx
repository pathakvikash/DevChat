"use client";

import { RotateCcw, Save } from "lucide-react";
import { useSettings } from "@/app/settings/_sections/SettingsContext";
import AnswerStyleSection from "@/app/settings/_sections/AnswerStyleSection";
import AutoCompressSection from "@/app/settings/_sections/AutoCompressSection";
import DefaultModelSection from "@/app/settings/_sections/DefaultModelSection";
import LocalModelsSection from "@/app/settings/_sections/LocalModelsSection";
import LocalBridgeSection from "@/app/settings/_sections/LocalBridgeSection";
import ProviderSettingsSection from "@/app/settings/_sections/ProviderSettingsSection";
import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";

export default function AiSettingsPage() {
  const { save, clearSettings, saving, saved, settingsLoading, settingsLoadFailed } = useSettings();
  return <main className="max-w-5xl">
    <SettingsPageHeader
      title="AI settings"
      description="Connect providers and tune how Orrery chooses and responds with models."
      actions={<>
        <button type="button" onClick={() => void save()} disabled={saving || settingsLoading || settingsLoadFailed} className="flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2.5 text-sm disabled:opacity-50"><Save size={16} />{saving ? "Saving..." : "Save Settings"}</button>
        <button type="button" onClick={() => void clearSettings()} disabled={settingsLoading || settingsLoadFailed} className="flex items-center gap-2 glass-button text-zinc-300 rounded-[var(--glass-radius-md)] px-4 py-2.5 text-sm disabled:opacity-50"><RotateCcw size={16} />Clear</button>
      </>}
    />
    {settingsLoadFailed && <p role="alert" className="mb-6 text-sm text-red-400">Couldn&apos;t load your saved settings. Reload the page before changing them.</p>}
    {saved && <div role="status" className="mb-6 px-4 py-3 glass-card rounded-[var(--glass-radius-md)] border border-emerald-900/50 text-emerald-300 text-sm">Settings saved successfully.</div>}
    <div className="space-y-4">
      <ProviderSettingsSection />
      <LocalModelsSection />
      <div className="grid gap-4 sm:grid-cols-2">
        <DefaultModelSection />
        <AnswerStyleSection />
        <AutoCompressSection />
        <LocalBridgeSection />
      </div>
    </div>
  </main>;
}
