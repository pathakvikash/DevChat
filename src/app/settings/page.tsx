"use client";

import GoogleConnection from "@/app/components/GoogleConnection";
import BridgeSettings from "@/app/components/BridgeSettings";
import { useEffect, useState, useMemo, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { Trash2, Save, RotateCcw, Loader2, Cable, Database, ExternalLink, Search, Terminal, Copy, Check, FolderPlus, AppWindow, Plus, Download } from "lucide-react";
import Link from "next/link";
import AppShell, { SidebarToggleButton } from "@/app/components/AppShell";
import {
  fetchSettings as apiFetchSettings,
  saveSettings as apiSaveSettings,
  deleteSettings as apiDeleteSettings,
  forgetProfile,
  detectProviders,
  importDetectedProviders,
  startPairing,
  type DetectedProvider,
  type PairingInfo,
  type ToolReportInfo,
} from "@/app/hooks/useSettingsApi";
import { fetchModelCatalog } from "@/app/hooks/useModelsApi";
import { DEFAULT_ANSWER_STYLE, parseAnswerStyle, type AnswerStyle } from "@/lib/answerStyle";
import { MAX_NAME, MODE_CHOICES, ONBOARDED_KEY, parseDefaultMode, parseUseCases, USE_CASES, type DefaultMode, type UseCaseId } from "@/lib/firstRun";
import { PROVIDERS, type ProviderDef } from "@/lib/providers";
import type { ProviderStatus } from "@/lib/models";
import { actionsFromSetting, DEFAULT_BROWSER_ACTIONS, MAX_BROWSER_ACTIONS, parseBrowserActions, type BrowserAction } from "@/lib/browserExtension";
import { downloadBlob } from "@/lib/utils/download";
import FolderBrowserDialog from "@/app/components/conversation/FolderBrowserDialog";
import { useToast } from "@/app/components/Toast";
import { shortenHome, useFolders } from "@/app/hooks/useFolders";
import { groupModelsByProvider, type ModelInfo } from "@/app/components/conversation/types";

interface Analytics {
  totalConversations: number;
  totalMessages: number;
  totalTokens: number;
  modelUsage: Record<string, number>;
  estimatedCost: number;
}

const LOCAL_KEYS = {
  autoCompressThreshold: "vas:settings:auto_compress_threshold",
} as const;

/** Base-URL field per provider (only those with a baseUrlSettingKey), prefilled with the built-in default. */
function defaultBaseUrls(): Record<string, string> {
  return Object.fromEntries(PROVIDERS.filter((p) => p.baseUrlSettingKey).map((p) => [p.id, p.baseUrl ?? ""]));
}

export default function SettingsPage() {
  const { toast } = useToast();
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [clearError, setClearError] = useState<string | null>(null);

  // Provider API keys (server-side, encrypted). Display values are masked.
  const [keyDisplay, setKeyDisplay] = useState<Record<string, string | null>>({});
  const [envProviders, setEnvProviders] = useState<string[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [editingKey, setEditingKey] = useState<string | null>(null); // provider id
  const [keyDraft, setKeyDraft] = useState("");
  const [baseUrls, setBaseUrls] = useState<Record<string, string>>(defaultBaseUrls);
  const [savedBaseUrls, setSavedBaseUrls] = useState<Record<string, string>>({});
  const [providerStatus, setProviderStatus] = useState<ProviderStatus[]>([]);

  // "Find providers on this machine": scan → review → import, nothing saved
  // until the user ticks items and confirms.
  const [detectionAvailable, setDetectionAvailable] = useState(false);
  const [detecting, setDetecting] = useState(false);
  const [detected, setDetected] = useState<DetectedProvider[] | null>(null);
  const [scanReport, setScanReport] = useState<ToolReportInfo[]>([]);
  const [detectError, setDetectError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Hosted deployments can't see the user's machine, so "connect this computer" hands
  // over a terminal command with a one-time code and polls for the keys to arrive.
  const [pairing, setPairing] = useState<PairingInfo | null>(null);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const pairingPoll = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => stopPairing(), []);

  const [defaultModel, setDefaultModel] = useState("");
  const [answerStyle, setAnswerStyle] = useState<AnswerStyle>(DEFAULT_ANSWER_STYLE);
  const [autoCompressThreshold, setAutoCompressThreshold] = useState(85);

  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modelsList, setModelsList] = useState<ModelInfo[]>([]);
  const [extensionCopied, setExtensionCopied] = useState(false);

  const modelGroups = useMemo(() => groupModelsByProvider(modelsList), [modelsList]);
  const cliReady = useMemo(
    () => providerStatus.filter((s) => s.kind === "cli" && s.configured),
    [providerStatus],
  );

  useEffect(() => {
    fetchSettings();
    fetchAnalytics();
    fetchModels();
  }, []);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(timer);
  }, [saved]);

  async function fetchSettings() {
    try {
      const data = await apiFetchSettings();
      const display: Record<string, string | null> = {};
      for (const p of PROVIDERS) display[p.id] = (data[p.settingKey] as string | null) ?? null;
      setKeyDisplay(display);
      setEnvProviders(data.envProviders ?? []);
      setUnreadable(data.unreadable ?? []);
      setDetectionAvailable(!!data.detectionAvailable);
      const defaults = defaultBaseUrls();
      const drafts: Record<string, string> = {};
      const saved: Record<string, string> = {};
      for (const p of PROVIDERS) {
        if (!p.baseUrlSettingKey) continue;
        saved[p.id] = (data[p.baseUrlSettingKey] as string | null) ?? "";
        drafts[p.id] = saved[p.id] || defaults[p.id];
      }
      setBaseUrls(drafts);
      setSavedBaseUrls(saved);
      setDefaultModel(data.defaultModel || "");
      setAnswerStyle(parseAnswerStyle(data.answerStyle));
    } catch {}
    if (typeof window !== "undefined") {
      setAutoCompressThreshold(
        parseInt(localStorage.getItem(LOCAL_KEYS.autoCompressThreshold) || "85", 10),
      );
    }
  }

  async function fetchAnalytics() {
    try {
      const res = await fetch("/api/analytics");
      if (res.ok) {
        setAnalytics(await res.json());
      }
    } catch (error) {
      console.error("Failed to fetch analytics:", error);
    } finally {
      setLoading(false);
    }
  }

  async function fetchModels() {
    try {
      const { models, providers } = await fetchModelCatalog();
      setModelsList(models);
      setProviderStatus(providers);
    } catch (error) {
      console.error("Failed to fetch models:", error);
    }
  }

  async function handleSave() {
    setSaving(true);

    const payload: Record<string, string> = {};
    const editing = PROVIDERS.find((p) => p.id === editingKey);
    if (editing && keyDraft.trim()) payload[editing.settingKey] = keyDraft.trim();
    // The default is never stored: clearing the field or matching the default drops the saved override.
    for (const p of PROVIDERS) {
      if (!p.baseUrlSettingKey) continue;
      const base = (baseUrls[p.id] ?? "").trim();
      if (base && base !== p.baseUrl) payload[p.baseUrlSettingKey] = base;
      else if (savedBaseUrls[p.id]) await apiDeleteSettings([p.baseUrlSettingKey]);
    }
    payload.defaultModel = defaultModel;
    payload.answerStyle = answerStyle;

    try {
      await apiSaveSettings(payload);
    } catch {
      setSaving(false); // nothing is marked saved
      toast("Couldn't save settings. Try again.", "error");
      return;
    }

    localStorage.setItem(LOCAL_KEYS.autoCompressThreshold, String(autoCompressThreshold));

    setEditingKey(null);
    setSaving(false);
    setSaved(true);
    fetchSettings();
    fetchModels();
  }

  const candidateId = (c: DetectedProvider) => `${c.providerId}|${c.source}`;

  async function handleDetect() {
    setDetecting(true);
    setDetectError(null);
    try {
      const { candidates: found, report } = await detectProviders();
      setDetected(found);
      setScanReport(report);
      // Preselect providers that have no key yet; leave configured ones unticked.
      setSelected(new Set(found.filter((c) => !keyDisplay[c.providerId]).map(candidateId)));
    } catch (e) {
      setDetectError(e instanceof Error ? e.message : "Detection failed");
    } finally {
      setDetecting(false);
    }
  }

  async function handleImport() {
    if (!detected) return;
    const items = detected.filter((c) => selected.has(candidateId(c)));
    if (items.length === 0) return;
    setDetecting(true);
    try {
      await importDetectedProviders(items.map(({ providerId, source }) => ({ providerId, source })));
      setDetected(null);
      setSaved(true);
      await fetchSettings();
      await fetchModels();
    } catch (e) {
      setDetectError(e instanceof Error ? e.message : "Import failed");
    } finally {
      setDetecting(false);
    }
  }

  function stopPairing() {
    if (pairingPoll.current) clearInterval(pairingPoll.current);
    pairingPoll.current = null;
    setPairing(null);
  }

  async function handleStartPairing() {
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
          const data = await apiFetchSettings();
          const now = PROVIDERS.filter((p) => data[p.settingKey]).length;
          if (now > before) {
            stopPairing();
            setSaved(true);
            await fetchSettings();
            await fetchModels();
          }
        } catch {
          // transient; keep polling
        }
      }, 3000);
    } catch (e) {
      setPairingError(e instanceof Error ? e.message : "Could not start pairing");
    }
  }

  async function copyCommand() {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable; the command is selectable
    }
  }

  async function copyExtensionsAddress() {
    try {
      await navigator.clipboard.writeText("chrome://extensions");
      setExtensionCopied(true);
      setTimeout(() => setExtensionCopied(false), 2000);
    } catch {
      toast("Couldn't copy the Chrome extensions address.", "error");
    }
  }

  async function handleClearSettings() {
    const toRemove: string[] = [];
    for (const p of PROVIDERS) if (keyDisplay[p.id]) toRemove.push(p.settingKey);
    for (const p of PROVIDERS) if (p.baseUrlSettingKey && savedBaseUrls[p.id]) toRemove.push(p.baseUrlSettingKey);
    if (defaultModel) toRemove.push("defaultModel");
    toRemove.push("answerStyle");
    if (toRemove.length > 0) {
      await apiDeleteSettings(toRemove);
    }

    setKeyDisplay({});
    setBaseUrls(defaultBaseUrls());
    setSavedBaseUrls({});
    setKeyDraft("");
    setEditingKey(null);
    setDefaultModel("");
    setAnswerStyle(DEFAULT_ANSWER_STYLE);
    setAutoCompressThreshold(85);
    localStorage.removeItem(LOCAL_KEYS.autoCompressThreshold);
    setSaved(true);
  }

  async function clearAllData() {
    if (!confirm("Delete all data? This cannot be undone.")) return;

    setClearError(null);
    try {
      const res = await fetch("/api/settings/data", { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${res.status})`);
      fetchAnalytics();
    } catch (error) {
      setClearError(error instanceof Error ? error.message : "Failed to clear data");
    }
  }

  // In the Settings dialog this page runs in an iframe with ?embed=1. Links to other settings pages keep the flag,
  // or the linked page would draw the whole app (sidebar included) inside the dialog.
  const embed = useSearchParams().get("embed") === "1";

  const content = (
        <main className="text-[var(--foreground)] p-8">
          <div className="sticky top-0 z-10 bg-[var(--background)] -mt-8 pt-8 flex items-center justify-between gap-3 flex-wrap mb-8">
            <div className="flex items-center gap-3 min-w-0">
              {!embed && <SidebarToggleButton />}
              <h1 className="text-xl sm:text-2xl md:text-3xl font-bold">Settings & Analytics</h1>
            </div>
            <div className="flex items-center gap-4">
              <button
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-5 py-2.5 font-medium disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? (
                  <Loader2 size={18} className="animate-spin" />
                ) : (
                  <Save size={18} />
                )}
                {saving ? "Saving..." : "Save Settings"}
              </button>
              <button
                onClick={handleClearSettings}
                className="flex items-center gap-2 glass-button text-zinc-300 rounded-[var(--glass-radius-md)] px-5 py-2.5"
              >
                <RotateCcw size={18} />
                Clear
              </button>
            </div>
          </div>

          {saved && (
            <div className="mb-6 px-4 py-3 glass-card rounded-[var(--glass-radius-md)] border border-emerald-900/50 text-emerald-300 text-sm">
              Settings saved successfully.
            </div>
          )}

          <div className="space-y-8 max-w-4xl">
            {/* Providers */}
            <div id="providers" className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-2">LLM Providers</h2>
              <p className="text-sm text-zinc-500 mb-5">
                Bring your own keys. They are stored encrypted on the server and only
                used for your requests. Any provider with a key shows up in the model
                picker with its live model list. Local Ollama is detected automatically.
              </p>
              <div className="space-y-5">
                {PROVIDERS.map((p) => (
                  <ProviderKeyRow
                    key={p.id}
                    provider={p}
                    display={keyDisplay[p.id] ?? null}
                    fromEnv={envProviders.includes(p.id)}
                    unreadable={unreadable.includes(p.settingKey) || (!!p.baseUrlSettingKey && unreadable.includes(p.baseUrlSettingKey))}
                    status={providerStatus.find((st) => st.id === p.id)}
                    editing={editingKey === p.id}
                    draft={keyDraft}
                    onDraft={setKeyDraft}
                    onEdit={() => { setEditingKey(p.id); setKeyDraft(""); }}
                    onCancel={() => setEditingKey(null)}
                    baseUrl={p.baseUrlSettingKey ? baseUrls[p.id] ?? "" : undefined}
                    onBaseUrl={p.baseUrlSettingKey ? (v) => setBaseUrls((prev) => ({ ...prev, [p.id]: v })) : undefined}
                  />
                ))}
              </div>

              {/* Detect from this machine */}
              <div className="mt-6 pt-5 border-t border-zinc-800">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-zinc-200">Find providers on this machine</h3>
                    <p className="text-xs text-zinc-500 mt-1 max-w-xl">
                      {detectionAvailable
                        ? "Looks for API keys already saved by Codex CLI, Claude Code, Gemini CLI, OpenCode, bb and your shell profile. You review what was found and choose what to import. OAuth logins are never read."
                        : "This site can't see your computer, but a small script run in your terminal can. It finds API keys already saved by Codex CLI, Claude Code, Gemini CLI, OpenCode, bb and your shell profile, asks you about each one, and sends only the ones you approve here. OAuth logins are never read."}
                    </p>
                    {cliReady.length > 0 && (
                      <p className="text-xs text-emerald-400 mt-2 max-w-xl">
                        Ready now through installed tools:{" "}
                        {cliReady
                          .map((s) => `${s.label} (${s.modelCount} model${s.modelCount === 1 ? "" : "s"})`)
                          .join(", ")}
                        . Pick them in the model selector; Orrery runs the tool for you with its own login.
                      </p>
                    )}
                  </div>
                  {detectionAvailable ? (
                    <button
                      onClick={handleDetect}
                      disabled={detecting}
                      className="flex items-center gap-2 glass-button text-zinc-200 rounded-[var(--glass-radius-md)] px-4 py-2 text-sm disabled:opacity-50"
                    >
                      {detecting ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />}
                      {detected ? "Scan again" : "Scan this machine"}
                    </button>
                  ) : !pairing ? (
                    <button
                      onClick={handleStartPairing}
                      className="flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2 text-sm"
                    >
                      <Terminal size={16} />
                      Connect this computer
                    </button>
                  ) : null}
                </div>

                {pairingError && (
                  <p className="text-xs text-red-400 mt-3">{pairingError}</p>
                )}

                {pairing && (
                  <div className="mt-4 space-y-3">
                    <p className="text-sm text-zinc-300">
                      Run this in a terminal on your computer:
                    </p>
                    <div className="flex items-stretch gap-2">
                      <pre className="flex-1 min-w-0 overflow-x-auto glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-xs font-mono text-zinc-200 select-all">
                        {pairing.command}
                      </pre>
                      <button
                        onClick={copyCommand}
                        className="shrink-0 flex items-center gap-1.5 glass-button text-zinc-200 rounded-[var(--glass-radius-md)] px-3 text-sm"
                      >
                        {copied ? <Check size={14} /> : <Copy size={14} />}
                        {copied ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <div className="flex items-center gap-4 text-xs text-zinc-500">
                      <span className="flex items-center gap-1.5">
                        <Loader2 size={12} className="animate-spin" />
                        Waiting for the script to finish. This page updates on its own. Code expires in 10 minutes.
                      </span>
                      <a href={pairing.scriptUrl} target="_blank" rel="noreferrer" className="hover:text-zinc-300 underline">
                        Read the script first
                      </a>
                      <button onClick={stopPairing} className="hover:text-zinc-300 underline">
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {detectError && (
                  <p className="text-xs text-red-400 mt-3">{detectError}</p>
                )}

                {detected && detected.length === 0 && (
                  <p className="text-xs text-zinc-400 mt-3">
                    No reusable API keys found. Here is what each tool on this machine is doing:
                  </p>
                )}

                {detected && scanReport.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {scanReport
                      .filter((r) => r.status !== "absent")
                      .map((r) => (
                        <li key={r.tool} className="flex gap-3 text-xs">
                          <span
                            className={`shrink-0 w-24 font-medium ${
                              r.status === "keys"
                                ? "text-emerald-400"
                                : r.status === "oauth"
                                  ? "text-amber-400"
                                  : "text-zinc-400"
                            }`}
                          >
                            {r.tool}
                          </span>
                          <span className="text-zinc-500">{r.detail}</span>
                        </li>
                      ))}
                    {scanReport.some((r) => r.status === "absent") && (
                      <li className="text-xs text-zinc-600">
                        Not installed: {scanReport.filter((r) => r.status === "absent").map((r) => r.tool).join(", ")}
                      </li>
                    )}
                  </ul>
                )}

                {detected && detected.length > 0 && (
                  <div className="mt-4 space-y-2">
                    {detected.map((c) => {
                      const id = candidateId(c);
                      const already = !!keyDisplay[c.providerId];
                      return (
                        <label
                          key={id}
                          className="flex items-center gap-3 glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selected.has(id)}
                            onChange={(e) => {
                              const next = new Set(selected);
                              if (e.target.checked) next.add(id); else next.delete(id);
                              setSelected(next);
                            }}
                            className="accent-blue-500"
                          />
                          <span className="font-medium text-zinc-200 w-32 shrink-0">{c.label}</span>
                          <span className="font-mono text-zinc-400 truncate">{c.maskedKey}</span>
                          <span className="text-xs text-zinc-500 truncate ml-auto">
                            {c.source}{already ? " · replaces saved key" : ""}
                          </span>
                        </label>
                      );
                    })}
                    <button
                      onClick={handleImport}
                      disabled={detecting || selected.size === 0}
                      className="mt-2 flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      Import {selected.size} selected
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Default Model */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-4">Default Model</h2>
              <p className="text-sm text-zinc-500 mb-3">
                Default model used when creating a new conversation. Stored server-side.
              </p>
              <select
                value={defaultModel}
                onChange={(e) => setDefaultModel(e.target.value)}
                className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
              >
                <option value="">None (use per-conversation default)</option>
                {modelGroups.map((group) => (
                  <optgroup key={group.provider} label={group.provider}>
                    {group.models.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <p className="text-xs text-zinc-500 mt-1">
                Default model for new conversations.
              </p>
              <label htmlFor="answer-style" className="block text-sm font-medium mt-4 mb-1">
                Answer style
              </label>
              <select
                id="answer-style"
                value={answerStyle}
                onChange={(e) => setAnswerStyle(e.target.value as AnswerStyle)}
                className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
              >
                <option value="plain">Plain</option>
                <option value="standard">Standard</option>
                <option value="expert">Expert</option>
                <option value="visual">Visual</option>
                <option value="off">Off</option>
              </select>
              <p className="text-xs text-zinc-500 mt-1">
                {answerStyle === "visual"
                  ? "Explanations use blocks you can open, not long text."
                  : "Clear answers: plain words, answer first, says when it isn't sure."}
              </p>
            </div>

            <PersonalizationSection />

            {/* Auto-Compress Threshold */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-4">Auto-Compress</h2>
              <div>
                <label className="block text-sm font-medium text-zinc-300 mb-1">
                  Compress at {autoCompressThreshold}% context usage
                </label>
                <input
                  type="range"
                  min={50}
                  max={99}
                  value={autoCompressThreshold}
                  onChange={(e) => setAutoCompressThreshold(Number(e.target.value))}
                  className="w-full accent-blue-500"
                />
                <div className="flex justify-between text-xs text-zinc-500 mt-1">
                  <span>50% (sooner)</span>
                  <span>99% (later)</span>
                </div>
                <p className="text-xs text-zinc-500 mt-2">
                  When the conversation reaches this percentage of the current
                  context window, older messages are summarized to free up space.
                </p>
              </div>
            </div>

            {/* MCP Servers */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold mb-1">MCP Servers</h2>
                  <p className="text-sm text-zinc-400">
                    Connect external tools via the Model Context Protocol.
                  </p>
                </div>
                <Link
                  href={embed ? "/settings/mcp?embed=1" : "/settings/mcp"}
                  className="flex items-center gap-2 px-4 py-2 glass-button-primary text-white rounded-[var(--glass-radius-md)]"
                >
                  <Cable size={18} />
                  Manage
                </Link>
              </div>
            </div>

            {/* Apps */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <h2 className="text-xl font-bold mb-1">Apps</h2>
                  <p className="text-sm text-zinc-400">
                    Sibling apps whose tools chats can use and that open from the sidebar.
                  </p>
                </div>
                <Link
                  href={embed ? "/settings/apps?embed=1" : "/settings/apps"}
                  className="flex items-center gap-2 px-4 py-2 glass-button-primary text-white rounded-[var(--glass-radius-md)]"
                >
                  <AppWindow size={18} />
                  Open apps setup
                </Link>
              </div>
            </div>

            {/* Folders */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-1">Folders</h2>
              <p className="text-sm text-zinc-400 mb-3">
                Folders models may read (or edit in Agent mode). Folders Claude Code has worked in are included automatically.
              </p>
              <FoldersSection />
            </div>

            {/* Browser side panel */}
            <div id="browser" className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-1">Browser extension</h2>
              <p className="text-sm text-zinc-400 mb-3">
                Open Orrery beside any tab to chat with page context, selected text, and screenshots.
              </p>
              <a href="/orrery-extension.zip" download className="focus-ring mb-4 inline-flex items-center gap-2 rounded-[var(--glass-radius-md)] px-4 py-2 glass-button-primary text-white">
                <Download size={16} aria-hidden />
                Download extension
              </a>
              <ol className="mb-4 list-decimal space-y-2 pl-5 text-sm text-zinc-300">
                <li className="flex flex-wrap items-center gap-2">
                  Open <code className="font-mono">chrome://extensions</code>
                  <button type="button" onClick={copyExtensionsAddress} className="focus-ring inline-flex items-center gap-1 rounded-[var(--glass-radius-md)] px-2 py-1 glass-button text-xs">
                    {extensionCopied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                    {extensionCopied ? "Copied" : "Copy"}
                  </button>
                </li>
                <li>Turn on Developer mode.</li>
                <li>Drag the unzipped <code className="font-mono">extension</code> folder onto the page, or click <strong>Load unpacked</strong> and select it.</li>
              </ol>
              <BrowserActionsSection />
            </div>

            {/* Local bridge */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-3">Local bridge</h2>
              <BridgeSettings />
            </div>

            {/* Google Sheets */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-1">Google Sheets</h2>
              <p className="text-sm text-zinc-400 mb-3">
                Sync a table to a Google Sheet from its page or a workflow. Disconnecting deletes the saved access from Orrery.
              </p>
              <GoogleConnection />
            </div>

            {/* Dataset Export */}
            <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
              <h2 className="text-xl font-bold mb-4">Training Dataset Export</h2>
              <p className="text-sm text-zinc-400 mb-4">
                Export rated conversations for fine-tuning. Only assistant messages with
                thumbs up/down feedback are included.
              </p>
              <DatasetExportSection />
            </div>

            {/* Analytics Summary */}
            {loading ? (
              <p className="text-zinc-400">Loading analytics...</p>
            ) : analytics ? (
              <>
                <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
                  <h2 className="text-xl font-bold mb-6">Usage Statistics</h2>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div>
                      <div className="text-zinc-400 text-sm">Total Chats</div>
                      <div className="text-2xl font-bold">{analytics.totalConversations}</div>
                    </div>
                    <div>
                      <div className="text-zinc-400 text-sm">Messages</div>
                      <div className="text-2xl font-bold">{analytics.totalMessages}</div>
                    </div>
                    <div>
                      <div className="text-zinc-400 text-sm">Tokens Used</div>
                      <div className="text-2xl font-bold">
                        {(analytics.totalTokens / 1000).toFixed(1)}K
                      </div>
                    </div>
                    <div>
                      <div className="text-zinc-400 text-sm">Est. Cost</div>
                      <div className="text-2xl font-bold">
                        ${analytics.estimatedCost.toFixed(3)}
                      </div>
                    </div>
                  </div>
                </div>

                {Object.keys(analytics.modelUsage).length > 0 && (
                  <div className="glass-card rounded-[var(--glass-radius-xl)] p-6">
                    <h2 className="text-xl font-bold mb-4">Model Usage</h2>
                    <div className="space-y-3">
                      {Object.entries(analytics.modelUsage).map(([model, tokens]) => (
                        <div key={model} className="flex items-center justify-between">
                          <span className="text-zinc-300">{model}</span>
                          <div className="flex items-center gap-4">
                            <div className="w-40 glass rounded-full h-2">
                              <div
                                className="bg-blue-600 h-2 rounded-full"
                                style={{
                                  width: `${(tokens / analytics.totalTokens) * 100}%`,
                                }}
                              />
                            </div>
                            <span className="text-zinc-400 text-sm w-20 text-right">
                              {((tokens / analytics.totalTokens) * 100).toFixed(1)}%
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Danger Zone */}
                <div className="glass-card rounded-[var(--glass-radius-xl)] p-6 border-red-900/60">
                  <h2 className="text-xl font-bold text-red-400 mb-4">Danger Zone</h2>
                  <button
                    onClick={clearAllData}
                    className="flex items-center gap-2 glass-button-danger text-red-600 rounded-[var(--glass-radius-md)] px-4 py-2"
                  >
                    <Trash2 size={18} />
                    Clear All Data
                  </button>
                  <p className="text-sm text-zinc-400 mt-3">
                    This permanently deletes your conversations, memories, knowledge bases, traces, workflows, tables, personas and MCP servers. Your account and API keys stay.
                  </p>
                  {clearError && <p className="text-sm text-red-400 mt-2" role="alert">{clearError}</p>}
                </div>
              </>
            ) : (
              <p className="text-zinc-400">Failed to load analytics</p>
            )}
            <AccountDeletionSection />
          </div>
        </main>
  );

  return embed ? content : <AppShell>{content}</AppShell>;
}

function ProviderKeyRow({
  provider: p,
  display,
  fromEnv,
  unreadable,
  status,
  editing,
  draft,
  onDraft,
  onEdit,
  onCancel,
  baseUrl,
  onBaseUrl,
}: {
  provider: ProviderDef;
  display: string | null;
  fromEnv: boolean;
  unreadable: boolean;
  status?: ProviderStatus;
  editing: boolean;
  draft: string;
  onDraft: (v: string) => void;
  onEdit: () => void;
  onCancel: () => void;
  baseUrl?: string;
  onBaseUrl?: (v: string) => void;
}) {
  const statusText = status?.error
    ? `Error: ${status.error}`
    : status?.configured
      ? `${status.modelCount} model${status.modelCount === 1 ? "" : "s"} available`
      : fromEnv
        ? "Configured by this deployment"
        : "Not configured";
  const statusColor = status?.error
    ? "text-red-400"
    : status?.configured
      ? "text-emerald-400"
      : "text-zinc-500";

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <label className="block text-sm font-medium text-zinc-300">{p.label}</label>
        <span className={`text-xs ${statusColor}`}>{statusText}</span>
      </div>
      {onBaseUrl && (
        <input
          type="url"
          value={baseUrl ?? ""}
          onChange={(e) => onBaseUrl(e.target.value)}
          placeholder="Base URL, e.g. http://localhost:1234/v1 or https://api.groq.com/openai/v1"
          className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm mb-2"
        />
      )}
      {editing ? (
        <div className="flex gap-2">
          <input
            type="password"
            value={draft}
            onChange={(e) => onDraft(e.target.value)}
            placeholder={p.placeholder}
            className="flex-1 min-w-0 glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
            autoFocus
          />
          <button
            onClick={onCancel}
            className="shrink-0 glass-button px-3 py-2 text-sm text-zinc-400 rounded-[var(--glass-radius-md)]"
          >
            Cancel
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0 truncate glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm font-mono text-zinc-400 select-all">
            {display ? display : (
              <span className="text-zinc-600">
                {fromEnv ? "Using server key" : "No key"}
              </span>
            )}
          </div>
          <button
            onClick={onEdit}
            className={`shrink-0 px-3 py-2 text-sm rounded-[var(--glass-radius-md)] ${
              display ? "glass-button text-zinc-300" : "glass-button-primary text-white"
            }`}
          >
            {display ? "Change" : "Add"}
          </button>
        </div>
      )}
      {unreadable && <p className="text-xs text-amber-400 mt-1">This saved key can&apos;t be read. Enter it again.</p>}
      {p.docsUrl && (
        <a
          href={p.docsUrl}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 text-xs text-zinc-500 hover:text-zinc-300 mt-1"
        >
          Get a key <ExternalLink size={10} />
        </a>
      )}
    </div>
  );
}

function FoldersSection() {
  const { folders, hostTools, reason, loaded, error, refetch } = useFolders();
  const { toast } = useToast();
  const [browsing, setBrowsing] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const added = folders.filter((f) => f.source === "added");
  const fromClaude = folders.filter((f) => f.source === "claude-code");

  async function remove(path: string, index: number) {
    setRemoving(path);
    const res = await fetch("/api/folders", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path }),
    });
    if (!res.ok) {
      toast((await res.json().catch(() => ({}))).error || "Couldn't remove the folder", "error");
      setRemoving(null);
      return;
    }
    const fresh = await refetch();
    setRemoving(null);
    toast(
      fresh?.folders.some((f) => f.path === path)
        ? "Removed from your list. It stays available because Claude Code has used it."
        : "Folder removed. Chats using it will ask you to pick another.",
      "success",
    );
    // The removed row's button is gone: move focus on instead of dropping it to <body>.
    requestAnimationFrame(() => {
      const buttons = listRef.current?.querySelectorAll("button");
      (buttons?.[Math.min(index, buttons.length - 1)] ?? addRef.current)?.focus();
    });
  }

  if (!loaded) return <p className="text-sm text-zinc-400">Loading…</p>;
  if (error && !hostTools) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-sm text-zinc-400">Couldn&apos;t load folders. Try again.</p>
        <button type="button" onClick={() => void refetch()} className="focus-ring h-8 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)]">
          Try again
        </button>
      </div>
    );
  }
  if (!hostTools) return <p className="text-sm text-zinc-400">{reason ?? "Folders aren't available for your account."}</p>;

  return (
    <div className="space-y-3">
      {added.length === 0 ? (
        <p className="text-sm text-zinc-400">No folders added yet.</p>
      ) : (
        <ul ref={listRef} role="list" className="space-y-1">
          {added.map((f, i) => (
            <li key={f.path} className="flex items-center justify-between gap-2">
              <span className="min-w-0 truncate font-mono text-sm text-zinc-200" title={f.path}>
                {shortenHome(f.path)}
              </span>
              <button
                type="button"
                onClick={() => void remove(f.path, i)}
                disabled={removing === f.path}
                aria-label={`Remove ${shortenHome(f.path)}`}
                title={`Remove ${shortenHome(f.path)}`}
                className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center glass-button rounded-[var(--glass-radius-md)] text-zinc-400 disabled:opacity-50"
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {fromClaude.length > 0 && (
        <details className="text-sm">
          <summary className="focus-ring cursor-pointer text-zinc-400">
            Also available: {fromClaude.length} folder{fromClaude.length === 1 ? "" : "s"} Claude Code has worked in
          </summary>
          <ul role="list" className="mt-2 space-y-1">
            {fromClaude.map((f) => (
              <li key={f.path} className="truncate font-mono text-sm text-zinc-300" title={f.path}>
                {shortenHome(f.path)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {reason && <p className="text-sm text-zinc-400">{reason}</p>}
      <button
        ref={addRef}
        type="button"
        onClick={() => setBrowsing(true)}
        disabled={!!reason}
        className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)] disabled:opacity-50"
      >
        <FolderPlus size={14} />
        Add folder
      </button>
      <FolderBrowserDialog isOpen={browsing} onClose={() => setBrowsing(false)} onPicked={() => void refetch()} />
    </div>
  );
}

/** Name, use cases and starting mode. Each change saves at once (this section has no Save button). */
function PersonalizationSection() {
  const [name, setName] = useState("");
  const [useCases, setUseCases] = useState<UseCaseId[]>([]);
  const [mode, setMode] = useState<DefaultMode>("chat");
  const [loaded, setLoaded] = useState(false);
  const [note, setNote] = useState("");
  const [resetting, setResetting] = useState(false);
  const [resetError, setResetError] = useState<string | null>(null);

  useEffect(() => {
    apiFetchSettings()
      .then((d) => {
        setName(typeof d.profileName === "string" ? d.profileName : "");
        setUseCases(parseUseCases(d.useCases));
        setMode(parseDefaultMode(d.defaultMode as string | null));
      })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  // Saves run one after another, so a quick second click is stored after the first, never before it.
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  function save(payload: Record<string, string>) {
    queue.current = queue.current.then(async () => {
      try {
        const updated = await apiSaveSettings(payload);
        forgetProfile();
        // A key the server left out of `updated` was rejected, not stored.
        const ok = !updated || Object.keys(payload).every((k) => updated.includes(k));
        setNote(ok ? "Saved." : "Could not save.");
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
      try {
        localStorage.removeItem(ONBOARDED_KEY);
      } catch {}
      window.top?.location.assign("/start");
    } catch {
      setResetError("Could not reset setup. Please try again.");
      setResetting(false);
    }
  }

  return (
    <div id="personalization" className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="text-xl font-bold mb-1">Personalization</h2>
      <p className="text-sm text-zinc-500 mb-4">
        Shapes the greeting, the starter prompts and how new chats begin.
      </p>
      <button type="button" onClick={() => void resetSetup()} disabled={!loaded || resetting} className="focus-ring mb-4 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm glass-button text-zinc-300 disabled:opacity-50">
        {resetting ? "Opening setup…" : "Run setup again"}
      </button>
      {resetError && <p className="mb-3 text-sm text-red-400" role="alert">{resetError}</p>}
      <fieldset disabled={!loaded} className="space-y-4">
        <div>
          <label htmlFor="profile-name" className="block text-sm font-medium mb-1">Name</label>
          <input
            id="profile-name"
            value={name}
            maxLength={MAX_NAME}
            onChange={(e) => setName(e.target.value)}
            onBlur={() => save({ profileName: name })}
            placeholder="What should we call you?"
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <span className="block text-sm font-medium mb-1">What you use Orrery for</span>
          <div className="flex flex-wrap gap-2">
            {USE_CASES.map((u) => {
              const on = useCases.includes(u.id);
              return (
                <button
                  key={u.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    const next = on ? useCases.filter((x) => x !== u.id) : [...useCases, u.id];
                    setUseCases(next);
                    save({ useCases: JSON.stringify(next) });
                  }}
                  className={`rounded-full px-3.5 py-1.5 text-sm ${on ? "glass-button-primary text-white" : "glass-button text-zinc-300"}`}
                >
                  {u.label}
                </button>
              );
            })}
          </div>
        </div>
        <div>
          <label htmlFor="default-mode" className="block text-sm font-medium mb-1">New chats start as</label>
          <select
            id="default-mode"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as DefaultMode);
              save({ defaultMode: e.target.value });
            }}
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          >
            {MODE_CHOICES.map((m) => (
              <option key={m.id} value={m.id}>{m.label}</option>
            ))}
          </select>
          <p className="text-xs text-zinc-500 mt-1">{MODE_CHOICES.find((m) => m.id === mode)?.hint}</p>
        </div>
      </fieldset>
      <p className="text-xs text-zinc-500 mt-3" role="status">{note}</p>
    </div>
  );
}

function AccountDeletionSection() {
  const { data: session } = useSession();
  const email = session?.user?.email ?? "";
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = !!email && confirmation.trim().toLowerCase() === email.toLowerCase();

  async function deleteAccount() {
    if (!confirmed || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const res = await fetch("/api/account", { method: "DELETE" });
      if (!res.ok) throw new Error(((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${res.status})`);
      await signOut({ redirect: false });
      window.location.assign("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the account.");
      setDeleting(false);
    }
  }

  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] border border-red-900/60 p-6">
      <h2 className="mb-2 text-xl font-bold text-red-400">Delete account</h2>
      <p className="mb-4 text-sm text-zinc-400">
        Permanently delete your account and its data. This cannot be undone. Other devices stay signed in until their session expires. Type your email address to confirm.
      </p>
      <label htmlFor="delete-account-email" className="mb-1 block text-sm font-medium text-zinc-300">Your email</label>
      <input
        id="delete-account-email"
        type="email"
        value={confirmation}
        onChange={(e) => setConfirmation(e.target.value)}
        autoComplete="email"
        className="mb-3 w-full max-w-md glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
      />
      <button
        type="button"
        onClick={() => void deleteAccount()}
        disabled={!confirmed || deleting}
        className="focus-ring flex items-center gap-2 rounded-[var(--glass-radius-md)] px-4 py-2 glass-button-danger text-red-400 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Trash2 size={16} aria-hidden />
        {deleting ? "Deleting account…" : "Delete account"}
      </button>
      {error && <p className="mt-3 text-sm text-red-400" role="alert">{error}</p>}
    </section>
  );
}

