// What the desktop worker sees: the visible interactive elements of the page, each with a ref, a role, a name and risk flags.
// The scripts only collect raw facts (plain JS in strings, so no bundler helper can leak into the page); the risk rules run
// here in Node as pure functions, which is what the unit tests cover. The scripts run in an isolated world (see desktopCdp.ts)
// and keep no state: the ref -> node map lives in Node.

/** What the page script reports for one element. */
export type RawElement = {
  ref: string;
  tag: string;
  type?: string;
  role: string;
  name: string;
  /** Every other label a human or a screen reader could get: aria-label, all visible and hidden text, value, title, a child image's alt, link path words. Only the risk rules read it. */
  texts?: string[];
  autocomplete?: string;
  inForm: boolean;
  formHasPassword: boolean;
  disabled?: boolean;
  /** A link's origin and path (no query or fragment), capped at 200 characters: page data, so the agent can report where a link goes. */
  href?: string;
};

export type SnapshotElement = { ref: string; role: string; name: string; flags: string[]; href?: string };
export type Snapshot = { url: string; title: string; elements: SnapshotElement[]; snapshot?: string };

/** A name that suggests the click spends money, publishes or changes an account. */
export const RISKY_NAME = /\b(buy|pay|order|checkout|send|post|publish|delete|sign[ -]?in|log[ -]?in|subscribe)\b/i;

const SECRET_AUTOCOMPLETE = /^(current-password|new-password|one-time-code|cc-.*)$/;

/** Password, one-time-code and card fields: the bridge refuses to type into them. */
export function isSecretField(el: Pick<RawElement, "type" | "autocomplete">): boolean {
  if ((el.type ?? "").toLowerCase() === "password") return true;
  return (el.autocomplete ?? "").toLowerCase().split(/\s+/).some((t) => SECRET_AUTOCOMPLETE.test(t));
}

export const SECRET_REFUSAL = "Use desktop_ask_user; the vault comes in phase 3";

const FIELD_TAGS = new Set(["input", "textarea", "select"]);

/**
 * Flags for one element. `risky` is the one the server asks about; the others say why.
 * A plain text box in a form is not risky by itself (a search box is not a purchase); anything you click that sits in a
 * form is, as is anything whose name sounds like buy/pay/send/delete, or anything in a form that has a password field.
 */
export function riskFlags(el: RawElement): string[] {
  const flags: string[] = [];
  if (isSecretField(el)) flags.push("secret");
  if ((el.type ?? "").toLowerCase() === "submit") flags.push("submit");
  if ([el.name, ...(el.texts ?? [])].some((t) => RISKY_NAME.test(t))) flags.push("risky-name");
  if (el.formHasPassword) flags.push("password-form");
  if (el.inForm && !FIELD_TAGS.has(el.tag)) flags.push("in-form");
  return flags.length ? ["risky", ...flags] : flags;
}

