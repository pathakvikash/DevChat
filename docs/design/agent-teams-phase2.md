# Agent teams, phase 2 spec: agent desktops through the bridge

Status: approved for build, 7 Dec 2026. Option (b), bridge pulls jobs. Defaults in section 8 are the decisions.

## 1. Architecture: option (b), the bridge pulls jobs

The bridge opens outbound connections to Orrery and pulls desktop jobs. The server keeps running every turn in `src/lib/teams/runner.ts`. A desktop tool's `execute` writes a `DesktopJob` row and waits for the bridge to post the result.

- **Why not (a), relaying through the open tab.** Desktop runs would stop whenever the tab closes. It also adds a second hop (server to page to bridge) and still needs the same job table.
- **Why not (c), running turns inside the bridge.** Provider keys are encrypted on the server and must not reach the bridge. It would also mean a second runner, with its own budget, approvals and fencing.
- **Bonus of (b).** The poll route can also claim the user's `queued` runs with `claimQueuedRun` and `after(advanceTeamRun)`. Today an unwatched run on Vercel stalls until someone opens it; with this, it keeps going while the bridge is up.

**Pairing (one click).** In Settings > Local bridge, a **Link for agent desktops** button calls `POST /api/bridge/links` (session auth). That returns a 256-bit token, and the server stores only its sha256. The page then posts `{server: location.origin, token}` straight to the bridge at `POST /link`, using the existing pairing bearer. The bridge accepts it only if `server` is the request's Origin and is in `cfg.origins`, and saves it in `config.json` (file mode 0600). Revoking the link in Settings kills the token. Desktops also stay off until the user runs `npm run bridge -- --desktops on` in a terminal. This follows the rule that folders are only ever added in the terminal, never over HTTP.

**Job queue.** Add these models to both schemas, each with a migration:
```prisma
model BridgeLink { id String @id @default(cuid()) userId String tokenHash String @unique name String lastSeenAt DateTime? revokedAt DateTime? createdAt DateTime @default(now()) }
model DesktopJob { id String @id @default(cuid()) userId String runId String role String op String input String
  state String // queued|claimed|done|failed|expired
  linkId String? result String? createdAt DateTime @default(now()) expiresAt DateTime @@index([userId, state, createdAt]) }
```
- **Bridge side.** It calls `POST /api/bridge/poll {results[], desktops[{id, driving}]}` with the link bearer. The route writes results with a conditional update (claimed by this link and not expired), then claims up to 4 queued jobs. If there are none, it waits up to 20 s, checking the DB every 750 ms. The response carries the jobs and an `active` list of desktop ids; the bridge destroys any desktop not on that list.
- **When the bridge polls.** It long-polls only while the user has a running desktop run, and polls every 60 s otherwise.
- **Server side.** `desktopCall()` waits up to 45 s, then marks the job `expired` and returns "The desktop did not answer (bridge offline?)".
- **Bridge goes offline mid-run.** Two expired jobs in a row for one role set the run to `paused` with the error "Bridge offline: start it, then Resume". Resume already exists. If the bridge restarts, it removes containers labelled `orrery.desktop` and recreates a desktop on its next use. The tool result then says the page state was lost.
- **At Start.** Preflight refuses a team with a desktop role unless a link was seen in the last 60 s.

## 2. Desktop image and lifecycle (in the bridge)

**Image.** Add our own `desktop/Dockerfile`, which the bridge builds locally on first use (`docker build`). It is based on `debian:trixie-slim` pinned by digest, plus `chromium xvfb openbox x11vnc novnc websockify socat python3 fonts-liberation`, roughly 0.8 GB.
- Licences: Chromium BSD, x11vnc GPL-2, noVNC MPL-2.0, websockify LGPL-3. Because the image is built on the user's machine and never shipped by us, we carry no redistribution duty.
- Why not linuxserver/chromium: about 1 GB, its repo is GPL-3, it moved to Selkies/WebRTC (its KasmVNC branch was deprecated in July 2026), and its web UI includes a terminal with passwordless sudo.

**Lifecycle.**
- One desktop per agent per run, with id `sha256(runId:role)[:16]`.
- Created on the first desktop job. Stopped after 10 idle minutes (recreated on next use). Destroyed when it leaves the `active` list or the bridge exits.
- `maxDesktops` defaults to 2 in the bridge config.

**`docker run` limits.** `--rm --cpus 1 --memory 2g --pids-limit 512 --shm-size 1g --read-only --tmpfs /tmp:size=256m --tmpfs /home/agent:size=1g --cap-drop ALL --security-opt no-new-privileges --user 1000 -p 127.0.0.1::6080 -p 127.0.0.1::9223`. Downloads go to `/home/agent/Downloads` (on the tmpfs) and are lost when the desktop is destroyed.

