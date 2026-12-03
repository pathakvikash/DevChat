"use client";

import { useEffect } from "react";
import { User, Settings, LogOut, Cable, AppWindow, Puzzle } from "lucide-react";
import Link from "next/link";
import { useSession, signOut } from "next-auth/react";
import CenteredDialog from "@/app/components/ui/CenteredDialog";
import ThemeToggle from "@/app/components/ThemeToggle";

const LINKS = [
  { label: "Settings", icon: Settings, href: "/settings" },
  { label: "Browser extension", icon: Puzzle, href: "/settings/extension" },
  { label: "Apps", icon: AppWindow, href: "/settings/apps" },
  { label: "MCP servers", icon: Cable, href: "/settings/mcp" },
];

const rowCls = "focus-ring flex w-full items-center gap-2.5 rounded-[var(--glass-radius-sm)] px-2.5 py-2 text-left text-sm text-zinc-300 transition hover:bg-[var(--glass-bg-hover)] hover:text-zinc-100";

/** The name menu: who you are, theme, and links to the settings pages. It holds no settings of its own. */
export default function ProfileDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { data: session } = useSession();

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, onClose]);

  return (
    <CenteredDialog isOpen={isOpen} onClose={onClose} widthClass="max-w-xs" paddingClass="p-3" label="Profile">
      <div className="flex items-center gap-3 px-2 py-2">
        {session?.user?.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={session.user.image} alt="" className="size-10 rounded-full shrink-0" />
        ) : (
          <div className="size-10 rounded-full glass-surface flex items-center justify-center shrink-0">
            <User size={20} className="text-zinc-400" />
          </div>
        )}
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold text-zinc-200">{session?.user?.name || "Signed in"}</p>
          <p className="truncate text-xs text-zinc-500">{session?.user?.email}</p>
        </div>
      </div>
      <div className="px-2 py-2"><ThemeToggle /></div>
      <nav aria-label="Account menu" className="mt-1 space-y-0.5 border-t border-[var(--glass-border)] pt-2">
        {LINKS.map(({ label, icon: Icon, href }) => (
          <Link key={href} href={href} onClick={onClose} className={rowCls}><Icon size={15} />{label}</Link>
        ))}
        <button type="button" onClick={() => signOut({ callbackUrl: "/login" })} className={rowCls}><LogOut size={15} />Sign out</button>
      </nav>
    </CenteredDialog>
  );
}
