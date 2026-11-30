"use client";

import { useState, useRef, useCallback, useEffect } from "react";

declare global {
  interface Window {
    SpeechRecognition: typeof SpeechRecognition;
    webkitSpeechRecognition: typeof SpeechRecognition;
  }
}

interface SpeechRecognitionResult {
  readonly isFinal: boolean;
  readonly [index: number]: SpeechRecognitionAlternative;
}

interface SpeechRecognitionAlternative {
  readonly transcript: string;
  readonly confidence: number;
}

interface SpeechRecognitionEvent extends Event {
  readonly resultIndex: number;
  readonly results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent extends Event {
  readonly error: string;
  readonly message: string;
}

interface SpeechRecognition extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEvent) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  onspeechstart: (() => void) | null;
  onspeechend: (() => void) | null;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognition;
}

const SpeechRecognition =
  (typeof window !== "undefined" &&
    (window.SpeechRecognition || window.webkitSpeechRecognition)) as
    | SpeechRecognitionConstructor
    | undefined;

/** False in browsers without the Web Speech API. */
export const isVoiceSupported = () => !!SpeechRecognition;

export interface VoiceOptions {
  /** Keep listening across pauses (dictation). Talk mode takes one phrase per turn. */
  continuous?: boolean;
  onInterim?: (text: string) => void;
  /** A non-continuous session ended by itself (not by stop() or an error); `gotResult` is false when nothing was heard. */
  onEnd?: (gotResult: boolean) => void;
  /** The recognition error code, e.g. "not-allowed". "no-speech" and "aborted" are not reported. */
  onError?: (code: string) => void;
}

export function useVoiceDictation(
  onTranscript: (text: string) => void,
  options: VoiceOptions = {},
) {
  const opts = useRef(options);
  useEffect(() => {
    opts.current = options;
  });
  const [isListening, setIsListening] = useState(false);
  const [isSupported] = useState(() => !!SpeechRecognition);
  const recognitionRef = useRef<SpeechRecognition | null>(null);
  const isListeningRef = useRef(false);

  const stop = useCallback(() => {
    isListeningRef.current = false;
    setIsListening(false);
    if (recognitionRef.current) {
      try { recognitionRef.current.stop() } catch { }
      try { recognitionRef.current.abort() } catch { }
      recognitionRef.current.onresult = null;
      recognitionRef.current.onerror = null;
      recognitionRef.current.onend = null;
      recognitionRef.current = null;
    }
  }, []);

  /** Stops listening but lets the recognizer deliver what it already heard (stop(), not abort()). */
  const finish = useCallback(() => {
    isListeningRef.current = false;
    setIsListening(false);
    try { recognitionRef.current?.stop() } catch { }
  }, []);

  const start = useCallback(() => {
    if (!SpeechRecognition) return;

    isListeningRef.current = true;
    setIsListening(true);

    const recognition = new SpeechRecognition();
    const { continuous = true } = opts.current;
    let gotResult = false;
    recognition.continuous = continuous;
    recognition.interimResults = true;
    recognition.lang = navigator.language || "en-US";

    recognition.onresult = (event) => {
      let finalTranscript = "";
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        if (result.isFinal) {
          finalTranscript += result[0].transcript;
        } else {
          interim += result[0].transcript;
        }
      }
      if (interim) opts.current.onInterim?.(interim);
      if (finalTranscript) {
        gotResult = true;
        onTranscript(finalTranscript);
      }
    };

    recognition.onerror = (event) => {
      if (event.error === "no-speech" || event.error === "aborted") return;
      stop();
      opts.current.onError?.(event.error);
    };

    recognition.onend = () => {
      if (!isListeningRef.current) return;
      if (continuous) {
        try {
          recognition.start();
        } catch { }
        return;
      }
      stop();
      opts.current.onEnd?.(gotResult);
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      stop();
    }
  }, [onTranscript, stop]);

  const toggle = useCallback(() => {
    if (isListeningRef.current) {
      stop();
    } else {
      start();
    }
  }, [start, stop]);

  useEffect(() => {
    return () => {
      isListeningRef.current = false;
      if (recognitionRef.current) {
        try { recognitionRef.current.abort() } catch { }
      }
    };
  }, []);

  return { isListening, toggle, start, stop, finish, isSupported };
}
