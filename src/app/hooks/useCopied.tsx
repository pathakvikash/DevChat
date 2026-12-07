"use client";

import { useEffect, useMemo, useState } from "react";
import { createCopier } from "@/lib/copyFeedback";
import { useToast } from "@/app/components/Toast";

/** One polite live region for the page: a screen reader hears "Copied" without the word being added to the button's own text. */
function announce(text: string) {
  let el = document.getElementById("copy-announcer");
  if (!el) {
    el = document.createElement("div");
    el.id = "copy-announcer";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    el.className = "sr-only";
    document.body.appendChild(el);
  }
  const live = el;
  live.textContent = "";
  setTimeout(() => (live.textContent = text), 50);
}

/** One behaviour for every copy button: `copied` is true for ~1.5 s after a successful copy (swap the icon and label on it);
 *  a failure shows an error toast. */
export function useCopied() {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const copier = useMemo(
    () =>
      createCopier({
        onChange: (v) => {
          setCopied(v);
          if (v) announce("Copied");
        },
        onError: () => toast("Couldn't copy", "error"),
      }),
    [toast],
  );
  useEffect(() => copier.stop, [copier]);
  return { copied, copy: copier.copy };
}
