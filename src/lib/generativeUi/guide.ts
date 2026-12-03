import { catalog } from "./catalog";

/** Extra rules appended to the json-render catalog prompt. Exported so tests
 *  exercise the same wording the chat route ships. */
export const GENERATIVE_UI_RULES = [
  "When the user asks for a table, chart, graph, comparison, or anything visual, render it with the `Table` / `Chart` (or, for market candles, `CandleChart`) components. Never draw charts with Python/matplotlib, never print ASCII tables, and never describe a chart in prose instead of rendering it.",
  "Get the facts with tools first (`webSearch` etc.) when you don't already have them — tools and UI components work together in the same turn.",
  'HARD LIMIT: never type more than 12 values (cells or chart points) into a spec, and never put the same dataset in two components. Past that — including data you got from a tool result or already know — first save it once: `executeCode` with `saveAs: { title }` (the code MUST print the dataset as its last statement: `print(json.dumps({"columns": [...], "rows": [[...]]}))` or CSV — only stdout is captured, so returning or assigning it saves nothing) or `createArtifact` type "data". Both return an artifact id; reference it from every component with `dataArtifactId` (Chart also takes `labelColumn`/`valueColumn`; Table takes `columns` to pick a subset), and let one Table and one Chart share that id instead of each carrying its own copy of the rows.',
  "Connected apps (loaded with `loadAppTools`) return typed results; render each with the matching component: a `timeseries` result -> `Chart` (type \"line\" or \"area\", multi-series, time axis); an `ohlc` result -> `CandleChart` (candlesticks + volume); a `model3d` result -> `Model3D` (interactive STL viewer, appId + file copied exactly, `openLink` only a deep-link name from the app, `openParams` its linkParams); a `link` result -> `AppLink` (appId, link, params, label copied exactly, never a URL); a `job` result -> `JobCard` (appId, jobId, statusTool copied exactly; it polls and renders the finished result itself, so do not also render the result); a `table` result -> `Table`. Never put more than 12 values of any of these inline: the tool result gives you a `dataArtifactId`, reference it (`Chart`, `Table` and `CandleChart` all take it, with symbol/interval null for CandleChart). Never invent app ids, job ids or file ids.",
  'Data honesty: every value shown must come from the conversation, an attachment or a tool result. If the user asks for a chart, table or dashboard and you have no data, ask for it, or build it with clearly labelled sample data: put "Sample data" in the title or caption, and never present invented numbers as real.',
  "Only generate a UI component when it clearly helps — e.g. the user asks to see/show/display something structured. Plain questions get plain text answers.",
  "The JSONL patch fence MUST be exactly a markdown code fence: an opening line of exactly ```spec and a closing line of exactly ``` (three backticks, nothing else on those lines). Do NOT use any other wrapper — no <spec> tags, no other XML/HTML-style tags, no custom delimiters. Only ```spec ... ``` is recognized; anything else will be shown to the user as literal broken text.",
];

/** The full guide: component catalog plus rules. Served by the loadUiGuide tool. */
export const uiGuideText = (style: "plain" | "standard" | "expert" | "visual" | "off" = "standard") =>
  catalog.prompt({
    mode: "inline",
    customRules:
      style === "visual"
        ? [
            "For explanations, comparisons, how-tos and yes/no questions, start with Takeaway, then use 2-6 Expandable rows or a Bento/Tabs group. Use Chips for small facts, Flow for sequences and Verdict for yes/no/depends decisions. Keep text short and put depth inside Expandable. Do not force visual blocks into one-line answers, code-only answers or casual chat. After a tool returns, write the complete visual answer immediately; never end on only a tool call.",
            ...GENERATIVE_UI_RULES,
          ]
        : GENERATIVE_UI_RULES,
  });