/** Plain JS shared by the snapshot and the per-ref check, so an element's name is computed by one function. */
const FACTS = `
  const clean = (t, max = 80) => (t || '').replace(/\\s+/g, ' ').trim().slice(0, max);
  const isField = (el) => el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT';
  const btnType = (el) => (el.getAttribute('type') || '').toLowerCase();
  // What a person sees on the control: its text, or the value of a button input. A fixed aria-label does not change that.
  const visibleOf = (el) => (el.tagName === 'INPUT' ? (['submit', 'button', 'reset'].includes(btnType(el)) ? el.value : '') : isField(el) ? '' : el.innerText || el.textContent);
  const labelledBy = (el) => (el.getAttribute('aria-labelledby') || '').split(/\\s+/).map((id) => { const e = document.getElementById(id); return e ? e.textContent : ''; }).join(' ');
  const nameOf = (el) => {
    const shown = clean(visibleOf(el));
    if (shown) return shown;
    let n = el.getAttribute('aria-label');
    if (!n) n = labelledBy(el);
    if (!n && el.labels && el.labels.length) n = Array.from(el.labels).map((l) => l.textContent).join(' ');
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (!n && el.tagName === 'INPUT' && (type === 'submit' || type === 'button')) n = el.value;
    const img = el.querySelector && el.querySelector('img[alt]');
    return clean(n || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || (img && img.getAttribute('alt')) || el.getAttribute('name'));
  };
  // All the text under the element, hidden or not, one text node at a time with a space between (so "Subscribe" hidden next to "X" is not "SubscribeX").
  const allText = (el) => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); const out = []; while (out.length < 200 && w.nextNode()) out.push(w.currentNode.nodeValue); return out.join(' '); };
  // Every label the risk rules look at, so a button that says "Buy now" but is called "Search" still counts as "Buy now".
  const textsOf = (el) => {
    const img = el.querySelector && el.querySelector('img[alt]');
    let href = '';
    if (el.tagName === 'A' && el.getAttribute('href')) { try { href = decodeURIComponent(el.pathname).replace(/[\\W_]+/g, ' '); } catch (e) {} }
    const value = el.tagName === 'BUTTON' || (el.tagName === 'INPUT' && ['submit', 'button', 'reset', 'image'].includes(btnType(el))) ? el.value : '';
    return [el.getAttribute('aria-label'), labelledBy(el), visibleOf(el), allText(el), value, el.getAttribute('title'), el.getAttribute('alt'), img && img.getAttribute('alt'), href].map((t) => clean(t, 500)).filter(Boolean);
  };
  const roleOf = (el) => {
    const r = el.getAttribute('role');
    if (r) return r;
    const t = el.tagName.toLowerCase();
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (t === 'a') return 'link';
    if (t === 'button' || t === 'summary') return 'button';
    if (t === 'select') return 'combobox';
    if (t === 'textarea') return 'textbox';
    if (t === 'input') return type === 'checkbox' || type === 'radio' ? type : type === 'submit' || type === 'button' || type === 'image' ? 'button' : 'textbox';
    return 'clickable';
  };
  const factsOf = (el) => {
    const form = el.form || el.closest('form');
    return {
      tag: el.tagName.toLowerCase(), type: (el.getAttribute('type') || '').toLowerCase() || undefined,
      role: roleOf(el), name: nameOf(el), texts: textsOf(el), autocomplete: el.getAttribute('autocomplete') || undefined,
      inForm: !!form, formHasPassword: !!(form && form.querySelector('input[type=password]')), disabled: !!el.disabled || undefined,
      href: el.tagName === 'A' && /^https?:$/.test(el.protocol) ? clean(el.origin + el.pathname, 200) : undefined,
    };
  };`;

/**
 * Plain JS, run in an isolated world. Returns { meta: JSON of {url,title,els}, nodes: [element, ...] } with no ref on it:
 * refs are the 1-based indexes of `nodes`, assigned in Node (desktopCdp.ts).
 */
export const SNAPSHOT_SCRIPT = `(() => {
  const SEL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=switch],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  const vw = innerWidth;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    // Below the fold still counts (the window's page area is only ~650px tall and a click scrolls the element in); only boxes
    // above the page, left of it or right of the screen (menus parked off-canvas) do not.
    if (r.width < 2 || r.height < 2 || r.bottom + scrollY < 0 || r.right < 0 || r.left > vw) return false;
    const s = getComputedStyle(el);
    return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0';
  };${FACTS}
  const cands = Array.from(document.querySelectorAll(SEL));
  const pointer = (el) => getComputedStyle(el).cursor === 'pointer';
  for (const el of Array.from(document.querySelectorAll('div,span,li,img,td')).slice(0, 3000)) {
    if (pointer(el) && !(el.parentElement && pointer(el.parentElement))) cands.push(el);
  }
  const seen = new Set(), nodes = [], els = [];
  for (const el of cands) {
    if (nodes.length >= 120) break;
    // Embedded documents cannot be judged from here (a cross-origin frame hides everything inside): no ref, so no click.
    if (seen.has(el) || /^(IFRAME|FRAME|OBJECT|EMBED)$/.test(el.tagName) || !visible(el)) continue;
    seen.add(el);
    nodes.push(el);
    els.push(Object.assign({ ref: 'e' + nodes.length }, factsOf(el)));
  }
  return { meta: JSON.stringify({ url: location.href, title: document.title, els }), nodes };
})()`;

/** Method body for Runtime.callFunctionOn on one element (`this`): its live facts, or null when it left the document. */
export const FACTS_FN = `function () {${FACTS}
  return this.isConnected ? factsOf(this) : null;
}`;

/** `this` is the element: true when it is `t` or inside it. */
export const WITHIN_FN = "function (t) { return t === this || t.contains(this); }";

/** `this` is the element: select its text when it can, then say whether it holds the focus. */
export const FOCUSED_FN = "function () { if (this.select) { try { this.select(); } catch (e) {} } const a = document.activeElement; return a === this || this.contains(a); }";

export type RawSnapshot = { url: string; title: string; els: RawElement[] };

export async function takeSnapshot(page: { snapshot(): Promise<RawSnapshot> }): Promise<Snapshot> {
  const raw = await page.snapshot();
  return { url: raw.url, title: raw.title, elements: raw.els.map((e) => ({ ref: e.ref, role: e.role, name: e.name, flags: riskFlags(e), ...(e.href ? { href: e.href } : {}) })) };
}
