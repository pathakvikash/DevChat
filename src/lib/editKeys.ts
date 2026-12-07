/** Keys in the inline message editor: Enter saves, Shift+Enter is a newline, Esc cancels. Enter while an IME composes a word is not a save. */
export function editKeyAction(e: { key: string; shiftKey: boolean; isComposing?: boolean }): "save" | "cancel" | null {
  if (e.isComposing) return null;
  if (e.key === "Enter" && !e.shiftKey) return "save";
  if (e.key === "Escape") return "cancel";
  return null;
}
