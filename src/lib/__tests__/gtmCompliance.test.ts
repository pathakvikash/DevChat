import { describe, it, expect } from "vitest";
import { resolveIdentifiers } from "@/lib/gtm/identifiers";
import {
  isSuppressed,
  route,
  screen,
  scoreSegments,
  suppressionSet,
  type ComplianceContext,
} from "@/lib/gtm/services";
import type { Channel, Person } from "@/lib/gtm/types";

const ctx: ComplianceContext = {
  suppressed: new Set<string>(),
  alreadyContacted: new Set<string>(),
  now: "2026-08-27T09:00:00.000Z",
};

function person(over: Partial<Person> = {}): Person {
  return {
    id: "p1", segmentId: "seg-1", firstName: "A", lastName: "B", title: "Founder",
    country: "IN", handles: {},
    company: { id: "c1", name: "Co", domain: "co.com", country: "IN", employees: 40, industry: "Education", socials: {} },
    ...over,
  };
}

const allChannels: Channel[] = ["linkedin", "email", "phone", "whatsapp", "x", "instagram", "webform"];
const screenAll = (p: Person, c = ctx) => allChannels.map((ch) => screen(p, ch, c));
const noneSentToday: Partial<Record<Channel, number>> = {};

describe("compliance gate", () => {
  it("never permits an automated call", () => {
    const d = screen(person({ phone: "+919812345678" }), "phone", ctx);
    expect(d.allowed).toBe(false);
    expect(d.code).toBe("no_automated_dialing");
  });

  it("refuses cold social contact to an EU individual", () => {
    const p = person({ country: "DE", linkedinUrl: "https://linkedin.com/in/x" });
    expect(screen(p, "linkedin", ctx).code).toBe("gdpr_no_lawful_basis");
  });

  it("allows a role address in the EU but not a personal one", () => {
    const role = person({ country: "DE", email: "hello@co.com" });
    const personal = person({ country: "DE", email: "a.b@co.com" });
    expect(screen(role, "email", ctx).allowed).toBe(true);
    expect(screen(personal, "email", ctx).code).toBe("gdpr_no_lawful_basis");
  });

  it("permits a published company role address for an EU/UK person", () => {
    const p = person({ country: "GB", company: { ...person().company, roleEmail: "info@co.com" } });
    const d = screen(p, "email", ctx);
    expect(d.allowed).toBe(true);
    expect(d.reason).toMatch(/role address/);
  });

  it("carries a rule version on every decision", () => {
    for (const d of screenAll(person())) expect(d.rule).toMatch(/^\d{4}\.\d{2}-/);
  });
});

describe("suppression", () => {
  it("matches an email from the free-text lines, case-insensitively", () => {
    const s = suppressionSet("Nope@Co.com\n", []);
    const p = person({ email: "nope@co.com" });
    expect(isSuppressed(p, s)).toBe(true);
    expect(screen(p, "email", { ...ctx, suppressed: s }).code).toBe("suppressed");
  });

  it("matches a whole domain, through the email or the company", () => {
    const s = suppressionSet("blocked.com", []);
    expect(isSuppressed(person({ email: "anyone@blocked.com" }), s)).toBe(true);
    const viaCompany = person({ company: { ...person().company, domain: "blocked.com" } });
    expect(isSuppressed(viaCompany, s)).toBe(true);
    expect(isSuppressed(person(), s)).toBe(false);
  });

  it("matches a LinkedIn URL, ignoring case and a trailing slash", () => {
    const s = suppressionSet("https://LinkedIn.com/in/Gone/", []);
    expect(isSuppressed(person({ linkedinUrl: "https://linkedin.com/in/gone" }), s)).toBe(true);
  });

  it("adds rows whose status is suppressed or replied, and no others", () => {
    const s = suppressionSet("", [
      { email: "Out@co.com", status: "suppressed" },
      { domain: "answered.com", status: "replied" },
      { email: "fine@co.com", status: "sent" },
    ]);
    expect(s.has("out@co.com")).toBe(true);
    expect(s.has("answered.com")).toBe(true);
    expect(s.has("fine@co.com")).toBe(false);
  });
});

