"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, Hand, Loader2, Mic, MicOff, Square, Volume2, X, Zap } from "lucide-react";
import { useReducedMotion } from "framer-motion";
import { useToast } from "./Toast";
import { useVoiceDictation } from "@/lib/useVoiceDictation";
import { RATE_MAX, RATE_MIN, useSpeechOutput } from "@/lib/useSpeechOutput";
import { isIOS, useMicLevel } from "@/lib/useMicLevel";
import { parseVoiceKey, voiceKey, TTS_VOICES, type TtsProvider } from "@/lib/tts";
import { awaitingUser, BARGE_MS, CUE_ERROR, shouldBargeIn, pendingWork, takeSpeakable, talkPhase, turnCue, type TalkPhase } from "@/lib/talk";

interface Props {
  messages: Array<{ id: string; role: string; parts: unknown[] }>;
  /** useChat status: submitted | streaming | ready | error. */
  status: string;
  isLoading: boolean;
  /** Id of the message whose reply was stopped (from any Stop button in the pane). */
  stoppedId?: string;
  /** Sends what was said as a normal message. Talk never touches the composer's draft, files or quote cards. */
  onSend: (text: string) => void;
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
const NOTICE = "Your browser's speech service turns your voice into text; Orrery stores only the text."
const NEURAL_NOTICE = "Replies are voiced with your OpenAI or Google key. The microphone stays on while a reply plays so you can interrupt.";
/** After a round with nothing heard, wait this long before listening again; the third empty round pauses the mic. */
const BACKOFF = [300, 1000, 3000];
const NO_SPACE = "input, textarea, select, button, a, [role=button], [role=menuitem], [role=option], [contenteditable]:not([contenteditable=false])";

// One talk session at a time across panes.
let activeSession: symbol | null = null;
export const talkSessionActive = () => activeSession !== null;

const replyText = (parts: unknown[]) =>
  parts
    .filter((p): p is { type: "text"; text: string } => (p as { type?: string })?.type === "text")
    .map((p) => p.text)
    .join("\n\n");

/** Voice panel above the composer: your speech is sent as a normal message and the reply is read aloud. */
export default function TalkView({ messages, status, isLoading, stoppedId, onSend, onStop, onClose }: Props) {
  const { toast } = useToast();
  const reduceMotion = useReducedMotion();
  const panelRef = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [idlePause, setIdlePause] = useState(false);
  const [interim, setInterim] = useState("");
  const [micError, setMicError] = useState<string | null>(null);
  // The message count at which a chat error was acknowledged: a new failed send adds a message, so it shows again.
  // An error already there when Talk opens counts as acknowledged, so the old error is not announced.
  const [ackAt, setAckAt] = useState(() => (status === "error" ? messages.length : -1));
  const [notice] = useState(() => {
    try {
      return !localStorage.getItem(NOTICE_KEY);
    } catch {
      return true;
    }
  });
  // Neural voices are optional: only providers the server lists get a group, and nothing is spoken through one until picked.
  const [providers, setProviders] = useState<TtsProvider[] | null>(null);
  useEffect(() => {
    let live = true;
    fetch("/api/tts")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => live && setProviders(Array.isArray(j?.providers) ? j.providers : []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  const speech = useSpeechOutput({ providers, onNotice: (m) => toast(m, "error") });
  const recLevel = useRef(0);
  const emptyRounds = useRef(0);
  const me = useRef(Symbol("talk"));
  const [refused] = useState(() => activeSession !== null);

  // Per message id: how much of the reply is read, and which cues were said. The reply already on screen is not read.
  const [spoken] = useState(() => {
    const last = messages[messages.length - 1];
    const offsets = new Map<string, number>();
    if (last?.role === "assistant" && !isLoading) offsets.set(last.id, Infinity);
    return { offsets, cues: new Set<string>() };
  });

  const live = useRef({ onSend, onClose, isLoading, interrupt: () => {} });

  useEffect(() => {
    if (refused) {
      live.current.onClose();
      return;
    }
    activeSession = me.current;
    try {
      localStorage.setItem(NOTICE_KEY, "1");
    } catch {}
    // Focus goes back to this pane's own Talk button, but only while this pane is still the focused one:
    // a pane that lost focus must not pull it back (the old pane's button would undo the switch).
    const scope = panelRef.current?.closest("main") ?? document;
    const pane = panelRef.current?.closest("[data-pane-id]");
    panelRef.current?.focus();
    return () => {
      activeSession = null;
      if (pane && pane.getAttribute("data-focused") !== "true") return;
      scope.querySelector<HTMLElement>('[aria-label="Talk mode"]')?.focus();
    };
  }, [refused]);

  const last = messages[messages.length - 1];
  const lastAssistant = last?.role === "assistant" ? last : null;
  // A stopped or failed reply keeps its unfinished tool calls; they no longer mean "working". Stop may come from
  // the composer, so the pane tells us which message it stopped.
  const { autoContinues, toolPending } = pendingWork(last, stoppedId, status);
  const idle = !isLoading;
  const awaiting = idle ? awaitingUser(messages) : null;
  const chatError = status === "error" && ackAt !== messages.length;
  const error = chatError || micError !== null;
  const phase = talkPhase({ status: isLoading ? "streaming" : status, speaking: speech.speaking, awaiting, autoContinues, toolPending, error, paused });

  const { speak, cancel } = speech;

  // Read the reply as it grows, and say one cue per turn once it is complete.
  useEffect(() => {
    if (refused || !lastAssistant) return;
    const r = takeSpeakable(replyText(lastAssistant.parts), spoken.offsets.get(lastAssistant.id) ?? 0, idle);
    spoken.offsets.set(lastAssistant.id, r.offset);
    r.chunks.forEach(speak);
    if (idle) {
      const cue = turnCue(lastAssistant.parts);
      const key = `${lastAssistant.id}:${cue}`;
      if (cue && !spoken.cues.has(key)) {
        spoken.cues.add(key);
        speak(cue);
      }
    }
  }, [refused, lastAssistant, idle, spoken, speak]);

  // A mic error is announced once, then the mic stays off until the user resumes.
  useEffect(() => {
    if (!refused && micError !== null && !chatError) speak(CUE_ERROR);
  }, [refused, micError, chatError, speak]);

  const { isListening, start, stop } = useVoiceDictation(
    useCallback((text: string) => {
      const t = text.trim();
      setInterim("");
      if (!t) return;
      emptyRounds.current = 0;
      if (!live.current.isLoading) live.current.onSend(t);
    }, []),
    {
      continuous: false,
      onInterim: (t) => {
        recLevel.current = 0.8;
        setInterim(t);
      },
      onEnd: (gotResult) => {
        setInterim("");
        if (gotResult) return;
        // Nothing heard: back off, and after three empty rounds stop and wait for a tap.
        if (++emptyRounds.current >= BACKOFF.length) {
          setIdlePause(true);
          setPaused(true);
        }
      },
      onError: (code) => {
        setInterim("");
        if (code === "not-allowed" || code === "service-not-allowed") toast("Microphone blocked. Allow it in site settings", "error");
        setMicError(code);
      },
    },
  );

  // A failed turn ends Talk: mic and speech off, and the chat view shows the error.
  useEffect(() => {
    if (refused || !chatError) return;
    cancel();
    stop();
    live.current.onClose();
  }, [refused, chatError, cancel, stop]);

  // Half-duplex: the mic is on only while listening, 300 ms after the phase settles (longer after empty rounds).
  useEffect(() => {
    if (refused) return;
    if (phase !== "listening") {
      if (isListening) stop();
      // A turn is under way (not an idle pause): the next listening round starts fresh.
      if (phase === "working" || phase === "speaking") emptyRounds.current = 0;
      return;
    }
    if (isListening) return;
    const t = setTimeout(start, BACKOFF[emptyRounds.current] ?? BACKOFF[0]);
    return () => clearTimeout(t);
  }, [refused, phase, isListening, start, stop]);

  // The blue level: the real mic (not on iOS, where recognition keeps it) or recognition events.
  // While a neural voice speaks the mic stays open too, to hear the user talk over it.
  const mic = useMicLevel((phase === "listening" || (phase === "speaking" && speech.neuralActive)) && !isIOS() && !refused);
  const talking = phase === "listening" || phase === "speaking";
  useEffect(() => {
    const el = panelRef.current;
    if (!el) return;
    if (!talking || reduceMotion) {
      el.style.setProperty("--level", "0");
      return;
    }
    let raf = 0;
    const tick = (now: number) => {
      recLevel.current *= 0.92;
      const idlePulse = 0.12 + 0.05 * Math.sin(now / 400);
      const lvl = phase === "listening" ? Math.max(mic.current, recLevel.current, idlePulse) : speech.level.current;
      el.style.setProperty("--level", lvl.toFixed(3));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [phase, talking, reduceMotion, mic, speech.level]);

  // Barge-in: talking over a neural reply stops it. Runs only while a neural buffer is really playing; after a fallback to
  // the browser voice (which cannot be metered) only Space/click interrupt.
  useEffect(() => {
    if (refused || phase !== "speaking" || !speech.neuralActive || isIOS()) return;
    let raf = 0;
    let since = 0;
    const tick = (now: number) => {
      if (shouldBargeIn(mic.current, speech.level.current, Infinity)) since ||= now;
      else since = 0;
      if (since && shouldBargeIn(mic.current, speech.level.current, now - since)) {
        live.current.interrupt();
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [refused, phase, speech.neuralActive, speech.level, mic]);

  /** Silence this reply for good, so what has not been read yet is not read later. */
  function silence() {
    cancel();
    if (lastAssistant) spoken.offsets.set(lastAssistant.id, Infinity);
  }
  function resume() {
    setPaused(false);
    setIdlePause(false);
    emptyRounds.current = 0;
    setMicError(null);
    setAckAt(messages.length);
  }
  function interrupt() {
    silence();
    resume();
  }
  function togglePause() {
    if (paused || error) {
      resume();
    } else {
      setPaused(true);
      stop();
    }
  }

  useEffect(() => {
    live.current = { onSend, onClose, isLoading, interrupt };
  });

  // One listener for the panel's life; it reads the latest handlers through `live`.
  useEffect(() => {
    if (refused) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (e.key === "Escape") {
        live.current.onClose();
      } else if (e.key === " " && !t?.closest(NO_SPACE)) {
        e.preventDefault();
        live.current.interrupt();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [refused]);

  if (refused) return null;
  const { Icon } = PHASE[phase];
  const label = phase === "paused" && idlePause ? "Mic paused. Tap to talk." : PHASE[phase].label;
  const btn =
    "inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[var(--foreground)] glass-button focus-ring";
  // A saved voice that is no longer installed (or whose key is gone) falls back to the best browser voice.
  const saved = parseVoiceKey(speech.voiceName);
  const savedOk = saved.kind === "browser" ? speech.voices.some((v) => v.name === saved.name) : !!providers?.includes(saved.kind);
  const voice = savedOk ? voiceKey(saved.kind, saved.name) : speech.voices[0] ? voiceKey("browser", speech.voices[0].name) : "";
  const neuralGroups = (providers ?? []).map((p) => ({ p, label: p === "openai" ? "OpenAI" : "Google" }));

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
            {speech.neural && <p className="mt-1 text-xs text-zinc-400">{NEURAL_NOTICE}</p>}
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
          {(speech.voices.length > 0 || neuralGroups.length > 0) && (
            <select
              aria-label="Voice"
              value={voice}
              onChange={(e) => speech.setVoiceName(e.target.value)}
              className="h-8 max-w-[10rem] rounded-full bg-[var(--glass-bg-input)] px-2 text-xs text-[var(--foreground)] focus-ring"
            >
              <optgroup label="Browser">
                {speech.voices.map((v) => (
                  <option key={v.name} value={voiceKey("browser", v.name)}>
                    {v.name}
                  </option>
                ))}
              </optgroup>
              {neuralGroups.map(({ p, label }) => (
                <optgroup key={p} label={label}>
                  {TTS_VOICES[p].map((n) => (
                    <option key={n} value={voiceKey(p, n)}>
                      {n}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          <label className="flex items-center gap-1.5 text-xs text-zinc-400">
            Speed
            <input
              type="range"
              aria-label="Speech speed"
              min={RATE_MIN}
              max={RATE_MAX}
              step={0.05}
              value={speech.rate}
              onChange={(e) => speech.setRate(Number(e.target.value))}
              className="w-20"
            />
            <span className="w-8 tabular-nums">{speech.rate.toFixed(2)}x</span>
          </label>
        </div>
      </div>
    </div>
  );
}
