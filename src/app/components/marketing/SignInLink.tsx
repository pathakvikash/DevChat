"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

/** A link to /login that first notes which public page the visitor came from (`orrery:signup-from`), first-party only. */
export default function SignInLink(props: Omit<ComponentProps<typeof Link>, "href">) {
  return (
    <Link
      {...props}
      href="/login"
      onClick={() => {
        try {
          sessionStorage.setItem("orrery:signup-from", window.location.pathname);
        } catch {}
      }}
    />
  );
}
