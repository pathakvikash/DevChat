import { catalog } from "./catalog";

const MAX_VALUE = 2000;
const MAX_TOTAL = 8000;
const FIELD_TYPES = new Set(["Input", "Checkbox", "Select"]);
const BOUND_PROPS = ["value", "checked"];

type El = { type?: string; props?: Record<string, any>; on?: Record<string, any>; watch?: unknown; [k: string]: any };
type Spec = { elements?: Record<string, El>; [k: string]: any };

/** Validates model-authored specs against the same component prop schemas used by the catalog. */
export function validateGenerativeUiSpec(spec: unknown): spec is Spec {
  if (!spec || typeof spec !== "object") return false;
  const s = spec as Spec;
  if (!s.elements || typeof s.elements !== "object" || Array.isArray(s.elements)) return false;
  for (const el of Object.values(s.elements)) {
    if (!el || typeof el !== "object" || typeof el.type !== "string") return false;
    if (["Stack", "Row", "Column", "Grid"].includes(el.type)) continue;
    const component = (catalog.data.components as Record<string, { props: { safeParse: (value: unknown) => { success: boolean } } }>)[el.type];
    if (!component) return false;
    if (!component.props.safeParse(el.props ?? {}).success) return false;
  }
  return typeof s.root === "string" && s.root in s.elements;
}

/** Removes raw spec JSON from text and leaves only readable prose plus a fallback line. */
export function readableSpecFallback(text: string): string {
  const stripped = text.replace(/```spec[\s\S]*?```/gi, "\n\nThis visual answer could not be displayed. Try asking again.\n\n");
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
    const rest = { ...el };
    delete rest.watch;
    delete rest.on;
    const press = el.on?.press;
    const keep = el.type === "Button" && press && !Array.isArray(press) && press.action === "submit";
    elements[id] = keep ? { ...rest, on: { press: { action: "submit" } } } : rest;
  }
  return { ...spec, elements };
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
