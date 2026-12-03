import { describe, expect, it } from "vitest";
import { panelSuggestions } from "@/lib/panelSuggestions";

describe("panelSuggestions", () => {
  it("suggests PR actions for GitHub pull requests and issues", () => {
    const expected = ["Summarise this PR", "Review the changes"];
    expect(panelSuggestions({ title: "PR", url: "https://github.com/acme/app/pull/42" })).toEqual(expected);
    expect(panelSuggestions({ title: "Issue", url: "https://github.com/acme/app/issues/7" })).toEqual(expected);
  });

  it("recognizes documentation, article, video, search, and product pages", () => {
    expect(panelSuggestions({ title: "", url: "https://docs.example.com/guide/start" })).toEqual([
      "Summarise this page",
      "Explain the key ideas",
      "Make a quiz",
    ]);
    expect(panelSuggestions({ title: "", url: "https://youtu.be/abc123" })).toEqual(["Summarise this video"]);
    expect(panelSuggestions({ title: "", url: "https://www.google.com/search" })).toEqual(["Compare the top results"]);
    expect(panelSuggestions({ title: "", url: "https://shop.example.com/products/lamp" })).toEqual([
      "Pros and cons of this product",
    ]);
  });

  it("uses general prompts for unknown and invalid tabs and no prompts without a tab", () => {
    const fallback = ["Summarise this page", "What is this page about?", "Draft a reply"];
    expect(panelSuggestions({ title: "", url: "https://example.com/" })).toEqual(fallback);
    expect(panelSuggestions({ title: "", url: "not a URL" })).toEqual(fallback);
    expect(panelSuggestions(null)).toEqual([]);
  });
});
