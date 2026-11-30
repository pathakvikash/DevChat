import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { test, expect } from "./fixtures";
import { PROVIDERS } from "../src/lib/providers";

// A saved key that no longer decrypts (AUTH_SECRET changed) must not break the model list or Settings.
test("an unreadable saved key is flagged in Settings and does not break /api/models", async ({ page, request }) => {
  const userId = (await (await request.get("/api/auth/session")).json()).user.id;
  const key = PROVIDERS[0].settingKey;
  const db = new PrismaClient({ datasources: { db: { url: `file:${path.join(__dirname, "../prisma/sanity.db")}` } } });
  try {
    // The stored format, with a payload that fails the AES-GCM check.
    const garbage = "enc:v1:" + Buffer.alloc(48, 7).toString("base64");
    await db.appSetting.upsert({
      where: { userId_key: { userId, key } },
      update: { value: garbage },
      create: { userId, key, value: garbage },
    });

    const models = await request.get("/api/models");
    expect(models.status()).toBe(200);
    expect(await models.json()).not.toHaveProperty("error");

    await page.goto("/settings");
    await expect(page.getByText("This saved key can't be read. Enter it again.")).toBeVisible();
  } finally {
    await db.appSetting.deleteMany({ where: { userId, key } });
    await db.$disconnect();
  }
});
