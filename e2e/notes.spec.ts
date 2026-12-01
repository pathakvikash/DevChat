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
    await page.getByPlaceholder("Type your notes here...").fill("first draft of the note"); // read-only until the note has loaded
    await expect.poll(stored).toBe("first draft of the note");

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

const openPad = async (page: import("@playwright/test").Page) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("option", { name: "Open Scratchpad", exact: true }).click();
};
const pad = (page: import("@playwright/test").Page) => page.getByPlaceholder("Type your notes here...");

test("text typed just before closing the scratchpad is saved", async ({ page, request }) => {
  const chat = await createChat(request, { title: `Notes close ${Date.now()}` });
  try {
    await openChat(page, chat);
    await openPad(page);
    await expect(pad(page)).toBeEditable(); // read-only until loaded
    await pad(page).fill("typed right before closing");
    await page.getByRole("button", { name: "Close panel" }).click(); // well inside the 500 ms debounce
    await expect.poll(async () => (await (await request.get(`/api/conversations/${chat}`)).json()).note).toBe("typed right before closing");
    await openPad(page);
    await expect(pad(page)).toHaveValue("typed right before closing");
  } finally {
    await request.delete(`/api/conversations/${chat}`);
  }
});

test("a failed note load keeps the saved note, offers Retry and never saves over it", async ({ page, request }) => {
  const chat = await createChat(request, { title: `Notes fail ${Date.now()}` });
  try {
    expect((await request.patch(`/api/conversations/${chat}`, { data: { note: "precious note" } })).ok()).toBe(true);
    await openChat(page, chat);
    let failing = true; // every load fails until Retry
    await page.route(`**/api/conversations/${chat}`, (route) => {
      if (route.request().method() === "GET" && failing) {
        return route.fulfill({ status: 500, contentType: "application/json", body: '{"error":"boom"}' });
      }
      return route.fallback();
    });
    await openPad(page);
    await expect(page.getByText("Couldn't load the note.")).toBeVisible();
    await expect(pad(page)).toHaveAttribute("readonly", "");
    await page.waitForTimeout(1000); // longer than the save debounce
    expect((await (await request.get(`/api/conversations/${chat}`)).json()).note).toBe("precious note");
    failing = false;
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(pad(page)).toHaveValue("precious note");
    await expect(pad(page)).toBeEditable();
  } finally {
    await request.delete(`/api/conversations/${chat}`);
  }
});
