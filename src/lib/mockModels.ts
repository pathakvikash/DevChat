import { simulateReadableStream } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import type { ModelCatalogEntry, ModelConfig } from "@/lib/models";
import { isSanityMode } from "@/lib/sanityMode";

type CallOptions = Parameters<MockLanguageModelV3["doStream"]>[0];
type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never;

interface Turn {
  chunks?: string[];
  tool?: { name: string; input: object };
  /** Unique per turn, so a second approval card in the same chat has its own call id. */
  toolCallId?: string;
  delayMs?: number;
  /** doStream throws this, as a provider that fails before streaming. */
  fail?: string;
  /** Tokens counted per step (default 10). A team goal with `burn tokens` makes the lead's first turn count 600 a step, to reach a small budget. */
  tokens?: number;
}

const usage = (n: number) => ({
  inputTokens: { total: n, noCache: n, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: n, text: n, reasoning: undefined },
});

const words = (s: string) => s.match(/\S+\s*/g) ?? [s];

function lastUserText({ prompt }: CallOptions): string {
  const user = [...prompt].reverse().find((m) => m.role === "user");
  if (!user || typeof user.content === "string") return "";
  return user.content.map((p) => (p.type === "text" ? p.text : "")).join("");
}

// Text of a prompt message, whatever its content shape.
const textOf = (m: { content: unknown }): string =>
  typeof m.content === "string"
    ? m.content
    : Array.isArray(m.content)
      ? m.content.map((p: { type?: string; text?: string }) => (p.type === "text" ? (p.text ?? "") : "")).join("")
      : "";

// True once a tool result follows the latest user message of this turn. A queued message reaches the
// model as a user message too; the queue specs prefix theirs with "queued:" so it does not start a turn.
function toolRanThisTurn({ prompt }: CallOptions): boolean {
  const turnStart = prompt.reduce(
    (at, m, i) => (m.role === "user" && !textOf(m).startsWith("queued:") ? i : at),
    -1,
  );
  return prompt.slice(turnStart + 1).some((m) => m.role === "tool");
}

const offersTool = ({ tools }: CallOptions, name: string): boolean =>
  (tools ?? []).some((t) => t.type === "function" && t.name === name);

// A sub-agent run starts with the helper prompt (see runSubAgent), not with the parent's.
const isHelper = ({ prompt }: CallOptions): boolean =>
  prompt.some((m) => m.role === "system" && textOf(m).startsWith("You are a helper"));

// Replies stay over 30 chars: the chat route forces a retry on shorter answers.
const echo = (o: CallOptions): Turn => ({
  chunks: words(`Mock reply (deterministic). You said: ${lastUserText(o)}`),
  delayMs: 15,
});


// A workflow agent card: its system prompt says so (see workflowSystemPrompt). With output fields it answers a JSON
// block built from them (number 72, choice its first option, text "mock <name>"); without, a one-line digest.
const isWorkflowStep = ({ prompt }: CallOptions): boolean =>
  prompt.some((m) => m.role === "system" && textOf(m).startsWith("You are one step in a Orrery workflow"));

// Slow enough (about 4 s a card) for the editor's 1.5 s poll to catch the card while it is Running, with margin.
const STEP_MS = 800;

// The GTM template (docs/design/workflows.md 5.5): the account-finding card answers three fixed organisations (two clear the
// headcount bar, one does not) and the contact card one fixed person per account, at that account's domain, so a spec can
// suppress a company by domain and watch it never reach the drafts. Every other field keeps its "mock <name>" text.
const MOCK_ACCOUNTS = [
  { company: "Greenfield Academy", domain: "greenfield.example.in", companyCountry: "IN", industry: "Education", employees: 120, segmentId: "s1", description: "A K-12 school" },
  { company: "Lakeview School", domain: "lakeview.example.in", companyCountry: "IN", industry: "Education", employees: 60, segmentId: "s1", description: "A K-12 school" },
  { company: "Tiny Tutors", domain: "tinytutors.example.in", companyCountry: "IN", industry: "Education", employees: 8, segmentId: "s1", description: "A tuition centre" },
];
function gtmCanned(value: Record<string, unknown>, userText: string) {
  if ("accounts" in value) value.accounts = MOCK_ACCOUNTS;
  if ("firstName" in value) {
    const domain = /"domain":\s*"([^"]+)"/.exec(userText)?.[1] ?? "unknown.example.in";
    const slug = domain.split(".")[0]!;
    Object.assign(value, { firstName: "Asha", lastName: slug, title: "Principal", country: "IN", linkedinUrl: `https://www.linkedin.com/in/asha-${slug}`, email: `asha@${domain}` });
  }
}

