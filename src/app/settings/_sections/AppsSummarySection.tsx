import Link from "next/link";
import { AppWindow } from "lucide-react";

export default function AppsSummarySection() {
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="mb-1 text-xl font-bold">Apps</h2><p className="text-sm text-zinc-400">Sibling apps whose tools chats can use and that open from the sidebar.</p></div>
      <Link href="/settings/apps" className="flex items-center gap-2 px-4 py-2 glass-button-primary text-white rounded-[var(--glass-radius-md)]"><AppWindow size={18} />Open apps setup</Link>
    </div>
  </section>;
}
