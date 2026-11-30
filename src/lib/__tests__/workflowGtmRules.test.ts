import { describe, it, expect } from "vitest";
import { applyGtmRule, type GtmRow } from "@/lib/workflows/gtmRun";
import { CATALOG, ADDABLE_TYPES, parseConfig } from "@/lib/workflows/catalog";
import { GTM_ACCOUNT_COLUMNS, GTM_OUTREACH_COLUMNS } from "@/lib/workflows/tables";
import { campaignFromRows } from "@/lib/gtm/rows";

const now = new Date("2026-11-30T09:00:00.000Z");
const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
const run = (rule: Parameters<typeof applyGtmRule>[0], rows: GtmRow[], over: { market?: string; suppress?: string } = {}) =>
  applyGtmRule(rule, rows, { market: "IN", suppress: "", now, ...over });

type Over = Record<string, unknown>;
const person = (id: string, over: Over = {}): GtmRow => ({
  id, segmentId: "s1", firstName: "Asha", lastName: id, title: "Head", country: "IN",
  company: "Co", domain: `${id}.example.in`, companyCountry: "IN", linkedinUrl: `https://www.linkedin.com/in/${id}`, ...over, status: String(over.status ?? "new"),
});

describe("gtmRules: accounts", () => {
  const rows: GtmRow[] = [
    { status: "new", company: "Small", domain: "small.in", companyCountry: "IN", employees: 5 },
    { status: "new", company: "Big", domain: "big.in", companyCountry: "IN", employees: 200 },
    { status: "new", company: "Abroad", domain: "abroad.de", companyCountry: "DE", employees: 500 },
    { status: "disqualified", company: "Out", domain: "out.in", companyCountry: "IN", employees: 900 },
  ];
  it("ranks by fit score, tags reasons, and takes out other markets", () => {
    const r = run("accounts", rows);
    expect(r.items.map((i) => i.company)).toEqual(["Big", "Small"]);
    expect(r.items[0]).toMatchObject({ fitScore: 1, band: "strong" });
    expect(r.items[1]!.fitScore).toBe(0);
    expect(r.items[0]!.reasons.length).toBeGreaterThan(0);
    expect(r.count).toBe(2);
    expect(r.removed).toHaveLength(1);
    expect(r.removed[0]).toMatchObject({ company: "Abroad" });
    expect(r.removed[0]!.reasons[0]).toContain("DE");
  });
  it("accepts several markets", () => {
    expect(run("accounts", rows, { market: "IN, de" }).count).toBe(3);
  });
});

describe("gtmRules: outreach", () => {
  it("removes a suppressed email and a suppressed domain, and keeps the rest", () => {
    const r = run("outreach", [
      person("a", { email: "a@a.example.in", linkedinUrl: "" }),
      person("b", { email: "b@b.example.in" }),
      person("c"),
    ], { suppress: "a@a.example.in\nb.example.in" });
    expect(r.items.map((i) => i.id)).toEqual(["c"]);
    expect(r.removed.map((i) => i.id).sort()).toEqual(["a", "b"]);
    expect(r.removed[0]!.reasons[0]).toContain("suppressed");
  });

  it("does not route an EU personal email to email", () => {
    const r = run("outreach", [person("d", { country: "DE", companyCountry: "DE", email: "dieter@gmail.com", linkedinUrl: "" })], { market: "DE" });
    expect(r.items).toHaveLength(0);
    expect(r.removed).toHaveLength(1);
    expect(r.removed[0]!.reasons.join(" ")).toContain("email");
  });

  it("routes LinkedIn as assisted and an Indian email as send, with the reason", () => {
    const li = run("outreach", [person("e")]).items[0]!;
    expect(li).toMatchObject({ channel: "linkedin", mode: "assist" });
    const em = run("outreach", [person("f", { linkedinUrl: "", email: "f@f.example.in" })]).items[0]!;
    expect(em).toMatchObject({ channel: "email", mode: "send" });
    expect(em.reasons.length).toBeGreaterThan(0);
  });

  it("counts what went out today against the daily cap, and what it routes itself", () => {
    const sentToday = Array.from({ length: 8 }, (_, i) => person(`s${i}`, { status: "sent", channel: "linkedin", lastSentAt: daysAgo(0), touch: 1 }));
    const r = run("outreach", [...sentToday, person("g", { email: "g@g.example.in" })]);
    expect(r.items[0]).toMatchObject({ id: "g", channel: "email" });
  });

  it("takes out people outside the market and rows with no id", () => {
    const r = run("outreach", [person("h", { country: "US", companyCountry: "US" }), person("", {})]);
    expect(r.items).toHaveLength(0);
    expect(r.removed).toHaveLength(2);
  });
});

