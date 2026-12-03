# Task: visual answers (knowledge blocks) + automatic chat title

You are working in the Orrery repo (Next.js 16.2, App Router). Read `AGENTS.md` first: read the relevant guide in
`node_modules/next/dist/docs/` before writing Next code. Work on a NEW branch `feat/visual-answers` cut from
`origin/main`. Commit there with plain messages (no attribution lines). Do NOT push, do NOT merge.

## Goal
Explanations in chat should render as designed, interactive blocks instead of a wall of bullets, so the core idea
sticks. Build ON the existing generative UI system. Do not add a second rendering path and do not add dependencies.

## Reuse these (read them before writing anything)
- `src/lib/generativeUi/catalog.ts`: json-render catalog (`defineCatalog`, Zod v4 imported as `zod4`). Add components here.
- `src/app/components/generativeUi/registry.tsx`: React renderers for catalog components. Add renderers here, in the
  same style as the existing ones (same CSS variables / glass classes, dark and light theme).
- `src/lib/generativeUi/guide.ts`: `GENERATIVE_UI_RULES`, `GENERATIVE_UI_STUB`, `shouldInlineUiGuide`.
- `src/lib/answerStyle.ts` + `src/lib/chat/buildSystemPrompt.ts` (`styleSection`): the Answer style setting.
  Settings select is in `src/app/settings/page.tsx`; allowed key list in `src/app/api/settings/keys/route.ts`.
- Existing form submit action (`src/lib/generativeUi/composeSubmit.ts`): reuse it for clickable follow-ups.
- Existing code-block and markdown renderers used by chat messages: reuse for code inside blocks (find them; do not write a new highlighter).
- Title generation: `src/app/api/conversations/[id]/generate-title/route.ts`, `generateTitle` in
  `src/app/hooks/useConversationsApi.ts`, the `vas:title-updated` event, the `/title` command in `src/app/c/[id]/runCommandAction.ts`.
- Tests to extend, not replace: `src/lib/__tests__/generativeUiCatalog.test.ts`, `uiGuide.test.ts`, `answerStyle.test.ts`.

## Part 1: knowledge components (catalog + registry)
Add these seven. Props are flat and small; every string has a max length in the Zod schema; arrays have max items.
1. `Takeaway` { text (<=160), label nullable (<=24) }: one coloured banner with the core idea.
2. `Chips` { items: [{ label (<=24), tone nullable }] (<=8) }: small fact pills.
3. `Expandable` { title (<=60), summary (<=120), tone nullable, defaultOpen nullable } with children: a row that
   shows title + summary and opens to show its children. Use native `<details>/<summary>` (keyboard accessible).
4. `Verdict` { answer: "yes" | "no" | "depends", headline (<=80), reason (<=400) }: a big Yes/No/Depends chip with the
   headline; clicking it reveals the reason. Native `<details>`.
5. `Tabs` { tabs: [{ id, label (<=24) }] (2..6) } with children keyed per tab (follow how json-render expresses
   children/slots in this repo; if per-tab slots are not possible, make each child a `TabPanel { tabId }`).
   Arrow-key navigation, `role="tablist"`.
6. `Bento` { columns: 2 | 3 nullable } with `BentoCell { title (<=40), tone nullable, span: 1 | 2 nullable }` children:
   an uneven grid of coloured blocks; one column on narrow screens.
7. `Flow` { steps: [{ label (<=20), tone nullable }] (2..6) }: steps joined by arrows (e.g. Train -> Log -> Stage -> Prod); wraps on narrow screens.

`tone` is one of "blue" | "purple" | "green" | "amber" | "red" | "neutral", mapped to existing theme tokens (no hard-coded hex
unless the theme has no token; then define tokens once for light and dark). Text must meet WCAG AA contrast in both themes.
Each component gets a one-line `description` in the catalog that tells the model when to use it.

## Part 2: when the model uses them
- `src/lib/answerStyle.ts`: add a style `"visual"` (keep "standard" the default). Add it to the Settings select with the
  label "Visual" and helper text "Explanations use blocks you can open, not long text."
- In `buildSystemPrompt.ts`, the visual style text (keep it short):
  "For explanations, comparisons, how-tos and yes/no questions, answer with a ```spec block built from the knowledge
  components: start with a Takeaway, then 2-6 Expandable rows or a Bento/Tabs group, Chips for small facts, Flow for a
  sequence, Verdict for a yes/no question. Keep each text short; depth goes inside Expandable. One-line answers, code-only
  answers and casual chat stay plain text. Every fact must be true; never fill a block to make the layout look complete."
- `guide.ts`: when the style is visual, the guide must be available without the keyword check (so "what is mlflow" works).
  Keep the existing rule "Only generate a UI component when it clearly helps" for every other style. Keep the 12-value data rule.
- Fallback (important): if a spec fails to parse or validate, the message must still show readable text, never raw JSON
  or a blank bubble. Find how invalid specs are handled today and make sure that holds for the new components; add a test.

## Part 3: automatic title
After the FIRST assistant reply of a conversation finishes, if the title is still the default ("New Chat"), call the existing
`generateTitle(conversationId)` once (client side, where the chat pane learns the stream finished; `useChatPane.ts` is the
likely place). Never for temporary chats, side chats or sub-agent chats. Never more than once per conversation. Failures are
silent. The manual `/title` command keeps working. Dispatch the existing `vas:title-updated` event so the sidebar updates.

## Tests (must fail without the change)
- Catalog: each new component accepts a valid spec and rejects over-long text / too many items.
- Guide: visual style includes the knowledge rules; standard style does not; keyword check unchanged for standard.
- answerStyle: "visual" parses; unknown still falls back to "standard".
- Auto title: unit test for the "should auto-title" decision (first reply, default title, not temporary/side/sub).
- One e2e spec `e2e/visual-answers.spec.ts` (see `e2e/README.md`; the mock model is deterministic): a stored message with
  a spec using Takeaway + Expandable + Verdict renders; clicking the Verdict shows the reason; an invalid spec shows text.
- Add a docs entry in `src/lib/marketing/pages.ts` for the feature (AGENTS.md rule).

## Rules
- No new dependencies. No Prisma migrations. Never touch `prisma/*.db` or any `.env` file. Do not raise the eslint baseline.
- Do not edit files unrelated to this task. Do not rename `src/middleware.ts`.
- Verify before committing: `npx tsc --noEmit -p .`, `npx vitest run`, `npx eslint` on changed files. Do NOT run
  `npm run sanity` or Playwright (they rebuild the test DB); just write the e2e spec.
- If something in this brief does not match the code, follow the code and say so in the summary.

## Final output
Print: branch name and commit hashes; files changed (one line each); test results; anything skipped or uncertain.
