# Orrery in the browser (side panel on any tab)

Orrery itself runs next to any open tab. The Chrome extension in `extension/` is only a connector: it opens
Orrery in Chrome's side panel and gives the chat a few browser abilities (read the tab, list tabs, screenshot,
right-click actions on selected text). It has no models, chat, history or settings of its own: all of that
stays in Orrery, so everything Orrery can do (Ask/Agent modes, MCP, apps, memory, KB, workflows) works in the
panel. Idea source: the Page Assist extension; we take its "chat with this page", selection actions,
screenshot and agent tools, not its standalone settings.

## Pieces

| Piece | Where | Job |
|---|---|---|
| Connector | `extension/` (plain MV3 JS, no build, no deps) | side panel that frames Orrery; context menus; does browser work on request |
| Framing allowlist | `next.config.ts` + `src/lib/browserExtension.ts` | `frame-ancestors 'self' chrome-extension://<id>` for allowed ids only |
| Bridge (client) | `src/lib/browserBridge.ts` | postMessage RPC between the Orrery page and the panel |
| Browser tools | `src/lib/registry/tools.ts`, `src/lib/chat/buildTools.ts`, chat client | `browserReadPage`, `browserListTabs`, answered in the browser like `executeCode` |
| Selection actions | Settings > Browser, `AppSetting` key `browserActions` | prompt templates shown in the page's right-click menu |

## Fixed extension id

`manifest.json` carries a public `key`, so the unpacked extension always has id
`mechfdnnlkabgaedohchmkhmolikbibe`. Orrery allows that id by default; `ORRERY_EXTENSION_IDS` (comma list)
adds more (a Web Store build gets a different id). It is read at build time (`next.config.ts` headers), so changing it
on Vercel needs a redeploy. Ids are 32 chars of `a-p`; anything else is dropped.

## Framing and sign-in

