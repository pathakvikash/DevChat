import { test, expect } from "./fixtures";

test("the extension page offers a download and installation guidance", async ({ page, request }) => {
  await page.goto("/settings/extension");

  await expect(page.getByRole("heading", { name: "Browser extension" })).toBeVisible();
  const download = page.getByRole("link", { name: "Download extension" });
  await expect(download).toHaveAttribute("href", "/orrery-extension.zip");
  const response = await request.head("/orrery-extension.zip");
  expect(response.status()).toBe(200);
  await expect(page.getByText(/Open chrome:\/\/extensions/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(page.getByText("Turn on Developer mode.")).toBeVisible();
  await expect(page.getByText(/Works in Chrome and Microsoft Edge/)).toBeVisible();
});

test("Copy on the extension page says Copied, then resets, and a refused clipboard shows a toast", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/settings/extension");
  await page.waitForLoadState("networkidle"); // a click before hydration does nothing
  // The button's name changes with its label, so find it by where it sits.
  const copy = page.locator("p", { hasText: "chrome://extensions" }).getByRole("button");
  await copy.click();
  await expect(copy).toHaveText("Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("chrome://extensions");
  await expect(copy).toHaveText("Copy", { timeout: 4000 });

  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new Error("denied")) }, configurable: true });
  });
  await copy.click();
  await expect(page.getByRole("alert").filter({ hasText: "Couldn't copy" })).toBeVisible();
});

test("account settings requires confirmation before deletion", async ({ page }) => {
  await page.goto("/settings/account");
  const deleteButton = page.getByRole("button", { name: "Delete account" });
  await expect(deleteButton).toBeDisabled();
  await page.getByLabel("Your email").fill("sanity@devchat.test");
  await expect(deleteButton).toBeEnabled();
});

test("the user menu links to the browser extension page", async ({ page }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Sanity Test User" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Browser extension", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\/extension$/);
});

test("the extension page shows no install state outside the extension frame", async ({ page }) => {
  await page.goto("/settings/extension");
  await expect(page.getByRole("heading", { name: "Install in three steps" })).toBeVisible();
  await expect(page.getByText(/Installed: v/)).toHaveCount(0);
  await expect(page.getByText(/update available/)).toHaveCount(0);
});
