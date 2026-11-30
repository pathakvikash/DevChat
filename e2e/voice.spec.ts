import { test, expect, type Page } from "./fixtures";
import { composer, createChat, messages, openChat, regenerateButtons, send, storedMessages } from "./helpers";

/** Fakes the three browser speech APIs. Nothing here touches a real microphone or speaker. */
function installFakes() {
  const w = window as any;
  w.__spoken = [];
  w.__cancels = 0;
  w.__recStarts = 0;
  w.__recStops = 0;
  w.__recAborts = 0;
  class FakeRecognition {
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    continuous = false;
    interimResults = false;
    lang = "";
    start() {
      w.__recStarts++;
      w.__rec = this;
    }
    stop() {
      w.__recStops++;
    }
    abort() {
      w.__recAborts++;
    }
  }
  w.SpeechRecognition = FakeRecognition;
  w.webkitSpeechRecognition = FakeRecognition;
  const result = (text: string) => ({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text, confidence: 1 } }] });
  /** A dictation phrase: the recognizer stays on. */
  w.__final = (text: string) => w.__rec.onresult?.(result(text));
  /** A talk phrase: one result, then the recognizer ends by itself. */
  w.__say = (text: string) => {
    const r = w.__rec;
    r.onresult?.(result(text));
    r.onend?.();
  };

  class FakeUtterance {
    onstart: (() => void) | null = null;
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onboundary: (() => void) | null = null;
    volume = 1;
    lang = "";
    voice: unknown = null;
    constructor(public text: string) {}
  }
  w.SpeechSynthesisUtterance = FakeUtterance;
  // Utterances play one after another, 400 ms each.
  let timers: number[] = [];
  let free = 0;
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: {
      getVoices: () => [],
      addEventListener() {},
      removeEventListener() {},
      speak(u: FakeUtterance) {
        if (u.text.trim()) w.__spoken.push(u.text);
        const now = Date.now();
        const start = Math.max(now, free);
        free = start + (w.__utterMs ?? 400);
        timers.push(window.setTimeout(() => u.onstart?.(), start - now + 5), window.setTimeout(() => u.onend?.(), free - now + 5));
      },
      cancel() {
        w.__cancels++;
        timers.forEach(clearTimeout);
        timers = [];
        free = 0;
      },
    },
  });
  navigator.mediaDevices.getUserMedia = () => Promise.reject(new Error("no microphone in this test"));
}

const spoken = (page: Page) => page.evaluate(() => ((window as any).__spoken as string[]).join(" | "));
const recStarts = (page: Page) => page.evaluate(() => (window as any).__recStarts as number);
const recCount = (page: Page, k: "__recStops" | "__recAborts") => page.evaluate((key) => (window as any)[key] as number, k);
const panel = (page: Page) => page.getByRole("region", { name: "Voice conversation" });
const confirmEach = async (page: Page) => {
  const options = page.getByRole("button", { name: "Mode options" }).first();
  await options.click();
  await page.getByLabel("Confirm each change").first().check();
  await options.click();
};

test("dictation fills the composer, a blocked mic shows a toast, and no speech API hides both buttons", async ({ page, request, browser }) => {
  await page.addInitScript(installFakes);
  await openChat(page, await createChat(request, { title: "Voice dictation" }));
  const mic = page.getByRole("button", { name: "Voice dictation" });
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  await mic.click();
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  await page.evaluate(() => (window as any).__final("hello from the mic"));
  await expect(page.getByRole("textbox", { name: "Message", exact: true })).toHaveValue("hello from the mic");

  await page.evaluate(() => (window as any).__rec.onerror({ error: "not-allowed" }));
  await expect(page.getByText("Microphone blocked. Allow it in site settings")).toBeVisible();
  await expect(mic).toHaveAttribute("aria-pressed", "false");

  // A browser with no SpeechRecognition at all.
  const bare = await browser.newContext({ storageState: await page.context().storageState() });
  const bpage = await bare.newPage();
  await bpage.addInitScript(() => {
    for (const k of ["SpeechRecognition", "webkitSpeechRecognition"]) Object.defineProperty(window, k, { value: undefined, configurable: true });
  });
  await openChat(bpage, await createChat(request, { title: "No voice" }));
  await expect(bpage.getByRole("button", { name: "Voice dictation" })).toHaveCount(0);
  await expect(bpage.getByRole("button", { name: "Talk mode" })).toHaveCount(0);
  await bare.close();
});

