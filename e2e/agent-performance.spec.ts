import { test, expect } from "./fixtures";
import { createChat, messages, openChat, regenerateButtons, send } from "./helpers";

// The sanity DB user is shared across specs, so every check is relative or polls for something this spec made.
const agent = async (request: import("@playwright/test").APIRequestContext) => (await (await request.get("/api/observability")).json()).agent;

test("a labelled coding reply shows up under Agent performance", async ({ page, request }) => {
  const id = await createChat(request, { title: "Agent labels" });
  await openChat(page, id);
  await send(page, "write a function that adds two numbers");
  await expect(regenerateButtons(page)).toHaveCount(1);

  await expect.poll(async () => {
    const a = await agent(request);
    return a.labelModels.includes("mock/label") && a.overall.useCases.coding >= 1;
  }).toBe(true);

  await page.goto("/observability");
  await expect(page.getByRole("heading", { name: "Agent performance" })).toBeVisible();
  // The By Model table lists mock/echo too, so look inside the Agent performance card only.
  const card = page.locator(".glass-card").filter({ has: page.getByRole("heading", { name: "Agent performance" }) });
  await expect(card.getByRole("row").filter({ hasText: "mock/echo" })).toBeVisible();
});

test("a refusal the labeller spots is counted as an issue", async ({ page, request }) => {
  const id = await createChat(request, { title: "Agent refusal" });
  await openChat(page, id);
  await send(page, "refuse-me");
  await expect(regenerateButtons(page)).toHaveCount(1);

  await expect.poll(async () => (await agent(request)).overall.issues.some((i: { type: string }) => i.type === "refusal")).toBe(true);
});

test("a thumbs-down is counted", async ({ page, request }) => {
  const before = (await agent(request)).overall.thumbsDown;
  const id = await createChat(request, { title: "Agent thumbs" });
  await openChat(page, id);
  await send(page, "rate me down");
  await expect(regenerateButtons(page)).toHaveCount(1);

  const reply = messages(page).nth(1);
  await reply.hover();
  await reply.getByRole("button", { name: "Rate response" }).click();
  await page.getByRole("menuitemradio", { name: "Bad response" }).click();

  await expect.poll(async () => (await agent(request)).overall.thumbsDown).toBe(before + 1);
});

test("the page does not scroll sideways at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  await page.goto("/observability");
  await expect(page.getByRole("heading", { name: "Agent performance" })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
