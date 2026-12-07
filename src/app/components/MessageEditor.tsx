"use client";

import { useEffect, useRef } from "react";
import { Check, X } from "lucide-react";
import { editKeyAction } from "@/lib/editKeys";

// Same wrapping as the message text it replaces, so the bubble keeps its size.
const TEXT = "whitespace-pre-wrap wrap-break-word break-all";

/** The message text, editable in place. A hidden copy of the text sizes the box (it grows with the text and
 *  matches the normal message exactly); the textarea sits on top of it. */
export default function MessageEditor({
  value,
  onChange,
  onSave,
  onCancel,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  onSave: () => void;
  onCancel: () => void;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const ta = ref.current;
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
  }, []);
  return (
    <div className="relative">
      <div aria-hidden="true" className={`invisible ${TEXT}`}>
        {value}
        {"​"}
      </div>
      <textarea
        ref={ref}
        value={value}
        aria-label="Edit message"
        placeholder="Edit your message..."
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          const action = editKeyAction({ key: e.key, shiftKey: e.shiftKey, isComposing: e.nativeEvent.isComposing });
          if (!action) return;
          e.preventDefault();
          if (action === "save") onSave();
          else onCancel();
        }}
        className={`absolute inset-0 m-0 block h-full w-full resize-none overflow-hidden border-0 bg-transparent p-0 text-inherit caret-white outline-none placeholder:text-white/50 ${TEXT}`}
        style={{ font: "inherit", lineHeight: "inherit" }}
      />
    </div>
  );
}

const BTN = "inline-flex items-center gap-1 px-2 py-1 text-xs glass-button rounded-[var(--glass-radius-sm)] transition disabled:opacity-50";

/** Save and Cancel, where the action row is. The keys are in the titles, not in a hint line. */
export function EditActions({ onSave, onCancel, saving }: { onSave: () => void; onCancel: () => void; saving: boolean }) {
  return (
    <div className="mt-1.5 flex items-center justify-end gap-1">
      <button type="button" onClick={onSave} disabled={saving} title="Save (Enter)" className={`${BTN} text-zinc-100 hover:text-white`}>
        <Check size={12} />
        {saving ? "Saving…" : "Save"}
      </button>
      <button type="button" onClick={onCancel} disabled={saving} title="Cancel (Esc)" className={`${BTN} text-zinc-400 hover:text-zinc-100`}>
        <X size={12} />
        Cancel
      </button>
    </div>
  );
}
