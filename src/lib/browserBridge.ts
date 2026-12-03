"use client";

// Talks to the Orrery Chrome extension's side panel (the parent window) over postMessage. Protocol: docs/design/browser-extension.md.
import { useSyncExternalStore } from "react";
import { parseBrowserTab, type BrowserAction } from "@/lib/browserExtension";

const NS = "orrery-ext";
const V = 1;
const CALL_TIMEOUT_MS = 120_000; // long enough for the user to answer an approval bar
const EXT_FLAG = "vas:ext";

export interface BrowserTab {
  id?: number;
  title: string;
  url: string;
}

export interface BrowserActionEvent {
  actionId: string;
  text: string;
}

interface Snapshot {
  connected: boolean;
  tab: BrowserTab | null;
  /** The connector's manifest version from `ready`; null when it did not say (a pre-0.2.0 copy). */
  version: string | null;
}

/** Ext mode: `?ext=1` was seen (kept for the frame's life in sessionStorage) and the page is inside a frame. */
export function isExtMode(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (new URLSearchParams(window.location.search).get("ext") === "1") sessionStorage.setItem(EXT_FLAG, "1");
    return sessionStorage.getItem(EXT_FLAG) === "1" && window.parent !== window;
  } catch {
    return false;
  }
}

let snapshot: Snapshot = { connected: false, tab: null, version: null };
const SERVER_SNAPSHOT: Snapshot = snapshot;
const stateListeners = new Set<() => void>();
const actionListeners = new Set<(e: BrowserActionEvent) => void>();
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
let parentOrigin: string | null = null;
let nextId = 1;
let started = false;
let lastActions: BrowserAction[] | null = null;
/** The latest action that arrived while no listener was registered; the first listener to register gets it. */
let heldAction: { e: BrowserActionEvent; at: number } | null = null;
const HELD_ACTION_MAX_MS = 60_000;

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  stateListeners.forEach((l) => l());
}

function post(msg: Record<string, unknown>) {
  if (!parentOrigin) return;
  window.parent.postMessage({ ns: NS, v: V, ...msg }, parentOrigin);
}

function onMessage(event: MessageEvent) {
  const d = event.data as Record<string, unknown> | null;
  if (!d || typeof d !== "object" || d.ns !== NS || d.v !== V || typeof d.type !== "string") return;
  if (event.source !== window.parent || !event.origin.startsWith("chrome-extension://")) return;
  // After `ready` only the origin that sent it is trusted.
  if (parentOrigin && event.origin !== parentOrigin) return;

  switch (d.type) {
    case "ready":
      if (parentOrigin) return;
      parentOrigin = event.origin;
      set({ connected: true, tab: null, version: typeof d.version === "string" ? d.version.slice(0, 20) : null });
      if (lastActions) post({ type: "actions", actions: lastActions });
      postTheme();
      themeWatch ??= new MutationObserver(postTheme);
      themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
      return;
    case "tab-info":
      if (parentOrigin) set({ tab: parseBrowserTab(d.tab) });
      return;
    case "action":
      if (parentOrigin && typeof d.actionId === "string" && typeof d.text === "string") {
        const e: BrowserActionEvent = { actionId: d.actionId, text: d.text };
        if (actionListeners.size) actionListeners.forEach((l) => l(e));
        else heldAction = { e, at: Date.now() };
      }
      return;
    case "result": {
      if (!parentOrigin || typeof d.id !== "number") return;
      const p = pending.get(d.id);
      if (!p) return;
      pending.delete(d.id);
      clearTimeout(p.timer);
      if (d.ok === true) p.resolve(d.value);
      else p.reject(new Error(typeof d.error === "string" ? d.error : "The browser panel reported an error."));
    }
  }
}

/** Tells the connector which theme Orrery shows, so its own header and bars match. Sent after `ready` and on every change. */
function postTheme() {
  const t = document.documentElement.getAttribute("data-theme");
  if (t === "dark" || t === "light") post({ type: "theme", theme: t });
}
let themeWatch: MutationObserver | null = null;

/** Starts listening and says hello. Safe to call more than once; does nothing outside ext mode. */
export function startBrowserBridge() {
  if (started || !isExtMode()) return;
  started = true;
  window.addEventListener("message", onMessage);
  // The parent's origin is not known yet, so this one data-free message goes to "*"; `ready` tells us who answered.
  window.parent.postMessage({ ns: NS, v: V, type: "hello" }, "*");
}

/** Calls a panel method (readPage, listTabs, screenshot). Rejects after 120 s or when the panel says no. */
export function callBrowser<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  if (!parentOrigin) return Promise.reject(new Error("The Orrery browser panel is not connected."));
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`The browser panel did not answer ${method} within ${CALL_TIMEOUT_MS / 1000} seconds.`));
    }, CALL_TIMEOUT_MS);
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
    post({ type: "call", id, method, params });
  });
}

/** Tells the connector the current selection actions (it rebuilds its right-click menu). Re-sent after a reconnect. */
export function sendBrowserActions(actions: BrowserAction[]) {
  lastActions = actions;
  post({ type: "actions", actions });
}

export function onBrowserAction(listener: (e: BrowserActionEvent) => void): () => void {
  actionListeners.add(listener);
  if (heldAction) {
    const held = heldAction;
    heldAction = null;
    // A selection from a minute ago is not what the user wants sent now.
    if (Date.now() - held.at <= HELD_ACTION_MAX_MS) listener(held.e);
  }
  return () => actionListeners.delete(listener);
}

function subscribe(l: () => void) {
  stateListeners.add(l);
  startBrowserBridge();
  return () => stateListeners.delete(l);
}

/** `{connected, tab}` for components; the first use starts the bridge. */
export function useBrowserBridge(): Snapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => SERVER_SNAPSHOT);
}

/** The tab now, for code that runs outside render (a request body). */
export const getBrowserState = (): Snapshot => snapshot;
