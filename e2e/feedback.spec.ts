import { test, expect } from "./fixtures";
import { createChat, messages, openChat, regenerateButtons, send } from "./helpers";

test("a thumbs-up with a comment is saved and still there after a reload", async ({ page, request }) => {
  const id = await createChat(request, { title: "Feedback comment" });
  await openChat(page, id);
  await send(page, "rate me");
  await expect(regenerateButtons(page)).toHaveCount(1);

  const reply = messages(page).nth(1);
  await reply.hover();
  await reply.getByRole("button", { name: "Rate response" }).click();
  await page.getByRole("menuitemradio", { name: "Good response" }).click();
  await page.getByRole("textbox", { name: "Feedback comment" }).fill("Clear and short.");
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/feedback") && r.request().method() === "PUT" && !!r.request().postData()?.includes("Clear and short."));
  await page.getByRole("button", { name: "Save", exact: true }).click();
  expect((await saved).ok()).toBe(true);

  await page.reload();
  const again = messages(page).nth(1);
  await again.hover();
  await again.getByRole("button", { name: "Rate response" }).click();
  await expect(page.getByRole("textbox", { name: "Feedback comment" })).toHaveValue("Clear and short.");
});
