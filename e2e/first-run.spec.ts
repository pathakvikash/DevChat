import { test, expect, type APIRequestContext, type Page } from "./fixtures";

// The test user is created already onboarded (src/lib/sanityAuth.ts), so these specs open /start directly.
// Specs share one user: each test puts its settings back.
const KEYS = "/api/settings/keys";
const saved = async (request: APIRequestContext) => (await request.get(KEYS)).json();
const restore = (request: APIRequestContext) =>
  request.put(KEYS, { data: { profileName: "", useCases: "[]", defaultMode: "chat", answerStyle: "standard", onboarded: true } });

const heading = (page: Page, text: string) => expect(page.getByText(text, { exact: true })).toBeVisible();

test("setup walks five screens with the keyboard and takes effect", async ({ page, request }) => {
  let chat = "";
  try {
    await request.delete(KEYS, { data: { onboardedAt: true, answerStyle: true } });
    await page.goto("/start");

    // 1. name: prefilled with the first name from the account; Enter continues
    await heading(page, "What should we call you?");
    const name = page.getByLabel("Your name");
    await expect(name).toHaveValue("Sanity");
    await expect(name).toBeFocused();
    await name.fill("Ada");
    await expect(page.getByRole("button", { name: "Continue" })).toBeEnabled(); // Enter waits for the settings load
    await page.keyboard.press("Enter");

    // 2. use cases: Space ticks the focused one, Enter continues
    await heading(page, "What will you mainly use Orrery for?");
    await page.keyboard.press("Space");
    await expect(page.getByLabel("Coding")).toBeChecked();
    await page.keyboard.press("Enter");

    // 3. answer style: Visual is preselected; arrows move through the other styles
    await heading(page, "How should answers sound?");
    await expect(page.getByLabel("Visual")).toBeChecked();
    await expect(page.getByText("Answers as cards with icons, steps and a takeaway")).toBeVisible();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByLabel("Plain")).toBeChecked();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(page.getByLabel("Expert")).toBeChecked();
    await expect(page.getByText(/Rayleigh scattering/)).toBeVisible();
    await page.keyboard.press("Enter");

    // 4. how hands-on: Answer only is preselected
    await heading(page, "How hands-on should Orrery be?");
    await expect(page.getByLabel(/Answer only/)).toBeChecked();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByLabel(/Do things, ask me first/)).toBeChecked();
    await page.keyboard.press("Enter");

    // 5. make it yours: Dark is preselected; the model and browser rows never block Finish
    await heading(page, "Make it yours");
    await expect(page.getByLabel("Dark")).toBeChecked();
    await expect(page.getByText("You can change all of this in Settings.")).toBeVisible();
    await expect(page.getByRole("button", { name: /Add Orrery to your browser/ })).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL("/");

    const s = await saved(request);
    expect(s).toMatchObject({ profileName: "Ada", useCases: '["coding"]', answerStyle: "expert", defaultMode: "ask" });
    expect(Date.parse(s.onboardedAt)).toBeGreaterThan(Date.now() - 60_000);

    // The home page greets by name and offers the starters for the chosen use case.
    await expect(page.getByRole("heading", { name: "Hi Ada" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Explain this error message" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Browse Claude system" })).toHaveCount(0);

    // A new chat starts in the chosen mode (Do things, ask first = the Agent side of the switch).
    await page.goto("/c/new");
    await page.waitForURL(/\/c\/(?!new$)[^/?]+$/);
    chat = page.url().split("/").pop()!;
    await expect(page.getByRole("radiogroup", { name: "Conversation mode" }).first().getByRole("radio", { name: "Agent" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("button", { name: "Review my code for bugs" })).toBeVisible();
  } finally {
    await restore(request);
    if (chat) await request.delete(`/api/conversations/${chat}`);
  }
});

