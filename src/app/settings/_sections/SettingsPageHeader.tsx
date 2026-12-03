"use client";

import { useSearchParams } from "next/navigation";
import { SidebarToggleButton } from "@/app/components/AppShell";

export default function SettingsPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  const searchParams = useSearchParams();
  return (
    <header className="mb-7 flex flex-wrap items-start justify-between gap-4">
      <div className="flex min-w-0 items-start gap-3">
        {searchParams.get("embed") !== "1" && <SidebarToggleButton />}
        <div>
          <h1 className="text-xl font-bold sm:text-2xl md:text-3xl">{title}</h1>
          <p className="mt-1 text-sm text-zinc-400">{description}</p>
        </div>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
