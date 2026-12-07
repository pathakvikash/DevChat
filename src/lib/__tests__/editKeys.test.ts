import { describe, expect, it } from "vitest";
import { editKeyAction } from "@/lib/editKeys";

describe("editKeyAction", () => {
  it("Enter saves, Shift+Enter does not", () => {
    expect(editKeyAction({ key: "Enter", shiftKey: false })).toBe("save");
    expect(editKeyAction({ key: "Enter", shiftKey: true })).toBeNull();
  });
  it("Escape cancels", () => {
    expect(editKeyAction({ key: "Escape", shiftKey: false })).toBe("cancel");
  });
  it("ignores other keys and IME composition", () => {
    expect(editKeyAction({ key: "a", shiftKey: false })).toBeNull();
    expect(editKeyAction({ key: "Enter", shiftKey: false, isComposing: true })).toBeNull();
    expect(editKeyAction({ key: "Enter", shiftKey: false, keyCode: 229 })).toBeNull(); // Safari IME confirm
  });
});
