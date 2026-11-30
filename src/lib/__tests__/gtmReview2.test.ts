import { describe, it, expect } from "vitest";
import { applyGtmRule, type GtmRow } from "@/lib/workflows/gtmRun";
import { suppressionSet, targetFor } from "@/lib/gtm/services";
import { campaignFromRows, rowToPerson } from "@/lib/gtm/rows";
import { testRule } from "@/lib/workflows/filterRules";
import { buildTemplate } from "@/lib/workflows/templates";
import { checkGraph } from "@/lib/workflows/graph";

const now = new Date("2026-11-30T09:00:00.000Z");
const ago = (n: number) => new Date(now.getTime() - n * 86_400_000).toISOString();
type Over = Record<string, unknown>;
const row = (id: string, over: Over = {}): GtmRow => ({
  id, segmentId: "s1", firstName: "Asha", lastName: id, title: "Head", country: "IN", company: "Co", domain: `${id}.example.in`,
  companyCountry: "IN", linkedinUrl: `https://www.linkedin.com/in/${id}`, ...over, status: String(over.status ?? "new"),
});
const run = (rule: Parameters<typeof applyGtmRule>[0], rows: GtmRow[], over: Partial<Parameters<typeof applyGtmRule>[2]> = {}) =>
  applyGtmRule(rule, rows, { market: "IN, DE", suppress: "", now, ...over });

describe("release (the re-check at approval)", () => {
  const drafted = (id: string, over: Over = {}) => row(id, { status: "approved", channel: "linkedin", mode: "assist", draft: "hello", ...over });

  it("posts a clear draft with where it goes", () => {
    const r = run("release", [drafted("a")]);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ id: "a", channel: "linkedin", to: "https://www.linkedin.com/in/a", draft: "hello" });
  });

  it("drops a draft whose domain was added to the suppress list after drafting", () => {
    const r = run("release", [drafted("a"), drafted("b")], { suppress: "a.example.in" });
    expect(r.items.map((i) => i.id)).toEqual(["b"]);
    expect(r.removed[0]!.reasons[0]).toContain("suppressed");
  });

  it("drops a contact who replied, and one whose company replied in the table meanwhile", () => {
    const r = run("release", [drafted("a", { repliedAt: ago(1) }), drafted("b"), drafted("c")], { context: [row("b", { status: "replied", repliedAt: ago(1) }), drafted("c")] });
    expect(r.items.map((i) => i.id)).toEqual(["c"]);
    expect(r.removed.map((i) => i.id).sort()).toEqual(["a", "b"]);
  });

  it("uses the role address for an EU contact, never the person's own email", () => {
    const eu = drafted("d", { country: "DE", companyCountry: "DE", channel: "email", email: "hans@gmx.de", roleEmail: "info@d.example.in", linkedinUrl: "" });
    const out = run("release", [eu]).items[0]!;
    expect(out.to).toBe("info@d.example.in");
    expect(JSON.stringify(out)).not.toContain("hans@gmx.de");
    expect(run("release", [drafted("e", { country: "DE", companyCountry: "DE", channel: "email", email: "hans@gmx.de", linkedinUrl: "" })]).items).toHaveLength(0);
  });
});

describe("outreach routing target and caps", () => {
  it("puts the approved address on the item: the role address in the EU", () => {
    const r = run("outreach", [row("f", { country: "DE", companyCountry: "DE", email: "hans@gmx.de", roleEmail: "hello@f.example.in", linkedinUrl: "" })]);
    expect(r.items[0]).toMatchObject({ channel: "email", to: "hello@f.example.in" });
  });

  it("counts rows already drafted or approved today against the cap, once each", () => {
    const queued = Array.from({ length: 8 }, (_, i) => row(`q${i}`, { status: i % 2 ? "drafted" : "approved", channel: "linkedin", draftedAt: now.toISOString() }));
    const old = row("old", { status: "drafted", channel: "linkedin", draftedAt: ago(3) });
    const r = run("outreach", [...queued, old, row("g", { email: "g@g.example.in" })]);
    expect(r.items[0]).toMatchObject({ id: "g", channel: "email" });
  });
});

