"use client";

import { useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { forgetProfile, saveSettings as apiSaveSettings } from "@/app/hooks/useSettingsApi";
import { useSettings } from "@/app/settings/_sections/SettingsContext";
import { MAX_NAME, ONBOARDED_KEY } from "@/lib/firstRun";

export default function PersonalizationSection() {
  const { data: session, status: sessionStatus } = useSession();
  const { settingsLoading, settingsLoadFailed, profileName: name, setProfileName: setName } = useSettings();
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
          <label htmlFor="profile-email" className="mb-1 block text-sm font-medium">Email</label>
          <input id="profile-email" type="email" value={sessionStatus === "loading" ? "Loading…" : session?.user?.email ?? "Not available"} readOnly autoComplete="email" className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm opacity-70" />
        </div>
      </fieldset>
      <p className="mt-3 text-xs text-zinc-500" role="status">{note}</p>
    </section>
  );
}