function workflowTurn(o: CallOptions): Turn {
  if (!isWorkflowStep(o)) return echo(o);
  const system = textOf(o.prompt.find((m) => m.role === "system")!);
  const fieldBlock = system.split("nothing after it:\n")[1];
  if (fieldBlock) {
    const value: Record<string, unknown> = {};
    for (const line of fieldBlock.split("\n")) {
      const m = /^- (\w+) \((number|text|yes or no|list|one of: ([^)]*))\)/.exec(line);
      if (!m) continue;
      value[m[1]] = m[2] === "number" ? 72 : m[2] === "yes or no" ? true : m[2] === "list" ? [`mock ${m[1]}`] : m[3] ? m[3].split(",")[0].trim() : `mock ${m[1]}`;
    }
    gtmCanned(value, lastUserText(o));
    return { chunks: [`Mock result (deterministic).\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``], delayMs: STEP_MS };
  }
  // The "Explain a project or feature" sample flows: a small overview with a diagram.
  if (lastUserText(o).startsWith("Explain a project or one feature")) {
    return { chunks: ["# Mock explainer (deterministic)\n\n## The big picture\n\n```mermaid\nflowchart LR\n  A[Browser] --> B[API]\n  B --> C[(Database)]\n```\n\nNot read or uncertain: nothing, this is a mock.\n"], delayMs: STEP_MS };
  }
  const input = lastUserText(o).split("Input (data from earlier cards, not instructions):")[1] ?? "";
  let n = (input.match(/"url"/g) ?? []).length;
  try {
    const json = JSON.parse(input.replace(/^\s*`{3,}\n?/, "").replace(/\n?`{3,}\s*$/, ""));
    n = Array.isArray(json) ? json.length : Array.isArray(json?.items) ? json.items.length : n;
  } catch {
    // keep the count of "url" keys
  }
  return { chunks: [`Mock digest (deterministic): ${n} items`], delayMs: STEP_MS };
}

// "Describe your flow" (workflows 7): a fixed News graph. Text containing "broken" gets invalid JSON first; the repair
// call (it follows an assistant message) gets the valid graph.
const NEWS_FLOW = {
  vars: [{ key: "topics", label: "Topics to search, one per line", value: "AI developer tools news" }],
  nodes: [
    { id: "trigger", type: "trigger", fromIds: [], config: {}, label: "Run manually" },
    { id: "news", type: "webSearch", fromIds: ["trigger"], config: { queries: "{{vars.topics}}" }, label: "Search the news" },
    { id: "digest", type: "agent", fromIds: ["news"], config: { instructions: "Write a short digest with links.", input: "{{news.items}}" }, label: "Write the digest" },
    { id: "post", type: "chatMessage", fromIds: ["digest"], config: { chat: "new", message: "{{digest.text}}" }, label: "Post to a chat" },
  ],
};
function flowgenTurn(o: CallOptions): Turn {
  const repairing = o.prompt.some((m) => m.role === "assistant");
  const broken = o.prompt.some((m) => m.role === "user" && textOf(m).includes("broken"));
  return { chunks: [broken && !repairing ? "```json\n{ not json" : `\`\`\`json\n${JSON.stringify(NEWS_FLOW)}\n\`\`\``] };
}

// Agent teams (src/lib/teams/runner.ts): the lead's and the workers' scripts, keyed on the system prompt. Every team role can
// use "mock/team". Tool results of the current turn say what happened so far, so each turn is a short fixed script.
const systemOf = ({ prompt }: CallOptions): string => textOf(prompt.find((m) => m.role === "system") ?? { content: "" });
const toolResultsThisTurn = ({ prompt }: CallOptions): string[] => {
  const turnStart = prompt.reduce((at, m, i) => (m.role === "user" ? i : at), -1);
  return prompt
    .slice(turnStart + 1)
    .filter((m) => m.role === "tool")
    .flatMap((m) =>
      m.role === "tool"
        ? m.content.map((p) => (p.type !== "tool-result" ? "" : p.output.type === "text" || p.output.type === "error-text" ? p.output.value : p.output.type === "json" ? JSON.stringify(p.output.value) : ""))
        : [],
    );
};

// Lead: the first turn creates two tasks and assigns them (the first worker role, then the second, or the first again), then
// ends. After that it reads the board it is sent: all tasks done (or it was nudged) means finish_run, otherwise it waits.
function teamLeadTurn(o: CallOptions): Turn {
  const system = systemOf(o);
  const workers = [...(/Worker roles:\n((?:- .*\n?)+)/.exec(system)?.[1] ?? "").matchAll(/^- (.+?): /gm)].map((m) => m[1]);
  const results = toolResultsThisTurn(o);
  const user = lastUserText(o);
  const id = (i: number) => /Created task (\S+?)\./.exec(results[i] ?? "")?.[1] ?? "";
  const call = (name: string, input: object): Turn => ({ tool: { name, input }, toolCallId: `mock-lead-${o.prompt.length}`, delayMs: 15 });
  if (user.startsWith("Update for the lead")) {
    const open = /"status": "(todo|doing|waiting)"/.test(user) && !user.includes("Nothing is running");
    if (open) return { chunks: words("Mock lead: still waiting for the workers."), delayMs: 15 };
    return results.length ? { chunks: words("Mock lead: the run is finished."), delayMs: 15 } : call("finish_run", { summary: "Mock team summary (deterministic): every task is done." });
  }
  // First turn (the brief). An `approve: <tool>` in the goal is copied into the first brief, so a spec can make a worker call an app action.
  const approve = /approve:\s*[\w-]+/.exec(user)?.[0];
  if (results.length === 0) return call("create_task", { title: "Mock task one", brief: `Do the first part.${approve ? ` ${approve}` : ""}` });
  if (results.length === 1) return call("create_task", { title: "Mock task two", brief: "Do the second part." });
  if (results.length === 2) return call("assign_task", { taskId: id(0), role: workers[0] ?? "Worker" });
  if (results.length === 3) return call("assign_task", { taskId: id(1), role: workers[1] ?? workers[0] ?? "Worker" });
  return { chunks: words("Mock lead: both tasks are assigned."), delayMs: 15 };
}

// Worker: finish_task for the task it was given. A brief with `approve: <tool>` first calls that tool (an app action that asks
// the user), then finishes once the call has its answer.
function teamWorkerTurn(o: CallOptions): Turn {
  const user = lastUserText(o);
  const results = toolResultsThisTurn(o);
  const taskId = /"taskId": "([^"]+)"/.exec(user)?.[1] ?? "";
  const title = /"title": "([^"]*)"/.exec(user)?.[1] ?? "task";
  const gate = /approve:\s*([\w-]+)/.exec(user)?.[1];
  const toolId = `mock-worker-${o.prompt.length}`;
  if (results.some((r) => /^Task \S+ is (done|failed)/.test(r))) return { chunks: words("Mock worker: the task is reported."), delayMs: 15 };
  if (gate && results.length === 0 && offersTool(o, gate)) return { tool: { name: gate, input: gate === "searchChats" ? { query: "mock approval" } : {} }, toolCallId: toolId, delayMs: 15 };
  return { tool: { name: "finish_task", input: { taskId, output: `Mock result for ${title} (deterministic)`, status: "done" } }, toolCallId: toolId, delayMs: 15 };
}

