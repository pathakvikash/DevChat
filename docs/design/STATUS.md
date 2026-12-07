# Orrery status and handoff

Updated: 7 Dec 2026. Kept current by whoever is working on the repo.

## Standing order from the owner (7 Dec 2026)

"merge and deploy when done always and continue improving." The owner may be unreachable. So: finish, review, run the full sanity suite once, merge, deploy, verify on the live site, then take the next item below. Never type secrets or tokens into any field.

## How work is done here

- Plan and review on the strongest model; code on a cheaper one; one full `node scripts/sanity.mjs --brief` before each merge (see AGENTS.md, e2e/README.md).
- Pushes use the `pathakvikash` GitHub account. Vercel deploys `main` automatically (project `dev-chat-vpc0`, live at https://dev-chat-beta.vercel.app). Production DB is Neon Postgres; migrations run in `vercel-build`.
- A deploy that fails with Prisma `P1002` is a database timeout: redeploy.
- Known flaky under load: `bridge.spec.ts` (Ollama), `seo.spec.ts:95`.

## Live (all merged to main)

Settings sections; visual answers with brand logos; simple model picker; Workflows/Tables galleries and manual table rows; browser extension 0.4.0 (version check, page-aware prompts, setup checklist); Chrome Gemini Nano; chat titles; app launcher, link apps, pins; JWKS app sign-in; agent teams phase 1 (/teams).

## In progress

- Agent teams phase 2, agent desktops: spec `docs/design/agent-teams-phase2.md`. Bridge side and server side are being built on two branches, then one Opus review, full sanity, merge.

## Next, in order

1. Agent teams phase 3: vault with masked hints (`docs/design/agent-teams.md`).
2. Agent teams phase 4: schedules/triggers, Telegram bot and web push (decision recorded in agent-teams.md). Needs the owner's bot token, entered by the owner in Settings.
3. Ecosystem: Prompt Manager and AZone as full apps with tools; E-waste Locator needs a `<title>`; Exam OS and KG Tutor tiles once they have URLs (`docs/design/ecosystem.md`).
4. Replace the agent-teams marketing screenshot (it shows mock task names).
5. Tune the visual-answer prompt so real models use the bento layout; hide models that cannot write replies.
6. Untested on real hardware: Gemini Nano on Chrome 148+ (watch for repeated text), extension 0.4.0 in a real side panel, agent desktops with real Docker.

## Waiting on the owner

- Rotate the API keys that were pasted into a chat on 2–3 Dec (OpenAI, Anthropic, OpenRouter, OpenCode, NVIDIA, MiniMax, Sarwan).
- Add `RENDER_DEPLOY_HOOK_URL` to the statmesh repo's GitHub secrets.
- Optional: publish `orrery-app-kit` 1.1.0 to npm.
