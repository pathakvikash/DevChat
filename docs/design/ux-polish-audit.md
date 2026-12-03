# UX polish audit (Phase 0, read-only)

Scope: the three audits in `docs/design/ux-polish-spec.md` (Phase 0 a, b, c). Read-only. Every site is `path:line` relative to the repo root, `src/` omitted only where noted. Line numbers were read in the files, not inferred.

Note on the spec: `settingsParity.test.ts` exists at `src/lib/__tests__/settingsParity.test.ts`, but it does not prove full parity. Its key list (`src/lib/__tests__/settingsParity.test.ts:8-25`) has no entry for `customInstructions`, the memory default, theme, sign-out or the Ollama model manager, so it would not catch the gaps in section A.

## A. ProfileDialog controls

Source: `src/app/components/ProfileDialog.tsx` (395 lines). Settings nav: `src/app/settings/layout.tsx:10-16`.

| Control | In ProfileDialog (file:line) | Settings page + file:line | Missing from settings? |
|---|---|---|---|
| Search box (filters the dialog nav) | `ProfileDialog.tsx:180-185` | none; the settings nav has no search | no (dialog nav filter, not a setting) |
| Profile heading: name and email (read-only in the dialog) | `ProfileDialog.tsx:265-270` (name `:267`, email `:269`) | `src/app/settings/_sections/PersonalizationSection.tsx:59-60` (Name input, editable), `:63-64` (Email, read-only), rendered by `src/app/settings/page.tsx:7` | no |
| Sign out button | `ProfileDialog.tsx:271-277` | none. `src/app/settings/_sections/AccountDeletionSection.tsx:21` calls signOut only after account deletion | yes |
| Instructions for Orrery (textarea, auto-save on blur, Save link) | `ProfileDialog.tsx:280-316` (textarea `:286`, save logic `:104-114`) | none. The key `customInstructions` is stored server-side (`src/app/api/settings/keys/route.ts:16`) and read by `src/lib/chat/buildSystemPrompt.ts:257`, but no settings page edits it | yes |
| Theme: Dark / Light buttons | `ProfileDialog.tsx:318-347` (Dark `:324`, Light `:335`) | none. No theme control under `src/app/settings/` | yes |
| Memory default switch ("Default memory state for new conversations") | `ProfileDialog.tsx:349-376` (switch `:363-374`; `toggleMemory` `:116-120`; key `:34`) | none. Value lives only in localStorage `vas:settings:memory_enabled`, read at `src/app/hooks/useConversationsApi.ts:29-30` | yes |
| Knowledge Base link | `ProfileDialog.tsx:44` (`/kb`) | feature page `src/app/kb/page.tsx`, not a setting | no (feature page) |
| Notes link | `ProfileDialog.tsx:45` (`/notes`) | feature page `src/app/notes/page.tsx` | no (feature page) |
| Memory link | `ProfileDialog.tsx:46` (`/memory`) | feature page `src/app/memory/page.tsx` (the memory default switch is the setting, row above) | no (feature page) |
| Claude System link (only shown when host tools are available) | `ProfileDialog.tsx:47`; hidden by the filter at `:74` | feature page `src/app/claude/page.tsx` | no (feature page) |
| Workflows link | `ProfileDialog.tsx:48` (`/workflows`) | feature page `src/app/workflows/page.tsx` | no (feature page) |
| Tables link | `ProfileDialog.tsx:49` (`/tables`) | feature page `src/app/tables/page.tsx` | no (feature page) |
| Manage Models (opens Ollama Model Manager: list, pull, delete local models) | `ProfileDialog.tsx:53` (item), `:150` (click sets dialog open), `:389-392` (dialog) | none. `src/app/settings/ai/page.tsx:26` renders only `ProviderSettingsSection`, which has no pull or delete. The manager `src/app/components/OllamaModelManagerDialog.tsx:177-178` is not referenced under `src/app/settings/`. `src/app/settings/models/page.tsx` only redirects to `/settings/ai` | yes |
| MCP Servers link | `ProfileDialog.tsx:54` (`/settings/mcp`) | `src/app/settings/mcp/page.tsx`; card link `src/app/settings/connectors/page.tsx:82` | no |
| Apps link | `ProfileDialog.tsx:55` (`/settings/apps`) | `src/app/settings/apps/page.tsx`; card link `src/app/settings/connectors/page.tsx:81` | no |
| Browser extension link | `ProfileDialog.tsx:56` (`/settings/extension`) | `src/app/settings/extension/page.tsx:6-7`; nav `src/app/settings/layout.tsx:14`; card `src/app/settings/connectors/page.tsx:93` | no |
| Settings link | `ProfileDialog.tsx:57` (`/settings`) | `src/app/settings/page.tsx:7` (General); nav `src/app/settings/layout.tsx:10` | no |
| Observability link | `ProfileDialog.tsx:58` (`/observability`) | `src/app/observability/page.tsx`, a diagnostics page, not a setting | no (not a setting) |
| "Open full page" link (shown for nav items with an href) | `ProfileDialog.tsx:233-242` (Link `:234-235`, closes dialog `:236`, aria-label `:237`, label hidden below sm `:241`) | n/a | n/a |
| Close button | `ProfileDialog.tsx:244-251` | n/a | no (dialog chrome) |

