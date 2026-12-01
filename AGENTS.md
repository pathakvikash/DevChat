<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

## Shipping a feature

Every new user-facing feature ships with all three:

1. An e2e spec that exercises it (`e2e/<feature>.spec.ts`; see `e2e/README.md`). The coverage guard (`src/lib/__tests__/e2eCoverage.test.ts`) fails when a page route (static prefix up to the first dynamic segment) is not navigated to by an active spec.
2. A public docs page entry in `src/lib/marketing/pages.ts`.
3. Note it in the feature tracker, if the project keeps one.

Run the full sanity suite (`npm run sanity`) once before the final merge, not after every fix round: use `--e2e <spec>` or `-g` while iterating.
