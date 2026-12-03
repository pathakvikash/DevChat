import GoogleConnection from "@/app/components/GoogleConnection";

export default function GoogleSheetsSection() {
  return <div>
    <p className="mb-3 text-sm text-zinc-400">Sync a table to a Google Sheet from its page or a workflow. Disconnecting deletes the saved access from Orrery.</p>
    <GoogleConnection returnTo="/settings/connectors" />
  </div>;
}
