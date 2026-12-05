# Agent teams, phase 1 spec (cloud team runs)

Status: approved for build, 5 Dec 2026. Defaults in section 8 are the decisions.

## 1. User flow
1. Go to **/teams** and click **New team**. Start from a template (`src/lib/teams/templates.ts` holds two: "Research and brief" and "Fill a contacts table") or start blank.
2. Fill in the goal, the lead model and up to 4 worker roles. Each role has a name, model, instructions, tools, apps and an auto-allow list. Then set the budget (default 300k tokens, 30 active minutes) and the parallel limit (default 2, max 3).
3. Click **Start** to go to `/teams/runs/[id]`. The lead plans and writes tasks on the board, and workers pick them up.
4. You can watch the board, the agents and each agent's live chat. Steering works three ways: type into any agent's chat, edit or add board rows, or click **Cancel**.
5. A risky call stops at the existing "Needs your OK" card.
6. When the lead calls `finish_run`, the summary appears at the top of the run. Outputs stay in the board table, in artifacts and in your apps.

## 2. Data model
**Reused as is:**
- **Conversation.** The lead is `kind:"team-lead"` with `parentId: null`. Each worker is `kind:"team-worker"` with `parentId` set to the lead, one conversation per role. `kind` is a plain string, so no migration is needed. Deleting the lead cascades to the workers.
- **DataTable as the board.** One table per run, `name: "Team · <team> · <n>"`. Columns: `title, brief, role, output`. Statuses: `todo, doing, waiting, done, failed`. This gives the Tables UI, CSV export, Sheets sync and the manual rows API (`src/app/api/tables/[id]/rows/route.ts`) for free.
- **QueuedMessage** for steering text and **data-agent-message** parts for lead↔worker messages. Add `"team"` to `AgentSender` in `src/lib/chat/agentMessages.ts`.

**New models** (one migration in each of `prisma/migrations` and `prisma/postgres/migrations`; JSON stored as TEXT, as Workflows does):
```prisma
model Team    { id String @id @default(cuid())  userId String  name String  config String // {goal, lead, workers[], budget, maxParallel}
                createdAt DateTime @default(now())  updatedAt DateTime @updatedAt  runs TeamRun[]  user User @relation(...Cascade)  @@index([userId, updatedAt]) }
model TeamRun { id String @id @default(cuid())  teamId String  userId String
                state String // running|queued|waiting|paused|succeeded|failed|cancelled|interrupted
                config String /* snapshot */  leadConversationId String  tableId String
                agents String @default("{}") // {role: {conversationId, status: idle|ready|running|waiting, tokens}}
                summary String?  error String?  inputTokens Int @default(0)  outputTokens Int @default(0)
                activeMs Int @default(0)  attempt Int @default(0)  heartbeatAt DateTime @default(now())
                startedAt DateTime @default(now())  endedAt DateTime?  team Team @relation(...Cascade)  @@index([userId, state]) }
```
- `GET /api/conversations` adds the filter `kind: "main"`, so team chats stay out of the sidebar.
- `/api/chat` returns 400 for the two team kinds, the same way it already does for `subagent`.

## 3. Runtime
New `src/lib/teams/runner.ts`. It copies the Workflows runner's tested patterns (`src/lib/workflows/runner.ts`): the `globalThis` active map, a 15 s heartbeat, writes fenced by `attempt`, `sweepOrphans`, and `after()` in the start and resume routes with `maxDuration = 300`.

`advanceTeamRun` loops like this:
1. Check the budget. If tokens or `activeMs` are over the limit, set `paused` with "Budget reached" and return.
2. Pick ready agents:
   - The lead is ready at start, after a worker report or message, or after you steer it.
   - A worker is ready when it has a `todo`/`doing` task assigned or a queued message.
3. Run up to `maxParallel` turns at once with `Promise.all`. CLI models count as one each.
4. Each turn is one `runSubAgent` call (`src/lib/chat/subAgent.ts`):
   - History comes from the agent's conversation via `buildMessagesFromConversation`.
   - `system` is the role prompt; `timeoutMs` is 120 s; there are 15 steps.
   - After the turn, the assistant row is saved through an exported `finishSubAgentChild` (`buildTools.ts:476`) and the tokens are added.
