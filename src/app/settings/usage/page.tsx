import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import UsageStatisticsSection from "@/app/settings/_sections/UsageStatisticsSection";
import DatasetExportSection from "@/app/settings/_sections/DatasetExportSection";

export default function UsageSettingsPage() {
  return <main className="max-w-4xl">
    <SettingsPageHeader title="Usage" description="Review activity and export rated conversations for training." />
    <div className="space-y-6"><UsageStatisticsSection /><DatasetExportSection /></div>
  </main>;
}
