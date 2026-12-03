# UX polish: one Settings, simple model picker, brand icons, colourful cards, better extension

Status: spec, 3 Dec 2026. Owner decisions are in "Decisions". Build after the weekly limit resets (Sonnet codes, Opus reviews); Haiku does only the read-only audits in Phase 0 before then.

## Problems (from the owner's review)

1. **Two Settings.** Clicking the name opens `ProfileDialog` (`src/app/components/ProfileDialog.tsx`), a dialog with its own copy of settings sections. `/settings` is a separate page with a left nav. The dialog's "Open in main page" jumps away without context, and its sections don't match the page's.
2. **The model picker is too complex** (`src/app/components/conversation/ModelSelector.tsx`). Provider chips (OpenRouter, NVIDIA NIM, Claude Code) plus every model on its own large row, with a yellow "Start the bridge: npm run bridge" warning on each, a "via local bridge" badge, a wrench icon and context size. People will skip it and use Codex, Gemini or Claude directly.
3. **Icons are generic grey lucide glyphs.** Companies and tools (OpenAI, Anthropic, Google, GitHub, npm, Python and so on) should show their real colour logos, both in the app and in visual answers.
4. **Workflows and Tables** show settings-like screens instead of the feature itself. Their entry points should lead to the real feature, with colourful cards to pick from.
5. **The extension** works, but its UI/UX (panel header, setup screen, Settings → Extension page) can be friendlier.

## Decisions

- **One Settings.** The name menu becomes a small menu (profile, theme, Settings, Browser extension, Sign out). It links straight to `/settings/...` pages and holds no settings of its own. `ProfileDialog`'s sections are deleted, not kept in sync. Every control already lives on a settings page (`settingsParity.test.ts` proves that); extend that test so nothing is lost.
- **Simple model picker.** Group by source with a brand icon: "Claude", "OpenAI / Codex", "Gemini", "OpenRouter", "NVIDIA", "Local". Each model is one compact line: logo, name and a small tag only when it matters (Free, Local). Unavailable sources collapse to one line ("Claude Code: start the bridge to use it" + Copy command), not a warning per model. Context size, the wrench and per-model badges move into a hover or details popover. A search box sits on top; recent and favourite models are pinned first.
- **Brand icons.** One `BrandIcon` component backed by real SVGs. Use `simple-icons` (CC0, tree-shakable) if adding one dependency is acceptable; otherwise vendor the needed SVG paths into `src/lib/brandIcons.ts`. Brand colours come from the icon data, with a contrast-safe variant for dark mode. Used in:
  - the model picker, provider cards (Settings → AI), Connectors and apps;
  - visual answers: the `Chips`, `Bento` and `Title` components accept `brand: "python"` (and so on) and render the logo. The catalog and `VISUAL_GUIDE` list the allowed brand names, and an unknown name falls back to the current icon.
- **Colourful cards.** A shared `FeatureCard` with a per-feature accent gradient (soft tint in light mode, glow in dark), used for Workflows templates, Tables starters and the Settings home. Accents are tokens on `:root`, so both themes work.
- **Workflows and Tables** open on a gallery of starter cards ("Summarise a repo", "Track expenses" and so on) plus the user's own items. Settings keeps only true settings (Google Sheets connection, defaults) under Connectors.
- **Extension UX.**
  - Panel header: logo, current page favicon and title, and a single overflow menu (server, open in tab, theme).
  - Setup screen: 3 steps with status ticks (Install, Sign in, Connected).
  - Settings → Extension: a large Download button, an animated 3-step install guide, the installed version (from the version check) and a "You're up to date / Update available" state.

## Phases (one PR each, Sonnet implements, Opus reviews, full sanity once before each merge)

0. **Audit (Haiku, read-only, now).**
   - (a) List every control in `ProfileDialog` and where it lives under `/settings`.
   - (b) List every icon use that names a company or tool, with the brand to use.
   - (c) List what the Workflows and Tables pages show today and which parts are settings.

   Output: `docs/design/ux-polish-audit.md`.
1. **One Settings.** Slim name menu, delete the duplicate sections, extend the parity test, e2e for the menu links.
2. **Brand icons.** `BrandIcon` plus the icon set; apply it to the model picker, providers, connectors and apps.
3. **Model picker redesign.** Grouped, compact, one bridge notice, search, pinned recents. Mobile and desktop visual baselines.
4. **Visual answers with brand logos.** Catalog, guide and renderer changes, plus an e2e check that a spec with `brand` renders the logo.
5. **FeatureCard, and Workflows/Tables galleries.**
6. **Extension UI/UX.** Panel, setup and the Extension page; repack the zip and bump the version.

Each phase: `npx tsc --noEmit -p .`, vitest, eslint on changed files, focused e2e while iterating, full `node scripts/sanity.mjs --brief` before merge, docs entry in `src/lib/marketing/pages.ts` where user-facing, and the tracker updated.

## Open questions (defaults apply if unanswered)

- Add `simple-icons` as a dependency? Default: yes. It is CC0 and tree-shaken, so only the icons we import ship.
- Keep the provider chips at all? Default: no. Groups replace them.
