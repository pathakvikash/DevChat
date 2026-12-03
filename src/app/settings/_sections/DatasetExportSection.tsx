"use client";

import { useState } from "react";
import { Database } from "lucide-react";
import { downloadBlob } from "@/lib/utils/download";

export default function DatasetExportSection() {
  const [format, setFormat] = useState<"sharegpt" | "jsonl">("sharegpt");
  const [minRating, setMinRating] = useState("1");
  const [model, setModel] = useState("");
  const [limit, setLimit] = useState("1000");
  const [exporting, setExporting] = useState(false);
  async function handleExport() {
    setExporting(true);
    try {
      const params = new URLSearchParams({ format, limit });
      if (minRating) params.set("minRating", minRating);
      if (model) params.set("model", model);
      const response = await fetch(`/api/dataset?${params.toString()}`);
      if (!response.ok) throw new Error("Export failed");
      const extension = format === "sharegpt" ? ".json" : ".jsonl";
      downloadBlob(await response.blob(), `vas-dataset${extension}`);
    } catch (error) {
      console.error("Dataset export error:", error);
      alert("Export failed. Check console for details.");
    } finally { setExporting(false); }
  }
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
    <h2 className="mb-2 text-xl font-bold">Training Dataset Export</h2>
    <p className="mb-4 text-sm text-zinc-400">Export rated conversations for fine-tuning. Only assistant messages with thumbs up/down feedback are included.</p>
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-zinc-300">Format<select value={format} onChange={(e) => setFormat(e.target.value as "sharegpt" | "jsonl")} className="mt-1 w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"><option value="sharegpt">ShareGPT (Axolotl/LLaMA-Factory)</option><option value="jsonl">JSONL (simple)</option></select></label>
        <label className="block text-sm font-medium text-zinc-300">Min Rating<select value={minRating} onChange={(e) => setMinRating(e.target.value)} className="mt-1 w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"><option value="1">Thumbs up only</option><option value="-1">All rated (thumbs up &amp; down)</option></select></label>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-zinc-300">Model filter <span className="text-zinc-500">(optional)</span><input value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. ollama/qwen3.5" className="mt-1 w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm" /></label>
        <label className="block text-sm font-medium text-zinc-300">Max entries<input type="number" min={1} max={10000} value={limit} onChange={(e) => setLimit(e.target.value)} className="mt-1 w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm" /></label>
      </div>
      <button type="button" onClick={() => void handleExport()} disabled={exporting} className="flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2 text-sm disabled:opacity-50"><Database size={16} />{exporting ? "Exporting..." : "Export Dataset"}</button>
      <p className="text-xs text-zinc-500">Only messages with thumbs up/down ratings are included. Use the thumbs buttons on assistant messages to rate them first.</p>
    </div>
  </section>;
}
