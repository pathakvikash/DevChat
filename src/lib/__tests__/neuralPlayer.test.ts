import { describe, it, expect, vi } from "vitest";
import { createNeuralPlayer } from "@/lib/neuralPlayer";

/** A fake AudioContext: a decoded "buffer" is the response text; a source plays until the test ends it. */
function setup(respond: (text: string, signal: AbortSignal) => Promise<Response>) {
  const played: string[] = [];
  const ends: (() => void)[] = [];
  const ctx = {
    state: "running",
    destination: {},
    resume: vi.fn(),
    createAnalyser: () => ({ fftSize: 0, connect() {}, getByteTimeDomainData() {} }),
    decodeAudioData: async (b: ArrayBuffer) => new TextDecoder().decode(b),
    createBufferSource() {
      const s: any = {
        buffer: "",
        connect() {},
        start() {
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
  const onFallback = vi.fn();
  const p = createNeuralPlayer({
    makeCtx: () => ctx as any,
    fetchImpl: ((_url: string, init: RequestInit) => {
      const text = JSON.parse(init.body as string).text;
      fetched.push({ text, signal: init.signal as AbortSignal });
      return respond(text, init.signal as AbortSignal);
    }) as any,
    onBusy,
    onFallback,
  });
  return { p, played, ends, fetched, onBusy, onFallback };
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
});
