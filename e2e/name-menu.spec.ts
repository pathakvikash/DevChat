import { test, expect, type Page } from "./fixtures";

async function openMenu(page: Page) {
  await page.goto("/settings/usage");
  await page.getByRole("button", { name: "Sanity Test User" }).click();
  return page.getByRole("dialog", { name: "Profile" });
}

test("the name menu shows the profile, toggles theme and holds no settings forms", async ({ page }) => {
  const menu = await openMenu(page);
  await expect(menu.getByText("Sanity Test User")).toBeVisible();
  await expect(menu.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(menu.locator("textarea, input")).toHaveCount(0);
  await menu.getByRole("button", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await menu.getByRole("button", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
});

for (const [name, path] of [
  ["Settings", "/settings"],
  ["Browser extension", "/settings/extension"],
  ["Apps", "/settings/apps"],
  ["MCP servers", "/settings/mcp"],
] as const) {
  test(`the name menu link "${name}" opens ${path}`, async ({ page }) => {
    const menu = await openMenu(page);
    await menu.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.getByRole("dialog", { name: "Profile" })).toHaveCount(0);
  });
}

test("the controls moved out of the menu render on their settings pages", async ({ page }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { name: "Theme" })).toBeVisible();
  await page.goto("/settings/preferences");
  await expect(page.getByRole("heading", { name: "Instructions for Orrery" })).toBeVisible();
  const memory = page.getByRole("switch", { name: "Default memory state" });
  await expect(memory).toBeVisible();
  const before = await memory.getAttribute("aria-checked");
  await memory.click();
  await expect(memory).not.toHaveAttribute("aria-checked", before!);
  expect(await page.evaluate(() => localStorage.getItem("vas:settings:memory_enabled"))).toBe(before === "true" ? "false" : "true");
  await memory.click();
  await page.goto("/settings/ai");
  await page.getByRole("button", { name: "Manage Models" }).click();
  await expect(page.getByText("Ollama Model Manager")).toBeVisible();
  await page.goto("/settings/account");
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
});