5. If nothing is ready and no approval is pending, the lead gets a nudge ("finish or assign"). After 2 idle nudges the run fails.

**Tools** (`src/lib/teams/tools.ts`):
- Lead: `create_task`, `assign_task({taskId, role})`, `message_agent({role, message})`, `read_board`, `finish_run({summary})`.
- Workers: `finish_task({taskId, output, status})`, `message_agent({role:"lead"})`.
- Caps: 25 tasks per run and 3 `message_agent` calls per turn.
- Board text goes back to the lead through `fenceText`.

**Run controls:**
- **Limits:** 1 running team per user.
- **Cancel:** `updateMany` sets the state to `cancelled` and aborts the in-process controller. A loop in another process stops on its next heartbeat.
- **Restart:** a stale heartbeat becomes `interrupted`, and **Resume** bumps `attempt` and continues. A turn that was cut off runs again, because its task row is still `doing`.
- **Vercel time limit:** when `process.env.VERCEL` is set, the loop stops starting turns after 150 s, saves, and sets `queued`. The run view's poll (`GET /api/team-runs/[id]`) picks up a queued run with a conditional `attempt+1` and calls `after(advance)`. So an unwatched run waits until someone opens it. This is a known limit; the upgrade path is a cron or queue tick in phase 4.

## 4. Approvals
**What stops for approval:**
- Every non-read-only tool of an `actions` app. `appToolNeedsApproval` already does this.
- Every MCP tool.
- Every `sendsOut` tool.
- Every mutating built-in, unless it is on the role's auto-allow list. This uses `needsApproval("ask", id, allowed)` from `src/lib/chat/modes.ts`.
- Any tool called after untrusted text has been read, via the existing `askAfterExternalText`.

**How it works:**
1. `streamText` ends the turn on a `tool-approval-request`. The saved part stays `approval-requested`, and the agent and run go to `waiting`.
2. You answer with `POST /api/team-runs/[id]/approvals {conversationId, approvalId, approved, allowForRun}`. This calls `answerTeamApproval()` in `src/lib/teams/approvals.ts`, which does a conditional update to `approval-responded`. A stale or repeated answer gets 409. Then it calls `after(advance)`.
3. The next turn resumes with no new user message. `convertToModelMessages` emits the approval response, and the SDK runs the tool or records the denial.

**Changes needed in `runSubAgent`:**
- Make `resume.message` optional, so a turn can continue without a new user message.
- Add a `keepApprovals` flag. Today `helperTools` strips `needsApproval` from `mcp_*` and `fetchUrl` (`subAgent.ts:126`), which would let MCP calls run unapproved.
- Pass `experimental_toolApprovalSecret: AUTH_SECRET` through. Without `AUTH_SECRET`, refuse to start a team whose roles need approvals.
- Check that `normalizeToolParts` keeps a pending part in the last message.

**UI reuse:** the run view wraps each transcript in `ToolAnswersProvider` (`src/app/components/ToolAnswers.tsx`) with an `answerApproval` that posts to the route above. `ApprovalCard` itself does not change, and its "allow for chat" option maps to `allowForRun`.

**Phase 4 hook:** `src/lib/teams/notify.ts` exports `notifyApproval(run, role, call)` and `notifyRunEnded(run)`, which do nothing in phase 1. Telegram and web push go there later, and their callbacks call `answerTeamApproval()`.

## 5. UI
- **/teams** (`src/app/teams/page.tsx`): a list of teams and recent runs, plus the editor (a form, no canvas).
- **/teams/runs/[id]**: three columns:
  - Board, read from the run's table using the Tables row components.
  - Agent list with status dots, plus a "Needs your OK" strip.
  - The selected agent's transcript, rendered read-only the way sub-agent transcripts are, with a composer for steering.
- Header: state, tokens and minutes against the budget, Cancel, Resume, and "Raise budget".
- Polling hook copied from `useWorkflowRun.ts`.
- Sidebar link next to Workflows (`src/app/components/Sidebar.tsx:364`).
- Teams are not built inside Workflows: the graph runner does not fit a dynamic plan. Phase 4 adds a "Run team" card to Workflows.

