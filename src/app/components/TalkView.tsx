"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Hand, Loader2, Mic, MicOff, Square, Volume2, X, Zap } from "lucide-react";
import { useReducedMotion } from "framer-motion";
import { useToast } from "./Toast";
import { useVoiceDictation } from "@/lib/useVoiceDictation";
import { useSpeechOutput } from "@/lib/useSpeechOutput";
import { isIOS, useMicLevel } from "@/lib/useMicLevel";
import { awaitingUser, CUE_ERROR, takeSpeakable, talkPhase, turnCue, type TalkPhase } from "@/lib/talk";
import { shouldAutoContinue } from "@/lib/utils/messageParts";

interface Props {
  messages: Array<{ id: string; role: string; parts: unknown[] }>;
  /** useChat status: submitted | streaming | ready | error. */
  status: string;
  isLoading: boolean;
  input: string;
  setInput: (value: string) => void;
  onSubmit: () => void | Promise<void>;
  /** The pane's stop: ends the reply. */
  onStop: () => void;
  onClose: () => void;
}

const PHASE: Record<TalkPhase, { label: string; Icon: typeof Mic }> = {
  listening: { label: "Listening", Icon: Mic },
  working: { label: "Working", Icon: Loader2 },
  speaking: { label: "Speaking", Icon: Volume2 },
  waiting: { label: "Waiting for you on screen", Icon: Hand },
  paused: { label: "Mic paused", Icon: MicOff },
  error: { label: "Something went wrong", Icon: AlertCircle },
};

const NOTICE_KEY = "orrery:talk-notice-seen";
const NOTICE = "Your browser's speech service turns your voice into text; Orrery stores only the text.";

// One talk session at a time across panes.
let activeSession: symbol | null = null;

const replyText = (parts: unknown[]) =>
  parts
    .filter((p): p is { type: "text"; text: string } => (p as { type?: string })?.type === "text")
    .map((p) => p.text)
    .join("\n\n");

