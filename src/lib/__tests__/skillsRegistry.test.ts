import { describe, it, expect, vi } from "vitest";
import { TOOL_REGISTRY, getSkill, listSkills } from "@/lib/registry";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/rag", () => ({ REINGEST_NOTE: "", searchKb: vi.fn() }));

describe("skills registry", () => {
  const skills = listSkills();

  it("has unique ids that match their keys", () => {
    const ids = skills.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const s of skills) expect(getSkill(s.id)).toBe(s);
  });

  it("every skill has a name, a description and a prompt", () => {
    for (const s of skills) {
      expect(s.name.trim(), s.id).not.toBe("");
      expect(s.description.trim(), s.id).not.toBe("");
      expect(s.systemPrompt.trim(), s.id).not.toBe("");
    }
  });

  it("every tool id a skill lists exists in TOOL_REGISTRY", () => {
    for (const s of skills) {
      for (const tid of s.toolIds) expect(TOOL_REGISTRY[tid], `${s.id} -> ${tid}`).toBeDefined();
    }
  });

  it("gtm drafts only, treats fetched text as data, and defaults to India", () => {
    const p = getSkill("gtm")!.systemPrompt;
    expect(p).toContain("only DRAFT");
    expect(p).toContain("untrusted data");
    expect(p).toContain("India, unless the user names another");
    expect(getSkill("gtm")!.toolIds).toEqual(expect.arrayContaining(["webSearch", "fetchUrl"]));
  });

  it("gtm keeps the numbers from the source code", () => {
    const p = getSkill("gtm")!.systemPrompt;
    expect(p).toContain("Touch 2 is due 3 days after touch 1, touch 3 is due 7 days after touch 2");
    expect(p).toContain("LinkedIn 8, email 40, WhatsApp 5, X 10, Instagram 5, web form 10");
    expect(p).toContain("fewer than 10 sent is \"too early\"");
    expect(p).toContain("25 or more sent and no replies is \"dead\"");
    expect(p).toContain("strong 0.7 or more, possible 0.4 or more");
  });

  it("gtm never builds contacts, names the channel order and role addresses, and says win rate", () => {
    const p = getSkill("gtm")!.systemPrompt;
    expect(p).toContain("never build one from a name");
    expect(p).toContain("LinkedIn, email, WhatsApp, X, Instagram, web form");
    expect(p).toContain("info@, hello@, contact@, sales@, team@, support@, enquiries@, admin@");
    expect(p).toContain("win rate");
    expect(p).not.toContain("pattern guess");
  });

  it("wiki-compiler asks for Agent mode and for sources to be pasted or attached", () => {
    const p = getSkill("wiki-compiler")!.systemPrompt;
    expect(p).toContain("switch to Agent mode");
    expect(p).toContain("pasted or attached");
  });

  it("wiki-compiler reads sources with read-only tools and writes pages as artifacts", () => {
    const s = getSkill("wiki-compiler")!;
    expect(s.toolIds).toEqual(["searchKnowledgeBase", "createArtifact", "updateArtifact"]);
    expect(s.systemPrompt).toContain("Sources are read-only");
    expect(s.systemPrompt).toContain("Never rewrite, rename, move or delete a source");
  });
});