/** The dictation mic; its name is "Release to stop" while a hold is on. */
const micButton = (page: Page) => page.getByRole("button", { name: /^(Voice dictation|Release to stop)$/ });

test("a quick click on the mic still toggles dictation on and a second click toggles it off", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  await openChat(page, await createChat(request, { title: "Mic click" }));
  const mic = micButton(page);
  await mic.click();
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(500);
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  await mic.click();
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  expect(await recStarts(page)).toBe(1);
});

test("hold the mic: dictates while pressed, stops once on release, keeps the last words, sends nothing", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  await openChat(page, await createChat(request, { title: "Mic hold" }));
  const mic = micButton(page);
  const box = (await mic.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(500);
  await expect(mic).toHaveAccessibleName("Release to stop");
  await page.evaluate(() => (window as any).__final("said while holding"));
  await page.mouse.up();
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  await expect(mic).toHaveAccessibleName("Voice dictation");
  await expect(composer(page)).toHaveValue("said while holding");
  expect(await recStarts(page)).toBe(1);
  expect(await recCount(page, "__recStops")).toBe(1);
  expect(await recCount(page, "__recAborts")).toBe(0);
  await expect(messages(page)).toHaveCount(0);
});

test("hold the mic and move off the button: dictation stops", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  await openChat(page, await createChat(request, { title: "Mic leave" }));
  const mic = micButton(page);
  const box = (await mic.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await expect(mic).toHaveAttribute("aria-pressed", "true");
  await page.waitForTimeout(500);
  await page.mouse.move(box.x + box.width / 2, box.y - 200, { steps: 4 });
  await expect(mic).toHaveAttribute("aria-pressed", "false");
  expect(await recCount(page, "__recStops")).toBe(1);
  await page.mouse.up();
  expect(await recCount(page, "__recStops")).toBe(1);
});

test("Talk mode in Ask: your words are sent, the reply is spoken, listening resumes, Esc closes", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  const id = await createChat(request, { title: "Talk echo" });
  await openChat(page, id);
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect(panel(page)).toBeVisible();
  await expect(panel(page)).toHaveAttribute("data-phase", "listening");
  await expect.poll(() => recStarts(page)).toBe(1);
  await expect(page.getByText("Your browser's speech service turns your voice into text")).toBeVisible();

  await page.evaluate(() => (window as any).__say("hello"));
  await expect(panel(page)).toHaveAttribute("data-phase", "speaking");
  await expect.poll(() => spoken(page)).toContain("You said: hello");
  await expect(panel(page)).toHaveAttribute("data-phase", "listening");
  await expect.poll(() => recStarts(page)).toBe(2);

  const stored = await storedMessages(request, id);
  expect(stored.find((m) => m.role === "user")?.content).toBe("hello");
  await expect(messages(page).first()).toContainText("hello");

  const cancels = await page.evaluate(() => (window as any).__cancels as number);
  await page.keyboard.press("Escape");
  await expect(panel(page)).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).__cancels as number)).toBeGreaterThan(cancels);
  await expect(page.getByRole("button", { name: "Talk mode" })).toBeFocused();
});

test("Talk mode with reduced motion: the orb does not animate", async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(installFakes);
  await openChat(page, await createChat(request, { title: "Talk calm" }));
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect(panel(page)).toBeVisible();
  const names = await page.locator(".talk-orb").evaluateAll((els) => els.map((e) => getComputedStyle(e).animationName));
  expect(names.length).toBeGreaterThan(0);
  expect(names.every((n) => n === "none")).toBe(true);
  await expect(panel(page)).toContainText("Listening");
});

