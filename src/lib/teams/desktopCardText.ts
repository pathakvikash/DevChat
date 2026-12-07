// What a desktop approval card says in plain words. Pure, so the card and its test share it.

const norm = (t: string) => t.replace(/\s+/g, " ").trim();

export type DesktopCardInfo = { origin?: string; role?: string; name?: string };

/** The page's address as a person reads it: no https://. */
export const shortOrigin = (o?: string) => (o ? o.replace(/^https:\/\//, "") : "a page whose address is not known");

/**
 * The action as a sentence ("Click “Buy now” on shop.example.com"), built from the name the page shows (what the server read from the
 * snapshot), and `renamed`: the model's own name for the element when it differs from the page's, so the card can show both.
 */
export function desktopCardText(toolName: string, input: unknown, desktop: DesktopCardInfo): { sentence: string; renamed?: string } {
  const i = (input ?? {}) as { name?: unknown; text?: unknown; submit?: unknown; key?: unknown; x?: unknown; y?: unknown };
  const modelName = typeof i.name === "string" ? i.name : undefined;
  const shown = desktop.name ?? modelName ?? "element";
  const where = shortOrigin(desktop.origin);
  const typed = typeof i.text === "string" ? (i.text.length > 60 ? `${i.text.slice(0, 60)}…` : i.text) : "";
  const sentence =
    toolName === "desktop_click" ? `Click “${shown}” on ${where}`
    : toolName === "desktop_type" ? `Type “${typed}” into “${shown}” on ${where}${i.submit === true ? ", then send the form" : ""}`
    : toolName === "desktop_press" ? `Press ${String(i.key ?? "a key")} on ${where}`
    : toolName === "desktop_click_xy" ? `Click at ${String(i.x)}, ${String(i.y)} on ${where}`
    : "";
  const renamed = desktop.name !== undefined && modelName !== undefined && norm(modelName) !== norm(desktop.name) ? modelName : undefined;
  return { sentence, renamed };
}
