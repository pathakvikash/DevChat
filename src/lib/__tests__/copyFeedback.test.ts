import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCopier } from "@/lib/copyFeedback";

describe("createCopier", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("flags Copied for 1.5 s after a successful write, then clears", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const states: boolean[] = [];
    const c = createCopier({ write, onChange: (v) => states.push(v), onError: vi.fn() });
    expect(await c.copy("hi")).toBe(true);
    expect(write).toHaveBeenCalledWith("hi");
    expect(states).toEqual([true]);
    vi.advanceTimersByTime(1499);
    expect(states).toEqual([true]);
    vi.advanceTimersByTime(1);
    expect(states).toEqual([true, false]);
  });

  it("a second copy restarts the timer", async () => {
    const states: boolean[] = [];
    const c = createCopier({ write: async () => {}, onChange: (v) => states.push(v), onError: vi.fn() });
    await c.copy("a");
    vi.advanceTimersByTime(1000);
    await c.copy("b");
    vi.advanceTimersByTime(1000);
    expect(states.at(-1)).toBe(true);
    vi.advanceTimersByTime(500);
    expect(states.at(-1)).toBe(false);
  });

  it("reports a failed write through onError and never shows Copied", async () => {
    const onError = vi.fn();
    const states: boolean[] = [];
    const c = createCopier({ write: () => Promise.reject(new Error("denied")), onChange: (v) => states.push(v), onError });
    expect(await c.copy("x")).toBe(false);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(states).not.toContain(true);
  });

  it("stop() cancels the pending reset", async () => {
    const states: boolean[] = [];
    const c = createCopier({ write: async () => {}, onChange: (v) => states.push(v), onError: vi.fn() });
    await c.copy("x");
    c.stop();
    vi.advanceTimersByTime(5000);
    expect(states).toEqual([true]);
  });
});