test("Talk mode in Agent: an approval card pauses the mic, Allow carries on", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  const id = await createChat(request, { title: "Talk approval", model: "mock/write" });
  await openChat(page, id);
  await confirmEach(page);
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect.poll(() => recStarts(page)).toBe(1);

  await page.evaluate(() => (window as any).__say("make a note for me"));
  const card = page.getByRole("group", { name: /Needs your OK/ });
  await expect(card).toBeVisible();
  await expect(panel(page)).toHaveAttribute("data-phase", "waiting");
  await expect.poll(() => spoken(page)).toContain("Needs your OK");
  // The mic stays off while the card waits: a spoken message would settle it as denied.
  await page.waitForTimeout(1200);
  await expect(panel(page)).toHaveAttribute("data-phase", "waiting");
  expect(await recStarts(page)).toBe(1);

  await card.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(regenerateButtons(page)).toHaveCount(1);
  await expect.poll(() => spoken(page)).toContain("Mock write reply");
  await expect(panel(page)).toHaveAttribute("data-phase", "listening");
  await expect.poll(() => recStarts(page)).toBe(2);
});

const pane = (page: Page, id: string) => page.locator(`[data-pane-id="${id}"]`);

/** Selects `phrase` inside message `index` of a pane and fires the mouseup the quote pill waits for. */
async function selectText(page: Page, paneId: string, index: number, phrase: string) {
  await page.evaluate(
    ([id, i, text]) => {
      (document.activeElement as HTMLElement | null)?.blur();
      const message = document.querySelectorAll(`[data-pane-id="${id}"] [data-message-id]`)[Number(i)];
      const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const at = n.textContent?.indexOf(text) ?? -1;
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(n, at);
        range.setEnd(n, at + text.length);
        getSelection()?.removeAllRanges();
        getSelection()?.addRange(range);
        document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
        return;
      }
      throw new Error(`"${text}" not found`);
    },
    [paneId, String(index), phrase],
  );
}

async function chatWithOneReply(page: Page, request: Parameters<typeof createChat>[0], title: string) {
  const id = await createChat(request, { title });
  await openChat(page, id);
  await send(page, "first topic");
  await expect(regenerateButtons(page)).toHaveCount(1);
  return id;
}

test("Talk leaves the typed draft and quote cards alone and sends only what was said", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  const id = await chatWithOneReply(page, request, "Talk draft");
  await selectText(page, id, 1, "You said: first topic");
  await page.getByRole("button", { name: "Reply to selected text", exact: true }).click();
  await expect(page.getByRole("list", { name: "Quotes" })).toBeVisible();
  await composer(page).fill("my unsent draft");

  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect.poll(() => recStarts(page)).toBe(1);
  await page.evaluate(() => (window as any).__say("only these words"));
  await expect(regenerateButtons(page)).toHaveCount(2);

  const users = (await storedMessages(request, id)).filter((m) => m.role === "user");
  expect(users[1].content).toBe("only these words");
  await expect(composer(page)).toHaveValue("my unsent draft");
  await expect(page.getByRole("list", { name: "Quotes" }).locator("blockquote")).toHaveCount(1);
});

test("Talk closes when its pane loses focus", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  const id = await chatWithOneReply(page, request, "Talk focus");
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect(panel(page)).toBeVisible();
  await selectText(page, id, 1, "You said: first topic");
  await page.getByRole("button", { name: "Start a side chat about the selected text" }).click();
  await expect(pane(page, id)).toBeVisible();
  await expect(panel(page)).toHaveCount(0);

  // Closing Talk must not pull focus back to the old pane's Talk button: the side pane stays the focused one.
  await expect.poll(async () => (await (await request.get(`/api/conversations/${id}/children?kind=side`)).json()).length).toBeGreaterThan(0);
  const side = ((await (await request.get(`/api/conversations/${id}/children?kind=side`)).json()) as { id: string }[])[0].id;
  await expect(pane(page, side)).toHaveAttribute("data-focused", "true");
  await pane(page, side).getByRole("textbox", { name: "Message", exact: true }).click();
  await page.waitForTimeout(300);
  await expect(pane(page, side)).toHaveAttribute("data-focused", "true");
  await expect(pane(page, id)).not.toHaveAttribute("data-focused", "true");
});