describe("gtmRules: followups", () => {
  const sent = (id: string, over: Over = {}): GtmRow => person(id, { status: "sent", email: `${id}@${id}.example.in`, channel: "email", touch: 1, lastSentAt: daysAgo(10), ...over });

  it("lists who is due and never a replied row", () => {
    const r = run("followups", [sent("due"), sent("replied", { status: "replied", repliedAt: daysAgo(2) }), sent("recent", { lastSentAt: daysAgo(1) })]);
    expect(r.items.map((i) => i.id)).toEqual(["due"]);
    expect(r.items[0]).toMatchObject({ touch: 2, channel: "email" });
    const gone = Object.fromEntries(r.removed.map((x) => [x.id, x.reasons[0]]));
    expect(gone).toMatchObject({ replied: "replied", recent: "not_yet_due" });
  });

  it("respects the suppression list and drops a nonsense send date", () => {
    const r = run("followups", [sent("x"), sent("y", { lastSentAt: "9999-01-01" })], { suppress: "x.example.in" });
    expect(r.items).toHaveLength(0);
    expect(r.removed.find((i) => i.id === "x")!.reasons[0]).toContain("suppressed");
    expect(r.removed.find((i) => i.id === "y")!.reasons[0]).toBe("bad_last_sent_at");
  });
});

describe("gtmRules: scoreboard", () => {
  it("scores each segment, too early on a handful of sends", () => {
    const r = run("scoreboard", [person("a", { segmentId: "s1" }), person("b", { segmentId: "s2", status: "sent", lastSentAt: daysAgo(3), touch: 1, channel: "email", email: "b@b.example.in" })]);
    expect(r.items.map((i) => i.segmentId).sort()).toEqual(["s1", "s2"]);
    expect(r.items.every((i) => i.verdict === "too_early")).toBe(true);
    expect(r.items.find((i) => i.segmentId === "s2")).toMatchObject({ sent: 1, prospects: 1 });
  });
});

describe("gtmRules: shape", () => {
  it("is addable, a Logic card, and its table columns hold every name rows.ts reads", () => {
    expect(ADDABLE_TYPES).toContain("gtmRules");
    expect(CATALOG.gtmRules.category).toBe("Logic");
    expect(parseConfig("gtmRules", {}).config).toMatchObject({ rule: "accounts", market: "{{vars.market}}" });
    const keys = new Set(GTM_OUTREACH_COLUMNS.map((c) => c.key));
    for (const k of ["id", "segmentId", "firstName", "lastName", "title", "country", "linkedinUrl", "email", "phone", "x", "instagram", "whatsapp", "channel", "touch", "lastSentAt", "repliedAt", "domain", "company", "companyCountry", "roleEmail", "webFormUrl", "companyWhatsapp"]) expect(keys.has(k), k).toBe(true);
    expect(new Set(GTM_ACCOUNT_COLUMNS.map((c) => c.key)).has("fitScore")).toBe(true);
    expect(GTM_OUTREACH_COLUMNS.find((c) => c.key === "touch")!.type).toBe("number");
    expect(campaignFromRows([], now).people).toEqual([]);
  });
});
