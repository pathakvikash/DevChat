"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const synth = () => (typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null);

/** The voice whose language matches the browser's: exact (en-GB) first, then the same language (en). */
function pickVoice(): SpeechSynthesisVoice | null {
  const s = synth();
  const voices = s?.getVoices() ?? [];
  const lang = (navigator.language || "en-US").toLowerCase();
  const base = lang.split("-")[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === lang) ??
    voices.find((v) => v.lang.toLowerCase().split(/[-_]/)[0] === base) ??
    null
  );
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
  const level = useRef(0);
  const pending = useRef(0);
  // Events from utterances cancelled earlier must not touch a newer queue.
  const gen = useRef(0);
  const voice = useRef<SpeechSynthesisVoice | null>(null);
  const supported = !!synth();

  useEffect(() => {
    const s = synth();
    if (!s) return;
    const pick = () => {
      voice.current = pickVoice();
    };
    pick();
    s.addEventListener?.("voiceschanged", pick);
    return () => s.removeEventListener?.("voiceschanged", pick);
  }, []);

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
    u.lang = voice.current?.lang ?? navigator.language ?? "en-US";
    if (voice.current) u.voice = voice.current;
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

  useEffect(() => cancel, [cancel]);

  return { supported, speaking, level, speak, cancel };
}
