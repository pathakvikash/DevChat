import { describe, it, expect } from "vitest";
import { neuralChoice, parseTtsRequest, parseVoiceKey, TTS_TEXT_MAX, TTS_VOICES } from "@/lib/tts";

describe("parseTtsRequest", () => {
  const ok = { provider: "openai", voice: "marin", text: "Hello there." };
  it("accepts a listed provider and voice with 1..400 characters", () => {
    expect(parseTtsRequest(ok)).toEqual(ok);
    expect(parseTtsRequest({ ...ok, text: "x".repeat(TTS_TEXT_MAX) })).not.toBeNull();
    expect(parseTtsRequest({ provider: "google", voice: TTS_VOICES.google[0], text: "Hi" })).not.toBeNull();
  });
  it("rejects anything else", () => {
    expect(parseTtsRequest(null)).toBeNull();
    expect(parseTtsRequest({ ...ok, provider: "anthropic" })).toBeNull();
    expect(parseTtsRequest({ ...ok, voice: "Kore" })).toBeNull(); // a Google voice on OpenAI
    expect(parseTtsRequest({ ...ok, text: "" })).toBeNull();
    expect(parseTtsRequest({ ...ok, text: "   " })).toBeNull();
    expect(parseTtsRequest({ ...ok, text: "x".repeat(TTS_TEXT_MAX + 1) })).toBeNull();
    expect(parseTtsRequest({ ...ok, text: 5 })).toBeNull();
  });
});

describe("voice keys", () => {
  it("parses prefixed keys and treats a bare name as a browser voice", () => {
    expect(parseVoiceKey("openai:marin")).toEqual({ kind: "openai", name: "marin" });
    expect(parseVoiceKey("browser:Samantha")).toEqual({ kind: "browser", name: "Samantha" });
    expect(parseVoiceKey("Samantha")).toEqual({ kind: "browser", name: "Samantha" });
  });
});

describe("neuralChoice: the browser voice is the default", () => {
  it("is null with nothing saved, a browser voice, or a neural voice not yet confirmed, even when keys exist", () => {
    expect(neuralChoice("", ["openai", "google"])).toBeNull();
    expect(neuralChoice("browser:Samantha", ["openai", "google"])).toBeNull();
    expect(neuralChoice("Samantha", ["openai"])).toBeNull();
    expect(neuralChoice("openai:marin", null)).toBeNull();
    expect(neuralChoice("openai:marin", ["google"])).toBeNull();
  });
  it("is the saved voice only when picked and its provider is listed", () => {
    expect(neuralChoice("openai:marin", ["openai"])).toEqual({ provider: "openai", voice: "marin" });
  });
});
