import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import PersonalizationSection from "@/app/settings/_sections/PersonalizationSection";
import ThemeSection from "@/app/settings/_sections/ThemeSection";

export default function SettingsPage() {
  return <main className="max-w-4xl">
    <SettingsPageHeader title="General" description="Manage your profile and account-level setup." />
    <div className="space-y-6"><PersonalizationSection /><ThemeSection /></div>
  </main>;
}
