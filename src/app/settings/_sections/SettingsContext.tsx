"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteSettings as apiDeleteSettings,
  fetchSettings as apiFetchSettings,
  saveSettings as apiSaveSettings,
} from "@/app/hooks/useSettingsApi";
import { fetchModelCatalog } from "@/app/hooks/useModelsApi";
import { useToast } from "@/app/components/Toast";
import { DEFAULT_ANSWER_STYLE, parseAnswerStyle, type AnswerStyle } from "@/lib/answerStyle";
import { PROVIDERS } from "@/lib/providers";
import type { ProviderStatus } from "@/lib/models";
import { groupModelsByProvider, type ModelInfo } from "@/app/components/conversation/types";
import { parseDefaultMode, parseUseCases, type DefaultMode, type UseCaseId } from "@/lib/firstRun";
import { actionsFromSetting, DEFAULT_BROWSER_ACTIONS, type BrowserAction } from "@/lib/browserExtension";

export interface Analytics {
  totalConversations: number;
  totalMessages: number;
  totalTokens: number;
  modelUsage: Record<string, number>;
  estimatedCost: number;
}

export interface SettingsData extends Record<string, unknown> {
  defaultModel?: string | null;
  answerStyle?: string | null;
  envProviders?: string[];
  unreadable?: string[];
  detectionAvailable?: boolean;
}

const LOCAL_KEYS = { autoCompressThreshold: "vas:settings:auto_compress_threshold" } as const;
const defaultBaseUrls = () =>
  Object.fromEntries(PROVIDERS.filter((p) => p.baseUrlSettingKey).map((p) => [p.id, p.baseUrl ?? ""]));

