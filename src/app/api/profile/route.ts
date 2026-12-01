import { NextResponse } from "next/server";
import { requireUserId } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { needsFirstRun } from "@/lib/firstRun";
import { getSettingsKeys } from "@/lib/settings";

// What the home page and empty chats need: the name, the use cases, and whether to send the user to /start.
// Cheap on purpose: it never touches the provider keys, and counts chats only when the setup is not marked done.
export async function GET() {
  const userId = await requireUserId();
  const saved = await getSettingsKeys(userId, ["profileName", "useCases", "onboardedAt"]);
  const onboardedAt = saved.onboardedAt ?? null;
  const hasChat = onboardedAt ? true : !!(await prisma.conversation.findFirst({ where: { userId }, select: { id: true } }));
  return NextResponse.json({
    profileName: saved.profileName ?? null,
    useCases: saved.useCases ?? null,
    needsFirstRun: needsFirstRun({ onboardedAt, conversationCount: hasChat ? 1 : 0 }),
  });
}
