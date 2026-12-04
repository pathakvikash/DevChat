"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { chromeAiEntry, prepareChromeAi, probeChromeAi, type ChromeAiState } from "@/lib/chromeAi";
import { useBrowserBridge } from "@/lib/browserBridge";
import type { ModelInfo } from "@/app/components/conversation/types";

type Store = { state: ChromeAiState; progress: number | null };
let store: Store = { state: "checking", progress: null };
const SERVER: Store = store;
const subscribers = new Set<() => void>();
const publish = (next: Partial<Store>) => {
  store = { ...store, ...next };
  subscribers.forEach((f) => f());
};

export const chromeAiSnapshot = (): Store => store;

/** Asks Chrome again. Safe to call often: it only reads availability. */
export async function checkChromeAi(): Promise<ChromeAiState> {
  const state = await probeChromeAi();
  publish({ state, ...(state === "downloading" ? {} : { progress: null }) });
  return state;
}

let preparing = false;
/** Starts the model download. Call it from a click (Chrome needs the user activation); progress shows in the picker. */
export async function prepareChromeAiModel(): Promise<void> {
  if (preparing || store.state !== "downloadable") return;
  preparing = true;
  publish({ state: "downloading", progress: 0 });
  try {
    await prepareChromeAi((progress) => publish({ progress }));
  } catch {
    // refused or failed: the re-check below says where it stands
  } finally {
    preparing = false;
    await checkChromeAi();
  }
}

/** Reports download progress of a model download started by a send. */
export const setChromeAiProgress = (progress: number) => publish({ state: "downloading", progress });

function subscribe(f: () => void) {
  subscribers.add(f);
  return () => void subscribers.delete(f);
}

/** The picker entry for Gemini Nano (empty until Chrome has answered). Probes on mount and when the tab regains focus. */
export function useChromeAiModels(): ModelInfo[] {
  const s = useSyncExternalStore(subscribe, () => store, () => SERVER);
  const { connected: inPanel, version } = useBrowserBridge();
  useEffect(() => {
    void checkChromeAi();
    const onFocus = () => void checkChromeAi();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  return useMemo(() => (s.state === "checking" ? [] : [chromeAiEntry(s.state, { inPanel, extensionVersion: version, progress: s.progress })]), [s, inPanel, version]);
}
