import { describe, it, expect } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

async function render(content: string, props: Record<string, unknown> = { questions: true }) {
  const { default: MarkdownMessage } = await import("@/app/components/MarkdownMessage");
  const { ToastProvider } = await import("@/app/components/Toast");
  return renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(MarkdownMessage, { content, ...props })));
}

const spec = { question: "What should the resume be for?", type: "single", options: ["A job", "A school"] };
const fenced = "I need a few details about you.\n\n```json\n" + JSON.stringify(spec) + "\n```";

describe("question spec written as JSON text", () => {
  it("a fenced json block becomes the question card, with Show JSON to get the code back", async () => {
    const html = await render(fenced);
    expect(html).toContain("I need a few details about you.");
    expect(html).toContain('data-testid="text-question"');
    expect(html).toContain("What should the resume be for?");
    expect(html).toContain("Show JSON");
    expect(html).not.toContain("Copy code"); // the code box is behind the toggle
    expect(html).not.toContain("<pre"); // and the card is not inside one
  });

  it("bare JSON as the whole reply becomes the card too", async () => {
    expect(await render(JSON.stringify(spec))).toContain('data-testid="text-question"');
  });

  it("JSON that is not a question spec stays a code block", async () => {
    const html = await render('```json\n{"question":"no type"}\n```');
    expect(html).toContain("Copy code");
    expect(html).not.toContain("text-question");
  });

  it("inline code is never a card", async () => {
    const html = await render("Use `" + JSON.stringify(spec) + "` as the shape.");
    expect(html).not.toContain("text-question");
    expect(html).toContain("<code");
  });

  it("cards are off unless asked (workflow posts, row drawers, summaries)", async () => {
    const html = await render(fenced, {});
    expect(html).not.toContain("text-question");
    expect(html).toContain("Copy code");
    expect(await render(JSON.stringify(spec), {})).not.toContain("text-question");
  });
});

describe("answer pre-selection", () => {
  async function form(recommended: string) {
    const { default: ClarificationForm } = await import("@/app/components/ClarificationForm");
    return renderToStaticMarkup(React.createElement(ClarificationForm, { question: "q", type: "single", options: ["A", "B"], recommended, onAnswer: () => {} }));
  }
  it("a recommended value outside the options is not selected, so Submit stays disabled", async () => {
    expect(await form("Hidden")).toMatch(/disabled=""[^>]*>.*Submit/s);
    expect(await form("A")).not.toContain('disabled=""');
  });
});

describe("no double card", () => {
  async function message(parts: unknown[], toolParts: unknown[]) {
    const { default: MessageContent } = await import("@/app/components/MessageContent");
    const { ToastProvider } = await import("@/app/components/Toast");
    return renderToStaticMarkup(
      React.createElement(
        ToastProvider,
        null,
        React.createElement(MessageContent, { role: "assistant", allParts: parts as never, toolParts: toolParts as never, isUser: false, isStreaming: false }),
      ),
    );
  }
  it("a message with a real askClarification call gets no text-derived card", async () => {
    const text = { type: "text", text: fenced };
    const call = { type: "tool-askClarification", toolCallId: "c1", state: "input-available", input: spec };
    const withCall = await message([text, call], [call]);
    expect(withCall).not.toContain("Show JSON");
    expect(withCall).toContain("Copy code");
    expect(await message([text], [])).toContain("Show JSON");
  });
});
