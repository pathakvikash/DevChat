import { test, expect } from "./fixtures";
import { createChat, openChat, send } from "./helpers";

test("a provider that fails before streaming still leaves an error trace", async ({ page, request }) => {
  const id = await createChat(request, { title: "Fail trace", model: "mock/fail" });
  await openChat(page, id);
  await send(page, "trace this failure");
  await expect(page.getByText("Provider returned error").first()).toBeVisible();

  await expect
    .poll(async () => {
      const { traces } = await (await request.get("/api/observability")).json();
      return traces.find((t: any) => t.conversationId === id)?.errorMsg ?? null;
    })
    .toContain("Provider returned error");
  const { traces } = await (await request.get("/api/observability")).json();
  expect(traces.find((t: any) => t.conversationId === id)).toMatchObject({ status: "error", model: "mock/fail" });

  await page.goto("/observability");
  // The By Model table also lists mock/fail; only a request row has the status badge.
  const badge = page.locator("span", { hasText: /^error$/i });
  await expect(page.getByRole("row").filter({ hasText: "mock/fail" }).filter({ has: badge }).first()).toBeVisible();

  // Averages count successful requests only: a model whose requests all failed has none.
  const { byModel } = await (await request.get("/api/observability")).json();
  expect(byModel.find((m: any) => m.model === "mock/fail")).toMatchObject({ avgLatencyMs: null, avgTotalTokens: null });
});
