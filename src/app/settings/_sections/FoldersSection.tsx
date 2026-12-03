"use client";

import { useRef, useState } from "react";
import { FolderPlus, Trash2 } from "lucide-react";
import FolderBrowserDialog from "@/app/components/conversation/FolderBrowserDialog";
import { useToast } from "@/app/components/Toast";
import { shortenHome, useFolders } from "@/app/hooks/useFolders";

export default function FoldersSection() {
  const { folders, hostTools, reason, loaded, error, refetch } = useFolders();
  const { toast } = useToast();
  const [browsing, setBrowsing] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const added = folders.filter((folder) => folder.source === "added");
  const fromClaude = folders.filter((folder) => folder.source === "claude-code");

  async function remove(path: string, index: number) {
    setRemoving(path);
    const response = await fetch("/api/folders", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ path }) });
    if (!response.ok) {
      toast((await response.json().catch(() => ({}))).error || "Couldn't remove the folder", "error");
      setRemoving(null);
      return;
    }
    const fresh = await refetch();
    setRemoving(null);
    toast(fresh?.folders.some((folder) => folder.path === path) ? "Removed from your list. It stays available because Claude Code has used it." : "Folder removed. Chats using it will ask you to pick another.", "success");
    requestAnimationFrame(() => {
      const buttons = listRef.current?.querySelectorAll("button");
      (buttons?.[Math.min(index, buttons.length - 1)] ?? addRef.current)?.focus();
    });
  }

  if (!loaded) return <p className="text-sm text-zinc-400">Loading…</p>;
  if (error && !hostTools) return <div className="flex flex-wrap items-center gap-3"><p className="text-sm text-zinc-400">Couldn&apos;t load folders. Try again.</p><button type="button" onClick={() => void refetch()} className="focus-ring h-8 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)]">Try again</button></div>;
  if (!hostTools) return <p className="text-sm text-zinc-400">{reason ?? "Folders aren't available for your account."}</p>;
  return <div className="space-y-3">
    {added.length === 0 ? <p className="text-sm text-zinc-400">No folders added yet.</p> : <ul ref={listRef} role="list" className="space-y-1">
      {added.map((folder, index) => <li key={folder.path} className="flex items-center justify-between gap-2"><span className="min-w-0 truncate font-mono text-sm text-zinc-200" title={folder.path}>{shortenHome(folder.path)}</span><button type="button" onClick={() => void remove(folder.path, index)} disabled={removing === folder.path} aria-label={`Remove ${shortenHome(folder.path)}`} title={`Remove ${shortenHome(folder.path)}`} className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center glass-button rounded-[var(--glass-radius-md)] text-zinc-400 disabled:opacity-50"><Trash2 size={14} /></button></li>)}
    </ul>}
    {fromClaude.length > 0 && <details className="text-sm"><summary className="focus-ring cursor-pointer text-zinc-400">Also available: {fromClaude.length} folder{fromClaude.length === 1 ? "" : "s"} Claude Code has worked in</summary><ul role="list" className="mt-2 space-y-1">{fromClaude.map((folder) => <li key={folder.path} className="truncate font-mono text-sm text-zinc-300" title={folder.path}>{shortenHome(folder.path)}</li>)}</ul></details>}
    {reason && <p className="text-sm text-zinc-400">{reason}</p>}
    <button ref={addRef} type="button" onClick={() => setBrowsing(true)} disabled={!!reason} className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)] disabled:opacity-50"><FolderPlus size={14} />Add folder</button>
    <FolderBrowserDialog isOpen={browsing} onClose={() => setBrowsing(false)} onPicked={() => void refetch()} />
  </div>;
}
