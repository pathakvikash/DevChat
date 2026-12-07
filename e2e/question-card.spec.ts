import { test, expect } from "./fixtures";
import { createChat, messages, openChat, regenerateButtons, send } from "./helpers";

// A model that prints the askClarification call as a ```json block (mock/question) gets the question card, not raw JSON.
test("a question written as a JSON block renders as the question card and the answer is sent", async ({ page, request }) => {
  const id = await createChat(request, { title: "Question card", model: "mock/question" });
  await openChat(page, id);
  await send(page, "make me a resume");
  await expect(regenerateButtons(page)).toHaveCount(1);

  const reply = messages(page).nth(1);
  await expect(reply).toContainText("I need a few details about you.");
  const card = reply.getByTestId("text-question");
  await expect(card).toContainText("What should the resume be for?");
  await expect(reply.locator('button[title="Copy code"]')).toHaveCount(0); // no code block
  await expect(reply).not.toContainText('"question"');

  await card.getByRole("button", { name: /A school application/ }).click();
  await card.getByRole("button", { name: "Submit" }).click();
  await expect(messages(page).nth(2)).toContainText("A school application");
  await expect(messages(page).nth(3)).toContainText("Mock reply (deterministic). You said: A school application");
});

test("JSON that is not a question spec stays an ordinary code block", async ({ page, request }) => {
  const id = await createChat(request, { title: "Plain JSON", model: "mock/question" });
  await openChat(page, id);
  await send(page, "hello");
  await expect(regenerateButtons(page)).toHaveCount(1);
  await send(page, 'see:\n\n```json\n{"question":"no type or options"}\n```');
  await expect(regenerateButtons(page)).toHaveCount(2);

  const reply = messages(page).nth(3);
  await expect(reply.locator('button[title="Copy code"]')).toBeVisible();
  await expect(reply.getByTestId("text-question")).toHaveCount(0);
});
