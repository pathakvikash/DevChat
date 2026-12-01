import { test, expect } from "./fixtures";
import { createChat, openChat } from "./helpers";
import { builtInPersonas } from "../src/lib/builtInPersonas";

// The mock models do not echo the system prompt, so the effect is checked in what the server stored for the chat.
test("picking a persona in Model Settings fills the system prompt and is stored on the chat", async ({ page, request }) => {
  const persona = builtInPersonas.find((p) => p.name === "Code Expert")!;
  expect((await request.post("/api/seed")).ok()).toBeTruthy(); // built-ins are rows, seeded on demand
  const api: Array<{ id: string; name: string; isBuiltIn: boolean }> = await (await request.get("/api/personas")).json();
  for (const p of builtInPersonas) {
    const rows = api.filter((a) => a.name === p.name && a.isBuiltIn);
    expect(rows, `${p.name} appears once`).toHaveLength(1); // seeding twice (dev Strict Mode, two chats) must not duplicate
  }
  const id = api.find((a) => a.name === persona.name)!.id;

  const chat = await createChat(request, { title: "Persona sanity" });
  try {
    await openChat(page, chat);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("option", { name: "Model Settings", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Model Settings" })).toBeVisible();

    await page.getByRole("button", { name: "Select Persona" }).click();
    await page.getByRole("listbox").getByRole("button", { name: new RegExp(persona.name) }).click();
    await expect(page.getByRole("button", { name: persona.name })).toBeVisible();
    await expect(page.getByPlaceholder("Optional: Custom instructions for this conversation...")).toHaveValue(persona.systemPrompt);
    await page.getByRole("button", { name: "Save Settings" }).click();
    await expect(page.getByText("Conversation saved")).toBeVisible();

    const saved = await (await request.get(`/api/conversations/${chat}`)).json();
    expect(saved.persona).toBe(id);
    expect(saved.systemPrompt).toBe(persona.systemPrompt);

    // It is still the chosen one after a reload.
    await openChat(page, chat);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("option", { name: "Model Settings", exact: true }).click();
    await expect(page.getByRole("button", { name: persona.name })).toBeVisible();
  } finally {
    await request.delete(`/api/conversations/${chat}`);
  }
});
