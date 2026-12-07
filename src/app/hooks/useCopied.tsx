"use client";

import { useEffect, useMemo, useState } from "react";
import { createCopier } from "@/lib/copyFeedback";
import { useToast } from "@/app/components/Toast";

/** One behaviour for every copy button: `copied` is true for ~1.5 s after a successful copy; a failure shows an error toast.
 *  Swap the icon/label on `copied` and render <CopiedStatus copied={copied} /> so screen readers hear it. */
export function useCopied() {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const copier = useMemo(() => createCopier({ onChange: setCopied, onError: () => toast("Couldn't copy", "error") }), [toast]);
  useEffect(() => copier.stop, [copier]);
  return { copied, copy: copier.copy };
}

export function CopiedStatus({ copied }: { copied: boolean }) {
  return (
    <span role="status" aria-live="polite" className="sr-only">
      {copied ? "Copied" : ""}
    </span>
  );
}
