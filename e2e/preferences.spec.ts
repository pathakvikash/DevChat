import { test, expect } from "./fixtures";

test("preferences page saves personal behavior and selection actions", async ({ page, request }) => {
  const initialResponse = await request.get("/api/settings/keys");
  expect(initialResponse.ok()).toBe(true);
  const initial = await initialResponse.json() as Record<string, unknown>;
  const initialUseCases = typeof initial.useCases === "string" ? JSON.parse(initial.useCases) as string[] : [];
  const initialMode = typeof initial.defaultMode === "string" ? initial.defaultMode : "chat";

  try {
    await page.goto("/settings/preferences");
    await expect(page.getByRole("heading", { name: "Preferences", exact: true })).toBeVisible();
    await expect(page.getByText("What you use Orrery for", { exact: true })).toBeVisible();
    await expect(page.getByLabel("New chats start as")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Selection actions" })).toBeVisible();
    await page.waitForLoadState("networkidle");

    const coding = page.getByRole("button", { name: "Coding", exact: true });
    const nextUseCases = initialUseCases.includes("coding")
      ? initialUseCases.filter((useCase) => useCase !== "coding")
      : [...initialUseCases, "coding"];
    await coding.click();
    const nextMode = initialMode === "agent" ? "chat" : "agent";
    await page.getByLabel("New chats start as").selectOption(nextMode);
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect.poll(async () => {
      const response = await request.get("/api/settings/keys");
      const saved = await response.json() as Record<string, unknown>;
      return {
        useCases: typeof saved.useCases === "string" ? JSON.parse(saved.useCases) as string[] : [],
        defaultMode: saved.defaultMode,
      };
    }).toEqual({ useCases: nextUseCases, defaultMode: nextMode });
  } finally {
    const restore = await request.put("/api/settings/keys", {
      data: { useCases: JSON.stringify(initialUseCases), defaultMode: initialMode },
    });
    expect(restore.ok()).toBe(true);
  }
});
