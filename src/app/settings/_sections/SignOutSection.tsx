"use client";

import { LogOut } from "lucide-react";
import { signOut } from "next-auth/react";

export default function SignOutSection() {
  return (
    <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
      <h2 className="mb-3 text-xl font-bold">Sign out</h2>
      <button type="button" onClick={() => signOut({ callbackUrl: "/login" })} className="focus-ring inline-flex items-center gap-2 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm glass-button text-zinc-300"><LogOut size={15} />Sign out</button>
    </section>
  );
}