/** Voice panel above the composer: your speech is sent as a normal message and the reply is read aloud. */
export default function TalkView({ messages, status, isLoading, input, setInput, onSubmit, onStop, onClose }: Props) {
  const { toast } = useToast();
  const reduceMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [interim, setInterim] = useState("");
  const [micError, setMicError] = useState<string | null>(null);
  // The message count at which a chat error was acknowledged: a new failed send adds a message, so it shows again.
  const [ackAt, setAckAt] = useState(-1);
  const [notice] = useState(() => {
    try {
      if (localStorage.getItem(NOTICE_KEY)) return false;
      localStorage.setItem(NOTICE_KEY, "1");
    } catch {}
    return true;
  });
  const speech = useSpeechOutput();
  const recLevel = useRef(0);
  const pending = useRef(false);
  const me = useRef(Symbol("talk"));
  const [refused] = useState(() => activeSession !== null);

  // Per message id: how much of the reply is read, and which cues were said. The reply already on screen is not read.
  const [spoken] = useState(() => {
    const last = messages[messages.length - 1];
    const offsets = new Map<string, number>();
    if (last?.role === "assistant" && !isLoading) offsets.set(last.id, Infinity);
    return { offsets, cues: new Set<string>() };
  });

  useEffect(() => {
    if (refused) {
      onClose();
      return;
    }
    activeSession = me.current;
    const opener = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    return () => {
      activeSession = null;
      const talkButton = document.querySelector<HTMLElement>('[aria-label="Talk mode"]');
      (opener?.isConnected && opener !== document.body ? opener : talkButton)?.focus();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const last = messages[messages.length - 1];
  const autoContinues = last?.role === "assistant" && shouldAutoContinue(last.parts as never);
  const idle = !isLoading;
  const awaiting = idle ? awaitingUser(messages) : null;
  const chatError = status === "error" && ackAt !== messages.length;
  const error = chatError || micError !== null;
  const phase = talkPhase({ status: isLoading ? "streaming" : status, speaking: speech.speaking, awaiting, autoContinues, error, paused });

  const { speak, cancel } = speech;

  // Read the reply as it grows, and say one cue per turn once it is complete.
  useEffect(() => {
    if (refused || !last || last.role !== "assistant") return;
    const r = takeSpeakable(replyText(last.parts), spoken.offsets.get(last.id) ?? 0, idle);
    spoken.offsets.set(last.id, r.offset);
    r.chunks.forEach(speak);
    if (idle) {
      const cue = turnCue(last.parts);
      const key = `${last.id}:${cue}`;
      if (cue && !spoken.cues.has(key)) {
        spoken.cues.add(key);
        speak(cue);
      }
    }
  }, [refused, last, idle, spoken, speak]);

  // An error is announced once, then the mic stays off until the user resumes.
  useEffect(() => {
    if (!refused && error) speak(CUE_ERROR);
  }, [refused, error, speak]);

  // Your words go in as a normal message: setInput now, and the next render, which holds the new input, submits it.
  useEffect(() => {
    if (!pending.current || !input.trim()) return;
    pending.current = false;
    void onSubmit();
  }, [input, onSubmit]);

  const { isListening, start, stop } = useVoiceDictation(
    useCallback(
      (text: string) => {
        const t = text.trim();
        if (!t) return;
        setInterim("");
        pending.current = true;
        setInput(t);
      },
      [setInput],
    ),
    {
      continuous: false,
      onInterim: (t) => {
        recLevel.current = 0.8;
        setInterim(t);
      },
      onEnd: () => setInterim(""),
      onError: (code) => {
        setInterim("");
        if (code === "not-allowed" || code === "service-not-allowed") toast("Microphone blocked. Allow it in site settings", "error");
        setMicError(code);
      },
    },
  );

  // Half-duplex: the mic is on only while listening, 300 ms after the phase settles.
  useEffect(() => {
    if (refused) return;
    if (phase !== "listening") {
      if (isListening) stop();
      return;
    }
    if (isListening) return;
    const t = setTimeout(() => {
      if (!pending.current) start();
    }, 300);
    return () => clearTimeout(t);
  }, [refused, phase, isListening, start, stop]);

  // The blue level: the real mic (not on iOS, where recognition keeps it) or recognition events.
  const mic = useMicLevel(phase === "listening" && !isIOS() && !refused);
  useEffect(() => {
    const el = panelRef.current;
    if (!el || reduceMotion) return;
    let raf = 0;
    const tick = (now: number) => {
      recLevel.current *= 0.92;
      const idlePulse = 0.12 + 0.05 * Math.sin(now / 400);
      const lvl = phase === "listening" ? Math.max(mic.current, recLevel.current, idlePulse) : phase === "speaking" ? speech.level.current : 0;
      el.style.setProperty("--level", lvl.toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, reduceMotion, mic, speech.level]);

  /** Silence this reply for good, so what has not been read yet is not read later. */
  function silence() {
    cancel();
    if (last?.role === "assistant") spoken.offsets.set(last.id, Infinity);
  }
  function interrupt() {
    silence();
    setPaused(false);
    setMicError(null);
    setAckAt(messages.length);
  }
  function togglePause() {
    if (paused || error) {
      setPaused(false);
      setMicError(null);
      setAckAt(messages.length);
    } else {
      setPaused(true);
      stop();
    }
  }

  useEffect(() => {
    if (refused) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape") {
        onClose();
      } else if (e.key === " " && !t?.closest("input, textarea, select, button, a, [contenteditable='true']")) {
        e.preventDefault();
        interrupt();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (refused) return null;
  const { label, Icon } = PHASE[phase];
  const btn =
    "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--foreground)] glass-button focus-ring";

  return (
    <div
      ref={panelRef}
      tabIndex={-1}
      role="region"
      aria-label="Voice conversation"
      data-phase={phase}
      className="talk-panel glass relative mx-auto mb-2 w-full max-w-3xl overflow-hidden rounded-[var(--glass-radius-lg)] outline-none"
    >
      <div className="talk-orbs" aria-hidden onClick={interrupt}>
        <span className="talk-orb" style={{ "--i": 0 } as React.CSSProperties} />
        <span className="talk-orb" style={{ "--i": 1 } as React.CSSProperties} />
        <span className="talk-orb" style={{ "--i": 2 } as React.CSSProperties} />
        <span className="talk-orb" style={{ "--i": 3 } as React.CSSProperties} />
      </div>
      <p className="sr-only" role="status" aria-live="polite">
        {label}
      </p>
      <div className="relative flex min-h-[7.5rem] flex-col justify-between gap-2 p-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-sm font-medium text-[var(--foreground)]">
              <Icon size={15} className={phase === "working" ? "animate-spin" : undefined} aria-hidden />
              {label}
            </p>
            <p className="mt-0.5 min-h-[1.25rem] truncate text-sm text-zinc-400" data-testid="talk-interim">
              {phase === "listening" ? interim : ""}
            </p>
            {notice && <p className="mt-1 text-xs text-zinc-400">{NOTICE}</p>}
          </div>
          <button type="button" onClick={onClose} className={btn} aria-label="Close voice conversation" aria-keyshortcuts="Escape">
            <X size={14} aria-hidden /> Close <kbd className="text-[10px] opacity-70">Esc</kbd>
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={togglePause} className={btn} aria-pressed={paused}>
            {paused || error ? <Mic size={14} aria-hidden /> : <MicOff size={14} aria-hidden />}
            {paused || error ? "Resume mic" : "Pause mic"}
          </button>
          <button type="button" onClick={interrupt} className={btn} aria-keyshortcuts="Space">
            <Zap size={14} aria-hidden /> Interrupt <kbd className="text-[10px] opacity-70">Space</kbd>
          </button>
          {isLoading && (
            <button
              type="button"
              onClick={() => {
                silence();
                onStop();
              }}
              className={btn}
            >
              <Square size={14} aria-hidden /> Stop reply
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
