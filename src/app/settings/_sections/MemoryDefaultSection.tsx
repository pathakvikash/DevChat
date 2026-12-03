"use client";

import { useEffect, useState } from "react";

const MEMORY_KEY = "vas:settings:memory_enabled";

export default function MemoryDefaultSection() {
  const [enabled, setEnabled] = useState(true);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(MEMORY_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is client-only, so it is read after mount
      if (saved !== null) setEnabled(saved === "true");
    } catch {}
  }, []);
  function toggle() {
    const next = !enabled;
    setEnabled(next);
    try { localStorage.setItem(MEMORY_KEY, String(next)); } catch {}
  }
  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-1 text-xl font-bold">Memory</h2>
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm text-zinc-200">{enabled ? "Memory enabled" : "Memory disabled"}</p>
          <p className="mt-1 text-xs text-zinc-500">Default memory state for new conversations</p>
        </div>
        <button type="button" role="switch" aria-checked={enabled} aria-label="Default memory state" onClick={toggle} className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${enabled ? "bg-blue-600" : "bg-zinc-700"}`}>
          <span className={`inline-block size-5 rounded-full bg-white transition-transform ${enabled ? "translate-x-[22px]" : "translate-x-[2px]"}`} />
        </button>
      </div>
    </section>
  );
}
