# First-run setup (`/start`)

A short flow that asks a new user five questions and sets Orrery up from the answers. Enter accepts the shown choice, Skip is always visible, and everything can be changed later in Settings > Personalization (plus Answer style and the theme).

## Screens (`src/app/start/page.tsx`)

1. Name (prefilled with the first name from the account; optional).
2. Use cases (multi-select from six; optional).
3. Answer style: Plain / Standard (preselected) / Expert, with a sample answer to the same question that switches live.
4. How hands-on: Answer only (`chat`, preselected) / Do things, ask me first (`ask`) / Do things on its own (`agent`).
5. Theme (Dark preselected, Light re-skins at once via `ThemeProvider`), a model status row (or "Connect a model" to `/settings#providers`), "Add Orrery to your browser" (`/settings#browser`).

Each screen saves when you leave it, so quitting midway keeps the answers. Skip saves the screen you are on, then (like Finish) sends `onboarded: true`; the server stamps `onboardedAt` itself (a client date is never stored). A failed per-screen save shows a small note and the flow goes on; a failed final save shows an error with Retry and a "Continue anyway" link to `/c/new` (creating a chat ends the first-run state), so a failing server never loops between `/` and `/start`. Continue and Finish wait until the saved settings have loaded, and after a failed load only fields you touched are saved.

## Settings keys (`AppSetting`, allowlist in `src/app/api/settings/keys/route.ts`)

| Key | Value | Check |
| --- | --- | --- |
| `profileName` | trimmed text, at most 40 characters | `cleanName` |
| `useCases` | JSON array of `coding, writing, research, data, learning, everyday`, deduped, at most 6 | `cleanUseCases` |
| `defaultMode` | `chat`, `ask` or `agent` | `cleanDefaultMode` |
| `onboardedAt` | ISO date, server-set | `onboarded: true` in the request |
| `answerStyle` | existing | existing |

The lists, validators and starter prompts live in `src/lib/firstRun.ts`.

## Effects

- `profileName`: "Hi <name>" on the home hero; one line, "The user's name is <name>.", in the system prompt next to custom instructions (`nameLine`, one line, at most 40 characters).
- `useCases`: starter prompts (two per use case, at most six) replace the home shortcuts and show on an empty chat. None chosen leaves today's shortcuts.
- `answerStyle`, theme: already wired.
- `defaultMode`: `POST /api/conversations` returns it and `createConversation` stores it as the new chat's `vas:mode:<id>`. The server still enforces mode rules.
- The profile dialog's Memory switch (`vas:settings:memory_enabled`) now makes new chats start with `memoryDisabled` on.

## When it shows

`/` stays static (no `auth()`, no queries). The signed-in home (`HomeClient`) reads `GET /api/profile` (`src/app/api/profile/route.ts`: `{ profileName, useCases, needsFirstRun }`, a light route that reads `onboardedAt` first and counts chats only when it is missing). `needsFirstRun` is true with no `onboardedAt` and no conversations; then the client does `router.replace("/start")`. Anyone with chats never sees it automatically.

- The hero renders the same on the server and the client, so returning users (`localStorage["vas:onboarded"] === "1"`, set when the profile says no setup is needed and by Finish/Skip) get it in the first paint, as before this feature.
- A browser without the flag: a tiny `beforeInteractive` script in `src/app/layout.tsx` (only acts on `/`) sets `data-first-run-check` on `<html>` before first paint, and `globals.css` hides the signed-in home (`[data-home-gate]`, never on the signed-out landing) while it is set. After `/api/profile` answers, the home either `router.replace("/start")` or sets the flag and removes the attribute (also removed if the request fails).
- Signed-out visitors (`signedOut`) make no new request.
- `useProfile()` shares one `/api/profile` fetch per page life; Personalization and `/start` call `forgetProfile()` after saving.

"Run setup again" in Settings links to `/start`.

## Tests

The sanity test user is created already onboarded (`src/lib/sanityAuth.ts`), so no spec is redirected. `e2e/first-run.spec.ts` opens `/start` directly, and clears `onboardedAt` through the settings API where it needs to. The rule is unit-tested (`src/lib/__tests__/firstRun.test.ts`) and so is the route (`src/lib/__tests__/profileRoute.test.ts`); `e2e/first-run.spec.ts` covers the client redirect and the failed final save.
