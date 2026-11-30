"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createNeuralPlayer } from "./neuralPlayer";
import { neuralChoice, parseVoiceKey, type TtsProvider } from "./tts";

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

let shared: AudioContext | null = null;
const audioCtx = () => (shared ??= new AudioContext());

/** Call inside the click that opens talk mode: iOS only lets speech start from a gesture, so a silent
 *  utterance spoken there unlocks the replies that come later. Also drops anything still queued. */
export function primeSpeech() {
  // A neural voice plays through Web Audio, which iOS also unlocks only inside a gesture.
  if (parseVoiceKey(read(VOICE_KEY) ?? "").kind !== "browser") void audioCtx().resume();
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
export function useSpeechOutput({ providers, onNotice }: { providers: TtsProvider[] | null; onNotice?: (msg: string) => void } = { providers: null }) {
  const [speaking, setSpeaking] = useState(false);
  // True only while a neural buffer is really playing (not on the saved choice): gates the barge-in mic.
  const [neuralActive, setNeuralActive] = useState(false);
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
  const key = parseVoiceKey(voiceName);
  const neural = neuralChoice(voiceName, providers);
  const neuralRef = useRef(neural);
  const noticeRef = useRef(onNotice);
  useEffect(() => {
    neuralRef.current = neural;
    noticeRef.current = onNotice;
  });
  const neuralBusy = useRef(false);
  const player = useRef<ReturnType<typeof createNeuralPlayer> | null>(null);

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
    chosen.current = voices.find((v) => v.name === key.name) ?? voices[0] ?? null;
  }, [voices, key.name]);

  useEffect(() => {
    if (!speaking) {
      level.current = 0;
      return;
    }
    const id = setInterval(() => {
      if (player.current?.playing()) {
        level.current = player.current.level();
        return;
      }
      level.current = Math.max(level.current * 0.85, 0.3 + 0.1 * Math.sin(Date.now() / 250));
    }, 50);
    return () => clearInterval(id);
  }, [speaking]);

  const cancel = useCallback(() => {
    gen.current++;
    pending.current = 0;
    player.current?.cancel();
    synth()?.cancel();
    setSpeaking(false);
  }, []);

  const speakBrowser = useCallback((text: string) => {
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
      if (pending.current === 0 && !neuralBusy.current) {
        setSpeaking(false);
        player.current?.reset(); // the reply is over: the next one tries the neural voice again
      }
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

  useEffect(() => {
    player.current = createNeuralPlayer({
      makeCtx: audioCtx,
      onBusy: (busy) => {
        neuralBusy.current = busy;
        if (busy) setSpeaking(true);
        else if (pending.current === 0) setSpeaking(false);
      },
      onActive: setNeuralActive,
      onFallback: (texts) => {
        noticeRef.current?.("Neural voice unavailable, using the browser voice");
        texts.forEach(speakBrowser);
      },
    });
    return () => {
      player.current?.dispose();
      player.current = null;
    };
  }, [speakBrowser]);

  const speak = useCallback(
    (text: string) => {
      const n = neuralRef.current;
      if (!text.trim()) return;
      if (n && player.current?.enqueue(text, n.provider, n.voice)) return;
      speakBrowser(text);
    },
    [speakBrowser],
  );

  const setVoiceName = useCallback((name: string) => {
    cancel(); // no neural and browser audio at once, and no fallback carried over to the new voice
    setVoiceNameState(name);
    write(VOICE_KEY, name);
  }, [cancel]);
  const setRate = useCallback((r: number) => {
    const v = Math.min(RATE_MAX, Math.max(RATE_MIN, r));
    rateRef.current = v;
    setRateState(v);
    write(RATE_KEY, String(v));
  }, []);

  useEffect(() => cancel, [cancel]);

  return { speaking, neural: neural !== null, neuralActive, level, speak, cancel, voices, voiceName, setVoiceName, rate, setRate };
}
