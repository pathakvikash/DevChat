import { applySpecStreamPatch, parseSpecStreamLine } from "@json-render/core";
import { catalog } from "./catalog";
import { isKnowledgeIconName } from "./icons";
import { brandIcon } from "@/lib/brandIcons";

const MAX_VALUE = 2000;
const MAX_TOTAL = 8000;
const FIELD_TYPES = new Set(["Input", "Checkbox", "Select"]);
const BOUND_PROPS = ["value", "checked"];

type El = { type?: string; props?: Record<string, any>; on?: Record<string, any>; watch?: unknown; [k: string]: any };
type Spec = { elements?: Record<string, El>; [k: string]: any };

type PropSchema = { safeParse: (value: unknown) => { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } } };

/** Why a model-authored spec cannot render (component, field, reason; short), or null when it can. */
export function specError(spec: unknown): string | null {
  if (!spec || typeof spec !== "object") return "no spec was built: no valid patch lines";
  const raw = spec as Spec;
  if (!raw.elements || typeof raw.elements !== "object" || Array.isArray(raw.elements)) return 'no "/elements" object: add one {"op":"add","path":"/elements/<key>",...} line per element';
  const s = sanitizeSpec(raw);
  const elements = s.elements;
  if (!elements) return 'no "/elements" object: add one {"op":"add","path":"/elements/<key>",...} line per element';
  for (const [key, el] of Object.entries(elements)) {
    if (!el || typeof el !== "object" || typeof el.type !== "string") return `element "${key}" has no "type" string`;
    const component = (catalog.data.components as Record<string, { props: PropSchema }>)[el.type];
    if (!component) return `element "${key}": unknown component "${el.type}"`;
    const issue = component.props.safeParse(el.props ?? {}).error?.issues[0];
    if (issue) return `${el.type} "${key}": props.${issue.path.join(".") || "(object)"}: ${issue.message}`.slice(0, 200);
  }
  if (typeof s.root !== "string") return 'no root: the first line must be {"op":"add","path":"/root","value":"<key>"}';
  if (!(s.root in elements)) return `root "${s.root}" is not an element`;
  return null;
}

/** Validates model-authored specs against the same component prop schemas used by the catalog. */
export function validateGenerativeUiSpec(spec: unknown): spec is Spec {
  return specError(spec) === null;
}

/** The spec the ```spec fences in raw model text build, or the reason there is none. Null when the text has no fence. */
export function specErrorInText(text: string): string | null {
  let spec: Record<string, unknown> | null = null;
  let any = false;
  for (const fence of text.matchAll(/```spec[ \t]*\r?\n([\s\S]*?)(?:\r?\n```|$)/g)) {
    any = true;
    for (const line of fence[1].split(/\r?\n/)) {
      const patch = parseSpecStreamLine(line);
      if (!patch) continue;
      spec ??= {};
      try { applySpecStreamPatch(spec, patch); } catch { /* a bad patch changes nothing */ }
    }
  }
  if (!any) return null;
  return spec ? specError(sanitizeSpec(spec as Spec)) : 'the fence has no valid patch lines: write one JSON object per line, like {"op":"add","path":"/root","value":"main"}';
}

/** Removes raw spec JSON from text and leaves only readable prose plus a fallback line. */
export function readableSpecFallback(text: string): string {
  const stripped = text.replace(/```spec[\s\S]*?```/gi, "\n\nThis visual answer could not be displayed. \n\n");
  return stripped.replace(/\n{3,}/g, "\n\n").trim();
}

/**
 * A spec is model-authored (or came from a tool result), so it is not trusted to trigger anything:
 * `watch` bindings run on state change with no click, so they are removed everywhere, and the only
 * event kept is a Button's `on.press -> submit`, stripped of params (the handler ignores them anyway).
 */
export function sanitizeSpec<T extends Spec>(spec: T): T {
  if (!spec?.elements) return spec;
  const elements: Record<string, El> = {};
  for (const [id, el] of Object.entries(spec.elements)) {
    if (!el || typeof el !== "object") { elements[id] = el; continue; }
    const rest = { ...el };
    delete rest.watch;
    delete rest.on;
    // Models reach for these layout names; they all draw as the plain container.
    if (["Row", "Column", "Grid"].includes(rest.type ?? "")) rest.type = "Stack";
    if (rest.props && typeof rest.props === "object") rest.props = clipProps(rest.type, rest.props);
    const press = el.on?.press;
    const keep = el.type === "Button" && press && !Array.isArray(press) && press.action === "submit";
    elements[id] = keep ? { ...rest, on: { press: { action: "submit" } } } : rest;
  }
  return { ...spec, elements };
}

