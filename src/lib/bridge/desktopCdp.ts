import { FACTS_FN, FOCUSED_FN, SNAPSHOT_SCRIPT, WITHIN_FN, type RawElement, type RawSnapshot } from "./desktopSnapshot";

// How the bridge sees and touches page elements without trusting the page.
//  - Every script runs in an isolated world made with Page.createIsolatedWorld: it shares the DOM but has its own JS
//    globals and DOM wrappers, so page code cannot override getAttribute, Map, getComputedStyle and the like for it.
//  - Nothing is stored in the page: a ref is an index into a Map<ref, backendNodeId> that lives here, in Node.
//  - A click is aimed with DOM.getContentQuads, the mouse is moved there, the page gets SETTLE_MS to react, and only then is it hit-tested with DOM.getNodeForLocation
//    (the browser's own answer for "what is under this point", overlays included; page coordinates, the quads are viewport ones)
//    and its name and risk re-read; it is pressed only if the target, or something inside it, is still on top. Moving first matters: a page can react to mouseover.
//  - A ref dies when the main frame's loaderId changes, i.e. on any navigation that makes a new document.

type Send = (method: string, params?: Record<string, unknown>) => Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Cdp = { send: Send };

type World = { ctx: number; loaderId: string; nodes: Map<string, number> };
type Prop = { name: string; value?: { value?: unknown; objectId?: string } };

const GROUP = "orrery";
/** How long the page gets to react to the mouse arriving (a timer or animation frame) before the click is re-checked. */
export const SETTLE_MS = 150;

