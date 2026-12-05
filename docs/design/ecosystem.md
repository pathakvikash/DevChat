# Orrery ecosystem: app launcher and pinned apps

Status: plan, 5 Dec 2026.

## Goal

Orrery is the hub for all of Vikash's products. A launcher button (a 3×3 grid, like Google's apps menu) in the sidebar header opens every app as a tile. Pinned apps stay in the sidebar's Apps section, as today. Apps that expose tools can also be used from chat.

## The apps

| App | What it is | UI | Live today | Tools for chat | Plan |
|---|---|---|---|---|---|
| Print Pro 3D | 3D models and print orders | yes | printpro3d.vercel.app | yes (MCP) | already in |
| StatMesh | public statistics, SQL | yes | statmesh-ten.vercel.app | yes (MCP) | already in |
| Paperline (Trade MVP) | crypto paper trading, liquidations | yes | trade-mvp.vercel.app | yes (MCP) | already in |
| Prompt Manager | prompt library, has an Orrery endpoint already | yes (Flask) | local only | yes (MCP) | deploy (Render), then register |
| AZone | storefront (Next.js + Express/Mongo) | yes | not deployed | REST API | deploy (Vercel + Render + Mongo Atlas), add manifest + 2–3 tools (search products, product details) |
| LLM-OS | browser desktop with an agent runtime | yes | not deployed | `/api/llm` only | deploy (Vercel), link-only first |
| Exam OS | exam prep app (Next.js) | yes | Docker/Caddy, no URL found | unknown | link-only once its URL is known |
| KG Tutor | knowledge-graph tutor | API on Render | Render service defined | API | decide after a look; tools later |
| Résumé | static site | yes | pathakvikash.github.io/resume | none | link-only tile |
| gauth | Google sign-in + vault second factor | yes | not deployed | auth routes | not a tile; candidate for one shared sign-in later |

"Link-only" = a tile that opens the app (with sign-in handoff if it supports it), no tools in chat.

## What to build in Orrery

1. **Two kinds of app**
   - Full apps: the current manifest, with MCP tools and the JWKS sign-in.
   - Link apps: a new, smaller manifest with only `name`, `icon`, `url` and optional `sso`. An owner can also add one by URL with no manifest at all; Orrery then uses the page's title and favicon.
2. **Launcher.** A grid button in the sidebar header opens a popover with:
   - first row: Orrery's own spaces (Chat, Workflows, Tables, Knowledge, Memory, Artifacts);
   - then every app as a tile: icon, name, and a status dot (online / offline / needs setup);
   - a pin toggle on each tile, search, and keyboard navigation;
   - "Add app" (owner only) at the end.
3. **Pinned apps.** The sidebar's Apps section shows only pinned apps, with drag to reorder. Pins are stored per user. Pinned by default: the three current apps.
4. **App health.** Each app's manifest URL is checked in the background, so its tile shows offline instead of failing when opened.
5. **One sign-in.** Every app verifies Orrery's JWKS sign-in link. Opening an app from Orrery never asks you to sign in again, and the kit (`orrery-app-kit`) makes this a few lines in a new app.

## Order

1. Launcher with link apps and per-user pins. This is Orrery-only work, and the résumé tile shows it working end to end.
2. Deploy Prompt Manager and register it as a full app (it already speaks the protocol).
3. Deploy AZone and LLM-OS. AZone gets a manifest and tools; LLM-OS starts as a link app.
4. Exam OS and KG Tutor as link apps once their URLs are confirmed.
5. Shared-sign-in clean-up across apps, with gauth as an option.

## Needs the owner

- Deploy accounts and keys: Mongo Atlas for AZone, and Render/Vercel projects for the new deploys.
- Which apps are public and which are just for you.
