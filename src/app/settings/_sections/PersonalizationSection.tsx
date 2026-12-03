"use client";

import { useRef, useState } from "react";
import { forgetProfile, saveSettings as apiSaveSettings } from "@/app/hooks/useSettingsApi";
import { useSettings } from "@/app/settings/_sections/SettingsContext";
import { DEFAULT_ANSWER_STYLE, type AnswerStyle } from "@/lib/answerStyle";
import { MAX_NAME, MODE_CHOICES, ONBOARDED_KEY, USE_CASES, type DefaultMode } from "@/lib/firstRun";

export default function PersonalizationSection() {
  const { settingsLoading, settingsLoadFailed, profileName: name, setProfileName: setName, useCases, setUseCases, defaultMode: mode, setDefaultMode: setMode, answerStyle, setAnswerStyle } = useSettings();
  const [note, setNote] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  const queue = useRef<Promise<unknown>>(Promise.resolve());
  function save(payload: Record<string, string>) {
    queue.current = queue.current.then(async () => {
      try {
        const updated = await apiSaveSettings(payload);
        forgetProfile();
        setNote(!updated || Object.keys(payload).every((key) => updated.includes(key)) ? "Saved." : "Could not save.");
      } catch {
        setNote("Could not save.");
      }
    });
  }

  async function resetSetup() {
    setResetting(true);
    setResetError(null);
    try {
      const res = await fetch("/api/settings/keys", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ onboardedAt: true }),
      });
      if (!res.ok) throw new Error(`Request failed (${res.status})`);
      forgetProfile();
      try { localStorage.removeItem(ONBOARDED_KEY); } catch {}
      window.top?.location.assign("/start");
    } catch {
      setResetError("Could not reset setup. Please try again.");
      setResetting(false);
    }
  }

  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-1 text-xl font-bold">Personalization</h2>
      <p className="mb-4 text-sm text-zinc-500">Shapes the greeting, the starter prompts and how new chats begin.</p>
      {settingsLoadFailed && <p role="alert" className="mb-3 text-sm text-red-400">Couldn&apos;t load your saved settings. Reload the page before changing them.</p>}
      <button type="button" onClick={() => void resetSetup()} disabled={settingsLoading || settingsLoadFailed || resetting} className="focus-ring mb-4 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm glass-button text-zinc-300 disabled:opacity-50">
        {resetting ? "Opening setup…" : "Run setup again"}
      </button>
      {resetError && <p className="mb-3 text-sm text-red-400" role="alert">{resetError}</p>}
      <fieldset disabled={settingsLoading || settingsLoadFailed} className="space-y-4">
        <div>
          <label htmlFor="profile-name" className="mb-1 block text-sm font-medium">Name</label>
          <input id="profile-name" value={name} maxLength={MAX_NAME} onChange={(e) => setName(e.target.value)} onBlur={() => save({ profileName: name })} placeholder="What should we call you?" className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm" />
        </div>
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
          <select id="default-mode" value={mode} onChange={(e) => { setMode(e.target.value as DefaultMode); save({ defaultMode: e.target.value }); }} className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm">
            {MODE_CHOICES.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
          </select>
          <p className="mt-1 text-xs text-zinc-500">{MODE_CHOICES.find((choice) => choice.id === mode)?.hint}</p>
        </div>
        <div>
          <label htmlFor="answer-style" className="mb-1 block text-sm font-medium">Answer style</label>
          <select id="answer-style" value={answerStyle || DEFAULT_ANSWER_STYLE} onChange={(e) => setAnswerStyle(e.target.value as AnswerStyle)} className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm">
            <option value="plain">Plain</option><option value="standard">Standard</option><option value="expert">Expert</option><option value="visual">Visual</option><option value="off">Off</option>
          </select>
          <p className="mt-1 text-xs text-zinc-500">{answerStyle === "visual" ? "Explanations use blocks you can open, not long text." : "Clear answers: plain words, answer first, says when it isn't sure."}</p>
        </div>
      </fieldset>
      <p className="mt-3 text-xs text-zinc-500" role="status">{note}</p>
    </section>
  );
}
