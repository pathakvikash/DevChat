import { test, expect } from "./fixtures";
import { createChat, openChat, regenerateButtons, send } from "./helpers";

const searchbox = (page: import("./fixtures").Page) => page.getByRole("searchbox", { name: "Search models" });
const panelOf = (page: import("./fixtures").Page) => page.getByTestId("model-picker-panel");

test("the model picker lists the mock models and switches the chat's model", async ({ page, request }) => {
  const id = await createChat(request, { title: "Picker test" });
  await openChat(page, id);

  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  await expect(searchbox(page)).toBeFocused(); // autofocus
  await expect(page.getByRole("button", { name: "Mock", exact: true })).toBeVisible(); // source section
  for (const name of ["Mock Slow", "Mock Tool", "Mock No Tools", "Mock Summary"]) {
    await expect(page.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
  }

  await page.getByRole("button", { name: /^Mock Slow/ }).click();
  await expect(searchbox(page)).toBeHidden();
  await expect(page.getByRole("button", { name: /^Mock Slow/ })).toBeVisible();
  await expect
    .poll(async () => (await (await request.get(`/api/conversations/${id}`)).json()).model)
    .toBe("mock/slow");

  await page.reload();
  await expect(page.getByRole("button", { name: /^Mock Slow/ })).toBeVisible();
});

test("with five sources every section header is inside the open picker; only the current one is open", async ({ page, request }) => {
  const model = (id: string, name: string, provider: string) => ({ id, name, provider, contextWindow: 8192, supportsTools: true, supportsVision: false, supportsThinking: false });
  await page.route("**/api/models", (r) =>
    r.fulfill({
      json: {
        models: [
          model("mock/echo", "Mock Echo", "Anthropic"),
          model("b/b", "B", "OpenAI"),
          model("c/c", "C", "Ollama"),
          model("d/d", "D", "LM Studio"),
          model("e/e", "E", "OpenRouter"),
        ],
      },
    }),
  );
  await openChat(page, await createChat(request, { title: "Five providers" }));
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  const panel = panelOf(page);
  const box = (await panel.boundingBox())!;
  for (const provider of ["Anthropic", "OpenAI", "Ollama", "LM Studio", "OpenRouter"]) {
    const header = panel.getByRole("button", { name: provider, exact: true });
    await expect(header).toBeVisible();
    const t = (await header.boundingBox())!;
    expect(t.x, provider).toBeGreaterThanOrEqual(box.x);
    expect(t.x + t.width, provider).toBeLessThanOrEqual(box.x + box.width);
    if (await header.isEnabled()) { // a source whose models are all under Recent has nothing to expand
      await header.focus();
      await expect(header).toBeFocused();
    }
  }
  // Sources come in the fixed order, the current model's section is open, the rest say how many models they hold.
  await expect(panel.getByRole("button", { name: "Anthropic", exact: true })).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByRole("button", { name: /^B/ })).toHaveCount(0);
  await panel.getByRole("button", { name: "OpenAI", exact: true }).click();
  await expect(panel.getByRole("button", { name: /^B$/ })).toBeVisible();
  const order = await panel.getByRole("button", { name: /^(Anthropic|OpenAI|OpenRouter|Ollama|LM Studio)$/ }).allTextContents();
  expect(order.map((t) => t.replace(/\s*(1 model|in Recent)$/, ""))).toEqual(["Anthropic", "OpenAI", "OpenRouter", "Ollama", "LM Studio"]);
});

