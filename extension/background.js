import { buildMenus } from "./lib.js";

function setup() {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  rebuildMenus();
}

async function rebuildMenus() {
  const { actions } = await chrome.storage.local.get("actions");
  await chrome.contextMenus.removeAll();
  for (const m of buildMenus(actions)) chrome.contextMenus.create(m);
}

chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);
chrome.storage.onChanged.addListener((c, area) => {
  if (area === "local" && c.actions) rebuildMenus();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  // Must be the first call, synchronously: sidePanel.open needs the user gesture.
  if (tab?.id != null) chrome.sidePanel.open({ tabId: tab.id }).catch(() => {});
  if (info.menuItemId === "open") return;
  const id = String(info.menuItemId);
  const actionId = id === "ask" ? "ask" : id.replace(/^act:/, "");
  // One key per window, so another window's panel never consumes it.
  chrome.storage.session.set({
    [`pending:${tab?.windowId}`]: {
      actionId,
      text: info.selectionText ?? "",
      at: Date.now(),
    },
  });
});
