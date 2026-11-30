import { describe, it, expect } from "vitest";
import { isCollectable, isOperatingMarket, marketContext, parseMarkets, pinGeo } from "@/lib/gtm/market";
import { mapRecord, sift } from "@/lib/gtm/discovery";
import type { RawPersonRecord, Segment } from "@/lib/gtm/types";

const segment: Segment = {
  id: "seg-1", label: "L", hypothesis: "H", priorFit: 0.6, market: "IN", filters: {},
};

const record = (over: Record<string, unknown> = {}): RawPersonRecord => {
  const base: Record<string, unknown> = {
    first_name: "Priya", last_name: "Nair", company_domain: "vidyavihar.com",
    geo: "IN", company_geo: "IN", linkedin_url: "https://linkedin.com/in/priya-nair",
    ...over,
  };
  for (const k of Object.keys(base)) if (base[k] === undefined) delete base[k];
  return base as RawPersonRecord;
};

describe("parseMarkets", () => {
  it("defaults to IN when empty", () => {
    expect(parseMarkets("")).toEqual(["IN"]);
    expect(parseMarkets(" , ")).toEqual(["IN"]);
  });

  it("upper-cases, trims and keeps every listed market once", () => {
    expect(parseMarkets("IN, gb")).toEqual(["IN", "GB"]);
    expect(parseMarkets("in,IN,gb")).toEqual(["IN", "GB"]);
  });
});

describe("in-market checks", () => {
  it("treats unknown countries as not in market", () => {
    expect(isOperatingMarket("", ["IN"])).toBe(false);
    expect(isOperatingMarket(undefined, ["IN"])).toBe(false);
    expect(isOperatingMarket("US", ["IN", "GB"])).toBe(false);
    expect(isOperatingMarket(" gb ", ["IN", "GB"])).toBe(true);
  });

  it("needs the person in market, not merely their employer", () => {
    expect(isCollectable("IN", "IN", ["IN"])).toBe(true);
    expect(isCollectable("IN", "DE", ["IN"])).toBe(false);
    expect(isCollectable("IN", "", ["IN"])).toBe(false);
  });

  it("does not launder a record with no country into the market", () => {
    const p = mapRecord(record({ geo: undefined, company_geo: undefined }), { ...segment, market: "" }, "p1")!;
    expect(isCollectable(p.company.country, p.country, ["IN"])).toBe(false);
  });

  it("keeps a person whose own country is unstated but whose employer is in market", () => {
    const out = sift([record({ geo: undefined })], segment, { perCompany: 2, limit: 5 }, new Set(), (i) => `p-${i}`, ["IN"]);
    expect(out.people).toHaveLength(1);
    expect(out.people[0]!.country).toBe("IN");
  });
});

describe("pinGeo", () => {
  it("clamps a market outside the list to the first one", () => {
    expect(pinGeo("US", ["IN"])).toEqual({ geo: "IN", overriddenFrom: "US" });
    expect(pinGeo("US", ["GB", "IN"])).toEqual({ geo: "GB", overriddenFrom: "US" });
  });

  it("keeps an in-market request and defaults a missing one", () => {
    expect(pinGeo("gb", ["IN", "GB"])).toEqual({ geo: "GB" });
    expect(pinGeo(null, ["IN"])).toEqual({ geo: "IN" });
  });

  it("clamps rather than throws", () => {
    expect(() => pinGeo("ZZ", ["IN"])).not.toThrow();
  });
});

describe("marketContext", () => {
  it("names every market", () => {
    const s = marketContext(["IN", "GB"]);
    expect(s).toMatch(/IN, GB/);
  });
});
