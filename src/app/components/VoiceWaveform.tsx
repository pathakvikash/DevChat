"use client";

import { useRef } from "react";
import { useMicLevel } from "@/lib/useMicLevel";

const BAR_COUNT = 96;

interface VoiceWaveformProps {
  isActive: boolean;
}

export default function VoiceWaveform({ isActive }: VoiceWaveformProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useMicLevel(isActive, (bins) => {
    const bars = containerRef.current?.children;
    if (!bars) return;
    for (let i = 0; i < bars.length; i++) {
      const value = bins[Math.floor((i / bars.length) * bins.length)] / 255;
      (bars[i] as HTMLElement).style.height = `${Math.max(value * 100, 3)}%`;
    }
  });

  if (!isActive) return null;

  return (
    <div
      className="flex items-center w-full"
      style={{ height: "28px" }}
      role="status"
      aria-label="Voice recording active"
    >
      <div
        ref={containerRef}
        className="flex items-center justify-between w-full h-full px-0.5"
      >
        {Array.from({ length: BAR_COUNT }, (_, i) => (
          <div
            key={i}
            className="w-[2px] rounded-full"
            style={{
              backgroundColor: "var(--glass-accent-strong)",
              height: "3%",
              minHeight: "2px",
            }}
          />
        ))}
      </div>
    </div>
  );
}
