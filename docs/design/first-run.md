# First-run setup (`/start`)

A short flow that asks a new user five questions and sets Orrery up from the answers. Enter accepts the shown choice, Skip is always visible, and everything can be changed later in Settings > Personalization (plus Answer style and the theme).

## Screens (`src/app/start/page.tsx`)

1. Name (prefilled with the first name from the account; optional).
2. Use cases (multi-select from six; optional).
3. Answer style: Plain / Standard (preselected) / Expert, with a sample answer to the same question that switches live.
4. How hands-on: Answer only (`chat`, preselected) / Do things, ask me first (`ask`) / Do things on its own (`agent`).
5. Theme (Dark preselected, Light re-skins at once via `ThemeProvider`), a model status row (or "Connect a model" to `/settings#providers`), "Add Orrery to your browser" (`/settings#browser`).

Each screen saves when you leave it, so quitting midway keeps the answers. Finish and Skip send `onboarded: true`; the server stamps `onboardedAt` itself (a client date is never stored).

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

`src/app/page.tsx` (signed-in home) redirects to `/start` when `needsFirstRun` is true: no `onboardedAt` and no conversations. Anyone with chats never sees it automatically. "Run setup again" in Settings links to `/start`.

## Tests

The sanity test user is created already onboarded (`src/lib/sanityAuth.ts`), so no spec is redirected. `e2e/first-run.spec.ts` opens `/start` directly, and clears `onboardedAt` through the settings API where it needs to. The redirect rule itself is unit-tested (`src/lib/__tests__/firstRun.test.ts`).