**Network policy.** Chromium runs with `--proxy-server=127.0.0.1:3128`. That proxy is a small in-container `egress.py`. It resolves each host itself and refuses loopback, RFC1918, link-local/169.254, 100.64/10, fc00::/7, `host.docker.internal`, and any port other than 80 or 443. Managed policy adds `WebRtcIPHandlingPolicy=disable_non_proxied_udp`, a URL blocklist for `file://`, `chrome://` and `javascript:`, and turns off password saving.

**Driving the browser.** The bridge uses `playwright-core` `connectOverCDP("http://127.0.0.1:<port>")`. `playwright-core` is already installed through `@playwright/test`; add it explicitly to `dependencies`.
- CDP listens on 127.0.0.1:9222 inside the container; `socat` forwards it to `:9223`.
- `--user-data-dir` is fresh for each desktop, and there is no `--remote-allow-origins`, so web pages cannot drive CDP.

## 3. Tools for a desktop worker (`src/lib/teams/desktopTools.ts`)

| Tool | Approval |
|---|---|
| `desktop_snapshot` (visible interactive elements with refs, role, name, flags; via our own injected script in `src/lib/bridge/desktopSnapshot.ts`) | never |
| `desktop_read_text`, `desktop_screenshot` (JPEG 1280x800; only for vision models), `desktop_scroll`, `desktop_wait` (max 10 s), `desktop_list_downloads` | never |
| `desktop_navigate({url})` | free inside the role's `sites` origins; any other origin asks |
| `desktop_click({ref})`, `desktop_type({ref, text, submit?})` | asks when the ref is flagged risky, or when `submit` is true |
| `desktop_press({key})` | Tab, Escape, arrow keys and PageUp/PageDown only; Enter only through `submit` |
| `desktop_click_xy({x,y})` (fallback for canvas sites) | always asks |
| `desktop_ask_user({reason})` ("please log in / take over") | always: the card's Approve means "done, handed back" |

- **What makes a ref risky.** The bridge sets the flag when the element is `type=submit`, sits inside a form, has a name matching buy|pay|order|checkout|send|post|publish|delete|sign in|log in|subscribe, or is in a form with a password field. The server's `needsApproval(input)` reads the flags from the latest snapshot result for that agent.
- **Password and card fields.** Typing into `input[type=password]` or fields with autocomplete `current-password`, `one-time-code` or `cc-*` is refused at the bridge, with the message "Use desktop_ask_user; the vault comes in phase 3".
- **Untrusted text.** All desktop results go into `isExternalTextTool`. The desktop tools are deliberately exempt from the taint gate, because the flags above replace it. Otherwise every click would ask, since workers are always tainted.

## 4. Live view and take-over (`src/app/teams/runs/[id]/DesktopPane.tsx`)

- **Opening the view.** A **Desktop** tab sits beside the transcript. The page calls `bridgeFetch POST /desktops/:id/view`, which returns a 128-bit ticket valid for 60 s.
- **The iframe.** It loads `http://127.0.0.1:47321/desktops/:id/v/<ticket>/vnc.html#password=<per-desktop>&view_only=1&autoconnect=1`. The VNC password is in the fragment, so it never goes to a server. The iframe gets `allow="local-network-access"`, with an "Open in new tab" link as a fallback.
- **How the bridge serves it.** It proxies the HTTP requests and the WebSocket upgrade to the container's websockify using raw `node:net` socket pipes, so no new dependency. It checks Origin against `cfg.origins`, consumes the ticket on the WebSocket upgrade, and sends `frame-ancestors <origins>`.
- **CSP.** Add `http://127.0.0.1:47321` to `frame-src` in `next.config.ts`.
- **Take over.** The page calls `POST /desktops/:id/takeover` on the bridge and reloads the iframe with `view_only=0`. The bridge then answers that desktop's jobs with "The user is driving; end your turn". It reports `driving` in its next poll (cutting the long-poll short), and the runner's `pickReady` skips that agent.
- **Hand back.** Clicking **Hand back**, or 60 s without the page's take-over ping, clears `driving`. The server then queues "The desktop was handed back; take a fresh snapshot" and approves any open `desktop_ask_user` call.

## 5. Config, users without Docker, ownership

- **Role config.** `RoleConfig` in `src/lib/teams/config.ts` gains `desktop: boolean` and `sites: string[]` (up to 10 origins). `TeamEditor.tsx` gets a **Needs a desktop** checkbox and the sites field.
- **Without Docker or the bridge.** The bridge's `/health` adds `desktops: "ready" | "off" | "no-docker"`. When the checkbox is ticked, the editor probes the bridge and shows one line to fix, such as `npm run bridge -- --desktops on`, "Install Docker", or "Link in Settings". Start shows the same message as a 400. Teams without desktop roles are unchanged.
- **Ownership.** Any signed-in user with their own linked bridge can use desktops. Desktops run on the user's own machine, never on the server, so `canUseHostTools` does not apply. This departs from the parent doc's owner-only default.

## 6. Tests

