"use client";

import { Save } from "lucide-react";
import { useSettings } from "@/app/settings/_sections/SettingsContext";
import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import PersonalizationSection from "@/app/settings/_sections/PersonalizationSection";
import SelectionActionsSection from "@/app/settings/_sections/SelectionActionsSection";

export default function SettingsPage() {
  const { save, saving, saved, settingsLoading, settingsLoadFailed } = useSettings();
  return <main className="max-w-4xl">
    <SettingsPageHeader
      title="General"
      description="Personalize how Orrery responds and manage your browser selection actions."
      actions={<button type="button" onClick={() => void save()} disabled={saving || settingsLoading || settingsLoadFailed} className="flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2.5 text-sm disabled:opacity-50"><Save size={16} />{saving ? "Saving..." : "Save Settings"}</button>}
    />
    {saved && <div role="status" className="mb-6 px-4 py-3 glass-card rounded-[var(--glass-radius-md)] border border-emerald-900/50 text-emerald-300 text-sm">Settings saved successfully.</div>}
    <div className="space-y-6"><PersonalizationSection /><SelectionActionsSection /></div>
  </main>;
}
