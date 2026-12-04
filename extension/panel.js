import {
  NS, DEFAULT_SERVER, isValidServer, clampMaxChars, isBridgeMessage,
  freshPending, pageReader, scriptErrorMessage, needsApproval, clip, safeTabInfo,
} from "./lib.js";

const $ = (id) => document.getElementById(id);
const frame = $("frame");
let server = DEFAULT_SERVER;
let origin = new URL(server).origin;
let winId;
let ready = false;

const send = (m) => frame.contentWindow?.postMessage({ ns: NS, v: 1, ...m }, origin);
const tabInfo = (t) => safeTabInfo(t);
const activeTab = async () => (await chrome.tabs.query({ active: true, windowId: winId }))[0];

// Checklist: 1 Installed (always), 2 Signed in (`signedIn`), 3 Connected (the frame's hello hides this screen).
function showSetup(msg, signedIn = false) {
  ready = false;
  frame.hidden = true;
  frame.removeAttribute("src");
  $("setup").hidden = false;
  $("server").value = server;
  $("host").textContent = new URL(server).host;
  $("step-signin").classList.toggle("done", signedIn);
  $("signin").hidden = signedIn;
  if (msg) $("msg").textContent = msg;
}

// A site's favicon, or the globe glyph when there is none or it fails to load.
function setFavicon(imgId, globeId, tab) {
  const img = $(imgId);
  const url = /^https?:/.test(tab?.favIconUrl ?? "") ? tab.favIconUrl : "";
  img.onerror = () => { img.hidden = true; $(globeId).hidden = false; };
  img.hidden = !url;
  $(globeId).hidden = !!url;
  if (url) img.src = url;
}
function showTab(t) {
  $("tabtitle").textContent = t?.title || "";
  $("tabtitle").title = t?.title || "";
  setFavicon("fav", "fav-globe", t);
}

// Follows Orrery's theme (exact strings only). The last one is remembered so the panel opens in it before the frame loads.
const setTheme = (t) => (document.documentElement.dataset.theme = t);
chrome.storage.local.get("theme").then((s) => s.theme === "light" && setTheme("light"));

async function start() {
  winId ??= (await chrome.windows.getCurrent()).id;
  server = (await chrome.storage.local.get("server")).server || DEFAULT_SERVER;
  origin = new URL(server).origin;
  try {
    const r = await fetch(`${server}/api/auth/session`, { credentials: "include" });
    const s = r.ok ? await r.json() : null;
    if (!s?.user) return showSetup("Not signed in. Click Sign in, then Retry.");
  } catch {
    return showSetup(`Cannot reach ${server}. Check the URL, then Retry.`);
  }
  // Keep the checklist up (step 3 pending) until the frame's hello arrives.
  showSetup("Connecting to Orrery…", true);
  frame.src = `${server}/c/new?ext=1`;
}

$("save").onclick = async () => {
  const v = $("server").value.trim().replace(/\/+$/, "");
  if (!isValidServer(v)) return ($("msg").textContent = "Enter a valid http(s) URL.");
  await chrome.storage.local.set({ server: v });
  start();
};
$("signin").onclick = () => chrome.tabs.create({ url: server });
$("retry").onclick = start;
const menu = $("menu");
const toggleMenu = (open = menu.hidden) => {
  menu.hidden = !open;
  $("more").setAttribute("aria-expanded", String(open));
};
$("more").onclick = (e) => { e.stopPropagation(); toggleMenu(); };
document.addEventListener("click", () => toggleMenu(false));
document.addEventListener("keydown", (e) => e.key === "Escape" && toggleMenu(false));
$("tab").onclick = () => chrome.tabs.create({ url: server });
$("gear").onclick = () => { $("advanced").open = true; showSetup("Server settings"); };
$("reload").onclick = () => location.reload();

// ---- bridge ----
window.addEventListener("message", async (e) => {
  if (e.source !== frame.contentWindow || e.origin !== origin) return;
  const m = e.data;
  if (!isBridgeMessage(m)) return;
  if (m.type === "hello") {
    gen++;
    denyAll();
    send({ type: "ready", version: chrome.runtime.getManifest().version });
    ready = true;
    $("setup").hidden = true;
    frame.hidden = false;
    const t = await activeTab();
    showTab(t);
    send({ type: "tab-info", tab: tabInfo(t) });
    deliverPending();
  } else if (m.type === "theme" && (m.theme === "dark" || m.theme === "light")) {
    setTheme(m.theme);
    chrome.storage.local.set({ theme: m.theme });
  } else if (m.type === "actions" && Array.isArray(m.actions)) {
    chrome.storage.local.set({ actions: m.actions });
  } else if (m.type === "call") {
    const g = gen;
    const reply = (r) => g === gen && send({ type: "result", id: m.id, ...r });
    try {
      reply({ ok: true, value: await handle(m.method, m.params ?? {}) });
    } catch (err) {
      reply({ ok: false, error: String(err?.message ?? err) });
    }
  }
});

