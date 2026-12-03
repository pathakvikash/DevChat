import SettingsPageHeader from "@/app/settings/_sections/SettingsPageHeader";
import BrowserExtensionSection from "@/app/settings/_sections/BrowserExtensionSection";

export default function ExtensionSettingsPage() {
  return <main className="max-w-4xl">
    <SettingsPageHeader title="Browser extension" description="Bring Orrery alongside the page you are browsing." />
    <BrowserExtensionSection />
  </main>;
}