**Unit tests** in `src/lib/__tests__/`:
- `desktopRisk`: submit buttons, a "Buy now" div, refusal of password fields.
- `desktopJobs`: a job is claimed once, expiry, a stale result is ignored, another user's link cannot claim, a revoked token gets 401.
- `bridgeDesktops`: the `docker run` arguments, the ticket is single-use, a bad Origin is refused on upgrade, the frame header. Uses a fake `docker` seam in `BridgeDeps`.
- `egressProxy`: `isPublicAddress`.
- `teamRunner`: two expired jobs pause the run, a driving agent is skipped, hand back queues the message.

**Mock model.** Add a desktop worker script to `src/lib/mockModels.ts`: snapshot, a risky click, finish.

**e2e** (`e2e/team-desktops.spec.ts`). The test process plays the bridge: it creates a link through the API, polls `/api/bridge/poll` with canned results, and stubs `127.0.0.1:47321` with `page.route` (health, view, takeover, and a stub `vnc.html`). It covers: a run that ends, the approval card for a risky click, take-over and hand-back, and the offline-to-paused path.

## 7. Build order (PRs)

1. **Bridge desktops, local only.** `desktop/Dockerfile`, `desktop/egress.py`, `desktop/policies.json`, `src/lib/bridge/desktops.ts` (docker CLI through `execFile`, lifecycle, view proxy), `src/lib/bridge/desktopSnapshot.ts`, the `--desktops` and `/health` changes in `scripts/bridge.ts`, and unit tests.
2. **Link and job queue.** Both Prisma schemas and migrations, `src/app/api/bridge/{links,poll}/route.ts`, `src/lib/teams/desktopJobs.ts`, the poller loop and `/link` in `scripts/bridge.ts`, the Settings > Local bridge button, and tests.
3. **Runner.** `config.ts`, `desktopTools.ts`, the preflight, `pickReady` and pause changes in `runner.ts`, the untrusted-gate exemption, the mock model, and tests.
4. **UI.** `TeamEditor.tsx`, `DesktopPane.tsx`, the run page, `next.config.ts`, and the e2e spec.
5. **Docs.** `docs/design/agent-teams-phase2.md`, the `agent-teams` marketing page, the bridge header comment, then `npm run sanity`.

## 8. Risks and open questions (default for each)

- **A Chromium exploit gets past the in-container proxy and reaches the LAN.** Default: accept for phase 2 (non-root, `cap-drop ALL`, read-only root filesystem). The upgrade is an `--internal` network with an egress sidecar.
- **The view needs Chrome's local network access permission; Safari blocks it.** Default: ask for the permission, offer "Open in new tab", and treat Safari as unsupported, the same as the bridge today.
- **First build takes 3 to 5 minutes and about 0.8 GB.** Default: build when the user turns on `--desktops on`, with progress shown in the terminal. No published image.
- **Vercel cost of long-polls.** Default: long-poll only while a desktop run is active.
- **Risk flags miss some risky clicks.** Default: ask when unsure, and every click by coordinates asks.
- **A compromised server can drive desktops.** Default: the damage stays inside the sandboxed container, job ops are a closed list checked with zod, and desktops are off unless the user turns them on in the terminal.
- **Getting downloads out of the container.** Default: not in phase 2.
- **Turn length.** Default: desktop turns keep 120 s and 15 steps.
- **Two details to check while building:** that noVNC reads its settings from the URL fragment, and that headful Chromium needs `socat` for CDP.

Sources: [linuxserver/chromium docs](https://docs.linuxserver.io/images/docker-chromium), [linuxserver/chromium on Docker Hub](https://hub.docker.com/r/linuxserver/chromium), [docker-baseimage-kasmvnc](https://github.com/linuxserver/docker-baseimage-kasmvnc), [noVNC licence](https://opendev.org/openstack/deb-novnc/src/commit/fcfd5fa98677e4857381287c98c9f3bdcf2bea7e/docs/LICENSE.MPL-2.0), [websockify licence](https://packages.guix.gnu.org/packages/websockify/0.11.0/), [headful Chromium in Docker with socat](https://dev.to/adaschevici/rusty-puppets-websockets-and-voyeurism-part-ii-driving-chromium-in-docker-with-a-window-30li), [Playwright connectOverCDP issue](https://github.com/microsoft/playwright/issues/40027).

### Critical files for implementation
- /Users/vikash/personal/vp-github/DevChat/scripts/bridge.ts
- /Users/vikash/personal/vp-github/DevChat/src/lib/teams/runner.ts
- /Users/vikash/personal/vp-github/DevChat/src/lib/teams/config.ts
- /Users/vikash/personal/vp-github/DevChat/prisma/schema.prisma (and /Users/vikash/personal/vp-github/DevChat/prisma/postgres/schema.prisma)
- /Users/vikash/personal/vp-github/DevChat/src/app/teams/runs/[id]/page.tsx
