/** Keys in the inline message editor: Enter saves, Shift+Enter is a newline, Esc cancels. Enter while an IME composes a word is not a save. */
export function editKeyAction(e: { key: string; shiftKey: boolean; isComposing?: boolean; keyCode?: number }): "save" | "cancel" | null {
  if (e.isComposing || e.keyCode === 229) return null; // 229: Safari reports the IME confirm key this way
  if (e.key === "Enter" && !e.shiftKey) return "save";
  if (e.key === "Escape") return "cancel";
  return null;
}
