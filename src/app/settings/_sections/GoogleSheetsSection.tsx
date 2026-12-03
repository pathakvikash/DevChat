import GoogleConnection from "@/app/components/GoogleConnection";

export default function GoogleSheetsSection() {
  return <section className="glass-card rounded-[var(--glass-radius-xl)] p-6">
    <h2 className="mb-1 text-xl font-bold">Google Sheets</h2>
    <p className="mb-3 text-sm text-zinc-400">Sync a table to a Google Sheet from its page or a workflow. Disconnecting deletes the saved access from Orrery.</p>
    <GoogleConnection returnTo="/settings/connections" />
  </section>;
}
