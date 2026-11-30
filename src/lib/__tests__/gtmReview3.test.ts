/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: { dataTable: { findFirst: vi.fn() }, dataTableRow: { findMany: vi.fn() } } }));

import { applyGtmRule, type GtmRow } from "@/lib/workflows/gtmRun";
import { gtmRulesCard } from "@/lib/workflows/cards/gtmRules";
import { buildTemplate } from "@/lib/workflows/templates";
import { renderText } from "@/lib/workflows/template";
import type { CardCtx } from "@/lib/workflows/cards";

const base = (id: string, over: Record<string, unknown> = {}): GtmRow => ({
  id, firstName: "Asha", lastName: id, title: "Head", country: "IN", company: "Co", domain: `${id}.example.in`, companyCountry: "IN",
  linkedinUrl: `https://www.linkedin.com/in/${id}`, channel: "linkedin", mode: "assist", ...over, status: String(over.status ?? "approved"),
});
const release = (rows: GtmRow[], draftField?: string) => applyGtmRule("release", rows, { market: "IN", suppress: "", draftField });

describe("release draftField", () => {
  it("posts only the chosen column, and drops a row whose column is empty instead of using the other", () => {
    const rows = [base("a", { draft: "first", followUpDraft: "" }), base("b", { draft: "", followUpDraft: "second", followUpSubject: "Re" })];
    const first = release(rows, "draft");
    expect(first.items.map((i) => [i.id, i.draft])).toEqual([["a", "first"]]);
    expect(first.removed[0]!.reasons[0]).toContain("no draft");
    const follow = release(rows, "followUpDraft");
    expect(follow.items.map((i) => [i.id, i.draft, i.subject])).toEqual([["b", "second", "Re"]]);
    expect(follow.removed.map((i) => i.id)).toEqual(["a"]);
  });

  it("is set per template", () => {
    const cfg = (kind: "gtm" | "gtm-followups", id: string) => buildTemplate(kind, "m", "a", "o", "c").graph.nodes.find((n) => n.id === id)!.config.draftField;
    expect(cfg("gtm", "release")).toBe("draft");
    expect(cfg("gtm-followups", "release")).toBe("followUpDraft");
  });
});

describe("release with nothing left", () => {
  const ctx = (list: unknown[]): CardCtx => ({
    userId: "u1", workflowId: "wf",
    node: { id: "release", type: "gtmRules", fromIds: [], config: {}, ui: { label: "Re-check", position: { x: 0, y: 0 } } },
    config: { rule: "release", list: "{{approve.items}}", tableId: "", market: "IN", suppress: "", draftField: "draft" },
    tctx: { nodes: { approve: { items: list } }, vars: {}, run: { id: "r", date: "2026-11-30", startedAt: "" }, workflow: { name: "WF" } },
    defaultModel: "m", signal: new AbortController().signal,
  });
  it("stops the run with a clear reason so the post card has nothing to send", async () => {
    const out = await gtmRulesCard.run(ctx([base("a", { draft: "x", repliedAt: "2026-11-29" })]));
    expect((out.output as any).count).toBe(0);
    expect(out.stop).toContain("Nothing to post");
  });
  it("does not stop when something is left", async () => {
    expect((await gtmRulesCard.run(ctx([base("a", { draft: "x" })]))).stop).toBeUndefined();
  });
});

describe("the check card's input", () => {
  it("has the draft and the target but not the person's own email", () => {
    const check = buildTemplate("gtm", "m", "a", "o", "c").graph.nodes.find((n) => n.id === "check")!;
    const item = { firstName: "Hans", lastName: "K", title: "Head", company: "Co", channel: "email", mode: "send", to: "info@co.de", research: "r", subject: "s", draft: "hi", email: "hans@gmx.de", phone: "+4915112345678" };
    const text = renderText(String(check.config.input), { nodes: {}, vars: {}, item, run: { id: "r", date: "d", startedAt: "" }, workflow: { name: "w" } }).text;
    expect(text).toContain("info@co.de");
    expect(text).toContain("Draft: hi");
    expect(text).not.toContain("hans@gmx.de");
    expect(text).not.toContain("+4915112345678");
  });
});
