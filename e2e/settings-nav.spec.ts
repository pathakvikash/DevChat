import { test, expect } from "./fixtures";

test("settings navigation highlights each page and the extension download is available", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Settings" });
  const visit = async (path: string, title: string) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: title, exact: true })).toHaveAttribute("aria-current", "page");
  };

  await visit("/settings", "General");
  await visit("/settings/models", "Models");
  await visit("/settings/connections", "Connections");
  await visit("/settings/extension", "Browser extension");
  const download = page.getByRole("link", { name: "Download extension" });
  await expect(download).toHaveAttribute("href", "/orrery-extension.zip");
  await visit("/settings/usage", "Usage");
  await expect(page.getByText("NaN%")).toHaveCount(0);
  await visit("/settings/account", "Account");

  await page.goto("/settings/apps");
  await expect(page.getByRole("heading", { name: "Apps", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Connections", exact: true })).toHaveAttribute("aria-current", "page");
  await page.goto("/settings/mcp");
  await expect(page.getByRole("heading", { name: "MCP Servers", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Connections", exact: true })).toHaveAttribute("aria-current", "page");
});
