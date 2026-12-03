import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import AppsSummarySection from "@/app/settings/_sections/AppsSummarySection";
import McpSummarySection from "@/app/settings/_sections/McpSummarySection";
import GoogleSheetsSection from "@/app/settings/_sections/GoogleSheetsSection";
import FoldersSection from "@/app/settings/_sections/FoldersSection";

export default function ConnectionsSettingsPage() {
  return <main className="max-w-4xl">
    <SettingsPageHeader title="Connections" description="Manage the apps, tools, cloud services and folders connected to Orrery." />
    <div className="space-y-6">
      <AppsSummarySection />
      <McpSummarySection />
      <GoogleSheetsSection />
      <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
        <h2 className="mb-1 text-xl font-bold">Folders</h2>
        <p className="mb-3 text-sm text-zinc-400">Folders models may read (or edit in Agent mode). Folders Claude Code has worked in are included automatically.</p>
        <FoldersSection />
      </section>
    </div>
  </main>;
}
