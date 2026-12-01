import { redirect } from "next/navigation";
import HomeClient from "@/app/components/home/HomeClient";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { needsFirstRun } from "@/lib/firstRun";
import { getSettingsKey } from "@/lib/settings";

// Signed-in "/". The middleware rewrites a signed-out "/" to /welcome (the static landing page), so a request here
// is signed in. Someone with no chats who never finished the setup goes to /start first (see docs/design/first-run.md).
export default async function Page() {
  const userId = (await auth())?.user?.id;
  if (userId) {
    const [onboardedAt, conversationCount] = await Promise.all([
      getSettingsKey(userId, "onboardedAt"),
      prisma.conversation.count({ where: { userId } }),
    ]);
    if (needsFirstRun({ onboardedAt, conversationCount })) redirect("/start");
  }
  return <HomeClient />;
}
