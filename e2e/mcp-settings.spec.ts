import { test, expect } from "./fixtures";

// No MCP server exists in the suite and workflows-mcp*.spec.ts has no mock one (it only builds cards that point at a
// missing server), so "tools listed" is NOT covered: only the add/validate/error/edit/remove side is.
test("add an MCP server with a dead URL, see the error, edit it, reject a duplicate, remove it", async ({ page, request }) => {
  const name = `sanity-mcp-${Date.now()}`;
  const renamed = `${name}-renamed`;
  const list = async () => (await (await request.get("/api/mcp/servers")).json()) as Array<{ id: string; name: string; url: string; errorMsg?: string | null }>;
  const card = (n: string) => page.locator("div.glass-card").filter({ has: page.getByRole("heading", { name: n, exact: true }) });
  try {
    await page.goto("/settings/mcp");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Add Server" }).first().click();
    // CenteredDialog has no dialog role, so its fields and buttons are found on the page (Add Server is also the header button: .last()).
    await page.getByRole("button", { name: "Add Server" }).last().click(); // empty form
    await expect(page.getByText("Name and URL are required")).toBeVisible();

    await page.getByPlaceholder("my-server").fill(name);
    await page.getByPlaceholder("http://localhost:3001/mcp").fill("http://127.0.0.1:9/mcp"); // nothing listens on port 9
    await page.getByRole("button", { name: "Add Server" }).last().click();
    await expect(card(name)).toBeVisible();
    await expect(card(name)).toContainText("Disabled");
    await expect(card(name)).toContainText("http://127.0.0.1:9/mcp");

    // The connection check runs in the background; the Test button shows its result on the card.
    await card(name).getByTitle("Test connection").click();
    await expect(card(name).locator("p.text-red-400")).toBeVisible();
    await expect.poll(async () => (await list()).find((s) => s.name === name)?.errorMsg).toBeTruthy();

    // Edit.
    await card(name).getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Edit Server" })).toBeVisible();
    await page.getByPlaceholder("my-server").fill(renamed);
    await page.getByRole("button", { name: "Update Server" }).click();
    await expect(card(renamed)).toBeVisible();
    await expect(card(name)).toHaveCount(0);

    // A second server with the same name is refused by the API and the page shows why.
    await page.getByRole("button", { name: "Add Server" }).first().click();
    await page.getByPlaceholder("my-server").fill(renamed);
    await page.getByPlaceholder("http://localhost:3001/mcp").fill("http://127.0.0.1:9/other");
    await page.getByRole("button", { name: "Add Server" }).last().click();
    await expect(page.getByText("A server with this name already exists")).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    expect((await list()).filter((s) => s.name === renamed)).toHaveLength(1);

    page.once("dialog", (d) => d.accept());
    await card(renamed).getByRole("button").last().click(); // trash icon
    await expect(card(renamed)).toHaveCount(0);
    expect((await list()).some((s) => s.name === renamed)).toBe(false);
  } finally {
    for (const s of (await list()).filter((s) => s.name === name || s.name === renamed)) await request.delete(`/api/mcp/servers/${s.id}`);
  }
});
