import { describe, it, expect } from "vitest";
import { emptyGraph, type FlowNode, type WorkflowGraph } from "@/lib/workflows/graph";
import { chatTextTainted } from "@/lib/workflows/privacy";

const node = (id: string, type: FlowNode["type"], fromIds: string[], x: number, config: Record<string, unknown> = {}): FlowNode => ({ id, type, fromIds, config, ui: { label: id, position: { x, y: 0 } } });
const graphOf = (...nodes: FlowNode[]): WorkflowGraph => ({ ...emptyGraph("m"), nodes: [emptyGraph().nodes[0], ...nodes] });
const post = (from: string[]) => node("post", "chatMessage", from, 9, { message: "x" });

// The runner passes this as `webText` to the chat card (runner.ts).
describe("chatTextTainted (the webText flag)", () => {
  it("is set after an MCP card", () => {
    expect(chatTextTainted(graphOf(node("m", "mcpTool", ["trigger"], 1, { serverId: "s", tool: "t" }), post(["m"])), "post")).toBe(true);
  });
  it("is set after an agent that reads chats", () => {
    expect(chatTextTainted(graphOf(node("a", "agent", ["trigger"], 1, { instructions: "x", tools: ["readChat"] }), post(["a"])), "post")).toBe(true);
  });
  it("is set after a table card, even with no table picked", () => {
    expect(chatTextTainted(graphOf(node("t", "table", ["trigger"], 1, {}), post(["t"])), "post")).toBe(true);
  });
  it("is set after the open web", () => {
    expect(chatTextTainted(graphOf(node("w", "webSearch", ["trigger"], 1, { queries: "x" }), post(["w"])), "post")).toBe(true);
  });
  it("is not set when nothing before the chat card reaches out or reads private text", () => {
    expect(chatTextTainted(graphOf(node("a", "agent", ["trigger"], 1, { instructions: "x", tools: [] }), post(["a"])), "post")).toBe(false);
  });
});
