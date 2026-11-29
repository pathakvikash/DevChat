import { test, expect, type Page } from "./fixtures";
import { createChat, openChat } from "./helpers";

async function openSkills(page: Page) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("Type a command or search…").fill("advanced");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Per-conversation tools & skills")).toBeVisible();
}

const skillButton = (page: Page, name: string) => page.getByRole("button", { name: new RegExp(`^${name}`) });

test("the GTM Strategist and Wiki Compiler skills are listed with their descriptions", async ({ page, request }) => {
  await openChat(page, await createChat(request, { title: "Skills list" }));
  await openSkills(page);

  await expect(skillButton(page, "GTM Strategist")).toContainText("Turn a product URL or description into buyer hypotheses");
  await expect(skillButton(page, "Wiki Compiler")).toContainText("without touching the sources");
});

test("turning a skill on adds its prompt to the chat's context", async ({ page, request }) => {
  const id = await createChat(request, { title: "Skill context" });
  const skillTokens = async (...skills: string[]) => {
    const res = await request.get(`/api/conversations/${id}/context`, {
      params: { enabledSkills: JSON.stringify(skills) },
    });
    expect(res.ok()).toBeTruthy();
    return (await res.json()).breakdown.skills as number;
  };

  const none = await skillTokens();
  const gtm = await skillTokens("gtm");
  const wiki = await skillTokens("wiki-compiler");
  expect(none).toBe(0);
  expect(gtm).toBeGreaterThan(500);
  expect(wiki).toBeGreaterThan(100);
  expect(await skillTokens("gtm", "wiki-compiler")).toBeGreaterThan(gtm);

  // Before the toggle the context panel shows no skills; after it, the Skills row has tokens.
  await openChat(page, id);
  await page.getByRole("button", { name: "Panel", exact: true }).click();
  await page.getByRole("menu", { name: "Panel" }).getByRole("menuitem", { name: /^Context/ }).click();
  await expect(page.getByText("Token Breakdown")).toBeVisible();
  await expect(page.getByText("(none active)")).toBeVisible();

  await openSkills(page);
  const card = skillButton(page, "Wiki Compiler");
  await card.click();
  await expect(card.locator("svg").last()).toBeVisible();
  // The docked Context panel refetches with the new skill: its Skills row no longer says "none active".
  await expect(page.getByText("(none active)")).toHaveCount(0);
});
