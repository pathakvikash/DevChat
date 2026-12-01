# Sanity suite

One command to find out whether a change broke anything, in behaviour or in looks.

```bash
npm run sanity            # typecheck, eslint (changed files), vitest, next build, Playwright
npm run sanity -- --quick # same, without the build
npm run sanity -- --e2e   # skip typecheck/eslint/vitest/build: reset the DBs and run only Playwright
npm run sanity -- --e2e e2e/notes.spec.ts   # one spec; any other args go to Playwright (-g "Stop" etc.)
npm run sanity -- --changed   # only specs whose own file (or a helper they import) differs from main
npm run sanity -- --live  # also runs the @live specs against local Ollama (skipped if it is down)
npm run sanity -- --update   # accept the current screenshots as the new visual baselines
npm run sanity -- --update-lint-baseline   # rewrite scripts/eslint-baseline.json (lint errors per file in src/ and e2e/), then run only the lint step
npm run sanity -- --brief # all output to .next-sanity.log (<SANITY_DIST_DIR_OVERRIDE>.log if set); one line per step plus the failed tests
npm run sanity -- --shards=3   # Playwright in 3 parallel shards (or SANITY_SHARDS=3)
npm run sanity:ui         # open the last Playwright report (traces, screenshots, diffs)
```

`--changed` is `playwright --only-changed=main`, which follows imports: a spec reruns when its own file or anything it imports changed, including files under `src/` (for example `builtInPersonas.ts`). Most specs import nothing from `src/`, so an app-only change reruns nothing for them; use it for spec work, not as a regression check.

After every run the script appends one JSON line (per-step seconds, Playwright passed/failed/flaky/skipped) to `.sanity-history.jsonl` (git-ignored) and prints the total beside the previous passing run with the same flags (a history problem is reported, never fatal). Run the full suite once before the final merge, not after every fix round.

It stops at the first failing step and prints a step / result / time table.

The eslint step lints the files changed vs `main` and fails only when a file has more errors than its entry in `scripts/eslint-baseline.json` (a file not listed counts as 0). Fixing old errors does not lower the baseline by itself; run `--update-lint-baseline` to tighten it.

## What it runs against

- A dev server on **port 3210** (not 3000/3001), started by `playwright.config.ts`. If something already listens there, `npm run sanity` refuses to start, because a stale server would test old code.
- A throwaway SQLite file, `prisma/sanity.db`, rebuilt from the migrations on every run. Your dev database is never used.
- **Shards.** The full suite runs as N parallel Playwright processes (default `min(2, cores/2)`, at most 3; `--shards=N` or `SANITY_SHARDS`). Explicit spec files, `-g`, `--shard` or `--changed` run one shard unless `--shards=N` is given. With one shard the names are the plain ones above; with N, shard `i` gets port `3210+i`, dist dir `.next-sanity-s<i>`, DB `prisma/sanity-s<i>.db`, auth file `e2e/.auth/user-s<i>.json` and output `test-results-s<i>`, and the blobs are merged into one report and one failed/flaky summary. Specs share one test user per shard, so each spec must clean up what it creates.
- **Isolation variables** (for a run beside another one, e.g. in a second worktree). Under `npm run sanity` only `SANITY_PORT` and `SANITY_DIST_DIR_OVERRIDE` (`.next-sanity…`, it gets deleted) are honoured; the script overwrites `SANITY_DB` and `SANITY_AUTH_FILE` per shard. All four apply to direct `npx playwright test` runs: `SANITY_DB` must be `sanity.db` or `sanity-s<N>.db` inside `prisma/`, `SANITY_AUTH_FILE` `e2e/.auth/user….json`. Other values are refused, so dev.db is out of reach.
- A fixed test user and mock models. Both exist **only** when `NODE_ENV` is not `production`, `SANITY_TEST_AUTH=1`, and `DATABASE_URL` is `file:…/sanity.db` or `file:…/sanity-s<N>.db` (see `src/lib/sanityMode.ts`).
  - Login: the "Sign in as test user" button on `/login`.
  - Models: `mock/echo` (replies with your prompt), `mock/slow` (about 7 s of chunks, for Stop), `mock/tool` (calls the calculator, then answers), `mock/notools` (no tool support), `mock/files` (reads `src/notes.ts` with `readFile` when a working folder gives it the tool, else says none was offered), `mock/send` (runs `return 6 * 7` with `executeCode` when offered, then repeats the result or the denial), `mock/artifact` (creates an HTML artifact whose script probes its sandbox and writes `parent: blocked` / `fetch: blocked` into its body), `mock/svg` (creates an SVG artifact whose script and onerror handlers try to set `window.__svgRan` and the page title), `mock/summary` (used by `/compress`), `mock/workflow` (a workflow agent card: a JSON block from its output fields, or "Mock digest (deterministic): N items"). Workflow web search reads `e2e/fixtures/workflows/search.json` instead of the network.

