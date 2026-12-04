"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BookOpen, Briefcase, FolderKanban, Lock, Receipt, Table2, Users } from "lucide-react";
import FeatureCard, { type Accent } from "@/app/components/FeatureCard";
import { useToast } from "@/app/components/Toast";
import type { Column } from "@/lib/workflows/tables";
import AppShell, { SidebarToggleButton } from "@/app/components/AppShell";
import { kindsText } from "@/lib/workflows/privacy";
import { getRelativeTime } from "@/app/components/MessageActions";

interface Row {
  id: string;
  name: string;
  rowCount: number;
  private: boolean;
  privateKinds: string[];
  updatedAt: string;
}

const col = (key: string, label: string, type: Column["type"] = "text"): Column => ({ key, label, type });

const STARTERS: { name: string; description: string; icon: ReactNode; accent: Accent; columns: Column[]; statuses: string[] }[] = [
  { name: "Blank table", description: "Start empty and add your own columns.", icon: <Table2 size={20} />, accent: "cyan", columns: [], statuses: [] },
  { name: "Expense tracker", description: "Date, what you bought, the amount and a category.", icon: <Receipt size={20} />, accent: "emerald", columns: [col("date", "Date", "date"), col("item", "Item"), col("amount", "Amount", "number"), col("category", "Category")], statuses: ["new", "paid"] },
  { name: "Reading list", description: "Articles and books to get through, with a link and notes.", icon: <BookOpen size={20} />, accent: "violet", columns: [col("title", "Title"), col("url", "Link", "url"), col("notes", "Notes", "longtext")], statuses: ["to read", "reading", "done"] },
  { name: "Job applications", description: "Roles you applied for, where, and how it went.", icon: <Briefcase size={20} />, accent: "blue", columns: [col("company", "Company"), col("role", "Role"), col("url", "Posting", "url"), col("applied", "Applied on", "date")], statuses: ["to apply", "applied", "interview", "offer", "rejected"] },
  { name: "Contacts", description: "People you know: name, company, email and notes.", icon: <Users size={20} />, accent: "rose", columns: [col("name", "Name"), col("company", "Company"), col("email", "Email"), col("notes", "Notes", "longtext")], statuses: ["new", "in touch"] },
  { name: "Project tasks", description: "What needs doing, who owns it and when it is due.", icon: <FolderKanban size={20} />, accent: "amber", columns: [col("task", "Task"), col("owner", "Owner"), col("due", "Due", "date")], statuses: ["todo", "doing", "done"] },
];

export default function TablesPage() {
  const router = useRouter();
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    let stop = false;
    fetch("/api/tables")
      .then((res) => (res.ok ? res.json() : []))
      .then((list) => !stop && setRows(list))
      .catch(() => !stop && setRows([]));
    return () => {
      stop = true;
    };
  }, []);

  /** Creates the table (a numbered name if you already have one), then sets its starter columns. */
  async function start(st: (typeof STARTERS)[number]) {
    for (let n = 1; n <= 20; n++) {
      const res = await fetch("/api/tables", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: n === 1 ? st.name : `${st.name} ${n}`, statuses: st.statuses }) });
      if (res.status === 409) continue;
      if (!res.ok) return toast("Couldn't create the table. Try again.", "error");
      const { id } = await res.json();
      if (st.columns.length) {
        const patch = await fetch(`/api/tables/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ columns: st.columns }) });
        if (!patch.ok) toast("The table was created without its starter columns.", "error");
      }
      return router.push(`/tables/${id}`);
    }
    toast("You already have many tables with that name. Rename one first.", "error");
  }

  return (
    <AppShell>
      <main className="min-h-full p-4 text-[var(--foreground)] sm:p-8">
        <div className="mx-auto max-w-4xl">
          <div className="mb-2 flex items-center gap-3">
            <SidebarToggleButton />
            <Table2 size={28} className="shrink-0 text-emerald-400" aria-hidden="true" />
            <h1 className="text-xl font-bold sm:text-2xl md:text-3xl">Tables</h1>
          </div>
          <p className="mb-6 text-sm text-zinc-400">Rows your workflows save, with a status you can change. Open a table to export it as CSV.</p>

          <section aria-labelledby="start-heading" className="mb-8">
            <h2 id="start-heading" className="mb-3 text-sm font-semibold text-zinc-300">Start a table</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {STARTERS.map((st) => (
                <li key={st.name}>
                  <FeatureCard title={st.name} description={st.description} icon={st.icon} accent={st.accent} onClick={() => void start(st)} />
                </li>
              ))}
            </ul>
          </section>

          <h2 className="mb-3 text-sm font-semibold text-zinc-300">Your tables</h2>

          {rows === null ? (
            <p className="text-sm text-zinc-400">Loading…</p>
          ) : rows.length === 0 ? (
            <p className="text-sm text-zinc-400">Nothing here yet. Pick a starter above, or let a workflow&apos;s Save to table card create one.</p>
          ) : (
            <ul className="space-y-3">
              {rows.map((r) => (
                <li key={r.id} className="glass-card flex flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--glass-radius-lg)] p-4">
                  <div className="min-w-0 flex-1 basis-48">
                    <Link href={`/tables/${r.id}`} className="focus-ring block truncate rounded-sm text-sm font-medium text-zinc-200 hover:underline">
                      {r.name}
                    </Link>
                    {r.private && (
                      <p className="mt-1 flex items-start gap-1.5 text-xs text-zinc-300">
                        <span className="glass inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-medium">
                          <Lock size={11} aria-hidden="true" /> Private
                        </span>
                        <span>{`Filled from ${kindsText(r.privateKinds)}. Workflows can't send what is in it to the web.`}</span>
                      </p>
                    )}
                  </div>
                  <span className="text-xs text-zinc-400">
                    {r.rowCount.toLocaleString("en-US")} {r.rowCount === 1 ? "row" : "rows"}
                  </span>
                  <span className="text-xs text-zinc-400">{getRelativeTime(r.updatedAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </main>
    </AppShell>
  );
}
