import { test, expect } from "./fixtures";
import { createChat, openChat } from "./helpers";

test("visual knowledge blocks render and invalid specs fall back to text", async ({ page, request }) => {
  const valid = [
    '{"op":"add","path":"/root","value":"root"}',
    '{"op":"add","path":"/elements/root","value":{"type":"Stack","props":{},"children":["title","chips","intro","grid","steps","takeaway","expandable","verdict"]}}',
    '{"op":"add","path":"/elements/title","value":{"type":"Title","props":{"text":"MLflow essentials","icon":"sparkles"}}}',
    '{"op":"add","path":"/elements/chips","value":{"type":"Chips","props":{"items":[{"label":"Open source","tone":"green","icon":"code"},{"label":"Python","brand":"python"},{"label":"ML lifecycle","tone":"blue","icon":"layers"}]}}}',
    '{"op":"add","path":"/elements/intro","value":{"type":"Intro","props":{"text":"A shared way to track experiments and promote models."}}}',
    '{"op":"add","path":"/elements/grid","value":{"type":"Bento","props":{"columns":2},"children":["cell-track","cell-flow"]}}',
    '{"op":"add","path":"/elements/cell-track","value":{"type":"BentoCell","props":{"title":"Track runs","tone":"blue","icon":"chart","lead":"Make experiments reproducible."},"children":["track-detail"]}}',
    '{"op":"add","path":"/elements/track-detail","value":{"type":"Text","props":{"content":"Log parameters and metrics together."},"children":[]}}',
    '{"op":"add","path":"/elements/cell-flow","value":{"type":"BentoCell","props":{"title":"Promote models","tone":"purple","icon":"flow"},"children":["flow"]}}',
    '{"op":"add","path":"/elements/flow","value":{"type":"Flow","props":{"steps":[{"label":"Train","tone":"blue"},{"label":"Log","tone":"purple"},{"label":"Stage","tone":"amber"},{"label":"Prod","tone":"green"}]}}}',
    '{"op":"add","path":"/elements/steps","value":{"type":"Steps","props":{"items":[{"title":"Prepare the run","detail":"Choose the inputs."},{"title":"Review the results","detail":"Compare the recorded metrics."}]}}}',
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

  await expect(page.getByText("MLflow essentials")).toBeVisible();
  await expect(page.getByText("Open source")).toBeVisible();
  await expect(page.getByText("Python", { exact: true }).locator("xpath=..").locator("svg[data-brand=python]")).toBeVisible();
  await expect(page.getByText("A shared way to track experiments and promote models.")).toBeVisible();
  await expect(page.getByText("Promote models", { exact: true })).toBeVisible();
  await expect(page.getByText("Track runs", { exact: true }).locator("xpath=..").locator("svg")).toBeVisible();
  await expect(page.getByText("Train")).toBeVisible();
  await expect(page.locator("ol > li > span")).toHaveText(["1", "2"]);
  await expect(page.getByText("Prepare the run")).toBeVisible();
  await expect(page.getByText("Core idea")).toBeVisible();
  await expect(page.getByText("MLflow tracks experiments consistently.")).toBeVisible();
  await expect(page.getByText("How it works")).toBeVisible();
  const verdict = page.locator("summary").filter({ hasText: "Use MLflow for experiment tracking" });
  await expect(verdict.locator("xpath=..").getByText("It gives teams a shared history for runs, parameters and metrics.")).toBeHidden();
  await verdict.click();
  await expect(page.getByText("It gives teams a shared history for runs, parameters and metrics.")).toBeVisible();

  const invalidId = await createChat(request, { title: "Invalid visual answer" });
  await request.post(`/api/conversations/${invalidId}/messages`, {
    data: {
      role: "assistant",
      content: "Readable prose remains.\n\n```spec\n{\"op\":\"add\",\"path\":\"/root\",\"value\":\"missing\"}\n{\"op\":\"add\",\"path\":\"/elements/missing\",\"value\":{\"type\":\"Takeaway\",\"props\":{\"text\":17}}}\n```",
    },
  });
  await openChat(page, invalidId);
  await expect(page.getByText("Readable prose remains.")).toBeVisible();
  await expect(page.getByText("This visual answer could not be displayed.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByText(/"op"/)).toHaveCount(0);
});
