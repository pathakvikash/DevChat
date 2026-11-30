import { describe, it, expect } from "vitest";
import { buildTemplate, isTemplateKind, TEMPLATE_OPTIONS } from "@/lib/workflows/templates";
import { checkGraph, topoOrder, validateStructure } from "@/lib/workflows/graph";

const gtm = () => buildTemplate("gtm", "mock/workflow", "accounts1", "outreach1", "chat1").graph;

describe("GTM templates", () => {
  it("are offered and recognised", () => {
    expect(isTemplateKind("gtm")).toBe(true);
    expect(isTemplateKind("gtm-followups")).toBe(true);
    expect(TEMPLATE_OPTIONS.filter((t) => t.kind.startsWith("gtm"))).toHaveLength(2);
  });

  it("gtm has 18 valid cards in order, with no check issues", () => {
    const g = gtm();
    expect(g.nodes).toHaveLength(18);
    expect(validateStructure(g)).toEqual([]);
    expect(checkGraph(g).filter((i) => !i.warning)).toEqual([]);
    expect(topoOrder(g).map((n) => n.type)).toEqual([
      "trigger", "agent", "agent", "table", "gtmRules", "table", "pickRows", "agent", "agent", "table", "gtmRules", "agent", "agent", "filter", "table", "pickRows", "gtmRules", "chatMessage",
    ]);
  });

  it("keeps both human steps, and the writing cards have no tools", () => {
    const g = gtm();
    const picks = g.nodes.filter((n) => n.type === "pickRows");
    expect(picks.map((n) => n.config.setStatus)).toEqual(["picked", "approved"]);
    expect(g.nodes.find((n) => n.id === "post")!.config.chat).toBe("chat1");
    for (const id of ["drafts", "check"]) expect(g.nodes.find((n) => n.id === id)!.config.tools).toEqual([]);
    expect(g.nodes.find((n) => n.id === "find_accounts")!.config.tools).toEqual(["webSearch", "fetchUrl"]);
  });

  it("follow-ups is valid and starts at the rules card on the outreach table", () => {
    const g = buildTemplate("gtm-followups", "mock/workflow", "", "outreach1", "chat1").graph;
    expect(validateStructure(g)).toEqual([]);
    expect(checkGraph(g).filter((i) => !i.warning)).toEqual([]);
    expect(g.nodes.find((n) => n.id === "due")).toMatchObject({ type: "gtmRules", config: { rule: "followups", tableId: "outreach1" } });
  });
});
