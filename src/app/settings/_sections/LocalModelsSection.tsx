"use client";

import { useState } from "react";
import { Cpu } from "lucide-react";
import OllamaModelManagerDialog from "@/app/components/OllamaModelManagerDialog";

export default function LocalModelsSection() {
  const [open, setOpen] = useState(false);
  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-1 text-xl font-bold">Local models</h2>
      <p className="mb-3 text-sm text-zinc-500">Pull, list and delete models stored by Ollama.</p>
      <button type="button" onClick={() => setOpen(true)} className="focus-ring inline-flex items-center gap-2 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm glass-button text-zinc-300"><Cpu size={15} />Manage Models</button>
      <OllamaModelManagerDialog isOpen={open} onClose={() => setOpen(false)} />
    </section>
  );
}