describe("channel router", () => {
  it("prefers LinkedIn, drafted for a human rather than sent", () => {
    const p = person({ linkedinUrl: "https://linkedin.com/in/x", email: "a.b@co.com" });
    const plan = route(p, screenAll(p), noneSentToday);
    expect(plan.chosen).toBe("linkedin");
    expect(plan.action).toBe("assist");
  });

  it("falls through to email once the LinkedIn day cap is spent", () => {
    const p = person({ linkedinUrl: "https://linkedin.com/in/x", email: "a.b@co.com" });
    const plan = route(p, screenAll(p), { linkedin: 99 });
    expect(plan.chosen).toBe("email");
    expect(plan.action).toBe("send");
    expect(plan.rejected.find((r) => r.channel === "linkedin")?.why).toMatch(/cap/);
  });

  it("surfaces a number when there is no way to message the person", () => {
    const p = person({ phone: "+919812345678" });
    const plan = route(p, screenAll(p), noneSentToday);
    expect(plan.chosen).toBe("phone");
    expect(plan.action).toBe("surface");
  });

  it("skips when nothing is left", () => {
    const plan = route(person(), screenAll(person()), noneSentToday);
    expect(plan.chosen).toBeNull();
    expect(plan.action).toBe("skip");
  });

  it("records why each better channel lost, not just which one won", () => {
    const p = person({ email: "a.b@co.com" });
    const plan = route(p, screenAll(p), noneSentToday);
    expect(plan.chosen).toBe("email");
    expect(plan.rejected.some((r) => r.channel === "linkedin")).toBe(true);
  });

  it("never routes to a suppressed contact", () => {
    const p = person({ linkedinUrl: "https://linkedin.com/in/x", email: "a.b@co.com" });
    const c = { ...ctx, suppressed: suppressionSet("co.com", []) };
    expect(route(p, screenAll(p, c), noneSentToday).action).toBe("skip");
  });
});

describe("the router's company pass", () => {
  it("does not route to a channel that holds no company identifier", () => {
    const p = person({ email: "not-an-email" });
    const plan = route(p, screenAll(p), noneSentToday, resolveIdentifiers(p));
    expect(plan.chosen).not.toBe("email");
  });

  it("routes to a company channel when one genuinely exists", () => {
    const p = person({ company: { ...person().company, webFormUrl: "https://co.com/contact" } });
    const plan = route(p, screenAll(p), noneSentToday, resolveIdentifiers(p));
    expect(plan.chosen).toBe("webform");
    expect(plan.rationale).toMatch(/goes to the company/);
  });

  it("prefers a direct channel over a company one", () => {
    const p = person({
      linkedinUrl: "https://linkedin.com/in/x",
      company: { ...person().company, webFormUrl: "https://co.com/contact" },
    });
    expect(route(p, screenAll(p), noneSentToday, resolveIdentifiers(p)).chosen).toBe("linkedin");
  });
});

describe("evidence ledger", () => {
  const seg = [{ id: "seg-1", label: "L", hypothesis: "H", priorFit: 0.5, filters: {}, market: "IN" }];
  const plans = [{ personId: "p1", chosen: "email" as Channel, action: "send" as const, rationale: "", rejected: [] }];
  const sends = (n: number) => Array.from({ length: n }, () => ({ personId: "p1", state: "sent" }));
  const reply = (verdict: "supports" | "undermines", i: number) => ({
    personId: `p${i}`, segmentId: "seg-1", hypothesisVerdict: verdict, hot: false, at: "",
  });

  it("refuses a verdict under 10 sends", () => {
    const [score] = scoreSegments(seg, [person()], plans, sends(9), []);
    expect(score!.verdict).toBe("too_early");
  });

  it("calls a segment promising once support outweighs contradiction", () => {
    const [score] = scoreSegments(seg, [person()], plans, sends(12), [reply("supports", 1), reply("supports", 2)]);
    expect(score!.verdict).toBe("promising");
    expect(score!.reachable).toBe(1);
  });

  it("calls it dead when replies come back and none support the claim", () => {
    const replies = Array.from({ length: 5 }, (_, i) => reply("undermines", i));
    const [score] = scoreSegments(seg, [person()], plans, sends(12), replies);
    expect(score!.verdict).toBe("dead");
  });
});
