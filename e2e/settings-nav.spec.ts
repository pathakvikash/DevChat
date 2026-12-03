import { test, expect } from "./fixtures";

test("settings routes are distinct, old URLs redirect, and extension details are linked", async ({ page }) => {
  const nav = page.getByRole("navigation", { name: "Settings" });
  const headingsByPage = new Map<string, Set<string>>();
  const visit = async (path: string, title: string) => {
    await page.goto(path);
    await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
    await expect(nav.getByRole("link", { name: title, exact: true })).toHaveAttribute("aria-current", "page");
    headingsByPage.set(path, new Set((await page.locator("h2, h3").allTextContents()).map((heading) => heading.trim()).filter(Boolean)));
  };

  await visit("/settings", "General");
  await expect(page.getByRole("heading", { name: "Answer style" })).toHaveCount(0);
  await expect(page.getByLabel("Answer style")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Selection actions" })).toHaveCount(0);
  await expect(page.getByLabel("Email")).toHaveAttribute("readonly", "");

  await visit("/settings/preferences", "Preferences");
  await expect(page.getByLabel("New chats start as")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Selection actions" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Personalization" })).toHaveCount(0);

  await visit("/settings/ai", "AI settings");
  await expect(page.getByRole("heading", { name: "Answer style" })).toBeVisible();
  await expect(page.getByLabel("Answer style")).toBeVisible();
  await page.goto("/settings/models");
  await expect(page).toHaveURL(/\/settings\/ai$/);
  await expect(page.getByRole("heading", { name: "AI settings" })).toBeVisible();

  await visit("/settings/connectors", "Connectors");
  for (const card of ["Apps", "MCP Servers", "Google Sheets", "Folders", "Browser extension"]) {
    await expect(page.getByRole("main").getByRole("heading", { name: card, exact: true })).toBeVisible();
  }
  await page.goto("/settings/connections");
  await expect(page).toHaveURL(/\/settings\/connectors$/);
  await expect(page.getByRole("heading", { name: "Connectors" })).toBeVisible();

  await visit("/settings/extension", "Browser extension");
  await expect(page.getByRole("link", { name: "Download extension" })).toHaveAttribute("href", "/orrery-extension.zip");
  await visit("/settings/usage", "Usage");
  await expect(page.getByText("NaN%")).toHaveCount(0);
  await visit("/settings/account", "Account");

  await page.goto("/settings/apps");
  await expect(page.getByRole("heading", { name: "Apps", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Connectors", exact: true })).toHaveAttribute("aria-current", "page");
  headingsByPage.set("/settings/apps", new Set((await page.locator("h2, h3").allTextContents()).map((heading) => heading.trim()).filter(Boolean)));
  await page.goto("/settings/mcp");
  await expect(page.getByRole("heading", { name: "MCP Servers", exact: true })).toBeVisible();
  await expect(nav.getByRole("link", { name: "Connectors", exact: true })).toHaveAttribute("aria-current", "page");
  headingsByPage.set("/settings/mcp", new Set((await page.locator("h2, h3").allTextContents()).map((heading) => heading.trim()).filter(Boolean)));

  const pagesForHeading = new Map<string, string[]>();
  for (const [path, headings] of headingsByPage) {
    for (const heading of headings) pagesForHeading.set(heading, [...(pagesForHeading.get(heading) ?? []), path]);
  }
  const duplicated = [...pagesForHeading].filter(([, pages]) => pages.length > 1);
  expect(duplicated, "each Settings section heading belongs to only one page").toEqual([]);
});
