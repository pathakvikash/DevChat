import { describe, expect, it } from "vitest";
import { parseQuestionSpec } from "@/lib/chat/questionSpec";

const choice = { question: "What should the resume be for?", type: "single", options: ["A job", "A school"], recommended: "A job" };

describe("parseQuestionSpec", () => {
  it("reads the bare askClarification input", () => {
    expect(parseQuestionSpec(JSON.stringify(choice))).toEqual(choice);
    expect(parseQuestionSpec('{"question":"Your name?","type":"text"}')).toEqual({ question: "Your name?", type: "text" });
  });

  it("reads the call as a weak model prints it (extra keys, wrapper, JSON-string arguments)", () => {
    expect(parseQuestionSpec(JSON.stringify({ reason: "need details", ...choice }))).toMatchObject({ question: choice.question });
    expect(parseQuestionSpec(JSON.stringify({ name: "askClarification", arguments: choice }))?.options).toEqual(choice.options);
    expect(parseQuestionSpec(JSON.stringify({ tool: "askClarification", input: choice }))?.type).toBe("single");
    const openai = { type: "function", function: { name: "askClarification", arguments: JSON.stringify(choice) } };
    expect(parseQuestionSpec(JSON.stringify(openai))?.question).toBe(choice.question);
  });

  it("rejects anything that is not that spec", () => {
    expect(parseQuestionSpec("not json")).toBeNull();
    expect(parseQuestionSpec('{"question":"cut off","type":"sin')).toBeNull();
    expect(parseQuestionSpec('["a"]')).toBeNull();
    expect(parseQuestionSpec('{"question":"","type":"text"}')).toBeNull();
    expect(parseQuestionSpec('{"question":"q"}')).toBeNull(); // no type
    expect(parseQuestionSpec('{"question":"q","type":"radio"}')).toBeNull();
    expect(parseQuestionSpec('{"question":"q","type":"single"}')).toBeNull(); // nothing to choose
    expect(parseQuestionSpec('{"question":"q","type":"multi","options":[1,2]}')).toBeNull();
    expect(parseQuestionSpec('{"name":"otherTool","arguments":{"question":"q","type":"text"}}')).toBeNull();
    expect(parseQuestionSpec('{"arguments":{"question":"q","type":"text"}}')).toBeNull();
  });

  it("keeps recommended only when it is one of the options", () => {
    expect(parseQuestionSpec(JSON.stringify(choice))?.recommended).toBe("A job");
    expect(parseQuestionSpec(JSON.stringify({ ...choice, recommended: "Wire money" }))?.recommended).toBeUndefined();
    expect(parseQuestionSpec('{"question":"q","type":"text","recommended":"x"}')?.recommended).toBeUndefined();
  });

  it("limits: long question, too many or long options stay code; options are de-duplicated", () => {
    const big = (o: object) => parseQuestionSpec(JSON.stringify({ question: "q", type: "single", options: ["a", "b"], ...o }));
    expect(big({ question: "q".repeat(501) })).toBeNull();
    expect(big({ options: Array.from({ length: 13 }, (_, i) => `o${i}`) })).toBeNull();
    expect(big({ options: ["a", "x".repeat(201)] })).toBeNull();
    expect(big({ options: ["a", "a", " a "] })?.options).toEqual(["a"]);
    expect(big({ options: Array.from({ length: 12 }, (_, i) => `o${i}`) })?.options).toHaveLength(12);
  });
});