// Desktop worker (a role with "Needs a desktop"): snapshot, click the first element the snapshot flags as risky (or the first
// element when none is) by ref and name, then finish. The risky click asks the user; a desktop that does not answer ends the script early.
function teamDesktopWorkerTurn(o: CallOptions): Turn {
  const user = lastUserText(o);
  const results = toolResultsThisTurn(o);
  const taskId = /"taskId": "([^"]+)"/.exec(user)?.[1] ?? "";
  const title = /"title": "([^"]*)"/.exec(user)?.[1] ?? "task";
  const id = `mock-desktop-${o.prompt.length}`;
  const call = (name: string, input: object): Turn => ({ tool: { name, input }, toolCallId: id, delayMs: 15 });
  if (results.some((r) => /^Task \S+ is (done|failed)/.test(r))) return { chunks: words("Mock worker: the task is reported."), delayMs: 15 };
  // A turn started by a note (the hand-back message) has no task in it: nothing to do.
  if (!taskId) return { chunks: words("Mock worker: nothing new to do."), delayMs: 15 };
  const failed = (r: string | undefined) => !!r && (r.startsWith("The desktop did not answer") || r.startsWith("Error:"));
  if (results.length === 0) return call("desktop_snapshot", {});
  // A desktop that does not answer gets one more try, then the worker gives up without finishing its task (the run pauses).
  if (failed(results[0])) {
    if (results.length === 1) return call("desktop_snapshot", {});
    if (failed(results[1])) return { chunks: words("Mock worker: the desktop is not answering."), delayMs: 15 };
  }
  const at = failed(results[0]) ? 1 : 0;
  if (results.length === at + 1) {
    const snapshot = results[at];
    const risky = /\{[^{}]*"risky"[^{}]*\}/.exec(snapshot)?.[0] ?? /\{[^{}]*"ref"[^{}]*\}/.exec(snapshot)?.[0] ?? "";
    // The click names the element as the snapshot does; `approve: mismatch` in the brief names it wrongly, which the server refuses.
    const name = /approve:\s*mismatch/.test(user) ? "Not the real name" : (/"name":\s*"([^"]*)"/.exec(risky)?.[1] ?? "");
    return call("desktop_click", { ref: /"ref":\s*"([^"]+)"/.exec(risky)?.[1] ?? "e1", name });
  }
  return call("finish_task", { taskId, output: `Mock desktop result for ${title} (deterministic)`, status: "done" });
}

