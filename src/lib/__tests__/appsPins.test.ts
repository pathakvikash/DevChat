import { describe, it, expect } from "vitest";
import { appStatus, movePin, parsePins, resolvePins, togglePin } from "@/lib/apps/pins";

const apps = [{ id: "aa" }, { id: "bb" }, { id: "ll", kind: "link" }, { id: "cc" }];

describe("resolvePins", () => {
  it("defaults to every full app, in list order, when nothing is saved (link apps are not pinned)", () => {
    expect(resolvePins(null, apps)).toEqual(["aa", "bb", "cc"]);
  });
  it("keeps the saved order, drops removed apps and duplicates, and allows an empty list", () => {
    expect(resolvePins(["cc", "gone", "aa", "cc", "ll"], apps)).toEqual(["cc", "aa", "ll"]);
    expect(resolvePins([], apps)).toEqual([]);
  });
});

describe("togglePin and movePin", () => {
  it("pins at the end and unpins in place", () => {
    expect(togglePin(["aa"], "bb")).toEqual(["aa", "bb"]);
    expect(togglePin(["aa", "bb"], "aa")).toEqual(["bb"]);
  });
  it("moves one step and stays put at the ends", () => {
    expect(movePin(["aa", "bb", "cc"], "cc", -1)).toEqual(["aa", "cc", "bb"]);
    expect(movePin(["aa", "bb", "cc"], "aa", -1)).toEqual(["aa", "bb", "cc"]);
    expect(movePin(["aa", "bb", "cc"], "cc", 1)).toEqual(["aa", "bb", "cc"]);
    expect(movePin(["aa", "bb"], "zz", 1)).toEqual(["aa", "bb"]);
  });
});

describe("parsePins", () => {
  it("accepts a list of ids and dedupes it", () => {
    expect(parsePins(["aa", "bb", "aa"])).toEqual(["aa", "bb"]);
    expect(parsePins([])).toEqual([]);
  });
  it("rejects anything else", () => {
    expect(parsePins("aa")).toBeUndefined();
    expect(parsePins(["A"])).toBeUndefined();
    expect(parsePins([1])).toBeUndefined();
    expect(parsePins(Array(101).fill("aa"))).toBeUndefined();
  });
});

describe("appStatus", () => {
  it("maps the stored status to the launcher dot", () => {
    expect(appStatus({ status: "ok" })).toBe("ok");
    expect(appStatus({ status: "unreachable" })).toBe("offline");
    expect(appStatus({ status: "ok", approved: false })).toBe("setup");
  });
});