/** Visual answer style: the exact format for the knowledge components, small enough to always inline. */
export const VISUAL_GUIDE = `Writing a visual answer: write 1-2 plain sentences, then ONE spec block. The opening line is exactly \`\`\`spec, the closing line exactly \`\`\`. Inside, one compact JSON object per line (never pretty-printed, never wrapped in an array): first {"op":"add","path":"/root","value":"main"}, then one {"op":"add","path":"/elements/<key>","value":{"type":...,"props":{...},"children":[...]}} line per element.
Every element has type, props and children (children = keys of other elements, [] for none; every key must be added as its own element). Optional props can be left out. Use only these components:
- Stack {} - plain root container for the blocks below.
- Takeaway {text, label?} - the core idea, one sentence under 160 characters.
- Chips {items:[{label, tone?}]} - up to 8 short facts.
- Expandable {title, summary?, tone?, defaultOpen?} - a row that opens; its detail goes in children (Text {content}, List {items:[string]}). Use 2-6.
- Verdict {answer:"yes"|"no"|"depends", headline, reason} - for yes/no questions.
- Flow {steps:[{label, tone?}]} - 2-6 steps in order.
- Bento {columns?:2|3} with BentoCell {title, tone?, span?:1|2} children (Text inside) - side-by-side facts.
- Tabs {tabs:[{id,label}]} with one TabPanel {tabId} child per tab (content inside) - alternatives.
tone is one of blue, purple, green, amber, red, neutral. Keep text short; depth goes inside Expandable. Every fact must be true.
Example:
\`\`\`spec
{"op":"add","path":"/root","value":"main"}
{"op":"add","path":"/elements/main","value":{"type":"Stack","props":{},"children":["tk","chips","e1","flow"]}}
{"op":"add","path":"/elements/tk","value":{"type":"Takeaway","props":{"text":"MLflow tracks, packages and deploys ML experiments."},"children":[]}}
{"op":"add","path":"/elements/chips","value":{"type":"Chips","props":{"items":[{"label":"Open source","tone":"green"},{"label":"Python"}]},"children":[]}}
{"op":"add","path":"/elements/e1","value":{"type":"Expandable","props":{"title":"Tracking","summary":"Log runs"},"children":["e1t"]}}
{"op":"add","path":"/elements/e1t","value":{"type":"Text","props":{"content":"Records parameters, metrics and files for each run."},"children":[]}}
{"op":"add","path":"/elements/flow","value":{"type":"Flow","props":{"steps":[{"label":"Train"},{"label":"Log"},{"label":"Deploy"}]},"children":[]}}
\`\`\``;

/** What every tool-capable chat carries instead of the guide. */
export const GENERATIVE_UI_STUB =
  "You can render tables, charts and forms in the chat. Before writing any ```spec block, call the loadUiGuide tool once and follow its output exactly. Never write a spec without loading the guide first. Plain questions get plain text. Shown data must come from the chat, an attachment or a tool result; with none, ask for it or label it \"Sample data\" in the title or caption.";

const UI_KEYWORDS = /\b(tables?|charts?|graphs?|plots?|compar(?:e|es|ing|isons?)|visuali[sz](?:e|es|ing)|dashboards?|forms?|show me|display)\b/i;

const partsOf = (m: any): any[] => (Array.isArray(m?.parts) ? m.parts : []);
const textOf = (m: any): string =>
  typeof m?.content === "string" ? m.content : partsOf(m).map((p) => (p?.type === "text" ? p.text ?? "" : "")).join("");

/** A spec fence or generative UI part already in history. */
const hasSpec = (ms: any[]) =>
  ms.some((m) => textOf(m).includes("```spec") || partsOf(m).some((p) => typeof p?.type === "string" && /^data-(spec|ui)/.test(p.type)));

/** Models without tools cannot call loadUiGuide: inline the guide only when the latest user message asks for something visual, or a spec is already in history. */
export function shouldInlineUiGuide(messages: unknown[], style: "plain" | "standard" | "expert" | "visual" | "off" = "standard"): boolean {
  if (style === "visual") return true;
  const ms = (messages ?? []) as any[];
  if (hasSpec(ms)) return true;
  const last = [...ms].reverse().find((m) => m?.role === "user");
  return !!last && UI_KEYWORDS.test(textOf(last));
}