export function createElementApi(cdp: Cdp, mouse: { move(x: number, y: number): Promise<void>; down(): Promise<void>; up(): Promise<void> }) {
  const send = cdp.send;
  let world: World | null = null;

  const frame = async () => (await send("Page.getFrameTree")).frameTree.frame as { id: string; loaderId: string };
  /** The world of the current document, or null once the page navigated away from the one the refs came from. */
  async function live(): Promise<World | null> {
    if (!world) return null;
    if ((await frame()).loaderId !== world.loaderId) world = null;
    return world;
  }
  const props = async (objectId: string) => ((await send("Runtime.getProperties", { objectId, ownProperties: true })).result as Prop[]);
  const call = async <T>(objectId: string, fn: string, args: string[] = []): Promise<T | null> => {
    const r = await send("Runtime.callFunctionOn", { objectId, functionDeclaration: fn, arguments: args.map((a) => ({ objectId: a })), returnByValue: true });
    return r.exceptionDetails ? null : (r.result.value as T);
  };
  const release = () => send("Runtime.releaseObjectGroup", { objectGroup: GROUP }).catch(() => {});
  const resolve = async (backendNodeId: number, ctx: number) => (await send("DOM.resolveNode", { backendNodeId, executionContextId: ctx, objectGroup: GROUP })).object.objectId as string;

  /** The element behind a ref, as an object in our world; null when the ref is unknown or its page is gone. */
  async function open(ref: string) {
    const w = await live();
    const backendNodeId = w?.nodes.get(ref);
    if (!w || !backendNodeId) return null;
    try {
      return { w, backendNodeId, objectId: await resolve(backendNodeId, w.ctx) };
    } catch {
      return null; // the node was removed
    }
  }

  /** The centre of the element's first real box, when the browser says the element (or something inside it) is on top there. */
  async function aim(o: { w: World; backendNodeId: number; objectId: string }): Promise<{ x: number; y: number } | null> {
    const quads = (await send("DOM.getContentQuads", { backendNodeId: o.backendNodeId })).quads as number[][];
    const q = quads.find((c) => Math.abs(shoelace(c)) > 1);
    if (!q) return null;
    const x = (q[0] + q[2] + q[4] + q[6]) / 4;
    const y = (q[1] + q[3] + q[5] + q[7]) / 4;
    // The quads are viewport coordinates but getNodeForLocation wants page coordinates: add the scroll offset.
    const { cssVisualViewport: vv } = await send("Page.getLayoutMetrics");
    const hit = (await send("DOM.getNodeForLocation", { x: Math.round(x + vv.pageX), y: Math.round(y + vv.pageY) })).backendNodeId as number | undefined;
    if (!hit || !(await call<boolean>(await resolve(hit, o.w.ctx), WITHIN_FN, [o.objectId]))) return null;
    return { x, y };
  }

  return {
    async snapshot(): Promise<RawSnapshot> {
      const f = await frame();
      const w = await live();
      const ctx = w?.ctx ?? ((await send("Page.createIsolatedWorld", { frameId: f.id, worldName: "orrery" })).executionContextId as number);
      try {
        const ev = await send("Runtime.evaluate", { expression: SNAPSHOT_SCRIPT, contextId: ctx, objectGroup: GROUP });
        if (ev.exceptionDetails) throw new Error("The page could not be read; take a fresh snapshot.");
        const top = await props(ev.result.objectId);
        const meta = JSON.parse(String(top.find((p) => p.name === "meta")?.value?.value)) as RawSnapshot;
        const list = (await props(top.find((p) => p.name === "nodes")!.value!.objectId!)).filter((p) => /^\d+$/.test(p.name)).sort((a, b) => Number(a.name) - Number(b.name));
        const ids = await Promise.all(list.map(async (p) => (await send("DOM.describeNode", { objectId: p.value!.objectId })).node.backendNodeId as number));
        world = { ctx, loaderId: f.loaderId, nodes: new Map(ids.map((id, i) => [`e${i + 1}`, id])) };
        return meta;
      } finally {
        await release();
      }
    },

    /** The element's live facts (name included, by the snapshot's own function), or null when the ref no longer resolves. */
    async inspect(ref: string): Promise<RawElement | null> {
      try {
        const o = await open(ref);
        const facts = o && (await call<Omit<RawElement, "ref">>(o.objectId, FACTS_FN));
        return facts ? { ref, ...facts } : null;
      } finally {
        await release();
      }
    },

    /**
     * Scrolls the element in, moves the mouse onto its centre, and only then checks (again, because moving the mouse can make a page
     * react) that it is what is on top there and that `verify` still accepts its live facts; then presses and releases.
     * False means do not trust the page, and nothing was pressed.
     */
    async click(ref: string, verify?: (el: RawElement) => boolean): Promise<boolean> {
      try {
        const o = await open(ref);
        if (!o) return false;
        await send("DOM.scrollIntoViewIfNeeded", { backendNodeId: o.backendNodeId });
        const at = await aim(o);
        if (!at) return false;
        await mouse.move(at.x, at.y);
        await new Promise((r) => setTimeout(r, SETTLE_MS));
        const again = await aim(o);
        if (!again || Math.abs(again.x - at.x) > 1 || Math.abs(again.y - at.y) > 1) return false;
        const facts = await call<Omit<RawElement, "ref">>(o.objectId, FACTS_FN);
        if (!facts || (verify && !verify({ ref, ...facts }))) return false;
        await mouse.down();
        await mouse.up();
        return true;
      } catch {
        return false;
      } finally {
        await release();
      }
    },

    /** Focuses the element (and selects its text); false when the focus did not land on it. */
    async focus(ref: string): Promise<boolean> {
      try {
        const o = await open(ref);
        if (!o) return false;
        await send("DOM.focus", { backendNodeId: o.backendNodeId });
        return (await call<boolean>(o.objectId, FOCUSED_FN)) === true;
      } catch {
        return false;
      } finally {
        await release();
      }
    },
  };
}

const shoelace = (c: number[]) => (c[0] * c[3] - c[2] * c[1] + c[2] * c[5] - c[4] * c[3] + c[4] * c[7] - c[6] * c[5] + c[6] * c[1] - c[0] * c[7]) / 2;
export type ElementApi = ReturnType<typeof createElementApi>;
