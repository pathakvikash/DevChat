"use client";

import { useEffect, useMemo, useState } from "react";
import { createCopier } from "@/lib/copyFeedback";
import { useToast } from "@/app/components/Toast";

/** The page's one polite live region (mounted by ToastProvider): a screen reader hears "Copied" without the word being added to the button's own text. */
function announce(text: string) {
  const live = document.getElementById("copy-announcer");
  if (!live) return;
  live.textContent = "";
  setTimeout(() => (live.textContent = text), 50);
  setTimeout(() => (live.textContent = ""), 1500);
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