test("setup works with clicks, Back keeps answers, Light re-skins at once and Settings shows the result", async ({ page, request }) => {
  try {
    await page.goto("/start");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("Writing", { exact: true }).click();
    await page.getByText("Data", { exact: true }).click();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("Plain", { exact: true }).click();
    await expect(page.getByText(/Air scatters blue light/i).or(page.getByText(/air scatters blue light/))).toBeVisible();
    await page.getByRole("button", { name: "Continue" }).click();
    await page.getByText("Do things on its own").click();
    await expect(page.getByText(/without asking you each time/)).toBeVisible();
    await page.getByRole("button", { name: "Back" }).click();
    await heading(page, "How should answers sound?");
    await expect(page.getByLabel("Plain")).toBeChecked();
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByLabel(/Do things on its own/)).toBeChecked();
    await page.getByRole("button", { name: "Continue" }).click();

    await page.getByText("Light", { exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.getByRole("button", { name: "Finish" }).click();
    await expect(page).toHaveURL("/");

    await page.goto("/settings");
    await expect(page.getByLabel("New chats start as")).toHaveValue("agent");
    await expect(page.getByRole("button", { name: "Writing" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: "Coding" })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("button", { name: "Run setup again" })).toBeVisible();
    await page.goto("/settings/ai");
    await expect(page.getByLabel("Answer style")).toHaveValue("plain");
    await page.goto("/settings");

    // Settings edits save at once.
    await page.getByRole("button", { name: "Coding" }).click();
    await page.getByLabel("New chats start as").selectOption("chat");
    await expect(page.getByRole("status").filter({ hasText: "Saved." })).toBeVisible();
    await expect.poll(async () => (await saved(request)).useCases).toBe('["writing","data","coding"]');
    expect((await saved(request)).defaultMode).toBe("chat");

    await page.getByRole("button", { name: "Run setup again" }).click();
    await expect(page).toHaveURL(/\/start$/);
    expect((await saved(request)).onboardedAt).toBeNull();
  } finally {
    await restore(request);
  }
});

test("Skip marks the setup done and keeps what is on that screen", async ({ page, request }) => {
  try {
    await request.delete(KEYS, { data: { onboardedAt: true } });
    expect((await saved(request)).onboardedAt).toBeNull();
    await page.goto("/start");
    await page.getByLabel("Your name").fill("Nobody");
    await page.getByRole("button", { name: "Skip setup" }).click();
    await expect(page).toHaveURL("/");
    const s = await saved(request);
    expect(Date.parse(s.onboardedAt)).toBeGreaterThan(Date.now() - 60_000);
    expect(s.profileName).toBe("Nobody");
    // A client date is never stored.
    await request.put(KEYS, { data: { onboardedAt: "1999-01-01" } });
    expect((await saved(request)).onboardedAt).toBe(s.onboardedAt);
  } finally {
    await restore(request);
  }
});

test("the profile dialog's Memory switch makes new chats start with memory off", async ({ page, request }) => {
  await page.addInitScript(() => localStorage.setItem("vas:settings:memory_enabled", "false"));
  await page.goto("/c/new");
  await page.waitForURL(/\/c\/(?!new$)[^/?]+$/);
  const id = page.url().split("/").pop()!;
  try {
    expect((await (await request.get(`/api/conversations/${id}`)).json()).memoryDisabled).toBe(true);
  } finally {
    await request.delete(`/api/conversations/${id}`);
  }
});

test("a failed final save shows the error with Retry and a way on", async ({ page, request }) => {
  try {
    await request.delete(KEYS, { data: { onboardedAt: true } });
    await page.goto("/start");
    await page.getByRole("button", { name: "Skip setup" }).waitFor();
    await page.route("**/api/settings/keys", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 500, body: "{}" }) : route.continue()));
    await page.getByRole("button", { name: "Skip setup" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Could not finish setup" })).toBeVisible();
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.getByRole("link", { name: "Continue anyway" })).toHaveAttribute("href", "/c/new");
    // Retry works once the server does.
    await page.unroute("**/api/settings/keys");
    await page.getByRole("button", { name: "Retry" }).click();
    await expect(page).toHaveURL("/");
  } finally {
    await restore(request);
  }
});

