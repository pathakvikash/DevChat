"use client";

import { useRef, useState } from "react";
import { saveSettings as apiSaveSettings } from "@/app/hooks/useSettingsApi";
import { useSettings } from "@/app/settings/_sections/SettingsContext";
import { MODE_CHOICES, USE_CASES, type DefaultMode } from "@/lib/firstRun";

export default function PreferencesSection() {
  const { settingsLoading, settingsLoadFailed, useCases, setUseCases, defaultMode: mode, setDefaultMode: setMode } = useSettings();
  const [note, setNote] = useState("");
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  function save(payload: Record<string, string>) {
    queue.current = queue.current.then(async () => {
      try {
        const updated = await apiSaveSettings(payload);
        setNote(!updated || Object.keys(payload).every((key) => updated.includes(key)) ? "Saved." : "Could not save.");
      } catch {
        setNote("Could not save.");
      }
    });
  }

  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-1 text-xl font-bold">Personal preferences</h2>
      <p className="mb-4 text-sm text-zinc-500">Choose what you use Orrery for and how new chats begin.</p>
      {settingsLoadFailed && <p role="alert" className="mb-3 text-sm text-red-400">Couldn&apos;t load your saved settings. Reload the page before changing them.</p>}
      <fieldset disabled={settingsLoading || settingsLoadFailed} className="space-y-4">
        <div>
          <span className="mb-1 block text-sm font-medium">What you use Orrery for</span>
          <div className="flex flex-wrap gap-2">
            {USE_CASES.map((useCase) => {
              const active = useCases.includes(useCase.id);
              return <button key={useCase.id} type="button" aria-pressed={active} onClick={() => {
                const next = active ? useCases.filter((item) => item !== useCase.id) : [...useCases, useCase.id];
                setUseCases(next);
                save({ useCases: JSON.stringify(next) });
              }} className={`rounded-full px-3.5 py-1.5 text-sm ${active ? "glass-button-primary text-white" : "glass-button text-zinc-300"}`}>{useCase.label}</button>;
            })}
          </div>
        </div>
        <div>
          <label htmlFor="default-mode" className="mb-1 block text-sm font-medium">New chats start as</label>
          <select id="default-mode" value={mode} onChange={(event) => {
            setMode(event.target.value as DefaultMode);
            save({ defaultMode: event.target.value });
          }} className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm">
            {MODE_CHOICES.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
          </select>
          <p className="mt-1 text-xs text-zinc-500">{MODE_CHOICES.find((choice) => choice.id === mode)?.hint}</p>
        </div>
      </fieldset>
      <p className="mt-3 text-xs text-zinc-500" role="status">{note}</p>
    </section>
  );
}
