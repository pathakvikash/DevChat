import { test, expect } from "./fixtures";
import { createChat, openChat } from "./helpers";

test("visual knowledge blocks render and invalid specs fall back to text", async ({ page, request }) => {
  const valid = [
    '{"op":"add","path":"/root","value":"root"}',
    '{"op":"add","path":"/elements/root","value":{"type":"Stack","children":["takeaway","expandable","verdict"]}}',
    '{"op":"add","path":"/elements/takeaway","value":{"type":"Takeaway","props":{"text":"MLflow tracks experiments consistently.","label":"Core idea"}}}',
    '{"op":"add","path":"/elements/expandable","value":{"type":"Expandable","props":{"title":"How it works","summary":"Runs, parameters and metrics","tone":"blue","defaultOpen":false},"children":["detail"]}}',
    '{"op":"add","path":"/elements/detail","value":{"type":"Text","props":{"content":"Each run records what changed and how it performed."}}}',
    '{"op":"add","path":"/elements/verdict","value":{"type":"Verdict","props":{"answer":"yes","headline":"Use MLflow for experiment tracking","reason":"It gives teams a shared history for runs, parameters and metrics."}}}',
  ].join("\n");

  const id = await createChat(request, { title: "Visual answers" });
  await request.post(`/api/conversations/${id}/messages`, {
    data: { role: "assistant", content: `Here is the answer.\n\n\`\`\`spec\n${valid}\n\`\`\`` },
  });
  await openChat(page, id);

  await expect(page.getByText("MLflow tracks experiments consistently.")).toBeVisible();
  await expect(page.getByText("How it works")).toBeVisible();
  await page.getByText("Use MLflow for experiment tracking").click();
  await expect(page.getByText("It gives teams a shared history for runs, parameters and metrics.")).toBeVisible();

  const invalidId = await createChat(request, { title: "Invalid visual answer" });
  await request.post(`/api/conversations/${invalidId}/messages`, {
    data: {
      role: "assistant",
      content: "Readable prose remains.\n\n```spec\n{\"op\":\"add\",\"path\":\"/root\",\"value\":\"missing\"}\n{\"op\":\"add\",\"path\":\"/elements/missing\",\"value\":{\"type\":\"Takeaway\",\"props\":{\"text\":\"x\"}}}\n```",
    },
  });
  await openChat(page, invalidId);
  await expect(page.getByText("Readable prose remains.")).toBeVisible();
  await expect(page.getByText(/could not be displayed/)).toBeVisible();
  await expect(page.getByText(/"op"/)).toHaveCount(0);
});
