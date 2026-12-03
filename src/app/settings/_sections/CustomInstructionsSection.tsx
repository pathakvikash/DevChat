"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { fetchSettings, saveSettings } from "@/app/hooks/useSettingsApi";

export default function CustomInstructionsSection() {
  const [instructions, setInstructions] = useState("");
  const [saved, setSaved] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchSettings().then((s) => setInstructions(s.customInstructions || "")).catch(() => {});
  }, []);

  async function save() {
    setSaving(true);
    try {
      await saveSettings({ customInstructions: instructions });
      setSaved(true);
    } catch {
      // stays unsaved: the Save button remains
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-1 text-xl font-bold">Instructions for Orrery</h2>
      <p className="mb-3 text-sm text-zinc-500">Always included as part of the system prompt, on top of any per-conversation instructions.</p>
      <textarea
        aria-label="Instructions for Orrery"
        value={instructions}
        onChange={(e) => { setInstructions(e.target.value); setSaved(false); }}
        onBlur={() => { if (!saved) void save(); }}
        placeholder="e.g. Keep answers concise. Prefer TypeScript. Explain tradeoffs before recommending one."
        rows={4}
        className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm resize-y"
      />
      <div className="mt-2 flex h-4 items-center justify-end gap-2">
        {saving ? <span className="text-xs text-zinc-500">Saving...</span>
          : saved ? <span className="flex items-center gap-1 text-xs text-zinc-500"><Check size={12} />Saved</span>
          : <button type="button" onClick={() => void save()} className="text-xs text-blue-400 hover:text-blue-300 transition">Save</button>}
      </div>
    </section>
  );
}