test("a new chat never starts on a saved default model that is no longer listed", async ({ request }) => {
  const stale = "openrouter/some-lab/retired-model:free";
  try {
    expect((await request.put("/api/settings/keys", { data: { defaultModel: stale } })).ok()).toBeTruthy();
    const res = await request.post("/api/conversations", { data: { title: "Stale default" } }); // no model: the server picks
    expect(res.status()).toBe(201);
    const chat = await res.json();
    expect(chat.model).not.toBe(stale);
    expect(chat.model).toMatch(/^mock\//); // the first listed usable model here
    expect(chat.modelReplaced).toMatchObject({ from: stale, to: chat.model });
  } finally {
    await request.put("/api/settings/keys", { data: { defaultModel: "mock/echo" } });
  }
  // A listed default is kept, with nothing to report.
  const kept = await (await request.post("/api/conversations", { data: { title: "Kept default" } })).json();
  expect(kept.model).toBe("mock/echo");
  expect(kept.modelReplaced).toBeUndefined();
});

test("a model's details (id, capabilities) sit behind its (i) button, not on the row", async ({ page, request }) => {
  await openChat(page, await createChat(request));
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  const panel = panelOf(page);

  await expect(panel.getByRole("button", { name: /^Mock Tool/ })).not.toContainText("Supports");
  const details = (name: string) => panel.getByRole("button", { name: `Details for ${name}` }).locator("xpath=following-sibling::div[1]");
  await expect(details("Mock Tool")).toBeHidden();
  await panel.getByRole("button", { name: "Details for Mock Tool" }).hover();
  await expect(details("Mock Tool")).toContainText(/Supports .*tools/);
  await expect(details("Mock Tool")).toBeVisible();
  await panel.getByRole("button", { name: "Details for Mock No Tools" }).focus();
  await expect(details("Mock No Tools")).toContainText("mock/notools");
  await expect(details("Mock No Tools")).toBeVisible();
});

test("search filters models, Enter picks the first match, Esc closes", async ({ page, request }) => {
  const id = await createChat(request, { title: "Search picker" });
  await openChat(page, id);
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  const panel = panelOf(page);

  await searchbox(page).fill("slow");
  await expect(panel.getByRole("button", { name: /^Mock Slow/ })).toBeVisible();
  await expect(panel.getByRole("button", { name: /^Mock Tool/ })).toHaveCount(0);
  await searchbox(page).fill("zzz-nothing");
  await expect(panel.getByText(/No models match/)).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(searchbox(page)).toBeHidden();

  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  await searchbox(page).fill("slow");
  await page.keyboard.press("ArrowDown");
  await expect(panel.getByRole("button", { name: /^Mock Slow/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await (await request.get(`/api/conversations/${id}`)).json()).model).toBe("mock/slow");
});

test("a model picked once is listed under Recent and not repeated in its section", async ({ page, request }) => {
  await openChat(page, await createChat(request, { title: "Recent picker" }));
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  await page.getByRole("button", { name: /^Mock Tool/ }).click();

  await page.getByRole("button", { name: /^Mock Tool/ }).click(); // the trigger now
  await expect(page.getByRole("region", { name: "Recent" }).getByRole("button", { name: /^Mock Tool/ })).toBeVisible();
  await expect(panelOf(page).getByRole("button", { name: /^Mock Tool/ })).toHaveCount(1);
});

test("on a phone the picker is a bottom sheet", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await openChat(page, await createChat(request, { title: "Sheet picker" }));
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  const box = (await panelOf(page).boundingBox())!;
  expect(box.x).toBe(0);
  expect(box.width).toBe(390);
  expect(box.y + box.height).toBeCloseTo(800, 0);
  expect(box.height).toBeLessThanOrEqual(800 * 0.7 + 1);
});

test("a model without tool support is served without tools", async ({ page, request }) => {
  await openChat(page, await createChat(request, { model: "mock/notools" }));
  const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"));
  await send(page, "hello there");
  const headers = (await response).headers();
  expect(headers["x-debug-model"]).toBe("mock/notools");
  expect(headers["x-debug-supports-tools"]).toBe("false");
  expect(headers["x-debug-use-tools"]).toBe("false");
  await expect(page.getByText("Mock reply without tools. You said: hello there")).toBeVisible();
  await expect(regenerateButtons(page)).toHaveCount(1);
});

test("a tool-capable model is served with tools", async ({ page, request }) => {
  await openChat(page, await createChat(request));
  const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"));
  await send(page, "hello there");
  const headers = (await response).headers();
  expect(headers["x-debug-use-tools"]).toBe("true");
  expect(headers["x-debug-tools"]).toContain("calculator");
});