## 6. Security
- **Ownership:** every route uses `withUser` and checks `run.userId`. Conversation and table lookups are scoped by `userId`.
- **Models:** server models only, through `resolveAgentModel` (`src/lib/workflows/cards/agent.ts:48`). Bridge models (`isBridgeModel`), Chrome AI and Codex are refused at save and at start, because they run in the browser or are blocked.
- **Owner-only:** CLI models, folders and MCP need `canUseHostTools` or `requireOwner`, checked at start and again before each turn.
- **Apps:** approved apps only (`listApps`), and each role gets only the apps it ticked.
- **Tool allowlist:** `filterTools` plus `BLOCKED_TOOLS`, and also `runAgent`, `sendToChat`, `executeCode` and the browser tools.
- **No secrets to agents:** app calls are signed on the server; provider keys, env values and app secrets never reach a prompt or the board. Cells are capped by `cleanCells`.

## 7. Tests, docs and build order
**Unit tests** (`src/lib/__tests__/`):
- `teamTools`: board writes, role checks, caps.
- `teamRunner`: never more than `maxParallel`, budget pause, cancel, attempt fencing, Vercel yield to `queued`, an approved tool runs exactly once, a denied tool never runs.
- `teamApprovals`: 409 on a stale answer, `allowForRun`.
- `teamSecurity`: refused models, MCP keeps approval, blocked tools are stripped.

**Mock model** (`src/lib/mockModels.ts`), keyed on the system prompt:
- Lead: first turn `create_task` ×2 and `assign_task`; after the reports, `finish_run`.
- Worker: `finish_task`. If the brief contains `approve:`, it first calls the mock app action.

**e2e** (`e2e/teams.spec.ts`, which also navigates /teams for the coverage guard):
- Template run that ends with a summary.
- Allow on the approval card.
- Cancel.
- A tiny budget that pauses the run.

**Docs:** an `agent-teams` entry in `src/lib/marketing/pages.ts`, linked from `agents`.

**PRs:**
1. **Schema and core:** both schemas and migrations, the conversations GET filter, the chat-route 400, `teams/tools.ts`, board creation, unit tests.
2. **Runner:** `teams/runner.ts`, the `runSubAgent` changes, routes under `src/app/api/teams` and `src/app/api/team-runs/[id]/{route,cancel,resume}`, mock lead and worker scripts.
3. **Approvals:** `teams/approvals.ts`, the approvals route, `notify.ts`, the provider wiring.
4. **UI:** `src/app/teams/**`, the sidebar link, `e2e/teams.spec.ts`.
5. **Docs and visual snapshot**, then `npm run sanity`.

## 8. Risks and open questions (with a default for each)
- **A Vercel run stalls when nobody is watching.** Default: it continues on poll; a cron tick comes in phase 4.
- **An approved call can run twice if the function is killed before the save.** Default: save the assistant row right after the approved tool runs. If a call was answered but has no saved result, report "outcome unknown" instead of running it again.
- **Workers: one per role or several?** Default: one per role. A `count` setting can come later.
- **Who can use teams on a shared Orrery?** Default: every signed-in user. MCP, CLI and folders stay owner-only.
- **One board per run clutters /tables.** Default: keep 20 runs per team; deleting a run deletes its table and chats.
- **The lead may delegate too much.** Default: the task and message caps, plus the budget pause.

### Critical files for implementation
- /Users/vikash/personal/vp-github/DevChat/src/lib/workflows/runner.ts
- /Users/vikash/personal/vp-github/DevChat/src/lib/chat/subAgent.ts
- /Users/vikash/personal/vp-github/DevChat/src/lib/chat/buildTools.ts
- /Users/vikash/personal/vp-github/DevChat/prisma/schema.prisma (and /Users/vikash/personal/vp-github/DevChat/prisma/postgres/schema.prisma)
- /Users/vikash/personal/vp-github/DevChat/src/app/components/ApprovalCard.tsx
