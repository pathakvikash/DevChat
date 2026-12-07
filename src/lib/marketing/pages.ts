/**
 * Copy for the public marketing pages. Pure data (no imports) so the edge middleware, the sitemap and the pages
 * can all read it. Every claim here was checked against the code; see the notes in each section.
 */
export type Section = "features" | "use-cases";

export interface MarketingPage {
  section: Section;
  slug: string;
  /** Full <title>, under 60 characters, search term first. */
  title: string;
  /** 140-160 characters. */
  description: string;
  h1: string;
  /** Short name for breadcrumbs and links. */
  label: string;
  /** One sentence under the landing link. */
  blurb: string;
  intro: string;
  sections: { h2: string; p: string; bullets: string[]; link?: { text: string; href: string } }[];
  faq: { q: string; a: string }[];
  /** Paths of 2-3 related pages. */
  related: string[];
  /** The signed-in route(s) this page documents (e.g. "/kb"). Read by the guard in marketingPages.test.ts: a new top-level app route needs one. */
  appPaths?: string[];
  /** A capture of the real app made by `npm run marketing:shots` (scripts/marketing-shots.spec.ts), saved in /public/marketing. */
  screenshot: { src: string; alt: string; width: number; height: number };
}

/** The /features hub (src/app/features/page.tsx): copy and metadata, kept here so the sitemap and tests can read it. */
export const FEATURES_HUB = {
  path: "/features",
  title: "AI Chat Features: Agents, Workflows, MCP, Memory | Orrery",
  description:
    "Everything Orrery does, in one list: agents, workflows, the browser side panel, local models, knowledge base, MCP tools, memory, voice, folders and more.",
  h1: "Everything you can do in Orrery",
  label: "All features",
  intro: "Orrery is a multi-model AI chat workspace. Each page below explains one feature and how it works, most useful first.",
};

