/** Neural voices for Talk mode: the voice lists, the saved-choice key format, and request validation. Pure. */

export type TtsProvider = "openai" | "google";

// Voices from the OpenAI and Gemini speech docs; marin and cedar are OpenAI's recommended ones.
export const TTS_VOICES: Record<TtsProvider, readonly string[]> = {
  openai: ["marin", "cedar", "alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"],
  google: ["Kore", "Puck", "Zephyr", "Charon", "Fenrir", "Leda", "Aoede", "Sulafat"],
};

export const TTS_TEXT_MAX = 400;

export type VoiceKey = { kind: "browser"; name: string } | { kind: "openai" | "google"; name: string };

/** `"openai:marin" | "google:Kore" | "browser:<name>"`. A bare name (saved before neural voices) is a browser voice. */
export function parseVoiceKey(key: string): VoiceKey {
  const m = /^(openai|google|browser):(.*)$/.exec(key);
  return m ? { kind: m[1] as VoiceKey["kind"], name: m[2] } : { kind: "browser", name: key };
}
export const voiceKey = (kind: VoiceKey["kind"], name: string) => `${kind}:${name}`;

/** The neural voice to speak with, or null for the browser voice. Neural is never the default: it needs the user's
 *  own pick AND a key the server confirmed. An empty or browser choice is always the browser voice. */
export function neuralChoice(saved: string, providers: TtsProvider[] | null): { provider: TtsProvider; voice: string } | null {
  const k = parseVoiceKey(saved);
  return k.kind !== "browser" && providers?.includes(k.kind) ? { provider: k.kind, voice: k.name } : null;
}

export type TtsRequest = { provider: TtsProvider; voice: string; text: string };

/** Null when the body is not a valid request: provider and voice must be on the lists, text 1..400 characters. */
export function parseTtsRequest(body: unknown): TtsRequest | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const { provider, voice, text } = b;
  if (provider !== "openai" && provider !== "google") return null;
  if (typeof voice !== "string" || !TTS_VOICES[provider].includes(voice)) return null;
  if (typeof text !== "string" || !text.trim() || text.length > TTS_TEXT_MAX) return null;
  return { provider, voice, text };
}
