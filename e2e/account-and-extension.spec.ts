import { test, expect } from "./fixtures";

test("settings offers the extension download and account deletion confirmation", async ({ page, request }) => {
  await page.goto("/settings");

  await expect(page.getByRole("heading", { name: "Browser extension" })).toBeVisible();
  const download = page.getByRole("link", { name: "Download extension" });
  await expect(download).toHaveAttribute("href", "/orrery-extension.zip");
  const response = await request.head("/orrery-extension.zip");
  expect(response.status()).toBe(200);
  await expect(page.getByText("Open chrome://extensions")).toBeVisible();
  await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  await expect(page.getByText("Turn on Developer mode.")).toBeVisible();

  const deleteButton = page.getByRole("button", { name: "Delete account" });
  await expect(deleteButton).toBeDisabled();
  await page.getByLabel("Your email").fill("sanity@devchat.test");
  await expect(deleteButton).toBeEnabled();
});
