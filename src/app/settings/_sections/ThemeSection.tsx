"use client";

import ThemeToggle from "@/app/components/ThemeToggle";

export default function ThemeSection() {
  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-1 text-xl font-bold">Theme</h2>
      <p className="mb-4 text-sm text-zinc-500">Dark or light, remembered on this device.</p>
      <div className="max-w-xs"><ThemeToggle /></div>
    </section>
  );
}
