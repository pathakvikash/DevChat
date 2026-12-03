import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import DangerZoneSection from "@/app/settings/_sections/DangerZoneSection";
import SignOutSection from "@/app/settings/_sections/SignOutSection";
import AccountDeletionSection from "@/app/settings/_sections/AccountDeletionSection";

export default function AccountSettingsPage() {
  return <main className="max-w-4xl">
    <SettingsPageHeader title="Account" description="Irreversible actions for your Orrery data and account." />
    <div className="space-y-6">
      <SignOutSection />
      <DangerZoneSection />
      <div className="border-t border-red-900/60 pt-6"><AccountDeletionSection /></div>
    </div>
  </main>;
}
