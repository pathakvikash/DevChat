import type { TtsProvider } from "@/lib/tts";

interface Deps {
  /** One shared AudioContext: the analyser sits between every source and the speakers. */
  makeCtx: () => AudioContext;
  fetchImpl?: typeof fetch;
  /** True while anything is queued or playing. Always ends with false. */
  onBusy: (busy: boolean) => void;
  /** True from the first neural buffer starting until the queue drains, fails or is cancelled. */
  onActive?: (active: boolean) => void;
  /** This chunk and the rest of the turn go to the browser voice. Called once per failure, with the chunks lost. */
  onFallback: (texts: string[]) => void;
}

type Item = { text: string; audio: Promise<AudioBuffer> };

/**
 * Plays neural speech chunks in order. Every chunk's audio is fetched the moment it is queued, so later
 * sentences download while the current one plays. cancel() drops everything and aborts the fetches in flight.
 */
export function createNeuralPlayer({ makeCtx, fetchImpl, onBusy, onActive, onFallback }: Deps) {
  let gen = 0;
  let ctrl = new AbortController();
  let queue: Item[] = [];
  let playing: { src: AudioBufferSourceNode } | null = null;
  let loop = false;
  let failed = false;
  let active = false;
  let analyser: AnalyserNode | null = null;
  let bins: Uint8Array<ArrayBuffer> | null = null;
  let ctx: AudioContext | null = null;

  const setActive = (a: boolean) => {
    if (a !== active) onActive?.((active = a));
  };

  function ensure() {
    if (!ctx) {
      ctx = makeCtx();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      bins = new Uint8Array(analyser.fftSize);
      analyser.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    return ctx;
  }

  function fail(from: Item[]) {
    failed = true;
    ctrl.abort();
    ctrl = new AbortController();
    queue = [];
    setActive(false);
    onFallback(from.map((i) => i.text));
  }

  async function run() {
    if (loop) return;
    loop = true;
    const mine = gen;
    try {
      while (mine === gen && queue.length) {
        const item = queue.shift()!;
        let buf: AudioBuffer;
        try {
          buf = await item.audio;
        } catch {
          if (mine !== gen) break;
          fail([item, ...queue]);
          break;
        }
        if (mine !== gen) break;
        try {
          const c = ensure();
          if (c.state === "suspended") await c.resume();
          if (mine !== gen) break;
          if (c.state !== "running") throw new Error("audio context not running");
          const src = c.createBufferSource();
          src.buffer = buf;
          src.connect(analyser!);
          const ended = new Promise<void>((done) => (src.onended = () => done()));
          playing = { src };
          src.start();
          setActive(true);
          await ended;
        } catch {
          if (mine !== gen) break;
          playing = null;
          fail([item, ...queue]);
          break;
        }
        if (mine === gen) playing = null;
      }
    } finally {
      // A cancel() while we ran has already reset `loop` and started its own generation.
      if (mine === gen) {
        loop = false;
        if (!queue.length) {
          if (!failed) setActive(false);
          onBusy(false);
        }
      }
    }
  }

  return {
    /** Create and resume the AudioContext; call inside a user gesture (iOS). */
    prime: () => void ensure(),
    /** Queue one chunk. Returns false when this turn already fell back, so the caller speaks it with the browser voice. */
    enqueue(text: string, provider: TtsProvider, voice: string): boolean {
      if (failed) return false;
      let c: AudioContext;
      try {
        c = ensure();
      } catch {
        failed = true;
        onFallback([text]);
        return true;
      }
      const signal = ctrl.signal;
      const audio = (fetchImpl ?? fetch)("/api/tts", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider, voice, text }),
        signal,
      }).then(async (r) => {
        if (!r.ok) throw new Error(String(r.status));
        return c.decodeAudioData(await r.arrayBuffer());
      });
      audio.catch(() => {}); // surfaced when the loop reaches this chunk
      queue.push({ text, audio });
      onBusy(true);
      void run();
      return true;
    },
    /** The spoken reply is over (the browser voice finished too): the next reply tries the neural voice again. */
    reset() {
      failed = false;
    },
    cancel() {
      gen++;
      failed = false;
      ctrl.abort();
      ctrl = new AbortController();
      queue = [];
      loop = false;
      try {
        playing?.src.stop();
      } catch {}
      playing = null;
      setActive(false);
      onBusy(false);
    },
    /** Cancel and release the analyser (Talk closed). The shared AudioContext stays. */
    dispose() {
      this.cancel();
      analyser?.disconnect();
      analyser = null;
      ctx = null;
    },
    /** Real playback level, 0..1. */
    level(): number {
      if (!analyser || !bins || !playing) return 0;
      analyser.getByteTimeDomainData(bins);
      let sum = 0;
      for (let i = 0; i < bins.length; i++) sum += ((bins[i] - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(sum / bins.length) * 3);
    },
    playing: () => playing !== null,
  };
}
