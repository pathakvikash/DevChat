"use client";

import { BrandIcon } from "@/app/components/BrandIcon";
import { useEffect, useState } from "react";
import Link from "next/link";
import { AppWindow, Cable, ChevronDown, ChevronUp, FileSpreadsheet, FolderOpen, Puzzle } from "lucide-react";
import GoogleConnection from "@/app/components/GoogleConnection";
import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import GoogleSheetsSection from "@/app/settings/_sections/GoogleSheetsSection";
import FoldersSection from "@/app/settings/_sections/FoldersSection";

interface ConnectorCounts {
  apps: number | null;
  mcp: number | null;
  appsError: boolean;
  mcpError: boolean;
}

function ConnectorCard({
  name,
  status,
  href,
  action,
  icon: Icon,
  brand,
  expanded,
  onToggle,
  children,
}: {
  name: string;
  status: React.ReactNode;
  href?: string;
  action?: string;
  icon: typeof AppWindow;
  brand?: string;
  expanded?: boolean;
  onToggle?: () => void;
  children?: React.ReactNode;
}) {
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-4">
    <div className="flex items-center gap-3">
      <BrandIcon brand={brand ?? ""} size={20} fallback={<Icon size={20} aria-hidden className="shrink-0 text-zinc-400" />} />
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold">{name}</h2>
        <div className="truncate text-sm text-zinc-400">{status}</div>
      </div>
      {href ? <Link href={href} className="focus-ring shrink-0 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm glass-button text-zinc-200">{action}</Link> : <button type="button" onClick={onToggle} aria-expanded={expanded} className="focus-ring flex shrink-0 items-center gap-1 rounded-[var(--glass-radius-md)] px-3 py-2 text-sm glass-button text-zinc-200">{expanded ? "Close" : "Manage"}{expanded ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}</button>}
    </div>
    {expanded && <div className="mt-4 border-t border-[var(--glass-border)] pt-4">{children}</div>}
  </section>;
}

export default function ConnectorsSettingsPage() {
  const [counts, setCounts] = useState<ConnectorCounts>({ apps: null, mcp: null, appsError: false, mcpError: false });
  const [expanded, setExpanded] = useState<"sheets" | "folders" | null>(null);

  useEffect(() => {
    let active = true;
    async function loadCount(url: string, key: "apps" | "mcp") {
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Request failed (${response.status})`);
        const data: unknown = await response.json();
        const rows = Array.isArray(data) ? data : key === "apps" && data && typeof data === "object" && "apps" in data && Array.isArray(data.apps) ? data.apps : null;
        if (!rows) throw new Error("Unexpected connector response");
        if (active) setCounts((current) => ({ ...current, [key]: rows.length, [`${key}Error`]: false }));
      } catch (error) {
        console.error(`Failed to load ${key} connector count:`, error);
        if (active) setCounts((current) => ({ ...current, [`${key}Error`]: true }));
      }
    }
    void loadCount("/api/apps", "apps");
    void loadCount("/api/mcp/servers", "mcp");
    return () => { active = false; };
  }, []);

  const toggle = (target: "sheets" | "folders") => setExpanded((current) => current === target ? null : target);
  const appsStatus = counts.appsError ? "Couldn't load app status" : counts.apps === null ? "Checking apps…" : `${counts.apps} app${counts.apps === 1 ? "" : "s"} registered`;
  const mcpStatus = counts.mcpError ? "Couldn't load server status" : counts.mcp === null ? "Checking MCP servers…" : counts.mcp === 0 ? "No MCP servers connected" : `${counts.mcp} MCP server${counts.mcp === 1 ? "" : "s"} configured`;

  return <main className="max-w-4xl">
    <SettingsPageHeader title="Connectors" description="Manage apps, services and folders connected to Orrery." />
    <div className="space-y-3">
      <ConnectorCard name="Apps" status={appsStatus} href="/settings/apps" action="Manage" icon={AppWindow} />
      <ConnectorCard name="MCP Servers" status={mcpStatus} href="/settings/mcp" action="Manage" icon={Cable} />
      <ConnectorCard name="Google Sheets" status={expanded === "sheets" ? "Manage the Google Sheets connection" : <GoogleConnection compact showSettingsLink={false} returnTo="/settings/connectors" />} icon={FileSpreadsheet} brand="googlesheets" expanded={expanded === "sheets"} onToggle={() => toggle("sheets")}>
        <GoogleSheetsSection />
      </ConnectorCard>
      <ConnectorCard name="Folders" status="Choose which folders models can access" icon={FolderOpen} expanded={expanded === "folders"} onToggle={() => toggle("folders")}>
        <section>
          <h2 className="mb-1 text-base font-semibold">Model-access folders</h2>
          <p className="mb-3 text-sm text-zinc-400">Folders models may read or edit in Agent mode. Folders Claude Code has used are included automatically.</p>
          <FoldersSection />
        </section>
      </ConnectorCard>
      <ConnectorCard name="Browser extension" status="Install and update Orrery for Chrome or Edge" href="/settings/extension" action="Details" icon={Puzzle} brand="googlechrome" />
    </div>
  </main>;
}
