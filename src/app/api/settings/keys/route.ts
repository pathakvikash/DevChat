import { NextRequest, NextResponse } from "next/server";
import { getSettingsKey, getSettingsKeys, setSettingsKey, deleteSettingsKey, maskKey } from "@/lib/settings";
import { PROVIDERS } from "@/lib/providers";
import { detectionAvailable } from "@/lib/providerDetect";
import { requireUserId } from "@/lib/auth";
import { ANSWER_STYLES } from "@/lib/answerStyle";
import { cleanDefaultMode, cleanName, cleanUseCases } from "@/lib/firstRun";
import { parseBrowserActions } from "@/lib/browserExtension";
import { cleanSignupSource } from "@/lib/site";
import { canUseHostTools, hostToolsReason } from "@/lib/hostAccess";

const PROVIDER_KEYS = PROVIDERS.flatMap((p) =>
  p.baseUrlSettingKey ? [p.settingKey, p.baseUrlSettingKey] : [p.settingKey],
);

const ALL_KEYS = [...PROVIDER_KEYS, "defaultModel", "searchProvider", "customInstructions", "answerStyle", "browserActions", "profileName", "useCases", "defaultMode", "onboardedAt", "signupSource"];
// Values the server checks before storing (null = rejected, the key is skipped).
const CLEAN: Record<string, (v: unknown) => string | null> = { profileName: cleanName, useCases: cleanUseCases, defaultMode: cleanDefaultMode, signupSource: cleanSignupSource };

function isSecret(name: string) {
  return name.endsWith("ApiKey");
}

export async function GET() {
  const userId = await requireUserId();
  const unreadable: string[] = [];
  const saved = await getSettingsKeys(userId, ALL_KEYS, unreadable);
  const keys: Record<string, string | null | string[] | boolean> = {};
  for (const name of ALL_KEYS) {
    const raw = saved[name];
    keys[name] = raw ? (isSecret(name) ? maskKey(raw) : raw) : null;
  }
  keys.unreadable = unreadable;
  // Providers already usable through the server's env vars, so the UI can
  // say "configured by this deployment" instead of "not configured".
  keys.envProviders = PROVIDERS.filter(
    (p) => process.env[p.envKey] || (p.envBaseUrl && process.env[p.envBaseUrl]),
  ).map((p) => p.id);
  const why = await hostToolsReason(userId);
  keys.hostTools = why === null;
  keys.hostToolsReason = why;
  keys.detectionAvailable = detectionAvailable() && (await canUseHostTools(userId));
  return NextResponse.json(keys);
}

export async function PUT(req: NextRequest) {
  const userId = await requireUserId();
  const body = await req.json();
  const updated: string[] = [];
  if (typeof body.browserActions === "string") {
    let clean: unknown = null;
    try {
      if (body.browserActions.length <= 40000) clean = parseBrowserActions(JSON.parse(body.browserActions));
    } catch {}
    if (!clean) return NextResponse.json({ error: "Invalid selection actions" }, { status: 400 });
    body.browserActions = JSON.stringify(clean);
  }
  for (const name of ALL_KEYS) {
    if (name === "answerStyle" && !(ANSWER_STYLES as readonly string[]).includes(body[name])) continue;
    // Write-once: the first page a user signed up from stays, whatever page they sign in from later.
    if (name === "signupSource" && (await getSettingsKey(userId, name))) continue;
    // The server stamps onboardedAt itself when the client says it finished; a client date is never stored.
    const value = name === "onboardedAt" ? (body.onboarded === true ? new Date().toISOString() : null) : CLEAN[name] ? CLEAN[name](body[name]) : body[name];
    if (typeof value === "string") {
      await setSettingsKey(userId, name, value);
      updated.push(name);
    }
  }
  return NextResponse.json({ ok: true, updated });
}

export async function DELETE(req: NextRequest) {
  const userId = await requireUserId();
  const body = await req.json();
  const removed: string[] = [];
  for (const name of ALL_KEYS) {
    if (body[name] || body.all) {
      await deleteSettingsKey(userId, name);
      removed.push(name);
    }
  }
  return NextResponse.json({ ok: true, removed });
}
