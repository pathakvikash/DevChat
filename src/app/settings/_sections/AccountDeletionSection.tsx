"use client";

import { useState } from "react";
import { signOut, useSession } from "next-auth/react";
import { Trash2 } from "lucide-react";

export default function AccountDeletionSection() {
  const { data: session } = useSession();
  const email = session?.user?.email ?? "";
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const confirmed = !!email && confirmation.trim().toLowerCase() === email.toLowerCase();
  async function deleteAccount() {
    if (!confirmed || deleting) return;
    setDeleting(true);
    setError(null);
    try {
      const response = await fetch("/api/account", { method: "DELETE" });
      if (!response.ok) throw new Error(((await response.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${response.status})`);
      await signOut({ redirect: false });
      window.location.assign("/");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete the account.");
      setDeleting(false);
    }
  }
  return <section className="glass-card rounded-[var(--glass-radius-xl)] border border-red-900/60 p-6">
    <h2 className="mb-2 text-xl font-bold text-red-400">Delete account</h2>
    <p className="mb-4 text-sm text-zinc-400">Permanently delete your account and its data. This cannot be undone. Other devices stay signed in until their session expires. Type your email address to confirm.</p>
    <label htmlFor="delete-account-email" className="mb-1 block text-sm font-medium text-zinc-300">Your email</label>
    <input id="delete-account-email" type="email" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="email" className="mb-3 w-full max-w-md glass-input rounded-[var(--glass-radius-md)] px-3 py-2 text-sm" />
    <button type="button" onClick={() => void deleteAccount()} disabled={!confirmed || deleting} className="focus-ring flex items-center gap-2 rounded-[var(--glass-radius-md)] px-4 py-2 glass-button-danger text-red-400 disabled:cursor-not-allowed disabled:opacity-50"><Trash2 size={16} aria-hidden />{deleting ? "Deleting account…" : "Delete account"}</button>
    {error && <p className="mt-3 text-sm text-red-400" role="alert">{error}</p>}
  </section>;
}