function BrowserActionsSection() {
  const { toast } = useToast();
  const [actions, setActions] = useState<BrowserAction[] | null>(null);
  const [saving, setSaving] = useState(false);
  // On a failed load the editor shows defaults, but Save is off: it would overwrite the user's custom actions.
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    apiFetchSettings()
      .then((s) => setActions(actionsFromSetting(s.browserActions as string | null | undefined)))
      .catch(() => {
        setLoadFailed(true);
        setActions(DEFAULT_BROWSER_ACTIONS);
      });
  }, []);

  if (!actions) return <p className="text-sm text-zinc-400">Loading…</p>;

  const edit = (i: number, patch: Partial<BrowserAction>) => setActions(actions.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  // New actions get a fixed id (action-N); renaming one never changes it.
  const add = () => {
    let n = actions.length + 1;
    while (actions.some((a) => a.id === `action-${n}`)) n++;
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
      const res = await fetch("/api/settings/keys", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ browserActions: JSON.stringify(clean) }),
      });
      if (!res.ok) throw new Error();
      setActions(clean);
      toast("Selection actions saved", "success");
    } catch {
      toast("Couldn't save the selection actions", "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-3">
      <h3 className="text-base font-semibold">Selection actions</h3>
      <p className="text-sm text-zinc-400">
        These show up when you right-click selected text on a page. Write <code className="font-mono">{"{text}"}</code> where the selected text should go.
      </p>
      <ul role="list" className="space-y-3">
        {actions.map((a, i) => (
          <li key={a.id} className="space-y-2 rounded-[var(--glass-radius-md)] border border-zinc-800 p-3">
            <div className="flex items-center gap-2">
              <input
                value={a.title}
                onChange={(e) => edit(i, { title: e.target.value })}
                maxLength={40}
                aria-label={`Title of action ${i + 1}`}
                placeholder="Title"
                className="focus-ring h-8 min-w-0 flex-1 rounded-[var(--glass-radius-md)] bg-transparent px-2 text-sm border border-zinc-700"
              />
              <button
                type="button"
                onClick={() => setActions(actions.filter((_, j) => j !== i))}
                aria-label={`Remove ${a.title || `action ${i + 1}`}`}
                title="Remove"
                className="focus-ring flex h-8 w-8 shrink-0 items-center justify-center glass-button rounded-[var(--glass-radius-md)] text-zinc-400"
              >
                <Trash2 size={14} />
              </button>
            </div>
            <textarea
              value={a.prompt}
              onChange={(e) => edit(i, { prompt: e.target.value })}
              maxLength={2000}
              rows={3}
              aria-label={`Prompt of ${a.title || `action ${i + 1}`}`}
              className="focus-ring w-full rounded-[var(--glass-radius-md)] bg-transparent p-2 text-sm border border-zinc-700"
            />
          </li>
        ))}
      </ul>
      {loadFailed && (
        <p role="alert" className="text-sm text-red-400">
          Couldn&apos;t load your saved actions, so saving is off to keep them safe. Reload the page to try again.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={add}
          disabled={actions.length >= MAX_BROWSER_ACTIONS}
          className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)] disabled:opacity-50"
        >
          <Plus size={14} />
          Add action
        </button>
        <button
          type="button"
          onClick={() => setActions(DEFAULT_BROWSER_ACTIONS)}
          className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-zinc-300 glass-button rounded-[var(--glass-radius-md)]"
        >
          <RotateCcw size={14} />
          Reset to defaults
        </button>
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving || loadFailed}
          className="focus-ring flex h-8 items-center gap-2 px-3 text-sm font-medium text-white glass-button-primary rounded-[var(--glass-radius-md)] disabled:opacity-50"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
          Save actions
        </button>
      </div>
    </div>
  );
}

