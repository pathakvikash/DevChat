"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, Loader2, Search, Terminal } from "lucide-react";
import { useSettings } from "@/app/settings/_sections/SettingsContext";
import {
  fetchSettings,
  detectProviders,
  importDetectedProviders,
  startPairing,
  type DetectedProvider,
  type PairingInfo,
  type ToolReportInfo,
} from "@/app/hooks/useSettingsApi";
import { PROVIDERS, type ProviderDef } from "@/lib/providers";
import type { ProviderStatus } from "@/lib/models";

export default function ProviderSettingsSection() {
  const {
    keyDisplay, envProviders, unreadable, detectionAvailable, editingKey, setEditingKey, keyDraft,
    setKeyDraft, providerStatus, cliReady, refreshSettings, refreshModels, markSaved, settingsLoading, settingsLoadFailed,
  } = useSettings();
  const settingsUnavailable = settingsLoading || settingsLoadFailed;
  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState<DetectedProvider[] | null>(null);
  const [scanReport, setScanReport] = useState<ToolReportInfo[]>([]);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const pairingPoll = useRef<ReturnType<typeof setInterval> | null>(null);
  const key = (candidate: DetectedProvider) => `${candidate.providerId}|${candidate.source}`;

  function stopPairing() {
    if (pairingPoll.current) clearInterval(pairingPoll.current);
    pairingPoll.current = null;
    setPairing(null);
  }
  useEffect(() => () => { if (pairingPoll.current) clearInterval(pairingPoll.current); }, []);

  async function scan() {
    setDetecting(true);
    setDetectError(null);
    try {
      const { candidates, report } = await detectProviders();
      setDetected(candidates);
      setScanReport(report);
      setSelected(new Set(candidates.filter((candidate) => !keyDisplay[candidate.providerId]).map(key)));
    } catch (error) {
      setDetectError(error instanceof Error ? error.message : "Detection failed");
    } finally { setDetecting(false); }
  }

  async function importSelected() {
    if (!detected) return;
    const items = detected.filter((candidate) => selected.has(key(candidate)));
    if (items.length === 0) return;
    setDetecting(true);
    try {
      await importDetectedProviders(items.map(({ providerId, source }) => ({ providerId, source })));
      setDetected(null);
      markSaved();
      await refreshSettings();
      await refreshModels();
    } catch (error) {
      setDetectError(error instanceof Error ? error.message : "Import failed");
    } finally { setDetecting(false); }
  }

  async function connectComputer() {
    setPairingError(null);
    try {
      const info = await startPairing();
      setPairing(info);
      const before = Object.values(keyDisplay).filter(Boolean).length;
      const startedAt = Date.now();
      if (pairingPoll.current) clearInterval(pairingPoll.current);
      pairingPoll.current = setInterval(async () => {
        if (Date.now() - startedAt > info.expiresInSeconds * 1000) {
          stopPairing();
          setPairingError("The pairing code expired. Click Connect again for a new one.");
          return;
        }
        try {
          const current = await fetchSettings();
          if (PROVIDERS.filter((provider) => current[provider.settingKey]).length > before) {
            stopPairing();
            markSaved();
            await refreshSettings();
            await refreshModels();
          }
        } catch { /* Retry while the pairing command is running. */ }
      }, 3000);
    } catch (error) {
      setPairingError(error instanceof Error ? error.message : "Could not start pairing");
    }
  }

  async function copyCommand() {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* The command remains selectable if clipboard access is blocked. */ }
  }

  return (
    <section id="providers" className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-2 text-xl font-bold">LLM Providers</h2>
      <p className="mb-5 text-sm text-zinc-500">Bring your own keys. They are stored encrypted on the server and only used for your requests. Any provider with a key shows up in the model picker with its live model list. Local Ollama is detected automatically.</p>
      <div className="space-y-5">
        {PROVIDERS.map((provider) => <ProviderKeyRow key={provider.id} provider={provider} display={keyDisplay[provider.id] ?? null} fromEnv={envProviders.includes(provider.id)} unreadable={unreadable.includes(provider.settingKey) || (!!provider.baseUrlSettingKey && unreadable.includes(provider.baseUrlSettingKey))} status={providerStatus.find((status) => status.id === provider.id)} editing={editingKey === provider.id} draft={keyDraft} onDraft={setKeyDraft} onEdit={() => { setEditingKey(provider.id); setKeyDraft(""); }} onCancel={() => setEditingKey(null)} settingsUnavailable={settingsUnavailable} />)}
      </div>
      <div className="mt-6 border-t border-zinc-800 pt-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-zinc-200">Find providers on this machine</h3>
            <p className="mt-1 max-w-xl text-xs text-zinc-500">{detectionAvailable ? "Looks for API keys already saved by Codex CLI, Claude Code, Gemini CLI, OpenCode, bb and your shell profile. You review what was found and choose what to import. OAuth logins are never read." : "This site can't see your computer, but a small script run in your terminal can. It finds API keys already saved by Codex CLI, Claude Code, Gemini CLI, OpenCode, bb and your shell profile, asks you about each one, and sends only the ones you approve here. OAuth logins are never read."}</p>
            {cliReady.length > 0 && <p className="mt-2 max-w-xl text-xs text-emerald-400">Ready now through installed tools: {cliReady.map((item) => `${item.label} (${item.modelCount} model${item.modelCount === 1 ? "" : "s"})`).join(", ")}. Pick them in the model selector; Orrery runs the tool for you with its own login.</p>}
          </div>
          {detectionAvailable ? <button type="button" onClick={() => void scan()} disabled={detecting || settingsUnavailable} className="flex items-center gap-2 glass-button text-zinc-200 rounded-[var(--glass-radius-md)] px-4 py-2 text-sm disabled:opacity-50">{detecting ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}{detected ? "Scan again" : "Scan this machine"}</button> : !pairing && <button type="button" onClick={() => void connectComputer()} disabled={settingsUnavailable} className="flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2 text-sm disabled:opacity-50"><Terminal size={16} />Connect this computer</button>}
        </div>
        {pairingError && <p className="mt-3 text-xs text-red-400">{pairingError}</p>}
        {pairing && <div className="mt-4 space-y-3">
          <p className="text-sm text-zinc-300">Run this in a terminal on your computer:</p>
          <div className="flex items-stretch gap-2"><pre className="flex-1 min-w-0 overflow-x-auto glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-xs font-mono text-zinc-200 select-all">{pairing.command}</pre><button type="button" onClick={() => void copyCommand()} className="flex shrink-0 items-center gap-1.5 glass-button rounded-[var(--glass-radius-md)] px-3 text-sm text-zinc-200">{copied ? <Check size={14} /> : <Copy size={14} />}{copied ? "Copied" : "Copy"}</button></div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-zinc-500"><span className="flex items-center gap-1.5"><Loader2 size={12} className="animate-spin" />Waiting for the script to finish. Code expires in 10 minutes.</span><a href={pairing.scriptUrl} target="_blank" rel="noreferrer" className="underline hover:text-zinc-300">Read the script first</a><button type="button" onClick={stopPairing} className="underline hover:text-zinc-300">Cancel</button></div>
        </div>}
        {detectError && <p className="mt-3 text-xs text-red-400">{detectError}</p>}
        {detected?.length === 0 && <p className="mt-3 text-xs text-zinc-400">No reusable API keys found. Here is what each tool on this machine is doing:</p>}
        {detected && scanReport.length > 0 && <ul className="mt-3 space-y-1.5">{scanReport.filter((report) => report.status !== "absent").map((report) => <li key={report.tool} className="flex gap-3 text-xs"><span className={`w-24 shrink-0 font-medium ${report.status === "keys" ? "text-emerald-400" : report.status === "oauth" ? "text-amber-400" : "text-zinc-400"}`}>{report.tool}</span><span className="text-zinc-500">{report.detail}</span></li>)}{scanReport.some((report) => report.status === "absent") && <li className="text-xs text-zinc-600">Not installed: {scanReport.filter((report) => report.status === "absent").map((report) => report.tool).join(", ")}</li>}</ul>}
        {detected && detected.length > 0 && <div className="mt-4 space-y-2">
          {detected.map((candidate) => <label key={key(candidate)} className="flex cursor-pointer items-center gap-3 glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"><input type="checkbox" checked={selected.has(key(candidate))} onChange={(event) => setSelected((previous) => { const next = new Set(previous); if (event.target.checked) next.add(key(candidate)); else next.delete(key(candidate)); return next; })} className="accent-blue-500" /><span className="w-32 shrink-0 font-medium text-zinc-200">{candidate.label}</span><span className="truncate font-mono text-zinc-400">{candidate.maskedKey}</span><span className="ml-auto truncate text-xs text-zinc-500">{candidate.source}{keyDisplay[candidate.providerId] ? " · replaces saved key" : ""}</span></label>)}
          <button type="button" onClick={() => void importSelected()} disabled={detecting || selected.size === 0 || settingsUnavailable} className="mt-2 flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2 text-sm disabled:opacity-50">Import {selected.size} selected</button>
        </div>}
      </div>
    </section>
  );
}

