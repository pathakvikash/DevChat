import { test, expect } from "./fixtures";

test("general settings shows profile details and setup controls", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "General" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Personalization" })).toBeVisible();
  await expect(page.getByLabel("Name")).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveAttribute("readonly", "");
  await expect(page.getByRole("button", { name: "Run setup again" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Selection actions" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Answer style" })).toHaveCount(0);
  await expect(page.getByLabel("Answer style")).toHaveCount(0);
});

test("the AI settings page loads providers and the saved default model", async ({ page }) => {
  await page.goto("/settings/ai");
  await expect(page.getByRole("heading", { name: "AI settings" })).toBeVisible();
  for (const section of ["LLM Providers", "Find providers on this machine", "Default Model", "Answer style", "Auto-Compress", "Local bridge"]) {
    await expect(page.getByRole("heading", { name: section })).toBeVisible();
  }
  // auth.setup.ts saved mock/echo as the default model; the mock models are in the list.
  const defaultModel = page.getByLabel("Default model");
  await expect(defaultModel).toHaveValue("mock/echo");
  await expect(defaultModel.locator("option", { hasText: "Mock Slow" })).toHaveCount(1);
  const providerSection = page.locator("#providers");
  const addProvider = providerSection.getByRole("button", { name: "Add provider" });
  await expect(addProvider).toBeVisible();
  const available = providerSection.getByRole("region", { name: "Available providers" });
  if (await addProvider.getAttribute("aria-expanded") !== "true") await addProvider.click();
  await expect(available.getByLabel("Search providers")).toBeVisible();
  const firstProvider = available.getByRole("button").first();
  await expect(firstProvider).toBeVisible();
  const providerLabel = (await firstProvider.locator("span").first().textContent())?.trim();
  if (!providerLabel) throw new Error("The provider list had no label");
  await firstProvider.click();
  await expect(available.getByLabel(`${providerLabel} API key`)).toBeVisible();
  if (providerLabel !== "Custom OpenAI-compatible") {
    await expect(available.getByRole("link", { name: "Get a key" }).first()).toBeVisible();
  }
});

test("Save Settings confirms and the choice sticks", async ({ page, request }) => {
  await page.goto("/settings/ai");
  await expect(page.getByLabel("Default model")).toHaveValue("mock/echo");
  // In dev, Strict Mode loads the settings twice; the second load would overwrite a choice made too early.
  await page.waitForLoadState("networkidle");

  await page.getByLabel("Default model").selectOption("mock/tool");
  await page.getByRole("button", { name: "Save Settings" }).click();
  await expect(page.getByText("Settings saved successfully.")).toBeVisible();
  const saved = await (await request.get("/api/settings/keys")).json();
  expect(saved.defaultModel).toBe("mock/tool");

  // New chats now start on the saved model; restore it afterwards for the other specs.
  const created = await (await request.post("/api/conversations", { data: { title: "Default model check" } })).json();
  expect(created.model).toBe("mock/tool");
  await request.put("/api/settings/keys", { data: { defaultModel: "mock/echo" } });
  await request.delete(`/api/conversations/${created.id}`);
});

test("the MCP servers page opens from connectors", async ({ page }) => {
  await page.goto("/settings/connectors");
  await page.getByRole("link", { name: "Manage" }).nth(1).click();
  await expect(page).toHaveURL(/\/settings\/mcp$/);
});
