import type { TtsProvider } from "@/lib/tts";

interface Deps {
  /** One shared AudioContext: the analyser sits between every source and the speakers. */
  makeCtx: () => AudioContext;
  fetchImpl?: typeof fetch;
  /** True while anything is queued or playing. */
  onBusy: (busy: boolean) => void;
  /** This chunk and the rest of the turn go to the browser voice. Called once per failure, with the chunks lost. */
  onFallback: (texts: string[]) => void;
}

type Item = { text: string; audio: Promise<AudioBuffer> };

/**
 * Plays neural speech chunks in order. Every chunk's audio is fetched the moment it is queued, so later
 * sentences download while the current one plays. cancel() drops everything and aborts the fetches in flight.
 */
export function createNeuralPlayer({ makeCtx, fetchImpl, onBusy, onFallback }: Deps) {
  let gen = 0;
  let ctrl = new AbortController();
  let queue: Item[] = [];
  let playing: { src: AudioBufferSourceNode } | null = null;
  let loop = false;
  let failed = false;
  let analyser: AnalyserNode | null = null;
  let bins: Uint8Array<ArrayBuffer> | null = null;
  let ctx: AudioContext | null = null;

  function ensure() {
    if (!ctx) {
      ctx = makeCtx();
      analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      bins = new Uint8Array(analyser.fftSize);
      analyser.connect(ctx.destination);
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  }

  function fail(from: Item[]) {
    failed = true;
    ctrl.abort();
    ctrl = new AbortController();
    queue = [];
    onFallback(from.map((i) => i.text));
  }

  async function run() {
    if (loop) return;
    loop = true;
    const mine = gen;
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
      const c = ensure();
      const src = c.createBufferSource();
      src.buffer = buf;
      src.connect(analyser!);
      playing = { src };
      await new Promise<void>((done) => {
        src.onended = () => done();
        src.start();
      });
      if (mine === gen) playing = null;
    }
    // A cancel() while we ran has already reset `loop` and started its own generation.
    if (mine === gen) {
      loop = false;
      if (!queue.length) onBusy(false);
    }
  }

  return {
    /** Create and resume the AudioContext; call inside a user gesture (iOS). */
    prime: () => void ensure(),
    /** Queue one chunk. Returns false when this turn already fell back, so the caller speaks it with the browser voice. */
    enqueue(text: string, provider: TtsProvider, voice: string): boolean {
      if (failed) return false;
      const c = ensure();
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
      onBusy(false);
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
