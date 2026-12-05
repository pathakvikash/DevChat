# Agent teams: Orrery agents that do real work

Status: proposal, 5 Dec 2026.

## Idea

Take what makes Xiryn strong (each agent gets its own computer, private by design, scheduled, controllable from your phone) and add the part Xiryn does not have: **teams** of agents working across Orrery's ecosystem apps and data. You give a goal; a lead agent splits it, workers do it on their own desktops, and results land in Tables, artifacts and your apps, with you approving anything risky.

## Orrery vs Xiryn today

| | Orrery | Xiryn |
|---|---|---|
| Where it runs | web app (Vercel) + optional local bridge | your machine only (Docker) |
| Models | any provider, local models, your Claude Code, Chrome Gemini Nano | any provider with your keys, Ollama/LM Studio |
| Agent hands | tools, MCP, your apps, the browser extension (your real tabs) | its own Linux desktop + Chromium per agent, watchable over noVNC |
| Many agents | side chats, one agent per chat | many agents, each separate |
| Teams / hand-offs | no | no |
| Automation | Workflows (steps, schedules, Sheets/Tables output) | scheduled routines |
| Data | memory, knowledge bases, tables, artifacts | chats + memory in one local file |
| Secrets | provider keys encrypted on the server | encrypted vault (OS keychain), masked to the agent, payments need approval |
| Remote control | web, extension | Telegram |
| Ecosystem | Print Pro 3D, StatMesh, Paperline, more coming | none |

Orrery wins on breadth (apps, data, workflows, UI); Xiryn wins on giving an agent its own computer and keeping everything local.

## The feature

1. **Agent desktops (via the local bridge).** The bridge can start a Docker container per agent: Linux, Chromium, a virtual display. Orrery shows it live in a pane (noVNC), and you can take over at any time. No bridge → agents use tools and your apps only (cloud mode).
2. **Teams.** A team = a lead + workers with roles ("researcher", "buyer", "writer"), each with a model, tools, apps and an optional desktop. The lead plans, assigns tasks and checks results; workers report back. Builds on side chats and sub-agents, so every agent is a visible, steerable chat.
3. **Task board.** Each team run has a board (a Table): tasks, owner agent, status, output links. You can add, reorder or reassign tasks; agents update it as they work.
4. **Vault + approvals.** Logins and cards stored encrypted, shown to agents only as masked hints; the desktop types them in on the right site. Payments, sending messages, deleting or publishing always stop for your approval (in Orrery, the extension or your phone).
5. **Schedules and triggers.** Run a team on a schedule or on an event (new row, new email, price alert from Paperline), reusing Workflows.
6. **Phone control.** Telegram (or another chat app) to start a run, approve steps and get results, connecting outward from the bridge, so no open ports.
7. **Ecosystem as tools.** Every registered app is a tool for any agent: StatMesh for data, Paperline for market checks, Print Pro 3D for orders, Prompt Manager for prompts, AZone for products.

## Example runs

- "Every morning, check BTC liquidation levels on Paperline, pull macro data from StatMesh, and post a one-page brief to my Tables."
- "Find three suppliers for this part, compare prices on their sites, and draft the order for my approval."
- "Research this company, fill a contacts table, and draft outreach emails for review."

## Build order

1. Team runs in the cloud: lead + workers as linked chats, task board, approvals. Uses existing tools and apps.
2. Agent desktops through the bridge (Docker + noVNC pane, take-over).
3. Vault with masked hints.
4. Schedules/triggers via Workflows; Telegram control.

## Decision: communication channel (5 Dec 2026)

Telegram bot first, plus Orrery's own web push notifications. Telegram: free, long-polling from the bridge or server (no public URL), inline Approve/Deny buttons, files and voice. Slack later for team workspaces; WhatsApp not now (Meta business verification, per-conversation cost, public webhook). Email only for summaries.

## Open questions

- Who can start desktop agents on a shared Orrery: owner only (default) or every user with a bridge.
- Cost limits per run (tokens, minutes) — default: a per-run budget that pauses the team when reached.
