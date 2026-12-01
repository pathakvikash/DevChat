"use client";

import { useEffect, useState } from "react";
import { parseUseCases, startersFor } from "@/lib/firstRun";

const BASE = "/api/settings/keys";

/** Server-side settings: provider keys come back masked, named by `PROVIDERS[].settingKey`.
 *  `envProviders` lists ids already configured by the deployment's env vars. */
export interface SettingsData {
  [key: string]: string | null | string[] | boolean | undefined;
  defaultModel: string | null;
  searchProvider: string | null;
  customInstructions: string | null;
  answerStyle?: string | null;
  envProviders?: string[];
  /** Setting keys whose saved value no longer decrypts; saving again overwrites them. */
  unreadable?: string[];
  /** Server runs on this machine, so it can scan local tool configs for keys. */
  detectionAvailable?: boolean;
}

export async function fetchSettings(): Promise<SettingsData> {
  const res = await fetch(BASE);
  if (!res.ok) throw new Error("Failed to fetch settings");
  return res.json();
}

/** Resolves with the keys the server stored (it skips values it rejects); throws when the request fails. */
export async function saveSettings(payload: Record<string, string | boolean>): Promise<string[] | undefined> {
  const res = await fetch(BASE, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Failed to save settings");
  const { updated } = await res.json().catch(() => ({ updated: undefined }));
  return updated;
}

const SIGNUP_FROM_KEY = "orrery:signup-from"; // written by SignInLink on public pages

/** Saves the public page the visitor signed in from (the server keeps only the first one) and forgets it, saved or not. */
export function sendSignupSource() {
  try {
    const v = sessionStorage.getItem(SIGNUP_FROM_KEY);
    if (v === null) return;
    sessionStorage.removeItem(SIGNUP_FROM_KEY);
    saveSettings({ signupSource: v }).catch(() => {});
  } catch {}
}

export async function deleteSettings(keys: string[]): Promise<void> {
  const body: Record<string, boolean> = {};
  for (const k of keys) body[k] = true;
  await fetch(BASE, {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export interface DetectedProvider {
  providerId: string;
  label: string;
  source: string;
  maskedKey: string;
}

export interface ToolReportInfo {
  tool: string;
  status: "keys" | "oauth" | "none" | "absent";
  detail: string;
}

/** Scan this machine for API keys other tools store. Read-only; saves nothing. */
export async function detectProviders(): Promise<{
  candidates: DetectedProvider[];
  report: ToolReportInfo[];
}> {
  const res = await fetch("/api/providers/detect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Detection failed");
  const data = await res.json();
  return { candidates: data.candidates || [], report: data.report || [] };
}

/** Save the chosen detected keys into this user's settings. */
export async function importDetectedProviders(
  items: Array<{ providerId: string; source: string }>,
): Promise<string[]> {
  const res = await fetch("/api/providers/detect", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ import: items }),
  });
  if (!res.ok) throw new Error("Import failed");
  return (await res.json()).imported || [];
}

export interface PairingInfo {
  code: string;
  command: string;
  scriptUrl: string;
  expiresInSeconds: number;
}

/** Mint a one-time pairing code for "connect this computer" on hosted deployments. */
export async function startPairing(): Promise<PairingInfo> {
  const res = await fetch("/api/providers/pair", { method: "POST" });
  if (!res.ok) throw new Error("Could not start pairing");
  return res.json();
}

export interface Profile {
  name: string;
  starters: string[];
  /** No setup finished and no chats yet (see docs/design/first-run.md). */
  needsFirstRun: boolean;
}

// One fetch per page life. Personalization and /start call forgetProfile() after saving.
let cached: Promise<Profile> | null = null;
let cachedValue: Profile | null = null;

export function forgetProfile() {
  cached = null;
  cachedValue = null;
}

/** The profile (light route: no provider keys are decrypted). Shared by every caller until forgetProfile(). */
export function fetchProfile(): Promise<Profile> {
  cached ??= fetch("/api/profile", { signal: AbortSignal.timeout(8000) }) // a request that never settles must not leave the home hidden
    .then((res) => {
      if (!res.ok) throw new Error("Failed to fetch profile");
      return res.json();
    })
    .then((d) => (cachedValue = { name: typeof d.profileName === "string" ? d.profileName : "", starters: startersFor(parseUseCases(d.useCases)), needsFirstRun: d.needsFirstRun === true }))
    .catch((e) => {
      cached = null;
      throw e;
    });
  return cached;
}

/** The saved first name and starter prompts (empty until loaded, or when unset). `loaded` is true once the answer is in. */
export function useProfile(): Profile & { loaded: boolean } {
  const [p, setP] = useState<Profile | null>(cachedValue);
  useEffect(() => {
    let live = true;
    fetchProfile().then((v) => live && setP(v)).catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return { name: p?.name ?? "", starters: p?.starters ?? [], needsFirstRun: p?.needsFirstRun ?? false, loaded: !!p };
}