// Display limits for the knowledge components: text over them is cut, not rejected.
const STR: Record<string, Record<string, number>> = {
  Takeaway: { text: 240, label: 32 },
  Expandable: { title: 80, summary: 160 },
  Verdict: { headline: 100, reason: 600 },
  BentoCell: { title: 60, lead: 200 },
  Intro: { text: 600 },
  Title: { text: 100 },
  Image: { src: 2048, alt: 300, caption: 200 },
};
const LIST: Record<string, { key: string; max: number; label: number }> = {
  Chips: { key: "items", max: 8, label: 32 },
  Tabs: { key: "tabs", max: 6, label: 28 },
  Flow: { key: "steps", max: 6, label: 28 },
};
// An unknown brand is dropped (the icon shows), never an error.
const dropBadBrand = (o: Record<string, unknown>) => { if ("brand" in o && (typeof o.brand !== "string" || !brandIcon(o.brand))) delete o.brand; };
const clip = (v: unknown, n: number) => (typeof v === "string" && v.length > n ? `${v.slice(0, n - 1)}…` : v);

function clipProps(type: string | undefined, props: Record<string, unknown>): Record<string, unknown> {
  const out = { ...props };
  if ("icon" in out && !isKnowledgeIconName(out.icon) && out.icon != null) delete out.icon;
  dropBadBrand(out);
  for (const [k, n] of Object.entries(STR[type ?? ""] ?? {})) if (k in out) out[k] = clip(out[k], n);
  const list = LIST[type ?? ""];
  const items = list && out[list.key];
  if (list && Array.isArray(items)) {
    out[list.key] = items.slice(0, list.max).map((it: unknown) => {
      const o = it as { label?: unknown } | null;
      if (!o || typeof o !== "object") return it;
      const clean = { ...o, label: clip(o.label, list.label) } as Record<string, unknown>;
      if ("icon" in clean && !isKnowledgeIconName(clean.icon) && clean.icon != null) delete clean.icon;
      dropBadBrand(clean);
      return clean;
    });
  }
  if (type === "Steps" && Array.isArray(out.items)) {
    out.items = out.items.slice(0, 8).map((item: unknown) => {
      if (!item || typeof item !== "object") return item;
      const step = item as Record<string, unknown>;
      return { ...step, title: clip(step.title, 100), detail: clip(step.detail, 300) };
    });
  }
  return out;
}

/** State paths bound (`$bindState`) by rendered Input/Checkbox/Select elements: the only values a submit may send. */
export function boundFieldPaths(spec: Spec | null | undefined): string[] {
  const paths = new Set<string>();
  const elements = spec?.elements ?? {};
  const seen = new Set<string>();
  // Only what is reachable from the root and not hidden by a literal `visible: false` is rendered.
  const walk = (id: unknown) => {
    if (typeof id !== "string" || seen.has(id)) return;
    seen.add(id);
    const el = elements[id];
    if (!el || el.visible === false) return;
    if (el.type && FIELD_TYPES.has(el.type)) {
      for (const key of BOUND_PROPS) {
        const p = el.props?.[key]?.$bindState;
        if (typeof p === "string" && p.startsWith("/")) paths.add(p);
      }
    }
    if (Array.isArray(el.children)) el.children.forEach(walk);
  };
  walk(spec?.root);
  return [...paths];
}

/** Reads the bound paths out of the live state snapshot. Keys are the path, not model prose. */
export function boundValues(state: unknown, paths: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const path of paths) {
    let cur: any = state;
    for (const seg of path.split("/").slice(1)) cur = cur != null && typeof cur === "object" ? cur[seg] : undefined;
    if (cur !== undefined) out[path.slice(1).replaceAll("/", ".")] = cur;
  }
  return out;
}

/**
 * Client-side text for a generative-UI "submit": built from the bound input values read from the
 * message's own state (see boundValues), never from the action's params or model-authored prose,
 * so an injected spec can't make a button send text of its choosing.
 */
export function composeUiSubmit(values: unknown): string | null {
  if (!values || typeof values !== "object" || Array.isArray(values)) return null;
  const lines: string[] = [];
  let total = 0;
  for (const [k, v] of Object.entries(values as Record<string, unknown>)) {
    const raw = typeof v === "string" ? v : (JSON.stringify(v) ?? "");
    const line = `${k.slice(0, 100)}: ${raw.slice(0, MAX_VALUE)}`;
    if (total + line.length > MAX_TOTAL) break;
    total += line.length;
    lines.push(line);
  }
  return lines.length ? `Form submitted:\n${lines.join("\n")}` : null;
}
