import { test, expect } from "./fixtures";
import { createChat } from "./helpers";

// The mock models do not expose the system prompt, so the prompt side is checked through the context panel's
// endpoint (same buildSystemPrompt call, same saved setting): its token count includes the style block.
test("Answer style is saved, survives a reload and changes the system prompt", async ({ page, request }) => {
  await request.delete("/api/settings/keys", { data: { answerStyle: true } });
  const chat = await createChat(request, { title: "Answer style check" });
  const used = async () => (await (await request.get(`/api/conversations/${chat}/context`)).json()).breakdown.base as number;

  try {
    await page.goto("/settings/ai");
    const select = page.getByLabel("Answer style");
    await expect(select).toHaveValue("visual");
    await expect(page.getByText("Explanations use blocks you can open, not long text.")).toBeVisible();
    await page.waitForLoadState("networkidle");
    const visual = await used();

    await select.selectOption("off");
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Settings saved successfully.")).toBeVisible();

    await page.reload();
    await expect(page.getByLabel("Answer style")).toHaveValue("off");
    expect((await (await request.get("/api/settings/keys")).json()).answerStyle).toBe("off");
    expect(await used()).toBeLessThan(visual);

    // The embedded dialog renders the same AI settings page.
    await page.goto("/settings/ai?embed=1");
    await expect(page.getByLabel("Answer style")).toHaveValue("off");

    await select.selectOption("standard");
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Settings saved successfully.")).toBeVisible();
    await page.reload();
    await expect(page.getByLabel("Answer style")).toHaveValue("standard");
    expect((await (await request.get("/api/settings/keys")).json()).answerStyle).toBe("standard");
  } finally {
    await request.put("/api/settings/keys", { data: { answerStyle: "standard" } });
    await request.delete(`/api/conversations/${chat}`);
  }
});