function DatasetExportSection() {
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
      const res = await fetch(`/api/dataset?${params.toString()}`);
      if (!res.ok) throw new Error("Export failed");
      const blob = await res.blob();
      const ext = format === "sharegpt" ? ".json" : ".jsonl";
      downloadBlob(blob, `vas-dataset${ext}`);
    } catch (e) {
      console.error("Dataset export error:", e);
      alert("Export failed. Check console for details.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-zinc-300 mb-1">Format</label>
          <select
            value={format}
            onChange={(e) => setFormat(e.target.value as "sharegpt" | "jsonl")}
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          >
            <option value="sharegpt">ShareGPT (Axolotl/LLaMA-Factory)</option>
            <option value="jsonl">JSONL (simple)</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-zinc-300 mb-1">Min Rating</label>
          <select
            value={minRating}
            onChange={(e) => setMinRating(e.target.value)}
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          >
            <option value="1">Thumbs up only</option>
            <option value="-1">All rated (thumbs up & down)</option>
          </select>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-medium text-zinc-300 mb-1">
            Model filter <span className="text-zinc-500">(optional)</span>
          </label>
          <input
            type="text"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            placeholder="e.g. ollama/qwen3.5"
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-zinc-300 mb-1">Max entries</label>
          <input
            type="number"
            min={1}
            max={10000}
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
            className="w-full glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm"
          />
        </div>
      </div>
      <button
        onClick={handleExport}
        disabled={exporting}
        className="flex items-center gap-2 glass-button-primary text-white rounded-[var(--glass-radius-md)] px-4 py-2 text-sm disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <Database size={16} />
        {exporting ? "Exporting..." : "Export Dataset"}
      </button>
      <p className="text-xs text-zinc-500">
        Only messages with thumbs up/down ratings are included. Use the thumbs
        buttons on assistant messages to rate them first.
      </p>
    </div>
  );
}