test("Stop from the composer during a tool turn leaves Talk listening, not working", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  await openChat(page, await createChat(request, { title: "Talk stop", model: "mock/tool" }));
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect.poll(() => recStarts(page)).toBe(1);
  await page.evaluate(() => (window as any).__say("what is 6 times 7"));
  const stop = page.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeVisible();
  // The calculator call is announced about 600 ms in and has no result yet.
  await page.waitForTimeout(800);
  await stop.click();
  await expect(panel(page)).toHaveAttribute("data-phase", "listening");
  await expect.poll(() => recStarts(page)).toBe(2);
});

test("Escape inside the slash menu closes the menu, not Talk", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  await openChat(page, await createChat(request, { title: "Talk escape" }));
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect(panel(page)).toBeVisible();
  await composer(page).fill("/");
  await composer(page).press("Escape");
  await expect(panel(page)).toBeVisible();
  await composer(page).press("Escape");
  await expect(panel(page)).toHaveCount(0);
});

/** A silent mono 8 kHz 16-bit WAV, 4 s long: playback is still running when the test presses Space. */
const WAV = (() => {
  const data = 8000 * 2 * 4;
  const b = Buffer.alloc(44 + data);
  b.write("RIFF", 0);
  b.writeUInt32LE(36 + data, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(16000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(data, 40);
  return b;
})();

async function fakeTts(page: Page, post: "wav" | 404) {
  const posts: string[] = [];
  await page.route("**/api/tts", async (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: { providers: ["openai", "google"] } });
    posts.push(route.request().postData() ?? "");
    return post === 404
      ? route.fulfill({ status: 404, json: { error: "No key for this provider" } })
      : route.fulfill({ status: 200, contentType: "audio/wav", body: WAV });
  });
  return posts;
}

test("Talk voices: the browser voice is the default, neural groups appear with a key, a 404 falls back to the browser voice", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  const posts = await fakeTts(page, 404);
  await openChat(page, await createChat(request, { title: "Talk neural" }));
  await page.getByRole("button", { name: "Talk mode" }).click();
  const voice = page.getByRole("combobox", { name: "Voice" });
  await expect(voice.locator("optgroup")).toHaveCount(3);
  await expect(voice.locator("optgroup").nth(1)).toHaveAttribute("label", "OpenAI");
  await expect(voice.locator("optgroup").nth(2)).toHaveAttribute("label", "Google");

  // Nothing is requested while a browser voice is selected.
  await expect.poll(() => recStarts(page)).toBe(1); // recognition has started, so __say has a target
  await page.evaluate(() => (window as any).__say("hello"));
  await expect.poll(() => spoken(page)).toContain("You said: hello");
  expect(posts).toEqual([]);

  // Picking a neural voice sends the reply through /api/tts; its 404 falls back to the browser voice.
  await voice.selectOption("openai:marin");
  const before = (await spoken(page)).length;
  await expect(panel(page)).toHaveAttribute("data-phase", "listening");
  // Recognition may still be restarting after the voice change, so say it again until the turn is taken.
  await expect(async () => {
    await page.evaluate(() => (window as any).__say("again"));
    await expect.poll(() => posts.length, { timeout: 3000 }).toBeGreaterThan(0);
  }).toPass({ timeout: 20000 });
  expect(JSON.parse(posts[0])).toMatchObject({ provider: "openai", voice: "marin" });
  await expect.poll(async () => (await spoken(page)).length).toBeGreaterThan(before);
  await expect(page.getByText("Neural voice unavailable, using the browser voice")).toBeVisible();
});

test("Talk with a neural voice: Space stops playback", async ({ page, request }) => {
  await page.addInitScript(installFakes);
  await page.addInitScript(() => localStorage.setItem("orrery:talk-voice", "openai:marin"));
  const posts = await fakeTts(page, "wav");
  await openChat(page, await createChat(request, { title: "Talk neural stop" }));
  await page.getByRole("button", { name: "Talk mode" }).click();
  await expect.poll(() => recStarts(page)).toBe(1);
  await page.evaluate(() => (window as any).__say("hello"));
  await expect.poll(() => posts.length).toBeGreaterThan(0);
  await expect(panel(page)).toHaveAttribute("data-phase", "speaking");
  await page.keyboard.press("Space");
  await expect(panel(page)).toHaveAttribute("data-phase", "listening");
  await expect.poll(() => recStarts(page)).toBeGreaterThan(1);
});
