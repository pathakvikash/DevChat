import { initializeOllamaModels, listModels, type ProviderCreds } from "@/lib/models";
import { rankDefaultModels } from "@/lib/defaultModel";
import { getSettingsKey, SettingsDecryptError } from "@/lib/settings";
import { providerForModel } from "@/lib/providers";
import { resolveProviderCreds } from "@/lib/apiKeys";
import { canUseHostTools } from "@/lib/hostAccess";

export interface ResolveModelCandidatesOptions {
  requestedModel: string | undefined;
  fallbackModel: string | undefined;
  userId: string;
  /** The requested model is the one the server auto-picked for this chat: add the named defaults as fallbacks. */
  autoPicked?: boolean;
}

export type ResolveModelCandidatesResult =
  | { ok: true; model: string; candidateModels: string[]; creds: ProviderCreds; autoPicked: boolean }
  | { ok: false; missingKeyProvider: string };

/** Resolves this user's creds, defaults the model when unrequested, and builds the fallback
 *  chain: primary model, conversation fallback, then VAS_FALLBACK_MODEL. */
export async function resolveModelCandidates(
  opts: ResolveModelCandidatesOptions,
): Promise<ResolveModelCandidatesResult> {
  const unreadable: string[] = [];
  const creds = await resolveProviderCreds(opts.userId, unreadable);

  let model = opts.requestedModel;
  const defaults: string[] = [];
  // Also for an auto-picked model (the server chose it, not the user): its failure may move to the next named rung.
  if (!model || opts.autoPicked) {
    const { models } = await listModels(creds, await canUseHostTools(opts.userId));
    // The server's own list only: a saved bridge model is the browser's, not ours to call.
    const saved = await getSettingsKey(opts.userId, "defaultModel");
    // A model the user saved as default is never widened; only the server's own pick is.
    if (!model || saved !== model) {
      // The first may be any listed model; the extra candidates only a named rung, so a fallback never lands on an unknown model.
      // Widening a model that is already chosen adds named rungs only, and never a local or CLI one.
      const named = rankDefaultModels(saved, models, false, true);
      const ids = (model ? named.filter((m) => !/^(ollama|lmstudio|claude-code)\//.test(m.id)) : [rankDefaultModels(saved, models, false)[0], ...named].filter(Boolean)).map((m) => m.id);
      defaults.push(...ids.filter((id, i) => ids.indexOf(id) === i).slice(0, 3));
    }
    if (!model) {
      if (!defaults[0]) throw new Error("No models available");
      model = defaults[0];
    }
  }
  if (opts.requestedModel) {
    // getModel() for an Ollama id needs the tag cache warm.
    await initializeOllamaModels();
  }

  const def = providerForModel(model);
  if (def && !creds[def.id]) {
    // The saved key exists but no longer decrypts, and nothing else supplies one: say so instead of "no key".
    if (unreadable.includes(def.settingKey)) throw new SettingsDecryptError(def.settingKey);
    return { ok: false, missingKeyProvider: def.label };
  }

  // ── Candidate model chain (primary + fallback) ─────────────────────────
  // If the primary model fails (auth error, rate limit, outage, removed id),
  // retry it with backoff, then fall back to the conversation's fallbackModel
  // (or the VAS_FALLBACK_MODEL env var) before giving up.
  const candidateModels: string[] = [];
  const pushCandidate = (m?: string) => {
    if (m && !candidateModels.includes(m)) candidateModels.push(m);
  };
  pushCandidate(model);
  defaults.forEach(pushCandidate); // no model asked for: the next best ones, in case the first is rejected
  pushCandidate(opts.fallbackModel);
  pushCandidate(process.env.VAS_FALLBACK_MODEL);

  return { ok: true, model, candidateModels, creds, autoPicked: !!opts.requestedModel && !!opts.autoPicked && defaults.length > 0 };
}