describe("follow-ups: only what is due can be offered", () => {
  const sent = (id: string, over: Over = {}) => row(id, { status: "sent", email: `${id}@${id}.example.in`, channel: "email", touch: 1, lastSentAt: ago(10), followUpDraft: "stale", ...over });
  it("keeps not-yet-due, replied and suppressed rows out of the items (the list `onlyRows` offers)", () => {
    const r = run("followups", [sent("due"), sent("recent", { lastSentAt: ago(1) }), sent("rep", { status: "replied", repliedAt: ago(1) }), sent("sup", { status: "Suppressed" }), sent("listed")], { suppress: "listed.example.in" });
    expect(r.items.map((i) => i.id)).toEqual(["due"]);
    expect(r.removed.map((i) => i.id).sort()).toEqual(["listed", "recent", "rep", "sup"]);
  });
  it("the template offers only the saved rows and re-checks before posting", () => {
    const g = buildTemplate("gtm-followups", "m", "", "t2", "c1").graph;
    expect(g.nodes.find((n) => n.id === "approve")!.config.onlyRows).toBe("{{save.items}}");
    expect(g.nodes.find((n) => n.id === "release")).toMatchObject({ type: "gtmRules", config: { rule: "release" } });
    expect(checkGraph(g).filter((i) => !i.warning)).toEqual([]);
  });
});

describe("status case and free-mail domains", () => {
  it("reads Suppressed in any case", () => {
    expect(campaignFromRows([row("a", { status: "SUPPRESSED" })], now).people).toHaveLength(0);
  });
  it("does not suppress a whole free-mail domain from a row's company domain", () => {
    const set = suppressionSet("", [{ status: "replied", domain: "gmail.com", email: "x@gmail.com" }, { status: "replied", domain: "acme.com" }]);
    expect(set.has("gmail.com")).toBe(false);
    expect(set.has("x@gmail.com")).toBe(true);
    expect(set.has("acme.com")).toBe(true);
  });
});

describe("accounts and drafts", () => {
  it("marks accounts the market rule removed as disqualified in `all`, others unchanged", () => {
    const r = run("accounts", [{ status: "new", company: "In", domain: "in.in", companyCountry: "IN", employees: 50 }, { status: "new", company: "Out", domain: "out.com", companyCountry: "US", employees: 50 }], { market: "IN" });
    expect(r.all!.map((i) => [i.company, i.setStatus])).toEqual([["In", ""], ["Out", "disqualified"]]);
  });
  it("a draft whose check says not ok fails the filter rule the template uses", () => {
    expect(testRule("eq", false, "true")).toBe(false);
    expect(testRule("eq", true, "true")).toBe(true);
    const f = buildTemplate("gtm", "m", "a", "o", "c").graph;
    expect(f.nodes.find((n) => n.id === "ok_only")!.config.rules).toEqual([{ field: "{{item.ok}}", op: "eq", value: "true" }]);
    expect(f.nodes.find((n) => n.id === "save_drafts")!.fromIds).toEqual(["ok_only"]);
  });
  it("offers only this run's drafts and accounts", () => {
    const g = buildTemplate("gtm", "m", "a", "o", "c").graph;
    expect(g.nodes.find((n) => n.id === "approve")!.config.onlyRows).toBe("{{save_drafts.items}}");
    expect(g.nodes.find((n) => n.id === "pick")!.config.onlyRows).toBe("{{rank.items}}");
    expect(g.nodes.find((n) => n.id === "post")!.config.message).toContain("{{release.items}}");
  });
  it("targetFor never gives the person's own email to an unknown country", () => {
    expect(targetFor(rowToPerson(row("z", { country: "", companyCountry: "", email: "z@gmx.de" })), "email")).toBeUndefined();
  });
});
