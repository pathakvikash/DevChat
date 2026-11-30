import { describe, it, expect } from "vitest";
import { qualify, rankCompanies, targetsFor } from "@/lib/gtm/qualify";
import type { Company, Segment } from "@/lib/gtm/types";

const segment = (filters: Record<string, unknown>): Segment => ({
  id: "seg-1", label: "Large accredited schools", hypothesis: "H", priorFit: 0.6, market: "IN", filters,
});

const company = (over: Partial<Company> = {}): Company => ({
  id: "co-1", name: "Northfield Academy", domain: "northfield.edu", country: "IN",
  employees: 120, industry: "Education", socials: {}, ...over,
});

describe("reading the bar out of a segment", () => {
  it("ignores the search floor and scores headcount only on a separate bar", () => {
    expect(targetsFor(segment({ employees: { min: 10, max: 500 } })).minEmployees).toBeUndefined();
    expect(targetsFor(segment({ min_headcount: 200 })).minEmployees).toBe(200);
  });

  it("reads loose model output: strings, lists and the wrong types", () => {
    const t = targetsFor(segment({ min_enrolment: "1,200", boards: "ib, caie", prefer_groups: "true" }));
    expect(t.minEnrolment).toBe(1200);
    expect(t.boards).toEqual(["IB", "CAIE"]);
    expect(t.preferGroups).toBe(true);
  });

  it("drops a threshold that is not a usable number rather than scoring on NaN", () => {
    expect(targetsFor(segment({ min_enrolment: "lots" })).minEnrolment).toBeUndefined();
  });
});

describe("every point names the signal that produced it", () => {
  const targets = { minAnnualFee: 120_000, minEnrolment: 800, boards: ["IB", "CAIE"] };

  it("scores a school that clears every published bar as strong", () => {
    const q = qualify(company({ signals: { annualFee: 167_000, enrolment: 1_668, board: "IB" } }), targets);
    expect(q.band).toBe("strong");
    expect(q.score).toBe(1);
    expect(q.reasons.map((r) => r.signal)).toEqual(["annual fee", "enrolment", "board"]);
  });

  it("gives a reason a human can argue with, not just a number", () => {
    const q = qualify(company({ signals: { annualFee: 40_000, enrolment: 1_600, board: "IB" } }), targets);
    expect(q.reasons.find((r) => r.signal === "annual fee")?.detail).toMatch(/40,000 against a 120,000/);
    expect(q.band).not.toBe("strong");
  });

  it("weights fee above enrolment", () => {
    const cannotPay = qualify(company({ signals: { annualFee: 30_000, enrolment: 2_000, board: "IB" } }), targets);
    const smallButPays = qualify(company({ signals: { annualFee: 200_000, enrolment: 400, board: "IB" } }), targets);
    expect(smallButPays.score).toBeGreaterThan(cannotPay.score);
  });
});

describe("thin data is admitted, not punished", () => {
  const targets = { minAnnualFee: 120_000, minEnrolment: 800, boards: ["IB"], preferGroups: true };

  it("caps an unmeasured company at possible instead of calling it weak", () => {
    const q = qualify(company({ signals: { board: "IB" } }), targets);
    expect(q.band).toBe("possible");
    expect(q.missing).toContain("annual fee");
    expect(q.missing).toContain("enrolment");
  });

  it("says what it could not find, so a low score is explainable", () => {
    const q = qualify(company(), targets);
    expect(q.missing).toEqual(["annual fee", "enrolment", "board", "group"]);
    expect(q.reasons).toEqual([]);
  });

  it("scores only over what it knows", () => {
    const q = qualify(company({ signals: { annualFee: 10_000 } }), targets);
    expect(q.score).toBe(0);
  });
});

describe("ranking", () => {
  it("puts the best first and breaks ties stably, so two runs agree", () => {
    const mk = (name: string, score: number) =>
      company({ name, qualification: { score, band: "possible", reasons: [], missing: [] } });
    const ranked = rankCompanies([mk("Zeta", 0.5), mk("Alpha", 0.9), mk("Beta", 0.5)]);
    expect(ranked.map((c) => c.name)).toEqual(["Alpha", "Beta", "Zeta"]);
  });

  it("does not lose a company that was never scored", () => {
    expect(rankCompanies([company({ name: "Unscored" })])).toHaveLength(1);
  });
});
