"use client";

import { useState } from "react";
import { Loader2, Plus, RotateCcw, Save, Trash2 } from "lucide-react";
import { useToast } from "@/app/components/Toast";
import { useSettings } from "@/app/settings/_sections/SettingsContext";
import { DEFAULT_BROWSER_ACTIONS, MAX_BROWSER_ACTIONS, parseBrowserActions, type BrowserAction } from "@/lib/browserExtension";

export default function SelectionActionsSection() {
  const { browserActions: actions, setBrowserActions: setActions, settingsLoading, settingsLoadFailed } = useSettings();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const loadFailed = settingsLoadFailed;

  const edit = (index: number, patch: Partial<BrowserAction>) => setActions(actions.map((action, i) => i === index ? { ...action, ...patch } : action));
  const add = () => {
    let n = actions.length + 1;
    while (actions.some((action) => action.id === `action-${n}`)) n++;
    setActions([...actions, { id: `action-${n}`, title: "", prompt: "{text}" }]);
  };
  async function save() {
    const clean = parseBrowserActions(actions);
    if (!clean) {
      toast("Each action needs a title (up to 40 characters) and a prompt that contains {text}.", "error");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/settings/keys", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ browserActions: JSON.stringify(clean) }) });
      if (!res.ok) throw new Error();
      setActions(clean);
      toast("Selection actions saved", "success");
    } catch {
      toast("Couldn't save the selection actions", "error");
    } finally { setSaving(false); }
  }

  if (settingsLoading) return <p className="text-sm text-zinc-400">Loading…</p>;
  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6 space-y-3">
      <h2 className="text-xl font-bold">Selection actions</h2>
      <p className="text-sm text-zinc-400">These show up when you right-click selected text on a page. Write <code className="font-mono">{"{text}"}</code> where the selected text should go.</p>
      <ul role="list" className="space-y-3">
        {actions.map((action, index) => <li key={action.id} className="space-y-2 rounded-[var(--glass-radius-md)] border border-zinc-800 p-3">
          <div className="flex items-center gap-2">
            <input value={action.title} onChange={(e) => edit(index, { title: e.target.value })} maxLength={40} aria-label={`Title of action ${index + 1}`} placeholder="Title" className="focus-ring h-8 min-w-0 flex-1 rounded-[var(--glass-radius-md)] bg-transparent px-2 text-sm border border-zinc-700" />
            <button type="button" onClick={() => setActions(actions.filter((_, i) => i !== index))} aria-label={`Remove ${action.title || `action ${index + 1}`}`} title="Remove" className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center glass-button rounded-[var(--glass-radius-md)] text-zinc-400"><Trash2 size={14} /></button>
          </div>
          <textarea value={action.prompt} onChange={(e) => edit(index, { prompt: e.target.value })} maxLength={2000} rows={3} aria-label={`Prompt of ${action.title || `action ${index + 1}`}`} className="focus-ring w-full rounded-[var(--glass-radius-md)] bg-transparent p-2 text-sm border border-zinc-700" />
        </li>)}
      </ul>
      {loadFailed && <p role="alert" className="text-sm text-red-400">Couldn&apos;t load your saved actions, so saving is off to keep them safe. Reload the page to try again.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={add} disabled={actions.length >= MAX_BROWSER_ACTIONS} className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)] disabled:opacity-50"><Plus size={14} />Add action</button>
        <button type="button" onClick={() => setActions(DEFAULT_BROWSER_ACTIONS)} className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)]"><RotateCcw size={14} />Reset to defaults</button>
        <button type="button" onClick={() => void save()} disabled={saving || loadFailed} className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-white glass-button-primary rounded-[var(--glass-radius-md)] disabled:opacity-50">{saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}{saving ? "Saving..." : "Save actions"}</button>
      </div>
    </section>
  );
}