### Running one spec in an isolated env

Without the script (own server, DB and auth; migrate the DB first, since only the script rebuilds it):

```bash
DATABASE_URL=file:$PWD/prisma/sanity-s9.db npx prisma migrate deploy
SANITY_PORT=3243 SANITY_DIST_DIR_OVERRIDE=.next-sanity-x SANITY_DB=sanity-s9.db SANITY_AUTH_FILE=e2e/.auth/user-x.json \
  npx playwright test e2e/notes.spec.ts --project=desktop --retries=0
```

The first run compiles every route and can time out in the auth setup once; run it again.

## Adding a spec

Every new feature adds its own `e2e/<feature>.spec.ts` before it is done.

1. Create the file, one per feature area. Use the helpers in `helpers.ts`: `createChat` (API, fast), `openChat`, `send`, `storedMessages`.
2. Build state through the API, drive the feature through the UI, then check both what the user sees and what the server stored.
3. Need a new scripted reply? Add it to `src/lib/mockModels.ts` (keep replies over 30 characters; the chat route retries shorter ones).
4. Run just your spec: `npm run sanity -- --e2e e2e/<feature>.spec.ts`.
5. For a new screen, add it to `visual.spec.ts` (both themes run at 1280px and 400px) and generate its baselines (below).

Coverage guard: `src/lib/__tests__/e2eCoverage.test.ts` (part of vitest) lists every page route under `src/app` (route-group segments `(g)` dropped, path cut at the first dynamic segment, so `/settings/mcp` and `/c/new` count on their own and `/tables/[id]` counts as `/tables`) and fails unless an active spec navigates to it: `goto`, `waitForURL` or `toHaveURL` with a quoted path starting at the route, or a helper call listed in `HELPERS` (`openChat` for `/c`). Only spec files are scanned (not `e2e/helpers.ts`, whose paths would satisfy every route it mentions); spec files with no default-run test (only `test.skip`/`test.fixme`, or every title tagged `@live`) are ignored. Fix a failure with a spec that visits the route; add it to `EXEMPT`, with a one-line reason, only when it is truly covered another way.

Gotchas:

- In dev, React Strict Mode loads a page's data twice and the second load overwrites the first. After `goto`, wait for `networkidle` before typing or selecting (`openChat` does). Otherwise you lose messages in the test, not in real use.
- A message you just sent is saved under its client-made id, so edit and delete of it persist at once. Mark a known bug with `test.fail(…known bug)`; when it is fixed, `test.fail` starts complaining and should become `test`.

## Visual baselines

Screenshots live in `e2e/__screenshots__/` and are committed. They are per platform (`-darwin` here), so regenerate on the machine that runs them.

- A visual failure means the page looks different. Open `npm run sanity:ui` to see expected, actual and diff.
- If the change is intended: `npm run sanity -- --update`, look at the new images, commit them with the feature.
- Timestamps and the context-usage ring are masked.

## The rule

**A feature isn't done until its sanity spec passes.** Run `npm run sanity` (the full one, with the build) once before the final merge; while iterating, run just your spec. A new user-facing feature also needs its docs page entry in `src/lib/marketing/pages.ts` and a feature-tracker line (see `AGENTS.md`).