### What "Open full page" does (ProfileDialog.tsx:233-242)

- It is a Next.js `Link` to `activeLink.href` (`:234-235`), so it client-navigates to the full settings or feature page in the same tab.
- Its `onClick` calls `onClose` (`:236`), which closes the dialog. It is not shown on the Profile section (no matching nav item), nor for Manage Models (no href).
- The dialog itself renders non-Profile sections as an iframe of the same route with `?embed=1` (`ProfileDialog.tsx:378-385`). The settings layout hides its nav when `embed=1` (`src/app/settings/layout.tsx:22`, `:29`). So the dialog shows a copy of the page with no nav, and "Open full page" leaves for the real page.
- The label in the code is "Open full page", not "Open in main page".

### Settings controls not in the dialog (for reference)

- "Run setup again" (`src/app/settings/_sections/PersonalizationSection.tsx:53`).
- Preferences, AI settings and Usage pages (`src/app/settings/layout.tsx:11-12`, `:15`).

## B. Brand icons

Current state: `src/app/components/home/providerIcons.ts:2-10` already holds Simple Icons paths (CC0, 16.39.0) for `anthropic`, `openai`, `googlegemini`, `openrouter`, `nvidia`, `ollama` and `claude`. Only `src/app/components/home/HomeTour.tsx:32` and `:256-259` use them. There is no mark for LM Studio, GitHub, Chrome, Google Sheets, Gmail, Slack, Playwright, DuckDuckGo, Tavily or OpenCode. The lucide icons below are the generic glyphs shown next to the names.

Not listed (generic icons with no company name): `settings/connectors/page.tsx:81` (AppWindow), `:82` (Cable), `:86` (FolderOpen), `ModelSelector.tsx:300` (Settings gear), `ProviderSettingsSection.tsx:170` (Search, "Add provider").