// One approval bar at a time; requests queue behind it. The bar lives here, outside the framed page, so Orrery cannot answer it.
// Focus stays in the framed composer; Allow is inert for 500 ms so a stray key or double-click cannot approve it.
const TTL = 115000; // Orrery gives up at 120 s
const INERT = 500;
let gen = 0; // bumps on every frame `hello`: a new page instance restarts its call ids
let current; // resolves the bar that is up
const queue = [];
function denyAll() {
  // Empty the queue first: resolving the shown bar would otherwise show the next old request.
  const old = queue.splice(0);
  current?.(false);
  for (const q of old) q.resolve(false);
}
function next() {
  if (current) return;
  const q = queue.shift();
  if (!q) return;
  if (Date.now() >= q.deadline) { q.resolve(false); return next(); }
  const timers = [];
  const allow = $("allow");
  current = (ok) => {
    timers.forEach(clearTimeout);
    current = undefined;
    allow.disabled = false;
    $("approval").hidden = true;
    q.resolve(ok);
    next();
  };
  $("approval-text").textContent = q.text;
  $("approval-host").textContent = q.host || "Orrery";
  setFavicon("approval-fav", "approval-globe", { favIconUrl: q.favicon });
  allow.disabled = true;
  allow.onclick = () => current?.(true);
  $("deny").onclick = () => current?.(false);
  const left = q.deadline - Date.now();
  const bar = $("countdown");
  bar.style.transition = "none";
  bar.style.transform = "scaleX(1)";
  $("approval").hidden = false;
  bar.getBoundingClientRect(); // restart the transition from full
  bar.style.transition = `transform ${left}ms linear`;
  bar.style.transform = "scaleX(0)";
  timers.push(setTimeout(() => (allow.disabled = false), INERT), setTimeout(() => current?.(false), left));
}
function approve(text, deadline = Date.now() + TTL, site = {}) {
  return new Promise((resolve) => {
    queue.push({ text, deadline, resolve, ...site });
    next();
  });
}
const DECLINED = "The user declined.";

async function handle(method, p) {
  const asked = Date.now();
  if (method === "readPage") {
    const tab = p.tabId != null ? await chrome.tabs.get(p.tabId) : await activeTab();
    if (!tab) throw new Error("No active tab.");
    if (tab.windowId !== winId) throw new Error("That tab is in another browser window.");
    if (needsApproval(method, p, (await activeTab())?.id)) {
      let host = "";
      try { host = new URL(tab.url).host; } catch {}
      if (!(await approve(`Orrery wants to read the tab “${clip(tab.title, 80)}” (${host}).`, asked + TTL, { host, favicon: tab.favIconUrl }))) throw new Error(DECLINED);
      const now = await chrome.tabs.get(tab.id);
      if (now.url !== tab.url || now.windowId !== winId) throw new Error("The tab changed; ask again.");
    }
    const max = clampMaxChars(p.maxChars);
    try {
      const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: pageReader, args: [max] });
      return { tabId: tab.id, ...r.result };
    } catch (err) {
      throw new Error(scriptErrorMessage(tab.url, err));
    }
  }
  if (method === "listTabs") {
    if (!(await approve("Orrery wants to see the titles and links of the open tabs in this window.", asked + TTL))) throw new Error(DECLINED);
    return (await chrome.tabs.query({ windowId: winId }))
      .filter((t) => /^https?:/.test(t.url ?? ""))
      .map((t) => ({ id: t.id, title: t.title, url: t.url, active: t.active }));
  }
  if (method === "screenshot") {
    return { dataUrl: await chrome.tabs.captureVisibleTab(winId, { format: "png" }) };
  }
  throw new Error(`Unknown method: ${method}`);
}

// ---- tab events ----
chrome.tabs.onActivated.addListener(async (i) => {
  if (!ready || i.windowId !== winId) return;
  const t = await chrome.tabs.get(i.tabId);
  showTab(t);
  send({ type: "tab-info", tab: tabInfo(t) });
});
chrome.tabs.onUpdated.addListener((_id, c, t) => {
  if (ready && t.active && t.windowId === winId && c.status === "complete") {
    showTab(t);
    send({ type: "tab-info", tab: tabInfo(t) });
  }
});

// ---- pending actions from the context menu ----
async function deliverPending() {
  if (!ready) return;
  const key = `pending:${winId}`;
  const pending = (await chrome.storage.session.get(key))[key];
  if (!pending) return;
  await chrome.storage.session.remove(key);
  if (!freshPending(pending, Date.now())) return;
  send({ type: "action", actionId: pending.actionId, text: pending.text });
}
chrome.storage.onChanged.addListener((c, area) => {
  if (area === "session" && c[`pending:${winId}`]?.newValue) deliverPending();
});

start();
