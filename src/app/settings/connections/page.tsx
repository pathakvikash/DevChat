import { redirect } from "next/navigation";

export default function ConnectionsSettingsRedirect() {
  redirect("/settings/connectors");
}
