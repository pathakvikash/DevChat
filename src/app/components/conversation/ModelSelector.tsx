"use client";

import { useState, useMemo, useRef, useEffect, useLayoutEffect, useCallback } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ChevronDown, ChevronRight, RotateCcw, Loader2, Settings, Wrench, Eye, Brain, Search, Copy, Check, Info } from "lucide-react";
import { formatContext } from "@/lib/utils/messageParts";
import AsyncButton from "../ui/AsyncButton";
import { useResource } from "@/app/hooks/useResource";
import { fetchModels as apiFetchModels, fetchModelUsage } from "@/app/hooks/useModelsApi";
import { ModelInfo, groupModelsByProvider } from "./types";
import { useBridge } from "@/app/hooks/useBridge";
import { useFolders } from "@/app/hooks/useFolders";
import { bridgeDisabledReason } from "@/lib/bridge/client";
import { isBridgeLocalModel, isChromeAiModel } from "@/lib/bridge/constants";
import { prepareChromeAiModel, useChromeAiModels } from "@/app/hooks/useChromeAi";
import { BrandIcon } from "../BrandIcon";
import { providerBrand } from "@/lib/brandIcons";

interface ModelSelectorProps {
  currentModel: string;
  onModelChange: (modelId: string) => void;
  onOpenSettings?: () => void;
  disabled?: boolean;
  size?: "default" | "sm";
  /** Models to leave out of the list. */
  exclude?: (m: ModelInfo) => boolean;
  /** Opens the list in a portal, fixed to the viewport next to the trigger, so a scrolling or clipping parent (a drawer) cannot cut it off. */
  floating?: boolean;
}

const PANEL_W = 288; // w-72
const EDGE = 8;
const RECENT_KEY = "vas:recent-models";
const RECENT_MAX = 3;
const BRIDGE_COMMAND = "npm run bridge";
type Place = { left: number; top?: number; bottom?: number; maxHeight: number };

/** Section order: Claude / Anthropic, OpenAI, Gemini, OpenRouter, NVIDIA, local runners, then anything else. */
const SOURCE_ORDER = ["claude", "anthropic", "openai", "googlegemini", "openrouter", "nvidia", "ollama", "lmstudio"];
const sourceRank = (provider: string) => {
  const i = SOURCE_ORDER.indexOf(providerBrand(provider));
  return i === -1 ? SOURCE_ORDER.length : i;
};

const isLocal = (m: ModelInfo) => isBridgeLocalModel(m.id) || isChromeAiModel(m.id) || /ollama|lm ?studio/i.test(m.provider);
const isFree = (m: ModelInfo) => /:free$/.test(m.id) || /\bfree\b/i.test(m.name);

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function rememberRecent(id: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([id, ...readRecent().filter((x) => x !== id)].slice(0, 10)));
  } catch {
    // storage blocked: recents just stay as the usage counts say
  }
}

/** The facts that used to crowd each row, shown when the (i) button is hovered or focused. */
function detailsText(m: ModelInfo): string {
  const bits = [m.id];
  if (m.contextWindow) bits.push(`${formatContext(m.contextWindow)} context`);
  const caps = [m.supportsTools && "tools", m.supportsVision && "vision", m.supportsThinking && "thinking"].filter(Boolean);
  if (caps.length) bits.push(`Supports ${caps.join(", ")}`);
  if (m.usageCount) bits.push(`${m.usageCount} ${m.usageCount === 1 ? "chat" : "chats"}`);
  if (m.viaBridge) bits.push("Runs through the local bridge");
  if (m.hint) bits.push(m.hint);
  return bits.join(" · ");
}

