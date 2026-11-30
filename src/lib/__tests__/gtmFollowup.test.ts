import { describe, it, expect } from "vitest";
import { DEFAULT_POLICY, dueFollowUps, skipSummary, touchStats } from "@/lib/gtm/followup";
import { campaignFromRows, type RowItem } from "@/lib/gtm/rows";
import type { Campaign, Channel, OutreachEvent, Person } from "@/lib/gtm/types";

const DAY = 86_400_000;
const T0 = new Date("2026-08-01T09:00:00.000Z");
const at = (days: number) => new Date(T0.getTime() + days * DAY).toISOString();

function person(id: string, over: Partial<Person["company"]> = {}): Person {
  return {
    id, segmentId: "seg-1", firstName: "Priya", lastName: "Nair", title: "Principal",
    country: "IN", handles: {},
    company: {
      id: "c1", name: "Northfield", domain: "northfield.edu", country: "IN",
      employees: 120, industry: "Education", socials: {}, ...over,
    },
  };
}

function campaign(over: Partial<Campaign> = {}): Campaign {
  return {
    id: "c", createdAt: at(0), segments: [], people: [], events: [], replies: [], meetings: [], drafts: [],
    ...over,
  };
}

const sent = (personId: string, days: number, channel: Channel = "email", touch = 1): OutreachEvent => ({
  id: `e-${personId}-${touch}`, personId, segmentId: "seg-1", channel, state: "sent", at: at(days), touch,
});

const reply = (personId: string, days: number) => ({
  personId, segmentId: "seg-1", hypothesisVerdict: "neutral" as const, hot: false, at: at(days),
});

describe("who is due", () => {
  it("waits the policy gap before the first follow-up", () => {
    const c = campaign({ people: [person("p1")], events: [sent("p1", 0)] });
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(2))).due).toHaveLength(0);
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(3))).due).toHaveLength(1);
  });

  it("numbers the touch from what actually went out", () => {
    const c = campaign({ people: [person("p1")], events: [sent("p1", 0), sent("p1", 3, "email", 2)] });
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(10))).due[0]?.touch).toBe(3);
  });

  it("uses the second gap for the third touch, not the first", () => {
    const c = campaign({ people: [person("p1")], events: [sent("p1", 0), sent("p1", 3, "email", 2)] });
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(8))).due).toHaveLength(0);
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(10))).due).toHaveLength(1);
  });

  it("stops at the touch ceiling", () => {
    const c = campaign({
      people: [person("p1")],
      events: [sent("p1", 0), sent("p1", 3, "email", 2), sent("p1", 10, "email", 3)],
    });
    const plan = dueFollowUps(c, DEFAULT_POLICY, new Date(at(30)));
    expect(plan.due).toHaveLength(0);
    expect(plan.skipped[0]?.reason).toBe("max_touches");
  });
});

describe("what ends a sequence", () => {
  it("stops on any reply, including a rejection", () => {
    const c = campaign({ people: [person("p1")], events: [sent("p1", 0)], replies: [reply("p1", 1)] });
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(9))).skipped[0]?.reason).toBe("replied");
  });

  it("stops once a meeting is booked", () => {
    const c = campaign({ people: [person("p1")], events: [sent("p1", 0)], meetings: [{ personId: "p1" }] });
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(9))).skipped[0]?.reason).toBe("booked");
  });

  it("does not follow up a draft that was only ever queued", () => {
    const c = campaign({
      people: [person("p1")],
      events: [{ id: "e1", personId: "p1", segmentId: "seg-1", channel: "linkedin", state: "queued", at: at(0) }],
    });
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(9))).skipped[0]?.reason).toBe("never_sent");
  });
});

describe("a bounce changes the channel", () => {
  const bounce: OutreachEvent = { id: "b1", personId: "p1", segmentId: "seg-1", channel: "email", state: "bounced", at: at(0) };

  it("moves to the company web form rather than resending to a dead address", () => {
    const c = campaign({
      people: [person("p1", { webFormUrl: "https://northfield.edu/contact" })],
      events: [sent("p1", 0), bounce],
    });
    const [d] = dueFollowUps(c, DEFAULT_POLICY, new Date(at(4))).due;
    expect(d?.channel).toBe("webform");
    expect(d?.switchedFrom).toBe("email");
  });

  it("stops when the address bounced and nothing else reaches them", () => {
    const c = campaign({ people: [person("p1")], events: [sent("p1", 0), bounce] });
    expect(dueFollowUps(c, DEFAULT_POLICY, new Date(at(4))).skipped[0]?.reason).toBe("bounced_no_alternative");
  });
});

describe("reporting", () => {
  it("orders skip reasons by how many people each accounts for", () => {
    const c = campaign({
      people: [person("p1"), person("p2"), person("p3")],
      events: [sent("p1", 0)],
      replies: [reply("p1", 1)],
    });
    expect(skipSummary(dueFollowUps(c, DEFAULT_POLICY, new Date(at(9))))[0]).toEqual({ reason: "never_sent", count: 2 });
  });

  it("counts contacts and messages separately", () => {
    const c = campaign({
      people: [person("p1"), person("p2")],
      events: [sent("p1", 0), sent("p1", 3, "email", 2), sent("p1", 10, "email", 3), sent("p2", 0)],
    });
    expect(touchStats(c)).toEqual({ contacted: 2, messages: 4, perContact: 2 });
  });

  it("does not count a queued draft as a message", () => {
    const c = campaign({
      people: [person("p1")],
      events: [{ id: "e1", personId: "p1", segmentId: "seg-1", channel: "linkedin", state: "queued", at: at(0) }],
    });
    expect(touchStats(c)).toEqual({ contacted: 0, messages: 0, perContact: 0 });
  });
});

describe("campaignFromRows", () => {
  const row = (over: Record<string, unknown>): RowItem => ({
    id: "r1", segmentId: "seg-1", firstName: "Priya", lastName: "Nair", email: "priya@northfield.edu",
    domain: "northfield.edu", country: "IN", status: "sent", ...over,
  });

  it("turns sends, replies and suppression into follow-up inputs", () => {
    const rows = [
      row({ id: "a", lastSentAt: at(0), touch: 1 }),
      row({ id: "b", lastSentAt: at(0), touch: 1, status: "replied", repliedAt: at(1) }),
      row({ id: "c", lastSentAt: at(0), touch: 1, status: "suppressed" }),
      row({ id: "d", status: "new" }),
      row({ id: "e", lastSentAt: at(0), touch: 3 }),
    ];
    const c = campaignFromRows(rows, new Date(at(9)));
    const plan = dueFollowUps(c, DEFAULT_POLICY, new Date(at(9)));
    expect(plan.due.map((d) => d.personId)).toEqual(["a"]);
    expect(Object.fromEntries(plan.skipped.map((s) => [s.personId, s.reason]))).toEqual({
      b: "replied", d: "never_sent", e: "max_touches",
    });
    expect(c.people.some((p) => p.id === "c")).toBe(false);
  });

  it("fills safe defaults for a sparse row, so the rules never throw", () => {
    const c = campaignFromRows([{ status: "new", id: "p1" }], new Date(at(0)));
    const p = c.people[0]!;
    expect(p.company.socials).toEqual({});
    expect(p.handles).toEqual({});
    expect(() => dueFollowUps(c, DEFAULT_POLICY, new Date(at(1)))).not.toThrow();
  });
});
