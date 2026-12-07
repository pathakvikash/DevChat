import { DEFAULT_BUDGET_MINUTES, DEFAULT_BUDGET_TOKENS, DEFAULT_PARALLEL, type TeamConfig } from "./config";

export interface TeamTemplate {
  id: string;
  name: string;
  description: string;
  /** The models are blank: the editor fills them with the model the user picks. */
  config: TeamConfig;
}

const budget = { maxTokens: DEFAULT_BUDGET_TOKENS, maxMinutes: DEFAULT_BUDGET_MINUTES };

export const TEAM_TEMPLATES: TeamTemplate[] = [
  {
    id: "research-brief",
    name: "Research and brief",
    description: "Two researchers look into different sides of a topic; the lead writes one short brief from their findings.",
    config: {
      goal: "Research the topic below and write a one-page brief with sources.\n\nTopic: (write it here)",
      lead: {
        model: "",
        instructions:
          "Split the topic into two research tasks that do not overlap, one for each researcher. Create the tasks, assign them, and wait for the reports. Then call finish_run with the brief: key findings first, then the sources.",
      },
      workers: [
        {
          name: "Researcher A",
          model: "",
          instructions: "You research the question in your task on the web. Check at least two sources. Finish the task with the findings and the links you used.",
          tools: ["webSearch", "fetchUrl"],
          mcpTools: [],
          apps: [],
          autoAllow: [],
          desktop: false,
          sites: [],
        },
        {
          name: "Researcher B",
          model: "",
          instructions: "You research the question in your task on the web. Look for numbers and dates, and say where each came from. Finish the task with the findings and the links you used.",
          tools: ["webSearch", "fetchUrl"],
          mcpTools: [],
          apps: [],
          autoAllow: [],
          desktop: false,
          sites: [],
        },
      ],
      budget,
      maxParallel: DEFAULT_PARALLEL,
    },
  },
  {
    id: "fill-contacts",
    name: "Fill a contacts table",
    description: "The lead makes one task per company; the finder looks up a public contact for each and writes it on the board.",
    config: {
      goal: "Find a public contact for each of these companies and fill the board.\n\nCompanies (one per line):\n(write them here)",
      lead: {
        model: "",
        instructions:
          "Create one task per company, with the company name in the title and what to find in the brief (a role email or a contact page, and the source link). Assign every task to the Finder. When all tasks are done, call finish_run with how many contacts were found and which companies had none.",
      },
      workers: [
        {
          name: "Finder",
          model: "",
          instructions:
            "For your task, search the web for the company's public contact: a role email (such as sales@ or info@) or a contact page. Use only what is publicly listed. Finish the task with one line: company, contact, source link. If you find nothing, finish it as failed and say so.",
          tools: ["webSearch", "fetchUrl"],
          mcpTools: [],
          apps: [],
          autoAllow: [],
          desktop: false,
          sites: [],
        },
      ],
      budget,
      maxParallel: DEFAULT_PARALLEL,
    },
  },
  {
    id: "computer-use",
    name: "Computer use",
    description: "One browser worker does the task in its own desktop on your machine while you watch. It asks before anything risky.",
    config: {
      goal: "(write the task here)",
      lead: {
        model: "",
        instructions: "Create one task for the Browser worker with the goal as its brief, assign it, and wait. Then call finish_run with what the Browser did and anything it could not do.",
      },
      workers: [
        {
          name: "Browser",
          model: "",
          instructions:
            "You work in a browser desktop. Take a snapshot to see the page, then click, type and scroll to do your task. Never type passwords; if a login is needed, ask the user to take over. Finish the task with what you did and what you found.",
          tools: [],
          mcpTools: [],
          apps: [],
          autoAllow: [],
          desktop: true,
          sites: [],
        },
      ],
      budget,
      maxParallel: DEFAULT_PARALLEL,
    },
  },
];

/** A template's config with `model` set for the lead and every worker. */
export function templateConfig(id: string, model: string): TeamConfig | null {
  const t = TEAM_TEMPLATES.find((x) => x.id === id);
  if (!t) return null;
  return { ...t.config, lead: { ...t.config.lead, model }, workers: t.config.workers.map((w) => ({ ...w, model })) };
}
