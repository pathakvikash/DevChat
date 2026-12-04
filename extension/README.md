# Orrery browser connector

A small Chrome extension that opens Orrery in the side panel of any tab. It is only a connector: models, chat,
history and settings all stay in Orrery. The extension adds browser abilities (read the tab, list tabs,
screenshot) and right-click actions on selected text. Design: `docs/design/browser-extension.md`.

## Install

1. Open `chrome://extensions`, turn on Developer mode.
2. Load unpacked, pick this `extension/` folder. The id is always `mechfdnnlkabgaedohchmkhmolikbibe`.
3. Click the Orrery toolbar icon (or press Ctrl+Shift+Y, Command+Shift+Y on Mac) to open the panel.
4. If the panel asks you to sign in, click Sign in (opens Orrery in a normal tab), sign in, then Retry.

Change the shortcut at `chrome://extensions/shortcuts`.

## Change the server

Default is `https://dev-chat-beta.vercel.app`. Open the ⋯ menu in the panel, choose Server settings, enter another http(s) URL under "Use a different Orrery address", Save.
That Orrery must allow this extension id (it does by default; `ORRERY_EXTENSION_IDS` adds more).

## Permissions

- `sidePanel`: show Orrery beside the page.
- `contextMenus`: "Open Orrery", "Ask Orrery" and your selection actions in the right-click menu.
- `scripting`: read the page text when Orrery asks.
- `storage`: remember the server URL and the action list.
- `activeTab`: no install warning; the fallback that still lets Orrery read the tab you invoke it on if you set the extension's site access to "on click".
- Host access `<all_urls>`: know tab titles and URLs, list tabs, take a screenshot, read any page you ask about, and let Orrery's sign-in cookie reach the framed panel.

## Privacy

The page you are looking at is read without asking when the AI needs it during a chat (or when you use a menu
item). Listing your open tabs, or reading any other tab, needs your Allow click each time. Tab titles and origin-and-path URLs are shared
with Orrery to suggest prompts; search queries and fragments are not. Whatever page text is read is sent to
your model provider and saved in that chat's history.
