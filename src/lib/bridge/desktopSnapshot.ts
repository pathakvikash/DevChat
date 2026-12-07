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
  autocomplete?: string;
  inForm: boolean;
  formHasPassword: boolean;
  disabled?: boolean;
};

export type SnapshotElement = { ref: string; role: string; name: string; flags: string[] };
export type Snapshot = { url: string; title: string; elements: SnapshotElement[] };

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
  if (RISKY_NAME.test(el.name)) flags.push("risky-name");
  if (el.formHasPassword) flags.push("password-form");
  if (el.inForm && !FIELD_TAGS.has(el.tag)) flags.push("in-form");
  return flags.length ? ["risky", ...flags] : flags;
}

/** Plain JS shared by the snapshot and the per-ref check, so an element's name is computed by one function. */
const FACTS = `
  const clean = (t) => (t || '').replace(/\\s+/g, ' ').trim().slice(0, 80);
  const nameOf = (el) => {
    let n = el.getAttribute('aria-label');
    if (!n && el.getAttribute('aria-labelledby')) n = el.getAttribute('aria-labelledby').split(/\\s+/).map((id) => { const e = document.getElementById(id); return e ? e.textContent : ''; }).join(' ');
    if (!n && el.labels && el.labels.length) n = Array.from(el.labels).map((l) => l.textContent).join(' ');
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (!n && el.tagName === 'INPUT' && (type === 'submit' || type === 'button')) n = el.value;
    if (!n && el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA' && el.tagName !== 'SELECT') n = el.innerText || el.textContent;
    return clean(n || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt') || el.getAttribute('name'));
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
      role: roleOf(el), name: nameOf(el), autocomplete: el.getAttribute('autocomplete') || undefined,
      inForm: !!form, formHasPassword: !!(form && form.querySelector('input[type=password]')), disabled: !!el.disabled || undefined,
    };
  };`;

/**
 * Plain JS, run in an isolated world. Returns { meta: JSON of {url,title,els}, nodes: [element, ...] } with no ref on it:
 * refs are the 1-based indexes of `nodes`, assigned in Node (desktopCdp.ts).
 */
export const SNAPSHOT_SCRIPT = `(() => {
  const SEL = 'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=switch],[contenteditable=""],[contenteditable=true],[onclick],[tabindex]:not([tabindex="-1"])';
  const vw = innerWidth, vh = innerHeight;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.right < 0 || r.top > vh || r.left > vw) return false;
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
    if (seen.has(el) || !visible(el)) continue;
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
  return { url: raw.url, title: raw.title, elements: raw.els.map((e) => ({ ref: e.ref, role: e.role, name: e.name, flags: riskFlags(e) })) };
}