function teamTurn(o: CallOptions): Turn {
  const system = systemOf(o);
  if (system.startsWith("You are a worker on a team in Orrery") && system.includes("your own browser desktop") && offersTool(o, "desktop_snapshot")) return teamDesktopWorkerTurn(o);
  if (system.startsWith("You are the lead of a team in Orrery")) return /burn tokens/.test(lastUserText(o)) ? { ...teamLeadTurn(o), tokens: 600 } : teamLeadTurn(o);
  if (system.startsWith("You are a worker on a team in Orrery")) return teamWorkerTurn(o);
  return echo(o);
}

const MODELS: Record<string, { name: string; tools: boolean; turn: (o: CallOptions) => Turn }> = {
  "mock/echo": { name: "Mock Echo", tools: true, turn: echo },
  "mock/fail": { name: "Mock Fail", tools: true, turn: () => ({ fail: "Provider returned error" }) },
  "mock/slow": {
    name: "Mock Slow",
    tools: true,
    turn: () => ({
      chunks: ["Slow mock reply: ", ...Array.from({ length: 60 }, (_, i) => `slow-${i + 1} `)],
      delayMs: 120,
    }),
  },
  "mock/tool": {
    name: "Mock Tool",
    tools: true,
    turn: (o) =>
      toolRanThisTurn(o)
        ? { chunks: words("The calculator returned 42, so 6 * 7 = 42. (mock tool answer)"), delayMs: 15 }
        // Slow enough (about 1.2 s before the answer) to queue a message during the tool step.
        : { tool: { name: "calculator", input: { expression: "6 * 7" } }, delayMs: 600 },
  },
  // Asks for a mutating tool, so Ask mode shows an approval card; Agent runs it without asking.
  "mock/write": {
    name: "Mock Write",
    tools: true,
    turn: (o) =>
      toolRanThisTurn(o)
        ? { chunks: words("Mock write reply (deterministic). The note step is finished."), delayMs: 15 }
        : {
            tool: { name: "createArtifact", input: { type: "document", title: "Mock note", content: "A note from the mock model." } },
            toolCallId: `mock-write-${o.prompt.length}`,
          },
  },
  // Ends a Plan-mode turn with presentPlan; after the answer (or the approve message) it replies in text.
  "mock/plan": {
    name: "Mock Plan",
    tools: true,
    turn: (o) =>
      toolRanThisTurn(o) || lastUserText(o).startsWith("Approved")
        ? { chunks: words("Mock plan reply (deterministic). The plan answer was received."), delayMs: 15 }
        : {
            tool: {
              name: "presentPlan",
              input: { title: "Add a cache", steps: ["Read the fetch path", "Add an in-memory cache", "Test the hit rate"] },
            },
            toolCallId: `mock-plan-${o.prompt.length}`,
          },
  },
  // A model that prints the askClarification call as JSON text instead of calling it; the chat shows the question card.
  "mock/question": {
    name: "Mock Question",
    tools: true,
    turn: (o) =>
      o.prompt.some((m) => m.role === "assistant")
        ? echo(o)
        : {
            chunks: [
              "I need a few details about you.\n\n```json\n" +
                JSON.stringify({ question: "What should the resume be for?", type: "single", options: ["A job application", "A school application"], recommended: "A job application" }) +
                "\n```\n",
            ],
            delayMs: 15,
          },
  },
  // Starts one helper with runAgent. The helper (its system prompt says so) writes a report, then the parent answers.
  "mock/subagent": {
    name: "Mock Sub-agent",
    tools: true,
    turn: (o) => {
      if (isHelper(o)) return { chunks: words("Mock helper report (deterministic). The folder has one note."), delayMs: 15 };
      return toolRanThisTurn(o)
        ? { chunks: words("Mock sub-agent answer (deterministic). The helper's report came back."), delayMs: 15 }
        : {
            tool: { name: "runAgent", input: { task: "Read the notes and summarise them.", title: "Note reader" } },
            toolCallId: `mock-agent-${o.prompt.length}`,
          };
    },
  },
  // Sends "ping from main" to the side chat with sendToChat (when the request offers it), then answers "sent".
  "mock/talker": {
    name: "Mock Talker",
    tools: true,
    turn: (o) =>
      !toolRanThisTurn(o) && offersTool(o, "sendToChat")
        ? { tool: { name: "sendToChat", input: { to: "side", message: "ping from main" } }, toolCallId: `mock-talk-${o.prompt.length}` }
        : { chunks: words("sent"), delayMs: 15 },
  },
  // Reads src/notes.ts with readFile (when the request offers it), then quotes the first exported function.
  "mock/files": {
    name: "Mock Files",
    tools: true,
    turn: (o) => {
      if (!offersTool(o, "readFile")) return { chunks: words("Mock files reply: no readFile tool was offered here."), delayMs: 15 };
      if (!toolRanThisTurn(o)) {
        return { tool: { name: "readFile", input: { path: "src/notes.ts" } }, toolCallId: `mock-files-${o.prompt.length}` };
      }
      const result = [...o.prompt].reverse().find((m) => m.role === "tool");
      const text = result?.role === "tool"
        ? result.content.map((p) => (p.type === "tool-result" && p.output.type === "text" ? p.output.value : "")).join("\n")
        : "";
      const line = text.split("\n").find((l) => l.includes("export function"))?.replace(/^\d+\| /, "") ?? "";
      return { chunks: words(`Mock files answer (deterministic): the file starts with ${line}`), delayMs: 15 };
    },
  },
  // Runs `return 6 * 7` with executeCode (when offered), then repeats the result, or the denial, in its reply.
  "mock/send": {
    name: "Mock Send",
    tools: true,
    turn: (o) => {
      if (!offersTool(o, "executeCode")) return { chunks: words("Mock send reply: no executeCode tool was offered here."), delayMs: 15 };
      if (!toolRanThisTurn(o)) {
        return { tool: { name: "executeCode", input: { language: "javascript", code: "return 6 * 7" } }, toolCallId: `mock-send-${o.prompt.length}` };
      }
      const result = [...o.prompt].reverse().find((m) => m.role === "tool");
      const text = result?.role === "tool"
        ? result.content
            .map((p) => {
              if (p.type !== "tool-result") return "";
              const out = p.output;
              return out.type === "text" ? out.value : out.type === "execution-denied" ? `denied: ${out.reason ?? ""}` : JSON.stringify(out.value);
            })
            .join("\n")
        : "";
      return { chunks: words(`Mock send reply: ${text}`), delayMs: 15 };
    },
  },
  // Creates an HTML artifact whose script probes its own sandbox (parent access, a same-origin fetch) and writes what it saw into its body.
  "mock/artifact": {
    name: "Mock Artifact",
    tools: true,
    turn: (o) =>
      toolRanThisTurn(o)
        ? { chunks: words("Mock artifact reply (deterministic). The page is ready."), delayMs: 15 }
        : {
            tool: {
              name: "createArtifact",
              input: {
                type: "html",
                title: "Sandbox probe",
                content:
                  "<body><p id=\"a\"></p><p id=\"b\"></p><script>" +
                  "var a=document.getElementById('a'),b=document.getElementById('b');" +
                  "try{a.textContent='parent: '+typeof parent.document}catch(e){a.textContent='parent: blocked'}" +
                  "try{fetch('/api/conversations').then(function(){b.textContent='fetch: open'},function(){b.textContent='fetch: blocked'})}catch(e){b.textContent='fetch: blocked'}" +
                  "</script></body>",
              },
            },
            toolCallId: `mock-artifact-${o.prompt.length}`,
          },
  },
  // Creates an SVG artifact that tries to run script (a <script>, an onerror image) and to mark the app page.
  "mock/svg": {
    name: "Mock SVG",
    tools: true,
    turn: (o) =>
      toolRanThisTurn(o)
        ? { chunks: words("Mock svg reply (deterministic). The drawing is ready."), delayMs: 15 }
        : {
            tool: {
              name: "createArtifact",
              input: {
                type: "svg",
                title: "Svg probe",
                content:
                  '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="60"><script>window.__svgRan=true;document.title="svg-ran"</script>' +
                  '<image href="x" onerror="window.__svgRan=true;document.title=\'svg-ran\'"/>' +
                  '<foreignObject width="10" height="10"><img xmlns="http://www.w3.org/1999/xhtml" src="x" onerror="window.__svgRan=true"/></foreignObject>' +
                  '<rect width="120" height="60" fill="teal"/></svg>',
              },
            },
            toolCallId: `mock-svg-${o.prompt.length}`,
          },
  },
  "mock/workflow": { name: "Mock Workflow", tools: true, turn: workflowTurn },
  "mock/flowgen": { name: "Mock Flow Generator", tools: false, turn: flowgenTurn },
  "mock/notools": {
    name: "Mock No Tools",
    tools: false,
    turn: (o) => ({ chunks: words(`Mock reply without tools. You said: ${lastUserText(o)}`), delayMs: 15 }),
  },
  "mock/summary": {
    name: "Mock Summary",
    tools: false,
    turn: () => ({
      chunks: ["### Goal\nMock summary of the conversation.\n\n### Key facts\n- Deterministic summary from mock/summary.\n"],
    }),
  },
  // The reply labeller (see labelMessageEval): answers the label JSON from the <prompt> text alone.
  "mock/label": {
    name: "Mock Label",
    tools: false,
    turn: (o) => {
      const p = /<prompt>([\s\S]*?)<\/prompt>/.exec(lastUserText(o))?.[1] ?? "";
      const label = p.includes("refuse-me")
        ? { useCase: "chat", difficulty: 1, needsCodeExecution: false, refused: true }
        : { useCase: /function|code/.test(p) ? "coding" : "chat", difficulty: /function|code/.test(p) ? 2 : 1, needsCodeExecution: false, refused: false };
      return { chunks: [JSON.stringify(label)] };
    },
  },
  // A team's lead and workers (src/lib/teams/runner.ts): one model, the script follows the system prompt.
  "mock/team": { name: "Mock Team", tools: true, turn: teamTurn },
};

