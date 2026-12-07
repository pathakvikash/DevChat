import { describe, expect, it } from "vitest";
import { LINK_FRESH_MS, MAX_SITES } from "@/lib/teams/config";
import { desktopsHealth, setupSteps, sitesProblem } from "@/lib/teams/desktopSetup";

const now = Date.parse("2026-12-07T12:00:00Z");
const seen = (agoMs: number) => ({ lastSeenAt: new Date(now - agoMs).toISOString() });

describe("desktopsHealth", () => {
  it("reads the desktops field; anything else (no token, junk) is unpaired", () => {
    expect(desktopsHealth({ protocol: 1, desktops: "ready" })).toBe("ready");
    expect(desktopsHealth({ desktops: "no-docker" })).toBe("no-docker");
    expect(desktopsHealth({ desktops: "off" })).toBe("off");
    expect(desktopsHealth({ protocol: 1 })).toBe("unpaired");
    expect(desktopsHealth(null)).toBe("unpaired");
    expect(desktopsHealth({ desktops: "maybe" })).toBe("unpaired");
  });
});

describe("setupSteps", () => {
  it("ticks off -> no-docker -> ready -> linked, and is done only with all three", () => {
    expect(setupSteps("off", [], now)).toEqual({ bridge: false, docker: false, linked: false, done: false });
    expect(setupSteps("no-docker", [], now)).toMatchObject({ bridge: true, docker: false, done: false });
    expect(setupSteps("ready", [], now)).toMatchObject({ bridge: true, docker: true, linked: false, done: false });
    expect(setupSteps("ready", [seen(1000)], now).done).toBe(true);
  });
  it("a link not seen yet, or seen too long ago, does not count", () => {
    expect(setupSteps("ready", [{ lastSeenAt: null }], now).linked).toBe(false);
    expect(setupSteps("ready", [seen(LINK_FRESH_MS + 1)], now).linked).toBe(false);
    expect(setupSteps("ready", [seen(LINK_FRESH_MS + 1), seen(5)], now).linked).toBe(true);
  });
});

describe("sitesProblem", () => {
  it("accepts web addresses and says what is wrong otherwise", () => {
    expect(sitesProblem([])).toBeNull();
    expect(sitesProblem(["https://example.com", "http://localhost:3000"])).toBeNull();
    expect(sitesProblem(["example.com"])).toContain("example.com");
    expect(sitesProblem(["ftp://example.com"])).not.toBeNull();
    expect(sitesProblem(Array.from({ length: MAX_SITES + 1 }, (_, i) => `https://s${i}.example.com`))).toContain(String(MAX_SITES));
  });
});