| file:line | name shown | current icon | brand icon to use |
|---|---|---|---|
| `src/app/components/conversation/ModelSelector.tsx:246` | provider chip names from the model groups (OpenAI, Anthropic, Google Gemini, OpenRouter, NVIDIA NIM, LM Studio, ...) | none (text only) | per provider id: OpenAI (`src/lib/providers.ts:40`), Anthropic (`:53`), Google Gemini (`:67`), OpenRouter (`:78`), NVIDIA NIM (`:90`), LM Studio (`:101`) |
| `src/app/components/conversation/ModelSelector.tsx:270` | model name row (the model's own name) | none (capability glyphs only, `:273-275`) | brand of the model's source, by provider id prefix (e.g. `claude-*` Claude, `openai/*` OpenAI) |
| `src/app/settings/_sections/ProviderSettingsSection.tsx:249` | configured provider name (`provider.label`) | none | per provider id, as in ModelSelector.tsx:246 |
| `src/app/settings/_sections/ProviderSettingsSection.tsx:266` | available provider name (`provider.label`) | none | per provider id, as in ModelSelector.tsx:246 |
| `src/app/settings/_sections/ProviderSettingsSection.tsx:201` | text "Codex CLI, Claude Code, Gemini CLI, OpenCode" | none (text) | OpenAI mark (Codex), Claude mark (Claude Code), Gemini mark (Gemini CLI); OpenCode has no mark |
| `src/app/components/contextDetails/ModelInfoSection.tsx:33` | "Ollama (Local)" | none (text) | Ollama mark (`providerIcons.ts` key `ollama`) |
| `src/app/components/panel/ConnectorsView.tsx:132` | "Google Sheets" section heading | none (text) | Google Sheets mark |
| `src/app/settings/connectors/page.tsx:83` | Google Sheets connector card | FileSpreadsheet (lucide) | Google Sheets mark |
| `src/app/settings/connectors/page.tsx:93` | Browser extension card ("for Chrome or Edge") | Puzzle (lucide) | Chrome mark |
| `src/app/components/ProfileDialog.tsx:56` | Browser extension nav item | Puzzle (lucide) | Chrome mark |
| `src/app/components/ProfileDialog.tsx:47` | Claude System nav item | HardDrive (lucide) | Claude mark (`providerIcons.ts` key `claude`) |
| `src/app/settings/_sections/BrowserExtensionSection.tsx:32` | `chrome://extensions` with copy button | Copy (lucide, imported `:4`) | Chrome mark |
| `src/app/settings/mcp/page.tsx:42` (rendered `:458`) | GitHub MCP preset | Bot (lucide) | GitHub mark |
| `src/app/settings/mcp/page.tsx:48` | Gmail MCP preset | Mail (lucide) | Gmail (Google) mark |
| `src/app/settings/mcp/page.tsx:54` | Slack MCP preset | MessageSquare (lucide) | Slack mark |
| `src/app/settings/mcp/page.tsx:60` | Playwright MCP preset | Monitor (lucide) | Playwright mark |
| `src/app/tables/[id]/page.tsx:371` | "Reconnect Google" button | Sheet (lucide) | Google Sheets mark |
| `src/app/tables/[id]/page.tsx:375` | "Sync to Google Sheets" button | Sheet (lucide) | Google Sheets mark |
| `src/lib/workflows/catalog.ts:385` (label `:383`) | workflow card "Sync to Google Sheet" | "Sheet" via `CARD_ICONS` (`src/app/workflows/components/ConfigPanel.tsx:14`), rendered at `CardNode.tsx:48` and `AddCardMenu.tsx:60` | Google Sheets mark |
| `src/lib/workflows/catalog.ts:109-110` | Web search provider options "DuckDuckGo", "Tavily" | none (select option text) | DuckDuckGo mark, Tavily mark |
| `src/app/components/claude/ClaudeRunner.tsx:219` (heading `:220`) | "Run Claude Code" | Terminal (lucide) | Claude mark |
| `src/app/claude/page.tsx:251` (heading `:252`) | "Claude Code System" | HardDrive (lucide) | Claude mark |
| `src/app/components/home/HomeTour.tsx:39-46` | Anthropic, OpenAI, Google Gemini, OpenRouter, NVIDIA NIM, Ollama, Claude Code, Codex chips | brand SVG from `providerIcons.ts` (`HomeTour.tsx:256-259`) | already the brand mark; keep (Gemini uses key `googlegemini`) |
| `src/app/components/home/HomeTour.tsx:47` (icon `:261`) | OpenCode chip | Terminal (lucide) | OpenCode mark (no key in `providerIcons.ts`) |
| `src/app/login/page.tsx:51-52` (`GoogleIcon` `:77-96`) | "Continue with Google" | inline Google G SVG | already a brand mark; keep |
| `src/lib/generativeUi/icons.tsx:37-62` | KnowledgeIcon names (api, cloud, cpu, git, ...) | generic lucide glyphs (`git` is GitBranch, `:55`) | n/a: no company named in the map; `git` is a concept, not GitHub |
| `src/lib/generativeUi/catalog.ts:31` and `:99`; `src/lib/generativeUi/registry.tsx:187` and `:203` | `Chips` items and `Title` accept an icon name only | `KnowledgeIcon` from `icons.tsx` | n/a here; spec adds a `brand` prop, which these props do not have yet |
| `src/app/components/AppIcon.tsx:14-18` (app icon `:12`) | app name letter tile when an app has no icon | letter tile | the app's own icon (`appIconHref`); no brand |

## C. Workflows and Tables pages (first load)

Both pages fetch their list on mount. Neither page has a settings control. The only settings-like item is the host-capability gate on Workflows.

| Page | Element (file:line) | Is it the feature or a setting? | Note |
|---|---|---|---|
| Workflows | Header, "Workflows" with Workflow icon (`src/app/workflows/page.tsx:103-104`) | feature | page title |
| Workflows | "New workflow" button opening the template menu (`:106-109`) | feature | the only header action |
| Workflows | Template menu items from `TEMPLATE_OPTIONS` (`:110-125`; `src/lib/workflows/templates.ts:7-16`) | feature | a plain text menu, not a gallery; seven items: Blank, News digest, Jobs, GTM outreach, GTM follow-ups, Explain a GitHub repo, Explain a project folder |
| Workflows | Host gate: disabled items with a "Local" badge and "Not available here" text (`:113`, `:119`, `:121`); state fetched from `/api/settings/keys` (`:32-38`) | setting-like (host capability, not a user setting) | the two local-only templates are disabled unless command-line tools and folders exist on this host |
| Workflows | Subtitle "Flows of connected cards that run on the server..." (`:130`) | feature | description |
| Workflows | Loading state "Loading..." (`:132-133`) | feature | shown until `/api/workflows` answers (`:46`) |
| Workflows | Empty state card (`:135-138`) | feature | text says to start from a template or describe the flow; no settings |
| Workflows | Workflow rows: name link (`:144-146`), card count (`:147-149`) | feature | list from `/api/workflows` |
| Workflows | Last run status badge or "Not run" (`:151-160`) | feature | `StatusBadge` from `components/RunStatus` (import `:11`) |
| Workflows | "Open" link when the run is waiting (`:162-166`) and "Run" button (`:167-169`) | feature | Run posts to `/api/workflows/:id/runs` (`:86`) |
| Workflows | Auto-refresh every 3 s while a run is active (`:57-61`) | feature (mechanics) | polling only |
| Workflows | `src/app/workflows/components/` folder | feature (editor) | the list page imports only `RunStatus` (`:11`); the rest (Canvas, ConfigPanel, ConfigField with per-card settings forms, WorkflowEditor, DescribeBox, etc.) belong to the editor route |
| Tables | Header, "Tables" with Table2 icon (`src/app/tables/page.tsx:39-40`) | feature | page title |
| Tables | Subtitle "Rows your workflows save... Export them as CSV." (`:42`) | feature | the list has no export control; CSV export is on the detail page (`src/app/tables/[id]/page.tsx:378-379`) |
| Tables | Loading state "Loading..." (`:44-45`) | feature | shown until `/api/tables` answers (`:24-27`) |
| Tables | Empty state card: "No tables yet. A workflow's Save to table card creates one." (`:46-50`) | feature | onboarding text, no settings |
| Tables | Table rows: name link to `/tables/:id` (`:55-58`) | feature | list only |
| Tables | Private badge and note "Filled from ... Workflows can't send what is in it to the web." (`:59-65`) | feature (status label) | a privacy status, not a setting you change here |
| Tables | Row count and updated time (`:68-71`) | feature | read-only stats |
| Tables | `src/app/tables/components/RowDrawer.tsx` | feature (detail page) | not imported by the list page (imports `:3-8`) |

Counts: section A has 20 rows, section B has 28 rows, section C has 20 rows.
