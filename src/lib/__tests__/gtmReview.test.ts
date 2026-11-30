import { describe, it, expect } from "vitest";
import { campaignFromRows, rowToPerson } from "@/lib/gtm/rows";
import { dueFollowUps, DEFAULT_POLICY } from "@/lib/gtm/followup";
import { isSuppressed, screen, suppressionSet, type ComplianceContext } from "@/lib/gtm/services";
import type { Person } from "@/lib/gtm/types";

const ctx = (suppressed = new Set<string>()): ComplianceContext => ({ suppressed, alreadyContacted: new Set(), now: "2026-11-30T09:00:00.000Z" });
const now = new Date("2026-11-30T09:00:00.000Z");

function person(over: Partial<Person> = {}): Person {
  return {
    id: "p1", segmentId: "s", firstName: "A", lastName: "B", title: "Head", country: "IN", handles: {},
    company: { id: "c", name: "Co", domain: "co.com", country: "IN", employees: 40, industry: "Education", socials: {} },
    ...over,
  };
}

describe("country", () => {
  it("maps the UK alias and names to codes, so GDPR applies", () => {
    expect(rowToPerson({ status: "new", id: "1", country: "UK" }).country).toBe("GB");
    expect(rowToPerson({ status: "new", id: "1", country: "Germany" }).country).toBe("DE");
    const p = rowToPerson({ status: "new", id: "1", country: "UK", linkedinUrl: "https://linkedin.com/in/x" });
    expect(screen(p, "linkedin", ctx()).code).toBe("gdpr_no_lawful_basis");
  });

  it("fails closed on an empty or unknown country", () => {
    expect(screen(person({ country: "", linkedinUrl: "https://linkedin.com/in/x" }), "linkedin", ctx()).code).toBe("gdpr_no_lawful_basis");
    expect(rowToPerson({ status: "new", id: "1", country: "Narnia", companyCountry: "IN" }).country).toBe("");
  });
});

describe("suppression", () => {
  it("covers the company role email and its domain", () => {
    const p = person({ country: "DE", company: { ...person().company, roleEmail: "hello@acme.com", domain: "other.com" } });
    expect(isSuppressed(p, suppressionSet("acme.com", []))).toBe(true);
    expect(screen(p, "email", ctx(suppressionSet("hello@acme.com", []))).code).toBe("suppressed");
  });

  it("matches parent domains and tidies pasted tokens", () => {
    const p = person({ email: "bob@eu.acme.com" });
    expect(isSuppressed(p, suppressionSet("acme.com", []))).toBe(true);
    expect(isSuppressed(person({ company: { ...person().company, domain: "www.acme.com" } }), suppressionSet("<https://acme.com/about>,", []))).toBe(true);
    expect(isSuppressed(person({ email: "x@y.com" }), suppressionSet("mailto:X@Y.com.", []))).toBe(true);
  });

  it("normalises LinkedIn URLs on both sides and reads row linkedinUrl and status case-insensitively", () => {
    const p = person({ linkedinUrl: "https://www.linkedin.com/in/jo/?utm=1" });
    expect(isSuppressed(p, suppressionSet("http://linkedin.com/in/jo", []))).toBe(true);
    const set = suppressionSet("", [{ status: "Suppressed", linkedinUrl: "https://uk.linkedin.com/in/jo/" }]);
    expect(isSuppressed(p, set)).toBe(true);
  });
});

describe("campaignFromRows", () => {
  const sent = { status: "sent", id: "p1", email: "a@b.com", channel: "email" };

  it("drops a row whose lastSentAt is not a real date, with a reason, so it is never due", () => {
    for (const bad of ["not a date", "9999-01-01", "0001-01-01"]) {
      const c = campaignFromRows([{ ...sent, lastSentAt: bad, touch: 1 }], now);
      expect(c.people).toHaveLength(0);
      expect(c.dropped).toEqual([{ id: "p1", reason: "bad_last_sent_at" }]);
      expect(dueFollowUps(c, DEFAULT_POLICY, now).due).toHaveLength(0);
    }
  });

  it("clamps touch", () => {
    const c = campaignFromRows([{ ...sent, lastSentAt: "2026-01-01", touch: 9999 }], now);
    expect(c.events.length).toBe(10);
  });

  it("skips rows with no id instead of merging them", () => {
    const c = campaignFromRows([{ status: "new" }, { status: "new", id: "" }], now);
    expect(c.people).toHaveLength(0);
    expect(c.dropped.map((d) => d.reason)).toEqual(["no_id", "no_id"]);
  });
});
