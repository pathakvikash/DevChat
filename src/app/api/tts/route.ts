import { NextRequest, NextResponse } from "next/server";
import { requireUserId, UnauthorizedError } from "@/lib/auth";
import { resolveProviderCreds } from "@/lib/apiKeys";
import { getSettingsKeys } from "@/lib/settings";
import { parseTtsRequest, type TtsProvider } from "@/lib/tts";

const PROVIDERS: TtsProvider[] = ["openai", "google"];
const SAVED_KEY: Record<TtsProvider, string> = { openai: "openaiApiKey", google: "googleApiKey" };
const BODY_MAX = 4096;
// Google speech is verified against the docs (see below); flip this off to ship without it.
const GOOGLE_TTS_ENABLED = true;
const LIMIT = 90;
const WINDOW_MS = 60_000;
// ponytail: per-instance; move to a shared store if multi-instance
const hits = new Map<string, number[]>();

function limited(userId: string): boolean {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  const over = recent.length >= LIMIT;
  if (!over) recent.push(now);
  hits.set(userId, recent);
  return over;
}

/** Speech is spent only on the user's OWN saved key: the server's env fallback key never voices anything. */
async function ownCreds(userId: string) {
  const [creds, saved] = await Promise.all([resolveProviderCreds(userId), getSettingsKeys(userId, Object.values(SAVED_KEY))]);
  const out: Partial<Record<TtsProvider, { apiKey: string; baseUrl: string }>> = {};
  for (const p of PROVIDERS) {
    const apiKey = saved[SAVED_KEY[p]];
    if (apiKey && creds[p] && (p !== "google" || GOOGLE_TTS_ENABLED)) out[p] = { apiKey, baseUrl: creds[p].baseUrl };
  }
  return out;
}

const err = (message: string, status: number) => NextResponse.json({ error: message }, { status });
const wavHeaders = { "content-type": "audio/wav", "cache-control": "no-store" };

/** 16-bit mono PCM -> WAV, for a Google reply that comes back as raw samples. */
function pcmToWav(pcm: Uint8Array, rate = 24000): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  tag(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  tag(8, "WAVEfmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

/** Which neural voice providers this user has a key for. Names only, never keys. */
export async function GET() {
  try {
    const creds = await ownCreds(await requireUserId());
    return NextResponse.json({ providers: PROVIDERS.filter((p) => creds[p]) });
  } catch (e) {
    if (e instanceof UnauthorizedError) return err("Unauthorized", 401);
    throw e;
  }
}

export async function POST(req: NextRequest) {
  let userId: string;
  try {
    userId = await requireUserId();
  } catch (e) {
    if (e instanceof UnauthorizedError) return err("Unauthorized", 401);
    throw e;
  }
  if (Number(req.headers.get("content-length") ?? 0) > BODY_MAX) return err("Request too large", 413);
  const raw = await req.text();
  if (raw.length > BODY_MAX) return err("Request too large", 413);
  const body = parseTtsRequest(
    (() => {
      try {
        return JSON.parse(raw);
      } catch {
        return null;
      }
    })(),
  );
  if (!body) return err("Invalid request", 400);
  const cred = (await ownCreds(userId))[body.provider];
  if (!cred) return err("No key for this provider", 404);
  if (limited(userId)) return err("Too many requests", 429);

  try {
    if (body.provider === "openai") {
      // Verified: developers.openai.com/api/docs/guides/text-to-speech
      const up = await fetch(`${cred.baseUrl.replace(/\/+$/, "")}/audio/speech`, {
        method: "POST",
        headers: { authorization: `Bearer ${cred.apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: "gpt-4o-mini-tts",
          input: body.text,
          voice: body.voice,
          instructions: "warm, conversational, natural pace",
          response_format: "wav",
        }),
        signal: req.signal,
      });
      if (!up.ok || !up.body) return err("Voice service error", up.status === 429 ? 429 : 502);
      return new Response(up.body, { headers: wavHeaders });
    }

    // Verified against the REST tab of aistudio.google.com/docs/speech-generation: same body as the curl example;
    // the audio is the last steps[].content[] item of type "audio" in a "model_output" step (a unary reply is a WAV).
    const up = await fetch("https://generativelanguage.googleapis.com/v1beta/interactions", {
      method: "POST",
      headers: { "x-goog-api-key": cred.apiKey, "content-type": "application/json" },
      body: JSON.stringify({
        model: "gemini-3.8-flash-tts",
        input: [
          {
            type: "user_input",
            content: [
              {
                type: "text",
                text: body.text,
                annotations: [{ type: "speech_metadata", style: "warm, conversational, natural pace" }],
              },
            ],
          },
        ],
        response_format: { type: "audio" },
        generation_config: { speech_config: [{ voice: body.voice }] },
      }),
      signal: req.signal,
    });
    if (!up.ok) return err("Voice service error", up.status === 429 ? 429 : 502);
    const json = (await up.json()) as { steps?: { type?: string; content?: { type?: string; data?: string }[] }[] };
    const audio = json.steps
      ?.filter((s) => s.type === "model_output")
      .flatMap((s) => s.content ?? [])
      .filter((c) => c.type === "audio" && c.data)
      .pop();
    if (!audio?.data) return err("Voice service error", 502);
    const bytes = new Uint8Array(Buffer.from(audio.data, "base64"));
    const isWav = String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF";
    return new Response(isWav ? bytes : pcmToWav(bytes), { headers: wavHeaders });
  } catch {
    return err(req.signal.aborted ? "Cancelled" : "Voice service unreachable", req.signal.aborted ? 499 : 502);
  }
}
