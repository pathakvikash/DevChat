---
name: sanity
description: Run DevChat's sanity regression suite (typecheck, eslint on changed files, vitest, next build, Playwright functional and visual checks) and diagnose failures. Use once before the final merge of a change or new feature, when asked "did I break anything", or when the user says /sanity.
---

# /sanity

Runs `npm run sanity` and explains what broke. Suite docs: `e2e/README.md`.

The full suite runs once before the final merge, not after every fix round. While iterating, run one spec (below).

## 1. Run it

- Default: `npm run sanity` (typecheck, eslint on changed files, vitest, `next build`, Playwright).
- `--quick`: same, without `next build`.
- `--e2e`: skip typecheck, eslint, vitest and build; reset the test DB and run only Playwright. Extra args go to Playwright: `npm run sanity -- --e2e e2e/<name>.spec.ts` or `-g "Stop"`.
- `--changed`: only the specs Playwright sees as changed against `main` (`--only-changed=main`, which follows imports): a spec reruns when its own file or anything it imports changed, `src/` files included. Most specs import nothing from `src/`, so an app-only change reruns nothing for them. Use it for spec work, not as a regression check.
- `--live`: also run the `@live` specs against local Ollama (skipped if it is down).
- `--update`: accept the current screenshots as the new visual baselines (`--update-snapshots=changed`). Review the new images before committing.
- `--update-lint-baseline`: rewrite `scripts/eslint-baseline.json` (lint errors per file in `src/` and `e2e/`), then run only the lint step. Do not use it to hide new errors.
- `--brief`: every step's output goes to `${SANITY_DIST_DIR_OVERRIDE || ".next-sanity"}.log`; the terminal gets one line per step plus the failed tests. Use it when you only need the verdict.
- `--shards=N` or `SANITY_SHARDS=N`: Playwright runs as N parallel shards, at most 3 (more are clamped). Default is min(2, half the cores) for a whole-suite run; explicit spec files, `-g`, `--shard` or `--changed` run one shard unless `--shards=N` is given. Every shard has its own port, Next dist dir, SQLite DB, auth file and output folder.
- It stops at the first failing step. If it says a port is in use, stop whatever listens there and re-run; do not work around it.
- Never point it at the dev database; the suite only uses `prisma/sanity*.db`.

Isolated run of one spec beside another run (own server, DB and auth; names must match these shapes):

```bash
SANITY_PORT=3243 SANITY_DIST_DIR_OVERRIDE=.next-sanity-x SANITY_DB=sanity-s9.db SANITY_AUTH_FILE=e2e/.auth/user-x.json \
  npx playwright test e2e/<name>.spec.ts --project=desktop --retries=0
```

(Direct `playwright` runs honour all four variables; under `npm run sanity` only `SANITY_PORT` and `SANITY_DIST_DIR_OVERRIDE` are, the DB and auth file are set per shard. `SANITY_DB` must be `sanity.db` or `sanity-s<N>.db`; create it first with `DATABASE_URL=file:$PWD/prisma/sanity-s9.db npx prisma migrate deploy`.)

After each run the script appends one JSON line (per-step timings, Playwright passed/failed/flaky/skipped) to `.sanity-history.jsonl` (git-ignored) and prints the total next to the previous passing run with the same flags (a history problem is reported, never fatal).

Report the summary table (step, result, time) to the user.

## 2. If a step failed

- typecheck, eslint, vitest, build: read the printed errors. Eslint only covers files changed vs `main`, with `--quiet`, and fails only a file with more errors than its entry in `scripts/eslint-baseline.json`.
- vitest includes `src/lib/__tests__/e2eCoverage.test.ts`: it fails when a page route under `src/app` (route groups dropped, path cut at the first dynamic segment) is not navigated to (`goto`/`waitForURL`/`toHaveURL`, or a mapped helper such as `openChat`) by an active spec in `e2e/` (`helpers.ts` is scanned; skip/fixme-only and `@live`-only spec files are ignored). The fix is a spec that visits the route, or an `EXEMPT` entry with a one-line reason.
- Playwright: for each failing test, in this order:
  1. Read the failure text from the run output. `npm run sanity:ui` opens the HTML report; the same data is in `playwright-report/` and `test-results*/<test>/` (`error-context.md`, `trace.zip`, `*-actual.png`, `*-diff.png`). Look at the screenshots; for a trace, `npx playwright show-trace <trace.zip>`.
  2. Read `git diff main...HEAD` (and `git diff` for uncommitted work) and find the change that touches what the test exercises.
  3. Name the likely cause for each failure in one or two lines: the test, expected vs seen, the file and change that explains it. Separate a real regression from a spec that needs updating because the feature changed on purpose.
- A shard that dies with no failed test (setup or server problem) is printed with its last lines under "exited with an error".
- Visual diff: if the new look is intended, tell the user to run `npm run sanity -- --update`, review the images and commit them. If not, name the CSS or markup change.
- `test.fail(... known bug)` specs: if one now fails with "expected to fail but passed", the bug was fixed; remove that `test.fail` line.
- Flaky: a test that passes on retry is listed as flaky. Do not hide it; say which one and why it might race (see Gotchas in `e2e/README.md`).

## 3. UI changes: offer a browser pass

When the diff touches UI (`src/app/**/*.tsx`, `globals.css`), offer a short browser pass of the touched areas against `docs/design/ux-guidelines.md` section 5 (light and dark, 1280px and about 400px, no horizontal scroll, existing `glass*` classes and tokens, readable text colours, `aria-label` and `title` on icon-only buttons, focus ring, empty/loading/error states). The suite's screenshots cover only a few screens, so name which checklist items the pass would add. Ask first; start the app with `npm run dev`, or use the suite's server (`SANITY_TEST_AUTH=1`, DB `prisma/sanity*.db`, see `playwright.config.ts`) if mock models are handy.

## 4. Remind the author

Every new user-facing feature ships with (a) an e2e spec, (b) a public docs page entry in `src/lib/marketing/pages.ts`, (c) a line in the feature tracker. If the diff adds a feature and `git diff main...HEAD --stat` shows no new spec under `e2e/`, say so.