function ProviderKeyRow({ provider, display, fromEnv, unreadable, status, editing, draft, onDraft, onEdit, onCancel, settingsUnavailable }: {
  provider: ProviderDef; display: string | null; fromEnv: boolean; unreadable: boolean; status?: ProviderStatus;
  editing: boolean; draft: string; onDraft: (value: string) => void; onEdit: () => void; onCancel: () => void; settingsUnavailable: boolean;
}) {
  const statusText = status?.error ? `Error: ${status.error}` : status?.configured ? `${status.modelCount} model${status.modelCount === 1 ? "" : "s"} available` : fromEnv ? "Configured by this deployment" : "Not configured";
  const statusColor = status?.error ? "text-red-400" : status?.configured ? "text-emerald-400" : "text-zinc-500";
  const { baseUrls, setBaseUrls } = useSettings();
  return <div>
    <div className="mb-1 flex items-center justify-between"><label className="block text-sm font-medium text-zinc-300">{provider.label}</label><span className={`text-xs ${statusColor}`}>{statusText}</span></div>
    {provider.baseUrlSettingKey && <input type="url" value={baseUrls[provider.id] ?? provider.baseUrl ?? ""} onChange={(event) => setBaseUrls((previous) => ({ ...previous, [provider.id]: event.target.value }))} placeholder="Base URL, e.g. http://localhost:1234/v1" aria-label={`${provider.label} base URL`} disabled={settingsUnavailable} className="mb-2 w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm disabled:opacity-50" />}
    {editing ? <div className="flex gap-2"><input type="password" value={draft} onChange={(event) => onDraft(event.target.value)} placeholder={provider.placeholder} aria-label={`${provider.label} API key`} className="flex-1 min-w-0 glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm" autoFocus disabled={settingsUnavailable} /><button type="button" onClick={onCancel} className="shrink-0 glass-button px-3 py-2 text-sm text-zinc-400 rounded-[var(--glass-radius-md)]">Cancel</button></div> : <div className="flex items-center gap-2"><div className="flex-1 min-w-0 truncate glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm font-mono text-zinc-400 select-all">{display || <span className="text-zinc-600">{fromEnv ? "Using server key" : "No key"}</span>}</div><button type="button" onClick={onEdit} disabled={settingsUnavailable} className={`shrink-0 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm disabled:opacity-50 ${display ? "glass-button text-zinc-300" : "glass-button-primary text-white"}`}>{display ? "Change" : "Add"}</button></div>}
    {unreadable && <p className="mt-1 text-xs text-amber-400">This saved key can&apos;t be read. Enter it again.</p>}
    {provider.docsUrl && <a href={provider.docsUrl} target="_blank" rel="noreferrer" className="mt-1 inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300">Get a key</a>}
  </div>;
}
