import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { needsFirstRun } from "@/lib/firstRun";
import { getSettingsKeys } from "@/lib/settings";

// What the home page and empty chats need: the name, the use cases, and whether to send the user to /start.
// Cheap on purpose: it never touches provider keys; only the explicit setup marker counts as completion.
export async function GET() {
  const userId = await requireUserId();
  const saved = await getSettingsKeys(userId, ["profileName", "useCases", "onboardedAt"]);
  const onboardedAt = saved.onboardedAt ?? null;
  return NextResponse.json({
    profileName: saved.profileName ?? null,
    useCases: saved.useCases ?? null,
    needsFirstRun: needsFirstRun({ onboardedAt }),
  });
}
