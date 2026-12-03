import { VISUAL_BRAND_SLUGS } from "@/lib/brandIcons";
import { catalog } from "./catalog";
import { DEFAULT_ANSWER_STYLE, type AnswerStyle } from "@/lib/answerStyle";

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
export const uiGuideText = (style: AnswerStyle = DEFAULT_ANSWER_STYLE) =>
  catalog.prompt({
    mode: "inline",
    customRules:
      style === "visual"
        ? [
          "For explanations use Title, icon Chips, Intro, a Bento with 3-4 differently toned icon cells, then Takeaway. Use Steps for how-tos; start yes/no answers with Verdict. Keep one-line answers, code-only answers and casual chat plain. After a tool returns, write the complete answer immediately.",
            ...GENERATIVE_UI_RULES,
          ]
        : GENERATIVE_UI_RULES,
  });

/** Visual answer style: the exact format for the knowledge components, small enough to always inline. */
export const VISUAL_GUIDE = `Spec: exactly one \`\`\`spec ... \`\`\` block, one JSON patch per line. Add root "main", then /elements/<key> with type, props, children; add each child key separately, or use [].
Props: Stack{}; Title{text,icon?,brand?}; Chips{items:[{label,tone?,icon?,brand?}]} (max 8); Intro{text}; Bento{columns?:2|3}; BentoCell{title,tone?,span?:1|2,icon?,brand?,lead?}; Takeaway{text,label?,icon?} (default label "Core takeaway"); Steps{items:[{title,detail?}]}; Verdict{answer:"yes"|"no"|"depends",headline,reason}; Expandable{title,summary?,tone?,defaultOpen?,icon?}; Flow{steps:[{label,tone?,icon?}]} (2-6); Image{src,alt,caption?}; Text{content}.
Icons: chart,database,box,api,rocket,layers,code,terminal,shield,clock,check,x,info,warning,book,cloud,cpu,git,users,key,search,settings,sparkles,flow. Tones: blue,purple,green,amber,red,neutral.
Brand: set \`brand\` (lowercase slug from ${VISUAL_BRAND_SLUGS.join(",")}) when the item is that language, package, tool or company; it shows the real logo instead of the icon.
Defaults: explanations use Title, icon Chips, Intro, Bento, Takeaway; use 3-4 cells, each with a related tone, icon, bold lead and detail; never all neutral. How-tos use Steps; yes/no starts with Verdict. Image only if supplied by user/tool. Never invent facts or image URLs. Short answers, code-only and casual chat stay plain.
Worked example:
\`\`\`spec
{"op":"add","path":"/root","value":"main"}
{"op":"add","path":"/elements/main","value":{"type":"Stack","props":{},"children":["title","chips","intro","grid","take"]}}
{"op":"add","path":"/elements/title","value":{"type":"Title","props":{"text":"MLflow","icon":"sparkles"},"children":[]}}
{"op":"add","path":"/elements/chips","value":{"type":"Chips","props":{"items":[{"label":"Open","tone":"green","icon":"code"},{"label":"Lifecycle","tone":"blue","icon":"layers"}]},"children":[]}}
{"op":"add","path":"/elements/intro","value":{"type":"Intro","props":{"text":"Tracks experiments and manages models from training to deployment."},"children":[]}}
{"op":"add","path":"/elements/grid","value":{"type":"Bento","props":{"columns":2},"children":["track","flow","deploy"]}}
{"op":"add","path":"/elements/track","value":{"type":"BentoCell","props":{"title":"Track","tone":"blue","icon":"chart","lead":"Make runs reproducible."},"children":["trackText"]}}
{"op":"add","path":"/elements/trackText","value":{"type":"Text","props":{"content":"Log parameters, metrics and artifacts."},"children":[]}}
{"op":"add","path":"/elements/flow","value":{"type":"BentoCell","props":{"title":"Promote","tone":"purple","icon":"flow","lead":"Move models through stages."},"children":["stages"]}}
{"op":"add","path":"/elements/stages","value":{"type":"Flow","props":{"steps":[{"label":"Train"},{"label":"Log"},{"label":"Stage"},{"label":"Prod"}]},"children":[]}}
{"op":"add","path":"/elements/deploy","value":{"type":"BentoCell","props":{"title":"Deploy","tone":"green","icon":"rocket","lead":"Serve the model."},"children":["deployText"]}}
{"op":"add","path":"/elements/deployText","value":{"type":"Text","props":{"content":"Pick a registered model and make it available to an application."},"children":[]}}
{"op":"add","path":"/elements/take","value":{"type":"Takeaway","props":{"text":"MLflow links experiment tracking to model deployment."},"children":[]}}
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

/** Models without tools cannot call loadUiGuide: visual style always gets its compact rules; other styles inline the guide only for visual requests or an existing spec. */
export function shouldInlineUiGuide(messages: unknown[], style: AnswerStyle = DEFAULT_ANSWER_STYLE): boolean {
  if (style === "visual") return true;
  const ms = (messages ?? []) as any[];
  if (hasSpec(ms)) return true;
  const last = [...ms].reverse().find((m) => m?.role === "user");
  return !!last && UI_KEYWORDS.test(textOf(last));
}