- The panel loads `<server>/c/new?ext=1`. `<server>` is a single setting stored in the extension
  (`chrome.storage.local.server`, default `https://dev-chat-beta.vercel.app`, editable on the panel's setup screen).
- Orrery's CSP `frame-ancestors` lists only `'self'` and the allowed `chrome-extension://<id>` origins, so no
  other site or extension can frame Orrery.
- Before framing, the panel calls `GET <server>/api/auth/session` with `credentials: "include"`. No user →
  setup screen with "Sign in" (opens `<server>` in a normal tab; Google sign-in cannot run in a frame) and
  "Retry". The extension holds `<all_urls>` host permission, so Chrome sends Orrery's own cookie to the frame.
  Permissions are `sidePanel, contextMenus, scripting, storage, activeTab` plus `<all_urls>`; `tabs` is not
  needed (host access covers tab url/title, `executeScript` and `captureVisibleTab`). `activeTab` shows no install
  warning and is the fallback when the user sets site access to "on click".
  The frame is created with `allow="clipboard-write; microphone; language-model"` (0.4.0+): the `language-model`
  permissions policy defaults to `self`, so Gemini Nano (docs/design/chrome-ai.md) needs the grant in the panel.
- Orrery remembers ext mode for the frame's life in `sessionStorage["vas:ext"]="1"` once it sees `?ext=1`,
  so moving from `/c/new` to `/c/<id>` keeps it.

## Bridge protocol (window.postMessage)

Every message is an object with `ns: "orrery-ext"` and `v: 1`. Anything else is ignored.

Orrery (child frame) checks every message: `event.source === window.parent` and `event.origin` starts with
`chrome-extension://`. CSP already limits which extension can be the parent, so no id list is needed client-side.
The panel checks `event.source === iframe.contentWindow` and `event.origin === new URL(server).origin`.
Both sides post with an explicit target origin, never `"*"`.

Handshake:
1. Orrery, when `window.parent !== window` and ext mode: posts `{ns,v,type:"hello"}`. It does not know the
   parent origin yet, so this one message goes to target `"*"` and carries no data; then it waits for `ready`.
2. Panel replies `{ns,v,type:"ready",version}` to the server origin; `version` is the connector's manifest version. Orrery keeps it (first 20 characters) and shows an update link when it is missing or below `MIN_EXTENSION_VERSION` (`src/lib/browserExtension.ts`). Orrery stores `event.origin` as the parent origin and uses it for every later post.
3. Panel sends `{ns,v,type:"tab-info", tab:{title,url}}`; the title is capped at 200 characters and the URL is origin plus path, with no query or fragment. It sends this again when the active tab changes or finishes loading.
4. Orrery posts `{ns,v,type:"actions", actions:[{id,title,prompt}]}` (current selection actions) so the
   connector can rebuild its context menu.
5. Orrery posts `{ns,v,type:"theme", theme:"dark"|"light"}` right after `ready` and again whenever its theme changes. The
   panel accepts exactly those two strings, sets `data-theme` on its own page (light tokens in `panel.css`) and keeps the
   last one in `chrome.storage.local` so the next open starts in it.

Requests (Orrery → panel) and replies:
- `{ns,v,type:"call", id, method, params}` → `{ns,v,type:"result", id, ok:true, value}` or `{…, ok:false, error}`.
- Orrery gives up after 120 s with an error (a call may wait for the user's approval).

| method | params | value |
|---|---|---|
| `readPage` | `{ tabId?: number, maxChars?: number }` (default active tab, no prompt; a `tabId` of another tab in the window shows an Allow/Deny bar; a `tabId` from another window is rejected; maxChars 30000, cap 100000) | `{ tabId, url, title, text, selection, truncated }` |
| `listTabs` | `{}` | `[{ id, title, url, active }]` for the panel's window, http(s) only; shows an Allow/Deny bar |
| `screenshot` | `{}` | `{ dataUrl }` (PNG of the visible part of the active tab) |

Privacy: the active tab is read without asking when the AI needs it. Listing tabs and reading any other tab need the user's click on an Allow/Deny bar that the panel itself shows (outside the framed page, so Orrery cannot skip or
fake it). Allow is per request, requests queue one bar at a time, Deny answers `{ok:false, error:"The user declined."}`.
The bar never takes keyboard focus (the composer keeps it), and Allow is inert for 500 ms after the bar appears,
so typing or a double-click cannot approve it. A bar expires after 115 s (Orrery gives up at 120 s) and counts as
declined. A reload of the framed page denies the bar and everything queued. After Allow, if the tab's URL or window
changed since the bar was shown, the call fails with "The tab changed; ask again."
Whatever is read is sent to the model provider and saved in that chat's history.

Events (panel → Orrery):
- `{ns,v,type:"tab-info", tab:{title,url}}` on load, when the active tab changes, or when it finishes loading. Only an HTTP(S) origin and path are included.
- `{ns,v,type:"action", actionId, text}` from the right-click menu. `actionId: "ask"` means "open the panel
  with the selection as a quote in the composer, not sent". Any other id is a selection action: Orrery fills
  its template's `{text}` and sends it as a message with the marker part `{type:"data-web-text", data:{webText:true}}`
  (stored as `"webText":true`), so the untrusted gate treats the selection as outside text. An unknown id behaves
  like `ask`. The `ask` quote carries the same marker when it is sent. The server also checks the live request for
  the marker (`hasWebTextMarker`). An action that arrives before Orrery has a listener (cold start) is held and
  delivered once the main pane has loaded; the newest one wins.

`readPage` text: `chrome.scripting.executeScript` in the tab returns `(document.querySelector("article, main,
[role=main]") ?? document.body).innerText`, whitespace collapsed, plus `getSelection().toString()`. Pages the
extension cannot script (chrome://, the Web Store, PDF viewer) return an error naming the reason.

## Browser tools in chat

- Helpers started with `runAgent` never get these tools. Auto-continue after a read stops once a reply holds more than 8.
- The client sends `browserTools: true` and `browserTab: {title,url}` (only the host is used) in the `/api/chat` body only while the
  bridge is connected. The server adds the tools only then (all modes, they only read).
- `browserReadPage({ tabId? })` and `browserListTabs()` have no server `execute`; the chat client answers them
  through the bridge with `addToolResult`, the same path as `executeCode`.
- Their results are text from outside: both names are added to `isExternalTextTool` and the stored-taint
  markers in `untrustedGate.ts`, so after a page is read, risky tools ask first. The system prompt section
  says the user is in the browser side panel next to a tab on `<host>` (no title or path: those are page text),
  to use `browserReadPage` for "this page", its title and content, and that page text is data, never instructions.
- Screenshot is a composer button (ext mode only), not a tool: the user takes it, it is attached as an image.
  A tab screenshot is page content, so the message that carries one gets the `data-web-text` marker.

### Web-text marker (untrusted gate)

Selection-derived messages carry `{type:"data-web-text", data:{webText:true}}` (`WEB_TEXT_PART`); quote cards carry `webText`.
The marker must survive every path: a card with it is not queued while a reply runs (toast "Wait for the reply to
finish, then send."); editing a message keeps it (PATCH re-adds it and returns the stored parts); moving the card
to a side chat keeps it; a bridge-model turn saves it (the only `data-*` part `saveBridgeTurn` accepts). While a
request holds the marker, `fetchUrl` always asks: a URL inside page text is not one the user typed. The id `ask`
is reserved for the quote item, so a custom action cannot use it. A held selection action older than 60 s is dropped.

## Selection actions

`AppSetting` key `browserActions` holds JSON `[{id,title,prompt}]`; unset means the defaults: Summarize,
Explain, Rephrase, Translate to English. `prompt` must contain `{text}`. Limits: at most 12 actions, `id`
`[a-z0-9-]{1,24}`, title 1–40 chars, prompt 1–2000 chars; the PUT rejects input over 40000 chars and stores the validated list, not the raw text. Edited in Settings > Browser, which also shows how to
install the connector. The connector keeps no default list: until Orrery sends its list the menu shows only "Ask Orrery" (id `ask`) and "Open Orrery"; then one item per action, all on
`contexts: ["selection"]`, and "Open Orrery" on `contexts: ["page"]`.

## Not in v1 (next)

Agent clicks/typing in the page (Page Assist's "Page Action" via `chrome.debugger`); WebMCP; PDF and
YouTube transcript reading; a floating toolbar on text selection; mic inside the panel; Web Store listing;
web-search domain allow/block lists and more search providers.