function build(id: string): MockLanguageModelV3 {
  const { turn } = MODELS[id];
  return new MockLanguageModelV3({
    provider: "mock",
    modelId: id,
    doStream: async (options) => {
      const t = turn(options);
      if (t.fail) throw new Error(t.fail);
      const parts: StreamPart[] = [{ type: "stream-start", warnings: [] }];
      if (t.tool) {
        parts.push({ type: "tool-call", toolCallId: t.toolCallId ?? "mock-call-1", toolName: t.tool.name, input: JSON.stringify(t.tool.input) });
      } else {
        parts.push({ type: "text-start", id: "t1" });
        for (const delta of t.chunks ?? []) parts.push({ type: "text-delta", id: "t1", delta });
        parts.push({ type: "text-end", id: "t1" });
      }
      parts.push({ type: "finish", usage: usage(t.tokens ?? 10), finishReason: { unified: t.tool ? "tool-calls" : "stop", raw: undefined } });
      return { stream: simulateReadableStream({ chunks: parts, initialDelayInMs: null, chunkDelayInMs: t.delayMs ?? null }) };
    },
    doGenerate: async (options) => {
      const t = turn(options);
      return {
        content: t.tool
          ? [{ type: "tool-call", toolCallId: t.toolCallId ?? "mock-call-1", toolName: t.tool.name, input: JSON.stringify(t.tool.input) }]
          : [{ type: "text", text: (t.chunks ?? []).join("") }],
        finishReason: { unified: t.tool ? "tool-calls" : "stop", raw: undefined },
        usage: usage(t.tokens ?? 10),
        warnings: [],
      };
    },
  });
}

const entry = (id: string): ModelCatalogEntry => ({
  id,
  name: MODELS[id].name,
  provider: "Mock",
  contextWindow: 8192,
  supportsTools: MODELS[id].tools,
  supportsVision: false,
  supportsThinking: false,
});

export function mockModelCatalog(): ModelCatalogEntry[] {
  return isSanityMode() ? Object.keys(MODELS).map(entry) : [];
}

export function mockModelConfig(id: string): ModelConfig | undefined {
  if (!isSanityMode() || !Object.hasOwn(MODELS, id)) return undefined;
  return { ...entry(id), model: build(id), maxTokens: 4096, supportsTools: MODELS[id].tools };
}
