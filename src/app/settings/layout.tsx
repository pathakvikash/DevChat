"use client";

import { Suspense } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import AppShell from "@/app/components/AppShell";
import { SettingsProvider } from "@/app/settings/_sections/SettingsContext";

const PAGES = [
  { title: "General", href: "/settings" },
  { title: "Preferences", href: "/settings/preferences" },
  { title: "AI settings", href: "/settings/ai" },
  { title: "Connectors", href: "/settings/connectors" },
  { title: "Browser extension", href: "/settings/extension" },
  { title: "Usage", href: "/settings/usage" },
  { title: "Account", href: "/settings/account" },
] as const;

function SettingsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const embed = searchParams.get("embed") === "1";
  const activeHref = pathname === "/settings/apps" || pathname === "/settings/mcp"
    ? "/settings/connectors"
    : pathname;
  const content = (
    <div className="min-h-full p-4 sm:p-8 text-[var(--foreground)]">
      <div className="mx-auto flex max-w-[1500px] flex-col gap-6 md:flex-row md:gap-8">
        {!embed && <nav aria-label="Settings" className="min-w-0 md:w-52 md:shrink-0">
          <div className="hidden space-y-1 md:flex md:flex-col">
            {PAGES.map((page) => <Link key={page.href} href={page.href} aria-current={activeHref === page.href ? "page" : undefined} className={`focus-ring rounded-[var(--glass-radius-md)] px-3 py-2.5 text-sm transition ${activeHref === page.href ? "glass-button-primary text-white" : "text-zinc-400 hover:bg-[var(--glass-bg-hover)] hover:text-[var(--foreground)]"}`}>{page.title}</Link>)}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-1 md:hidden">
            {PAGES.map((page) => <Link key={page.href} href={page.href} aria-current={activeHref === page.href ? "page" : undefined} className={`focus-ring shrink-0 whitespace-nowrap rounded-[var(--glass-radius-md)] px-3 py-2 text-sm transition ${activeHref === page.href ? "glass-button-primary text-white" : "glass-button text-zinc-400"}`}>{page.title}</Link>)}
          </div>
        </nav>}
        <div className="min-w-0 flex-1">{children}</div>
      </div>
    </div>
  );
  return embed ? content : <AppShell>{content}</AppShell>;
}

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <SettingsProvider>
      <Suspense fallback={<div className="min-h-screen bg-[var(--background)]" />}>
        <SettingsShell>{children}</SettingsShell>
      </Suspense>
    </SettingsProvider>
  );
}
