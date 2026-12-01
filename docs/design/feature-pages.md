# Feature pages (public docs that rank)

Every user-facing feature has a public, indexable page. All of them come from one typed list, `MARKETING_PAGES` in
`src/lib/marketing/pages.ts`. One entry feeds the route (`src/app/[section]/[slug]`), metadata, share images,
JSON-LD, the sitemap, the middleware allowlist (`PUBLIC_PATHS` in `src/lib/site.ts`), the landing cards, the
footer and the `/features` hub (`src/app/features/page.tsx`).

## Add a page

1. Read the feature's code first. Write nothing the product does not do (the file's header rule).
2. Add one `MarketingPage` entry **where it belongs in the ranking** (see below). Title under 60 characters,
   description 140-160, one h1, an intro, 3-4 sections, 3-4 FAQ items, 2-3 `related` paths, and `appPaths`
   (the signed-in route(s) it documents, e.g. `["/kb"]`).
3. `npm run marketing:shots`, then open the new `public/marketing/<slug>.webp` and check it. Add a test to
   `scripts/marketing-shots.spec.ts` named after the slug (data is seeded; stub what needs a live model).
4. `npx vitest run src/lib/__tests__/marketingPages.test.ts` and `e2e/seo.spec.ts` (it loops over every page).

## Rank

The array order IS the rank, most valuable first. It sets the landing cards (the top 6, `LANDING_CARDS` in
`Landing.tsx`), the order on `/features`, the footer, and the sitemap `priority` (hub 0.9, then 0.9 falling to 0.5
by position; `/` is 1.0). Re-order the array to re-rank; nothing else changes.

## The keep-it-growing guard

`marketingPages.test.ts` lists every top-level folder in `src/app` that holds a page or route handler. Each must be
named by some page's `appPaths` or appear in the `UNDOCUMENTED` map in that test with a reason. A new top-level
feature route without a docs page fails the unit tests.

## Screenshots

`npm run marketing:shots` starts its own sanity server (never an already running one) and writes
`public/marketing/*.webp` (each under 150 KB). It deletes chats, workflows, tables, apps, memory, knowledge bases and
MCP servers in its throwaway DB only. Beside other worktrees use its own port, dist dir and DB, for example
`SANITY_PORT=3242 SANITY_DIST_DIR_OVERRIDE=.next-sanity-fp SANITY_DB=sanity-s9.db SANITY_AUTH_FILE=e2e/.auth/user-fp.json`
(`SANITY_DB` must match `sanity-s<N>.db`; create it once with `DATABASE_URL=file:$PWD/prisma/sanity-s9.db npx prisma migrate deploy`).
The browser panel shot loads the real `extension/` in Chromium and captures `panel.html` at 400x800 (Playwright
cannot open Chrome's own side panel).

## Lead attribution (first-party)

Sign-in buttons on public pages (`SignInLink`) write `sessionStorage["orrery:signup-from"]` = the page path just
before going to `/login`. Saving it is left to another branch. The plan: after sign-in, the first signed-in page
load reads and removes the key and POSTs it once to the settings route as `signupFrom` (only if the user has none
saved), and the settings route stores it on the user's settings row. The last page whose button was clicked wins.
No analytics script is added and the CSP is unchanged.
