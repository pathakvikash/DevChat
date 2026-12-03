import SelectionActionsSection from "@/app/settings/_sections/SelectionActionsSection";
import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import PreferencesSection from "@/app/settings/_sections/PreferencesSection";

export default function PreferencesSettingsPage() {
  return <main className="max-w-4xl">
    <SettingsPageHeader title="Preferences" description="Choose how Orrery behaves in your chats and when you work with selected text." />
    <div className="space-y-6"><PreferencesSection /><SelectionActionsSection /></div>
  </main>;
}
