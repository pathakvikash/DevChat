// Pure helpers (no chrome.* here) so they run under Node in selftest.mjs.
export const NS = "orrery-ext";
export const DEFAULT_SERVER = "https://dev-chat-beta.vercel.app";

export function isValidServer(u) {
  try {
    const x = new URL(u);
    return x.protocol === "http:" || x.protocol === "https:";
  } catch {
    return false;
  }
}

export function clampMaxChars(n) {
  n = Number(n);
  if (!Number.isFinite(n) || n <= 0) return 30000;
  return Math.min(Math.floor(n), 100000);
}

export function isBridgeMessage(m) {
  return !!m && typeof m === "object" && m.ns === NS && m.v === 1 && typeof m.type === "string";
}

export function safeTabInfo(t) {
  let url = "";
  try {
    const parsed = new URL(t?.url);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") url = `${parsed.origin}${parsed.pathname}`;
  } catch {}
  return { title: clip(t?.title, 199), url };
}

// Menu items for chrome.contextMenus.create. Actions: [{id,title}] (prompt is not needed here).
export function buildMenus(actions) {
  const list = Array.isArray(actions) ? actions : [];
  return [
    { id: "open", title: "Open Orrery", contexts: ["page"] },
    { id: "ask", title: "Ask Orrery", contexts: ["selection"] },
    ...list.map((a) => ({ id: `act:${a.id}`, title: a.title, contexts: ["selection"] })),
  ];
}

// Privacy gate: the active tab is read freely; listing tabs or reading any other tab needs the user's click.
export function needsApproval(method, params, activeTabId) {
  if (method === "listTabs") return true;
  if (method !== "readPage") return false;
  const id = params?.tabId;
  return id != null && id !== activeTabId;
}

export function freshPending(p, now) {
  return !!p && typeof p.at === "number" && now - p.at <= 60000;
}

// Runs inside the page via chrome.scripting.executeScript: must be self-contained.
export function pageReader(maxChars) {
  const root = document.querySelector("article, main, [role=main]") ?? document.body;
  const text = (root?.innerText ?? "").replace(/\s+/g, " ").trim();
  return {
    url: location.href,
    title: document.title,
    text: text.slice(0, maxChars),
    selection: String(getSelection() ?? ""),
    truncated: text.length > maxChars,
  };
}

export function scriptErrorMessage(url, err) {
  const m = String(err?.message ?? err);
  if (/^chrome(-extension)?:\/\//.test(url ?? "")) return "Chrome internal pages (chrome://) cannot be read.";
  if (/chromewebstore\.google\.com|chrome\.google\.com\/webstore/.test(url ?? "")) return "The Chrome Web Store cannot be read.";
  if (/^file:/.test(url ?? "")) return "Local files cannot be read unless you enable \"Allow access to file URLs\" for Orrery in chrome://extensions.";
  if (/\.pdf($|[?#])/i.test(url ?? "") || /pdf/i.test(m)) return "The PDF viewer cannot be read by the extension.";
  return `Cannot read this page: ${m}`;
}

// Shorten a page title for the approval bar; bidi controls could reorder the text around it.
export const clip = (s, n) => {
  s = String(s ?? "").replace(/[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "");
  return s.length > n ? `${s.slice(0, n)}…` : s;
};
