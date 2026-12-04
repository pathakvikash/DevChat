import type { APIRequestContext } from "@playwright/test";
import { test, expect } from "./fixtures";
import { createChat } from "./helpers";

const getTitle = async (request: APIRequestContext, id: string) =>
  ((await (await request.get("/api/conversations")).json()) as { id: string; title: string }[]).find((c) => c.id === id)?.title;

test("a bridge-saved turn titles the chat from the first user message", async ({ request }) => {
  const id = await createChat(request, { title: "New Chat" });
  const res = await request.post(`/api/conversations/${id}/messages`, {
    data: {
      user: { id: `u-${id}`, text: "explain how rust lifetimes work please thanks", parts: [{ type: "text", text: "explain how rust lifetimes work please thanks" }] },
      assistant: { id: `a-${id}`, model: "claude-code/sonnet", parts: [{ type: "text", text: "Sure." }] },
    },
  });
  expect(res.status()).toBe(200);
  expect(await getTitle(request, id)).toBe("Explain how rust lifetimes work please");
});

test("the conversation list retitles an old chat still called New Chat", async ({ request }) => {
  const id = await createChat(request, { title: "New Chat" });
  await request.post(`/api/conversations/${id}/messages`, { data: { role: "user", content: "plan a weekend trip to lisbon" } });
  expect(await getTitle(request, id)).toBe("Plan a weekend trip to lisbon");
});

test("generate-title never leaves New Chat once a message exists", async ({ request }) => {
  const id = await createChat(request, { title: "New Chat" });
  await request.post(`/api/conversations/${id}/messages`, { data: { role: "user", content: "summarise this report" } });
  const res = await request.post(`/api/conversations/${id}/generate-title`);
  expect((await res.json()).title).not.toBe("New Chat");
});
