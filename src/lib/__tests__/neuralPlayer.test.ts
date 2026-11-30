import { describe, it, expect, vi } from "vitest";
import { createNeuralPlayer } from "@/lib/neuralPlayer";

/** A fake AudioContext: a decoded "buffer" is the response text; a source plays until the test ends it. */
function setup(respond: (text: string, signal: AbortSignal) => Promise<Response>, o: { state?: string; startThrows?: boolean } = {}) {
  const played: string[] = [];
  const disconnected = vi.fn();
  const ends: (() => void)[] = [];
  const ctx = {
    state: o.state ?? "running",
    destination: {},
    resume: vi.fn(async () => {}),
    createAnalyser: () => ({ fftSize: 0, connect() {}, disconnect: disconnected, getByteTimeDomainData() {} }),
    decodeAudioData: async (b: ArrayBuffer) => new TextDecoder().decode(b),
    createBufferSource() {
      const s: any = {
        buffer: "",
        connect() {},
        start() {
          if (o.startThrows) throw new Error("boom");
          played.push(s.buffer);
          ends.push(() => s.onended?.());
        },
        stop() {
          s.onended?.();
        },
      };
      return s;
    },
  };
  const fetched: { text: string; signal: AbortSignal }[] = [];
  const onBusy = vi.fn();
  const onActive = vi.fn();
  const onFallback = vi.fn();
  const p = createNeuralPlayer({
    makeCtx: () => ctx as any,
    fetchImpl: ((_url: string, init: RequestInit) => {
      const text = JSON.parse(init.body as string).text;
      fetched.push({ text, signal: init.signal as AbortSignal });
      return respond(text, init.signal as AbortSignal);
    }) as any,
    onBusy,
    onActive,
    onFallback,
  });
  return { p, played, ends, fetched, onBusy, onActive, onFallback, disconnected };
}
const ok = (t: string) => Promise.resolve(new Response(t));
const tick = () => new Promise((r) => setTimeout(r, 0));
const hang = (_t: string, signal: AbortSignal) =>
  new Promise<Response>((_, rej) => signal.addEventListener("abort", () => rej(new Error("aborted"))));

describe("neural player", () => {
  it("makes no request until something is spoken", () => {
    expect(setup(ok).fetched).toEqual([]);
  });

  it("fetches every chunk at once and plays them in order", async () => {
    const { p, played, ends, fetched } = setup(ok);
    p.enqueue("one", "openai", "marin");
    p.enqueue("two", "openai", "marin");
    expect(fetched.map((f) => f.text)).toEqual(["one", "two"]); // the second downloads while the first plays
    await tick();
    expect(played).toEqual(["one"]);
    ends[0]();
    await tick();
    expect(played).toEqual(["one", "two"]);
  });

  it("cancel aborts in-flight fetches, stops the source and drops queued chunks", async () => {
    const { p, played, fetched, onBusy, onFallback } = setup((t, s) => (t === "one" ? ok(t) : hang(t, s)));
    p.enqueue("one", "openai", "marin");
    p.enqueue("two", "openai", "marin");
    p.enqueue("three", "openai", "marin");
    await tick();
    expect(played).toEqual(["one"]);
    p.cancel();
    expect(fetched.every((f) => f.signal.aborted)).toBe(true);
    await tick();
    expect(played).toEqual(["one"]);
    expect(onFallback).not.toHaveBeenCalled();
    expect(onBusy).toHaveBeenLastCalledWith(false);
  });

  it("a failed chunk and the rest of the turn go to the fallback; cancel starts a fresh turn", async () => {
    const { p, ends, onFallback } = setup((t) => (t === "two" ? Promise.resolve(new Response("", { status: 429 })) : ok(t)));
    p.enqueue("one", "openai", "marin");
    p.enqueue("two", "openai", "marin");
    p.enqueue("three", "openai", "marin");
    await tick();
    ends[0]();
    await tick();
    expect(onFallback).toHaveBeenCalledWith(["two", "three"]);
    expect(p.enqueue("four", "openai", "marin")).toBe(false);
    p.cancel();
    expect(p.enqueue("five", "openai", "marin")).toBe(true);
  });

  it("neuralActive is true only while a buffer plays", async () => {
    const { p, ends, onActive } = setup(ok);
    p.enqueue("one", "openai", "marin");
    await tick();
    expect(onActive).toHaveBeenLastCalledWith(true);
    ends[0]();
    await tick();
    expect(onActive).toHaveBeenLastCalledWith(false);
  });

  it("a source that cannot start, or a context that will not run, falls back and still ends not busy", async () => {
    for (const o of [{ startThrows: true }, { state: "suspended" }]) {
      const { p, onFallback, onBusy, onActive } = setup(ok, o);
      p.enqueue("one", "openai", "marin");
      await tick();
      await tick();
      expect(onFallback).toHaveBeenCalledWith(["one"]);
      expect(onBusy).toHaveBeenLastCalledWith(false);
      expect(onActive).not.toHaveBeenLastCalledWith(true);
    }
  });

  it("reset lets the next reply try the neural voice again after a failure", async () => {
    const { p } = setup(() => Promise.resolve(new Response("", { status: 500 })));
    p.enqueue("one", "openai", "marin");
    await tick();
    expect(p.enqueue("two", "openai", "marin")).toBe(false);
    p.reset();
    expect(p.enqueue("three", "openai", "marin")).toBe(true);
  });

  it("dispose stops playback and disconnects the analyser", async () => {
    const { p, disconnected } = setup(ok);
    p.enqueue("one", "openai", "marin");
    await tick();
    p.dispose();
    expect(p.playing()).toBe(false);
    expect(disconnected).toHaveBeenCalled();
  });
});