interface SettingsContextValue {
  settings: SettingsData;
  settingsLoading: boolean;
  settingsLoadFailed: boolean;
  profileName: string;
  setProfileName: (value: string) => void;
  useCases: UseCaseId[];
  setUseCases: (value: UseCaseId[]) => void;
  defaultMode: DefaultMode;
  setDefaultMode: (value: DefaultMode) => void;
  browserActions: BrowserAction[];
  setBrowserActions: (value: BrowserAction[]) => void;
  keyDisplay: Record<string, string | null>;
  envProviders: string[];
  unreadable: string[];
  detectionAvailable: boolean;
  editingKey: string | null;
  setEditingKey: (value: string | null) => void;
  keyDraft: string;
  setKeyDraft: (value: string) => void;
  defaultModel: string;
  setDefaultModel: (value: string) => void;
  answerStyle: AnswerStyle;
  setAnswerStyle: (value: AnswerStyle) => void;
  autoCompressThreshold: number;
  setAutoCompressThreshold: (value: number) => void;
  baseUrls: Record<string, string>;
  setBaseUrls: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  savedBaseUrls: Record<string, string>;
  setSavedBaseUrls: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  providerStatus: ProviderStatus[];
  modelsList: ModelInfo[];
  modelGroups: ReturnType<typeof groupModelsByProvider>;
  cliReady: ProviderStatus[];
  analytics: Analytics | null;
  analyticsLoading: boolean;
  saved: boolean;
  saving: boolean;
  markSaved: () => void;
  refreshSettings: () => Promise<void>;
  refreshModels: () => Promise<void>;
  refreshAnalytics: () => Promise<void>;
  save: (editingKey?: string | null, keyDraft?: string) => Promise<boolean>;
  clearSettings: () => Promise<void>;
}

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const { toast } = useToast();
  const [settings, setSettings] = useState<SettingsData>({});
  const [settingsLoading, setSettingsLoading] = useState(true);
  const [settingsLoadFailed, setSettingsLoadFailed] = useState(false);
  const [profileName, setProfileName] = useState("");
  const [useCases, setUseCases] = useState<UseCaseId[]>([]);
  const [defaultMode, setDefaultMode] = useState<DefaultMode>("chat");
  const [browserActions, setBrowserActions] = useState<BrowserAction[]>(DEFAULT_BROWSER_ACTIONS);
  const [keyDisplay, setKeyDisplay] = useState<Record<string, string | null>>({});
  const [envProviders, setEnvProviders] = useState<string[]>([]);
  const [unreadable, setUnreadable] = useState<string[]>([]);
  const [detectionAvailable, setDetectionAvailable] = useState(false);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [keyDraft, setKeyDraft] = useState("");
  const [defaultModel, setDefaultModel] = useState("");
  const [answerStyle, setAnswerStyle] = useState<AnswerStyle>(DEFAULT_ANSWER_STYLE);
  const [autoCompressThreshold, setAutoCompressThreshold] = useState(85);
  const [baseUrls, setBaseUrls] = useState<Record<string, string>>(defaultBaseUrls);
  const [savedBaseUrls, setSavedBaseUrls] = useState<Record<string, string>>({});
  const [providerStatus, setProviderStatus] = useState<ProviderStatus[]>([]);
  const [modelsList, setModelsList] = useState<ModelInfo[]>([]);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(true);
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const initialLoadStarted = useRef(false);

  const refreshSettings = useCallback(async () => {
    try {
      const data = await apiFetchSettings();
      const display: Record<string, string | null> = {};
      for (const provider of PROVIDERS) display[provider.id] = (data[provider.settingKey] as string | null) ?? null;
      setSettings(data);
      setSettingsLoadFailed(false);
      setProfileName(typeof data.profileName === "string" ? data.profileName : "");
      setUseCases(parseUseCases(data.useCases));
      setDefaultMode(parseDefaultMode(data.defaultMode as string | null) ?? "chat");
      setBrowserActions(actionsFromSetting(data.browserActions as string | null | undefined));
      setKeyDisplay(display);
      setEnvProviders(data.envProviders ?? []);
      setUnreadable(data.unreadable ?? []);
      setDetectionAvailable(!!data.detectionAvailable);
      const defaults = defaultBaseUrls();
      const drafts: Record<string, string> = {};
      const saved: Record<string, string> = {};
      for (const provider of PROVIDERS) {
        if (!provider.baseUrlSettingKey) continue;
        saved[provider.id] = (data[provider.baseUrlSettingKey] as string | null) ?? "";
        drafts[provider.id] = saved[provider.id] || defaults[provider.id];
      }
      setBaseUrls(drafts);
      setSavedBaseUrls(saved);
      setDefaultModel(data.defaultModel || "");
      setAnswerStyle(parseAnswerStyle(data.answerStyle));
    } catch (error) {
      setSettingsLoadFailed(true);
      setBrowserActions(DEFAULT_BROWSER_ACTIONS);
      console.error("Failed to fetch settings:", error);
    } finally {
      setSettingsLoading(false);
    }
    if (typeof window !== "undefined") {
      setAutoCompressThreshold(parseInt(localStorage.getItem(LOCAL_KEYS.autoCompressThreshold) || "85", 10));
    }
  }, []);

  const refreshModels = useCallback(async () => {
    try {
      const { models, providers } = await fetchModelCatalog();
      setModelsList(models);
      setProviderStatus(providers);
    } catch (error) {
      console.error("Failed to fetch models:", error);
    }
  }, []);

  const refreshAnalytics = useCallback(async () => {
    try {
      const response = await fetch("/api/analytics");
      if (response.ok) setAnalytics(await response.json());
    } catch (error) {
      console.error("Failed to fetch analytics:", error);
    } finally {
      setAnalyticsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (initialLoadStarted.current) return;
    initialLoadStarted.current = true;
    void refreshSettings();
    void refreshModels();
    void refreshAnalytics();
  }, [refreshAnalytics, refreshModels, refreshSettings]);

  useEffect(() => {
    if (!saved) return;
    const timer = setTimeout(() => setSaved(false), 3000);
    return () => clearTimeout(timer);
  }, [saved]);

  async function save() {
    setSaving(true);
    const payload: Record<string, string> = {};
    const editing = PROVIDERS.find((provider) => provider.id === editingKey);
    if (editing && keyDraft.trim()) payload[editing.settingKey] = keyDraft.trim();
    for (const provider of PROVIDERS) {
      if (!provider.baseUrlSettingKey) continue;
      const base = (baseUrls[provider.id] ?? "").trim();
      if (base && base !== provider.baseUrl) payload[provider.baseUrlSettingKey] = base;
      else if (savedBaseUrls[provider.id]) await apiDeleteSettings([provider.baseUrlSettingKey]);
    }
    payload.defaultModel = defaultModel;
    payload.answerStyle = answerStyle;
    try {
      await apiSaveSettings(payload);
    } catch {
      setSaving(false);
      toast("Couldn't save settings. Try again.", "error");
      return false;
    }
    localStorage.setItem(LOCAL_KEYS.autoCompressThreshold, String(autoCompressThreshold));
    setEditingKey(null);
    setKeyDraft("");
    setSaving(false);
    setSaved(true);
    await refreshSettings();
    await refreshModels();
    return true;
  }

  async function clearSettings() {
    const toRemove: string[] = [];
    for (const provider of PROVIDERS) if (keyDisplay[provider.id]) toRemove.push(provider.settingKey);
    for (const provider of PROVIDERS) {
      if (provider.baseUrlSettingKey && savedBaseUrls[provider.id]) toRemove.push(provider.baseUrlSettingKey);
    }
    if (defaultModel) toRemove.push("defaultModel");
    toRemove.push("answerStyle");
    if (toRemove.length > 0) await apiDeleteSettings(toRemove);
    setKeyDisplay({});
    setKeyDraft("");
    setEditingKey(null);
    setBaseUrls(defaultBaseUrls());
    setSavedBaseUrls({});
    setDefaultModel("");
    setAnswerStyle(DEFAULT_ANSWER_STYLE);
    setAutoCompressThreshold(85);
    localStorage.removeItem(LOCAL_KEYS.autoCompressThreshold);
    setSaved(true);
  }

  const modelGroups = useMemo(() => groupModelsByProvider(modelsList), [modelsList]);
  const cliReady = useMemo(() => providerStatus.filter((status) => status.kind === "cli" && status.configured), [providerStatus]);
  const value: SettingsContextValue = {
    settings, settingsLoading, settingsLoadFailed, profileName, setProfileName, useCases, setUseCases, defaultMode,
    setDefaultMode, browserActions, setBrowserActions, keyDisplay, envProviders, unreadable, detectionAvailable, editingKey, setEditingKey, keyDraft,
    setKeyDraft, defaultModel, setDefaultModel,
    answerStyle, setAnswerStyle, autoCompressThreshold, setAutoCompressThreshold, baseUrls, setBaseUrls,
    savedBaseUrls, setSavedBaseUrls, providerStatus, modelsList, modelGroups, cliReady, analytics,
    analyticsLoading, saved, saving, markSaved: () => setSaved(true), refreshSettings, refreshModels, refreshAnalytics, save, clearSettings,
  };
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const value = useContext(SettingsContext);
  if (!value) throw new Error("useSettings must be used within SettingsProvider");
  return value;
}