/** The array order IS the rank: most valuable first. It sets the order of the landing cards (top 6), the /features hub, the footer and the sitemap priority (0.9 down to 0.5). Add a page where it belongs, not at the end. */
export const MARKETING_PAGES: readonly MarketingPage[] = [
  {
    section: "features",
    slug: "visual-answers",
    title: "Visual AI Answers: Open Blocks in Chat | Orrery",
    description:
      "Read explanations as takeaways, expandable detail, verdicts, tabs, bento blocks and flows instead of a wall of bullets. Choose Visual answer style in Settings.",
    h1: "Visual answers that make the core idea stick",
    label: "Visual answers",
    blurb: "Switch to Visual answer style for interactive blocks, short facts and details you can open.",
    intro:
      "Orrery can turn explanations, comparisons and how-tos into designed chat blocks while keeping code, short answers and casual chat plain.",
    sections: [
      {
        h2: "Choose Visual in Answer style",
        p: "Visual answer style adds structured knowledge blocks to the model's answer format.",
        bullets: [
          "A title, icon-led fact chips and a short intro lead into a bento grid.",
          "Expandable rows keep supporting detail out of the way until you open it.",
          "Steps make how-tos scannable; Flow shows a sequence and a bright takeaway closes the answer.",
        ],
      },
      {
        h2: "Readable when a block cannot be shown",
        p: "If a model returns an invalid visual spec, Orrery shows a plain fallback instead of raw JSON or a blank message.",
        bullets: [
          "Existing generative UI data and forms keep their normal behavior.",
          "You can still select, copy and continue chatting.",
        ],
      },
    ],
    faq: [
      {
        q: "Where do I turn on Visual answers?",
        a: "Open Settings, find Answer style and choose Visual. Explanations will use knowledge blocks when they help.",
      },
      {
        q: "Does every answer become a visual block?",
        a: "No. One-line answers, code-only answers and casual chat stay plain text.",
      },
      {
        q: "What happens if a visual block is invalid?",
        a: "Orrery keeps the readable prose, shows a plain fallback, and never exposes raw JSON or a blank bubble.",
      },
    ],
    related: ["/features/agents", "/features/workflows", "/use-cases/research"],
    screenshot: { src: "/marketing/visual-answers.webp", alt: "Orrery chat showing a structured visual answer", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "agents",
    title: "AI Agent That Does Tasks: Agent Mode | Orrery",
    description:
      "Orrery's Agent mode is an agentic AI assistant that works with tools. Compare Ask and Agent mode, confirm each change before it runs, or plan first.",
    h1: "An AI agent that does tasks, with you in control",
    label: "AI agents",
    blurb: "Ask for answers, or let Agent mode make changes, with approvals and a plan first when you want them.",
    intro:
      "Orrery has two modes under the message box. Ask answers questions. Agent goes further and uses tools to change things. Two options keep you in charge of how far it goes.",
    sections: [
      {
        h2: "Ask vs Agent mode",
        p: "Ask is read-only. Agent can make changes. Switch with one click and the choice is remembered for that conversation.",
        bullets: [
          "Ask answers with read-only tools: web search, your knowledge base and running code.",
          "Agent can also create artifacts and todos, save memory, use connected MCP tools and work with files.",
          "Both work with cloud models and local models.",
        ],
      },
      {
        h2: "Confirm each change",
        p: "Turn on Confirm each change and every tool that would change something waits for you first.",
        bullets: [
          "A card shows the call with Allow and Deny buttons.",
          "Allow for this chat approves that tool for the rest of the conversation.",
          "Deny tells the model the call did not run, and it carries on without it.",
        ],
      },
      {
        h2: "Plan first",
        p: "Turn on Plan first and the model works out the steps and ends with a plan card instead of acting.",
        bullets: [
          "Nothing is changed while it plans.",
          "Read the plan, then switch to Agent mode to let it work.",
        ],
      },
    ],
    faq: [
      {
        q: "What is the difference between Ask and Agent mode?",
        a: "Ask is read-only: the model can search the web, read your knowledge base and run code, but it cannot change anything. Agent mode can also create artifacts and todos, save memory, use connected MCP tools and work with files.",
      },
      {
        q: "Can I approve each change before it happens?",
        a: "Yes. Confirm each change shows an Allow or Deny card before a changing tool runs. You can allow a tool for the rest of the chat once you trust it.",
      },
      {
        q: "What does Plan first do?",
        a: "The model lays out its plan and ends with a plan card. It does not make changes while planning.",
      },
      {
        q: "Which models can I use with Agent mode?",
        a: "Any model Orrery supports. Tool use depends on what the chosen model can do, so a small local model may manage fewer steps than a large cloud one.",
      },
    ],
    related: ["/features/agent-teams", "/features/workflows", "/features/apps"],
    screenshot: { src: "/marketing/agents.webp", alt: "Orrery in Agent mode with Confirm each change on: a card asks to create a document called Offsite checklist, with Deny, Allow for this chat and Allow buttons", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "agent-teams",
    title: "AI Agent Teams: A Lead and Workers | Orrery",
    description:
      "Set up an AI agent team in Orrery: a lead plans the work, worker roles do it on a shared board, and anything risky waits for your OK. Budgets keep it in check.",
    h1: "AI agent teams that plan, work and ask first",
    label: "Agent teams",
    blurb: "A lead splits a goal into tasks, workers do them on a shared board, and risky steps wait for you.",
    intro:
      "An agent team is a lead and up to four worker roles. You write the goal. The lead turns it into tasks on a board, hands each to a worker, and ends with a summary. It runs on the server, so you can close the tab.",
    sections: [
      {
        h2: "Set up a team",
        p: "Start from a template or a blank form. There is no canvas to draw.",
        bullets: [
          "Pick a model for the lead and for each worker role.",
          "Give each role its instructions, tools and approved apps.",
          "Set a token and time budget and how many agents work at once.",
        ],
      },
      {
        h2: "Watch the run",
        p: "The run page has three columns: the board, the agents and the chat of the one you pick.",
        bullets: [
          "Each task shows its owner, status and output.",
          "Dots show who is working, waiting or idle.",
          "Send a message to steer an agent while it works.",
        ],
      },
      {
        h2: "You stay in control",
        p: "Tools that change things or reach outside stop and wait for an answer.",
        bullets: [
          "An approval card shows the call with Allow and Deny buttons.",
          "A run that hits its budget pauses. Raise the budget to resume, or cancel it.",
          "Cancel stops every agent at once.",
        ],
      },
      {
        h2: "Give a worker its own browser",
        p: "Tick Needs a desktop on a role and it works in a browser on your computer, run by the local bridge. You can watch it live and take over. The Computer use page in the sidebar sets this up for you: it checks the bridge, Docker and the link, then starts a one-browser task from a goal.",
        bullets: [
          "Needs Docker and the bridge started with npm run bridge -- --desktops on. Link it once in Settings.",
          "Open the Desktop tab on the run page to watch. Take over to log in or fix something, then hand back.",
          "Sites you list open freely. Any other site, a risky click or a send asks you first, and passwords are never typed by the agent.",
        ],
      },
    ],
    faq: [
      {
        q: "What is an agent team?",
        a: "A lead agent and up to four worker roles that share a task board. The lead plans and assigns tasks, the workers finish them, and the lead writes a summary for you.",
      },
      {
        q: "Does it keep running when I close the page?",
        a: "Yes. The run lives on the server. Open the run page again to see the board and answer anything that is waiting for you.",
      },
      {
        q: "Can an agent act without asking me?",
        a: "Only for tools you allowed. Apps and connected MCP tools always ask first, and any tool asks first once it has read text from the web or from another agent.",
      },
      {
        q: "How do I keep the cost down?",
        a: "Set a token and time budget. When a run reaches it, the run pauses and waits for you to raise the budget or stop it.",
      },
    ],
    related: ["/features/agents", "/features/workflows", "/features/apps"],
    appPaths: ["/teams", "/desktops"],
    screenshot: { src: "/marketing/agent-teams.webp", alt: "An Orrery agent team run that is done: a summary at the top, a board with two finished tasks, the lead and two researchers in the agents list, and the lead's chat", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "workflows",
    title: "Automate Workflows With AI: Workflow Builder | Orrery",
    description:
      "Build a no-code AI workflow in Orrery: pick a colourful template card or describe it, connect cards for search, agents and tables, then run it on a canvas.",
    h1: "Automate workflows with an AI workflow builder",
    label: "AI workflows",
    blurb: "Describe a job, or start from a template, and run it as cards on a canvas.",
    intro:
      "A workflow is a chain of cards on a canvas. Each card does one step, such as searching the web, asking a model, filtering rows or saving to a table. You build it without writing code.",
    sections: [
      {
        h2: "The workflow canvas",
        p: "Add cards, connect them and fill in each card's settings in a side panel.",
        bullets: [
          "Cards include web search, an AI agent step, fetch a URL, filter, save to a table, an MCP tool, sync to a Google Sheet, job boards, pick rows and send to chat.",
          "Every workflow starts from a Run manually card.",
          "Use values from earlier cards in later ones.",
        ],
      },
      {
        h2: "Describe it, or start from a template",
        p: "Type what you want in Describe your flow and a model drafts the cards for you to edit. Or pick a template.",
        bullets: [
          "News digest: search the web for your topics, have a model write a digest and post it to a new chat.",
          "Jobs: read company job boards, pick the jobs you like and get a draft application for each. You submit it yourself.",
          "Explain a GitHub repo: read a public repository and explain it with diagrams.",
          "Explain a project folder: local installs only.",
        ],
      },
      {
        h2: "Runs",
        p: "Press Run to start a workflow, watch each card as it works, and open earlier runs from the Runs panel.",
        bullets: [
          "Runs start when you press Run. Scheduled runs are not available yet.",
          "Each past run opens read-only, newest first.",
        ],
      },
    ],
    faq: [
      {
        q: "Do I need to code to build an AI workflow?",
        a: "No. You connect cards on a canvas and fill in their settings, or describe the job in plain words and edit the draft a model makes.",
      },
      {
        q: "Are there templates?",
        a: "Yes: a blank workflow, News digest, Jobs, Explain a GitHub repo and Explain a project folder, which needs a folder on the machine running Orrery.",
      },
      {
        q: "Can a workflow run on a schedule?",
        a: "Not yet. A workflow runs when you press Run.",
      },
      {
        q: "Can a workflow use my other apps?",
        a: "It can call MCP tools and sync rows to a Google Sheet. Both are set up in Orrery's settings first.",
      },
    ],
    related: ["/features/agents", "/features/apps", "/use-cases/research"],
    appPaths: ["/workflows"],
    screenshot: { src: "/marketing/workflows.webp", alt: "The News digest workflow in Orrery: cards from Run manually through Search the news and Write the digest to Post to a chat, each marked Done", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "browser",
    title: "AI Chat in Your Browser Side Panel | Orrery",
    description:
      "Open Orrery in Chrome's side panel to chat about the page you are on, with prompts for that page. It asks before it reads any other tab or lists your tabs.",
    h1: "AI chat in your browser's side panel",
    label: "browser side panel",
    blurb: "Chat next to any tab, with the page you are on in reach and a click to approve anything else.",
    intro:
      "Orrery has a small Chrome extension that opens Orrery in the browser's side panel. It is only a connector: your models, chats, history and settings stay in Orrery. On an empty chat, Orrery uses the tab's title and origin-and-path URL to suggest prompts locally. It reads the page text only when the AI needs it.",
    sections: [
      {
        h2: "Chat next to any tab",
        p: "Click the Orrery toolbar icon, or press Ctrl+Shift+Y (Command+Shift+Y on a Mac), and Orrery opens beside the page.",
        bullets: [
          "It is your own Orrery: the same models, history, Ask and Agent modes, memory and MCP tools.",
          "An empty chat shows prompt suggestions based on the tab's title and URL, without reading its contents.",
          "The composer keeps its controls compact in the narrow side panel; attachments and the folder picker are under +.",
          "If the panel asks you to sign in, use its Sign in button, which opens Orrery in a normal tab, then press Retry.",
          "The ⋯ menu in the panel header points the extension at a different Orrery address.",
        ],
      },
      {
        h2: "It reads the page you are on",
        p: "When the AI needs the page during a chat, it reads the text of the tab you are looking at.",
        bullets: [
          "Attach a screenshot of the visible part of the tab with the camera button in the message box.",
          "Select text on a page and right-click for Ask Orrery, or for your own actions such as a prompt template for the selection.",
          "Edit the right-click actions in Orrery's settings under Browser.",
        ],
      },
      {
        h2: "It asks before reading other tabs",
        p: "The suggestions use only the tab title and origin-and-path URL. Reading any other tab or listing your tabs shows an Allow or Deny bar every time.",
        bullets: [
          "The bar is drawn by the extension outside the chat page, so the page cannot skip or fake it.",
          "A bar nobody answers expires and counts as a decline.",
          "Search queries and URL fragments are not sent with tab metadata.",
          "Whatever is read is sent to your model provider and saved in that chat's history.",
        ],
      },
      {
        h2: "How to install it",
        p: "The extension is not in the Chrome Web Store. Download it from Settings > Browser extension, unzip the archive, and load its extension folder in Chrome.",
        bullets: [
          "Open chrome://extensions and turn on Developer mode.",
          "Drag the unzipped extension folder onto the page, or click Load unpacked and select it.",
          "Click the Orrery icon, or use the keyboard shortcut, to open the panel.",
        ],
        link: { text: "Orrery on GitHub", href: "https://github.com/pathakvikash/DevChat" },
      },
    ],
    faq: [
      {
        q: "Is the extension in the Chrome Web Store?",
        a: "No. Download it from Settings > Browser extension, unzip it, then turn on Developer mode at chrome://extensions and load the extension folder.",
      },
      {
        q: "Does it read every page I visit?",
        a: "No. Orrery shares the active tab's title and origin-and-path URL to suggest prompts, and reads the page you are on only when the AI needs it. Reading other tabs or listing tabs needs your Allow click each time.",
      },
      {
        q: "Which models does it use?",
        a: "Whatever your Orrery uses. The extension has no models, chat or settings of its own.",
      },
      {
        q: "Does it work in other browsers?",
        a: "It is built for Chrome's side panel. Nothing here has been tested in other browsers.",
      },
    ],
    related: ["/features/agents", "/features/memory", "/features/mcp"],
    screenshot: { src: "/marketing/browser.webp", alt: "Orrery in a browser side panel, showing a chat where the assistant read the page and summarised it", width: 400, height: 800 },
  },
  {
    section: "features",
    slug: "local-models",
    title: "Chat UI for Ollama and LM Studio | Orrery",
    description:
      "A web chat UI for Ollama and LM Studio. Orrery finds your Ollama models, connects to LM Studio, and sits beside OpenAI, Anthropic and Gemini.",
    h1: "A chat UI for Ollama and LM Studio",
    label: "local models with Ollama and LM Studio",
    blurb: "Chat with Ollama and LM Studio models next to Anthropic, OpenAI and Gemini.",
    intro:
      "Orrery is a web interface for the models you run yourself, in the same chat as the cloud ones. You can switch model in the middle of a conversation.",
    sections: [
      {
        h2: "Ollama",
        p: "Orrery lists the models your Ollama server has installed.",
        bullets: [
          "It reads the model list from Ollama, by default at localhost:11434.",
          "Set OLLAMA_BASE_URL to point at another Ollama server.",
          "Pull a model with ollama pull and it appears in the model picker.",
        ],
      },
      {
        h2: "LM Studio",
        p: "Start the LM Studio local server and add it in Orrery's settings.",
        bullets: [
          "The default address is http://localhost:1234/v1.",
          "No API key is needed for a local server.",
          "You can change the base URL in settings.",
        ],
      },
      {
        h2: "Gemini Nano in Chrome",
        p: "Chrome 148 and newer can run Gemini Nano on your device, and Orrery lists it as a model.",
        bullets: [
          "It runs inside the page, also in the Orrery side panel, with no server and no API key.",
          "Pick Gemini Nano in the model picker. The first use downloads the model, with progress shown.",
          "It answers in text only: no tools, no images, no agent mode. Stop works as with any model.",
        ],
      },
      {
        h2: "Every provider in one place",
        p: "Local models sit beside hosted ones.",
        bullets: [
          "OpenAI, Anthropic, Google Gemini, OpenRouter and NVIDIA NIM.",
          "LM Studio, plus any custom OpenAI-compatible endpoint.",
          "Ollama models found on your server.",
        ],
      },
    ],
    faq: [
      {
        q: "Is Orrery a chat UI for Ollama?",
        a: "Yes. It lists the models your Ollama server has and lets you chat with them, with Ask and Agent modes, artifacts and workflows.",
      },
      {
        q: "How do I connect LM Studio?",
        a: "Start LM Studio's local server and add LM Studio in Orrery's settings. The default address is http://localhost:1234/v1 and no key is needed.",
      },
      {
        q: "Does the model run in my browser?",
        a: "Not Ollama or LM Studio: Orrery's server talks to them, so they need to be reachable from where Orrery runs. A copy of Orrery hosted online cannot reach a server on your own laptop. Chrome's Gemini Nano is the exception: Chrome runs it in your browser.",
      },
      {
        q: "What does Gemini Nano need?",
        a: "Desktop Chrome 148 or newer on Windows, macOS 13 or newer, Linux or a Chromebook Plus. It needs about 22 GB of free disk and either a GPU with over 4 GB of VRAM or 16 GB of RAM with 4 or more cores. It works best in English, Spanish, Japanese, German and French. Your messages stay on the device: only the saved chat goes to Orrery. If your Chrome cannot run it, the entry is greyed out with the reason.",
      },
    ],
    related: ["/features/agents", "/features/apps", "/use-cases/study"],
    screenshot: { src: "/marketing/local-models.webp", alt: "The Orrery model picker open on the Ollama tab, listing llama3.2:3b, qwen2.5-coder:7b, mistral:7b and gemma2:9b, with Anthropic and LM Studio tabs beside it", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "knowledge-base",
    title: "Chat With Your Documents: Knowledge Base | Orrery",
    description:
      "Upload PDF, Word, text and Markdown files to an Orrery knowledge base, attach it to a chat and get answers that cite the passages they came from.",
    h1: "Chat with your own documents using a knowledge base",
    label: "knowledge base",
    blurb: "Upload documents, attach them to a chat and get answers with citations.",
    intro:
      "A knowledge base is a set of your documents that a chat can search. Upload files once, attach the knowledge base to a conversation, and the model looks things up in it instead of guessing.",
    sections: [
      {
        h2: "Upload your documents",
        p: "Create a knowledge base on the Knowledge Base page, give it a name, and drop files into it.",
        bullets: [
          "PDF, Word (.docx), plain text and Markdown files, up to 20 MB each.",
          "Several files can go up at once, and you can delete a document later.",
          "Orrery splits each file into overlapping passages and indexes them.",
        ],
      },
      {
        h2: "Ask questions in a chat",
        p: "Pick the knowledge base in the chat's Model Settings. The model then searches it when your question needs it.",
        bullets: [
          "Search is by meaning, so you do not need the exact words from the file.",
          "Answers cite their sources as a file name and passage number.",
          "The best matching passages are also added to each message automatically.",
          "The model needs tool support to call the search itself.",
        ],
      },
      {
        h2: "What it needs",
        p: "Indexing uses an embedding model served by Ollama, which the Orrery server must be able to reach.",
        bullets: [
          "Ollama must be running where the Orrery server can reach it, with an embedding model pulled. The default is nomic-embed-text. When you run Orrery yourself, that is your own machine. A hosted Orrery without Ollama cannot index uploads.",
          "If Orrery cannot reach it, the upload fails with a message instead of saving made-up vectors.",
          "Documents indexed with a different embedding model need to be uploaded again.",
        ],
      },
    ],
    faq: [
      {
        q: "Do I need Ollama to use a knowledge base?",
        a: "Yes. Orrery makes the search index with an embedding model served by Ollama. Install Ollama and pull the embedding model first.",
      },
      {
        q: "Which file types can I upload?",
        a: "PDF, DOCX, plain text and Markdown, up to 20 MB per file. A file with no readable text is rejected.",
      },
      {
        q: "Does my document go to the model provider?",
        a: "Indexing happens through the Ollama your Orrery server uses. The passages the model finds for a question become part of the chat, so they go to whichever model you are chatting with.",
      },
      {
        q: "Can the answers show where they came from?",
        a: "Yes. The model is asked to cite each passage it used by file name and passage number.",
      },
    ],
    related: ["/features/local-models", "/use-cases/research", "/features/memory"],
    appPaths: ["/kb"],
    screenshot: { src: "/marketing/knowledge-base.webp", alt: "Orrery's Knowledge Base page with a knowledge base open, showing its upload area for PDF, TXT, MD and DOCX files and the documents already added", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "mcp",
    title: "Connect MCP Servers to Your AI Chat | Orrery",
    description:
      "Add MCP servers to Orrery by URL, test the connection and see their tools. Agent mode can call them in chat and in workflows, with approval cards.",
    h1: "Connect MCP servers to your AI chat",
    label: "MCP tools",
    blurb: "Add an MCP server by its address and let Agent mode use its tools.",
    intro:
      "MCP, the Model Context Protocol, is a standard way for an AI to use outside tools and data. In Orrery you add a server by its address in settings, and its tools become available to the model in Agent mode.",
    sections: [
      {
        h2: "Add a server",
        p: "Open Settings, then MCP. Give the server a name and its URL.",
        bullets: [
          "Orrery connects to servers over HTTP (Streamable HTTP).",
          "Authentication can be none, an API key or OAuth2.",
          "Test the connection and list the server's tools before you rely on it.",
          "Turn a server on or off without deleting it. Each signed-in user manages their own servers.",
        ],
      },
      {
        h2: "Tools in chat",
        p: "The tools of every enabled server are offered to the model in Agent mode.",
        bullets: [
          "Ask mode does not load MCP tools, because a server can do anything.",
          "With Confirm each change on, an MCP call shows an Allow or Deny card first.",
          "Once text from the web or another tool is in the chat, MCP calls ask before they run.",
        ],
      },
      {
        h2: "Tools in workflows",
        p: "A workflow can call an MCP tool as one of its cards, so a job can pull data from, or send data to, a connected server.",
        bullets: [
          "Pick the server and tool in the card's settings.",
          "Use the result in the cards that follow.",
        ],
      },
    ],
    faq: [
      {
        q: "What is MCP?",
        a: "The Model Context Protocol is an open standard for connecting an AI to tools and data. An MCP server publishes a list of tools, and a client such as Orrery lets the model call them.",
      },
      {
        q: "Can I add a local command-line MCP server?",
        a: "Not directly. Orrery connects to servers by URL over HTTP. It does not start local stdio servers.",
      },
      {
        q: "Why can't I use my MCP tools in Ask mode?",
        a: "Ask mode is read-only and loads no MCP tools. Switch to Agent mode, and turn on Confirm each change if you want to approve every call.",
      },
      {
        q: "Is this the same as connected apps?",
        a: "They are related. Apps are services that publish an Orrery manifest on top of an MCP endpoint and are added by the owner. An MCP server added in your own settings is just its tools.",
      },
    ],
    related: ["/features/agents", "/features/workflows", "/features/apps"],
    appPaths: ["/settings/mcp"],
    screenshot: { src: "/marketing/mcp.webp", alt: "Orrery's MCP Servers settings page listing a connected server with an Enabled badge, its authentication type and buttons to check the connection and view its tools", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "memory",
    title: "AI Chat With Memory You Control | Orrery",
    description:
      "Orrery keeps lasting facts about you across chats: role, preferences, projects. See, edit, pin or delete every fact, or turn memory off per chat.",
    h1: "AI chat that remembers you, with memory you control",
    label: "memory",
    blurb: "Keep lasting facts across chats, and see, edit or delete every one.",
    intro:
      "Orrery can keep a short list of facts about you, such as your role, how you like answers written and what you are working on, and use it in new chats. The list is a normal page you can read and change.",
    sections: [
      {
        h2: "What it remembers",
        p: "Only lasting facts, each saved as one short sentence with a category.",
        bullets: [
          "Ask it to remember something in Agent mode and the model can save it.",
          "In the background, Orrery reviews a chat after every tenth message and adds or corrects facts.",
          "One-off task details are not meant to be kept.",
        ],
      },
      {
        h2: "How new chats use it",
        p: "Each reply gets up to 40 facts, the ones Orrery is most confident in and uses most and most recently first.",
        bullets: [
          "Pinned facts are always included.",
          "Facts rank by how confident Orrery is, how often they have been used and how recently, not by topic.",
          "Facts unused for two weeks lose confidence, and weak, stale ones are removed. Pinned facts never are.",
        ],
      },
      {
        h2: "Your memory page",
        p: "The Memory page lists everything Orrery has kept.",
        bullets: [
          "Search, add a fact by hand, edit it, pin it or forget it.",
          "See the total, the average confidence and the categories.",
          "Export all facts as JSON, or import some.",
        ],
      },
      {
        h2: "Turn it off when you want",
        p: "Memory is off in a temporary chat, and you can switch it off for any single chat.",
        bullets: [
          "Nothing from such a chat is saved, and no memory is added to its prompt.",
          "A chat that read files from a working folder is never used to build memory.",
        ],
      },
    ],
    faq: [
      {
        q: "Can I see and delete what Orrery remembers?",
        a: "Yes. The Memory page lists every fact. You can edit, pin or forget any of them, or export them all.",
      },
      {
        q: "Can I stop it remembering a conversation?",
        a: "Yes. Use a temporary chat, or turn memory off for that chat. Nothing from it is saved.",
      },
      {
        q: "Does memory work with every model?",
        a: "The facts are added to the prompt, whichever model you use. The background review runs on the model you chose for the chat.",
      },
      {
        q: "Is memory the same as notes?",
        a: "No. Memory is facts the AI uses across chats. Notes are your own text for one chat, and the AI does not read them.",
      },
    ],
    related: ["/features/notes", "/features/agents", "/features/browser"],
    appPaths: ["/memory"],
    screenshot: { src: "/marketing/memory.webp", alt: "Orrery's User Memory page with a list of saved facts such as a role and a writing preference, each with a category and pin, edit and forget buttons", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "apps",
    title: "Connect Apps to AI Chat: MCP Client | Orrery",
    description:
      "Connect apps to AI chat with Orrery's MCP-based app registry. Approved apps add tools, charts and 3D views to the conversation, read-only or with approval.",
    h1: "Connect apps to your AI chat with MCP",
    label: "connected apps and MCP",
    blurb: "Connect apps and MCP tools so chats can use your own data and tools.",
    intro:
      "Orrery works as an MCP client web app. An app that publishes a manifest and an MCP endpoint can be registered, and its tools then show up in chat.",
    sections: [
      {
        h2: "How apps connect",
        p: "An owner registers an app by its address. Orrery reads the app's manifest and lists its tools.",
        bullets: [
          "Registration is owner-only and every signed-in user can use approved apps.",
          "Read-only apps are available in Ask mode. Apps that change things ask first.",
          "A changed manifest or tool list needs approval again.",
        ],
      },
      {
        h2: "Results you can see",
        p: "Apps can return structured results, and Orrery picks how to show them.",
        bullets: [
          "Candlestick charts for price data.",
          "An interactive 3D viewer for STL files.",
          "A progress card for long jobs.",
        ],
      },
      {
        h2: "App launcher and link apps",
        p: "The grid button in the sidebar header opens a launcher with Orrery's own spaces and every approved app.",
        bullets: [
          "Search the tiles, move with the arrow keys and press Esc to close.",
          "Pin the apps you use most. The sidebar shows only your pins, in the order you choose, and the choice is saved per user.",
          "An owner can also add any site as a link app by its address. It opens in a new tab and has no tools.",
        ],
      },
      {
        h2: "Apps built for Orrery",
        p: "Three sibling apps are designed around this contract. Their availability depends on the apps being registered in your Orrery.",
        bullets: [
          "StatMesh, for analytics.",
          "Print Pro 3D, which returns 3D models as STL files.",
          "Trade MVP, which offers public market data only: read-only, with no portfolio, orders or bots.",
        ],
      },
    ],
    faq: [
      {
        q: "Is Orrery an MCP client?",
        a: "Yes. You can connect MCP tools, and apps that publish an Orrery manifest and an MCP endpoint can be registered.",
      },
      {
        q: "Can an app change my data without asking?",
        a: "Not if it is marked read-only. A tool that is not marked read-only asks for your approval first.",
      },
      {
        q: "Does Orrery generate 3D models or trade for me?",
        a: "No. It shows STL files and market charts that connected apps return. Trade MVP is public market data only, with no orders.",
      },
      {
        q: "Who can add an app?",
        a: "Registering an app is limited to the owner of the Orrery install. Everyone signed in can use the approved ones.",
      },
    ],
    related: ["/features/visuals", "/features/agents", "/features/workflows"],
    appPaths: ["/settings/apps"],
    screenshot: { src: "/marketing/apps.webp", alt: "An Orrery chat where the answer to a question about the current BTC price comes from the connected Trade MVP app's get_ticker tool, with Print Pro 3D and Trade MVP listed under Apps in the sidebar", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "voice",
    title: "Voice Chat With AI: Dictation and Talk Mode | Orrery",
    description:
      "Dictate messages with the mic button, or open Talk mode for a spoken conversation with Orrery. Replies are read aloud, and you can interrupt at any time.",
    h1: "Talk to your AI chat: voice dictation and Talk mode",
    label: "voice chat",
    blurb: "Dictate a message, or have a spoken back-and-forth in Talk mode.",
    intro:
      "Orrery has two ways to use your voice. Dictation types what you say into the message box. Talk mode listens, sends what you said and reads the reply back to you.",
    sections: [
      {
        h2: "Dictate a message",
        p: "Press the microphone button in the message box and speak. The words appear in the box for you to edit and send.",
        bullets: [
          "Press and hold the button to talk, and release to stop.",
          "Speech is recognised in the language of your browser.",
          "The button only appears in browsers that support speech recognition.",
        ],
      },
      {
        h2: "Talk mode",
        p: "The sound-wave button next to the microphone opens a voice conversation panel.",
        bullets: [
          "It listens for one phrase, sends it, and reads the reply aloud.",
          "Press Space or Interrupt to cut the reply short, Pause mic to stop listening, and Esc to close.",
          "Pick a voice and a speaking speed in the panel.",
        ],
      },
      {
        h2: "What is read aloud",
        p: "Talk mode reads what is worth hearing and points you to the screen for the rest.",
        bullets: [
          "Code, diagrams and tables are not read. It says they are shown on screen.",
          "A long reply is read for about the first 1,200 characters, then the rest stays on screen.",
          "Plans to approve and questions waiting for you are left on screen too.",
        ],
      },
      {
        h2: "Voices and privacy",
        p: "By default Orrery uses the voices built into your browser.",
        bullets: [
          "If you have added an OpenAI or Google key, their voices appear in the voice list. Choosing one sends the reply text to that provider to be spoken.",
          "Your browser's speech service turns your voice into text, and Orrery stores only the text. In Chrome that service is run by Google, so your audio leaves your computer.",
        ],
      },
    ],
    faq: [
      {
        q: "Does Orrery store my voice recordings?",
        a: "No. Your browser's speech service turns your voice into text, and Orrery stores only the text. In Chrome that service is run by Google, so your audio does go to Google.",
      },
      {
        q: "Why don't I see the microphone button?",
        a: "It is hidden in browsers that do not support speech recognition.",
      },
      {
        q: "Can I interrupt the reply?",
        a: "Yes. Press Space, or the Interrupt button, and the reading stops so you can speak.",
      },
      {
        q: "Does Talk mode work in side chats?",
        a: "No. Talk mode is offered in main chats, not in side chats or helper transcripts.",
      },
    ],
    related: ["/features/agents", "/features/browser", "/features/local-models"],
    screenshot: { src: "/marketing/voice.webp", alt: "Orrery with the voice conversation panel open above the message box, showing a Listening status, Pause mic and Interrupt buttons, a speech speed slider and a Close button", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "folders",
    title: "AI Chat With Access to a Local Folder | Orrery",
    description:
      "Pick a working folder and an Orrery chat can list, search and read its files. With Claude Code, Codex or OpenCode, Agent mode can also edit them.",
    h1: "Let an AI chat work inside a folder on your computer",
    label: "working folders",
    blurb: "Point a chat at a project folder so it can read, search and, in Agent mode, edit files.",
    intro:
      "A working folder gives a chat a place to look at your files. Choose a folder next to the message box, and the model can read what is in it. It is meant for running Orrery on your own machine.",
    sections: [
      {
        h2: "Pick a folder",
        p: "Use the Working folder menu in the message box and choose Choose folder.",
        bullets: [
          "Browse to a folder, or paste a path. A whole-disk path is refused.",
          "Type @ in a message to list the folder's files and attach one.",
          "Folders live on the computer that runs Orrery. On Vercel they are off for everyone, and a server in production offers them only to the emails in OWNER_EMAILS. A hosted Orrery can use Claude Code on your own computer through the local bridge.",
        ],
      },
      {
        h2: "What the model can do",
        p: "That depends on the kind of model.",
        bullets: [
          "Models through an API get read-only tools to list files, read a text file and search the folder.",
          "Claude Code, Codex and OpenCode models read and search in Ask mode, and can create and edit files in Agent mode.",
          "Models through an API get no shell. OpenCode's shell is switched off. Claude Code can run a command only when you approve it, apart from some file commands such as mkdir, rm, mv, cp and sed that Agent mode allows on its own. Codex runs commands inside its own sandbox.",
          "The read tools Orrery gives API models never list or read hidden files, .env files or keys. Command-line models such as Claude Code and Codex use their own file access.",
        ],
      },
      {
        h2: "Built-in safety",
        p: "Text from your files must not leak out by accident.",
        bullets: [
          "Once a chat has read file text, any tool that can send data out, such as an MCP tool, asks before every call.",
          "A chat that read files from a folder is never used to build memory.",
          "Tool calls are shown in the message.",
        ],
      },
      {
        h2: "In workflows",
        p: "The Explain a project folder workflow template reads a folder and writes an explanation. It is for local installs only.",
        bullets: ["It uses the same folder rules as chat."],
      },
    ],
    faq: [
      {
        q: "Can the AI run commands in my folder?",
        a: "Not through an API model, which only gets read tools, and not through OpenCode, whose shell is off. Claude Code can run a command only when you approve it, apart from some file commands in Agent mode. Codex runs commands inside its own sandbox.",
      },
      {
        q: "Can it read my .env file or keys?",
        a: "The read tools Orrery gives API models never list or read hidden files, .env files or keys. Command-line models such as Claude Code and Codex use their own file access.",
      },
      {
        q: "Can I use it on a hosted Orrery?",
        a: "Folders are on the machine that runs Orrery. On Vercel they are off for everyone, and a server in production offers them only to the emails in OWNER_EMAILS. The local bridge lets a hosted Orrery use Claude Code on your own computer.",
      },
      {
        q: "How big a file can it read?",
        a: "The read tool reads text files up to 1 MB, up to 2,000 lines at a time. A file over 1 MB cannot be read.",
      },
    ],
    related: ["/features/agents", "/features/workflows", "/features/local-models"],
    screenshot: { src: "/marketing/folders.webp", alt: "An Orrery chat with a working folder chosen in the message box, where the assistant listed the folder's files and read one, shown as listFiles and readFile tool lines above its answer", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "visuals",
    title: "AI Chart Generator and Diagram Maker | Orrery",
    description:
      "Turn data into charts, Mermaid diagrams and 3D STL views inside an Orrery chat. Visual explanations and artifacts open beside the conversation.",
    h1: "Charts, diagrams and 3D views inside your chat",
    label: "charts and diagrams",
    blurb: "Get charts, Mermaid diagrams, 3D views and artifacts instead of a wall of text.",
    intro:
      "Orrery can answer with something you look at instead of something you read. Charts, diagrams, tables and previews appear in the conversation or open beside it.",
    sections: [
      {
        h2: "Charts from your data",
        p: "A model can draw bar, line, area and pie charts, and candlestick charts for price data.",
        bullets: [
          "Run Python with pandas on a file you attach, then chart the result.",
          "Large datasets are saved as a data artifact and charted from there, so rows are not retyped.",
          "Tables render as real tables.",
        ],
      },
      {
        h2: "Mermaid diagrams",
        p: "Ask for a flowchart, sequence or other diagram and it is drawn in the chat.",
        bullets: ["Good for processes, architectures and timelines.", "Ask the model to change it and it redraws."],
      },
      {
        h2: "3D STL viewer",
        p: "A connected app can return an STL file, and Orrery shows it in an interactive 3D viewer.",
        bullets: [
          "Orbit and zoom the model in the chat.",
          "If WebGL is not available, you get a download link instead.",
          "Orrery displays models that apps give it. It does not generate 3D models itself.",
        ],
      },
      {
        h2: "Artifacts",
        p: "Documents, code, pages and datasets the model writes open in a side panel.",
        bullets: [
          "HTML pages run in an isolated sandbox with no network access.",
          "Artifacts are saved and the model can update them later.",
        ],
      },
    ],
    faq: [
      {
        q: "Can Orrery make a chart from my data?",
        a: "Yes. Attach a file, let the model analyse it with Python, and it can draw bar, line, area or pie charts, or candlesticks for price data.",
      },
      {
        q: "Which diagrams does it draw?",
        a: "Mermaid diagrams, such as flowcharts and sequence diagrams, rendered right in the conversation.",
      },
      {
        q: "Can it generate a 3D model?",
        a: "Orrery itself does not. It shows STL files that a connected app returns, in an interactive viewer.",
      },
      {
        q: "Are generated HTML pages safe to open?",
        a: "HTML artifacts run in an isolated sandbox with no network access, cookies or local storage.",
      },
    ],
    related: ["/use-cases/study", "/features/apps", "/features/agents"],
    appPaths: ["/artifacts"],
    screenshot: { src: "/marketing/visuals.webp", alt: "An Orrery chat that answers btc 1m candles with a candlestick chart of 60 one-minute BTC/USDT candles", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "side-chats",
    title: "AI Side Chat: Ask Without Derailing Your Chat | Orrery",
    description:
      "Open a side chat beside your main Orrery chat to ask a quick question, then send the answer back. Split view, fork a chat, or hand work to a helper.",
    h1: "Ask a side question without cluttering your main chat",
    label: "side chats and helpers",
    blurb: "Open a second chat beside the first, split your screen, or hand part of a job to a helper.",
    intro:
      "Long chats get messy when you stop to ask something else. Orrery gives you a side chat that sits next to the main one, plus split view, forking and helpers for bigger jobs.",
    sections: [
      {
        h2: "Side chat",
        p: "Press Ctrl+\\ (Command+\\ on a Mac) or type /side to open a second chat docked beside the main one.",
        bullets: [
          "It can see the main chat: the summary and the newest messages that fit its model.",
          "It has its own model picker, so you can try another model on the same context.",
          "Send to main copies a good answer into the main chat's message box.",
          "Nothing you ask there is added to the main chat, and no memory is saved from it.",
        ],
      },
      {
        h2: "Split view",
        p: "Open two chats side by side from the sidebar, with Open in split view or by dragging a chat onto the chat area.",
        bullets: [
          "Each pane is a full chat with its own model, mode and message box.",
          "How many panes fit depends on the window width.",
        ],
      },
      {
        h2: "Fork from here",
        p: "Every message has a Fork from here action that starts a new chat from that point.",
        bullets: ["Try another direction without losing the original."],
      },
      {
        h2: "Helpers",
        p: "In a chat with tools, the model can start a helper for one part of a job.",
        bullets: [
          "A card in the message shows the helper's steps as it works, with a button to open its transcript.",
          "A helper stops at 15 steps or 5 minutes and returns a written report.",
          "Side chats and helpers cannot start helpers of their own.",
        ],
      },
    ],
    faq: [
      {
        q: "Does a side chat change my main chat?",
        a: "No. It reads the main chat, but its messages stay in the side chat until you choose Send to main.",
      },
      {
        q: "How do I open a side chat?",
        a: "Press Ctrl+\\ or Command+\\, type /side, or use the Side chat entry in the Panel menu.",
      },
      {
        q: "Can the side chat use a different model?",
        a: "Yes. It has its own model picker, so you can ask the same question of another model with the same context.",
      },
      {
        q: "Which models can use helpers?",
        a: "Models that support tools. A model without tool support is not offered helpers.",
      },
    ],
    related: ["/features/agents", "/features/memory", "/features/workflows"],
    screenshot: { src: "/marketing/side-chats.webp", alt: "Orrery with a main chat on the left and a side chat docked on the right, where a reply has a Send to main button", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "tables",
    title: "Save AI Workflow Results to a Table | Orrery",
    description:
      "Start a table from a starter card, or let a workflow save results to one. Add rows by hand, search, filter by status, export CSV or sync to Google Sheets.",
    h1: "Save AI workflow results to tables you can filter and export",
    label: "tables",
    blurb: "Rows your workflows save, with a status you can change, CSV export and Google Sheets sync.",
    intro:
      "A table is where a workflow keeps what it found. Each run adds rows, and you work through them on the Tables page, instead of scrolling back through chats.",
    sections: [
      {
        h2: "Tables come from workflows",
        p: "A workflow's Save to table card creates a table and fills it. You can also start one from a starter card on the Tables page: Blank, Expense tracker, Reading list, Job applications, Contacts or Project tasks.",
        bullets: [
          "Tables are listed with their row count and when they last changed.",
          "A table filled from private sources is marked Private, and workflows cannot send what is in it to the web.",
        ],
      },
      {
        h2: "Work through the rows",
        p: "Open a table to see its rows in a grid.",
        bullets: [
          "Search rows, or filter by status.",
          "Add Row adds a blank row. Click a cell to type in it: Enter or clicking away saves, Esc cancels. The bin on a row deletes it.",
          "Change a row's status, or tick several rows and set their status together.",
          "Open a row to read all its fields, and delete the rows you do not want.",
        ],
      },
      {
        h2: "Take the data out",
        p: "Two buttons on each table move the rows elsewhere.",
        bullets: [
          "Export CSV downloads the rows.",
          "Sync to Google Sheets copies the rows to the table's own Google Sheet each time you click, replacing what was there. It needs your Google account connected.",
        ],
      },
      {
        h2: "Pick rows mid-run",
        p: "A workflow can pause and ask you to choose rows.",
        bullets: ["Tick up to the number of rows it allows, then continue the run, or continue with none."],
      },
    ],
    faq: [
      {
        q: "How do I create a table?",
        a: "Pick a starter card on the Tables page, or add a Save to table card to a workflow and run it. A starter gives you the columns; you or a workflow fill the rows.",
      },
      {
        q: "Can I get my rows into a spreadsheet?",
        a: "Yes. Export a CSV, or sync the table to a Google Sheet after connecting your Google account.",
      },
      {
        q: "What are statuses?",
        a: "Each row has a status that you can change by hand and filter the grid by, so you can see which rows you have dealt with.",
      },
      {
        q: "What does Private mean on a table?",
        a: "The table was filled from private sources, such as chats, MCP tools or a folder, so workflows cannot send its contents to the web.",
      },
    ],
    related: ["/features/workflows", "/features/mcp", "/features/agents"],
    appPaths: ["/tables"],
    screenshot: { src: "/marketing/tables.webp", alt: "An Orrery table named Talks to watch open as a grid with a status menu on each row, a search box, a status filter and Sync to Google Sheets and Export CSV buttons", width: 1280, height: 800 },
  },
  {
    section: "features",
    slug: "notes",
    title: "Notes for Each AI Chat Conversation | Orrery",
    description:
      "Keep free-form notes next to any Orrery conversation, then find and search them all on one Notes page. Notes are yours: the AI does not read them.",
    h1: "Keep notes next to every AI conversation",
    label: "chat notes",
    blurb: "A notes panel in every chat, and one page to search them all.",
    intro:
      "Sometimes you want to jot something down while you chat, without making it part of the conversation. Orrery gives every chat a notes panel and collects them all on a Notes page.",
    sections: [
      {
        h2: "Notes in every chat",
        p: "Open the Notes panel from the chat's Panel menu and type.",
        bullets: [
          "Notes are free-form text, saved automatically.",
          "They belong to that conversation.",
        ],
      },
      {
        h2: "All your notes in one place",
        p: "The Notes page lists the notes from your main chats. Temporary chats and side chats are left out.",
        bullets: [
          "Search by chat title or note text.",
          "Each note links back to its chat.",
          "Edit a note, or clear it, from the page.",
        ],
      },
      {
        h2: "Yours, not the model's",
        p: "Notes are for you. Orrery does not add them to the model's prompt.",
        bullets: ["For facts you want the AI to use across chats, use memory instead."],
      },
    ],
    faq: [
      {
        q: "Does the AI read my notes?",
        a: "No. Orrery does not add notes to the prompt. They are your own text.",
      },
      {
        q: "How do I find an old note?",
        a: "Open the Notes page and search by chat title or by words in the note.",
      },
      {
        q: "What is the difference between notes and memory?",
        a: "Memory is a list of facts the AI uses in every new chat. Notes are your text for one conversation, and the AI does not use them.",
      },
    ],
    related: ["/features/memory", "/features/side-chats", "/features/agents"],
    appPaths: ["/notes"],
    screenshot: { src: "/marketing/notes.webp", alt: "Orrery's Chats Notes page with a search box and a list of notes, each linked to the chat it belongs to with edit and clear buttons", width: 1280, height: 800 },
  },
  {
    section: "use-cases",
    slug: "research",
    title: "AI Research Assistant That Reads Links | Orrery",
    description:
      "An AI that reads a link and answers: Orrery searches the web, fetches the pages and cites the URLs it used, so you can check each claim yourself.",
    h1: "An AI research assistant that reads links and cites sources",
    label: "AI research",
    blurb: "Search the web, read the pages and get answers with the URLs behind them.",
    intro:
      "Paste a link or ask a question. Orrery can search the web, read the pages it finds and answer with the links it relied on.",
    sections: [
      {
        h2: "Read a link and answer",
        p: "Give the model a URL and it fetches the page and works from the text.",
        bullets: [
          "The Fetch URL tool returns the readable text of a page, up to 8,000 characters.",
          "Public GitHub repositories can be read the same way.",
          "Each fetch shows as a tool card, so you can see what was read.",
        ],
      },
      {
        h2: "Web search",
        p: "The model can search the web and then open the most promising results.",
        bullets: [
          "Search uses DuckDuckGo with no key, or Tavily if you add a key.",
          "The Web Researcher skill searches first, reads one or two pages and cites URLs inline.",
          "It is told to separate what a source says from its own summary.",
        ],
      },
      {
        h2: "Check the sources",
        p: "Answers carry links so you can open the original and verify.",
        bullets: [
          "Fetching reads one page at a time and cuts long pages at 8,000 characters.",
          "Pages that need a login or that build their content with scripts may come back empty.",
        ],
      },
    ],
    faq: [
      {
        q: "Can Orrery read a link I paste?",
        a: "Yes. The Fetch URL tool reads the page's text, up to 8,000 characters, and the model answers from it.",
      },
      {
        q: "Does it search the web?",
        a: "Yes, through DuckDuckGo with no key, or Tavily with a key.",
      },
      {
        q: "Does it show sources?",
        a: "The Web Researcher skill cites the URLs it used inline, and tool cards show each search and fetch.",
      },
      {
        q: "Can it read pages behind a login?",
        a: "No. It fetches public pages, and some pages built with scripts may return little text.",
      },
    ],
    related: ["/features/agents", "/use-cases/study", "/features/workflows"],
    screenshot: { src: "/marketing/research.webp", alt: "An Orrery chat that read a web page with the fetch URL tool and answered with good-fit and bad-idea lists for SQLite, plus a source link", width: 1280, height: 800 },
  },
  {
    section: "use-cases",
    slug: "study",
    title: "AI Study Assistant With Diagrams and Notes | Orrery",
    description:
      "Use Orrery as an AI study assistant: explain a topic with diagrams and charts, keep notes from your chats, and upload documents to a knowledge base.",
    h1: "An AI study assistant that explains with visuals",
    label: "studying with AI",
    blurb: "Explain a topic with diagrams, keep notes and search your own documents.",
    intro:
      "Learning sticks better when you can see it. Orrery can draw the idea, keep what you want to remember and answer from the documents you upload.",
    sections: [
      {
        h2: "Explain a topic with visuals",
        p: "Ask for a topic and get a diagram or chart alongside the words.",
        bullets: [
          "Ask for a flowchart of how a process works, such as the stages of a cell cycle or a request through a server.",
          "Ask for a chart of numbers you are studying and have it explain the trend.",
          "The Math Tutor skill is built in for working through problems step by step.",
        ],
      },
      {
        h2: "Notes next to your chats",
        p: "Jot notes in a scratchpad beside each chat. The Notes page lists them all.",
        bullets: ["Each conversation can have its own note.", "A search box on the Notes page filters them."],
      },
      {
        h2: "A knowledge base of your own material",
        p: "Upload documents and the chat can search them when you ask a question.",
        bullets: [
          "Create a knowledge base, upload files, and attach it in the chat's settings.",
          "Searching uses embeddings from a local Ollama model, so Ollama must be running with the embedding model pulled.",
        ],
      },
    ],
    faq: [
      {
        q: "Can the AI explain a topic with a diagram?",
        a: "Yes. Ask for a diagram and it draws a Mermaid diagram in the chat. Ask for a chart and it draws one from the numbers.",
      },
      {
        q: "Can I keep notes?",
        a: "Yes. Each conversation can have a note, and the Notes page lists them all with search.",
      },
      {
        q: "Can it answer from my own documents?",
        a: "Yes. Upload documents to a knowledge base and the chat can search them. This needs Ollama running locally for embeddings.",
      },
      {
        q: "Does it replace a teacher?",
        a: "No. Models can be wrong, so check important facts against your course material.",
      },
    ],
    related: ["/features/visuals", "/use-cases/research", "/features/local-models"],
    screenshot: { src: "/marketing/study.webp", alt: "An Orrery chat where a student asks how cells divide and gets a flowchart of the cell cycle: Grow, Copy DNA, Check, Split the DNA, Split the cell, and back to Grow", width: 1280, height: 800 },
  },
];

export const pagePath = (p: Pick<MarketingPage, "section" | "slug">) => `/${p.section}/${p.slug}`;
export const MARKETING_PATHS: readonly string[] = MARKETING_PAGES.map(pagePath);
export const findPage = (section: string, slug: string) =>
  MARKETING_PAGES.find((p) => p.section === section && p.slug === slug);
