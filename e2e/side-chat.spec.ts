import { test, expect, type APIRequestContext, type Page } from "./fixtures";
import { createChat, deleteAllChats, openChat } from "./helpers";

const pane = (page: Page, id: string) => page.locator(`[data-pane-id="${id}"]`);
const composerIn = (page: Page, id: string) => pane(page, id).getByRole("textbox", { name: "Message", exact: true });

// The side chat is created by an async POST after the key press or /side, so poll until it exists.
async function sideIdOf(request: APIRequestContext, mainId: string): Promise<string> {
  const list = async () => (await (await request.get(`/api/conversations/${mainId}/children?kind=side`)).json()) as { id: string }[];
  await expect.poll(async () => (await list()).length, { message: "side chat created" }).toBeGreaterThan(0);
  return (await list())[0].id;
}

/** The header's Side chat button moved into the Panel launcher. */
async function toggleSideFromLauncher(page: Page, mainId: string) {
  await pane(page, mainId).getByRole("button", { name: "Panel", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Side chat/ }).click();
}

test.beforeEach(async ({ request }) => {
  await deleteAllChats(request);
});

test("Cmd+\\ opens a side chat docked next to the main chat, and it reloads from the URL", async ({ page, request }) => {
  const main = await createChat(request, { title: "Main plan" });
  await openChat(page, main);

  await page.keyboard.press("ControlOrMeta+Backslash");

  const side = await sideIdOf(request, main);
  await expect(page).toHaveURL(new RegExp(`/c/${main}\\?split=${side}`));
  await expect(pane(page, side)).toBeVisible();

  await page.reload();
  await expect(pane(page, main)).toBeVisible();
  await expect(pane(page, side)).toBeVisible();
});

test("the Panel launcher's Side chat entry opens and closes the side chat", async ({ page, request }) => {
  const main = await createChat(request, { title: "Main plan" });
  await openChat(page, main);

  await toggleSideFromLauncher(page, main);
  const side = await sideIdOf(request, main);
  await expect(pane(page, side)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`split=${side}`));

  await toggleSideFromLauncher(page, main);
  await expect(pane(page, side)).toBeHidden();
});

test("/side opens a side chat and sends the question there, not in the main chat", async ({ page, request }) => {
  const main = await createChat(request, { title: "Main plan" });
  await openChat(page, main);

  await composerIn(page, main).fill("/side what is 2 plus 2");
  await composerIn(page, main).press("Enter");

  const side = await sideIdOf(request, main);
  await expect(pane(page, side).locator("[data-message-id]")).toHaveCount(2);
  await expect(pane(page, side)).toContainText("You said: what is 2 plus 2");
  await expect(pane(page, main).locator("[data-message-id]")).toHaveCount(0);
});

test("Send to main prefills the main message box and sends nothing", async ({ page, request }) => {
  const main = await createChat(request, { title: "Main plan" });
  await openChat(page, main);
  await page.keyboard.press("ControlOrMeta+Backslash");
  const side = await sideIdOf(request, main);

  await composerIn(page, side).fill("ping 7");
  await composerIn(page, side).press("Enter");
  await expect(pane(page, side).locator("[data-message-id]")).toHaveCount(2);
  await pane(page, side).getByRole("button", { name: "Send to main" }).click();

  await expect(composerIn(page, main)).toHaveValue("Mock reply (deterministic). You said: ping 7");
  await expect(pane(page, main).locator("[data-message-id]")).toHaveCount(0);
});

test("after a reload, a sidebar click before the side chat loads still replaces the main chat", async ({ page, request }) => {
  const a = await createChat(request, { title: "Alpha plan" });
  const b = await createChat(request, { title: "Beta notes" });
  await openChat(page, a);
  await page.keyboard.press("ControlOrMeta+Backslash");
  const side = await sideIdOf(request, a);
  await expect(pane(page, side)).toBeVisible();

  // Hold the side chat's own load so the click lands before its pane knows its parent.
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route(new RegExp(`/api/conversations/${side}$`), async (route) => {
    await held;
    await route.continue();
  });
  // The split view's own lookup of a's side chats (not held) must answer before the click.
  const lookup = page.waitForResponse((r) => r.url().includes(`/api/conversations/${a}/children`));
  await page.reload();
  await (await lookup).finished();
  // Let the app parse the reply and commit the parent before clicking.
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 100))));
  await expect(pane(page, side)).toBeVisible();
  await expect(page.getByRole("link", { name: /Beta notes/ })).toBeVisible();

  await page.getByRole("link", { name: /Beta notes/ }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${b}$`));
  release();
});

test("switching to another chat from the sidebar closes the old chat's side chat", async ({ page, request }) => {
  const a = await createChat(request, { title: "Alpha plan" });
  const b = await createChat(request, { title: "Beta notes" });
  await openChat(page, a);
  await page.keyboard.press("ControlOrMeta+Backslash");
  const side = await sideIdOf(request, a);
  await expect(pane(page, side)).toBeVisible();

  await page.getByRole("link", { name: /Beta notes/ }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${b}$`));
  await expect(pane(page, b)).toBeVisible();
  await expect(pane(page, side)).toHaveCount(0);

  await page.getByRole("link", { name: /Alpha plan/ }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${a}$`));
  // Chat a is the one on screen again (the old pane is gone, a's is loaded) before asserting the side chat stays closed
  // and before opening it; a count of 0 right after the URL change would pass whatever state the page is in.
  await expect(pane(page, b)).toHaveCount(0);
  await expect(composerIn(page, a)).toBeVisible();
  await expect(pane(page, side)).toHaveCount(0);

  await toggleSideFromLauncher(page, a);
  await expect(pane(page, side)).toBeVisible();
  expect(await sideIdOf(request, a)).toBe(side);
});
