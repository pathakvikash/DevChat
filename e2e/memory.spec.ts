import { test, expect } from "./fixtures";

test("add, edit, pin and forget a memory fact; it survives a reload", async ({ page, request }) => {
  const key = `sanity_fact_${Date.now()}`;
  const stored = async () => ((await (await request.get("/api/memory")).json()) as Array<{ key: string; value: string; pinned: boolean }>).find((m) => m.key === key);
  const search = () => page.getByPlaceholder("Search memories…");
  const row = page.locator("section div.glass-card").filter({ has: page.getByText(key, { exact: true }) });
  try {
    await page.goto("/memory");
    await page.waitForLoadState("networkidle");

    await page.getByRole("button", { name: "Add fact" }).click();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled(); // needs a key and a value
    await page.getByPlaceholder("key (e.g. name, role, project_x)").fill(key);
    await page.getByPlaceholder("value (the fact in one sentence)").fill("likes tea");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(row.getByText("likes tea")).toBeVisible();
    expect((await stored())?.value).toBe("likes tea");

    // Pin first: editing a pinned fact must not unpin it.
    await row.getByTitle("Pin").click();
    await expect.poll(async () => (await stored())?.pinned).toBe(true);

    await row.getByTitle("Edit").click();
    await row.getByRole("textbox").fill("likes coffee");
    await row.getByTitle("Save").click();
    await expect(row.getByText("likes coffee")).toBeVisible();
    await expect.poll(async () => (await stored())?.value).toBe("likes coffee");
    expect((await stored())?.pinned).toBe(true);

    await page.reload();
    await expect(row.getByText("likes coffee")).toBeVisible();
    await expect(search()).toHaveCount(1); // an earlier version of this spec saw the placeholder twice; it renders once
    await search().fill("no such fact anywhere");
    await expect(page.getByText("No memories match your search.")).toBeVisible();

    await search().fill(key);
    page.once("dialog", (d) => d.accept());
    await row.getByTitle("Forget").click();
    await expect(row).toHaveCount(0);
    expect(await stored()).toBeUndefined();
  } finally {
    await request.delete(`/api/memory?key=${encodeURIComponent(key)}`);
  }
});
