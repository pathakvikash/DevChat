"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

const VOICE_KEY = "orrery:talk-voice";
const RATE_KEY = "orrery:talk-rate";
export const RATE_MIN = 0.8;
export const RATE_MAX = 1.3;

const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {}
};

const NATURAL = /premium|enhanced|natural|neural|siri|google/i;

/** Voices in the browser's language (exact, e.g. en-GB, else the same base language), best first:
 *  natural-sounding names, then on-device voices, then the rest. */
export function voicesFor(all: SpeechSynthesisVoice[], language: string): SpeechSynthesisVoice[] {
  const lang = language.toLowerCase();
  const base = lang.split(/[-_]/)[0];
  const rank = (v: SpeechSynthesisVoice) =>
    (v.lang.toLowerCase().replace("_", "-") === lang ? 4 : 0) + (NATURAL.test(v.name) ? 2 : 0) + (v.localService ? 1 : 0);
  return all
    .filter((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base)
    .sort((a, b) => rank(b) - rank(a));
}

/** Call inside the click that opens talk mode: iOS only lets speech start from a gesture, so a silent
 *  utterance spoken there unlocks the replies that come later. Also drops anything still queued. */
export function primeSpeech() {
  const s = synth();
  if (!s) return;
  s.cancel();
  const u = new SpeechSynthesisUtterance(" ");
  u.volume = 0;
  s.speak(u);
}

/**
 * Reads text aloud, one utterance per sentence. `speaking` is true from the first speak() until the queue
 * is empty. `level` (0..1) is simulated: speechSynthesis audio cannot be routed to Web Audio, so a word
 * boundary spikes it and a steady pulse covers engines that fire no boundaries.
 */
export function useSpeechOutput() {
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  // Saved choices. Only rendered after a click, never on the server, so reading storage here is safe.
  const [voiceName, setVoiceNameState] = useState(() => read(VOICE_KEY) ?? "");
  const [rate, setRateState] = useState(() => {
    const saved = Number(read(RATE_KEY));
    return saved >= RATE_MIN && saved <= RATE_MAX ? saved : 1;
  });
  const level = useRef(0);
  const pending = useRef(0);
  // Events from utterances cancelled earlier must not touch a newer queue.
  const gen = useRef(0);
  const chosen = useRef<SpeechSynthesisVoice | null>(null);
  const rateRef = useRef(rate);

  // The voice list fills in when the browser has it ("voiceschanged").
  useEffect(() => {
    const s = synth();
    if (!s) return;
    const load = () => setVoices(voicesFor(s.getVoices(), navigator.language || "en-US"));
    load();
    s.addEventListener?.("voiceschanged", load);
    return () => s.removeEventListener?.("voiceschanged", load);
  }, []);

  useEffect(() => {
    chosen.current = voices.find((v) => v.name === voiceName) ?? voices[0] ?? null;
  }, [voices, voiceName]);

  useEffect(() => {
    if (!speaking) {
      level.current = 0;
      return;
    }
    const id = setInterval(() => {
      level.current = Math.max(level.current * 0.85, 0.3 + 0.1 * Math.sin(Date.now() / 250));
    }, 50);
    return () => clearInterval(id);
  }, [speaking]);

  const cancel = useCallback(() => {
    gen.current++;
    pending.current = 0;
    synth()?.cancel();
    setSpeaking(false);
  }, []);

  const speak = useCallback((text: string) => {
    const s = synth();
    if (!s || !text.trim()) return;
    const mine = gen.current;
    const u = new SpeechSynthesisUtterance(text);
    u.lang = chosen.current?.lang ?? navigator.language ?? "en-US";
    if (chosen.current) u.voice = chosen.current;
    u.rate = rateRef.current;
    const finish = () => {
      if (mine !== gen.current) return;
      pending.current = Math.max(0, pending.current - 1);
      if (pending.current === 0) setSpeaking(false);
    };
    u.onboundary = () => {
      if (mine === gen.current) level.current = 0.9;
    };
    u.onend = finish;
    u.onerror = finish;
    pending.current++;
    setSpeaking(true);
    s.speak(u);
  }, []);

  const setVoiceName = useCallback((name: string) => {
    setVoiceNameState(name);
    write(VOICE_KEY, name);
  }, []);
  const setRate = useCallback((r: number) => {
    const v = Math.min(RATE_MAX, Math.max(RATE_MIN, r));
    rateRef.current = v;
    setRateState(v);
    write(RATE_KEY, String(v));
  }, []);

  useEffect(() => cancel, [cancel]);

  return { speaking, level, speak, cancel, voices, voiceName, setVoiceName, rate, setRate };
}
