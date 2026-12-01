import { test, expect } from "./fixtures";

// Whether the saved text reaches the model is not checked: the instructions are added to the system prompt on the
// server and the mock models do not echo it, so only the stored value (the settings API) is asserted.
test("Instructions for Orrery save on blur, survive a reload and reach the settings API", async ({ page, request }) => {
  const get = async () => ((await (await request.get("/api/settings/keys")).json()).customInstructions ?? "") as string;
  const before = await get();
  const text = `Always answer in haiku (sanity ${Date.now()})`;
  const box = () => page.getByPlaceholder(/Keep answers concise/);
  try {
    await page.goto("/settings");
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Sanity Test User" }).click();
    await expect(page.getByRole("heading", { name: "Instructions for Orrery" })).toBeVisible();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible(); // nothing typed yet
    await box().fill(text);
    await expect(page.getByRole("dialog").getByRole("button", { name: "Save", exact: true })).toBeVisible(); // unsaved
    await expect(page.getByText("Saved", { exact: true })).toHaveCount(0);
    await box().blur();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await expect.poll(get).toBe(text);

    await page.reload();
    await page.waitForLoadState("networkidle");
    await page.getByRole("button", { name: "Sanity Test User" }).click();
    await expect(box()).toHaveValue(text);
  } finally {
    await request.put("/api/settings/keys", { data: { customInstructions: before } });
  }
});
