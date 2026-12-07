/** The askClarification input (src/lib/registry/tools.ts). */
export interface QuestionSpec {
  question: string;
  type: "single" | "multi" | "text";
  options?: string[];
  recommended?: string;
}

const TOOL_NAME = "askClarification";

/** Models without working tool calls (or weak ones) print the askClarification call as JSON text instead of calling it:
 *  the bare input, or a wrapper such as {"name":"askClarification","arguments":{...}}. This reads that text; null means
 *  it is not a question spec, and the caller keeps it as ordinary text or code. */
export function parseQuestionSpec(text: string): QuestionSpec | null {
  const t = text.trim();
  if (!t.startsWith("{") || !t.endsWith("}")) return null;
  let v: unknown;
  try {
    v = JSON.parse(t);
  } catch {
    return null;
  }
  return fromValue(v, 0);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function fromValue(v: unknown, depth: number): QuestionSpec | null {
  if (!isObj(v)) return null;
  if (typeof v.question === "string") return validate(v);
  if (depth > 2) return null;
  // Wrapped call: only when it names this tool, so other JSON with an "arguments" key stays code.
  const fn = isObj(v.function) ? v.function : v;
  const name = fn.name ?? fn.tool ?? fn.toolName ?? fn.tool_name;
  if (name !== TOOL_NAME) return null;
  let args = fn.arguments ?? fn.input ?? fn.parameters ?? fn.args;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      return null;
    }
  }
  return fromValue(args, depth + 1);
}

function validate(v: Record<string, unknown>): QuestionSpec | null {
  const question = typeof v.question === "string" ? v.question.trim() : "";
  if (!question) return null;
  if (v.type !== "single" && v.type !== "multi" && v.type !== "text") return null;
  let options: string[] | undefined;
  if (v.options !== undefined) {
    if (!Array.isArray(v.options) || !v.options.every((o) => typeof o === "string" && o.trim())) return null;
    options = v.options as string[];
  }
  if (v.type !== "text" && !options?.length) return null; // a choice with nothing to choose
  if (v.recommended !== undefined && typeof v.recommended !== "string") return null;
  return { question, type: v.type, ...(options ? { options } : {}), ...(v.recommended ? { recommended: v.recommended } : {}) };
}
