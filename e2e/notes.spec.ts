import { test, expect } from "./fixtures";
import { createChat, openChat } from "./helpers";

test("a scratchpad note shows on /notes, can be edited, survives a reload and can be cleared", async ({ page, request }) => {
  const title = `Notes sanity ${Date.now()}`;
  const chat = await createChat(request, { title });
  const stored = async () => (await (await request.get(`/api/conversations/${chat}`)).json()).note as string | null;
  try {
    // Create: the scratchpad in a chat saves on a 500 ms debounce.
    await openChat(page, chat);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("option", { name: "Open Scratchpad", exact: true }).click();
    // The panel loads the stored note once it opens and that load can overwrite early typing (dev Strict Mode), so retype until it sticks.
    await expect(async () => {
      await page.getByPlaceholder("Type your notes here...").fill("first draft of the note");
      await expect.poll(stored, { timeout: 2_000 }).toBe("first draft of the note");
    }).toPass({ timeout: 20_000 });

    await page.goto("/notes");
    const card = page.locator("div.glass-card").filter({ has: page.getByRole("link", { name: title }) });
    await expect(card.getByText("first draft of the note")).toBeVisible();

    // Edit, then cancel does nothing, then save.
    await card.getByTitle("Edit").click();
    await card.getByRole("textbox").fill("thrown away");
    await card.getByTitle("Cancel").click();
    await expect(card.getByText("first draft of the note")).toBeVisible();
    await card.getByTitle("Edit").click();
    await card.getByRole("textbox").fill("second, edited note");
    await card.getByTitle("Save").click();
    await expect(card.getByText("second, edited note")).toBeVisible();
    await expect.poll(stored).toBe("second, edited note");

    await page.reload();
    await expect(card.getByText("second, edited note")).toBeVisible();
    await page.getByPlaceholder("Search notes…").fill("no such text anywhere");
    await expect(page.getByText("No notes match your search.")).toBeVisible();
    await page.getByPlaceholder("Search notes…").fill("EDITED");
    await expect(card).toBeVisible();

    await card.getByTitle("Clear note").click();
    await expect(card).toHaveCount(0);
    await expect.poll(stored).toBe("");
  } finally {
    await request.delete(`/api/conversations/${chat}`);
  }
});