export default function ModelSelector({
  currentModel,
  onModelChange,
  onOpenSettings,
  disabled = false,
  size = "default",
  exclude,
  floating = false,
}: ModelSelectorProps) {
  const [showDropdown, setShowDropdown] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [recentIds, setRecentIds] = useState<string[]>([]);
  const [copied, setCopied] = useState(false);
  const [sheet, setSheet] = useState(false); // < 640px: a bottom sheet instead of a dropdown
  const containerRef = useRef<HTMLDivElement>(null);
  const selectedRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [place, setPlace] = useState<Place | null>(null);

  useEffect(() => {
    const mq = window.matchMedia("(max-width: 639px)");
    const sync = () => setSheet(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const scrollToSelected = useCallback(() => {
    requestAnimationFrame(() => {
      selectedRef.current?.scrollIntoView({ block: "nearest" });
    });
  }, []);

  useEffect(() => {
    if (showDropdown) scrollToSelected();
  }, [showDropdown, scrollToSelected]);

  // Search is focused as soon as the panel is visible (a floating panel stays hidden until it is placed).
  useEffect(() => {
    if (!showDropdown || (floating && !sheet && !place)) return;
    if (panelRef.current?.contains(document.activeElement)) return;
    searchRef.current?.focus({ preventScroll: true });
  }, [showDropdown, floating, sheet, place]);

  useEffect(() => {
    if (!showDropdown) return;
    function handleClick(e: MouseEvent) {
      const t = e.target as Node;
      if (containerRef.current && !containerRef.current.contains(t) && !panelRef.current?.contains(t)) {
        setShowDropdown(false);
      }
    }
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, [showDropdown]);

  // Floating: left-aligned to the trigger, kept 8px inside the viewport, below it if the list fits (else the roomier side), height capped to that side.
  const placePanel = useCallback(() => {
    const trigger = containerRef.current?.querySelector("button");
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const r = trigger.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    panel.style.maxHeight = "";
    const natural = panel.offsetHeight;
    const below = vh - r.bottom - EDGE - 4;
    const above = r.top - EDGE - 4;
    const down = below >= natural || below >= above;
    setPlace({
      left: Math.max(EDGE, Math.min(r.left, vw - PANEL_W - EDGE)),
      ...(down ? { top: r.bottom + 4 } : { bottom: vh - r.top + 4 }),
      maxHeight: Math.max(120, down ? below : above),
    });
  }, []);

  useLayoutEffect(() => {
    if (!floating || sheet || !showDropdown) return;
    placePanel();
    const onScroll = (e: Event) => {
      if (!panelRef.current?.contains(e.target as Node)) placePanel();
    };
    window.addEventListener("resize", placePanel);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("resize", placePanel);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [floating, sheet, showDropdown, placePanel, expanded, query]);

  const {
    data: modelsData,
    loading,
    refetch: refreshModels,
  } = useResource<ModelInfo[]>(
    async () => {
      const [models, { usage }] = await Promise.all([
        apiFetchModels(),
        fetchModelUsage(),
      ]);

      return models.map((m) => ({ ...m, usageCount: usage[m.id] || 0 }));
    },
    [],
    { onError: (e) => console.error("Failed to load models:", e) },
  );
  // Deployed with a bridge token stored: the bridge's models join the list, disabled while it cannot be reached.
  const bridge = useBridge();
  // Reads the folder answer (and fetches it) only when a bridge token is stored: no /api/folders call for everyone else.
  const { noHostTools } = useFolders(bridge.hasToken, { bridge: true });
  // Claude Code models only when the server cannot run them itself; local Ollama / LM Studio models whenever the server
  // does not list them (the de-duplication below), so a local Orrery that sees its own Ollama shows one entry, not two.
  const bridgeModels: ModelInfo[] = bridge.hasToken
    ? bridge.models
        .filter((m) => (isBridgeLocalModel(m.id) ? true : noHostTools === true))
        .map((m) => ({
          ...m,
          viaBridge: true,
          supportsTools: m.supportsTools ?? true,
          ...(isBridgeLocalModel(m.id) ? { supportsVision: false } : {}),
          // Without `claude` the bridge still serves local models; only the claude-code entries stay disabled.
          disabledReason: bridgeDisabledReason(m.id, bridge.status, bridge.protocol) ?? undefined,
        }))
    : [];
  // Chrome's built-in Gemini Nano runs in this page, so it is listed here and not by the server or the bridge.
  const chromeModels = useChromeAiModels();
  const models = [...(modelsData ?? []), ...bridgeModels.filter((b) => !modelsData?.some((m) => m.id === b.id)), ...chromeModels].filter((m) => !exclude?.(m));

  const currentModelInfo = models.find((m) => m.id === currentModel);
  const currentModelName = currentModelInfo?.name || currentModel;

  const q = query.trim().toLowerCase();
  const searching = q !== "";

  // Up to three: the ones picked most recently here, then the most used. Not shown while searching.
  const recent = useMemo(() => {
    if (searching) return [];
    const byId = new Map(models.map((m) => [m.id, m]));
    const picked = recentIds.map((id) => byId.get(id)).filter((m): m is ModelInfo => !!m);
    const used = models.filter((m) => (m.usageCount || 0) > 0 && !picked.includes(m)).sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0));
    return [...picked, ...used].slice(0, RECENT_MAX);
  }, [models, recentIds, searching]);

  // One section per source. A model listed under Recent is not repeated in its section.
  const sections = useMemo(() => {
    const inRecent = new Set(recent.map((m) => m.id));
    return groupModelsByProvider(models)
      .map((g) => ({
        provider: g.provider,
        total: g.models.length,
        needsBridge: g.models.some((m) => m.viaBridge && m.disabledReason),
        reason: g.models.find((m) => m.viaBridge && m.disabledReason)?.disabledReason,
        // A disabled entry that is not a bridge one (Gemini Nano) says why, in one line.
        otherReason: g.models.find((m) => !m.viaBridge && m.disabledReason)?.disabledReason,
        models: g.models
          .filter((m) => !inRecent.has(m.id) && (!searching || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q)))
          .sort((a, b) => (b.usageCount || 0) - (a.usageCount || 0)),
      }))
      .filter((s) => !searching || s.models.length > 0)
      .sort((a, b) => sourceRank(a.provider) - sourceRank(b.provider));
  }, [models, recent, searching, q]);

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(BRIDGE_COMMAND);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked: the command stays visible in the Settings page
    }
  };

  const pick = (id: string) => {
    rememberRecent(id);
    // The click is the user activation Chrome wants before it downloads the model.
    if (isChromeAiModel(id)) void prepareChromeAiModel();
    onModelChange(id);
    setShowDropdown(false);
  };

  const close = () => {
    setShowDropdown(false);
    containerRef.current?.querySelector("button")?.focus();
  };

  const onPanelKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    const rows = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>("[data-model-row]:not(:disabled)") ?? []);
    if (e.key === "Enter" && e.target === searchRef.current) {
      e.preventDefault();
      rows[0]?.click();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const i = rows.indexOf(document.activeElement as HTMLButtonElement);
      if (e.key === "ArrowUp" && i <= 0) return searchRef.current?.focus();
      const next = rows[e.key === "ArrowDown" ? Math.min(i + 1, rows.length - 1) : i - 1];
      next?.focus();
      next?.scrollIntoView({ block: "nearest" });
    }
  };

  if (loading) {
    return (
      <div className="relative">
        <button
          disabled
          className="flex items-center gap-2 glass-button text-white rounded-[var(--glass-radius-md)] px-3 py-2 text-sm animate-pulse"
        >
          <div className="flex flex-col items-start">
            <span>Loading...</span>
            <span className="text-xs text-zinc-400">models</span>
          </div>
          <Loader2 size={16} className="animate-spin" />
        </button>
      </div>
    );
  }

  const modelRow = (model: ModelInfo) => (
    <div key={model.id} className="group/row flex flex-wrap items-center hover:bg-[var(--glass-bg-hover)]">
      <button
        data-model-row
        ref={model.id === currentModel ? selectedRef : undefined}
        disabled={!!model.disabledReason}
        onClick={() => pick(model.id)}
        className={`flex h-9 min-w-0 flex-1 items-center gap-1.5 pl-6 pr-1 text-left text-sm focus-visible:bg-[var(--glass-bg-hover)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
          currentModel === model.id ? "bg-[var(--glass-bg-active)]" : ""
        }`}
      >
        <span className="truncate font-medium">{model.name}</span>
        {isFree(model) && <span className="shrink-0 rounded bg-[var(--glass-bg-active)] px-1.5 text-[10px] text-zinc-400">Free</span>}
        {isLocal(model) && <span className="shrink-0 rounded bg-[var(--glass-bg-active)] px-1.5 text-[10px] text-zinc-400">Local</span>}
        {currentModel === model.id && <Check size={14} className="ml-auto shrink-0 text-zinc-300" />}
      </button>
      <button
        aria-label={`Details for ${model.name}`}
        className="peer mr-2 flex h-9 w-7 shrink-0 items-center justify-center text-zinc-500 hover:text-zinc-300 focus-visible:text-zinc-300 focus-visible:outline-none"
      >
        <Info size={13} />
      </button>
      <div data-model-details className="hidden w-full break-words px-6 pb-2 text-[11px] text-zinc-400 peer-hover:block peer-focus:block">
        {detailsText(model)}
      </div>
    </div>
  );

  return (
    <div className="relative" ref={containerRef}>
      <button
        data-model-picker
        title={currentModelName}
        onClick={() => {
          if (disabled) return;
          if (!showDropdown) {
            setQuery("");
            setExpanded({});
            setRecentIds(readRecent());
            if (bridge.hasToken) void bridge.check(5_000);
          }
          setShowDropdown(!showDropdown);
        }}
        disabled={disabled}
        className={`flex items-center gap-2 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm transition disabled:opacity-50 ${
          size === "sm"
            ? "glass-button text-zinc-300"
            : "glass-button text-[var(--foreground)]"
        }`}
      >
        {size === "sm" ? (
          <div className="flex items-center gap-1 max-w-[160px]">
            <span className="chat-model-name text-xs truncate">{currentModelName.split('/').pop()}</span>
            {currentModelInfo?.supportsVision && <Eye size={10} className="text-zinc-500 shrink-0" />}
            <ChevronDown size={12} className="shrink-0 text-zinc-500" />
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <span>{(currentModelInfo?.name || currentModel).split('/').pop()}</span>
            {currentModelInfo?.supportsTools && <Wrench size={13} className="text-zinc-500" />}
            {currentModelInfo?.supportsVision && <Eye size={13} className="text-zinc-500" />}
            {currentModelInfo?.supportsThinking && <Brain size={13} className="text-zinc-500" />}
          </div>
        )}
        {size !== "sm" && <ChevronDown size={16} />}
      </button>
      {showDropdown && (() => {
        const placed = floating && !sheet;
        const panel = (
        <div
          ref={panelRef}
          data-testid="model-picker-panel"
          onKeyDown={onPanelKeyDown}
          style={placed ? { left: place?.left, top: place?.top, bottom: place?.bottom, maxHeight: place?.maxHeight, visibility: place ? "visible" : "hidden" } : undefined}
          className={sheet
            ? "fixed inset-x-0 bottom-0 z-[100] flex max-h-[70vh] w-full flex-col rounded-t-xl glass-panel-strong shadow-lg"
            : placed
              ? "fixed z-[100] w-72 glass-panel-strong rounded-[var(--glass-radius-md)] shadow-lg flex flex-col"
              : `absolute right-0 z-50 w-72 glass-panel-strong rounded-[var(--glass-radius-md)] shadow-lg flex flex-col ${size === "sm" ? "bottom-full mb-2" : "mt-2"}`}
        >
          <div className="flex items-center gap-2 border-b border-[var(--glass-border)] px-3 py-2">
            <Search size={14} className="shrink-0 text-zinc-500" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search models"
              aria-label="Search models"
              className="w-full bg-transparent text-sm outline-none placeholder:text-zinc-500"
            />
          </div>

          <div className={`min-h-0 flex-1 overflow-y-auto ${sheet ? "" : "max-h-80"}`}>
            {models.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-zinc-500">
                No models available. Add an API key in <Link href="/settings/ai" className="underline hover:text-zinc-300">Settings</Link>.
              </div>
            ) : recent.length === 0 && sections.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-zinc-500">No models match &ldquo;{query.trim()}&rdquo;</div>
            ) : (
              <>
                {recent.length > 0 && (
                  <section aria-label="Recent">
                    <div className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-zinc-500">Recent</div>
                    {recent.map(modelRow)}
                  </section>
                )}
                {sections.map((s) => {
                  const open = searching || (expanded[s.provider] ?? s.provider === currentModelInfo?.provider);
                  return (
                    <section key={s.provider} className="border-t border-[var(--glass-border)] first:border-t-0">
                      {/* Nothing left to expand when every model of this source is already under Recent. */}
                      <button
                        aria-expanded={open}
                        disabled={searching || s.models.length === 0}
                        onClick={() => setExpanded((x) => ({ ...x, [s.provider]: !open }))}
                        className="flex h-9 w-full items-center gap-2 px-3 text-left text-xs font-semibold text-zinc-300 hover:bg-[var(--glass-bg-hover)] focus-visible:bg-[var(--glass-bg-hover)] focus-visible:outline-none disabled:hover:bg-transparent"
                      >
                        <ChevronRight size={12} className={`shrink-0 text-zinc-500 transition-transform ${open && s.models.length > 0 ? "rotate-90" : ""}`} />
                        <BrandIcon brand={providerBrand(s.provider)} size={14} />
                        {s.provider}
                        {s.models.length === 0
                          ? <span aria-hidden="true" className="ml-auto text-[10px] font-normal text-zinc-500">in Recent</span>
                          : !open && <span aria-hidden="true" className="ml-auto text-[10px] font-normal text-zinc-500">{s.total} {s.total === 1 ? "model" : "models"}</span>}
                      </button>
                      {s.needsBridge && (open || s.models.length === 0) && (
                        <div data-testid="bridge-picker-notice" title={s.reason} className="flex items-center justify-between gap-2 px-3 pb-1.5 pl-6 text-[11px] text-zinc-400">
                          <span>Start the bridge to use these</span>
                          <button onClick={copyCommand} aria-label="Copy bridge command" className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--glass-bg-hover)] hover:text-zinc-200">
                            {copied ? <Check size={11} /> : <Copy size={11} />}
                            {copied ? "Copied" : "Copy"}
                          </button>
                        </div>
                      )}
                      {s.otherReason && (open || s.models.length === 0) && (
                        <div data-testid="model-picker-reason" className="px-3 pb-1.5 pl-6 text-[11px] text-zinc-400">{s.otherReason}</div>
                      )}
                      {open && s.models.map(modelRow)}
                    </section>
                  );
                })}
              </>
            )}
          </div>

          <div className="flex items-center justify-between border-t border-[var(--glass-border)] px-2 py-1">
            <AsyncButton
              onClick={refreshModels}
              loading={loading}
              loadingText="Refreshing"
              icon={<RotateCcw size={12} />}
              className="!gap-1 !px-2 !py-1 !text-xs text-zinc-400 hover:text-white"
              title="Refresh models"
            >
              Refresh
            </AsyncButton>
            {onOpenSettings && (
              <button
                onClick={() => {
                  onOpenSettings();
                  setShowDropdown(false);
                }}
                className="flex items-center gap-1 rounded px-2 py-1 text-xs text-zinc-400 transition hover:text-zinc-200"
              >
                <Settings size={12} />
                <span>Model Config</span>
              </button>
            )}
          </div>
        </div>
        );
        return sheet
          ? createPortal(<><div className="fixed inset-0 z-[99] bg-black/40" aria-hidden="true" />{panel}</>, document.body)
          : floating ? createPortal(panel, document.body) : panel;
      })()}
    </div>
  );
}