// Home gate: the hero is in the first paint for a browser marked onboarded, and hidden until /api/profile answers otherwise.
const hero = (page: Page) => page.getByRole("textbox", { name: "Message" });
async function slowProfile(page: Page, needsFirstRun: boolean) {
  const bad: string[] = [];
  await page.addInitScript(() => localStorage.removeItem("vas:onboarded")); // the saved login state may carry the flag
  page.on("console", (m) => m.type() === "error" && /hydrat/i.test(m.text()) && bad.push(m.text()));
  await page.route("**/api/profile", async (route) => {
    await new Promise((r) => setTimeout(r, 2000));
    await route.fulfill({ json: { profileName: null, useCases: null, needsFirstRun } }).catch(() => {});
  });
  return bad;
}
const flag = (page: Page) => page.evaluate(() => localStorage.getItem("vas:onboarded"));

test("home: a browser marked onboarded shows the hero at once, without waiting for the profile", async ({ page }) => {
  const bad = await slowProfile(page, false);
  await page.addInitScript(() => localStorage.setItem("vas:onboarded", "1"));
  await page.goto("/", { waitUntil: "commit" });
  await expect(hero(page)).toBeVisible({ timeout: 1500 });
  await page.waitForTimeout(2300);
  expect(bad).toEqual([]);
});

test("home: an unknown browser never shows the hero before the redirect to /start", async ({ page, request }) => {
  try {
    await request.delete(KEYS, { data: { onboardedAt: true } });
    const bad = await slowProfile(page, true);
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForTimeout(1200);
    expect(await hero(page).isVisible()).toBe(false);
    await expect(page).toHaveURL(/\/start$/);
    expect(bad).toEqual([]);
  } finally {
    await restore(request);
  }
});

test("home: an unknown browser sees the hero after the profile answers and gets the flag", async ({ page }) => {
  const bad = await slowProfile(page, false);
  await page.goto("/", { waitUntil: "commit" });
  await page.waitForTimeout(1200);
  expect(await hero(page).isVisible()).toBe(false);
  await expect(hero(page)).toBeVisible({ timeout: 5000 });
  expect(await flag(page)).toBe("1");
  expect(bad).toEqual([]);
});

test("the sign-up page noted by the sign-in link is saved once, then forgotten", async ({ page, request }) => {
  const FROM = "orrery:signup-from";
  try {
    await request.delete(KEYS, { data: { signupSource: true } });
    await page.goto("/features"); // any page on this origin; sessionStorage lives on for the next load in this tab
    await page.evaluate((k) => sessionStorage.setItem(k, "/features"), FROM);
    await page.goto("/start");
    await expect.poll(async () => (await saved(request)).signupSource).toBe("/features");
    expect(await page.evaluate((k) => sessionStorage.getItem(k), FROM)).toBeNull();
    // A later sign-in from another page does not replace it.
    await page.evaluate((k) => sessionStorage.setItem(k, "/"), FROM);
    await page.goto("/");
    await expect.poll(() => page.evaluate((k) => sessionStorage.getItem(k), FROM)).toBeNull();
    expect((await saved(request)).signupSource).toBe("/features");
  } finally {
    await request.delete(KEYS, { data: { signupSource: true } });
  }
});

test("home: an unknown browser has the hero hidden from the first paint, while the client chunks are still loading", async ({ page, request }) => {
  try {
    await request.delete(KEYS, { data: { onboardedAt: true } });
    const bad = await slowProfile(page, true); // also drops the saved login state's flag and collects hydration errors
    await page.route(/\/_next\/static\/chunks\/.*\.js(\?.*)?$/, async (route) => { // scripts only, so the CSS arrives and the page can paint
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.goto("/", { waitUntil: "commit" });
    await page.waitForTimeout(700); // HTML is parsed and painted; no script chunk has run yet
    expect(await page.locator("html").getAttribute("data-first-run-check")).toBe("");
    expect(await hero(page).isVisible()).toBe(false);
    await expect(page).toHaveURL(/\/start$/, { timeout: 15_000 });
    expect(bad).toEqual([]);
  } finally {
    await restore(request);
  }
});
