import { test, expect, type Page } from "./fixtures";
import { createChat, messages, openChat, send, storedMessages } from "./helpers";

// Chrome's built-in Gemini Nano (window.LanguageModel) runs in the page. The test browser has no model, so each test stubs
// the Prompt API before the page loads. Design: docs/design/chrome-ai.md.
type Nano = { state: string; created: number; destroyed: number; aborted: number; prompts: string[]; release: () => void };
type Stub = { state: "available" | "downloadable" | "unavailable" | "missing" };

async function stubNano(page: Page, { state }: Stub) {
  await page.addInitScript((initial) => {
    const w = window as unknown as { __nano: Nano };
    w.__nano = { state: initial, created: 0, destroyed: 0, aborted: 0, prompts: [] as string[], release: () => {} };
    if (initial === "missing") return void Object.defineProperty(window, "LanguageModel", { value: undefined, configurable: true });
    const model = {
      availability: async () => w.__nano.state,
      create: async (o: { signal?: AbortSignal; monitor?: (m: EventTarget) => void }) => {
        w.__nano.created++;
        const mon = new EventTarget();
        o.monitor?.(mon);
        if (w.__nano.state === "downloadable") {
          w.__nano.state = "downloading";
          mon.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: 0.5 }));
          await new Promise<void>((r) => (w.__nano.release = r));
          mon.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: 1 }));
          w.__nano.state = "available";
        }
        return {
          destroy: () => void w.__nano.destroyed++,
          promptStreaming: (input: string, p: { signal?: AbortSignal }) => {
            w.__nano.prompts.push(input);
            let i = 0;
            return new ReadableStream<string>({
              async pull(c) {
                await new Promise((r) => setTimeout(r, 120));
                if (p.signal?.aborted) {
                  w.__nano.aborted++;
                  return c.error(new DOMException("aborted", "AbortError"));
                }
                i++;
                if (i > 40) return c.close();
                c.enqueue(`nano${i} `); // deltas, as the spec says
              },
            });
          },
        };
      },
    };
    Object.defineProperty(window, "LanguageModel", { value: model, configurable: true });
  }, state);
}

async function pickNano(page: Page, request: Parameters<typeof createChat>[0], title: string) {
  const id = await createChat(request, { title });
  await openChat(page, id);
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  await page.getByRole("button", { name: "Chrome", exact: true }).click();
  await page.getByRole("button", { name: /^Gemini Nano/ }).click();
  await expect.poll(async () => (await (await request.get(`/api/conversations/${id}`)).json()).model).toBe("chrome/gemini-nano");
  return id;
}

test("Gemini Nano streams a reply in the page, Stop cancels it, and a finished reply is saved", async ({ page, request }) => {
  await stubNano(page, { state: "available" });
  const id = await pickNano(page, request, "Nano chat");

  // Stop: the stub sees the abort and the session is destroyed.
  await send(page, "tell me about quokkas");
  await expect(messages(page).nth(1)).toContainText("nano3");
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nano: Nano }).__nano.aborted)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as { __nano: Nano }).__nano.destroyed)).toBe(1);
  await expect(messages(page).nth(1)).not.toContainText("nano40");

  // A full reply: text arrives as deltas (no repeats) and is saved through the bridge save path, so a reload keeps it.
  const saved = page.waitForResponse((r) => r.url().endsWith(`/api/conversations/${id}/messages`) && r.request().method() === "POST" && r.request().postData()!.includes("nano40"));
  await send(page, "again");
  await expect(messages(page).last()).toContainText("nano40", { timeout: 20_000 });
  expect((await saved).ok()).toBe(true);
  const reply = await messages(page).last().innerText();
  expect(reply).toContain("nano1 nano2 nano3 ");
  expect(reply.match(/nano1 /g)).toHaveLength(1);
  // The model saw the earlier turn as context and the new message as the prompt.
  expect(await page.evaluate(() => (window as unknown as { __nano: Nano }).__nano.prompts.at(-1))).toBe("again");

  await page.reload();
  await expect(messages(page).last()).toContainText("nano40");
  const rows = await storedMessages(request, id);
  expect(rows.at(-1)).toMatchObject({ role: "assistant" });
  expect(rows.at(-1)!.content).toContain("nano40");
});

test("a Gemini Nano that still has to download shows its progress", async ({ page, request }) => {
  await stubNano(page, { state: "downloadable" });
  await createChat(request, { title: "Nano download" }).then((id) => openChat(page, id));
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  await page.getByRole("button", { name: "Chrome", exact: true }).click();
  await page.getByRole("button", { name: "Details for Gemini Nano" }).hover();
  await expect(page.getByText("First use downloads the model")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Gemini Nano/ }).first()).toBeEnabled();

  await page.getByRole("button", { name: /^Gemini Nano/ }).first().click(); // the click starts the download
  await page.getByRole("button", { name: /^Gemini Nano/ }).first().click(); // reopen the picker
  await expect(page.getByTestId("model-picker-reason")).toHaveText("Downloading Gemini Nano… 50%");
  await expect(page.locator("[data-model-row]", { hasText: "Gemini Nano" })).toBeDisabled();

  await page.evaluate(() => (window as unknown as { __nano: Nano }).__nano.release());
  await expect(page.getByTestId("model-picker-reason")).toHaveCount(0);
  await expect(page.locator("[data-model-row]", { hasText: "Gemini Nano" })).toBeEnabled();
});

test("without the Prompt API the Gemini Nano entry is disabled with its reason", async ({ page, request }) => {
  await stubNano(page, { state: "missing" });
  await createChat(request, { title: "No nano" }).then((id) => openChat(page, id));
  await page.getByRole("button", { name: /^Mock Echo/ }).click();
  await page.getByRole("button", { name: "Chrome", exact: true }).click();
  await expect(page.getByTestId("model-picker-reason")).toHaveText("Needs desktop Chrome 148 or newer");
  await expect(page.locator("[data-model-row]", { hasText: "Gemini Nano" })).toBeDisabled();
});
