"use client";

import { useEffect, useRef } from "react";

/** iOS Safari shares one mic between getUserMedia and speech recognition, so callers skip the meter there. */
export const isIOS = () =>
  typeof navigator !== "undefined" &&
  (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

/**
 * Opens the microphone while `active` and measures it each animation frame. Nothing is recorded: the stream
 * only feeds an analyser and every track is stopped when `active` turns off or the component goes. If the mic
 * cannot be opened the level stays 0. `onFrame` gets the frequency bins (0-255) each frame, for bar displays.
 */
export function useMicLevel(active: boolean, onFrame?: (bins: Uint8Array) => void) {
  const level = useRef(0);
  const frame = useRef(onFrame);
  useEffect(() => {
    frame.current = onFrame;
  });

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let raf = 0;
    let stream: MediaStream | null = null;
    let ctx: AudioContext | null = null;

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        ctx = new AudioContext();
        if (ctx.state === "suspended") await ctx.resume();
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.8;
        ctx.createMediaStreamSource(stream).connect(analyser);
        const bins = new Uint8Array(analyser.frequencyBinCount);
        const tick = () => {
          if (cancelled) return;
          analyser.getByteFrequencyData(bins);
          let sum = 0;
          for (let i = 0; i < bins.length; i++) sum += bins[i];
          level.current = Math.min(1, (sum / bins.length / 255) * 2.5);
          frame.current?.(bins);
          raf = requestAnimationFrame(tick);
        };
        tick();
      } catch {
        // Blocked or no mic: the level stays 0.
      }
    })();

    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
      try {
        ctx?.close();
      } catch {}
      level.current = 0;
    };
  }, [active]);

  return level;
}
