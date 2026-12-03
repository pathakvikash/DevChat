import Link from "next/link";
import { Cable } from "lucide-react";

export default function McpSummarySection() {
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="mb-1 text-xl font-bold">MCP Servers</h2><p className="text-sm text-zinc-400">Connect external tools via the Model Context Protocol.</p></div>
      <Link href="/settings/mcp" className="flex items-center gap-2 px-4 py-2 glass-button-primary text-white rounded-[var(--glass-radius-md)]"><Cable size={18} />Manage</Link>
    </div>
  </section>;
}
