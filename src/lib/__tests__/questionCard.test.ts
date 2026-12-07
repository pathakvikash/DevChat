import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

async function render(content: string) {
  const { default: MarkdownMessage } = await import("@/app/components/MarkdownMessage");
  const { ToastProvider } = await import("@/app/components/Toast");
  return renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(MarkdownMessage, { content })));
}

const spec = { question: "What should the resume be for?", type: "single", options: ["A job", "A school"] };

describe("question spec written as JSON text", () => {
  it("a fenced json block becomes the question card, not code", async () => {
    const html = await render("I need a few details about you.\n\n```json\n" + JSON.stringify(spec) + "\n```");
    expect(html).toContain("I need a few details about you.");
    expect(html).toContain('data-testid="text-question"');
    expect(html).toContain("What should the resume be for?");
    expect(html).not.toContain("Copy code");
    expect(html).not.toContain("<pre"); // not inside a code box
  });

  it("bare JSON as the whole reply becomes the card too", async () => {
    expect(await render(JSON.stringify(spec))).toContain('data-testid="text-question"');
  });

  it("JSON that is not a question spec stays a code block", async () => {
    const html = await render('```json\n{"question":"no type"}\n```');
    expect(html).toContain("Copy code");
    expect(html).not.toContain("text-question");
  });
});
