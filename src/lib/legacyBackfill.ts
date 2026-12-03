import { prisma } from "@/lib/db";

const BACKFILL_MODELS = ["conversation", "knowledgeBase", "memory", "mcpServer", "appSetting", "trace"] as const;
const BACKFILL_MARKER_ID = "legacy-backfill-done";
const SIGNING_KEY_ID = "orrery-signing-key";

/** Claims pre-authentication rows for the first account once, preserving global app settings. */
export async function backfillLegacyData(userId: string) {
  await prisma.$transaction(async (tx) => {
    if (await tx.appSetting.findUnique({ where: { id: BACKFILL_MARKER_ID } })) return;

    await tx.appSetting.create({
      data: { id: BACKFILL_MARKER_ID, userId: null, key: BACKFILL_MARKER_ID, value: "1" },
    });

    for (const model of BACKFILL_MODELS) {
      // @ts-expect-error -- dynamic model access, all listed models share a nullable userId column
      await tx[model].updateMany({
        where: model === "appSetting"
          ? { userId: null, NOT: { id: SIGNING_KEY_ID } }
          : { userId: null },
        data: { userId },
      });
    }
  });
}
